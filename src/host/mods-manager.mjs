// ============================================================================
// Antigravity Creative — Менеджер модов, иконок, бэкендов и детектор конфликтов
// Отвечает за обнаружение модов в ~/.gemini/antigravity/creative/mods/,
// валидацию manifest.json, кодирование иконок, 3-уровневый статический анализ
// конфликтов, загрузку Node-бэкендов (backend.mjs), ZIP импорт/экспорт и hot-reload.
// ============================================================================

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  MOD_ID_RE,
  parseJsonSafe,
  readCreativeConfig,
  readModData,
  resolveModSettingsValues,
  writeCreativeConfig,
  writeModData,
} from './config.mjs';
import { IS_MAC, IS_WIN, ensureCreativeDirs } from './paths.mjs';
import { parseZipBuffer, zipDirectory } from './zip.mjs';

// ============================================================================
// 1. Константы статического анализа и фото-иконок модов
// ============================================================================

const CORE_THEME_CSS_VAR_RE = /--(?:background|content|shell|shell-canvas|body-background|foreground|sidebar|sidebar-secondary|sidebar-muted|card|card-border|border|popover|glass|secondary|muted|primary|link|code-foreground|error|warning|success|home-glow|scrim|syntax-[a-z0-9-]+)\s*:/gi;
const HOST_DOM_SELECTOR_RE = /(?:\[data-testid=["']([^"']+)["']\]|\.(agy-(?:home|sheet|inset-shell|shell)|surface-composer-card))/g;

const MIN_SHARED_CSS_VARS_FOR_CONFLICT = 3;
const MAX_REPORTED_CONFLICT_TARGETS = 8;
const HOT_RELOAD_DEBOUNCE_MS = 220;
const VALID_RELATION_TYPES = new Set(['requires', 'modifies', 'integrates']);
const MAX_RELATION_REASON_LENGTH = 240;
const LOCALE_CODE_RE = /^[a-z]{2}(?:-[a-z0-9]{2,8})?$/i;
const MAX_I18N_LOCALES = 12;

const ICON_MAX_BYTES = 512 * 1024;
const ICON_MAX_DATA_URL_LENGTH = Math.ceil(ICON_MAX_BYTES * 1.4) + 128;
const ICON_MIME_BY_EXTENSION = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
};
const AUTO_DISCOVERED_ICON_FILES = [
  'icon.webp',
  'icon.png',
  'icon.jpg',
  'icon.jpeg',
  'icon.svg',
  'icon.gif',
  'icon.avif',
];
const SAFE_DATA_IMAGE_URI_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif|avif|svg\+xml)(?:;charset=[^;,]+)?(?:;base64)?,/i;

// ============================================================================
// 2. Безопасные пути и загрузка фото-иконок модов
// ============================================================================

/**
 * Проверяет, что относительный путь не выходит за пределы папки конкретного мода.
 */
function resolveSafeModSubpath(modDir, relativePath) {
  if (!relativePath || typeof relativePath !== 'string') {
    return null;
  }
  const resolvedPath = path.resolve(modDir, relativePath);
  const relativeCheck = path.relative(modDir, resolvedPath);
  if (relativeCheck.startsWith('..') || path.isAbsolute(relativeCheck)) {
    return null;
  }
  return resolvedPath;
}

/**
 * Удаляет скрипты, foreignObject и inline-обработчики из SVG-разметки перед встраиванием.
 */
function sanitizeSvgMarkup(rawSvg) {
  return String(rawSvg || '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(?:xlink:)?href\s*=\s*(?:"\s*javascript:[^"]*"|'\s*javascript:[^']*')/gi, '');
}

/**
 * Возвращает пару `{ iconDataUrl, iconHash }` для указанного data URL иконки.
 */
function buildEncodedIconResult(dataUrl) {
  return {
    iconDataUrl: dataUrl,
    iconHash: crypto.createHash('sha1').update(dataUrl).digest('hex').slice(0, 12),
  };
}

/**
 * Загружает локальный файл иконки из папки мода и кодирует его в безопасный `data:image/*` URI.
 */
function loadModIconFromFile(modDir, relativePath, modIdForLog, logger) {
  const fullPath = resolveSafeModSubpath(modDir, relativePath);
  if (!fullPath || !fs.existsSync(fullPath)) {
    return null;
  }

  try {
    const fileStats = fs.statSync(fullPath);
    if (!fileStats.isFile()) {
      return null;
    }

    const extension = path.extname(fullPath).toLowerCase();
    const mimeType = ICON_MIME_BY_EXTENSION[extension];
    if (!mimeType) {
      return null;
    }

    if (fileStats.size <= 0 || fileStats.size > ICON_MAX_BYTES) {
      logger(
        `[icon:${modIdForLog}] Skipped ${relativePath}: size ${fileStats.size} bytes exceeds ${ICON_MAX_BYTES} limit.`
      );
      return null;
    }

    const fileBuffer = extension === '.svg'
      ? Buffer.from(sanitizeSvgMarkup(fs.readFileSync(fullPath, 'utf8')), 'utf8')
      : fs.readFileSync(fullPath);

    return buildEncodedIconResult(`data:${mimeType};base64,${fileBuffer.toString('base64')}`);
  } catch {
    // Повреждённый или недоступный файл иконки не должен мешать загрузке самого мода
    return null;
  }
}

/**
 * Находит и подготавливает иконку мода (data URI, inline SVG, явный путь в manifest.icon или автопоиск icon.*).
 */
