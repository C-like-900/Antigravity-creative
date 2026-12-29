/**
 * Скрипт установки, обновления и удаления Antigravity Creative.
 * Копирует 0-tool плагин в ~/.gemini/config/plugins/antigravity-creative/,
 * синхронизирует встроенные моды, проверяет синтаксис через node --check
 * и при запущенном Antigravity выполняет живую инъекцию без перезапуска окна.
 */

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectAntigravityPages, readActiveCdpPorts } from '../src/host/cdp.mjs';
import { CreativeInjector } from '../src/host/injector.mjs';
import {
  ensureCreativeDirs,
  resolveCreativePaths,
  resolveDevToolsPortFiles,
  resolvePluginInstallDir,
} from '../src/host/paths.mjs';

// ============================================================================
// 1. Константы и утилиты файловой системы
// ============================================================================

const SCRIPT_FILE_PATH = fileURLToPath(import.meta.url);
const SCRIPT_DIR_PATH = path.dirname(SCRIPT_FILE_PATH);
const REPO_ROOT = path.resolve(SCRIPT_DIR_PATH, '..');

const LOG_PREFIX = '[antigravity-creative]';
const IGNORED_COPY_NAMES = new Set(['.DS_Store', 'Thumbs.db', 'node_modules']);
const PLUGIN_DOC_FILES = ['README.md', 'SDK.md'];
const JS_FILE_PATTERN = /\.(?:mjs|js)$/i;
const LOCK_HEARTBEAT_TTL_MS = 16000;

/**
 * Рекурсивно копирует файл или папку, пропуская служебный мусор ОС и node_modules.
 */
function copyRecursive(sourcePath, destinationPath) {
  const fileStats = fs.statSync(sourcePath);

  if (!fileStats.isDirectory()) {
    fs.mkdirSync(path.dirname(destinationPath), { recursive: true });
    fs.copyFileSync(sourcePath, destinationPath);
    return;
  }

  fs.mkdirSync(destinationPath, { recursive: true });
  for (const entry of fs.readdirSync(sourcePath, { withFileTypes: true })) {
    if (IGNORED_COPY_NAMES.has(entry.name)) {
      continue;
    }

    copyRecursive(
      path.join(sourcePath, entry.name),
      path.join(destinationPath, entry.name),
    );
  }
}

/**
 * Рекурсивно собирает все .js и .mjs файлы в указанной папке для проверки синтаксиса.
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
 * Проверяет, жив ли процесс по PID (сигнал 0 не убивает процесс, EPERM означает «жив, но чужие права»).
 */
