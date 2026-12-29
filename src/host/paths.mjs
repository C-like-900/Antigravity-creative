// ============================================================================
// Antigravity Creative — Разрешение системных путей и окружения
// Определяет расположение директорий плагина, пользовательских модов, конфига,
// логов и файлов DevToolsActivePort на Windows, macOS и Linux.
// ============================================================================

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// ============================================================================
// 1. Определение платформы и базовых констант
// ============================================================================

const currentFilePath = fileURLToPath(import.meta.url);
const currentDirPath = path.dirname(currentFilePath);

export const IS_WIN = process.platform === 'win32';
export const IS_MAC = process.platform === 'darwin';
export const IS_LINUX = !IS_WIN && !IS_MAC;

/** Корневая папка репозитория или установленного плагина (на два уровня выше src/host). */
export const REPO_OR_PLUGIN_ROOT = path.resolve(currentDirPath, '..', '..');

/**
 * Очищает путь из переменной окружения и отбрасывает нераскрытые шаблоны вида `${PLUGIN_ROOT}`.
 */
function sanitizeEnvPath(rawValue) {
  const trimmedPath = typeof rawValue === 'string' ? rawValue.trim() : '';
  if (!trimmedPath || trimmedPath.includes('${')) {
    return '';
  }
  return path.resolve(trimmedPath);
}

// ============================================================================
// 2. Основные каталоги Antigravity Creative
// ============================================================================

/**
 * Возвращает стандартную директорию пользовательских данных приложения для текущей ОС.
 */
export function resolveAppDataDir() {
  if (IS_MAC) {
    return path.join(os.homedir(), 'Library', 'Application Support');
  }
  if (IS_WIN) {
    return process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  }
  return process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
}

/**
 * Возвращает домашнюю директорию Antigravity Creative (по умолчанию ~/.gemini/antigravity/creative).
 */
export function resolveCreativeHome(overrideDir) {
  if (overrideDir) {
    return path.resolve(overrideDir);
  }
  const envHome = sanitizeEnvPath(process.env.AG_CREATIVE_HOME);
  if (envHome) {
    return envHome;
  }
  return path.join(os.homedir(), '.gemini', 'antigravity', 'creative');
}

/**
 * Собирает полный набор рабочих путей платформы: корень плагина, моды, данные, конфиг, lock и лог.
 */
export function resolveCreativePaths(overrideHome) {
  const creativeHome = resolveCreativeHome(overrideHome);
  const pluginRoot = sanitizeEnvPath(process.env.AG_CREATIVE_PLUGIN_ROOT) || REPO_OR_PLUGIN_ROOT;
  const pluginData = sanitizeEnvPath(process.env.AG_CREATIVE_PLUGIN_DATA) || creativeHome;

  return {
    pluginRoot,
    pluginData,
    creativeHome,
    modsDir: path.join(creativeHome, 'mods'),
    dataDir: path.join(creativeHome, 'data'),
    configFile: path.join(creativeHome, 'config.json'),
    catalogCacheFile: path.join(creativeHome, 'catalog-cache.json'),
    lockFile: path.join(creativeHome, '.host.lock.json'),
    logFile: path.join(creativeHome, 'creative.log'),
  };
}

/**
 * Гарантирует существование базовых каталогов Creative на диске.
 */
export function ensureCreativeDirs(paths) {
  fs.mkdirSync(paths.creativeHome, { recursive: true });
  fs.mkdirSync(paths.modsDir, { recursive: true });
  fs.mkdirSync(paths.dataDir, { recursive: true });
}

/**
 * Возвращает директорию установки 0-tool плагина внутри конфигурации Antigravity.
 */
export function resolvePluginInstallDir() {
  return path.join(os.homedir(), '.gemini', 'config', 'plugins', 'antigravity-creative');
}

// ============================================================================
// 3. Поиск DevToolsActivePort и проверка окружения запуска
// ============================================================================

/**
 * Возвращает список возможных путей к файлу DevToolsActivePort, куда Electron
 * записывает порт удалённой отладки CDP при запуске Antigravity.
 */
export function resolveDevToolsPortFiles() {
  const appDataDir = resolveAppDataDir();
  const defaultPortFile = path.join(appDataDir, 'Antigravity', 'DevToolsActivePort');

  if (IS_MAC) {
    return Array.from(new Set([
      defaultPortFile,
      path.join(appDataDir, 'Antigravity IDE', 'DevToolsActivePort'),
    ]));
  }

  if (IS_WIN) {
    const localAppDataDir = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return Array.from(new Set([
      defaultPortFile,
      path.join(localAppDataDir, 'Antigravity', 'DevToolsActivePort'),
      path.join(appDataDir, 'Antigravity IDE', 'DevToolsActivePort'),
      path.join(localAppDataDir, 'Antigravity IDE', 'DevToolsActivePort'),
    ]));
  }

  return Array.from(new Set([
    defaultPortFile,
    path.join(appDataDir, 'Antigravity IDE', 'DevToolsActivePort'),
  ]));
}

/**
 * Проверяет, запущен ли MCP-хост из консольного Antigravity CLI (без GUI-окна).
 * В CLI-режиме хост отвечает на рукопожатие, но не запускает CDP-инъектор.
 */
export function isAntigravityCliHost(env = process.env) {
  const rawDataDir = String(
    env.AG_CREATIVE_PLUGIN_DATA || env.PLUGIN_DATA || env.ANTIGRAVITY_EXECUTABLE_DATA_DIR || ''
  ).trim();
  if (!rawDataDir || rawDataDir.includes('${')) {
    return false;
  }
  const normalizedPath = path.win32.normalize(rawDataDir);
  return /(?:^|\\)antigravity-cli\\(?:plugin_data|sidecar_data)(?:\\|$)/i.test(normalizedPath);
}