function resolveModIcon(modDir, manifest, logger = () => {}) {
  const rawIcon = typeof manifest?.icon === 'string' ? manifest.icon.trim() : '';
  const modIdForLog = manifest?.id || path.basename(modDir);

  // 1. Готовый data:image/* URI прямо в manifest.icon
  if (rawIcon && SAFE_DATA_IMAGE_URI_RE.test(rawIcon) && rawIcon.length <= ICON_MAX_DATA_URL_LENGTH) {
    return buildEncodedIconResult(rawIcon);
  }

  // 2. Inline <svg>...</svg> в manifest.icon (изолируем через base64 data URI для <img>)
  if (rawIcon && /^<svg[\s>]/i.test(rawIcon) && rawIcon.length <= ICON_MAX_BYTES) {
    const cleanSvg = sanitizeSvgMarkup(rawIcon);
    const dataUrl = `data:image/svg+xml;base64,${Buffer.from(cleanSvg, 'utf8').toString('base64')}`;
    return buildEncodedIconResult(dataUrl);
  }

  // 3. Явный относительный путь к файлу в папке мода
  if (rawIcon) {
    const explicitIcon = loadModIconFromFile(modDir, rawIcon, modIdForLog, logger);
    if (explicitIcon) {
      return explicitIcon;
    }
    return { iconDataUrl: '', iconHash: '' };
  }

  // 4. Автопоиск icon.webp / icon.png / icon.jpg / icon.svg в корне папки мода
  for (const candidateFile of AUTO_DISCOVERED_ICON_FILES) {
    const discoveredIcon = loadModIconFromFile(modDir, candidateFile, modIdForLog, logger);
    if (discoveredIcon) {
      return discoveredIcon;
    }
  }

  return { iconDataUrl: '', iconHash: '' };
}

// ============================================================================
// 3. Статический анализ CSS, нормализация манифеста и детектор конфликтов
// ============================================================================

/**
 * Извлекает из CSS-кода мода переопределяемые токены темы и селекторы DOM Antigravity
 * для предупреждения о возможных конфликтах между модами.
 */
export function analyzeModCss(cssText) {
  const cssVariables = new Set();
  const hostSelectors = new Set();

  if (typeof cssText !== 'string' || !cssText.trim()) {
    return { cssVars: [], hostSelectors: [] };
  }

  const strippedCss = cssText.replace(/\/\*[\s\S]*?\*\//g, '');
  let match;

  CORE_THEME_CSS_VAR_RE.lastIndex = 0;
  while ((match = CORE_THEME_CSS_VAR_RE.exec(strippedCss)) !== null) {
    const variableName = match[0].slice(0, -1).trim().toLowerCase();
    cssVariables.add(variableName);
  }

  // Извлекаем заголовки селекторов (текст между '}' и '{'), игнорируя @-правила
  const ruleBlocks = strippedCss.split('{');
  for (let i = 0; i < ruleBlocks.length - 1; i += 1) {
    const rawHeader = ruleBlocks[i];
    const selectorHeader = rawHeader.slice(rawHeader.lastIndexOf('}') + 1).trim();
    if (!selectorHeader || selectorHeader.startsWith('@')) {
      continue;
    }

    HOST_DOM_SELECTOR_RE.lastIndex = 0;
    while ((match = HOST_DOM_SELECTOR_RE.exec(selectorHeader)) !== null) {
      if (match[1]) {
        hostSelectors.add(`[data-testid="${match[1]}"]`);
      } else if (match[2]) {
        hostSelectors.add(`.${match[2]}`);
      }
    }
  }

  return {
    cssVars: Array.from(cssVariables).sort(),
    hostSelectors: Array.from(hostSelectors).sort(),
  };
}

/**
 * Нормализует и фильтрует объявленные связи мода (`requires` / `modifies` / `integrates`).
 * Отбрасывает некорректные ID, дубликаты и ссылки мода на самого себя.
 */
function normalizeManifestRelations(rawRelations, selfModId) {
  if (!Array.isArray(rawRelations)) {
    return [];
  }

  const normalizedRelations = [];
  const seenKeys = new Set();

  for (const item of rawRelations) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const targetModId = String(item.mod || '').trim().toLowerCase();
    const relationType = String(item.type || '').trim().toLowerCase();
    if (!MOD_ID_RE.test(targetModId) || targetModId === selfModId) {
      continue;
    }
    if (!VALID_RELATION_TYPES.has(relationType)) {
      continue;
    }

    const dedupeKey = `${relationType}:${targetModId}`;
    if (seenKeys.has(dedupeKey)) {
      continue;
    }
    seenKeys.add(dedupeKey);

    normalizedRelations.push({
      mod: targetModId,
      type: relationType,
      reason: String(item.reason || '').trim().slice(0, MAX_RELATION_REASON_LENGTH),
    });
  }

  return normalizedRelations;
}

/**
 * Санитизирует блок локализации `manifest.i18n` (`{ en: { name, description, relations, sections, settings } }`).
 * Не ломает существующие моды без `i18n` и безопасно отбрасывает некорректные ключи.
 */