function isProcessAlive(processId) {
  if (!Number.isInteger(processId) || processId <= 0) {
    return false;
  }

  try {
    process.kill(processId, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

// ============================================================================
// 2. Удаление плагина (--uninstall)
// ============================================================================

/**
 * Если от предыдущего запуска остался фоновый CLI-watcher, аккуратно останавливает его и удаляет lock.
 */
function stopCliWatcherFromLock(lockFilePath) {
  if (!fs.existsSync(lockFilePath)) {
    return;
  }

  try {
    const lockData = JSON.parse(fs.readFileSync(lockFilePath, 'utf8'));
    if (lockData?.pid && lockData.source === 'cli-watch') {
      try {
        process.kill(lockData.pid, 'SIGTERM');
      } catch {
        // Процесс watcher мог уже завершиться сам — безопасно продолжаем очистку lock-файла.
      }
    }

    try {
      fs.unlinkSync(lockFilePath);
    } catch {
      // Lock-файл мог уже быть удалён самим процессом при выходе.
    }
  } catch {
    // Повреждённый или занятый lock-файл не должен блокировать удаление плагина.
  }
}

/**
 * Полностью удаляет плагин, снимает UI из открытых окон Antigravity и опционально чистит данные пользователя.
 */
async function runUninstall({ pluginDir, paths, shouldPurgeData }) {
  stopCliWatcherFromLock(paths.lockFile);

  console.log(`${LOG_PREFIX} Running live UI teardown...`);
  try {
    const injector = new CreativeInjector({ paths, logger: () => {} });
    await injector.teardownAllWindows();
    await injector.stop({ teardownUi: false });
  } catch {
    // Если Antigravity закрыт или CDP недоступен, teardown пропускаем без ошибки.
  }

  if (fs.existsSync(pluginDir)) {
    fs.rmSync(pluginDir, { recursive: true, force: true });
    console.log(`${LOG_PREFIX} Removed plugin directory: ${pluginDir}`);
  } else {
    console.log(`${LOG_PREFIX} Plugin directory was not installed.`);
  }

  if (shouldPurgeData && fs.existsSync(paths.creativeHome)) {
    fs.rmSync(paths.creativeHome, { recursive: true, force: true });
    console.log(`${LOG_PREFIX} Purged creative data directory: ${paths.creativeHome}`);
  } else {
    console.log(`${LOG_PREFIX} Preserved user mods & settings at: ${paths.creativeHome}`);
  }

  console.log(`${LOG_PREFIX} Uninstall complete.`);
}

// ============================================================================
// 3. Установка плагина, синхронизация модов и проверка синтаксиса
// ============================================================================

/**
 * Копирует манифест 0-tool плагина, конфиг MCP, ассеты, исходники ядра и документацию.
 */
function installPluginFiles(pluginDir) {
  fs.mkdirSync(pluginDir, { recursive: true });
  copyRecursive(path.join(REPO_ROOT, 'plugin', 'plugin.json'), path.join(pluginDir, 'plugin.json'));
  copyRecursive(path.join(REPO_ROOT, 'plugin', 'mcp_config.json'), path.join(pluginDir, 'mcp_config.json'));
  copyRecursive(path.join(REPO_ROOT, 'plugin', 'assets'), path.join(pluginDir, 'assets'));
  copyRecursive(path.join(REPO_ROOT, 'package.json'), path.join(pluginDir, 'package.json'));
  copyRecursive(path.join(REPO_ROOT, 'src'), path.join(pluginDir, 'src'));

  for (const docName of PLUGIN_DOC_FILES) {
    const docSourcePath = path.join(REPO_ROOT, docName);
    if (fs.existsSync(docSourcePath)) {
      copyRecursive(docSourcePath, path.join(pluginDir, docName));
    }
  }

  console.log(`${LOG_PREFIX} Installed 0-tool plugin to: ${pluginDir}`);
}

/**
 * Удаляет устаревшие .js/.mjs скрипты в установленной папке мода, которых больше нет в репозитории
 * (например, переименованные или выпиленные модули бэкенда), не трогая пользовательские файлы.
 */
function removeStaleModScripts(sourceModDir, destModDir) {
  if (!fs.existsSync(destModDir)) {
    return;
  }

  const currentSourceFiles = new Set(fs.readdirSync(sourceModDir));
  for (const oldEntry of fs.readdirSync(destModDir, { withFileTypes: true })) {
    if (!oldEntry.isFile() || !JS_FILE_PATTERN.test(oldEntry.name)) {
      continue;
    }

    if (currentSourceFiles.has(oldEntry.name)) {
      continue;
    }

    try {
      fs.rmSync(path.join(destModDir, oldEntry.name), { force: true });
    } catch {
      // Если файл временно заблокирован Windows, не срываем остальную синхронизацию.
    }
  }
}

/**
 * Синхронизирует встроенные моды из папки mods/ репозитория в ~/.gemini/antigravity/creative/mods/.
 */
function syncBundledMods(paths) {
  ensureCreativeDirs(paths);

  const bundledModsRoot = path.join(REPO_ROOT, 'mods');
  const installedModIds = [];
  if (!fs.existsSync(bundledModsRoot)) {
    console.log(`${LOG_PREFIX} Synced bundled mods () to: ${paths.modsDir}`);
    return installedModIds;
  }

  for (const entry of fs.readdirSync(bundledModsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue;
    }

    const sourceModDir = path.join(bundledModsRoot, entry.name);
    if (!fs.existsSync(path.join(sourceModDir, 'manifest.json'))) {
      continue;
    }

    const destModDir = path.join(paths.modsDir, entry.name);
    removeStaleModScripts(sourceModDir, destModDir);
    copyRecursive(sourceModDir, destModDir);
    installedModIds.push(entry.name);
  }

  console.log(`${LOG_PREFIX} Synced bundled mods (${installedModIds.join(', ')}) to: ${paths.modsDir}`);
  return installedModIds;
}

/**
 * Прогоняет `node --check` по всем установленным .js/.mjs файлам ядра и синхронизированных модов.
 */
function verifyInstalledSyntax(pluginDir, modsDir, installedModIds) {
  const filesToCheck = [];
  collectJsFiles(path.join(pluginDir, 'src'), filesToCheck);

  for (const modId of installedModIds) {
    collectJsFiles(path.join(modsDir, modId), filesToCheck);
  }

  for (const filePath of filesToCheck) {
    const syntaxResult = spawnSync(process.execPath, ['--check', filePath], { encoding: 'utf8' });
    if (syntaxResult.status !== 0) {
      throw new Error(`Syntax check failed for ${filePath}:\n${syntaxResult.stderr}`);
    }
  }

  console.log(`${LOG_PREFIX} Verified syntax of ${filesToCheck.length} JS/MJS files.`);
}

// ============================================================================
// 4. Живая инъекция по CDP и запуск резервного watcher
// ============================================================================

/**
 * Проверяет lock-файл хоста: оставляет живой mcp-host, перезапускает старый cli-watch
 * и очищает зависший lock с протухшим heartbeat.
 */
function inspectExistingHostLock(lockFilePath) {
  if (!fs.existsSync(lockFilePath)) {
    return { isMcpHostAlive: false };
  }

  try {
    const lockData = JSON.parse(fs.readFileSync(lockFilePath, 'utf8'));
    if (!lockData?.pid) {
      return { isMcpHostAlive: false };
    }

    const isAlive = isProcessAlive(lockData.pid);
    const hasFreshHeartbeat =
      typeof lockData.heartbeatAt === 'number' &&
      Date.now() - lockData.heartbeatAt <= LOCK_HEARTBEAT_TTL_MS;

    if (isAlive && hasFreshHeartbeat && lockData.source === 'mcp-host') {
      return { isMcpHostAlive: true };
    }

    if (isAlive && hasFreshHeartbeat && lockData.source === 'cli-watch') {
      try {
        process.kill(lockData.pid, 'SIGTERM');
      } catch {
        // Старый watcher мог завершиться в момент между проверкой PID и сигналом.
      }
      try {
        fs.unlinkSync(lockFilePath);
      } catch {
        // Lock-файл уже удалён при завершении старого watcher.
      }
      return { isMcpHostAlive: false };
    }

    console.log(
      `${LOG_PREFIX} Clearing stale host lock (pid=${lockData.pid}, source=${lockData.source || 'unknown'}).`,
    );
    try {
      fs.unlinkSync(lockFilePath);
    } catch {
      // Файл мог исчезнуть конкурентно.
    }
  } catch {
    // Повреждённый JSON lock-файла не должен мешать живой инъекции.
  }

  return { isMcpHostAlive: false };
}

/**
 * Выводит диагностику CDP-портов, если ни одно главное окно Antigravity не было найдено.
 */
async function reportCdpDiagnostics() {
  const activePorts = readActiveCdpPorts();
  if (activePorts.length === 0) {
    console.log(`${LOG_PREFIX} No DevToolsActivePort file found at:`, resolveDevToolsPortFiles().join(', '));
    console.log(`${LOG_PREFIX} Launch Antigravity with --remote-debugging-port=0 to enable live mod injection.`);
    return;
  }

  for (const port of activePorts) {
    try {
      const inspection = await inspectAntigravityPages(port);
      console.log(
        `${LOG_PREFIX} CDP port ${port} responded (${inspection.total} targets, 0 matched main window):`,
        JSON.stringify(inspection.sampleRejected),
      );
    } catch (error) {
      const detail = error?.cause?.code || error?.code || error?.message || 'unreachable';
      console.log(
        `${LOG_PREFIX} CDP port ${port} unreachable (${detail}) — Antigravity likely restarted without --remote-debugging-port=0.`,
      );
    }
  }
}

/**
 * Запускает лёгкий фоновый CLI-watcher, если Antigravity ещё не успел поднять mcp-host:
 * благодаря этому настройки сохраняются на диск сразу, а при старте mcp-host watcher уступит управление.
 */
function startDetachedCliWatcher(pluginDir) {
  try {
    const watcherScriptPath = path.join(pluginDir, 'src', 'host', 'injector.mjs');
    const pluginDataDir = path.join(
      os.homedir(),
      '.gemini',
      'antigravity',
      'plugin_data',
      'antigravity-creative',
    );

    const childProcess = spawn(process.execPath, [watcherScriptPath, '--watch'], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: {
        ...process.env,
        AG_CREATIVE_PLUGIN_ROOT: pluginDir,
        AG_CREATIVE_PLUGIN_DATA: pluginDataDir,
      },
    });
    childProcess.unref();
    console.log(
      `${LOG_PREFIX} Started live background watcher (pid=${childProcess.pid}) for instant saving & hot-reload.`,
    );
  } catch {
    // Если ОС не позволила поднять detached-процесс, установка всё равно остаётся успешной.
  }
}

/**
 * Выполняет разовую горячую инъекцию в открытые окна Antigravity и при необходимости поднимает watcher.
 */
async function performLiveInjection(pluginDir, paths) {
  const { isMcpHostAlive } = inspectExistingHostLock(paths.lockFile);

  const installedPaths = { ...paths, pluginRoot: pluginDir };
  const injector = new CreativeInjector({
    paths: installedPaths,
    logger: (...messageParts) => console.log(LOG_PREFIX, ...messageParts),
  });

  const injectResults = await injector.scanAndInjectOnce({ hostConnected: true });
  if (injectResults.length === 0) {
    await reportCdpDiagnostics();
  } else {
    for (const result of injectResults) {
      const statusLabel = result.ok ? 'OK' : 'FAIL';
      console.log(`${LOG_PREFIX} Live inject [${statusLabel}] port=${result.port} · ${result.title}`);
    }
  }

  await injector.stop({ teardownUi: false });

  if (injectResults.length > 0 && !isMcpHostAlive) {
    startDetachedCliWatcher(pluginDir);
  }
}

// ============================================================================
// 5. Точка входа CLI
// ============================================================================

async function main() {
  const cliFlags = new Set(process.argv.slice(2));
  const isUninstall = cliFlags.has('--uninstall');
  const shouldPurgeData = cliFlags.has('--purge-data');
  const shouldInject = !cliFlags.has('--no-inject');

  const pluginDir = resolvePluginInstallDir();
  const paths = resolveCreativePaths();

  if (isUninstall) {
    await runUninstall({ pluginDir, paths, shouldPurgeData });
    return;
  }

  installPluginFiles(pluginDir);
  const installedModIds = syncBundledMods(paths);
  verifyInstalledSyntax(pluginDir, paths.modsDir, installedModIds);

  if (shouldInject) {
    await performLiveInjection(pluginDir, paths);
  }

  console.log(`\n${LOG_PREFIX} Done! Open Antigravity Settings -> ANTIGRAVITY CREATIVE to manage mods & live settings.`);
}

main().catch((error) => {
  console.error(`${LOG_PREFIX} Install failed:`, error?.message || error);
  process.exit(1);
});
