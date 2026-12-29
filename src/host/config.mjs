// ============================================================================
// Antigravity Creative — Конфигурация, валидация настроек и хранилище модов
// Обеспечивает атомарную запись JSON на диск, санитизацию config.json,
// приведение значений настроек по схеме манифеста и хранилище data/<mod>.json.
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';

// ============================================================================
// 1. Константы и безопасная работа с файлами
// ============================================================================

export const MOD_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
export const DEFAULT_CATALOG_URL = 'https://c-like-900.github.io/Antigravity-creative-registry/catalog.json';
export const DEFAULT_SUBMIT_MOD_URL = 'https://github.com/C-like-900/Antigravity-creative-registry/issues/new?template=submit-mod.yml';

const DEFAULT_POLL_INTERVAL_MS = 2500;
const MIN_POLL_INTERVAL_MS = 500;
const MAX_POLL_INTERVAL_MS = 30000;
const DEFAULT_AUTO_UPDATE_CHECK_MINUTES = 60;
const MIN_AUTO_UPDATE_CHECK_MINUTES = 5;
const MAX_AUTO_UPDATE_CHECK_MINUTES = 1440;
const MAX_CATALOG_URLS = 20;
const DEFAULT_MAX_TEXT_LENGTH = 2000;
const DEFAULT_FALLBACK_HEX_COLOR = '#fa8616';
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const GITHUB_REPO_SLUG_RE = /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i;
const VALID_SOURCE_TYPES = new Set(['catalog', 'github', 'local']);
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;

/**
 * Безопасно разбирает JSON-строку (с удалением UTF-8 BOM) и возвращает fallback при ошибке.
 */
export function parseJsonSafe(rawText, fallback = null) {
  try {
    return JSON.parse(String(rawText || '').replace(/^\uFEFF/, ''));
  } catch {
    // Повреждённый или неполный JSON не должен ронять хост
    return fallback;
  }
}

/**
 * Атомарно записывает текстовый файл через временный файл + rename.
 * При кратковременной блокировке rename антивирусом Windows падает на прямую запись.
 */
export function writeFileAtomicSync(filePath, content) {
  const parentDir = path.dirname(filePath);
  fs.mkdirSync(parentDir, { recursive: true });
  const tempPath = path.join(parentDir, `.${path.basename(filePath)}.tmp.${process.pid}.${Date.now()}`);

  try {
    fs.writeFileSync(tempPath, content, 'utf8');
    fs.renameSync(tempPath, filePath);
  } catch {
    try {
      if (fs.existsSync(tempPath)) {
        fs.unlinkSync(tempPath);
      }
    } catch {
      // Временный файл мог быть уже удалён или заблокирован системой
    }
    // Резервная прямая запись при ошибке переименования между томами или из-за блокировки AV
    fs.writeFileSync(filePath, content, 'utf8');
  }
}

// ============================================================================
// 2. Чтение, санитизация и сохранение config.json
// ============================================================================

/**
 * Проверяет и нормализует HTTP(S)-ссылку для источников каталога и отправки заявок.
 */
function sanitizeHttpUrl(rawUrl) {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!trimmed || trimmed.length > 512) {
    return '';
  }
  try {
    const parsedUrl = new URL(trimmed);
    if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
      return '';
    }
    return parsedUrl.href;
  } catch {
    // Некорректный URL отбрасываем при санитизации конфига
    return '';
  }
}

/**
 * Нормализует относительную подпапку мода внутри репозитория (без `..` и лишних слешей).
 */
