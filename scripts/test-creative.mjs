/**
 * Интеграционный и модульный тестовый прогон Antigravity Creative (13 наборов проверок).
 * Проверяет синтаксис всех файлов (включая registry-template), конфиги, ZIP, ModsManager
 * с детектором конфликтов, межмодовые связи (relations, requires, ctx.mods), каталог модов
 * и автообновления через GitHub Releases, VM-движки Pixel Ember, Extra Send, Separator
 * и Emoji Chat, манифесты и RPC встроенных модов, а также 0-tool MCP-хост.
 */

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import {
  CatalogService,
  compareSemver,
  parseGithubModUrl,
  resolveReleaseZipUrl,
  selectMatchingGithubRelease,
} from '../src/host/catalog.mjs';
import { coerceSettingValue, readCreativeConfig, writeCreativeConfig } from '../src/host/config.mjs';
import { ModsManager, analyzeModCss, computeStaticConflicts } from '../src/host/mods-manager.mjs';
import { resolveCreativePaths } from '../src/host/paths.mjs';
import { createZipBuffer, parseZipBuffer } from '../src/host/zip.mjs';

// ============================================================================
// 1. Константы и общие тестовые утилиты
// ============================================================================

const SCRIPT_FILE_PATH = fileURLToPath(import.meta.url);
const SCRIPT_DIR_PATH = path.dirname(SCRIPT_FILE_PATH);
const REPO_ROOT = path.resolve(SCRIPT_DIR_PATH, '..');

const JS_FILE_PATTERN = /\.(?:mjs|js)$/;
const FIRE_BACKGROUND_RGB = [22, 18, 14];
const STEP_DT_24_FPS = 1 / 24;
const STEP_DT_144_FPS = 1 / 144;
const MCP_HANDSHAKE_TIMEOUT_MS = 5000;
const BUNDLED_MOD_IDS = ['pixel-ember', 'quota-dock', 'accounts', 'tokens', 'extra-send', 'separator', 'emoji-chat'];

/**
 * Рекурсивно собирает все .js и .mjs файлы в папке для проверки синтаксиса.
 */
function collectJsFiles(directoryPath, collectedFiles = []) {
  for (const entry of fs.readdirSync(directoryPath, { withFileTypes: true })) {
    const fullPath = path.join(directoryPath, entry.name);
    if (entry.isDirectory()) {
      collectJsFiles(fullPath, collectedFiles);
    } else if (JS_FILE_PATTERN.test(entry.name)) {
      collectedFiles.push(fullPath);
    }
  }

  return collectedFiles;
}

/**
 * Создаёт лёгкий заглушечный canvas для проверки рендеринга Pixel Ember внутри Node VM.
 */
function createMockCanvas() {
  const canvas = {
    width: 0,
    height: 0,
    lastImageData: null,
    putCount: 0,
    getContext() {
      return {
        createImageData: (width, height) => ({
          width,
          height,
          data: new Uint8ClampedArray(width * height * 4),
        }),
        putImageData: (imageData) => {
          canvas.lastImageData = imageData;
          canvas.putCount += 1;
        },
      };
    },
  };

  return canvas;
}

/**
 * Считает число пикселей в прямоугольнике, цвет которых отличается от фонового backgroundRgb.
 */
function countLitPixels(imageData, backgroundRgb, startX, startY, endX, endY) {
  let litCount = 0;
  const clampedStartY = Math.max(0, startY);
  const clampedEndY = Math.min(imageData.height, endY);
  const clampedStartX = Math.max(0, startX);
  const clampedEndX = Math.min(imageData.width, endX);

  for (let y = clampedStartY; y < clampedEndY; y += 1) {
    for (let x = clampedStartX; x < clampedEndX; x += 1) {
      const pixelOffset = (y * imageData.width + x) * 4;
      const isLit =
        imageData.data[pixelOffset] !== backgroundRgb[0] ||
        imageData.data[pixelOffset + 1] !== backgroundRgb[1] ||
        imageData.data[pixelOffset + 2] !== backgroundRgb[2];

      if (isLit) {
        litCount += 1;
      }
    }
  }

  return litCount;
}

/**
 * Классифицирует цвета пикселей огня для проверки режима Overheat (оранжевое ядро + фиолетовая кромка без циана и белого пересвета).
 */
function countFireColorStats(imageData, startX, startY, endX, endY) {
  let cyanCount = 0;
  let purpleCount = 0;
  let orangeCount = 0;
  let whiteCount = 0;

  const clampedStartY = Math.max(0, startY);
  const clampedEndY = Math.min(imageData.height, endY);
  const clampedStartX = Math.max(0, startX);
  const clampedEndX = Math.min(imageData.width, endX);

  for (let y = clampedStartY; y < clampedEndY; y += 1) {
    for (let x = clampedStartX; x < clampedEndX; x += 1) {
      const pixelOffset = (y * imageData.width + x) * 4;
      const red = imageData.data[pixelOffset];
      const green = imageData.data[pixelOffset + 1];
      const blue = imageData.data[pixelOffset + 2];

      if (blue > red + 25 && green > red + 10) {
        cyanCount += 1;
      } else if (red > 235 && green > 225 && blue > 190) {
        whiteCount += 1;
      } else if (blue > green + 16 && red > green + 8 && blue >= 45) {
        purpleCount += 1;
      } else if (red > 30 && red >= blue) {
        orangeCount += 1;
      }
    }
  }

  return {
    cyan: cyanCount,
    purple: purpleCount,
    orange: orangeCount,
    white: whiteCount,
  };
}

/**
 * Собирает тестовый срез Redux-состояния getModelQuota в формате protobuf (oneof + BigInt seconds).
 */
function buildMockReduxQuotaState(
  fetchedAtMs,
  gemini5hFraction,
  gemini5hResetSec,
  gemini7dFraction,
  gemini7dResetSec,
  claude5hFraction = 1,
) {
  return {
    modelQuotaApi: {
      queries: {
        all: {
          endpointName: 'getModelQuota',
          status: 'fulfilled',
          fulfilledTimeStamp: fetchedAtMs,
          data: {
            response: {
              groups: [
                {
                  displayName: 'Gemini Models',
                  buckets: [
                    {
                      bucketId: 'gemini-weekly',
                      window: 'weekly',
                      remaining: { case: 'remainingFraction', value: gemini7dFraction },
                      resetTime: gemini7dResetSec ? { seconds: BigInt(gemini7dResetSec) } : undefined,
                    },
                    {
                      bucketId: 'gemini-5h',
                      window: '5h',
                      remaining: { case: 'remainingFraction', value: gemini5hFraction },
                      resetTime: gemini5hResetSec ? { seconds: BigInt(gemini5hResetSec) } : undefined,
                    },
                  ],
                },
                {
                  displayName: 'Claude and GPT models',
                  buckets: [
                    {
                      bucketId: '3p-5h',
                      window: '5h',
                      remaining: { case: 'remainingFraction', value: claude5hFraction },
                    },
                  ],
                },
              ],
            },
          },
        },
      },
    },
  };
}

// ============================================================================
// 2. Тест 1: Проверка синтаксиса всех JS/MJS файлов репозитория
// ============================================================================

function testAllScriptsSyntax() {
  const modsDir = path.join(REPO_ROOT, 'mods');
  const registryScriptsDir = path.join(REPO_ROOT, 'registry-template', 'scripts');
  const allJsFiles = [
    ...collectJsFiles(path.join(REPO_ROOT, 'src')),
    ...(fs.existsSync(modsDir) ? collectJsFiles(modsDir) : []),
    ...collectJsFiles(path.join(REPO_ROOT, 'scripts')),
    ...(fs.existsSync(registryScriptsDir) ? collectJsFiles(registryScriptsDir) : []),
  ];

  for (const filePath of allJsFiles) {
    const checkResult = spawnSync(process.execPath, ['--check', filePath], { encoding: 'utf8' });
    assert.equal(checkResult.status, 0, `Syntax check failed for ${filePath}:\n${checkResult.stderr}`);
  }

  console.log(`[1/13] Syntax check PASSED (${allJsFiles.length} files).`);
}

// ============================================================================
// 3. Тест 2: Атомарная запись конфига и нормализация настроек
// ============================================================================

function testConfigPersistenceAndCoercion(tempRootDir) {
  const configFilePath = path.join(tempRootDir, 'config.json');
  writeCreativeConfig(configFilePath, {
    safeMode: false,
    modOrder: ['pixel-ember', 'quota-dock'],
    enabledMods: { 'pixel-ember': true, 'quota-dock': false },
    modSettings: { 'pixel-ember': { fireIntensity: 120 } },
  });

  const loadedConfig = readCreativeConfig(configFilePath);
  assert.deepEqual(loadedConfig.modOrder, ['pixel-ember', 'quota-dock']);
  assert.equal(loadedConfig.enabledMods['quota-dock'], false);
  assert.equal(loadedConfig.modSettings['pixel-ember'].fireIntensity, 120);

  assert.equal(
    coerceSettingValue({ type: 'slider', min: 40, max: 140, step: 5, default: 100 }, 200),
    140,
  );
  assert.equal(coerceSettingValue({ type: 'color', default: '#fa8616' }, 'bad'), '#fa8616');
  assert.equal(
    coerceSettingValue({ type: 'segmented', options: [{ value: 'a' }, { value: 'b' }], default: 'a' }, 'b'),
    'b',
  );

  console.log('[2/13] Config & settings coercion PASSED.');
}

// ============================================================================
// 4. Тест 3: Pure-Node ZIP (упаковка/распаковка и защита от path traversal)
// ============================================================================

function testZipRoundtripAndPathSafety() {
  const zipBuffer = createZipBuffer([
    { name: 'my-mod/manifest.json', data: '{"id":"my-mod","name":"My Mod"}' },
    { name: 'my-mod/style.css', data: '/* hello */ .x { color: red; }' },
  ]);

  const parsedEntries = parseZipBuffer(zipBuffer);
  assert.equal(parsedEntries.length, 2);
  assert.equal(parsedEntries[0].name, 'my-mod/manifest.json');
  assert.equal(parsedEntries[1].data.toString('utf8'), '/* hello */ .x { color: red; }');

  // Запись с выходом за пределы директории должна молча отбрасываться при распаковке.
  const traversalArchive = createZipBuffer([{ name: '../evil.txt', data: 'nope' }]);
  assert.equal(parseZipBuffer(traversalArchive).length, 0);

  console.log('[3/13] Pure-Node ZIP roundtrip & safety PASSED.');
}

// ============================================================================
// 5. Тест 4: ModsManager (конфликты, приоритеты, RPC и ZIP импорт/экспорт)
// ============================================================================

async function testModsManagerLifecycle(tempRootDir) {
  assert.equal(typeof analyzeModCss, 'function');
  assert.equal(typeof computeStaticConflicts, 'function');

  const testPaths = resolveCreativePaths(path.join(tempRootDir, 'creative-home'));
  const modADir = path.join(testPaths.modsDir, 'mod-a');
  const modBDir = path.join(testPaths.modsDir, 'mod-b');
  fs.mkdirSync(modADir, { recursive: true });
  fs.mkdirSync(modBDir, { recursive: true });

  fs.writeFileSync(
    path.join(modADir, 'manifest.json'),
    JSON.stringify({
      id: 'mod-a',
      name: 'Theme Alpha',
      version: '1.0.0',
      claims: ['theme:global', 'stage:background'],
      settings: [{ key: 'strength', type: 'slider', min: 0, max: 100, default: 50 }],
    }),
  );
  fs.writeFileSync(
    path.join(modADir, 'style.css'),
    ':root { --background: #111; --primary: #f60; --sidebar: #222; } [data-testid="conversation-view"] { color: red; }',
  );
  fs.writeFileSync(
    path.join(modADir, 'backend.mjs'),
    'export function createBackend(ctx) { return { methods: { ping(x) { return { pong: x, modId: ctx.modId }; } }, dispose() {} }; }',
  );

  fs.writeFileSync(
    path.join(modBDir, 'manifest.json'),
    JSON.stringify({
      id: 'mod-b',
      name: 'Theme Beta',
      version: '1.0.0',
      claims: ['theme:global'],
    }),
  );
  fs.writeFileSync(
    path.join(modBDir, 'style.css'),
    ':root { --background: #000; --primary: #09f; --sidebar: #111; } [data-testid="conversation-view"] { color: blue; }',
  );

  const modsManager = new ModsManager(testPaths);
  const initialSnapshot = modsManager.reload();
  assert.equal(initialSnapshot.mods.length, 2);

  // Оба конфликтующих мода остаются включёнными (мягкое предупреждение без автоотключения).
  assert.equal(initialSnapshot.mods[0].enabled, true);
  assert.equal(initialSnapshot.mods[1].enabled, true);

  // Проверяем обнаружение конфликтов на всех 3 уровнях: claims, CSS-переменные и селекторы.
  const modAConflicts = initialSnapshot.staticConflicts['mod-a'];
  assert.ok(
    modAConflicts.some((conflict) => conflict.kind === 'claim' && conflict.targets.includes('theme:global')),
    'Expected claim conflict',
  );
  assert.ok(
    modAConflicts.some((conflict) => conflict.kind === 'css-vars' && conflict.targets.includes('--background')),
    'Expected css-vars conflict',
  );
  assert.ok(
    modAConflicts.some(
      (conflict) => conflict.kind === 'css-selector' && conflict.targets.includes('[data-testid="conversation-view"]'),
    ),
    'Expected selector conflict',
  );

  // Перестановка приоритета: поднятие mod-b вверх ставит его первым.
  const reorderedSnapshot = modsManager.moveMod('mod-b', 'up');
  assert.equal(reorderedSnapshot.mods[0].id, 'mod-b');
  assert.equal(reorderedSnapshot.mods[1].id, 'mod-a');

  // Проверка вызова метода backend.mjs через RPC.
  await modsManager.syncBackends();
  const rpcResponse = await modsManager.callBackendMethod('mod-a', 'ping', 42);
  assert.deepEqual(rpcResponse, { pong: 42, modId: 'mod-a' });

  // Экспорт мода в ZIP, удаление и обратный импорт.
  const exportedZip = modsManager.exportModToZipBase64('mod-a');
  modsManager.deleteMod('mod-a');
  assert.equal(modsManager.getModById('mod-a'), null);

  const importedResult = modsManager.importModFromZipBase64(exportedZip.base64);
  assert.equal(importedResult.modId, 'mod-a');
  assert.ok(modsManager.getModById('mod-a'));

  await modsManager.disposeBackends();
  console.log('[4/13] ModsManager, Conflict Detector, Priority, Backend RPC & ZIP import/export PASSED.');
}

// ============================================================================
// 6. Тест 5: Движок Pixel Ember в изолированной Node VM
// ============================================================================

/**
 * Прогоняет заданное количество шагов симуляции с фиксированным шагом deltaTimeSec.
 */
function stepEngineFrames(engine, frameCount, deltaTimeSec) {
  for (let i = 0; i < frameCount; i += 1) {
    engine.step(deltaTimeSec);
  }
}

/**
 * Проверяет режим Overheat: спокойный огонь без фиолета, рост пламени Low -> High
 * и оранжево-фиолетовый перегрев на XHigh без циана и белого пересвета.
 */
function verifyPixelEmberOverheat(engine, stageCanvas) {
  engine.applyPrefs({ pixelSize: 12, chatFireEnabled: true, overheatEnabled: true });
  engine.updateStageState({ mode: 'chat', targetIntensity: 0, modelTier: 3, visible: true });
  stepEngineFrames(engine, 60, STEP_DT_24_FPS);

  const idleColorStats = countFireColorStats(stageCanvas.lastImageData, 0, 0, 35, stageCanvas.height);
  assert.equal(idleColorStats.purple, 0, 'XHigh idle fire must have 0 purple pixels');
  assert.equal(idleColorStats.cyan, 0, 'XHigh idle fire must have 0 cyan pixels');

  engine.updateStageState({ mode: 'chat', targetIntensity: 1, modelTier: 0, visible: true });
  stepEngineFrames(engine, 60, STEP_DT_24_FPS);
  const lowRunLit = countLitPixels(stageCanvas.lastImageData, FIRE_BACKGROUND_RGB, 0, 0, 35, stageCanvas.height);

  engine.updateStageState({ mode: 'chat', targetIntensity: 1, modelTier: 2, visible: true });
  stepEngineFrames(engine, 60, STEP_DT_24_FPS);
  const highRunLit = countLitPixels(stageCanvas.lastImageData, FIRE_BACKGROUND_RGB, 0, 0, 35, stageCanvas.height);
  assert.ok(
    highRunLit > lowRunLit * 1.4,
    `Expected High running (${highRunLit}) to burn noticeably larger than Low running (${lowRunLit})`,
  );

  engine.updateStageState({ mode: 'chat', targetIntensity: 1, modelTier: 3, visible: true });
  stepEngineFrames(engine, 70, STEP_DT_24_FPS);
  const xHighLit = countLitPixels(stageCanvas.lastImageData, FIRE_BACKGROUND_RGB, 0, 0, 35, stageCanvas.height);
  const xHighStats = countFireColorStats(stageCanvas.lastImageData, 0, 0, 35, stageCanvas.height);

  assert.equal(xHighStats.cyan, 0, `XHigh running fire must have 0 cyan/blue pixels (got ${xHighStats.cyan})`);
  assert.equal(xHighStats.white, 0, `XHigh running fire must have 0 white blowout pixels (got ${xHighStats.white})`);
  assert.ok(
    xHighStats.purple > xHighLit * 0.12 && xHighStats.purple < xHighLit * 0.36,
    `XHigh running fire must show compact outer rose-purple tint (${xHighStats.purple}/${xHighLit})`,
  );
  assert.ok(
    xHighStats.orange > xHighLit * 0.60,
    `XHigh running fire must preserve dominant warm orange flame (${xHighStats.orange}/${xHighLit})`,
  );

  engine.applyPrefs({ overheatEnabled: false });
  stepEngineFrames(engine, 60, STEP_DT_24_FPS);
  assert.equal(
    countFireColorStats(stageCanvas.lastImageData, 0, 0, 35, stageCanvas.height).purple,
    0,
    'Disabling Overheat must remove all purple pixels',
  );
}