function normalizeManifestI18n(rawI18n) {
  if (!rawI18n || typeof rawI18n !== 'object' || Array.isArray(rawI18n)) {
    return {};
  }

  const normalizedByLocale = {};
  let localeCount = 0;

  for (const [rawLocale, rawLocaleData] of Object.entries(rawI18n)) {
    if (localeCount >= MAX_I18N_LOCALES) {
      break;
    }
    const localeCode = String(rawLocale || '').trim().toLowerCase();
    if (!LOCALE_CODE_RE.test(localeCode) || !rawLocaleData || typeof rawLocaleData !== 'object' || Array.isArray(rawLocaleData)) {
      continue;
    }

    const localeEntry = {};
    if (typeof rawLocaleData.name === 'string' && rawLocaleData.name.trim()) {
      localeEntry.name = rawLocaleData.name.trim().slice(0, 80);
    }
    if (typeof rawLocaleData.description === 'string' && rawLocaleData.description.trim()) {
      localeEntry.description = rawLocaleData.description.trim().slice(0, 320);
    }

    if (rawLocaleData.relations && typeof rawLocaleData.relations === 'object' && !Array.isArray(rawLocaleData.relations)) {
      const normalizedRelations = {};
      for (const [rawModId, rawReason] of Object.entries(rawLocaleData.relations)) {
        const cleanModId = String(rawModId || '').trim().toLowerCase();
        if (MOD_ID_RE.test(cleanModId) && typeof rawReason === 'string' && rawReason.trim()) {
          normalizedRelations[cleanModId] = rawReason.trim().slice(0, MAX_RELATION_REASON_LENGTH);
        }
      }
      if (Object.keys(normalizedRelations).length > 0) {
        localeEntry.relations = normalizedRelations;
      }
    }

    if (rawLocaleData.sections && typeof rawLocaleData.sections === 'object' && !Array.isArray(rawLocaleData.sections)) {
      const normalizedSections = {};
      for (const [sectionKey, rawSectionText] of Object.entries(rawLocaleData.sections)) {
        const cleanKey = String(sectionKey || '').trim().slice(0, 120);
        if (!cleanKey) {
          continue;
        }
        if (typeof rawSectionText === 'string' && rawSectionText.trim()) {
          normalizedSections[cleanKey] = { label: rawSectionText.trim().slice(0, 120) };
        } else if (rawSectionText && typeof rawSectionText === 'object' && !Array.isArray(rawSectionText)) {
          const sectionPatch = {};
          if (typeof rawSectionText.label === 'string' && rawSectionText.label.trim()) {
            sectionPatch.label = rawSectionText.label.trim().slice(0, 120);
          }
          if (typeof rawSectionText.description === 'string' && rawSectionText.description.trim()) {
            sectionPatch.description = rawSectionText.description.trim().slice(0, 320);
          }
          if (Object.keys(sectionPatch).length > 0) {
            normalizedSections[cleanKey] = sectionPatch;
          }
        }
      }
      if (Object.keys(normalizedSections).length > 0) {
        localeEntry.sections = normalizedSections;
      }
    }

    if (rawLocaleData.settings && typeof rawLocaleData.settings === 'object' && !Array.isArray(rawLocaleData.settings)) {
      const normalizedSettings = {};
      for (const [fieldKey, rawFieldText] of Object.entries(rawLocaleData.settings)) {
        const cleanFieldKey = String(fieldKey || '').trim().slice(0, 80);
        if (!cleanFieldKey) {
          continue;
        }
        if (typeof rawFieldText === 'string' && rawFieldText.trim()) {
          normalizedSettings[cleanFieldKey] = { label: rawFieldText.trim().slice(0, 120) };
          continue;
        }
        if (!rawFieldText || typeof rawFieldText !== 'object' || Array.isArray(rawFieldText)) {
          continue;
        }
        const fieldPatch = {};
        if (typeof rawFieldText.label === 'string' && rawFieldText.label.trim()) {
          fieldPatch.label = rawFieldText.label.trim().slice(0, 120);
        }
        if (typeof rawFieldText.description === 'string' && rawFieldText.description.trim()) {
          fieldPatch.description = rawFieldText.description.trim().slice(0, 360);
        }
        if (typeof rawFieldText.placeholder === 'string') {
          fieldPatch.placeholder = rawFieldText.placeholder.slice(0, 160);
        }
        if (typeof rawFieldText.unit === 'string') {
          fieldPatch.unit = rawFieldText.unit.slice(0, 24);
        }
        if (typeof rawFieldText.buttonLabel === 'string' && rawFieldText.buttonLabel.trim()) {
          fieldPatch.buttonLabel = rawFieldText.buttonLabel.trim().slice(0, 80);
        }
        if (rawFieldText.options && typeof rawFieldText.options === 'object' && !Array.isArray(rawFieldText.options)) {
          const normalizedOptions = {};
          for (const [optValue, optLabel] of Object.entries(rawFieldText.options)) {
            if (typeof optLabel === 'string' && optLabel.trim()) {
              normalizedOptions[String(optValue)] = optLabel.trim().slice(0, 120);
            }
          }
          if (Object.keys(normalizedOptions).length > 0) {
            fieldPatch.options = normalizedOptions;
          }
        }
        if (Object.keys(fieldPatch).length > 0) {
          normalizedSettings[cleanFieldKey] = fieldPatch;
        }
      }
      if (Object.keys(normalizedSettings).length > 0) {
        localeEntry.settings = normalizedSettings;
      }
    }

    if (Object.keys(localeEntry).length > 0) {
      normalizedByLocale[localeCode] = localeEntry;
      localeCount += 1;
    }
  }

  return normalizedByLocale;
}

/**
 * Валидирует и приводит к единой структуре объект manifest.json.
 */
export function normalizeManifest(rawManifest, fallbackId) {
  const source = rawManifest && typeof rawManifest === 'object' && !Array.isArray(rawManifest)
    ? rawManifest
    : null;
  if (!source) {
    throw new Error('manifest.json must be a JSON object');
  }

  const id = String(source.id || fallbackId || '').trim().toLowerCase();
  if (!MOD_ID_RE.test(id)) {
    throw new Error(`Invalid mod id "${id}" (use lowercase a-z, 0-9, -, _, .)`);
  }

  const name = String(source.name || id).trim().slice(0, 80);
  const version = String(source.version || '1.0.0').trim().slice(0, 32);
  const description = String(source.description || '').trim().slice(0, 320);
  const author = String(source.author || '').trim().slice(0, 80);
  const icon = typeof source.icon === 'string' && source.icon.length <= ICON_MAX_DATA_URL_LENGTH
    ? source.icon.trim()
    : '';
  const iconFit = source.iconFit === 'contain' ? 'contain' : 'cover';
  const defaultEnabled = source.defaultEnabled !== false;

  const claims = Array.isArray(source.claims)
    ? Array.from(
        new Set(
          source.claims
            .map((claim) => String(claim || '').trim())
            .filter((claim) => claim && claim.length <= 64)
        )
      )
    : [];

  const relations = normalizeManifestRelations(source.relations, id);

  const entry = {
    renderer: typeof source.entry?.renderer === 'string' ? source.entry.renderer : 'renderer.js',
    style: typeof source.entry?.style === 'string' ? source.entry.style : 'style.css',
    backend: typeof source.entry?.backend === 'string' ? source.entry.backend : 'backend.mjs',
  };

  const settings = Array.isArray(source.settings)
    ? source.settings.filter((item) => item && typeof item === 'object' && typeof item.type === 'string')
    : [];

  const i18n = normalizeManifestI18n(source.i18n);

  return {
    id,
    name,
    version,
    description,
    author,
    icon,
    iconFit,
    defaultEnabled,
    claims,
    relations,
    entry,
    settings,
    i18n,
  };
}

/**
 * Вычисляет множество фактически активных модов с учётом обязательных зависимостей (`requires`)
 * и список невыполненных зависимостей для каждого мода.
 */