function sanitizeRepoSubpath(rawSubpath) {
  const cleaned = String(rawSubpath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
  if (!cleaned || cleaned.includes('\0')) {
    return '';
  }
  const segments = cleaned.split('/').filter((segment) => segment && segment !== '.');
  if (segments.some((segment) => segment === '..' || /^[a-zA-Z]:$/.test(segment))) {
    return '';
  }
  return segments.join('/').slice(0, 180);
}

/**
 * Санитизирует запись об источнике установленного мода (`catalog.installedSources[modId]`).
 */
function sanitizeInstalledSource(rawSource) {
  if (!rawSource || typeof rawSource !== 'object' || Array.isArray(rawSource)) {
    return null;
  }
  const rawType = String(rawSource.sourceType || 'catalog').trim().toLowerCase();
  const sourceType = VALID_SOURCE_TYPES.has(rawType) ? rawType : 'catalog';

  const rawRepo = String(rawSource.repo || '').trim();
  const repo = GITHUB_REPO_SLUG_RE.test(rawRepo) ? rawRepo : '';
  const subpath = sanitizeRepoSubpath(rawSource.path);
  const releaseTag = String(rawSource.releaseTag || '').trim().slice(0, 120);
  const version = String(rawSource.version || '').trim().slice(0, 32);
  const rawSha = String(rawSource.sha256 || '').trim().toLowerCase();
  const sha256 = SHA256_HEX_RE.test(rawSha) ? rawSha : '';
  const downloadUrl = sanitizeHttpUrl(rawSource.downloadUrl);
  const defaultAutoUpdate = sourceType !== 'local';
  const autoUpdate = typeof rawSource.autoUpdate === 'boolean' ? rawSource.autoUpdate : defaultAutoUpdate;
  const updatedAt = Number.isFinite(Number(rawSource.updatedAt)) ? Number(rawSource.updatedAt) : 0;

  return {
    sourceType,
    repo,
    path: subpath,
    releaseTag,
    version,
    sha256,
    downloadUrl,
    autoUpdate,
    updatedAt,
  };
}

/**
 * Возвращает чистый объект конфигурации по умолчанию.
 */
export function defaultCreativeConfig() {
  return {
    schemaVersion: 1,
    safeMode: false,
    pollIntervalMs: DEFAULT_POLL_INTERVAL_MS,
    modOrder: [],
    enabledMods: {},
    modSettings: {},
    catalog: {
      urls: [DEFAULT_CATALOG_URL],
      submitUrl: DEFAULT_SUBMIT_MOD_URL,
      autoUpdateCheckMinutes: DEFAULT_AUTO_UPDATE_CHECK_MINUTES,
      installedSources: {},
    },
  };
}

/**
 * Проверяет и очищает сырую конфигурацию, отбрасывая некорректные типы и битые ID модов.
 */
export function sanitizeCreativeConfig(rawConfig) {
  const cleanConfig = defaultCreativeConfig();
  if (!rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) {
    return cleanConfig;
  }

  cleanConfig.safeMode = Boolean(rawConfig.safeMode);

  const isValidPollInterval =
    Number.isInteger(rawConfig.pollIntervalMs) &&
    rawConfig.pollIntervalMs >= MIN_POLL_INTERVAL_MS &&
    rawConfig.pollIntervalMs <= MAX_POLL_INTERVAL_MS;
  if (isValidPollInterval) {
    cleanConfig.pollIntervalMs = rawConfig.pollIntervalMs;
  }

  if (Array.isArray(rawConfig.modOrder)) {
    const seenModIds = new Set();
    for (const modId of rawConfig.modOrder) {
      if (typeof modId === 'string' && MOD_ID_RE.test(modId) && !seenModIds.has(modId)) {
        seenModIds.add(modId);
        cleanConfig.modOrder.push(modId);
      }
    }
  }

  if (rawConfig.enabledMods && typeof rawConfig.enabledMods === 'object' && !Array.isArray(rawConfig.enabledMods)) {
    for (const [modId, isEnabled] of Object.entries(rawConfig.enabledMods)) {
      if (MOD_ID_RE.test(modId) && typeof isEnabled === 'boolean') {
        cleanConfig.enabledMods[modId] = isEnabled;
      }
    }
  }

  if (rawConfig.modSettings && typeof rawConfig.modSettings === 'object' && !Array.isArray(rawConfig.modSettings)) {
    for (const [modId, modValues] of Object.entries(rawConfig.modSettings)) {
      if (MOD_ID_RE.test(modId) && modValues && typeof modValues === 'object' && !Array.isArray(modValues)) {
        cleanConfig.modSettings[modId] = { ...modValues };
      }
    }
  }

  if (rawConfig.catalog && typeof rawConfig.catalog === 'object' && !Array.isArray(rawConfig.catalog)) {
    const rawCatalog = rawConfig.catalog;
    if (Array.isArray(rawCatalog.urls)) {
      const uniqueUrls = [];
      const seenUrls = new Set();
      for (const candidateUrl of rawCatalog.urls) {
        const cleanUrl = sanitizeHttpUrl(candidateUrl);
        if (cleanUrl && !seenUrls.has(cleanUrl) && uniqueUrls.length < MAX_CATALOG_URLS) {
          seenUrls.add(cleanUrl);
          uniqueUrls.push(cleanUrl);
        }
      }
      cleanConfig.catalog.urls = uniqueUrls;
    }

    const cleanSubmitUrl = sanitizeHttpUrl(rawCatalog.submitUrl);
    if (cleanSubmitUrl) {
      cleanConfig.catalog.submitUrl = cleanSubmitUrl;
    }

    const checkMinutes = Number(rawCatalog.autoUpdateCheckMinutes);
    if (
      Number.isInteger(checkMinutes) &&
      checkMinutes >= MIN_AUTO_UPDATE_CHECK_MINUTES &&
      checkMinutes <= MAX_AUTO_UPDATE_CHECK_MINUTES
    ) {
      cleanConfig.catalog.autoUpdateCheckMinutes = checkMinutes;
    }

    if (
      rawCatalog.installedSources &&
      typeof rawCatalog.installedSources === 'object' &&
      !Array.isArray(rawCatalog.installedSources)
    ) {
      for (const [modId, rawSource] of Object.entries(rawCatalog.installedSources)) {
        if (!MOD_ID_RE.test(modId)) {
          continue;
        }
        const cleanSource = sanitizeInstalledSource(rawSource);
        if (cleanSource) {
          cleanConfig.catalog.installedSources[modId] = cleanSource;
        }
      }
    }
  }

  return cleanConfig;
}

/**
 * Читает config.json с диска и возвращает гарантированно валидный объект конфигурации.
 */
export function readCreativeConfig(configFile) {
  try {
    if (!fs.existsSync(configFile)) {
      return defaultCreativeConfig();
    }
    const rawText = fs.readFileSync(configFile, 'utf8');
    return sanitizeCreativeConfig(parseJsonSafe(rawText, null));
  } catch {
    // При ошибке чтения возвращаем безопасную конфигурацию по умолчанию
    return defaultCreativeConfig();
  }
}

/**
 * Санитизирует и атомарно сохраняет config.json на диск.
 */
export function writeCreativeConfig(configFile, config) {
  const cleanConfig = sanitizeCreativeConfig(config);
  writeFileAtomicSync(configFile, JSON.stringify(cleanConfig, null, 2) + '\n');
  return cleanConfig;
}

// ============================================================================
// 3. Приведение и валидация значений настроек по схеме manifest.json
// ============================================================================

/**
 * Приводит числовую настройку (slider / number) к границам min/max и сетке step.
 */
function coerceNumericSetting(fieldDefinition, rawValue, fallbackValue) {
  const numericValue = Number(rawValue);
  if (!Number.isFinite(numericValue)) {
    return typeof fallbackValue === 'number' ? fallbackValue : 0;
  }

  let clampedValue = numericValue;
  if (typeof fieldDefinition.min === 'number' && clampedValue < fieldDefinition.min) {
    clampedValue = fieldDefinition.min;
  }
  if (typeof fieldDefinition.max === 'number' && clampedValue > fieldDefinition.max) {
    clampedValue = fieldDefinition.max;
  }

  if (typeof fieldDefinition.step === 'number' && fieldDefinition.step > 0) {
    const baseValue = typeof fieldDefinition.min === 'number' ? fieldDefinition.min : 0;
    clampedValue = Math.round((clampedValue - baseValue) / fieldDefinition.step) * fieldDefinition.step + baseValue;
    // Избавляемся от артефактов плавающей точки вроде 0.30000000000000004
    clampedValue = Number(clampedValue.toFixed(6));
  }

  return clampedValue;
}

/**
 * Проверяет значение настройки с выбором из фиксированного списка опций (select / segmented / radio).
 */
function coerceChoiceSetting(fieldDefinition, rawValue, fallbackValue) {
  const options = Array.isArray(fieldDefinition.options) ? fieldDefinition.options : [];
  const extractOptionValue = (option) => {
    if (typeof option === 'object' && option !== null) {
      return option.value;
    }
    return option;
  };

  const allowedValues = new Set(options.map(extractOptionValue));
  if (allowedValues.has(rawValue)) {
    return rawValue;
  }
  if (allowedValues.has(fallbackValue)) {
    return fallbackValue;
  }
  if (options.length > 0) {
    return extractOptionValue(options[0]) ?? '';
  }
  return '';
}

/**
 * Валидирует цвет в формате #rrggbb и при необходимости подставляет безопасный цвет.
 */
function coerceColorSetting(rawValue, fallbackValue) {
  const candidateColor = typeof rawValue === 'string' ? rawValue.trim() : '';
  if (HEX_COLOR_RE.test(candidateColor)) {
    return candidateColor.toLowerCase();
  }
  if (typeof fallbackValue === 'string' && HEX_COLOR_RE.test(fallbackValue)) {
    return fallbackValue.toLowerCase();
  }
  return DEFAULT_FALLBACK_HEX_COLOR;
}

/**
 * Очищает текстовую настройку (text / textarea / hotkey) от NUL-байтов и ограничивает длину.
 */
function coerceTextSetting(fieldDefinition, rawValue, fallbackValue) {
  const textValue = typeof rawValue === 'string'
    ? rawValue.replace(/\0/g, '')
    : String(fallbackValue ?? '');
  const maxLength = Number.isInteger(fieldDefinition.maxLength) && fieldDefinition.maxLength > 0
    ? fieldDefinition.maxLength
    : DEFAULT_MAX_TEXT_LENGTH;
  return textValue.slice(0, maxLength);
}

/**
 * Приводит произвольное значение настройки к корректному типу согласно описанию поля в manifest.json.
 */
export function coerceSettingValue(fieldDefinition, value) {
  if (!fieldDefinition || typeof fieldDefinition !== 'object') {
    return value;
  }

  const fallbackValue = fieldDefinition.default;
  switch (fieldDefinition.type) {
    case 'toggle':
      return typeof value === 'boolean' ? value : Boolean(fallbackValue);
    case 'slider':
    case 'number':
      return coerceNumericSetting(fieldDefinition, value, fallbackValue);
    case 'select':
    case 'segmented':
    case 'radio':
      return coerceChoiceSetting(fieldDefinition, value, fallbackValue);
    case 'color':
      return coerceColorSetting(value, fallbackValue);
    case 'text':
    case 'textarea':
    case 'hotkey':
      return coerceTextSetting(fieldDefinition, value, fallbackValue);
    default:
      return value !== undefined ? value : fallbackValue;
  }
}

/**
 * Собирает итоговый объект настроек мода, объединяя сохранённые значения со схемой манифеста.
 */
export function resolveModSettingsValues(manifest, storedValues) {
  const resolvedSettings = {};
  const schema = Array.isArray(manifest?.settings) ? manifest.settings : [];
  const storedMap = storedValues && typeof storedValues === 'object' ? storedValues : {};

  for (const fieldDefinition of schema) {
    if (!fieldDefinition || !fieldDefinition.key) {
      continue;
    }
    if (fieldDefinition.type === 'section' || fieldDefinition.type === 'button') {
      continue;
    }

    const hasStoredValue = Object.prototype.hasOwnProperty.call(storedMap, fieldDefinition.key);
    const rawValue = hasStoredValue ? storedMap[fieldDefinition.key] : fieldDefinition.default;
    resolvedSettings[fieldDefinition.key] = coerceSettingValue(fieldDefinition, rawValue);
  }

  return resolvedSettings;
}

// ============================================================================
// 4. Персистентное JSON-хранилище данных отдельных модов (data/<modId>.json)
// ============================================================================

/**
 * Читает произвольные JSON-данные конкретного мода из creative/data/<modId>.json.
 */
export function readModData(dataDir, modId) {
  if (!MOD_ID_RE.test(modId)) {
    return {};
  }
  const filePath = path.join(dataDir, `${modId}.json`);

  try {
    if (!fs.existsSync(filePath)) {
      return {};
    }
    const parsedData = parseJsonSafe(fs.readFileSync(filePath, 'utf8'), {});
    if (parsedData && typeof parsedData === 'object' && !Array.isArray(parsedData)) {
      return parsedData;
    }
    return {};
  } catch {
    // При повреждении файла возвращаем пустой объект вместо падения
    return {};
  }
}

/**
 * Атомарно сохраняет JSON-данные конкретного мода в creative/data/<modId>.json.
 */
export function writeModData(dataDir, modId, data) {
  if (!MOD_ID_RE.test(modId)) {
    throw new Error(`Invalid modId: ${modId}`);
  }
  const filePath = path.join(dataDir, `${modId}.json`);
  const safeData = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  writeFileAtomicSync(filePath, JSON.stringify(safeData, null, 2) + '\n');
  return safeData;
}