/**
 * Проверяет плавный переход Home -> Chat, живую смену pixelSize, отключение огня и узкий split-режим.
 */
function verifyPixelEmberTransitionsAndSplit(engine, stageCanvas) {
  engine.updateStageState({ mode: 'home', targetIntensity: 0, modelTier: 1, visible: true });
  stepEngineFrames(engine, 40, STEP_DT_24_FPS);

  engine.updateStageState({ mode: 'chat', targetIntensity: 1, modelTier: 1, visible: true });
  stepEngineFrames(engine, 2, STEP_DT_24_FPS);
  const midTopCenterLit = countLitPixels(stageCanvas.lastImageData, FIRE_BACKGROUND_RGB, 55, 0, 85, 6);
  assert.ok(
    midTopCenterLit > 20,
    `Top Home fire wave must smoothly part upward without a hard black center cutout (got ${midTopCenterLit})`,
  );

  stepEngineFrames(engine, 8, STEP_DT_24_FPS);
  const bottomLeftLit = countLitPixels(
    stageCanvas.lastImageData,
    FIRE_BACKGROUND_RGB,
    0,
    stageCanvas.height - 12,
    35,
    stageCanvas.height,
  );
  assert.ok(
    bottomLeftLit > 50,
    `Bottom side flames must not be clipped during Home->Chat transition (got ${bottomLeftLit} lit px)`,
  );

  stepEngineFrames(engine, 20, STEP_DT_24_FPS);
  assert.equal(
    countLitPixels(stageCanvas.lastImageData, FIRE_BACKGROUND_RGB, 35, 0, 106, stageCanvas.height),
    0,
    'Center reading column must have zero checkerboard haze after switching to chat',
  );

  // Живая смена размера пикселя на 16px.
  engine.applyPrefs({ pixelSize: 16, chatFireEnabled: true, overheatEnabled: false });
  stepEngineFrames(engine, 8, STEP_DT_24_FPS);
  assert.equal(stageCanvas.width, Math.ceil(1680 / 16));
  assert.ok(countLitPixels(stageCanvas.lastImageData, FIRE_BACKGROUND_RGB, 0, 0, 30, stageCanvas.height) > 100);

  // Отключение бокового огня в чате -> 0 светящихся пикселей.
  engine.applyPrefs({ chatFireEnabled: false });
  stepEngineFrames(engine, 4, STEP_DT_24_FPS);
  assert.equal(
    countLitPixels(stageCanvas.lastImageData, FIRE_BACKGROUND_RGB, 0, 0, stageCanvas.width, stageCanvas.height),
    0,
  );

  // Узкий split без полей по бокам -> автоскрытие огня (0 светящихся пикселей).
  engine.applyPrefs({ pixelSize: 12, chatFireEnabled: true });
  engine.resizeStage({
    widthPx: 361,
    heightPx: 960,
    colLeftCell: 0,
    colRightCell: 31,
    occlX0: -1,
    occlY0: -1,
    occlX1: -1,
    occlY1: -1,
  });
  stepEngineFrames(engine, 15, STEP_DT_24_FPS);
  assert.equal(
    countLitPixels(stageCanvas.lastImageData, FIRE_BACKGROUND_RGB, 0, 0, stageCanvas.width, stageCanvas.height),
    0,
  );
}

/**
 * Проверяет плавность рендера строки сайдбара на 144 FPS и переход горения в тлеющие угли.
 */
function verifyPixelEmberSidebarRow(engine) {
  const rowCanvas = createMockCanvas();
  engine.addRow(1, rowCanvas, { widthPx: 260, heightPx: 32, kind: 'running', reduced: false });
  stepEngineFrames(engine, 25, STEP_DT_24_FPS);

  const putsBefore144 = rowCanvas.putCount;
  let subtickDiffs = 0;
  let previousRowBytes = new Uint8ClampedArray(rowCanvas.lastImageData.data);

  for (let frameIndex = 0; frameIndex < 18; frameIndex += 1) {
    engine.step(STEP_DT_144_FPS);

    let hasPixelDiff = false;
    const currentBytes = rowCanvas.lastImageData.data;
    for (let byteOffset = 0; byteOffset < currentBytes.length; byteOffset += 4) {
      const isDifferent =
        currentBytes[byteOffset] !== previousRowBytes[byteOffset] ||
        currentBytes[byteOffset + 1] !== previousRowBytes[byteOffset + 1] ||
        currentBytes[byteOffset + 3] !== previousRowBytes[byteOffset + 3];

      if (isDifferent) {
        hasPixelDiff = true;
        break;
      }
    }

    if (hasPixelDiff) {
      subtickDiffs += 1;
    }
    previousRowBytes = new Uint8ClampedArray(currentBytes);
  }

  assert.equal(
    rowCanvas.putCount - putsBefore144,
    18,
    'Sidebar running row must render every frame at 144 FPS with no hidden 16 FPS throttle',
  );
  assert.ok(
    subtickDiffs >= 12,
    `Expected smooth interpolated flame/spark transitions at 144 FPS (got ${subtickDiffs} distinct frames in 18 steps)`,
  );

  engine.updateRow(1, { kind: 'done' });
  stepEngineFrames(engine, 35, STEP_DT_24_FPS);

  const donePutsBefore = rowCanvas.putCount;
  stepEngineFrames(engine, 12, STEP_DT_144_FPS);
  assert.equal(
    rowCanvas.putCount - donePutsBefore,
    12,
    'Sidebar done coals/smoke must render every frame at 144 FPS with no hidden 10 FPS throttle',
  );

  let litRowPixels = 0;
  for (let alphaOffset = 3; alphaOffset < rowCanvas.lastImageData.data.length; alphaOffset += 4) {
    if (rowCanvas.lastImageData.data[alphaOffset] > 0) {
      litRowPixels += 1;
    }
  }
  assert.ok(litRowPixels > 20, 'Sidebar row done coals/smoke should render lit pixels');

  // Перегорание Extra High строки (даже если syncSidebarStates сразу присылает overheatTier: -1)
  // должно сохранять burnTier и догорать с оранжево-фиолетовым оттенком, а Low — без фиолетового.
  engine.applyPrefs({ overheatEnabled: true });
  const xhighRowCanvas = createMockCanvas();
  engine.addRow(2, xhighRowCanvas, { widthPx: 220, heightPx: 32, kind: 'running', overheatTier: 3, instant: true });
  stepEngineFrames(engine, 10, STEP_DT_24_FPS);
  engine.updateRow(2, { kind: 'done', overheatTier: -1 });
  stepEngineFrames(engine, 4, STEP_DT_24_FPS);
  let xhighBurnoutPurple = 0;
  const xhighData = xhighRowCanvas.lastImageData.data;
  for (let offset = 0; offset < xhighData.length; offset += 4) {
    if (xhighData[offset + 3] > 0 && xhighData[offset + 2] > xhighData[offset + 1] + 20 && xhighData[offset] > 80) {
      xhighBurnoutPurple += 1;
    }
  }
  assert.ok(
    xhighBurnoutPurple > 5,
    `Extra High sidebar row burnout must preserve orange-purple overheat tint (got ${xhighBurnoutPurple} purple px)`,
  );

  // То же самое для fadeout (когда завершается открытый прямо сейчас чат)
  const xhighFadeCanvas = createMockCanvas();
  engine.addRow(4, xhighFadeCanvas, { widthPx: 220, heightPx: 32, kind: 'running', overheatTier: 3, instant: true });
  stepEngineFrames(engine, 10, STEP_DT_24_FPS);
  engine.updateRow(4, { kind: 'fadeout' });
  stepEngineFrames(engine, 3, STEP_DT_24_FPS);
  let xhighFadePurple = 0;
  const xhighFadeData = xhighFadeCanvas.lastImageData.data;
  for (let offset = 0; offset < xhighFadeData.length; offset += 4) {
    if (xhighFadeData[offset + 3] > 0 && xhighFadeData[offset + 2] > xhighFadeData[offset + 1] + 20 && xhighFadeData[offset] > 80) {
      xhighFadePurple += 1;
    }
  }
  assert.ok(
    xhighFadePurple > 5,
    `Extra High sidebar row fadeout must preserve orange-purple overheat tint (got ${xhighFadePurple} purple px)`,
  );

  const lowRowCanvas = createMockCanvas();
  engine.addRow(3, lowRowCanvas, { widthPx: 220, heightPx: 32, kind: 'running', overheatTier: 0, instant: true });
  stepEngineFrames(engine, 10, STEP_DT_24_FPS);
  engine.updateRow(3, { kind: 'done', overheatTier: -1 });
  stepEngineFrames(engine, 4, STEP_DT_24_FPS);
  let lowBurnoutPurple = 0;
  const lowData = lowRowCanvas.lastImageData.data;
  for (let offset = 0; offset < lowData.length; offset += 4) {
    if (lowData[offset + 3] > 0 && lowData[offset + 2] > lowData[offset + 1] + 20 && lowData[offset] > 80) {
      lowBurnoutPurple += 1;
    }
  }
  assert.equal(lowBurnoutPurple, 0, 'Low-tier sidebar row burnout must NOT show purple overheat pixels');

  engine.removeRow(2);
  engine.removeRow(3);
  engine.removeRow(4);
}

/**
 * Проверяет геометрию вертикального 4x4 Bayer-перехода сверху вниз (Чат A -> Огонь -> Чат B):
 * размер ячейки должен 1-в-1 совпадать с настройкой pixelSize (8/12/16 px), в начале виден только
 * чат A, в конце — только чат B, а вдоль горизонтального шва смены слоя все ячейки строго закрыты
 * сплошным непрозрачным ядром огня (0 перекрытия текста и 0 видимого шва).
 */
function verifyPixelEmberFireWaveMasks(pixelEmberSource) {
  const fireWaveMatch = pixelEmberSource.match(
    /function buildFireWaveTransitionSpec\([^)]*\)\s*\{[\s\S]*?\n\}/,
  );
  assert.ok(fireWaveMatch, 'Could not extract buildFireWaveTransitionSpec from mods/pixel-ember/renderer.js');

  const fireWaveContext = { Math, Number, Uint8ClampedArray, Float32Array };
  fireWaveContext.globalThis = fireWaveContext;
  vm.runInNewContext(
    `'use strict';\n${fireWaveMatch[0]}\nglobalThis.__fw = buildFireWaveTransitionSpec;`,
    fireWaveContext,
  );

  for (const pixelSizePx of [8, 12, 16]) {
    const sizedSpec = fireWaveContext.__fw(pixelSizePx, 960, 1440);
    assert.equal(
      sizedSpec.cellSize,
      pixelSizePx,
      `Transition pixel size must match side fire setting ${pixelSizePx}px`,
    );
    assert.equal(sizedSpec.cols, Math.max(16, Math.ceil(1440 / pixelSizePx)));
    assert.equal(sizedSpec.rows, Math.max(12, Math.ceil(960 / pixelSizePx)));
  }

  const waveSpec = fireWaveContext.__fw(12, 960, 1440);
  assert.ok(
    waveSpec.durationMs >= 500 && waveSpec.durationMs <= 800,
    `Top-to-bottom Bayer fire transition must be ~0.68s (< 1s, got ${waveSpec.durationMs}ms)`,
  );
  assert.ok(
    waveSpec.solidCore >= 0.08 && waveSpec.fireGap >= waveSpec.bandWidth + waveSpec.solidCore - 1e-6,
    'Fire core must fully separate Chat A and Chat B Bayer ramps',
  );
  assert.ok(
    waveSpec.oldPolygonFrom.startsWith('polygon(') &&
    waveSpec.oldPolygonTo.startsWith('polygon(') &&
    waveSpec.newPolygonFrom.startsWith('polygon(') &&
    waveSpec.newPolygonTo.startsWith('polygon('),
    'Transition spec must provide valid CSS clip-path polygons for old and new snapshots',
  );

  let nonOldAtStart = 0;
  let nonNewAtEnd = 0;
  let midOldCount = 0;
  let midFireCount = 0;
  let midNewCount = 0;
  let seamLeakCount = 0;

  const midSwapLine = waveSpec.swapStart + 0.5 * (waveSpec.swapEnd - waveSpec.swapStart);
  const seamHalfMargin = waveSpec.solidCore * 0.45;

  for (let rowIndex = 0; rowIndex < waveSpec.rows; rowIndex += 1) {
    const normY = ((rowIndex + 0.5) * waveSpec.cellSize) / waveSpec.paneHeight;
    for (let colIndex = 0; colIndex < waveSpec.cols; colIndex += 1) {
      if (waveSpec.sampleCellState(colIndex, rowIndex, 0) !== 'old') {
        nonOldAtStart += 1;
      }
      if (waveSpec.sampleCellState(colIndex, rowIndex, 1) !== 'new') {
        nonNewAtEnd += 1;
      }

      const midState = waveSpec.sampleCellState(colIndex, rowIndex, 0.5);
      if (midState === 'old') midOldCount += 1;
      else if (midState === 'fire') midFireCount += 1;
      else if (midState === 'new') midNewCount += 1;

      if (Math.abs(normY - midSwapLine) <= seamHalfMargin && midState !== 'fire') {
        seamLeakCount += 1;
      }
    }
  }

  assert.equal(nonOldAtStart, 0, `Start of transition (p=0) must show 100% Chat A (leaked ${nonOldAtStart} cells)`);
  assert.equal(nonNewAtEnd, 0, `End of transition (p=1) must show 100% Chat B (leaked ${nonNewAtEnd} cells)`);
  assert.equal(
    seamLeakCount,
    0,
    `Horizontal clip-path swap seam must be 100% hidden behind solid fire core (got ${seamLeakCount} leaked cells)`,
  );
  assert.ok(
    midOldCount > 50 && midFireCount > 200 && midNewCount > 50,
    `Midpoint (p=0.5) must display all 3 vertical Bayer zones (old=${midOldCount}, fire=${midFireCount}, new=${midNewCount})`,
  );

  // Палитра перехода зависит от активности чата и ступени перегрева (idle / low / medium / high / xhigh)
  assert.equal(waveSpec.resolvePaletteKey(false, 3, false, 3, true), 'idle', 'Idle -> Idle must always use muted idle palette');
  assert.equal(waveSpec.resolvePaletteKey(false, 3, false, 3, false), 'idle', 'Idle -> Idle with overheat off must still use idle palette');
  assert.equal(waveSpec.resolvePaletteKey(true, 0, false, 2, true), 'low', 'Running Low -> Idle must use low palette');
  assert.equal(waveSpec.resolvePaletteKey(true, 1, false, 2, true), 'medium', 'Running Medium -> Idle must use medium palette');
  assert.equal(waveSpec.resolvePaletteKey(true, 2, false, 0, true), 'high', 'Running High -> Idle must use high palette');
  assert.equal(waveSpec.resolvePaletteKey(true, 3, false, 0, true), 'xhigh', 'Running XHigh -> Idle must use purple xhigh palette');
  assert.equal(waveSpec.resolvePaletteKey(false, 0, true, 3, true), 'xhigh', 'Idle -> Running XHigh must use purple xhigh palette');
  assert.equal(waveSpec.resolvePaletteKey(true, 2, true, 3, true), 'xhigh', 'Running High -> Running XHigh must match target XHigh');
  assert.equal(waveSpec.resolvePaletteKey(true, 3, false, 0, false), 'high', 'Running with overheat off must fall back to classic high fire');
}

function testPixelEmberEngineInVm() {
  const pixelEmberSource = fs.readFileSync(path.join(REPO_ROOT, 'mods', 'pixel-ember', 'renderer.js'), 'utf8');
  const engineMatch = pixelEmberSource.match(/function createPixelEmberEngine\(\)\s*\{[\s\S]*?\n\}/);
  assert.ok(engineMatch, 'Could not extract createPixelEmberEngine from mods/pixel-ember/renderer.js');

  const vmContext = {
    Math,
    Uint32Array,
    Float32Array,
    Uint8ClampedArray,
    Uint8Array,
    Map,
    Set,
    Array,
    Object,
    Number,
    Boolean,
    String,
    parseInt,
    isNaN,
  };
  vmContext.globalThis = vmContext;
  vm.runInNewContext(`'use strict';\n${engineMatch[0]}\nglobalThis.__createEngine = createPixelEmberEngine;\nglobalThis.__eng = createPixelEmberEngine();`, vmContext);
  const engine = vmContext.__eng;

  const stageCanvas = createMockCanvas();
  engine.setStage(stageCanvas, {
    widthPx: 1680,
    heightPx: 960,
    mode: 'chat',
    intensity: 1,
    targetIntensity: 1,
    colLeftCell: 35,
    colRightCell: 105,
    reduced: false,
    visible: true,
  });
  stepEngineFrames(engine, 15, STEP_DT_24_FPS);
  assert.ok(countLitPixels(stageCanvas.lastImageData, FIRE_BACKGROUND_RGB, 0, 0, 35, stageCanvas.height) > 200);
  assert.equal(countLitPixels(stageCanvas.lastImageData, FIRE_BACKGROUND_RGB, 35, 0, 106, stageCanvas.height), 0);

  verifyPixelEmberOverheat(engine, stageCanvas);
  verifyPixelEmberTransitionsAndSplit(engine, stageCanvas);
  verifyPixelEmberSidebarRow(engine);
  verifyPixelEmberSplitWingsAndAdaptiveFps(vmContext.__createEngine);
  verifyPixelEmberFireWaveMasks(pixelEmberSource);

  console.log('[5/13] Pixel Ember Worker VM, live palettes, split-view, fire-wave VT & sidebar burnout PASSED.');
}