export function computeActiveModsAndDependencies(mods, isSafeMode = false) {
  const modById = new Map(mods.map((mod) => [mod.id, mod]));
  const activeModIds = new Set();

  if (!isSafeMode) {
    for (const mod of mods) {
      if (mod.enabled && !mod.loadError) {
        activeModIds.add(mod.id);
      }
    }
  }

  // Итеративно исключаем моды, у которых хотя бы одна обязательная зависимость неактивна
  let hasChanged = true;
  while (hasChanged) {
    hasChanged = false;
    for (const modId of Array.from(activeModIds)) {
      const mod = modById.get(modId);
      const relations = mod?.manifest?.relations || [];
      const hasUnmetRequire = relations.some(
        (relation) => relation.type === 'requires' && !activeModIds.has(relation.mod)
      );
      if (hasUnmetRequire) {
        activeModIds.delete(modId);
        hasChanged = true;
      }
    }
  }

  const missingRequiresByMod = {};
  for (const mod of mods) {
    const missingList = [];
    const relations = mod?.manifest?.relations || [];

    for (const relation of relations) {
      if (relation.type !== 'requires') {
        continue;
      }
      const requiredMod = modById.get(relation.mod);
      if (!requiredMod) {
        missingList.push({
          modId: relation.mod,
          modName: relation.mod,
          status: 'missing',
          reason: relation.reason,
        });
      } else if (!requiredMod.enabled) {
        missingList.push({
          modId: requiredMod.id,
          modName: requiredMod.manifest.name,
          status: 'disabled',
          reason: relation.reason,
        });
      } else if (requiredMod.loadError) {
        missingList.push({
          modId: requiredMod.id,
          modName: requiredMod.manifest.name,
          status: 'error',
          reason: relation.reason,
        });
      } else if (!isSafeMode && !activeModIds.has(requiredMod.id)) {
        missingList.push({
          modId: requiredMod.id,
          modName: requiredMod.manifest.name,
          status: 'unmet-chain',
          reason: relation.reason,
        });
      }
    }

    missingRequiresByMod[mod.id] = missingList;
  }

  return { activeModIds, missingRequiresByMod };
}

/**
 * Упорядочивает список модов так, чтобы целевые моды связей (requires / integrates / modifies)
 * инициализировались раньше зависимых. Устойчиво к циклическим связям.
 */
function orderModsByDependencies(mods) {
  const modById = new Map(mods.map((mod) => [mod.id, mod]));
  const visitedIds = new Set();
  const visitingIds = new Set();
  const orderedMods = [];

  const visitMod = (mod) => {
    if (!mod || visitedIds.has(mod.id) || visitingIds.has(mod.id)) {
      return;
    }
    visitingIds.add(mod.id);
    const relations = mod.manifest?.relations || [];
    for (const relation of relations) {
      const targetMod = modById.get(relation.mod);
      if (targetMod) {
        visitMod(targetMod);
      }
    }
    visitingIds.delete(mod.id);
    visitedIds.add(mod.id);
    orderedMods.push(mod);
  };

  for (const mod of mods) {
    visitMod(mod);
  }
  return orderedMods;
}

/**
 * Вычисляет 3-уровневую матрицу статических конфликтов между включёнными модами:
 * общие claims, пересечение >= 3 ключевых CSS-переменных темы и общие селекторы DOM хоста.
 */
export function computeStaticConflicts(mods, activeModIds = null) {
  const enabledMods = mods.filter((mod) => {
    if (activeModIds instanceof Set) {
      return activeModIds.has(mod.id);
    }
    return mod.enabled && !mod.loadError;
  });
  const conflictsByMod = {};
  for (const mod of mods) {
    conflictsByMod[mod.id] = [];
  }

  const recordConflictPair = (firstMod, secondMod, kind, targets) => {
    if (!targets || targets.length === 0) {
      return;
    }
    conflictsByMod[firstMod.id].push({
      withModId: secondMod.id,
      withModName: secondMod.manifest.name,
      kind,
      targets,
    });
    conflictsByMod[secondMod.id].push({
      withModId: firstMod.id,
      withModName: firstMod.manifest.name,
      kind,
      targets,
    });
  };

  for (let i = 0; i < enabledMods.length; i += 1) {
    for (let j = i + 1; j < enabledMods.length; j += 1) {
      const firstMod = enabledMods[i];
      const secondMod = enabledMods[j];

      // Уровень 1: пересекающиеся объявленные claims (слоты / поверхности)
      const secondClaims = new Set(secondMod.manifest.claims);
      const sharedClaims = firstMod.manifest.claims.filter((claim) => secondClaims.has(claim));
      if (sharedClaims.length > 0) {
        recordConflictPair(firstMod, secondMod, 'claim', sharedClaims);
      }

      // Уровень 2: пересечение ключевых CSS-токенов темы (от 3 штук, чтобы не шуметь на одиночных переменных)
      const secondVars = new Set(secondMod.cssAnalysis.cssVars);
      const sharedVars = firstMod.cssAnalysis.cssVars.filter((variable) => secondVars.has(variable));
      if (sharedVars.length >= MIN_SHARED_CSS_VARS_FOR_CONFLICT) {
        recordConflictPair(firstMod, secondMod, 'css-vars', sharedVars.slice(0, MAX_REPORTED_CONFLICT_TARGETS));
      }

      // Уровень 3: пересечение селекторов DOM-элементов Antigravity в style.css
      const secondSelectors = new Set(secondMod.cssAnalysis.hostSelectors);
      const sharedSelectors = firstMod.cssAnalysis.hostSelectors.filter((selector) => secondSelectors.has(selector));
      if (sharedSelectors.length > 0) {
        recordConflictPair(
          firstMod,
          secondMod,
          'css-selector',
          sharedSelectors.slice(0, MAX_REPORTED_CONFLICT_TARGETS)
        );
      }
    }
  }

  return conflictsByMod;
}

/**
 * Вычисляет SHA-1 хэш по всем `.mjs`-файлам внутри папки мода для кэширования и hot-reload бэкенда.
 */
function computeBackendFilesHash(modDir) {
  try {
    const hasher = crypto.createHash('sha1');
    const mjsFiles = fs
      .readdirSync(modDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.mjs$/i.test(entry.name))
      .map((entry) => entry.name)
      .sort();

    for (const fileName of mjsFiles) {
      hasher.update(fileName).update('\0').update(fs.readFileSync(path.join(modDir, fileName))).update('\0');
    }
    return hasher.digest('hex');
  } catch {
    // При ошибке чтения возвращаем пустой хэш — бэкенд будет перечитан при следующем reload
    return '';
  }
}

/**
 * Возвращает системную команду для открытия директории в файловом менеджере текущей ОС.
 */