/**
 * Проверяет GPU-оптимизации Pixel Ember: раздельные узкие крылья огня в режиме чата
 * (0 обновлений полноэкранного холста), пропуск неизменившихся кадров и адаптивный FPS в режиме «Авто».
 */
function verifyPixelEmberSplitWingsAndAdaptiveFps(createEngine) {
  const splitEngine = createEngine();
  const fullCanvas = createMockCanvas();
  const leftCanvas = createMockCanvas();
  const rightCanvas = createMockCanvas();
  const surfaceLog = [];

  splitEngine.setStage(fullCanvas, {
    widthPx: 1440,
    heightPx: 900,
    mode: 'chat',
    intensity: 0,
    targetIntensity: 0,
    colLeftCell: 22,
    colRightCell: 98,
    reduced: false,
    visible: true,
    leftCanvas,
    rightCanvas,
    onSurfaceChange: (surface) => surfaceLog.push(surface),
  });

  const lastSurface = surfaceLog[surfaceLog.length - 1];
  assert.equal(lastSurface?.mode, 'wings', 'Chat mode with split canvases must switch to narrow wing surfaces');
  assert.equal(fullCanvas.putCount, 0, 'Full-window canvas must stay untouched while chat renders narrow wings');
  assert.ok(leftCanvas.putCount >= 1 && rightCanvas.putCount >= 1, 'Both wing canvases must render initial frame');
  assert.equal(splitEngine.getStageRecommendedFps(), 24, 'Idle chat stage in Auto FPS must drop to 24 FPS');
  assert.equal(splitEngine.getRowsRecommendedFps(), -1, 'No sidebar rows should report inactive (-1)');

  // Горящая строка в сайдбаре идёт на 60 FPS независимо от спокойного бокового огня (24 FPS)
  const bgRowCanvas = createMockCanvas();
  splitEngine.addRow(1, bgRowCanvas, { widthPx: 200, heightPx: 32, kind: 'running', instant: true });
  assert.equal(splitEngine.getRowsRecommendedFps(), 60, 'Running sidebar row must run at 60 FPS');
  assert.equal(splitEngine.getStageRecommendedFps(), 24, 'Idle side flames must stay at 24 FPS even while a sidebar row burns');
  splitEngine.removeRow(1);

  // При скролле чата «Авто» мгновенно переходит на нативную герцовку (0 = без искусственного лимита)
  splitEngine.pushScroll(1.5);
  assert.equal(splitEngine.getStageRecommendedFps(), 0, 'Active chat scroll must boost Auto FPS to native refresh rate');
  stepEngineFrames(splitEngine, 40, STEP_DT_24_FPS);

  // При активной генерации «Авто» работает на плавных 60 FPS
  splitEngine.updateStageState({ targetIntensity: 1, modelTier: 3 });
  assert.equal(splitEngine.getStageRecommendedFps(), 0, 'Intensity spring ramp-up must boost to native refresh rate');
  stepEngineFrames(splitEngine, 80, STEP_DT_24_FPS);
  assert.equal(splitEngine.getStageRecommendedFps(), 60, 'Steady active burning chat must settle at 60 FPS');

  // В узком окне (нет места для крыльев) холсты прячутся и перестают слать кадры в GPU
  splitEngine.resizeStage({ widthPx: 500, heightPx: 900, colLeftCell: 1, colRightCell: 40 });
  stepEngineFrames(splitEngine, 40, STEP_DT_24_FPS);
  const leftPutsInNarrow = leftCanvas.putCount;
  const rightPutsInNarrow = rightCanvas.putCount;
  stepEngineFrames(splitEngine, 10, STEP_DT_24_FPS);
  assert.equal(leftCanvas.putCount, leftPutsInNarrow, 'Hidden wings in narrow split-view must send 0 GPU uploads');
  assert.equal(rightCanvas.putCount, rightPutsInNarrow, 'Hidden wings in narrow split-view must send 0 GPU uploads');
  assert.equal(surfaceLog[surfaceLog.length - 1]?.mode, 'none', 'Narrow split-view must hide all stage canvases');
}

// ============================================================================
// 7. Тест 6: Движок Extra Send в изолированной Node VM
// ============================================================================

/**
 * Проверяет парсинг пресетов задержки, расчёт времени суток, радиальное меню и выбор пула модели чата.
 */
function verifyExtraSendPresetsRadialAndPools(extraSendCore) {
  const parsedPresets = extraSendCore.parsePresetString('30s, 5m, 15м, 1h, 2ч, bad');
  assert.equal(parsedPresets.length, 5);
  assert.equal(parsedPresets[0].ms, 30_000);
  assert.equal(parsedPresets[3].ms, 3_600_000);

  const noonMs = new Date(2026, 11, 24, 12, 0, 0).getTime();
  assert.equal(new Date(extraSendCore.parseClockTimeToTargetMs('14:30', noonMs)).getDate(), 24);
  assert.equal(new Date(extraSendCore.parseClockTimeToTargetMs('08:15', noonMs)).getDate(), 25);

  // Геометрия 2-узлового радиального меню и hit-test курсора.
  const radialLayout = extraSendCore.computeRadialLayout(1799, 1333, 1920, 1400);
  assert.ok(
    radialLayout.timer.x < radialLayout.cx && radialLayout.timer.y < radialLayout.cy,
    'Timer circle must be Up-Left of Send button',
  );
  assert.ok(
    radialLayout.quota.x > radialLayout.cx && radialLayout.quota.y < radialLayout.cy,
    'Quota circle must be Up-Right of Send button',
  );
  assert.equal(extraSendCore.hitTestRadialPointer(radialLayout.timer.x, radialLayout.timer.y, radialLayout), 'timer');
  assert.equal(extraSendCore.hitTestRadialPointer(radialLayout.quota.x, radialLayout.quota.y, radialLayout), 'quota');
  assert.equal(extraSendCore.hitTestRadialPointer(radialLayout.cx, radialLayout.cy, radialLayout), '');

  const narrowRadialLayout = extraSendCore.computeRadialLayout(370, 500, 400, 700);
  assert.ok(narrowRadialLayout.quota.x <= 400 - 36, 'Narrow viewport must clamp right circle inside window');

  // Автоопределение пула модели (Gemini vs Claude) из Redux-состояния чата.
  const autoModelState = {
    modelSelection: { byConversation: { 'chat-g': { model: 1535 }, 'chat-c': { model: 2001 } } },
    userStatus: {
      cascadeModelConfigData: {
        clientModelConfigs: [
          { label: 'Gemini Neon (XHigh)', modelOrAlias: { choice: { value: 1535 } }, quotaInfo: { remainingFraction: 0.12 } },
          { label: 'Claude Opus 4.6', modelOrAlias: { choice: { value: 2001 } }, quotaInfo: { remainingFraction: 0.85 } },
        ],
      },
    },
  };
  assert.equal(extraSendCore.resolveChatModelPool(autoModelState, 'chat-g'), 'gemini');
  assert.equal(extraSendCore.resolveChatModelPool(autoModelState, 'chat-c'), 'claude');
}

/**
 * Проверяет независимые пороги 5h и 7d, подтверждение сброса квоты с сервера,
 * многосообщенческую очередь и слияние headless RPC-снимка с Redux.
 */
function verifyExtraSendQuotaAndRpc(extraSendCore, baseTimeMs, defaultSettings) {
  const resetSec = Math.floor((baseTimeMs + 3600_000) / 1000);
  const weekResetSec = Math.floor((baseTimeMs + 5 * 86400_000) / 1000);

  const depletedSnapshot = extraSendCore.parseQuotaSnapshotFromRedux(
    buildMockReduxQuotaState(baseTimeMs, 0, resetSec, 0.52, weekResetSec),
    baseTimeMs,
  );
  assert.equal(Math.round(depletedSnapshot.pools.gemini.b5h.remainingPct), 0);
  assert.equal(Math.round(depletedSnapshot.pools.gemini.b7d.remainingPct), 52);
  assert.equal(Math.round(depletedSnapshot.pools.claude.b5h.remainingPct), 100);

  // Независимые пороги 5h=15% и 7d=3% (включая пользовательские переопределения и блокировку баннером).
  const snap5h14 = extraSendCore.parseQuotaSnapshotFromRedux(buildMockReduxQuotaState(baseTimeMs, 0.14, resetSec, 0.52, weekResetSec), baseTimeMs);
  const snap5h15 = extraSendCore.parseQuotaSnapshotFromRedux(buildMockReduxQuotaState(baseTimeMs, 0.15, resetSec, 0.52, weekResetSec), baseTimeMs);
  const snap5h40 = extraSendCore.parseQuotaSnapshotFromRedux(buildMockReduxQuotaState(baseTimeMs, 0.40, resetSec, 0.80, weekResetSec), baseTimeMs);
  const snap7d12 = extraSendCore.parseQuotaSnapshotFromRedux(buildMockReduxQuotaState(baseTimeMs, 1.0, 0, 0.12, weekResetSec), baseTimeMs);
  const snap7d2 = extraSendCore.parseQuotaSnapshotFromRedux(buildMockReduxQuotaState(baseTimeMs, 1.0, 0, 0.02, weekResetSec), baseTimeMs);
  const snap7d3 = extraSendCore.parseQuotaSnapshotFromRedux(buildMockReduxQuotaState(baseTimeMs, 1.0, 0, 0.03, weekResetSec), baseTimeMs);
  const snap7d4 = extraSendCore.parseQuotaSnapshotFromRedux(buildMockReduxQuotaState(baseTimeMs, 1.0, 0, 0.04, weekResetSec), baseTimeMs);

  assert.equal(extraSendCore.shouldSendImmediatelyByQuota(snap5h14, 'gemini', defaultSettings).immediate, false, '5h=14% < 15% must wait');
  assert.equal(extraSendCore.shouldSendImmediatelyByQuota(snap5h15, 'gemini', defaultSettings).immediate, true, '5h=15% >= 15% must send immediately');
  assert.equal(extraSendCore.shouldSendImmediatelyByQuota(snap7d12, 'gemini', defaultSettings).immediate, true, '5h=100%, 7d=12% MUST send immediately (12% weekly is plenty, >= 3% default!)');
  assert.equal(extraSendCore.shouldSendImmediatelyByQuota(snap7d2, 'gemini', defaultSettings).immediate, false, '7d=2% < 3% must wait even if 5h=100%');
  assert.equal(extraSendCore.shouldSendImmediatelyByQuota(snap7d3, 'gemini', defaultSettings).immediate, true, '7d=3% >= 3% must send immediately');
  assert.equal(extraSendCore.shouldSendImmediatelyByQuota(snap7d4, 'gemini', { quotaThreshold5hPct: 15, quotaThreshold7dPct: 5 }).immediate, false, '7d=4% < custom 7d=5% must wait');
  assert.equal(extraSendCore.shouldSendImmediatelyByQuota(snap5h40, 'gemini', { quotaThreshold5hPct: 50, quotaThreshold7dPct: 3 }).immediate, false, '5h=40% < custom 5h=50% must wait');
  assert.equal(extraSendCore.shouldSendImmediatelyByQuota(snap5h40, 'gemini', { quotaThreshold5hPct: 40, quotaThreshold7dPct: 3 }).immediate, true, '5h=40% >= custom 5h=40% must send immediately');
  assert.equal(extraSendCore.shouldSendImmediatelyByQuota(snap5h40, 'gemini', defaultSettings, { hasBanner: true }).immediate, false, 'Quota banner lock prevents immediate send');

  const quotaQueueItem = {
    id: 'q1',
    text: 'Do task 1',
    mode: 'quota-reset',
    status: 'pending',
    cascadeId: 'chat-a',
    createdAt: baseTimeMs + 1000,
    enqueuedAt: baseTimeMs + 1000,
    pool: 'gemini',
    baseline: extraSendCore.buildQuotaBaseline(depletedSnapshot, 'gemini', defaultSettings),
    resetConfirmedAt: 0,
  };

  // Таймер вышел, но кэш Redux устарел -> отправка запрещена, нужен запрос на сервер.
  const afterTimerMs = baseTimeMs + 3630_000;
  const staleEval = extraSendCore.evaluateQuotaReset(quotaQueueItem, depletedSnapshot, defaultSettings, afterTimerMs);
  assert.equal(staleEval.ready, false, 'Must NEVER fire on elapsed timer with stale cache');
  assert.equal(staleEval.needsRefresh, true);

  // Свежий ответ сервера, но квота всё ещё ниже порога -> отправка запрещена.
  const stillZeroSnap = extraSendCore.parseQuotaSnapshotFromRedux(buildMockReduxQuotaState(afterTimerMs, 0, resetSec, 0.52, weekResetSec), afterTimerMs);
  assert.equal(extraSendCore.evaluateQuotaReset(quotaQueueItem, stillZeroSnap, defaultSettings, afterTimerMs + 1000).ready, false, 'Must NEVER fire when fresh server says 0%');

  const still12Snap = extraSendCore.parseQuotaSnapshotFromRedux(buildMockReduxQuotaState(afterTimerMs + 5000, 0.12, resetSec, 0.52, weekResetSec), afterTimerMs + 5000);
  assert.equal(extraSendCore.evaluateQuotaReset(quotaQueueItem, still12Snap, defaultSettings, afterTimerMs + 6000).ready, false, 'Must NEVER fire when fresh server says 5h=12% (< 15%)');

  // 5h восстановился, но недельный 7d ниже 3% -> отправка запрещена.
  const weeklyLowSnap = extraSendCore.parseQuotaSnapshotFromRedux(buildMockReduxQuotaState(afterTimerMs + 15000, 1.0, 0, 0.02, weekResetSec), afterTimerMs + 15000);
  assert.equal(extraSendCore.evaluateQuotaReset(quotaQueueItem, weeklyLowSnap, defaultSettings, afterTimerMs + 16000).ready, false, 'Must NOT fire when 7d is 2% (< 3%)');

  // Оба окна выше порогов -> сброс подтверждён.
  const resetWith10WeeklySnap = extraSendCore.parseQuotaSnapshotFromRedux(buildMockReduxQuotaState(afterTimerMs + 20000, 1.0, 0, 0.10, weekResetSec), afterTimerMs + 20000);
  assert.equal(extraSendCore.evaluateQuotaReset(quotaQueueItem, resetWith10WeeklySnap, defaultSettings, afterTimerMs + 21000).ready, true, 'Must fire when 5h=100% and 7d=10% (>= 3%)');

  const confirmedResetSnap = extraSendCore.parseQuotaSnapshotFromRedux(buildMockReduxQuotaState(afterTimerMs + 30000, 0.97, 0, 0.52, weekResetSec), afterTimerMs + 30000);
  const confirmedEval = extraSendCore.evaluateQuotaReset(quotaQueueItem, confirmedResetSnap, defaultSettings, afterTimerMs + 31000);
  assert.equal(confirmedEval.ready, true, 'Must confirm reset when fresh server reports 5h >= 15% and 7d >= 3%');

  // Многосообщенческая пачка: после первой отправки требуется быстрая повторная сверка и re-arm при просадке.
  const batchSecondItem = { ...quotaQueueItem, id: 'q2', text: 'Do task 2', resetConfirmedAt: afterTimerMs + 30000 };
  const firstSentAtMs = afterTimerMs + 32000;
  const reverifyEval = extraSendCore.evaluateQuotaReset(
    batchSecondItem,
    confirmedResetSnap,
    defaultSettings,
    firstSentAtMs + 10000,
    firstSentAtMs,
  );
  assert.equal(reverifyEval.ready, false);
  assert.equal(reverifyEval.needsRefresh, true);
  assert.ok(reverifyEval.nextPollMs <= 6000, `Multi-chat post-send verify must poll fast, got ${reverifyEval.nextPollMs}ms`);

  const postSend82Snap = extraSendCore.parseQuotaSnapshotFromRedux(
    buildMockReduxQuotaState(firstSentAtMs + 12000, 0.82, resetSec + 18000, 0.50, weekResetSec),
    firstSentAtMs + 12000,
  );
  assert.equal(extraSendCore.evaluateQuotaReset(batchSecondItem, postSend82Snap, defaultSettings, firstSentAtMs + 13000, firstSentAtMs).ready, true);

  const postSend10Snap = extraSendCore.parseQuotaSnapshotFromRedux(
    buildMockReduxQuotaState(firstSentAtMs + 12000, 0.10, resetSec + 18000, 0.50, weekResetSec),
    firstSentAtMs + 12000,
  );
  const rearmEval = extraSendCore.evaluateQuotaReset(batchSecondItem, postSend10Snap, defaultSettings, firstSentAtMs + 13000, firstSentAtMs);
  assert.equal(rearmEval.ready, false);
  assert.equal(rearmEval.rearm, true);

  // Слияние headless RPC-ответа getUserStatus с прежним 7d-снимком из Redux.
  const rpcRecoveredSnap = extraSendCore.parseQuotaSnapshotFromRpcUserStatus(
    {
      userStatus: {
        cascadeModelConfigData: {
          clientModelConfigs: [
            { label: 'Gemini Neon (XHigh)', quotaInfo: { remainingFraction: 1.0, resetTime: { seconds: BigInt(resetSec + 18000) } } },
            { label: 'Claude Opus 4.6', quotaInfo: { remainingFraction: 0.42, resetTime: { seconds: BigInt(weekResetSec) } } },
          ],
        },
      },
    },
    afterTimerMs + 25000,
  );
  assert.equal(rpcRecoveredSnap.isFallback, false, 'Live RPC forceRefresh snapshot must count as real server data');
  assert.equal(Math.round(rpcRecoveredSnap.pools.gemini.b5h.remainingPct), 100);

  const oldLowWeeklySnap = extraSendCore.parseQuotaSnapshotFromRedux(buildMockReduxQuotaState(baseTimeMs, 0, resetSec, 0.02, weekResetSec), baseTimeMs);
  const mergedPreservesWeekly = extraSendCore.mergeQuotaSnapshots(oldLowWeeklySnap, rpcRecoveredSnap);
  assert.equal(
    extraSendCore.evaluatePoolThresholds(mergedPreservesWeekly, 'gemini', defaultSettings).ok,
    false,
    'Merged RPC+Redux snap MUST preserve low 7d=2% (< 3%)',
  );

  const mergedReadySnap = extraSendCore.mergeQuotaSnapshots(depletedSnapshot, rpcRecoveredSnap);
  assert.equal(
    extraSendCore.evaluateQuotaReset(quotaQueueItem, mergedReadySnap, defaultSettings, afterTimerMs + 26000).ready,
    true,
    'Headless RPC reset with healthy 7d must confirm reset!',
  );

  // Экспоненциальный backoff повторных попыток.
  assert.equal(extraSendCore.computeRetryBackoffMs(0), 4000);
  assert.equal(extraSendCore.computeRetryBackoffMs(1), 8000);
  assert.equal(extraSendCore.computeRetryBackoffMs(4), 60000);
  assert.equal(extraSendCore.computeRetryBackoffMs(99), 60000);
}

/**
 * Проверяет планировщик таймеров, политики пропущенных задач, FIFO-выбор свободного чата,
 * строгое подтверждение доставки и проверку блокировки модели в userStatus.
 */
function verifyExtraSendSchedulerAndDelivery(extraSendCore, baseTimeMs, defaultSettings) {
  const timerItemDue = {
    id: 't1',
    text: 'Ping',
    mode: 'timer',
    status: 'pending',
    cascadeId: 'chat-a',
    createdAt: baseTimeMs,
    sendAt: baseTimeMs + 10_000,
    recoveredFromStorage: false,
  };
  assert.equal(extraSendCore.evaluateScheduledItem(timerItemDue, defaultSettings, baseTimeMs + 5_000).ready, false);
  assert.equal(extraSendCore.evaluateScheduledItem(timerItemDue, defaultSettings, baseTimeMs + 11_000).ready, true);

  const missedTimerItem = { ...timerItemDue, recoveredFromStorage: true };
  assert.equal(extraSendCore.evaluateScheduledItem(missedTimerItem, { missedSchedulePolicy: 'send-recent' }, baseTimeMs + 30 * 60_000).missed, true);
  assert.equal(extraSendCore.evaluateScheduledItem(missedTimerItem, { missedSchedulePolicy: 'always-send' }, baseTimeMs + 30 * 60_000).ready, true);

  const otherChatTimerItem = {
    id: 't2',
    text: 'Other chat',
    mode: 'timer',
    status: 'pending',
    cascadeId: 'chat-b',
    createdAt: baseTimeMs + 2000,
    sendAt: baseTimeMs + 10_000,
  };

  // Чат A занят -> диспетчер пропускает его и берёт задачу для свободного чата B.
  const selectedItem = extraSendCore.selectNextDispatchableItem([timerItemDue, otherChatTimerItem], {
    paused: false,
    nowMs: baseTimeMs + 15_000,
    settings: defaultSettings,
    activeChatId: 'chat-a',
    isChatRunning: (cascadeId) => cascadeId === 'chat-a',
  });
  assert.equal(selectedItem?.id, 't2');

  assert.equal(
    extraSendCore.selectNextDispatchableItem([timerItemDue, otherChatTimerItem], {
      paused: true,
      nowMs: baseTimeMs + 15_000,
      settings: defaultSettings,
    }),
    null,
  );

  // Задача в backoff-паузе пропускается до наступления nextAttemptAt.
  const backoffTimerItem = { ...timerItemDue, nextAttemptAt: baseTimeMs + 20_000 };
  assert.equal(
    extraSendCore.selectNextDispatchableItem([backoffTimerItem], {
      paused: false,
      nowMs: baseTimeMs + 15_000,
      settings: defaultSettings,
      activeChatId: 'chat-a',
    }),
    null,
  );
  assert.equal(
    extraSendCore.selectNextDispatchableItem([backoffTimerItem], {
      paused: false,
      nowMs: baseTimeMs + 21_000,
      settings: defaultSettings,
      activeChatId: 'chat-a',
    })?.id,
    't1',
  );

  // Регрессионные тесты подтверждения доставки и проверки устаревшей блокировки в userStatus.
  assert.equal(
    extraSendCore.isDeliveryConfirmed({ wasBusyBefore: false, isBusyAfter: false, afterText: 'продолжайпродолжай' }),
    false,
    'Duplicated text must NEVER confirm delivery!',
  );
  assert.equal(
    extraSendCore.isDeliveryConfirmed({ wasBusyBefore: false, isBusyAfter: false, afterText: 'продолжай' }),
    false,
    'Unchanged text must NOT confirm delivery',
  );
  assert.equal(
    extraSendCore.isDeliveryConfirmed({ wasBusyBefore: true, isBusyAfter: true, afterText: 'продолжай' }),
    false,
    'Already-busy chat with uncleared text must NOT confirm delivery',
  );
  assert.equal(
    extraSendCore.isDeliveryConfirmed({ wasBusyBefore: false, isBusyAfter: false, afterText: '' }),
    true,
    'Cleared composer confirms delivery',
  );
  assert.equal(
    extraSendCore.isDeliveryConfirmed({ wasBusyBefore: false, isBusyAfter: true, afterText: 'продолжай' }),
    true,
    'Idle->Running transition confirms delivery',
  );

  const blockedUserStatusState = {
    modelSelection: { byConversation: { 'chat-a': { model: 1535 } } },
    userStatus: {
      cascadeModelConfigData: {
        clientModelConfigs: [
          { label: 'Gemini Neon (XHigh)', modelOrAlias: { choice: { value: 1535 } }, quotaInfo: { remainingFraction: 0 } },
          { label: 'Claude Opus', modelOrAlias: { choice: { value: 2001 } }, quotaInfo: { remainingFraction: 1 } },
        ],
      },
    },
  };
  assert.equal(
    extraSendCore.getUserStatusModelQuota(blockedUserStatusState, 'chat-a', 'gemini').blocked,
    true,
    'Must detect stale 0% userStatus lock on active model',
  );
  blockedUserStatusState.userStatus.cascadeModelConfigData.clientModelConfigs[0].quotaInfo.remainingFraction = 1;
  assert.equal(
    extraSendCore.getUserStatusModelQuota(blockedUserStatusState, 'chat-a', 'gemini').blocked,
    false,
    'Must detect unlocked userStatus after Refresh',
  );
}

function verifyExtraSendAttachments(extraSendCore) {
  const sampleAttachments = {
    media: [
      {
        mimeType: 'image/png',
        description: 'screenshot.png',
        uri: 'file:///C:/temp/screenshot.png',
        previewDataUrl: 'data:image/png;base64,AAAA',
        thumbnailBase64: 'AAAA',
        payloadBase64: 'BBBB',
      },
      {
        mimeType: 'application/pdf',
        description: 'spec.pdf',
        uri: 'file:///C:/temp/spec.pdf',
      },
    ],
    lexicalStateJson: {
      root: {
        type: 'root',
        children: [
          {
            type: 'paragraph',
            children: [
              { type: 'contextScopeItemMention', value: 'renderer.js', data: { mentionText: 'renderer.js' } },
              { type: 'beautifulMention', value: '[Quote]', data: { quote: 'selected line' } },
              { type: 'contextScopeItemMention', value: 'auto', data: { autoContext: 'true' } },
            ],
          },
        ],
      },
    },
    reviewComments: {
      files: {
        'file:///d:/project/app.js': [{ commentId: 'c1', comment: 'Fix bug' }, { commentId: 'c2', comment: 'Add test' }],
      },
      artifacts: [
        { artifactSourceUri: 'file:///c:/brain/plan.md', comments: [{ id: 'a1', comment: 'Looks good' }] },
      ],
      diffs: {},
    },
    attachedContext: {
      scopeKey: 'chat-a',
      entries: {
        terminal: { label: 'Терминал', blocks: [{ content: 'npm test' }] },
      },
    },
  };

  const summary = extraSendCore.summarizeComposerAttachments(sampleAttachments);
  assert.equal(summary.imageCount, 1);
  assert.equal(summary.fileCount, 1);
  assert.equal(summary.mediaCount, 2);
  assert.equal(summary.mentionCount, 1, 'autoContext mentions must be ignored');
  assert.equal(summary.quoteCount, 1);
  assert.equal(summary.commentCount, 3);
  assert.equal(summary.contextCount, 1);
  assert.equal(summary.totalCount, 8);
  assert.ok(summary.shortLabel.includes('1 фото'));
  assert.ok(summary.shortLabel.includes('1 файл'));
  assert.ok(summary.shortLabel.includes('3 комм.'));

  // Сообщения без текста, но с вложениями (фото/комментарии) считаются валидными для очереди.
  assert.equal(extraSendCore.hasQueueablePayload('', sampleAttachments), true);
  assert.equal(extraSendCore.hasQueueablePayload('   ', null), false);
  assert.equal(extraSendCore.hasQueueablePayload('Привет', null), true);

  // Строгая проверка доставки для сообщений без текста: если вложения ещё в composer, отправка НЕ подтверждена!
  assert.equal(
    extraSendCore.isDeliveryConfirmed({ wasBusyBefore: false, isBusyAfter: false, afterText: '', afterAttachmentCount: 1 }),
    false,
    'Leftover attachment in empty-text composer must NOT confirm delivery',
  );
  assert.equal(
    extraSendCore.isDeliveryConfirmed({ wasBusyBefore: false, isBusyAfter: false, afterText: '', afterAttachmentCount: 0 }),
    true,
    'Empty text and zero attachments confirms delivery',
  );

  // Облегчение тяжёлых байтов для резервной записи в localStorage сохраняет uri и метаданные.
  const stripped = extraSendCore.stripHeavyMediaForLocalStorage([{ id: 'x1', text: '', attachments: sampleAttachments }]);
  assert.equal(stripped[0].attachments.media[0].payloadBase64, '');
  assert.equal(stripped[0].attachments.media[0].thumbnailBase64, '');
  assert.equal(stripped[0].attachments.media[0].uri, 'file:///C:/temp/screenshot.png');

  // Логика замены серой неактивной кнопки отправки на активную ⚡ при исчерпании лимитов.
  const zeroQuotaSnap = { pools: { gemini: { fiveHour: { pct: 0 }, weekly: { pct: 40 } } } };
  const okQuotaSnap = { pools: { gemini: { fiveHour: { pct: 55 }, weekly: { pct: 70 } } } };
  assert.equal(
    extraSendCore.shouldShowQuotaSendButton({
      enabled: true,
      hasSendButton: true,
      isSendButtonDisabled: true,
      hasQuotaOrCredits: false,
      quotaSnapshot: okQuotaSnap,
      pool: 'gemini',
    }),
    true,
    'Disabled send button with hasQuotaOrCredits=false must show active ⚡ quota button',
  );
  assert.equal(
    extraSendCore.shouldShowQuotaSendButton({
      enabled: true,
      hasSendButton: true,
      isSendButtonDisabled: true,
      hasQuotaOrCredits: true,
      quotaSnapshot: zeroQuotaSnap,
      pool: 'gemini',
    }),
    true,
    'Disabled send button with 0% 5h quota must show active ⚡ quota button',
  );
  assert.equal(
    extraSendCore.shouldShowQuotaSendButton({
      enabled: true,
      hasSendButton: true,
      isSendButtonDisabled: true,
      hasQuotaOrCredits: true,
      quotaSnapshot: okQuotaSnap,
      pool: 'gemini',
    }),
    false,
    'Empty input with available quota must keep native gray disabled button',
  );
  assert.equal(
    extraSendCore.shouldShowQuotaSendButton({
      enabled: true,
      hasSendButton: true,
      isSendButtonDisabled: false,
      hasQuotaOrCredits: false,
      quotaSnapshot: zeroQuotaSnap,
      pool: 'gemini',
    }),
    false,
    'Enabled native send button must never be overlaid',
  );
  assert.equal(
    extraSendCore.shouldShowQuotaSendButton({
      enabled: true,
      hasSendButton: true,
      isSendButtonDisabled: true,
      isSignedIn: false,
      hasQuotaOrCredits: false,
      quotaSnapshot: zeroQuotaSnap,
      pool: 'gemini',
    }),
    false,
    'Signed-out state must NOT show quota-send button',
  );
  assert.equal(
    extraSendCore.shouldShowQuotaSendButton({
      enabled: false,
      hasSendButton: true,
      isSendButtonDisabled: true,
      hasQuotaOrCredits: false,
      quotaSnapshot: zeroQuotaSnap,
      pool: 'gemini',
    }),
    false,
    'Disabled setting must turn off ⚡ quota-send button',
  );

  // hasNoQuotaOrCredits=true всегда переводит нажатие ⚡ в очередь, даже если кэш квоты устарел.
  const lockedDecision = extraSendCore.shouldSendImmediatelyByQuota(
    { updatedAt: 1000, pools: { gemini: { fiveHour: { pct: 80 }, weekly: { pct: 80 } } } },
    'gemini',
    { quotaThreshold5hPct: 15, quotaThreshold7dPct: 3 },
    { hasNoQuotaOrCredits: true },
  );
  assert.equal(lockedDecision.immediate, false);
  assert.equal(lockedDecision.reason, 'composer-locked');

  // Прямая headless RPC-доставка: разрешена для текста и медиа в существующих чатах, фоллбэк на UI для __home__/комментариев/@упоминаний.
  assert.equal(
    extraSendCore.canDeliverViaDirectRpc({ cascadeId: 'chat-123', text: 'Привет', attachments: null }),
    true,
    'Plain text in existing chat must use fast direct RPC',
  );
  assert.equal(
    extraSendCore.canDeliverViaDirectRpc({
      cascadeId: 'chat-123',
      text: '',
      attachments: { media: [{ mimeType: 'image/png', uri: 'file:///tmp/a.png' }], lexicalStateJson: null, reviewComments: null, attachedContext: null },
    }),
    true,
    'Photo-only message in existing chat must use fast direct RPC',
  );
  assert.equal(
    extraSendCore.canDeliverViaDirectRpc({ cascadeId: '__home__', text: 'Новый чат', attachments: null }),
    false,
    'Home draft without cascadeId must use UI path',
  );
  assert.equal(
    extraSendCore.canDeliverViaDirectRpc({ cascadeId: 'chat-123', text: 'Правка', attachments: sampleAttachments }),
    false,
    'Message with reviewComments / lexical mentions / attachedContext must fall back to UI composer',
  );
  assert.equal(extraSendCore.isQuotaRpcErrorMessage(new Error('RESOURCE_EXHAUSTED: baseline model quota')), true);
  assert.equal(extraSendCore.isQuotaRpcErrorMessage(new Error('Cannot encode field visible_cells')), false);
  assert.equal(
    extraSendCore.resolveModelValueForChat(
      { modelSelection: { default: { model: 1535 }, byConversation: { 'chat-a': { model: 1532 } } } },
      'chat-a',
    ),
    1532,
  );
  assert.equal(
    extraSendCore.resolveModelValueForChat(
      { modelSelection: { default: { model: 1535 }, byConversation: {} } },
      'chat-unknown',
    ),
    1535,
  );
}

function testExtraSendEngineInVm() {
  const extraSendSource = fs.readFileSync(path.join(REPO_ROOT, 'mods', 'extra-send', 'renderer.js'), 'utf8');
  const coreMatch = extraSendSource.match(/function createExtraSendCore\(\)\s*\{[\s\S]*?\n\}/);
  assert.ok(coreMatch, 'Could not extract createExtraSendCore from mods/extra-send/renderer.js');

  const vmContext = {
    Math,
    Date,
    Map,
    Set,
    Array,
    Object,
    Number,
    Boolean,
    String,
    parseInt,
    parseFloat,
    isNaN,
    BigInt,
  };
  vmContext.globalThis = vmContext;
  vm.runInNewContext(`'use strict';\n${coreMatch[0]}\nglobalThis.__es = createExtraSendCore();`, vmContext);
  const extraSendCore = vmContext.__es;

  const baseTimeMs = 1_798_100_000_000;
  const defaultSettings = {
    quotaThreshold5hPct: 15,
    quotaThreshold7dPct: 3,
    quotaPollNormalSeconds: 60,
    quotaPollNearSeconds: 15,
    waitForIdleBeforeNext: true,
    queueGapSeconds: 3,
    autoSwitchChat: true,
  };

  verifyExtraSendPresetsRadialAndPools(extraSendCore);
  verifyExtraSendQuotaAndRpc(extraSendCore, baseTimeMs, defaultSettings);
  verifyExtraSendSchedulerAndDelivery(extraSendCore, baseTimeMs, defaultSettings);
  verifyExtraSendAttachments(extraSendCore);

  console.log(
    '[6/13] Extra Send Core VM (timers, server-verified quota reset, headless RPC merge, multi-chat batch, attachments/comments, re-arm, FIFO, strict confirm & userStatus lock) PASSED.',
  );
}