function resolveOpenFolderCommand() {
  if (IS_WIN) {
    return 'explorer.exe';
  }
  if (IS_MAC) {
    return 'open';
  }
  return 'xdg-open';
}

// ============================================================================
// 4. Класс ModsManager (дискавери, жизненный цикл бэкендов, ZIP, hot-reload)
// ============================================================================

export class ModsManager {
  constructor(paths, { onChange = null, logger = () => {} } = {}) {
    this.paths = paths;
    this.onChange = onChange;
    this.logger = logger;

    ensureCreativeDirs(paths);
    this.config = readCreativeConfig(paths.configFile);
    this.mods = [];
    this.activeModIds = new Set();
    this.missingRequiresByMod = {};
    this.staticConflicts = {};
    this.catalogRuntimeState = {
      availableUpdates: {},
      revokedModIds: new Set(),
      catalogModIds: new Set(),
    };
    this.backends = new Map(); // modId -> { hash, instance, methods }
    this._backendsSyncPromise = Promise.resolve();
    this.watcher = null;
    this.watchTimer = null;
    this.revision = 0;
  }

  /**
   * Загружает и валидирует один мод из указанной папки (манифест, renderer, CSS, бэкенд, иконка).
   */
  loadSingleMod(modDir, folderName) {
    const manifestPath = path.join(modDir, 'manifest.json');
    let manifest;
    let loadError = '';

    try {
      const rawText = fs.readFileSync(manifestPath, 'utf8');
      manifest = normalizeManifest(parseJsonSafe(rawText, null), folderName);
    } catch (err) {
      const lowerName = folderName.toLowerCase();
      const fallbackId = MOD_ID_RE.test(lowerName) ? lowerName : `invalid-${folderName}`;
      manifest = {
        id: fallbackId,
        name: folderName,
        version: '0.0.0',
        description: '',
        author: '',
        icon: '',
        iconFit: 'cover',
        defaultEnabled: false,
        claims: [],
        relations: [],
        entry: { renderer: 'renderer.js', style: 'style.css', backend: 'backend.mjs' },
        settings: [],
      };
      loadError = `manifest.json: ${err?.message || String(err)}`;
    }

    let rendererCode = '';
    let styleCss = '';
    let backendPath = '';
    let backendHash = '';

    if (!loadError) {
      const rendererPath = resolveSafeModSubpath(modDir, manifest.entry.renderer);
      if (rendererPath && fs.existsSync(rendererPath) && fs.statSync(rendererPath).isFile()) {
        try {
          rendererCode = fs.readFileSync(rendererPath, 'utf8');
        } catch (err) {
          loadError = `renderer read failed: ${err?.message || String(err)}`;
        }
      }

      const stylePath = resolveSafeModSubpath(modDir, manifest.entry.style);
      if (stylePath && fs.existsSync(stylePath) && fs.statSync(stylePath).isFile()) {
        try {
          styleCss = fs.readFileSync(stylePath, 'utf8');
        } catch (err) {
          loadError = loadError || `style read failed: ${err?.message || String(err)}`;
        }
      }

      const candidateBackendPath = resolveSafeModSubpath(modDir, manifest.entry.backend);
      if (candidateBackendPath && fs.existsSync(candidateBackendPath) && fs.statSync(candidateBackendPath).isFile()) {
        backendPath = candidateBackendPath;
        backendHash = computeBackendFilesHash(modDir);
      }
    }

    const { iconDataUrl, iconHash } = loadError
      ? { iconDataUrl: '', iconHash: '' }
      : resolveModIcon(modDir, manifest, this.logger);

    const hasExplicitEnabled = Object.prototype.hasOwnProperty.call(this.config.enabledMods, manifest.id);
    const enabled = hasExplicitEnabled ? Boolean(this.config.enabledMods[manifest.id]) : manifest.defaultEnabled;

    const settings = resolveModSettingsValues(manifest, this.config.modSettings[manifest.id]);
    const cssAnalysis = analyzeModCss(styleCss);

    const contentHash = crypto
      .createHash('sha1')
      .update(JSON.stringify(manifest))
      .update('\0')
      .update(rendererCode)
      .update('\0')
      .update(styleCss)
      .update('\0')
      .update(backendHash)
      .update('\0')
      .update(iconHash)
      .digest('hex')
      .slice(0, 12);

    return {
      id: manifest.id,
      dir: modDir,
      manifest,
      enabled,
      settings,
      rendererCode,
      styleCss,
      backendPath,
      backendHash,
      iconDataUrl,
      iconHash,
      cssAnalysis,
      contentHash,
      loadError,
    };
  }

  /**
   * Сортирует обнаруженные моды по сохранённому приоритету config.modOrder (новые добавляются по алфавиту).
   */
  orderDiscoveredMods(discoveredMap) {
    const orderedMods = [];
    const placedIds = new Set();

    for (const modId of this.config.modOrder) {
      if (discoveredMap.has(modId)) {
        orderedMods.push(discoveredMap.get(modId));
        placedIds.add(modId);
      }
    }

    const newlyDiscovered = Array.from(discoveredMap.values())
      .filter((mod) => !placedIds.has(mod.id))
      .sort((firstMod, secondMod) => firstMod.id.localeCompare(secondMod.id));

    for (const mod of newlyDiscovered) {
      orderedMods.push(mod);
    }

    const nextOrder = orderedMods.map((mod) => mod.id);
    const hasOrderChanged =
      nextOrder.length !== this.config.modOrder.length ||
      nextOrder.some((modId, index) => this.config.modOrder[index] !== modId);

    if (hasOrderChanged) {
      this.config.modOrder = nextOrder;
      try {
        this.config = writeCreativeConfig(this.paths.configFile, this.config);
      } catch {
        // Неудачная запись порядка при сканировании не должна прерывать загрузку модов
      }
    }

    return orderedMods;
  }

  /**
   * Перечитывает конфиг и все папки модов с диска, пересчитывает конфликты и синхронизирует бэкенды.
   */
  reload() {
    ensureCreativeDirs(this.paths);
    this.config = readCreativeConfig(this.paths.configFile);

    const dirEntries = fs.readdirSync(this.paths.modsDir, { withFileTypes: true });
    const discoveredMods = new Map();

    for (const entry of dirEntries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) {
        continue;
      }
      const modDir = path.join(this.paths.modsDir, entry.name);
      if (!fs.existsSync(path.join(modDir, 'manifest.json'))) {
        continue;
      }
      const loadedMod = this.loadSingleMod(modDir, entry.name);
      discoveredMods.set(loadedMod.id, loadedMod);
    }