// ============================================================================
// 8. Тест 7: Движок Separator в изолированной Node VM
// ============================================================================

function testSeparatorEngineInVm() {
  const separatorSource = fs.readFileSync(path.join(REPO_ROOT, 'mods', 'separator', 'renderer.js'), 'utf8');
  const coreMatch = separatorSource.match(/function createSeparatorCore\(\)\s*\{[\s\S]*?\n\}/);
  assert.ok(coreMatch, 'Could not extract createSeparatorCore from mods/separator/renderer.js');

  const vmContext = {
    Math,
    Map,
    Set,
    Array,
    Object,
    Number,
    Boolean,
    String,
  };
  vmContext.globalThis = vmContext;
  vm.runInNewContext(`'use strict';\n${coreMatch[0]}\nglobalThis.__sep = createSeparatorCore();`, vmContext);
  const sep = vmContext.__sep;

  // Строим реалистичный mock ModelContext (как в живом Antigravity: с 4-уровневыми, 3-уровневыми, одиночными и Orchestrator).
  const neonLow = { label: 'Gemini Neon (Low)', value: 1534, modelId: 'gemini-4-neon-low', disabled: false, tagTitle: 'New', iconDetails: { uri: 'gemini.png' } };
  const neonMed = { label: 'Gemini Neon (Medium)', value: 1533, modelId: 'gemini-4-neon-medium', disabled: false, tagTitle: 'New', iconDetails: { uri: 'gemini.png' } };
  const neonHigh = { label: 'Gemini Neon (High)', value: 1532, modelId: 'gemini-4-neon-high', disabled: false, tagTitle: 'New', iconDetails: { uri: 'gemini.png' } };
  const neonXHigh = { label: 'Gemini Neon (XHigh)', value: 1535, modelId: 'gemini-4-neon-xhigh', disabled: false, tagTitle: 'New', iconDetails: { uri: 'gemini.png' } };

  const carbonLow = { label: 'Gemini Carbon (Low)', value: 1438, modelId: 'gemini-4-carbon-low', disabled: false, iconDetails: { uri: 'gemini.png' } };
  const carbonMed = { label: 'Gemini Carbon (Medium)', value: 1437, modelId: 'gemini-4-carbon-medium', disabled: false, iconDetails: { uri: 'gemini.png' } };
  const carbonHigh = { label: 'Gemini Carbon (High)', value: 1427, modelId: 'gemini-4-carbon-high', disabled: false, iconDetails: { uri: 'gemini.png' } };

  const claudeLow = { label: 'Claude Opus 5.5 (Low)', value: 1400, modelId: 'claude-opus-5-5-low', disabled: false, iconDetails: { uri: 'claude.svg' } };
  const claudeMed = { label: 'Claude Opus 5.5 (Medium)', value: 1401, modelId: 'claude-opus-5-5-medium', disabled: false, iconDetails: { uri: 'claude.svg' } };
  const claudeHigh = { label: 'Claude Opus 5.5 (High)', value: 1402, modelId: 'claude-opus-5-5-high', disabled: false, iconDetails: { uri: 'claude.svg' } };

  const heliumLow = { label: 'Gemini Helium (Low)', value: 1558, modelId: 'gemini-helium-low', disabled: false, iconDetails: { uri: 'gemini.png' } };
  const heliumXHigh = { label: 'Gemini Helium (XHigh)', value: 1559, modelId: 'gemini-helium-xhigh', disabled: false, iconDetails: { uri: 'gemini.png' } };

  const fastLite = { label: 'Gemini Fast Lite', value: 1999, modelId: 'gemini-fast-lite', disabled: false, iconDetails: { uri: 'gemini.png' } };
  const orchNeon = { label: 'Orchestrator (Neon)', value: 1537, modelId: 'gemini-pro-orchestrator-neon', disabled: false, tagTitle: 'New' };

  const effortIndex = new Map([
    ['gemini-4-neon', new Map([['high', neonHigh], ['low', neonLow], ['xhigh', neonXHigh], ['medium', neonMed]])],
    ['gemini-4-carbon', new Map([['medium', carbonMed], ['low', carbonLow], ['high', carbonHigh]])],
    ['claude-opus-5-5', new Map([['low', claudeLow], ['medium', claudeMed], ['high', claudeHigh]])],
    ['gemini-helium', new Map([['xhigh', heliumXHigh], ['low', heliumLow]])],
  ]);

  const baseCtx = {
    groups: [
      {
        groupName: 'Recommended',
        options: [neonHigh, carbonMed, heliumLow, orchNeon, claudeLow, fastLite],
      },
    ],
    effortIndex,
    selectedModel: neonXHigh,
    orchestratorPlanners: [neonHigh, neonXHigh, carbonMed, claudeHigh],
    orchestratorPlannerIndex: new Map([
      ['gemini-4-neon', new Map([['high', neonHigh], ['xhigh', neonXHigh]])],
      ['gemini-4-carbon', new Map([['medium', carbonMed]])],
      ['claude-opus-5-5', new Map([['high', claudeHigh]])],
    ]),
    orchestratorDefaultPlanner: neonHigh,
    orchestratorPick: { model: 0 },
    hasModelIcons: true,
    hideThinkingEffort: false,
    isModePresetsActive: false,
    bestOfNConfig: { isBestOfNEnabled: false },
  };

  // 1. Модель с 4 уровнями (Gemini Neon XHigh): показывает строго Low -> Medium -> High -> Extra High.
  const neonState = sep.resolveActiveViewState(baseCtx);
  assert.equal(neonState.hasEffortButton, true);
  assert.equal(neonState.modelDisplayName, 'Gemini Neon');
  assert.equal(neonState.activeEffortKey, 'xhigh');
  assert.equal(neonState.effortButtonLabel, 'Extra High');
  assert.deepEqual(
    Array.from(neonState.effortEntries, (e) => e.label),
    ['Low', 'Medium', 'High', 'Extra High'],
    'Gemini Neon must show Low, Medium, High, Extra High in canonical order',
  );

  // 2. Модель БЕЗ Extra High (Gemini Carbon): показывает только Low, Medium, High.
  const carbonState = sep.resolveActiveViewState({ ...baseCtx, selectedModel: carbonMed });
  assert.equal(carbonState.hasEffortButton, true);
  assert.equal(carbonState.modelDisplayName, 'Gemini Carbon');
  assert.equal(carbonState.effortButtonLabel, 'Medium');
  assert.deepEqual(
    Array.from(carbonState.effortEntries, (e) => e.label),
    ['Low', 'Medium', 'High'],
    'Gemini Carbon must NOT include Extra High',
  );

  // 3. Одиночная модель без уровней размышления: скрывает вторую кнопку.
  const singleState = sep.resolveActiveViewState({ ...baseCtx, selectedModel: fastLite });
  assert.equal(singleState.hasEffortButton, false);
  assert.equal(singleState.modelDisplayName, 'Gemini Fast Lite');

  // 4. Orchestrator: каждое подменю оригинала разворачивается в свою независимую нативную кнопку!
  // 4a. Серверный Default (Gemini Pro) -> 2 кнопки: [Orchestrator ⌄] [Default (Gemini Pro) ⌄], без 3-й кнопки effort.
  const orchDefaultState = sep.resolveActiveViewState(
    { ...baseCtx, selectedModel: orchNeon },
    false,
    'Default (Gemini Pro)',
  );
  assert.equal(orchDefaultState.isOrchestrator, true);
  assert.equal(orchDefaultState.plannerControl.visible, true);
  assert.equal(orchDefaultState.plannerControl.isDefault, true);
  assert.equal(orchDefaultState.plannerControl.label, 'Default (Gemini Pro)');
  assert.equal(orchDefaultState.effortControl.visible, false);

  // 4b. Глобально выбранный планировщик из DOM-суффикса (pick=0, dom='Gemini Neon Extra High') -> 3 кнопки!
  const orchGlobalPlannerState = sep.resolveActiveViewState(
    { ...baseCtx, selectedModel: orchNeon, orchestratorPick: { model: 0 } },
    false,
    'Gemini Neon Extra High',
  );
  assert.equal(orchGlobalPlannerState.plannerControl.visible, true);
  assert.equal(orchGlobalPlannerState.plannerControl.isDefault, false);
  assert.equal(orchGlobalPlannerState.plannerControl.label, 'Gemini Neon');
  assert.equal(orchGlobalPlannerState.effortControl.visible, true);
  assert.equal(orchGlobalPlannerState.effortControl.label, 'Extra High');
  assert.equal(orchGlobalPlannerState.effortControl.targetKind, 'orchestrator');

  // 4c. Явно выбранный планировщик (orchestratorPick.model = neonXHigh) -> 3 кнопки: [Orchestrator ⌄] [Gemini Neon ⌄] [Extra High ⌄].
  const orchCustomState = sep.resolveActiveViewState({
    ...baseCtx,
    selectedModel: orchNeon,
    orchestratorPick: { model: neonXHigh.value },
  });
  assert.equal(orchCustomState.plannerControl.label, 'Gemini Neon');
  assert.equal(orchCustomState.effortControl.visible, true);
  assert.equal(orchCustomState.effortControl.label, 'Extra High');
  assert.deepEqual(
    Array.from(orchCustomState.effortControl.entries, (e) => e.label),
    ['High', 'Extra High'],
  );

  // 4d. Низкая квота (10%) не рисует никаких точек/флагов исчерпания; только 0% ставит quotaExhausted.
  const lowQuotaCtx = {
    ...baseCtx,
    groups: [
      {
        groupName: 'Recommended',
        options: [
          { ...neonHigh, quotaInfo: { remainingFraction: 0.1 } },
          { ...carbonMed, quotaInfo: { remainingFraction: 0 } },
        ],
      },
    ],
  };
  const lowQuotaItems = sep.buildModelFamiliesList(lowQuotaCtx).groups[0].items;
  assert.equal(lowQuotaItems[0].quotaExhausted, false, 'Low quota (10%) must NOT mark exhausted');
  assert.equal(lowQuotaItems[1].quotaExhausted, true, 'Zero quota (0%) marks exhausted');

  // 5. Раздельный список моделей и умный перенос уровня размышления при смене модели.
  const list = sep.buildModelFamiliesList(baseCtx);
  const items = list.groups[0].items;
  assert.deepEqual(
    Array.from(items, (item) => item.displayName),
    ['Gemini Neon', 'Gemini Carbon', 'Gemini Helium', 'Orchestrator', 'Claude Opus 5.5', 'Gemini Fast Lite'],
  );
  assert.equal(items[0].isSelected, true);
  assert.equal(items[3].iconDetails, null, 'Collapsed Orchestrator keeps icon slot blank like native Antigravity');

  const carbonItem = items.find((i) => i.familyKey === 'gemini-4-carbon');
  const heliumItem = items.find((i) => i.familyKey === 'gemini-helium');
  const claudeItem = items.find((i) => i.familyKey === 'claude-opus-5-5');

  // С Gemini Neon (XHigh) -> Gemini Helium (есть XHigh) => сохраняет XHigh.
  assert.equal(
    sep.resolveTargetVariantOnModelSwitch(heliumItem, 'xhigh', 'preserve', {})?.value,
    heliumXHigh.value,
    'Switching XHigh -> model with XHigh must keep XHigh',
  );
  // С Gemini Neon (XHigh) -> Gemini Carbon (нет XHigh) => мягко спускается на High.
  assert.equal(
    sep.resolveTargetVariantOnModelSwitch(carbonItem, 'xhigh', 'preserve', {})?.value,
    carbonHigh.value,
    'Switching XHigh -> model without XHigh must pick closest available High',
  );
  // Режим 'remember' восстанавливает запомненный уровень для каждой модели отдельно.
  assert.equal(
    sep.resolveTargetVariantOnModelSwitch(claudeItem, 'xhigh', 'remember', { 'claude-opus-5-5': 'low' })?.value,
    claudeLow.value,
  );
  // Режим 'default' берёт уровень модели по умолчанию из groups.
  assert.equal(
    sep.resolveTargetVariantOnModelSwitch(carbonItem, 'xhigh', 'default', {})?.value,
    carbonMed.value,
  );

  // 6. Порядок уровней в выпадающем меню (по умолчанию Extra High -> Low, и переключаемый Low -> Extra High).
  assert.deepEqual(
    Array.from(sep.orderEffortEntriesForMenu(neonState.effortEntries), (e) => e.label),
    ['Extra High', 'High', 'Medium', 'Low'],
    'Default menu order must be descending (Extra High -> Low)',
  );
  assert.deepEqual(
    Array.from(sep.orderEffortEntriesForMenu(neonState.effortEntries, 'asc'), (e) => e.label),
    ['Low', 'Medium', 'High', 'Extra High'],
    'Ascending menu order must be Low -> Extra High',
  );
  assert.deepEqual(
    Array.from(sep.orderEffortEntriesForMenu(carbonState.effortEntries, 'desc'), (e) => e.label),
    ['High', 'Medium', 'Low'],
    'Carbon descending menu order must be High -> Medium -> Low without Extra High',
  );

  // 7. Циклическое переключение уровня (хоткей и колёсико мыши) и разбор горячих клавиш.
  assert.equal(sep.resolveCycledEffort(neonState.effortEntries, 'xhigh', 1, true)?.key, 'low');
  assert.equal(sep.resolveCycledEffort(neonState.effortEntries, 'xhigh', 1, false), null);
  assert.equal(sep.resolveCycledEffort(carbonState.effortEntries, 'medium', 1, true)?.key, 'high');
  assert.equal(
    sep.matchesHotkey({ altKey: true, ctrlKey: false, shiftKey: false, metaKey: false, key: 'e', code: 'KeyE' }, 'Alt+E'),
    true,
  );

  // 8. Жест «зажал → навёл → отпустил» (настройки области действия и решения при отпускании).
  assert.equal(sep.isPressDragEnabledForKind({ pressDragSelect: false, pressDragScope: 'all' }, 'effort'), false);
  assert.equal(sep.isPressDragEnabledForKind({ pressDragSelect: false, pressDragScope: 'all' }, 'model'), false);
  assert.equal(sep.isPressDragEnabledForKind({ pressDragSelect: true, pressDragScope: 'all' }, 'model'), true);
  assert.equal(sep.isPressDragEnabledForKind({ pressDragSelect: true, pressDragScope: 'all' }, 'planner'), true);
  assert.equal(sep.isPressDragEnabledForKind({ pressDragSelect: true, pressDragScope: 'all' }, 'effort'), true);
  assert.equal(sep.isPressDragEnabledForKind({ pressDragSelect: true, pressDragScope: 'effort' }, 'effort'), true);
  assert.equal(sep.isPressDragEnabledForKind({ pressDragSelect: true, pressDragScope: 'effort' }, 'model'), false);
  assert.equal(sep.isPressDragEnabledForKind({ pressDragSelect: true, pressDragScope: 'model' }, 'model'), true);
  assert.equal(sep.isPressDragEnabledForKind({ pressDragSelect: true, pressDragScope: 'model' }, 'planner'), true);
  assert.equal(sep.isPressDragEnabledForKind({ pressDragSelect: true, pressDragScope: 'model' }, 'effort'), false);

  assert.equal(
    sep.resolvePressDragReleaseAction({ hasHoveredItem: true, hoveredDisabled: false, enteredPopup: true, distancePx: 40, elapsedMs: 90 }),
    'select',
    'Release over enabled menu item must immediately select it',
  );
  assert.equal(
    sep.resolvePressDragReleaseAction({ hasHoveredItem: true, hoveredDisabled: true, enteredPopup: true }),
    'close',
    'Release over disabled menu item must close without selecting',
  );
  assert.equal(
    sep.resolvePressDragReleaseAction({ hasHoveredItem: false, pointerOverAnchor: true, enteredPopup: false, distancePx: 2, elapsedMs: 70 }),
    'keep-open',
    'Normal quick click on button must keep menu open',
  );
  assert.equal(
    sep.resolvePressDragReleaseAction({ hasHoveredItem: false, pointerOverAnchor: false, enteredPopup: true, distancePx: 60, elapsedMs: 200 }),
    'close',
    'Dragging into popup and backing out outside must cancel and close',
  );
  assert.equal(
    sep.resolvePressDragReleaseAction({ hasHoveredItem: false, pointerOverAnchor: false, enteredPopup: false, distancePx: 45, elapsedMs: 320 }),
    'close',
    'Dragging away from anchor into empty space must cancel and close',
  );

  // 9. Лаконичные иконки-искры 14×14 для каждого уровня размышления (каждый уровень самодостаточен).
  const lowIcon = sep.resolveEffortIconSpec('low');
  const medIcon = sep.resolveEffortIconSpec('medium');
  const highIcon = sep.resolveEffortIconSpec('high');
  const xhighIcon = sep.resolveEffortIconSpec('Extra High');
  assert.equal(lowIcon.mode, 'fill');
  assert.equal(lowIcon.stars.length, 1);
  assert.ok(lowIcon.stars[0].r < medIcon.stars[0].r, 'Low spark must be visibly more compact than Medium');
  assert.equal(medIcon.mode, 'fill');
  assert.equal(medIcon.stars.length, 1);
  assert.equal(highIcon.mode, 'fill');
  assert.equal(highIcon.stars.length, 2);
  assert.equal(xhighIcon.mode, 'fill');
  assert.equal(xhighIcon.stars.length, 3);
  assert.ok(sep.buildSparkleStarPath(8, 8, 6).startsWith('M8 2C'));

  console.log(
    '[7/13] Separator Core VM (per-model effort lists, no Extra High leakage, smart carryover, Orchestrator, press-drag, sparkle icons & hotkeys) PASSED.',
  );
}