    this.mods = this.orderDiscoveredMods(discoveredMods);
    const dependencyState = computeActiveModsAndDependencies(this.mods, Boolean(this.config.safeMode));
    this.activeModIds = dependencyState.activeModIds;
    this.missingRequiresByMod = dependencyState.missingRequiresByMod;
    this.staticConflicts = computeStaticConflicts(this.mods, this.activeModIds);
    this.revision += 1;
    this._backendsSyncPromise = this.syncBackends().catch(() => {
      // Ошибки отдельных бэкендов уже записаны в mod.loadError и creative.log
    });

    return this.getSnapshot();
  }

  /**
   * Возвращает true, если мод установлен, включён, без ошибок и все его `requires` выполнены.
   */
  isModActive(modId) {
    return this.activeModIds.has(String(modId || '').trim().toLowerCase());
  }

  /**
   * Возвращает компактную публичную карточку мода для межмодовых проверок (`ctx.mods.getInfo`).
   */
  getModPublicInfo(modId) {
    const mod = this.getModById(String(modId || '').trim().toLowerCase());
    if (!mod) {
      return null;
    }
    return {
      id: mod.id,
      name: mod.manifest.name,
      version: mod.manifest.version,
      enabled: mod.enabled,
      active: this.activeModIds.has(mod.id),
      hasBackend: Boolean(mod.backendPath),
    };
  }

  /**
   * Запускает новые/изменённые Node-бэкенды (backend.mjs) в порядке зависимостей и выгружает отключённые.
   */
  async syncBackends() {
    const activeBackendModIds = new Set();
    const startupOrder = orderModsByDependencies(this.mods);

    for (const mod of startupOrder) {
      if (!this.activeModIds.has(mod.id) || !mod.backendPath) {
        continue;
      }

      activeBackendModIds.add(mod.id);
      const previousBackend = this.backends.get(mod.id);
      if (previousBackend && previousBackend.hash === mod.backendHash) {
        continue;
      }

      if (previousBackend) {
        try {
          await previousBackend.instance?.dispose?.();
        } catch {
          // Ошибка при выгрузке старой версии бэкенда не должна блокировать загрузку новой
        }
        this.backends.delete(mod.id);
      }

      try {
        // Привязываем query-параметр ESM строго к хэшу содержимого (не к Date.now()),
        // чтобы неизменённый код не копил лишние графы модулей в памяти Node.js
        const moduleUrl = `${pathToFileURL(mod.backendPath).href}?v=${mod.backendHash}`;
        const importedModule = await import(moduleUrl);
        const backendFactory = importedModule.createBackend || importedModule.default;

        if (typeof backendFactory === 'function') {
          let isInsideCreateBackend = true;
          const hostContext = {
            modId: mod.id,
            modDir: mod.dir,
            dataDir: this.paths.dataDir,
            getSettings: () => this.getModById(mod.id)?.settings || {},
            readData: () => readModData(this.paths.dataDir, mod.id),
            writeData: (data) => writeModData(this.paths.dataDir, mod.id, data),
            log: (...logArgs) => this.logger(`[mod:${mod.id}]`, ...logArgs),
            mods: {
              isInstalled: (targetId) => Boolean(this.getModById(String(targetId || '').trim().toLowerCase())),
              isActive: (targetId) => this.isModActive(targetId),
              getInfo: (targetId) => this.getModPublicInfo(targetId),
              call: (targetId, methodName, payload) =>
                this.callBackendMethod(
                  String(targetId || '').trim().toLowerCase(),
                  methodName,
                  payload,
                  { skipSyncWait: isInsideCreateBackend }
                ),
            },
          };

          let instance;
          try {
            instance = await backendFactory(hostContext);
          } finally {
            isInsideCreateBackend = false;
          }

          const methods = instance?.methods && typeof instance.methods === 'object' ? instance.methods : {};
          this.backends.set(mod.id, { hash: mod.backendHash, instance, methods });
        }
      } catch (err) {
        mod.loadError = `backend.mjs: ${err?.message || String(err)}`;
        this.logger(`[backend error:${mod.id}]`, mod.loadError);
      }
    }

    // Выгружаем бэкенды модов, которые выключены, удалены, попали в Safe Mode или потеряли зависимость
    for (const [modId, backendEntry] of Array.from(this.backends.entries())) {
      if (!activeBackendModIds.has(modId)) {
        try {
          await backendEntry.instance?.dispose?.();
        } catch {
          // Ошибки dispose при выключении мода безопасно игнорируем
        }
        this.backends.delete(modId);
      }
    }
  }

  /**
   * Вызывает RPC-метод активного Node-бэкенда указанного мода (предварительно дожидаясь syncBackends).
   */
  async callBackendMethod(modId, methodName, payload, options = {}) {
    // Избегаем deadlock только при реентерабельном вызове hostCtx.mods.call() изнутри createBackend()
    if (this._backendsSyncPromise && !options?.skipSyncWait) {
      try {
        await this._backendsSyncPromise;
      } catch {
        // Ошибки синхронизации уже зафиксированы на уровне отдельных модов
      }
    }

    const backendEntry = this.backends.get(modId);
    if (!backendEntry) {
      throw new Error(`No active backend for mod "${modId}"`);
    }

    const methodFn = backendEntry.methods?.[methodName];
    if (typeof methodFn !== 'function') {
      throw new Error(`Unknown backend method "${methodName}" on mod "${modId}"`);
    }

    return await methodFn(payload);
  }

  /**
   * Корректно завершает все загруженные Node-бэкенды при остановке хоста.
   */
  async disposeBackends() {
    for (const backendEntry of this.backends.values()) {
      try {
        await backendEntry.instance?.dispose?.();
      } catch {
        // Продолжаем очистку остальных бэкендов даже при ошибке одного из них
      }
    }
    this.backends.clear();
  }

  /**
   * Ищет загруженный мод по его строковому ID.
   */
  getModById(modId) {
    return this.mods.find((mod) => mod.id === modId) || null;
  }

  /**
   * Обновляет рантайм-сводку каталога (доступные обновления и отозванные моды) без записи на диск.
   */
  setCatalogRuntimeState({ availableUpdates = {}, revokedModIds = new Set(), catalogModIds = new Set() } = {}) {
    this.catalogRuntimeState = {
      availableUpdates: { ...availableUpdates },
      revokedModIds: revokedModIds instanceof Set ? new Set(revokedModIds) : new Set(revokedModIds || []),
      catalogModIds: catalogModIds instanceof Set ? new Set(catalogModIds) : new Set(catalogModIds || []),
    };
  }

  /**
   * Изменяет блок `config.catalog` через переданную функцию-мутатор и сохраняет конфиг на диск.
   */
  updateCatalogConfig(mutatorFn) {
    if (!this.config.catalog || typeof this.config.catalog !== 'object') {
      this.config.catalog = { urls: [], submitUrl: '', autoUpdateCheckMinutes: 60, installedSources: {} };
    }
    if (!this.config.catalog.installedSources || typeof this.config.catalog.installedSources !== 'object') {
      this.config.catalog.installedSources = {};
    }
    mutatorFn(this.config.catalog);
    this.config = writeCreativeConfig(this.paths.configFile, this.config);
    return this.config.catalog;
  }

  /**
   * Рассылает снимок состояния подписчикам (например, открытым окнам Antigravity).
   */
  notifyChange(snapshot = this.getSnapshot()) {
    if (typeof this.onChange === 'function') {
      this.onChange(snapshot);
    }
  }

  /**
   * Формирует снимок состояния всех модов для передачи в окно Antigravity.
   * При `includeCode: false` не пересылает повторно тяжёлый код/CSS/иконки (быстрое обновление настроек).
   */
  getSnapshot({ includeCode = true } = {}) {
    const catalogConfig = this.config.catalog || {};
    const installedSources = catalogConfig.installedSources || {};
    const availableUpdatesMap = this.catalogRuntimeState?.availableUpdates || {};
    const revokedModIds = this.catalogRuntimeState?.revokedModIds || new Set();
    const catalogModIds = this.catalogRuntimeState?.catalogModIds || new Set();

    return {
      revision: this.revision,
      safeMode: Boolean(this.config.safeMode),
      modsDir: this.paths.modsDir,
      configFile: this.paths.configFile,
      staticConflicts: this.staticConflicts,
      catalog: {
        urls: Array.isArray(catalogConfig.urls) ? catalogConfig.urls : [],
        submitUrl: String(catalogConfig.submitUrl || ''),
        availableUpdatesCount: Object.keys(availableUpdatesMap).length,
      },
      mods: this.mods.map((mod, priorityIndex) => {
        const isActive = this.activeModIds.has(mod.id);
        const missingRequires = this.missingRequiresByMod[mod.id] || [];
        const sourceRecord = installedSources[mod.id] || null;
        const availableUpdate = availableUpdatesMap[mod.id] || null;
        const payloadFields = includeCode
          ? {
              rendererCode: isActive ? mod.rendererCode : '',
              styleCss: isActive ? mod.styleCss : '',
              iconDataUrl: mod.iconDataUrl || '',
            }
          : {
              codeOmitted: true,
              iconOmitted: true,
            };

        return {
          id: mod.id,
          priority: priorityIndex,
          enabled: mod.enabled,
          active: isActive,
          missingRequires,
          catalogMeta: {
            sourceType: sourceRecord?.sourceType || 'local',
            repo: sourceRecord?.repo || '',
            path: sourceRecord?.path || '',
            releaseTag: sourceRecord?.releaseTag || '',
            autoUpdate: sourceRecord ? Boolean(sourceRecord.autoUpdate) : false,
            inCatalog: catalogModIds.has(mod.id),
            availableUpdate: availableUpdate
              ? {
                  version: availableUpdate.version,
                  releaseTag: availableUpdate.releaseTag || '',
                  releaseNotes: availableUpdate.releaseNotes || '',
                }
              : null,
            isRevoked: revokedModIds.has(mod.id),
          },
          manifest: mod.manifest,
          settings: mod.settings,
          ...payloadFields,
          hasBackend: Boolean(mod.backendPath),
          contentHash: mod.contentHash,
          loadError: mod.loadError,
        };
      }),
    };
  }

  /**
   * Сохраняет конфиг, перечитывает моды и рассылает свежий снимок подписчикам.
   */
  saveConfigAndNotify() {
    this.config = writeCreativeConfig(this.paths.configFile, this.config);
    const snapshot = this.reload();
    if (typeof this.onChange === 'function') {
      this.onChange(snapshot);
    }
    return snapshot;
  }

  /**
   * Включает или выключает мод по ID.
   */
  toggleMod(modId, enabled) {
    if (!MOD_ID_RE.test(modId)) {
      throw new Error('Invalid mod id');
    }
    this.config.enabledMods[modId] = Boolean(enabled);
    return this.saveConfigAndNotify();
  }

  /**
   * Обновляет одну настройку мода по быстрому пути (без перечитывания всех файлов с диска).
   */
  setModSetting(modId, key, value) {
    const mod = this.getModById(modId);
    if (!mod) {
      throw new Error(`Mod not found: ${modId}`);
    }
    if (!this.config.modSettings[modId]) {
      this.config.modSettings[modId] = {};
    }

    this.config.modSettings[modId][key] = value;
    this.config = writeCreativeConfig(this.paths.configFile, this.config);

    // Быстрый путь: обновляем настройки в памяти и отправляем облегчённый снимок без кода модов
    mod.settings = resolveModSettingsValues(mod.manifest, this.config.modSettings[modId]);
    this.revision += 1;

    const snapshot = this.getSnapshot({ includeCode: false });
    if (typeof this.onChange === 'function') {
      this.onChange(snapshot);
    }
    return { snapshot, settings: mod.settings };
  }

  /**
   * Сбрасывает все пользовательские настройки указанного мода к значениям по умолчанию.
   */
  resetModSettings(modId) {
    const mod = this.getModById(modId);
    if (!mod) {
      throw new Error(`Mod not found: ${modId}`);
    }

    delete this.config.modSettings[modId];
    this.config = writeCreativeConfig(this.paths.configFile, this.config);
    mod.settings = resolveModSettingsValues(mod.manifest, {});
    this.revision += 1;

    const snapshot = this.getSnapshot({ includeCode: false });
    if (typeof this.onChange === 'function') {
      this.onChange(snapshot);
    }
    return { snapshot, settings: mod.settings };
  }

  /**
   * Сдвигает приоритет мода на одну позицию вверх (`'up'`) или вниз (`'down'`).
   */
  moveMod(modId, direction) {
    const currentIndex = this.config.modOrder.indexOf(modId);
    if (currentIndex < 0) {
      return this.getSnapshot();
    }

    const targetIndex = direction === 'up' ? currentIndex - 1 : currentIndex + 1;
    if (targetIndex < 0 || targetIndex >= this.config.modOrder.length) {
      return this.getSnapshot();
    }

    const nextOrder = [...this.config.modOrder];
    const [movedModId] = nextOrder.splice(currentIndex, 1);
    nextOrder.splice(targetIndex, 0, movedModId);
    this.config.modOrder = nextOrder;

    return this.saveConfigAndNotify();
  }

  /**
   * Переключает глобальный Safe Mode (временно выгружает все моды без их удаления).
   */
  setSafeMode(enabled) {
    this.config.safeMode = Boolean(enabled);
    return this.saveConfigAndNotify();
  }

  /**
   * Импортирует мод из base64-строки ZIP-архива (поддерживает как плоский архив, так и корневую папку).
   */
  importModFromZipBase64(base64String) {
    const zipBuffer = Buffer.from(String(base64String || ''), 'base64');
    const entries = parseZipBuffer(zipBuffer);
    if (entries.length === 0) {
      throw new Error('ZIP archive is empty');
    }

    let manifestEntry = entries.find((entry) => entry.name === 'manifest.json');
    let stripPrefix = '';

    if (!manifestEntry) {
      const nestedManifest = entries.find((entry) => /^[^/]+\/manifest\.json$/.test(entry.name));
      if (!nestedManifest) {
        throw new Error('ZIP archive must contain manifest.json');
      }
      manifestEntry = nestedManifest;
      stripPrefix = nestedManifest.name.slice(0, nestedManifest.name.indexOf('/') + 1);
    }

    const parsedManifest = normalizeManifest(parseJsonSafe(manifestEntry.data.toString('utf8'), null), '');
    const destinationDir = path.join(this.paths.modsDir, parsedManifest.id);
    fs.mkdirSync(destinationDir, { recursive: true });

    for (const entry of entries) {
      let relativePath = entry.name;
      if (stripPrefix) {
        if (!relativePath.startsWith(stripPrefix)) {
          continue;
        }
        relativePath = relativePath.slice(stripPrefix.length);
      }
      if (!relativePath) {
        continue;
      }

      const targetPath = resolveSafeModSubpath(destinationDir, relativePath);
      if (!targetPath) {
        throw new Error(`Blocked unsafe path in ZIP: ${relativePath}`);
      }
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.writeFileSync(targetPath, entry.data);
    }

    if (!Object.prototype.hasOwnProperty.call(this.config.enabledMods, parsedManifest.id)) {
      this.config.enabledMods[parsedManifest.id] = true;
    }

    const snapshot = this.saveConfigAndNotify();
    return {
      modId: parsedManifest.id,
      modName: parsedManifest.name,
      snapshot,
    };
  }

  /**
   * Упаковывает установленный мод в ZIP и возвращает имя файла с содержимым в base64.
   */
  exportModToZipBase64(modId) {
    const mod = this.getModById(modId);
    if (!mod) {
      throw new Error(`Mod not found: ${modId}`);
    }
    const zipBuffer = zipDirectory(mod.dir, mod.id);
    return {
      filename: `${mod.id}-${mod.manifest.version}.zip`,
      base64: zipBuffer.toString('base64'),
    };
  }

  /**
   * Полностью удаляет папку мода с диска и очищает его записи в config.json.
   */
  deleteMod(modId) {
    const mod = this.getModById(modId);
    if (!mod) {
      throw new Error(`Mod not found: ${modId}`);
    }
    fs.rmSync(mod.dir, { recursive: true, force: true });
    delete this.config.enabledMods[modId];
    delete this.config.modSettings[modId];
    if (this.config.catalog?.installedSources) {
      delete this.config.catalog.installedSources[modId];
    }
    if (this.catalogRuntimeState?.availableUpdates) {
      delete this.catalogRuntimeState.availableUpdates[modId];
    }
    this.config.modOrder = this.config.modOrder.filter((id) => id !== modId);
    return this.saveConfigAndNotify();
  }

  /**
   * Открывает каталог пользовательских модов в системном проводнике.
   */
  openModsFolder() {
    ensureCreativeDirs(this.paths);
    const targetDir = this.paths.modsDir;
    try {
      const openCommand = resolveOpenFolderCommand();
      const childProcess = spawn(openCommand, [targetDir], { detached: true, stdio: 'ignore' });
      childProcess.unref();
      return { ok: true, path: targetDir };
    } catch (err) {
      return { ok: false, error: err?.message || String(err), path: targetDir };
    }
  }

  /**
   * Запускает рекурсивное наблюдение за папкой mods/ для мгновенного hot-reload при сохранении файлов.
   */
  startWatching() {
    if (this.watcher) {
      return;
    }
    ensureCreativeDirs(this.paths);

    try {
      this.watcher = fs.watch(this.paths.modsDir, { recursive: true }, (_eventType, filename) => {
        if (!filename || String(filename).includes('.tmp')) {
          return;
        }
        if (this.watchTimer) {
          clearTimeout(this.watchTimer);
        }
        this.watchTimer = setTimeout(() => {
          this.watchTimer = null;
          this.logger('Hot-reloading mods after file change:', filename);
          const snapshot = this.reload();
          if (typeof this.onChange === 'function') {
            this.onChange(snapshot);
          }
        }, HOT_RELOAD_DEBOUNCE_MS);
      });
    } catch {
      // На платформах без поддержки recursive fs.watch используется ручная кнопка «Перезагрузить»
    }
  }

  /**
   * Останавливает наблюдение за файловой системой и сбрасывает таймер дебаунса.
   */
  stopWatching() {
    if (this.watchTimer) {
      clearTimeout(this.watchTimer);
      this.watchTimer = null;
    }
    if (this.watcher) {
      try {
        this.watcher.close();
      } catch {
        // Наблюдатель мог быть уже закрыт
      }
      this.watcher = null;
    }
  }
}