// ============================================================================
// 8b. Тест 8: Движок Emoji Chat (VM-ядро, валидация эмодзи, ренейм, кэш, fallback)
// ============================================================================

async function testEmojiChatCoreAndModules(tempRootDir) {
  const emojiChatSource = fs.readFileSync(path.join(REPO_ROOT, 'mods', 'emoji-chat', 'renderer.js'), 'utf8');
  const coreMatch = emojiChatSource.match(/function createEmojiChatCore\(\)\s*\{[\s\S]*?\n\}/);
  assert.ok(coreMatch, 'Could not extract createEmojiChatCore from mods/emoji-chat/renderer.js');

  const vmContext = { Array, Date, Number, Boolean, String, Object, RegExp, decodeURIComponent };
  vmContext.globalThis = vmContext;
  vm.runInNewContext(`'use strict';\n${coreMatch[0]}\nglobalThis.__ec = createEmojiChatCore();`, vmContext);
  const ecCore = vmContext.__ec;

  // Заглушки новых чатов не должны триггерить подбор эмодзи до появления реального названия
  assert.equal(ecCore.isPlaceholderTitle(''), true);
  assert.equal(ecCore.isPlaceholderTitle('New conversation'), true);
  assert.equal(ecCore.isPlaceholderTitle('Новый чат'), true);
  assert.equal(ecCore.isPlaceholderTitle('...'), true);
  assert.equal(ecCore.isPlaceholderTitle('Emoji Chat'), false);
  assert.equal(ecCore.isPlaceholderTitle('Спринт 1'), false);

  // Стили разделителя (по умолчанию тонкая точка ·)
  assert.equal(ecCore.getSeparatorSpec('dot').char, '·');
  assert.equal(ecCore.getSeparatorSpec('pipe').char, '│');
  assert.equal(ecCore.getSeparatorSpec('dash').char, '—');
  assert.equal(ecCore.getSeparatorSpec('colon').char, ':');
  assert.equal(ecCore.getSeparatorSpec('space').char, '');
  assert.equal(ecCore.getSeparatorSpec('unknown').char, '·');

  // Логика создания, кэширования и переосмысления при переименовании
  const nowMs = 1_800_000_000_000;
  assert.deepEqual(
    { ...ecCore.evaluateResolutionNeed({ titleKey: 'pixel ember', cachedEntry: null, inFlightTitleKey: '', nowMs }) },
    { needed: true, isRename: false },
  );
  assert.deepEqual(
    {
      ...ecCore.evaluateResolutionNeed({
        titleKey: 'pixel ember',
        cachedEntry: { emoji: '🔥', titleKey: 'pixel ember', source: 'ai', cachedAtMs: nowMs - 60_000 },
        inFlightTitleKey: '',
        nowMs,
      }),
    },
    { needed: false, isRename: false },
  );
  assert.deepEqual(
    {
      ...ecCore.evaluateResolutionNeed({
        titleKey: 'баги авторизации',
        cachedEntry: { emoji: '🔥', titleKey: 'pixel ember', source: 'ai', cachedAtMs: nowMs - 1000 },
        inFlightTitleKey: '',
        nowMs,
      }),
    },
    { needed: true, isRename: true },
  );
  assert.deepEqual(
    {
      ...ecCore.evaluateResolutionNeed({
        titleKey: 'баги авторизации',
        cachedEntry: { emoji: '🔥', titleKey: 'pixel ember', source: 'ai', cachedAtMs: nowMs - 1000 },
        inFlightTitleKey: 'баги авторизации',
        nowMs,
      }),
    },
    { needed: false, isRename: false },
  );
  assert.equal(
    ecCore.evaluateResolutionNeed({
      titleKey: 'tokens',
      cachedEntry: { emoji: '📊', titleKey: 'tokens', source: 'fallback', cachedAtMs: nowMs - 30_000 },
      inFlightTitleKey: '',
      nowMs,
    }).needed,
    false,
  );
  assert.equal(
    ecCore.evaluateResolutionNeed({
      titleKey: 'tokens',
      cachedEntry: { emoji: '📊', titleKey: 'tokens', source: 'fallback', cachedAtMs: nowMs - 10 * 60_000 },
      inFlightTitleKey: '',
      nowMs,
    }).needed,
    true,
  );

  // Отбор скрытых не-архивных чатов из Redux для проактивного предпрогрева ("Show N More" / свёрнутые проекты)
  const prewarmList = ecCore.selectPrewarmCandidates({
    oldArchived: { summary: 'Old Chat', annotations: { title: 'Old Chat', archived: true }, lastModifiedTime: { seconds: 900 } },
    placeholder: { summary: 'New conversation', lastModifiedTime: { seconds: 950 } },
    hiddenOlder: { summary: 'Accounts', annotations: { title: 'Accounts' }, lastModifiedTime: { seconds: 500 } },
    hiddenNewer: {
      summary: 'Quota-Dock',
      annotations: { title: 'Quota-Dock' },
      workspaces: [{ workspaceFolderAbsoluteUri: 'file:///d:/Projects/Creative' }],
      lastModifiedTime: { seconds: 800 },
    },
  });
  assert.equal(prewarmList.length, 2);
  assert.equal(prewarmList[0].cascadeId, 'hiddenNewer');
  assert.equal(prewarmList[0].project, 'Creative');
  assert.equal(prewarmList[1].cascadeId, 'hiddenOlder');

  // Проверка серверных модулей: валидация ровно 1 эмодзи, парсинг батча, контекст и хранилище
  const fallbackMod = await import('../mods/emoji-chat/emoji-fallback.mjs');
  const aiMod = await import('../mods/emoji-chat/ai-client.mjs');
  const contextMod = await import('../mods/emoji-chat/context-reader.mjs');
  const storeMod = await import('../mods/emoji-chat/store.mjs');

  assert.equal(fallbackMod.extractSingleEmoji('🔥'), '🔥');
  assert.equal(fallbackMod.extractSingleEmoji('⏱️'), '⏱️');
  assert.equal(fallbackMod.extractSingleEmoji('🧑‍💻'), '🧑‍💻');
  assert.equal(fallbackMod.extractSingleEmoji('Answer: 🚀 ready!'), '🚀');
  assert.equal(fallbackMod.extractSingleEmoji('12345'), '', 'ASCII digits must NOT be accepted as emoji');
  assert.equal(fallbackMod.extractSingleEmoji('#* text only'), '', 'Plain text / # / * must NOT be accepted as emoji');

  assert.equal(fallbackMod.pickFallbackEmoji({ title: 'Pixel Ember' }), '🔥');
  assert.equal(fallbackMod.pickFallbackEmoji({ title: 'Tokens' }), '📊');
  assert.equal(fallbackMod.pickFallbackEmoji({ title: 'Развитие Проекта Для Магистратуры' }), '🎓');
  assert.equal(
    fallbackMod.pickFallbackEmoji({ title: 'Баги с авторизацией', context: 'Огонь и пламя', isRename: true }),
    '🐛',
    'Renamed title must outweigh old context in fallback classifier',
  );

  const parsedBatch = aiMod.parseEmojiBatchResponse('```json\n{"1":"🔥","2":"123","3":"📊 extra"}\n```', ['1', '2', '3']);
  assert.deepEqual(parsedBatch, { 1: '🔥', 3: '📊' });

  const renamePrompt = aiMod.buildEmojiPrompt([
    {
      shortId: '1',
      title: 'Docker Deploy',
      project: 'Creative',
      context: 'Old context',
      isRename: true,
      previousTitle: 'Pixel Ember',
      previousEmoji: '🔥',
    },
  ]);
  assert.ok(renamePrompt.includes('"renamed":true') && renamePrompt.includes('previousEmoji'));

  const cleanSnippet = contextMod.extractCleanUserPromptSnippet(
    '<USER_REQUEST>\nСделать мод Emoji Chat\n```js\nconst x = 1;\n```\n</USER_REQUEST>\n<ADDITIONAL_METADATA>ignored</ADDITIONAL_METADATA>',
  );
  assert.ok(cleanSnippet.includes('Сделать мод Emoji Chat') && !cleanSnippet.includes('ADDITIONAL_METADATA'));

  const storeFilePath = path.join(tempRootDir, 'emoji-chat-store.json');
  storeMod.saveEmojiStore(storeFilePath, {
    oauth: { clientId: 'file-client-id', clientSecret: 'file-client-secret' },
    entries: {
      'chat-1': { emoji: '🔥', title: 'Pixel Ember', titleKey: 'pixel ember', source: 'ai', updatedAt: nowMs },
    },
  });
  const reloadedStore = storeMod.loadEmojiStore(storeFilePath);
  assert.equal(reloadedStore.entries['chat-1'].emoji, '🔥');
  assert.equal(reloadedStore.oauth?.clientId, 'file-client-id');
  assert.equal(storeMod.isCacheEntryFresh(reloadedStore.entries['chat-1'], 'pixel ember', nowMs), true);
  assert.equal(storeMod.isCacheEntryFresh(reloadedStore.entries['chat-1'], 'renamed title', nowMs), false);

  // Повторная запись кэша не должна затирать сохранённый локальный блок `oauth` в data/emoji-chat.json
  storeMod.saveEmojiStore(storeFilePath, {
    entries: {
      'chat-1': { emoji: '🔥', title: 'Pixel Ember', titleKey: 'pixel ember', source: 'ai', updatedAt: nowMs },
      'chat-2': { emoji: '📊', title: 'Tokens', titleKey: 'tokens', source: 'ai', updatedAt: nowMs },
    },
  });
  assert.equal(storeMod.readStoredOAuthConfig(storeFilePath)?.clientSecret, 'file-client-secret');

  // Безопасность: в исходниках mods/emoji-chat/ не должно быть захардкоженных Google OAuth секретов
  const emojiModDir = path.join(REPO_ROOT, 'mods', 'emoji-chat');
  const forbiddenSecretPattern = new RegExp(['GO' + 'CSPX-', '\\.apps\\.google' + 'usercontent\\.com'].join('|'), 'i');
  for (const entry of fs.readdirSync(emojiModDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const fileText = fs.readFileSync(path.join(emojiModDir, entry.name), 'utf8');
    assert.equal(
      forbiddenSecretPattern.test(fileText),
      false,
      `Hardcoded OAuth secret/client_id detected in mods/emoji-chat/${entry.name}!`,
    );
  }

  // Проверка приоритетов resolveOAuthClientCredentials (settings -> data file -> env -> пусто)
  assert.equal(aiMod.resolveOAuthClientCredentials({ settings: {}, dataFilePath: '', env: {} }).configured, false);
  const envCreds = aiMod.resolveOAuthClientCredentials({
    settings: {},
    dataFilePath: '',
    env: { AG_CREATIVE_OAUTH_CLIENT_ID: 'env-id', AG_CREATIVE_OAUTH_CLIENT_SECRET: 'env-secret' },
  });
  assert.deepEqual(envCreds, { clientId: 'env-id', clientSecret: 'env-secret', configured: true, source: 'env' });
  const fileCreds = aiMod.resolveOAuthClientCredentials({
    settings: {},
    dataFilePath: storeFilePath,
    env: { AG_CREATIVE_OAUTH_CLIENT_ID: 'env-id', AG_CREATIVE_OAUTH_CLIENT_SECRET: 'env-secret' },
  });
  assert.equal(fileCreds.source, 'data-file');
  assert.equal(fileCreds.clientId, 'file-client-id');
  const settingsCreds = aiMod.resolveOAuthClientCredentials({
    settings: { oauthClientId: 'set-id', oauthClientSecret: 'set-secret' },
    dataFilePath: storeFilePath,
    env: { AG_CREATIVE_OAUTH_CLIENT_ID: 'env-id', AG_CREATIVE_OAUTH_CLIENT_SECRET: 'env-secret' },
  });
  assert.equal(settingsCreds.source, 'settings');
  assert.equal(settingsCreds.clientId, 'set-id');

  // Проверка цепочки acquireAccessToken:
  // 1) Живой access_token из системной сессии ОС используется напрямую (без client_secret и без Accounts)
  const nowSec = Math.floor(nowMs / 1000);
  let accountsCalled = false;
  let refreshCalled = false;
  const fromSystem = await aiMod.acquireAccessToken({
    nowSec,
    readSystemCredentialFn: async () => ({
      email: 'user@example.test',
      accessToken: 'sys-fresh-token',
      refreshToken: 'rt-1',
      expirySec: nowSec + 1800,
    }),
    hostMods: {
      isActive: () => true,
      call: async () => {
        accountsCalled = true;
        return null;
      },
    },
    refreshOAuthFn: async () => {
      refreshCalled = true;
      return null;
    },
  });
  assert.equal(fromSystem?.accessToken, 'sys-fresh-token');
  assert.equal(fromSystem?.source, 'system-session');
  assert.equal(accountsCalled, false);
  assert.equal(refreshCalled, false);

  // 2) Если системный токен протух и активен мод `accounts`, запрашиваем токен через hostCtx.mods.call('accounts', ...)
  const calledMethods = [];
  const fromAccountsDirect = await aiMod.acquireAccessToken({
    nowSec,
    readSystemCredentialFn: async () => ({
      email: 'user@example.test',
      accessToken: 'expired-sys-token',
      refreshToken: 'rt-1',
      expirySec: nowSec - 10,
    }),
    hostMods: {
      isActive: (id) => id === 'accounts',
      call: async (modId, methodName) => {
        calledMethods.push(`${modId}:${methodName}`);
        if (methodName === 'getActiveAccessToken') {
          return { accessToken: 'acc-rpc-token', expirySec: nowSec + 3600, email: 'user@example.test' };
        }
        return null;
      },
    },
    refreshOAuthFn: async () => {
      refreshCalled = true;
      return null;
    },
  });
  assert.equal(fromAccountsDirect?.accessToken, 'acc-rpc-token');
  assert.equal(fromAccountsDirect?.source, 'accounts-rpc');
  assert.deepEqual(calledMethods, ['accounts:getActiveAccessToken']);
  assert.equal(refreshCalled, false);

  // 2b) Если у `accounts` нет прямого getActiveAccessToken — обновляем через getDashboard + refreshQuota + store
  const fallbackMethods = [];
  let storeUpdated = false;
  const fromAccountsFallback = await aiMod.acquireAccessToken({
    nowSec,
    readSystemCredentialFn: async () => null,
    hostMods: {
      isActive: (id) => id === 'accounts',
      call: async (modId, methodName) => {
        fallbackMethods.push(`${modId}:${methodName}`);
        if (methodName === 'getActiveAccessToken' || methodName === 'getAccessToken') {
          throw new Error(`Unknown backend method "${methodName}"`);
        }
        if (methodName === 'getDashboard') {
          return { currentAccountId: 'acc-1', currentAccountEmail: 'user@example.test', totalAccounts: 1 };
        }
        if (methodName === 'refreshQuota') {
          storeUpdated = true;
          return { ok: true };
        }
        return null;
      },
    },
    readAccountsStoreFn: () =>
      storeUpdated
        ? { email: 'user@example.test', accessToken: 'acc-refreshed-token', expirySec: nowSec + 3000 }
        : { email: 'user@example.test', accessToken: 'acc-stale-token', expirySec: nowSec - 100 },
  });
  assert.equal(fromAccountsFallback?.accessToken, 'acc-refreshed-token');
  assert.equal(fromAccountsFallback?.source, 'accounts-mod');
  assert.ok(fallbackMethods.includes('accounts:refreshQuota'));

  // 3) Если `accounts` нет и системный токен протух, используются пользовательские OAuth-креды (settings/data/env)
  let usedCreds = null;
  const fromUserOAuth = await aiMod.acquireAccessToken({
    nowSec,
    settings: { oauthClientId: 'my-client', oauthClientSecret: 'my-secret' },
    hostMods: { isActive: () => false, call: async () => null },
    readSystemCredentialFn: async () => ({
      email: 'user@example.test',
      accessToken: 'expired-sys-token',
      refreshToken: 'rt-user',
      expirySec: nowSec - 60,
    }),
    refreshOAuthFn: async (rt, creds) => {
      usedCreds = { rt, clientId: creds.clientId, clientSecret: creds.clientSecret };
      return { accessToken: 'user-refreshed-token', expirySec: nowSec + 3600, source: 'user-oauth' };
    },
  });
  assert.equal(fromUserOAuth?.accessToken, 'user-refreshed-token');
  assert.deepEqual(usedCreds, { rt: 'rt-user', clientId: 'my-client', clientSecret: 'my-secret' });

  // 4) Если ничего не настроено и токен протух — тихий null (бэкенд перейдёт на emoji-fallback.mjs без ошибок)
  const silentNull = await aiMod.acquireAccessToken({
    nowSec,
    settings: {},
    dataFilePath: '',
    env: {},
    hostMods: { isActive: () => false, call: async () => null },
    readSystemCredentialFn: async () => ({
      email: 'user@example.test',
      accessToken: 'expired-sys-token',
      refreshToken: 'rt-user',
      expirySec: nowSec - 60,
    }),
  });
  assert.equal(silentNull, null);

  console.log('[8/13] Emoji Chat VM core, strict emoji validator, secret-free OAuth chain, rename rethinking & store PASSED.');
}

// ============================================================================
// 9. Тесты 8–9: Встроенные моды (манифесты, отсутствие конфликтов и RPC)
// ============================================================================

async function testBundledModsAndBackends(tempRootDir) {
  const bundledPaths = {
    ...resolveCreativePaths(path.join(tempRootDir, 'bundled-check')),
    modsDir: path.join(REPO_ROOT, 'mods'),
  };
  const bundledManager = new ModsManager(bundledPaths);
  const bundledSnapshot = bundledManager.reload();

  for (const expectedId of BUNDLED_MOD_IDS) {
    const modRecord = bundledSnapshot.mods.find((item) => item.id === expectedId);
    assert.ok(modRecord, `Expected bundled mod "${expectedId}" to be discovered`);
    assert.equal(modRecord.loadError, '', `Bundled mod "${expectedId}" had loadError: ${modRecord.loadError}`);
    assert.equal(
      bundledSnapshot.staticConflicts[expectedId].length,
      0,
      `Bundled mod "${expectedId}" should have 0 conflicts, got: ${JSON.stringify(bundledSnapshot.staticConflicts[expectedId])}`,
    );
  }

  assert.equal(bundledSnapshot.mods.find((item) => item.id === 'accounts').hasBackend, true);
  assert.equal(bundledSnapshot.mods.find((item) => item.id === 'tokens').hasBackend, true);
  assert.equal(bundledSnapshot.mods.find((item) => item.id === 'emoji-chat').hasBackend, true);
  console.log(
    '[9/13] All 7 bundled mods (pixel-ember, quota-dock, accounts, tokens, extra-send, separator, emoji-chat) manifest & zero-conflict check PASSED.',
  );

  // Реальный RPC-вызов Node-бэкендов модов accounts, tokens и emoji-chat.
  const accountsDashboard = await bundledManager.callBackendMethod('accounts', 'getDashboard', {
    platform: 'antigravity',
  });
  assert.ok(accountsDashboard && Array.isArray(accountsDashboard.accounts), 'accounts.getDashboard must return accounts array');
  assert.equal(typeof accountsDashboard.totalAccounts, 'number');
  assert.equal(accountsDashboard.connected, true);
  assert.equal(accountsDashboard.dataSource, 'live');

  const tokensAnalytics = await bundledManager.callBackendMethod('tokens', 'getAnalytics', {
    range: '7d',
    groupBy: 'day',
  });
  assert.ok(
    tokensAnalytics && tokensAnalytics.kpis && Array.isArray(tokensAnalytics.chartSeries),
    'tokens.getAnalytics must return kpis & chartSeries',
  );
  assert.ok(tokensAnalytics.heatmaps && Array.isArray(tokensAnalytics.heatmaps.day), 'tokens.getAnalytics must return heatmaps');

  const emojiCacheRes = await bundledManager.callBackendMethod('emoji-chat', 'getCache', {});
  assert.ok(emojiCacheRes && typeof emojiCacheRes.entries === 'object', 'emoji-chat.getCache must return entries map');

  await bundledManager.disposeBackends();
  console.log(
    `[10/13] Stage-2 Backend RPC (accounts: ${accountsDashboard.totalAccounts} accs, tokens: ${tokensAnalytics.kpis.period.requests} reqs in 7d, emoji-chat cache ready) PASSED.`,
  );
}

// ============================================================================
// 9. Тест 9: Handshake 0-tool MCP-хоста (гарантия 0 токенов контекста)
// ============================================================================

function testMcpHostZeroToolHandshake(tempRootDir) {
  return new Promise((resolve, reject) => {
    const childProcess = spawn(process.execPath, [path.join(REPO_ROOT, 'src', 'host', 'mcp-host.mjs')], {
      env: {
        ...process.env,
        AG_CREATIVE_HOME: path.join(tempRootDir, 'mcp-test-home'),
        ANTIGRAVITY_LS_ADDRESS: 'test.invalid',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdoutBuffer = '';
    const timeoutId = setTimeout(() => {
      childProcess.kill();
      reject(new Error('MCP host handshake timeout'));
    }, MCP_HANDSHAKE_TIMEOUT_MS);

    childProcess.stdout.on('data', (chunk) => {
      stdoutBuffer += chunk.toString('utf8');
      const responseLines = stdoutBuffer.split(/\r?\n/).filter(Boolean);
      if (responseLines.length < 2) {
        return;
      }

      clearTimeout(timeoutId);
      try {
        const initResponse = JSON.parse(responseLines[0]);
        const toolsListResponse = JSON.parse(responseLines[1]);

        assert.equal(initResponse.result.serverInfo.name, 'antigravity-creative-host');
        assert.deepEqual(toolsListResponse.result.tools, [], 'MCP host MUST expose 0 tools (0 context tokens)!');

        childProcess.stdin.end();
        childProcess.on('exit', () => resolve());
      } catch (error) {
        childProcess.kill();
        reject(error);
      }
    });

    childProcess.stdin.write(
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }) + '\n',
    );
    childProcess.stdin.write(
      JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\n',
    );
  }).then(() => {
    console.log('[11/13] 0-tool MCP Host handshake (0 context tokens) PASSED.');
  });
}

// ============================================================================
// 10. Тест 12: Межмодовые связи (relations, requires, Node & Client ctx.mods)
// ============================================================================

/**
 * Создаёт минимальный DOM-мок для запуска core.js в изолированной Node VM
 * и проверки реактивного SDK `ctx.mods` (`expose`, `whenActive`, `whenApi`, `patchStyle`).
 */
function createCoreRuntimeVmSandbox() {
  const createMockElement = (tagName = 'div') => {
    const attrs = new Map();
    const children = [];
    const element = {
      tagName: String(tagName).toUpperCase(),
      nodeType: 1,
      id: '',
      children,
      parentElement: null,
      textContent: '',
      className: '',
      style: { setProperty() {}, removeProperty() {} },
      get isConnected() {
        return Boolean(this.parentElement);
      },
      setAttribute(name, value) {
        attrs.set(name, String(value));
      },
      getAttribute(name) {
        return attrs.has(name) ? attrs.get(name) : null;
      },
      hasAttribute(name) {
        return attrs.has(name);
      },
      removeAttribute(name) {
        attrs.delete(name);
      },
      appendChild(child) {
        if (child.parentElement) {
          child.remove();
        }
        child.parentElement = this;
        children.push(child);
        return child;
      },
      remove() {
        if (!this.parentElement) {
          return;
        }
        const index = this.parentElement.children.indexOf(this);
        if (index >= 0) {
          this.parentElement.children.splice(index, 1);
        }
        this.parentElement = null;
      },
      closest() {
        return null;
      },
      querySelector() {
        return null;
      },
      querySelectorAll() {
        return [];
      },
    };
    return element;
  };

  const documentElement = createMockElement('html');
  const head = createMockElement('head');
  const body = createMockElement('body');
  documentElement.appendChild(head);
  documentElement.appendChild(body);

  const mockDocument = {
    hidden: false,
    documentElement,
    head,
    body,
    createElement: createMockElement,
    getElementById(id) {
      return head.children.find((child) => child.id === id) || null;
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    addEventListener() {},
    removeEventListener() {},
  };

  const mockWindow = {
    document: mockDocument,
    location: { pathname: '/' },
    setInterval() {
      return 1;
    },
    clearInterval() {},
    setTimeout,
    clearTimeout,
    addEventListener() {},
    removeEventListener() {},
  };

  // Не передаём хостовые конструкторы (Function/Object/Array), чтобы VM использовала собственный realm
  const vmContext = vm.createContext({
    window: mockWindow,
    document: mockDocument,
    location: mockWindow.location,
    setTimeout,
    clearTimeout,
  });
  return { vmContext, head };
}

async function testInterModRelationsAndSdk(tempRootDir) {
  const relPaths = resolveCreativePaths(path.join(tempRootDir, 'relations-home'));
  const baseModDir = path.join(relPaths.modsDir, 'dep-base');
  const addonModDir = path.join(relPaths.modsDir, 'dep-addon');
  const childModDir = path.join(relPaths.modsDir, 'dep-child');
  fs.mkdirSync(addonModDir, { recursive: true });
  fs.mkdirSync(childModDir, { recursive: true });

  // dep-addon требует dep-base (пока отсутствует!), модифицирует opt-target и содержит дубликат/self/невалидный тип
  fs.writeFileSync(
    path.join(addonModDir, 'manifest.json'),
    JSON.stringify({
      id: 'dep-addon',
      name: 'Addon Mod',
      version: '1.0.0',
      relations: [
        { mod: 'dep-base', type: 'requires', reason: 'Нужен базовый сервис' },
        { mod: 'dep-base', type: 'requires', reason: 'Дубликат должен отброситься' },
        { mod: 'dep-addon', type: 'integrates', reason: 'Ссылка на себя должна отброситься' },
        { mod: 'opt-target', type: 'modifies', reason: 'Опциональная правка' },
        { mod: 'bad-type', type: 'unknown', reason: 'Неизвестный тип должен отброситься' },
      ],
    }),
  );
  fs.writeFileSync(path.join(addonModDir, 'renderer.js'), 'globalThis.__addonRan = true;');
  fs.writeFileSync(
    path.join(addonModDir, 'backend.mjs'),
    `export function createBackend(ctx) {
      return {
        methods: {
          async checkBase() {
            const isBaseActive = ctx.mods.isActive('dep-base');
            const baseReply = isBaseActive ? await ctx.mods.call('dep-base', 'getSecret', {}) : null;
            return { isBaseActive, baseReply };
          },
        },
        dispose() {},
      };
    }`,
  );

  // dep-child требует dep-addon (транзитивная цепочка зависимостей)
  fs.writeFileSync(
    path.join(childModDir, 'manifest.json'),
    JSON.stringify({
      id: 'dep-child',
      name: 'Child Mod',
      version: '1.0.0',
      relations: [{ mod: 'dep-addon', type: 'requires', reason: 'Нужен Addon Mod' }],
    }),
  );
  fs.writeFileSync(path.join(childModDir, 'renderer.js'), 'globalThis.__childRan = true;');

  const manager = new ModsManager(relPaths);
  const missingSnap = manager.reload();
  const addonMissing = missingSnap.mods.find((item) => item.id === 'dep-addon');
  const childMissing = missingSnap.mods.find((item) => item.id === 'dep-child');

  // 12a. Нормализация relations и блокировка при отсутствующей зависимости
  assert.equal(addonMissing.manifest.relations.length, 2, 'Self-relation, duplicates and unknown types must be filtered');
  assert.equal(addonMissing.active, false, 'Addon must NOT activate when required dep-base is missing');
  assert.equal(addonMissing.rendererCode, '', 'Inactive mod with missing requires must NOT receive rendererCode');
  assert.equal(addonMissing.missingRequires.length, 1);
  assert.equal(addonMissing.missingRequires[0].status, 'missing');
  assert.equal(childMissing.active, false, 'Transitive child mod must stay inactive');
  assert.equal(childMissing.missingRequires[0].status, 'unmet-chain');

  // 12b. Устанавливаем dep-base, но держим его выключенным -> status: 'disabled'
  fs.mkdirSync(baseModDir, { recursive: true });
  fs.writeFileSync(
    path.join(baseModDir, 'manifest.json'),
    JSON.stringify({ id: 'dep-base', name: 'Base Mod', version: '1.0.0', defaultEnabled: false }),
  );
  fs.writeFileSync(
    path.join(baseModDir, 'backend.mjs'),
    'export function createBackend() { return { methods: { getSecret() { return { token: "ok-42" }; } }, dispose() {} }; }',
  );

  const disabledBaseSnap = manager.reload();
  const addonDisabledBase = disabledBaseSnap.mods.find((item) => item.id === 'dep-addon');
  assert.equal(addonDisabledBase.active, false);
  assert.equal(addonDisabledBase.missingRequires[0].status, 'disabled');

  // 12c. Включаем dep-base -> вся цепочка активируется, и Node-бэкенды общаются через hostCtx.mods.call
  const enabledBaseSnap = manager.toggleMod('dep-base', true);
  assert.equal(enabledBaseSnap.mods.find((item) => item.id === 'dep-base').active, true);
  assert.equal(enabledBaseSnap.mods.find((item) => item.id === 'dep-addon').active, true);
  assert.equal(enabledBaseSnap.mods.find((item) => item.id === 'dep-child').active, true);
  assert.ok(enabledBaseSnap.mods.find((item) => item.id === 'dep-addon').rendererCode.includes('__addonRan'));

  const interModRpc = await manager.callBackendMethod('dep-addon', 'checkBase', {});
  assert.deepEqual(interModRpc, { isBaseActive: true, baseReply: { token: 'ok-42' } });
  await manager.disposeBackends();

  // 12d. Проверка клиентского SDK `ctx.mods` в core.js внутри Node VM (expose, whenActive, whenApi, patchStyle + cleanup)
  const coreSource = fs.readFileSync(path.join(REPO_ROOT, 'src', 'runtime', 'core.js'), 'utf8');
  const { vmContext, head } = createCoreRuntimeVmSandbox();
  vm.runInContext(coreSource, vmContext);
  const creativeApi = vmContext.window.__agCreative;
  assert.ok(creativeApi, 'core.js must initialize window.__agCreative');

  vmContext.__events = [];
  const baseModSnapshotItem = {
    id: 'provider-mod',
    priority: 0,
    enabled: true,
    active: true,
    missingRequires: [],
    manifest: { id: 'provider-mod', name: 'Provider', version: '1.0.0', relations: [], settings: [] },
    settings: {},
    rendererCode: 'ctx.mods.expose({ answer: 77 }); globalThis.__events.push("provider:mount");',
    styleCss: '',
    contentHash: 'p1',
    loadError: '',
  };
  const consumerModSnapshotItem = {
    id: 'consumer-mod',
    priority: 1,
    enabled: true,
    active: true,
    missingRequires: [],
    manifest: {
      id: 'consumer-mod',
      name: 'Consumer',
      version: '1.0.0',
      relations: [{ mod: 'provider-mod', type: 'integrates', reason: 'Читает API' }],
      settings: [],
    },
    settings: {},
    rendererCode: `
      globalThis.__events.push('consumer:isActive=' + ctx.mods.isActive('provider-mod'));
      ctx.mods.whenActive('provider-mod', (info) => {
        globalThis.__events.push('whenActive:on:' + info.id);
        const patch = ctx.mods.patchStyle('provider-mod', '.demo { color: orange; }', { reason: 'Тестовый патч' });
        return () => {
          patch.dispose();
          globalThis.__events.push('whenActive:off');
        };
      });
      ctx.mods.whenApi('provider-mod', (api) => {
        globalThis.__events.push('whenApi:on:' + api.answer);
        return () => globalThis.__events.push('whenApi:off');
      });
    `,
    styleCss: '',
    contentHash: 'c1',
    loadError: '',
  };

  creativeApi.boot({
    version: '1.0.0',
    baseCss: '',
    snapshot: { revision: 1, safeMode: false, staticConflicts: {}, mods: [consumerModSnapshotItem, baseModSnapshotItem] },
  });

  // provider-mod должен смонтироваться раньше consumer-mod (топологический порядок), и обе подписки + patchStyle должны сработать
  assert.ok(vmContext.__events.includes('consumer:isActive=true'));
  assert.ok(vmContext.__events.includes('whenActive:on:provider-mod'));
  assert.ok(vmContext.__events.includes('whenApi:on:77'));
  const runtimeMods = creativeApi.getRuntimeModifications();
  assert.equal(runtimeMods.length, 1);
  assert.equal(runtimeMods[0].sourceModId, 'consumer-mod');
  assert.equal(runtimeMods[0].targetModId, 'provider-mod');
  assert.ok(head.children.some((node) => node.getAttribute('data-ag-cr-mod-patch') === 'consumer-mod->provider-mod'));

  // Выключаем provider-mod -> cleanup у whenActive/whenApi обязан вызваться, а <style> патча исчезнуть!
  creativeApi.applyHostSnapshot({
    revision: 2,
    safeMode: false,
    staticConflicts: {},
    mods: [
      consumerModSnapshotItem,
      { ...baseModSnapshotItem, enabled: false, active: false, rendererCode: '' },
    ],
  });
  assert.ok(vmContext.__events.includes('whenActive:off'), 'whenActive cleanup must run when target mod is disabled');
  assert.ok(vmContext.__events.includes('whenApi:off'), 'whenApi cleanup must run when target mod is disabled');
  assert.equal(creativeApi.getRuntimeModifications().length, 0, 'Runtime CSS patch must be removed when target mod stops');
  assert.equal(
    head.children.some((node) => node.getAttribute('data-ag-cr-mod-patch') === 'consumer-mod->provider-mod'),
    false,
  );

  creativeApi.destroy();
  console.log('[12/13] Inter-mod relations, requires enforcement, backend & client ctx.mods SDK PASSED.');
}

// ============================================================================
// 11. Тест 13: Каталог модов, GitHub Releases (.zip), requires и автообновление
// ============================================================================

async function testCatalogAndAutoUpdater(tempRootDir) {
  // 13a. Чистые функции: SemVer, разбор GitHub URL и выбор релиза для монорепозитория
  assert.equal(compareSemver('1.2.0', '1.1.9'), 1);
  assert.equal(compareSemver('2.0.0', '2.0.0-beta.1'), 1);
  assert.equal(compareSemver('v1.0.0', '1.0.0'), 0);

  const monoParsed = parseGithubModUrl('https://github.com/C-like-900/antigravity-creative-mods/tree/main/mods/pixel-ember');
  assert.equal(monoParsed?.repo, 'C-like-900/antigravity-creative-mods');
  assert.equal(monoParsed?.subpath, 'mods/pixel-ember');

  const tagParsed = parseGithubModUrl('https://github.com/alice/my-mod/releases/tag/v1.3.0');
  assert.equal(tagParsed?.repo, 'alice/my-mod');
  assert.equal(tagParsed?.releaseTag, 'v1.3.0');

  const mockMonoReleases = [
    { tag_name: 'pixel-ember-v3.0.0', draft: true, prerelease: false, published_at: '2026-12-29T12:00:00Z', assets: [] },
    { tag_name: 'pixel-ember-v2.2.0-rc1', draft: false, prerelease: true, published_at: '2026-12-29T11:00:00Z', assets: [] },
    { tag_name: 'quota-dock-v1.5.0', draft: false, prerelease: false, published_at: '2026-12-29T10:00:00Z', assets: [] },
    {
      tag_name: 'pixel-ember-v2.1.0',
      draft: false,
      prerelease: false,
      published_at: '2026-12-28T10:00:00Z',
      assets: [{ name: 'pixel-ember-2.1.0.zip', browser_download_url: 'https://example.invalid/pixel-ember-2.1.0.zip' }],
    },
  ];
  const matchedMono = selectMatchingGithubRelease(mockMonoReleases, 'pixel-ember');
  assert.equal(matchedMono?.tag_name, 'pixel-ember-v2.1.0', 'Must ignore draft/prerelease and match mono-repo prefix');
  assert.equal(
    selectMatchingGithubRelease(mockMonoReleases, 'missing-mod'),
    null,
    'Must not fall back to another mod release in a per-mod tagged monorepo',
  );
  assert.equal(
    resolveReleaseZipUrl(matchedMono, 'C-like-900/Antigravity-creative-mods', 'pixel-ember').downloadUrl,
    'https://example.invalid/pixel-ember-2.1.0.zip',
  );

  // Проверка скриптов реестра: selectMatchingRelease и точечное удаление `remove` в монорепозитории
  const registryBuildModule = await import('../registry-template/scripts/build-catalog.mjs');
  const registryModerationModule = await import('../registry-template/scripts/handle-moderation.mjs');
  assert.equal(registryBuildModule.selectMatchingRelease(mockMonoReleases, 'pixel-ember')?.tag_name, 'pixel-ember-v2.1.0');
  assert.equal(
    registryBuildModule.selectMatchingRelease(mockMonoReleases, 'missing-mod'),
    null,
    'Registry selectMatchingRelease must not pick another mod release when per-mod tags exist',
  );

  const moderationTempDir = path.join(tempRootDir, 'registry-moderation-check');
  fs.mkdirSync(moderationTempDir, { recursive: true });
  const tempRegistryFile = path.join(moderationTempDir, 'registry.json');
  const tempBannedFile = path.join(moderationTempDir, 'banned.json');
  fs.writeFileSync(
    tempRegistryFile,
    JSON.stringify(
      {
        schemaVersion: 1,
        mods: [
          { id: 'alpha', repo: 'C-like-900/Antigravity-creative-mods', owner: 'C-like-900', path: 'mods/alpha' },
          { id: 'beta', repo: 'C-like-900/Antigravity-creative-mods', owner: 'C-like-900', path: 'mods/beta' },
        ],
      },
      null,
      2,
    ),
  );
  fs.writeFileSync(tempBannedFile, JSON.stringify({ users: [], repos: [], revokedMods: [] }, null, 2));
  const removeResult = registryModerationModule.applyModerationAction({
    labelName: 'remove',
    issueAuthor: 'C-like-900',
    repoOwner: 'C-like-900',
    issueBody:
      '### Ссылка на GitHub-репозиторий\n\nhttps://github.com/C-like-900/Antigravity-creative-mods\n\n### Папка мода внутри репозитория (опционально)\n\nmods/alpha\n',
    registryFile: tempRegistryFile,
    bannedFile: tempBannedFile,
  });
  assert.equal(removeResult.changed, true);
  assert.deepEqual(removeResult.removedIds, ['alpha']);
  const remainingRegistry = JSON.parse(fs.readFileSync(tempRegistryFile, 'utf8'));
  assert.deepEqual(
    remainingRegistry.mods.map((item) => item.id),
    ['beta'],
    'remove label on a monorepo mod issue must remove only the targeted subpath mod',
  );

  // 13b. Локальный HTTP-мок реестра и GitHub API (без выхода во внешний интернет)
  const buildModZip = (manifestObj, rendererBody) =>
    createZipBuffer([
      { name: 'manifest.json', data: JSON.stringify(manifestObj, null, 2) },
      { name: 'renderer.js', data: rendererBody },
      { name: 'style.css', data: `/* ${manifestObj.id} v${manifestObj.version} */` },
    ]);
  const sha256Hex = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');

  const tinyPngBytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+X1cAAAAASUVORK5CYII=',
    'base64',
  );

  const depCoreV1Zip = buildModZip(
    {
      id: 'dep-core',
      name: 'Dep Core',
      version: '1.0.0',
      settings: [{ key: 'greeting', type: 'text', label: 'Greeting', default: 'hi' }],
    },
    'globalThis.__depCoreVersion = "1.0.0";',
  );
  const depCoreV2Zip = buildModZip(
    {
      id: 'dep-core',
      name: 'Dep Core',
      version: '1.1.0',
      settings: [{ key: 'greeting', type: 'text', label: 'Greeting', default: 'hi' }],
    },
    'globalThis.__depCoreVersion = "1.1.0";',
  );
  const addonV1Zip = buildModZip(
    {
      id: 'addon-mod',
      name: 'Addon Mod',
      version: '1.0.0',
      relations: [{ mod: 'dep-core', type: 'requires', reason: 'Нужен Dep Core' }],
    },
    'globalThis.__addonVersion = "1.0.0";',
  );
  const addonV2Zip = buildModZip(
    {
      id: 'addon-mod',
      name: 'Addon Mod',
      version: '1.1.0',
      relations: [{ mod: 'dep-core', type: 'requires', reason: 'Нужен Dep Core' }],
    },
    'globalThis.__addonVersion = "1.1.0";',
  );
  const localDevV2Zip = buildModZip(
    { id: 'local-dev', name: 'Local Dev', version: '2.0.0' },
    'globalThis.__localDevVersion = "2.0.0";',
  );
  const directGithubZip = buildModZip(
    { id: 'direct-mod', name: 'Direct Mod', version: '1.0.0' },
    'globalThis.__directVersion = "1.0.0";',
  );

  let catalogPhase = 1;
  let baseUrl = '';

  const server = http.createServer((req, res) => {
    const reqUrl = String(req.url || '/').split('?')[0];
    if (reqUrl === '/catalog.json') {
      const isPhase2 = catalogPhase >= 2;
      const payload = {
        schemaVersion: 1,
        generatedAt: new Date().toISOString(),
        revokedMods: ['revoked-bad-mod'],
        mods: [
          {
            id: 'dep-core',
            name: 'Dep Core',
            version: isPhase2 ? '1.1.0' : '1.0.0',
            author: 'C-like-900',
            repo: 'C-like-900/antigravity-creative-mods',
            path: 'mods/dep-core',
            releaseTag: isPhase2 ? 'dep-core-v1.1.0' : 'dep-core-v1.0.0',
            downloadUrl: `${baseUrl}/zips/dep-core-${isPhase2 ? '1.1.0' : '1.0.0'}.zip`,
            sha256: sha256Hex(isPhase2 ? depCoreV2Zip : depCoreV1Zip),
            iconUrl: `${baseUrl}/icons/dep-core.png`,
            relations: [],
          },
          {
            id: 'addon-mod',
            name: 'Addon Mod',
            version: isPhase2 ? '1.1.0' : '1.0.0',
            author: 'C-like-900',
            repo: 'C-like-900/antigravity-creative-mods',
            path: 'mods/addon-mod',
            releaseTag: isPhase2 ? 'addon-mod-v1.1.0' : 'addon-mod-v1.0.0',
            downloadUrl: `${baseUrl}/zips/addon-mod-${isPhase2 ? '1.1.0' : '1.0.0'}.zip`,
            sha256: sha256Hex(isPhase2 ? addonV2Zip : addonV1Zip),
            relations: [{ mod: 'dep-core', type: 'requires', reason: 'Нужен Dep Core' }],
          },
          {
            id: 'local-dev',
            name: 'Local Dev',
            version: '2.0.0',
            author: 'C-like-900',
            repo: 'C-like-900/local-dev',
            releaseTag: 'v2.0.0',
            downloadUrl: `${baseUrl}/zips/local-dev-2.0.0.zip`,
            sha256: sha256Hex(localDevV2Zip),
            relations: [],
          },
        ],
      };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
      return;
    }

    if (reqUrl === '/icons/dep-core.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(tinyPngBytes);
      return;
    }
    if (reqUrl === '/zips/dep-core-1.0.0.zip') {
      res.writeHead(200, { 'Content-Type': 'application/zip' });
      res.end(depCoreV1Zip);
      return;
    }
    if (reqUrl === '/zips/dep-core-1.1.0.zip') {
      res.writeHead(200, { 'Content-Type': 'application/zip' });
      res.end(depCoreV2Zip);
      return;
    }
    if (reqUrl === '/zips/addon-mod-1.0.0.zip') {
      res.writeHead(200, { 'Content-Type': 'application/zip' });
      res.end(addonV1Zip);
      return;
    }
    if (reqUrl === '/zips/addon-mod-1.1.0.zip') {
      res.writeHead(200, { 'Content-Type': 'application/zip' });
      res.end(addonV2Zip);
      return;
    }
    if (reqUrl === '/zips/local-dev-2.0.0.zip') {
      res.writeHead(200, { 'Content-Type': 'application/zip' });
      res.end(localDevV2Zip);
      return;
    }
    if (reqUrl === '/repos/friend/direct-mod/releases') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify([
          {
            tag_name: 'v1.0.0',
            draft: false,
            prerelease: false,
            published_at: '2026-12-29T10:00:00Z',
            assets: [{ name: 'direct-mod-1.0.0.zip', browser_download_url: `${baseUrl}/zips/direct-mod-1.0.0.zip` }],
          },
        ]),
      );
      return;
    }
    if (reqUrl === '/zips/direct-mod-1.0.0.zip') {
      res.writeHead(200, { 'Content-Type': 'application/zip' });
      res.end(directGithubZip);
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const catalogPaths = resolveCreativePaths(path.join(tempRootDir, 'catalog-home'));
    // Создаём локальный мод разработчика без записи в installedSources — он не должен затираться автообновлением
    const localDevDir = path.join(catalogPaths.modsDir, 'local-dev');
    fs.mkdirSync(localDevDir, { recursive: true });
    fs.writeFileSync(
      path.join(localDevDir, 'manifest.json'),
      JSON.stringify({ id: 'local-dev', name: 'Local Dev', version: '1.0.0' }),
    );
    fs.writeFileSync(path.join(localDevDir, 'renderer.js'), 'globalThis.__localDevVersion = "1.0.0-local";');

    const modsManager = new ModsManager(catalogPaths);
    modsManager.reload();
    modsManager.updateCatalogConfig((catalogCfg) => {
      catalogCfg.urls = [`${baseUrl}/catalog.json`];
    });
    modsManager.saveConfigAndNotify();

    const catalogService = new CatalogService({
      modsManager,
      paths: catalogPaths,
      githubApiBase: baseUrl,
      githubWebBase: baseUrl,
    });

    // 13c. Загрузка каталога, конвертация удалённой иконки в CSP-safe data URL и расчёт плана requires
    const catalogResponse = await catalogService.fetchCatalog({ forceRefresh: true });
    assert.equal(catalogResponse.mods.length, 3);
    assert.deepEqual(catalogResponse.revokedMods, ['revoked-bad-mod']);
    const depCoreCatalogItem = catalogResponse.mods.find((item) => item.id === 'dep-core');
    assert.ok(depCoreCatalogItem.iconDataUrl.startsWith('data:image/png;base64,'), 'Remote icon must be cached as CSP-safe data URL');
    const addonCatalogItem = catalogResponse.mods.find((item) => item.id === 'addon-mod');
    assert.deepEqual(
      addonCatalogItem.installDependencies.map((item) => item.id),
      ['dep-core'],
      'Addon mod must advertise dep-core as auto-installed dependency',
    );

    // 13d. Установка в 1 клик: addon-mod автоматически ставит dep-core, включает оба и выставляет autoUpdate: true
    const installResult = await catalogService.installModFromCatalog('addon-mod');
    assert.deepEqual(installResult.installedIds, ['dep-core', 'addon-mod']);
    assert.equal(modsManager.isModActive('dep-core'), true);
    assert.equal(modsManager.isModActive('addon-mod'), true);
    assert.equal(modsManager.config.catalog.installedSources['dep-core']?.autoUpdate, true);
    assert.equal(modsManager.config.catalog.installedSources['addon-mod']?.autoUpdate, true);

    // Сохраняем пользовательскую настройку и файл данных dep-core, затем ВЫКЛЮЧАЕМ dep-core
    modsManager.setModSetting('dep-core', 'greeting', 'keep-my-setting');
    fs.mkdirSync(catalogPaths.dataDir, { recursive: true });
    const depDataFile = path.join(catalogPaths.dataDir, 'dep-core.json');
    fs.writeFileSync(depDataFile, JSON.stringify({ note: 'keep-my-data' }));
    modsManager.toggleMod('dep-core', false);

    // Для addon-mod выключаем автообновление — он не должен обновляться сам, но должен показать бейдж обновления
    catalogService.setModAutoUpdate('addon-mod', false);

    // 13e. Публикуем новые версии v1.1.0 в каталоге и запускаем проверку автообновлений
    catalogPhase = 2;
    const updateReport = await catalogService.checkAndApplyUpdates({ applyAutoUpdates: true });
    assert.deepEqual(updateReport.updatedIds, ['dep-core'], 'Only autoUpdate=true remote mod must auto-update');

    // Выключенный dep-core обновил файлы до 1.1.0, сохранил настройки и data, но ОСТАЛСЯ ВЫКЛЮЧЕННЫМ
    const depCoreAfter = modsManager.getModById('dep-core');
    assert.equal(depCoreAfter?.manifest?.version, '1.1.0');
    assert.equal(depCoreAfter?.enabled, false, 'Disabled mod must stay disabled after silent auto-update');
    assert.equal(depCoreAfter?.settings?.greeting, 'keep-my-setting', 'User modSettings must survive update');
    assert.deepEqual(JSON.parse(fs.readFileSync(depDataFile, 'utf8')), { note: 'keep-my-data' });

    // addon-mod (autoUpdate: false) остался на 1.0.0, но получил уведомление о доступной 1.1.0
    assert.equal(modsManager.getModById('addon-mod')?.manifest?.version, '1.0.0');
    assert.equal(modsManager.catalogRuntimeState.availableUpdates['addon-mod']?.version, '1.1.0');

    // Локальный мод разработчика (без installedSources) не тронут и не попадает в массовые обновления
    assert.equal(modsManager.getModById('local-dev')?.manifest?.version, '1.0.0');
    assert.equal(modsManager.catalogRuntimeState.availableUpdates['local-dev'], undefined);

    // 13f. Прямая установка по ссылке на GitHub-репозиторий через GitHub Releases (.zip)
    const directResult = await catalogService.installModFromGithubUrl('https://github.com/friend/direct-mod');
    assert.equal(directResult.modId, 'direct-mod');
    assert.equal(directResult.version, '1.0.0');
    assert.equal(modsManager.isModActive('direct-mod'), true);
    assert.equal(modsManager.config.catalog.installedSources['direct-mod']?.sourceType, 'github');

    await modsManager.disposeBackends();
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  console.log(
    '[13/13] Mod Catalog, GitHub Releases (.zip), 1-click requires install, disabled-mod auto-update & local protection PASSED.',
  );
}

// ============================================================================
// 12. Точка входа тестового прогона
// ============================================================================

async function runAllTestSuites() {
  testAllScriptsSyntax();

  const tempRootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-creative-test-'));
  const hasLocalModsDir = fs.existsSync(path.join(REPO_ROOT, 'mods'));
  try {
    testConfigPersistenceAndCoercion(tempRootDir);
    testZipRoundtripAndPathSafety();
    await testModsManagerLifecycle(tempRootDir);
    if (hasLocalModsDir) {
      testPixelEmberEngineInVm();
      testExtraSendEngineInVm();
      testSeparatorEngineInVm();
      await testEmojiChatCoreAndModules(tempRootDir);
      await testBundledModsAndBackends(tempRootDir);
    } else {
      console.log('[5-10/13] Bundled mod tests SKIPPED (clean core repository without local mods/).');
    }
    await testMcpHostZeroToolHandshake(tempRootDir);
    await testInterModRelationsAndSdk(tempRootDir);
    await testCatalogAndAutoUpdater(tempRootDir);

    console.log('\nALL 13 ANTIGRAVITY CREATIVE TEST SUITES PASSED!');
  } finally {
    fs.rmSync(tempRootDir, { recursive: true, force: true });
  }
}

await runAllTestSuites();
