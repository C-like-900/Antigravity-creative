// ============================================================================
// Antigravity Creative — Клиент каталога модов, GitHub Releases и автообновлений
// Загружает catalog.json по HTTPS (без CORS), устанавливает моды из GitHub Releases
// (.zip) с автоматическим разрешением зависимостей `requires`, проверяет синтаксис
// перед атомарной заменой на диске и фоново обновляет моды с `autoUpdate: true`.
// ============================================================================

import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_CATALOG_URL,
  DEFAULT_SUBMIT_MOD_URL,
  MOD_ID_RE,
  parseJsonSafe,
  writeFileAtomicSync,
} from './config.mjs';
import { normalizeManifest } from './mods-manager.mjs';
import { IS_MAC, IS_WIN, ensureCreativeDirs } from './paths.mjs';
import { parseZipBuffer } from './zip.mjs';

// ============================================================================
// 1. Константы и настройки сетевых запросов
// ============================================================================

const DEFAULT_GITHUB_API_BASE = 'https://api.github.com';
const DEFAULT_GITHUB_WEB_BASE = 'https://github.com';

const CATALOG_FETCH_TIMEOUT_MS = 10000;
const RELEASE_API_TIMEOUT_MS = 10000;
const ZIP_DOWNLOAD_TIMEOUT_MS = 25000;
const ICON_FETCH_TIMEOUT_MS = 6000;
const CATALOG_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_REMOTE_ZIP_BYTES = 16 * 1024 * 1024;
const MAX_REMOTE_ICON_BYTES = 256 * 1024;

const SAFE_ICON_DATA_URL_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif|avif|svg\+xml)(?:;charset=[^;,]+)?(?:;base64)?,/i;
const GITHUB_SLUG_SEGMENT_RE = /^[a-z0-9_.-]+$/i;
const JS_SCRIPT_FILE_RE = /\.(?:mjs|js)$/i;
const PER_MOD_RELEASE_TAG_RE = /^[a-z0-9][a-z0-9._-]*[-@/]v?\d/i;
const LOCALE_CODE_RE = /^[a-z]{2}(?:-[a-z0-9]{2,8})?$/i;
const RELEASES_PER_PAGE = 100;
const MAX_RELEASE_PAGES = 3;

const ICON_MIME_BY_EXTENSION = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
};

const USER_AGENT_HEADER = 'Antigravity-Creative-Catalog/1.0';

// ============================================================================
// 2. Чистые функции: SemVer, разбор GitHub URL и выбор GitHub Release
// ============================================================================

/**
 * Разбирает строку версии (вида `v1.2.3` или `2.0.1-beta.1`) на числовые компоненты.
 */
export function parseSemver(rawVersion) {
  const cleaned = String(rawVersion || '').trim().replace(/^v/i, '');
  const match = cleaned.match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9a-z.-]+))?/i);
  if (!match) {
    return { major: 0, minor: 0, patch: 0, prerelease: '' };
  }
  return {
    major: Number(match[1]) || 0,
    minor: Number(match[2]) || 0,
    patch: Number(match[3]) || 0,
    prerelease: match[4] || '',
  };
}

/**
 * Сравнивает две SemVer-версии: возвращает `1` если первая новее, `-1` если старее, `0` если равны.
 */
export function compareSemver(firstVersion, secondVersion) {
  const first = parseSemver(firstVersion);
  const second = parseSemver(secondVersion);

  if (first.major !== second.major) {
    return first.major > second.major ? 1 : -1;
  }
  if (first.minor !== second.minor) {
    return first.minor > second.minor ? 1 : -1;
  }
  if (first.patch !== second.patch) {
    return first.patch > second.patch ? 1 : -1;
  }
  if (first.prerelease === second.prerelease) {
    return 0;
  }
  // Стабильный релиз (без prerelease) всегда выше pre-release с теми же числами
  if (!first.prerelease) {
    return 1;
  }
  if (!second.prerelease) {
    return -1;
  }
  return first.prerelease.localeCompare(second.prerelease);
}

/**
 * Определяет, является ли удалённый релиз новее установленной копии мода.
 */
export function isNewerCatalogRelease(installedSource, localManifestVersion, remoteRelease) {
  if (!remoteRelease || !remoteRelease.version) {
    return false;
  }

  const currentVersion = String(localManifestVersion || installedSource?.version || '0.0.0');
  const semverDiff = compareSemver(remoteRelease.version, currentVersion);
  if (semverDiff > 0) {
    return true;
  }
  if (semverDiff < 0) {
    return false;
  }

  // При совпадении цифр версии считаем обновлением смену тега релиза (например v1.0.0 -> v1.0.0-fix)
  const currentTag = String(installedSource?.releaseTag || '').trim();
  const remoteTag = String(remoteRelease.releaseTag || '').trim();
  if (currentTag && remoteTag && currentTag !== remoteTag) {
    return true;
  }

  return false;
}

/**
 * Нормализует относительный путь подпапки внутри репозитория.
 */
function normalizeSubpath(rawSubpath) {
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
  return segments.join('/');
}

/**
 * Разбирает ссылку на GitHub-репозиторий (или сокращение `owner/repo`).
 * Поддерживает ссылки на корень репо, на конкретный релиз (`/releases/tag/<tag>`)
 * и на подпапку монорепозитория (`/tree/<branch>/<subpath>`).
 */
export function parseGithubModUrl(rawInput) {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) {
    return null;
  }

  let pathSegments = [];
  if (/^https?:\/\//i.test(trimmed)) {
    let parsedUrl;
    try {
      parsedUrl = new URL(trimmed);
    } catch {
      return null;
    }
    const hostname = parsedUrl.hostname.toLowerCase();
    if (hostname !== 'github.com' && hostname !== 'www.github.com') {
      return null;
    }
    pathSegments = parsedUrl.pathname.split('/').filter(Boolean);
  } else {
    pathSegments = trimmed.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
  }

  if (pathSegments.length < 2) {
    return null;
  }

  const owner = pathSegments[0];
  const repoName = pathSegments[1].replace(/\.git$/i, '');
  if (!GITHUB_SLUG_SEGMENT_RE.test(owner) || !GITHUB_SLUG_SEGMENT_RE.test(repoName)) {
    return null;
  }

  let releaseTag = '';
  let subpath = '';

  if (pathSegments[2] === 'releases' && pathSegments[3] === 'tag' && pathSegments[4]) {
    releaseTag = decodeURIComponent(pathSegments.slice(4).join('/'));
  } else if (pathSegments[2] === 'tree' && pathSegments.length >= 5) {
    subpath = normalizeSubpath(pathSegments.slice(4).join('/'));
  } else if (!['releases', 'tree', 'blob', 'issues', 'actions', 'pulls'].includes(pathSegments[2]) && pathSegments.length >= 3) {
    subpath = normalizeSubpath(pathSegments.slice(2).join('/'));
  }

  return {
    owner,
    repoName,
    repo: `${owner}/${repoName}`,
    releaseTag,
    subpath,
  };
}

/**
 * Выбирает подходящий опубликованный GitHub Release для одного мода.
 * Для монорепозиториев поддерживает теги с префиксом `<mod-id>-`, `<mod-id>@` или `<mod-id>/`.
 */
export function selectMatchingGithubRelease(releases, modIdHint = '', explicitTag = '') {
  if (!Array.isArray(releases) || releases.length === 0) {
    return null;
  }

  const nonDraftReleases = releases.filter((release) => release && !release.draft);
  if (explicitTag) {
    const exactMatch = nonDraftReleases.find((release) => release.tag_name === explicitTag);
    return exactMatch || null;
  }

  const publishedReleases = nonDraftReleases
    .filter((release) => !release.prerelease)
    .sort((firstRelease, secondRelease) => {
      const firstTime = Date.parse(firstRelease.published_at || firstRelease.created_at || '') || 0;
      const secondTime = Date.parse(secondRelease.published_at || secondRelease.created_at || '') || 0;
      return secondTime - firstTime;
    });

  if (publishedReleases.length === 0) {
    return null;
  }

  const cleanHint = String(modIdHint || '').trim().toLowerCase();
  if (cleanHint) {
    const prefixedReleases = publishedReleases.filter((release) => {
      const tagLower = String(release.tag_name || '').toLowerCase();
      return (
        tagLower === cleanHint ||
        tagLower.startsWith(`${cleanHint}-`) ||
        tagLower.startsWith(`${cleanHint}@`) ||
        tagLower.startsWith(`${cleanHint}/`)
      );
    });
    if (prefixedReleases.length > 0) {
      return prefixedReleases[0];
    }

    // Если в монорепозитории используются отдельные теги по модам, не подставляем чужой релиз
    const usesPerModTags = publishedReleases.some((release) =>
      PER_MOD_RELEASE_TAG_RE.test(String(release.tag_name || '').trim()),
    );
    if (usesPerModTags) {
      return null;
    }
  }

  return publishedReleases[0];
}

/**
 * Подбирает прямую ссылку на `.zip`-архив релиза: сначала среди прикреплённых файлов релиза,
 * а если автор ничего не прикреплял — использует стандартный `.zip` тега от GitHub.
 */
export function resolveReleaseZipUrl(release, repo, modIdHint = '', githubWebBase = DEFAULT_GITHUB_WEB_BASE) {
  const assets = Array.isArray(release?.assets) ? release.assets : [];
  const zipAssets = assets.filter(
    (asset) =>
      asset &&
      typeof asset.name === 'string' &&
      asset.name.toLowerCase().endsWith('.zip') &&
      typeof asset.browser_download_url === 'string' &&
      /^https?:\/\//i.test(asset.browser_download_url)
  );

  const cleanHint = String(modIdHint || '').trim().toLowerCase();
  if (cleanHint && zipAssets.length > 0) {
    const matchedAsset = zipAssets.find((asset) => {
      const lowerName = asset.name.toLowerCase();
      return (
        lowerName === `${cleanHint}.zip` ||
        lowerName.startsWith(`${cleanHint}-`) ||
        lowerName.startsWith(`${cleanHint}_`) ||
        lowerName.startsWith(`${cleanHint}@`)
      );
    });
    if (matchedAsset) {
      return { downloadUrl: matchedAsset.browser_download_url, isAttachedAsset: true };
    }
  }

  if (!cleanHint && zipAssets.length === 1) {
    return { downloadUrl: zipAssets[0].browser_download_url, isAttachedAsset: true };
  }

  const tagName = String(release?.tag_name || '').trim();
  if (tagName && repo) {
    const base = String(githubWebBase || DEFAULT_GITHUB_WEB_BASE).replace(/\/+$/, '');
    return {
      downloadUrl: `${base}/${repo}/archive/refs/tags/${encodeURIComponent(tagName)}.zip`,
      isAttachedAsset: false,
    };
  }

  if (typeof release?.zipball_url === 'string' && /^https?:\/\//i.test(release.zipball_url)) {
    return { downloadUrl: release.zipball_url, isAttachedAsset: false };
  }

  return { downloadUrl: '', isAttachedAsset: false };
}

// ============================================================================
// 3. Распаковка `.zip`, проверка синтаксиса и атомарная установка мода
// ============================================================================

/**
 * Находит папку мода (`manifest.json`) внутри ZIP-архива (как для готового `.zip` мода,
 * так и для tag-архива монорепозитория с обёрткой `<repo>-<tag>/<subpath>/`).
 */
export function extractModFromZipBuffer(zipBuffer, expectedSubpath = '') {
  const entries = parseZipBuffer(zipBuffer);
  if (entries.length === 0) {
    throw new Error('ZIP-архив пуст');
  }

  const cleanSubpath = normalizeSubpath(expectedSubpath);
  let manifestEntry = null;

  if (cleanSubpath) {
    const exactSubManifest = `${cleanSubpath}/manifest.json`;
    manifestEntry = entries.find((entry) => entry.name === exactSubManifest) || null;

    if (!manifestEntry) {
      manifestEntry =
        entries.find((entry) => {
          const slashIndex = entry.name.indexOf('/');
          return slashIndex > 0 && entry.name.slice(slashIndex + 1) === exactSubpathManifest(cleanSubpath);
        }) || null;
    }
  }

  if (!manifestEntry) {
    manifestEntry = entries.find((entry) => entry.name === 'manifest.json') || null;
  }

  if (!manifestEntry) {
    manifestEntry = entries.find((entry) => /^[^/]+\/manifest\.json$/.test(entry.name)) || null;
  }

  if (!manifestEntry) {
    const hint = cleanSubpath ? ` (ожидался путь "${cleanSubpath}/manifest.json")` : '';
    throw new Error(`В архиве релиза не найден manifest.json${hint}`);
  }

  const manifestDirPrefix = manifestEntry.name.slice(0, manifestEntry.name.length - 'manifest.json'.length);
  const parsedManifest = normalizeManifest(parseJsonSafe(manifestEntry.data.toString('utf8'), null), '');

  const modFiles = [];
  for (const entry of entries) {
    if (manifestDirPrefix && !entry.name.startsWith(manifestDirPrefix)) {
      continue;
    }
    const relativePath = manifestDirPrefix ? entry.name.slice(manifestDirPrefix.length) : entry.name;
    if (!relativePath) {
      continue;
    }
    const baseName = path.posix.basename(relativePath);
    if (baseName === '.DS_Store' || baseName === 'Thumbs.db' || relativePath.startsWith('.git/')) {
      continue;
    }
    modFiles.push({ relativePath, data: entry.data });
  }

  return { manifest: parsedManifest, files: modFiles };
}

function exactSubpathManifest(cleanSubpath) {
  return `${cleanSubpath}/manifest.json`;
}

/**
 * Проверяет синтаксис всех `.js`/`.mjs` файлов распакованного мода через `node --check`
 * в изолированной временной папке ДО того, как затронуть реальную папку `mods/`.
 */
function verifyModFilesSyntax(files, modId) {
  const jsFiles = files.filter((file) => JS_SCRIPT_FILE_RE.test(file.relativePath));
  if (jsFiles.length === 0) {
    return;
  }

  const tempCheckDir = fs.mkdtempSync(path.join(os.tmpdir(), `ag-cr-check-${modId}-`));
  try {
    for (const file of files) {
      const targetPath = path.resolve(tempCheckDir, file.relativePath);
      const relativeCheck = path.relative(tempCheckDir, targetPath);
      if (relativeCheck.startsWith('..') || path.isAbsolute(relativeCheck)) {
        throw new Error(`Небезопасный путь файла в архиве: ${file.relativePath}`);
      }
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.writeFileSync(targetPath, file.data);
    }

    for (const jsFile of jsFiles) {
      const fullPath = path.resolve(tempCheckDir, jsFile.relativePath);
      const syntaxCheck = spawnSync(process.execPath, ['--check', fullPath], { encoding: 'utf8' });
      if (syntaxCheck.status !== 0) {
        const stderrShort = String(syntaxCheck.stderr || '').trim().slice(0, 300);
        throw new Error(`Синтаксическая ошибка в ${jsFile.relativePath}: ${stderrShort}`);
      }
    }
  } finally {
    try {
      fs.rmSync(tempCheckDir, { recursive: true, force: true });
    } catch {
      // Временная папка проверки синтаксиса не критична при ошибке удаления
    }
  }
}

/**
 * Атомарно устанавливает или обновляет папку мода: пишет во временную директорию,
 * сохраняет резервную копию старой версии и откатывает её при сбое переименования.
 */
function installExtractedFilesAtomically(modsDir, modId, files) {
  const destinationDir = path.join(modsDir, modId);
  const stamp = `${process.pid}-${Date.now()}`;
  const stagingDir = path.join(modsDir, `.tmp-install-${modId}-${stamp}`);
  const backupDir = path.join(modsDir, `.tmp-backup-${modId}-${stamp}`);

  fs.mkdirSync(stagingDir, { recursive: true });
  try {
    for (const file of files) {
      const targetPath = path.resolve(stagingDir, file.relativePath);
      const relativeCheck = path.relative(stagingDir, targetPath);
      if (relativeCheck.startsWith('..') || path.isAbsolute(relativeCheck)) {
        throw new Error(`Небезопасный путь файла в архиве: ${file.relativePath}`);
      }
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.writeFileSync(targetPath, file.data);
    }

    const hadExisting = fs.existsSync(destinationDir);
    if (hadExisting) {
      fs.renameSync(destinationDir, backupDir);
    }

    try {
      fs.renameSync(stagingDir, destinationDir);
    } catch (swapError) {
      if (hadExisting && fs.existsSync(backupDir) && !fs.existsSync(destinationDir)) {
        try {
          fs.renameSync(backupDir, destinationDir);
        } catch {
          // Откат резервной копии не удался — пробрасываем исходную ошибку
        }
      }
      throw swapError;
    }

    if (hadExisting && fs.existsSync(backupDir)) {
      try {
        fs.rmSync(backupDir, { recursive: true, force: true });
      } catch {
        // Резервная папка могла временно удерживаться антивирусом Windows
      }
    }
  } catch (err) {
    if (fs.existsSync(stagingDir)) {
      try {
        fs.rmSync(stagingDir, { recursive: true, force: true });
      } catch {
        // Игнорируем ошибку очистки временной папки
      }
    }
    throw err;
  }
}

// ============================================================================
// 4. Сетевые утилиты (скачивание JSON, ZIP и безопасное кодирование иконок)
// ============================================================================

async function fetchJsonWithTimeout(url, timeoutMs) {
  const response = await fetch(url, {
    headers: {
      Accept: 'application/vnd.github+json, application/json',
      'User-Agent': USER_AGENT_HEADER,
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} при запросе ${url}`);
  }
  return await response.json();
}

async function downloadBufferWithLimit(url, timeoutMs, maxBytes) {
  const response = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT_HEADER },
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} при скачивании ${url}`);
  }
  const declaredLength = Number(response.headers.get('content-length') || 0);
  if (declaredLength > maxBytes) {
    throw new Error(`Размер файла превышает допустимый лимит (${Math.round(maxBytes / (1024 * 1024))} МБ)`);
  }
  const arrayBuffer = await response.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  if (buffer.length > maxBytes) {
    throw new Error(`Размер скачанного файла превышает лимит (${Math.round(maxBytes / (1024 * 1024))} МБ)`);
  }
  return {
    buffer,
    contentType: String(response.headers.get('content-type') || '').toLowerCase(),
  };
}

/**
 * Нормализует компактные переводы карточки каталога (`name`, `description`, `relations`).
 */
function normalizeCatalogI18n(rawI18n) {
  if (!rawI18n || typeof rawI18n !== 'object' || Array.isArray(rawI18n)) {
    return {};
  }
  const normalized = {};
  for (const [rawLocale, rawEntry] of Object.entries(rawI18n)) {
    const locale = String(rawLocale || '').trim().toLowerCase();
    if (!LOCALE_CODE_RE.test(locale) || !rawEntry || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) {
      continue;
    }
    const cleanEntry = {};
    if (typeof rawEntry.name === 'string' && rawEntry.name.trim()) {
      cleanEntry.name = rawEntry.name.trim().slice(0, 80);
    }
    if (typeof rawEntry.description === 'string' && rawEntry.description.trim()) {
      cleanEntry.description = rawEntry.description.trim().slice(0, 320);
    }
    if (rawEntry.relations && typeof rawEntry.relations === 'object' && !Array.isArray(rawEntry.relations)) {
      const cleanRelations = {};
      for (const [relModId, relReason] of Object.entries(rawEntry.relations)) {
        const cleanModId = String(relModId || '').trim().toLowerCase();
        if (MOD_ID_RE.test(cleanModId) && typeof relReason === 'string' && relReason.trim()) {
          cleanRelations[cleanModId] = relReason.trim().slice(0, 240);
        }
      }
      if (Object.keys(cleanRelations).length > 0) {
        cleanEntry.relations = cleanRelations;
      }
    }
    if (Object.keys(cleanEntry).length > 0) {
      normalized[locale] = cleanEntry;
    }
  }
  return normalized;
}

/**
 * Нормализует одну запись мода из удалённого `catalog.json`.
 */
function normalizeCatalogModEntry(rawEntry, sourceCatalogUrl) {
  if (!rawEntry || typeof rawEntry !== 'object') {
    return null;
  }
  const id = String(rawEntry.id || '').trim().toLowerCase();
  if (!MOD_ID_RE.test(id)) {
    return null;
  }

  let downloadUrl = '';
  if (typeof rawEntry.downloadUrl === 'string' && rawEntry.downloadUrl.trim()) {
    try {
      const resolvedDownload = new URL(rawEntry.downloadUrl.trim(), sourceCatalogUrl);
      if (resolvedDownload.protocol === 'https:' || resolvedDownload.protocol === 'http:') {
        downloadUrl = resolvedDownload.href;
      }
    } catch {
      // Некорректный URL загрузки пропускаем
    }
  }
  if (!downloadUrl) {
    return null;
  }

  let iconUrl = '';
  if (typeof rawEntry.iconUrl === 'string' && rawEntry.iconUrl.trim()) {
    try {
      const resolvedIcon = new URL(rawEntry.iconUrl.trim(), sourceCatalogUrl);
      if (resolvedIcon.protocol === 'https:' || resolvedIcon.protocol === 'http:') {
        iconUrl = resolvedIcon.href;
      }
    } catch {
      // Некорректная ссылка на иконку безопасно пропускается
    }
  }

  const rawIconData = typeof rawEntry.iconDataUrl === 'string' ? rawEntry.iconDataUrl.trim() : '';
  const iconDataUrl =
    rawIconData && SAFE_ICON_DATA_URL_RE.test(rawIconData) && rawIconData.length <= Math.ceil(MAX_REMOTE_ICON_BYTES * 1.4) + 128
      ? rawIconData
      : '';

  const relations = Array.isArray(rawEntry.relations)
    ? rawEntry.relations
        .filter((rel) => rel && typeof rel === 'object' && MOD_ID_RE.test(String(rel.mod || '').trim().toLowerCase()))
        .map((rel) => ({
          mod: String(rel.mod).trim().toLowerCase(),
          type: ['requires', 'modifies', 'integrates'].includes(String(rel.type || '').toLowerCase())
            ? String(rel.type).toLowerCase()
            : 'integrates',
          reason: String(rel.reason || '').trim().slice(0, 240),
        }))
    : [];

  let repoUrl = '';
  const repoSlug = String(rawEntry.repo || '').trim();
  if (typeof rawEntry.repoUrl === 'string' && /^https?:\/\//i.test(rawEntry.repoUrl.trim())) {
    repoUrl = rawEntry.repoUrl.trim();
  } else if (/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(repoSlug)) {
    repoUrl = `${DEFAULT_GITHUB_WEB_BASE}/${repoSlug}`;
  }

  return {
    id,
    name: String(rawEntry.name || id).trim().slice(0, 80),
    version: String(rawEntry.version || '1.0.0').trim().slice(0, 32),
    description: String(rawEntry.description || '').trim().slice(0, 320),
    author: String(rawEntry.author || rawEntry.owner || '').trim().slice(0, 80),
    repo: repoSlug,
    repoUrl,
    path: normalizeSubpath(rawEntry.path),
    releaseTag: String(rawEntry.releaseTag || '').trim().slice(0, 120),
    releaseUrl: typeof rawEntry.releaseUrl === 'string' && /^https?:\/\//i.test(rawEntry.releaseUrl) ? rawEntry.releaseUrl : repoUrl,
    releaseNotes: String(rawEntry.releaseNotes || '').trim().slice(0, 800),
    publishedAt: String(rawEntry.publishedAt || '').trim(),
    downloadUrl,
    sha256: typeof rawEntry.sha256 === 'string' && /^[0-9a-f]{64}$/i.test(rawEntry.sha256.trim())
      ? rawEntry.sha256.trim().toLowerCase()
      : '',
    iconUrl,
    iconDataUrl,
    iconFit: rawEntry.iconFit === 'contain' ? 'contain' : 'cover',
    hasBackend: Boolean(rawEntry.hasBackend),
    relations,
    i18n: normalizeCatalogI18n(rawEntry.i18n),
    sourceCatalogUrl,
  };
}

// ============================================================================
// 5. Класс CatalogService (реестр, зависимости, установка и автообновление)
// ============================================================================

export class CatalogService {
  constructor({
    modsManager,
    paths,
    logger = () => {},
    githubApiBase = DEFAULT_GITHUB_API_BASE,
    githubWebBase = DEFAULT_GITHUB_WEB_BASE,
  }) {
    this.modsManager = modsManager;
    this.paths = paths;
    this.logger = logger;
    this.githubApiBase = String(githubApiBase || DEFAULT_GITHUB_API_BASE).replace(/\/+$/, '');
    this.githubWebBase = String(githubWebBase || DEFAULT_GITHUB_WEB_BASE).replace(/\/+$/, '');

    this.cachedCatalog = null;
    this.iconDataCache = new Map(); // iconUrl -> data:image/...
    this.isCheckingUpdates = false;
    this.loadDiskCache();
  }

  /**
   * Загружает последний сохранённый кэш каталога с диска для мгновенного отображения при открытии.
   */
  loadDiskCache() {
    try {
      const cacheFile = this.paths.catalogCacheFile;
      if (!cacheFile || !fs.existsSync(cacheFile)) {
        return;
      }
      const parsed = parseJsonSafe(fs.readFileSync(cacheFile, 'utf8'), null);
      if (parsed && Array.isArray(parsed.mods)) {
        this.cachedCatalog = parsed;
        for (const mod of parsed.mods) {
          if (mod?.iconUrl && mod?.iconDataUrl) {
            this.iconDataCache.set(mod.iconUrl, mod.iconDataUrl);
          }
        }
        this.syncModsManagerCatalogState(parsed);
      }
    } catch {
      // Повреждённый кэш каталога безопасно игнорируем — будет перечитан из сети
    }
  }

  /**
   * Сохраняет свежий индекс каталога в `catalog-cache.json`.
   */
  saveDiskCache(catalogData) {
    try {
      if (!this.paths.catalogCacheFile) {
        return;
      }
      writeFileAtomicSync(this.paths.catalogCacheFile, JSON.stringify(catalogData, null, 2));
    } catch {
      // Ошибка записи кэша не влияет на работу каталога в памяти
    }
  }

  /**
   * Преобразует удалённую иконку мода в `data:image/*` URI на стороне Node.js,
   * чтобы строгий CSP окна Electron никогда не блокировал отображение картинок каталога.
   */
  async resolveIconDataUrl(entry) {
    if (entry.iconDataUrl) {
      return entry.iconDataUrl;
    }
    if (!entry.iconUrl) {
      return '';
    }
    if (this.iconDataCache.has(entry.iconUrl)) {
      return this.iconDataCache.get(entry.iconUrl);
    }

    try {
      const { buffer, contentType } = await downloadBufferWithLimit(
        entry.iconUrl,
        ICON_FETCH_TIMEOUT_MS,
        MAX_REMOTE_ICON_BYTES
      );
      let mimeType = '';
      if (contentType.startsWith('image/')) {
        mimeType = contentType.split(';')[0].trim();
      } else {
        const ext = path.extname(new URL(entry.iconUrl).pathname).toLowerCase();
        mimeType = ICON_MIME_BY_EXTENSION[ext] || '';
      }
      if (!mimeType) {
        return '';
      }
      const dataUrl = `data:${mimeType};base64,${buffer.toString('base64')}`;
      this.iconDataCache.set(entry.iconUrl, dataUrl);
      return dataUrl;
    } catch {
      // Недоступная иконка не мешает показывать карточку мода (будет показана буква-заглушка)
      return '';
    }
  }

  /**
   * Обновляет сводку каталога внутри `ModsManager` (доступные обновления и отозванные моды).
   */
  syncModsManagerCatalogState(catalogData, extraUpdates = {}) {
    const availableUpdates = { ...extraUpdates };
    const catalogModIds = new Set();
    const revokedModIds = new Set(Array.isArray(catalogData?.revokedMods) ? catalogData.revokedMods : []);
    const installedSources = this.modsManager.config.catalog?.installedSources || {};

    for (const remoteMod of catalogData?.mods || []) {
      catalogModIds.add(remoteMod.id);
      if (revokedModIds.has(remoteMod.id)) {
        continue;
      }
      const localMod = this.modsManager.getModById(remoteMod.id);
      if (!localMod) {
        continue;
      }
      // Локальные моды без удалённого источника не помечаем в массовые обновления, чтобы не затирать разработку
      const installedSource = installedSources[remoteMod.id] || null;
      if (!installedSource || installedSource.sourceType === 'local') {
        continue;
      }
      if (isNewerCatalogRelease(installedSource, localMod.manifest?.version, remoteMod)) {
        availableUpdates[remoteMod.id] = {
          version: remoteMod.version,
          releaseTag: remoteMod.releaseTag,
          releaseNotes: remoteMod.releaseNotes,
          downloadUrl: remoteMod.downloadUrl,
          sha256: remoteMod.sha256,
          sourceType: 'catalog',
        };
      }
    }

    this.modsManager.setCatalogRuntimeState({
      availableUpdates,
      revokedModIds,
      catalogModIds,
    });
  }

  /**
   * Загружает и объединяет `catalog.json` со всех настроенных URL-источников.
   */
  async fetchCatalog({ forceRefresh = false } = {}) {
    const catalogConfig = this.modsManager.config.catalog || {};
    const catalogUrls = Array.isArray(catalogConfig.urls) ? catalogConfig.urls : [DEFAULT_CATALOG_URL];

    const isCacheFresh =
      !forceRefresh &&
      this.cachedCatalog &&
      Date.now() - (this.cachedCatalog.fetchedAt || 0) < CATALOG_CACHE_TTL_MS &&
      JSON.stringify(this.cachedCatalog.urls || []) === JSON.stringify(catalogUrls);

    if (isCacheFresh) {
      return this.buildClientCatalogResponse(this.cachedCatalog);
    }

    const mergedModsById = new Map();
    const revokedSet = new Set();
    const sourceErrors = [];

    for (const sourceUrl of catalogUrls) {
      try {
        const rawJson = await fetchJsonWithTimeout(sourceUrl, CATALOG_FETCH_TIMEOUT_MS);
        const rawMods = Array.isArray(rawJson?.mods) ? rawJson.mods : [];
        for (const rawMod of rawMods) {
          const entry = normalizeCatalogModEntry(rawMod, sourceUrl);
          if (entry && !mergedModsById.has(entry.id)) {
            mergedModsById.set(entry.id, entry);
          }
        }
        const rawRevoked = Array.isArray(rawJson?.revokedMods) ? rawJson.revokedMods : [];
        for (const revokedId of rawRevoked) {
          const cleanId = String(revokedId || '').trim().toLowerCase();
          if (MOD_ID_RE.test(cleanId)) {
            revokedSet.add(cleanId);
          }
        }
      } catch (err) {
        sourceErrors.push({
          url: sourceUrl,
          error: err?.message || String(err),
        });
      }
    }

    // Если сеть недоступна, но есть старый кэш — возвращаем его с пометкой об ошибке сети
    if (mergedModsById.size === 0 && sourceErrors.length > 0 && this.cachedCatalog) {
      return this.buildClientCatalogResponse({
        ...this.cachedCatalog,
        errors: sourceErrors,
        fromCache: true,
      });
    }

    const modsList = Array.from(mergedModsById.values());
    await Promise.all(
      modsList.map(async (entry) => {
        if (!entry.iconDataUrl && entry.iconUrl) {
          entry.iconDataUrl = await this.resolveIconDataUrl(entry);
        }
      })
    );

    const freshCatalog = {
      fetchedAt: Date.now(),
      urls: [...catalogUrls],
      submitUrl: catalogConfig.submitUrl || DEFAULT_SUBMIT_MOD_URL,
      mods: modsList,
      revokedMods: Array.from(revokedSet),
      errors: sourceErrors,
      fromCache: false,
    };

    this.cachedCatalog = freshCatalog;
    this.saveDiskCache(freshCatalog);
    this.syncModsManagerCatalogState(freshCatalog);
    return this.buildClientCatalogResponse(freshCatalog);
  }

  /**
   * Обогащает записи каталога локальным статусом (установлен / есть обновление / список доустанавливаемых requires).
   */
  buildClientCatalogResponse(catalogData) {
    const installedSources = this.modsManager.config.catalog?.installedSources || {};
    const catalogById = new Map((catalogData.mods || []).map((mod) => [mod.id, mod]));

    const enrichedMods = (catalogData.mods || []).map((remoteMod) => {
      const localMod = this.modsManager.getModById(remoteMod.id);
      const installedSource = installedSources[remoteMod.id] || null;
      const isInstalled = Boolean(localMod);
      const hasUpdate = isInstalled && isNewerCatalogRelease(installedSource, localMod.manifest?.version, remoteMod);
      const dependencyPlan = this.resolveDependencyInstallPlan(remoteMod.id, catalogById);

      return {
        ...remoteMod,
        isInstalled,
        installedVersion: localMod?.manifest?.version || '',
        installedEnabled: localMod ? Boolean(localMod.enabled) : false,
        hasUpdate,
        autoUpdate: installedSource ? Boolean(installedSource.autoUpdate) : false,
        installDependencies: dependencyPlan.toInstall
          .filter((item) => item.id !== remoteMod.id)
          .map((item) => ({ id: item.id, name: item.name })),
        enableDependencies: dependencyPlan.toEnable.map((depId) => ({
          id: depId,
          name: this.modsManager.getModById(depId)?.manifest?.name || depId,
        })),
        missingDependencies: dependencyPlan.missingFromCatalog,
      };
    });

    return {
      fetchedAt: catalogData.fetchedAt || Date.now(),
      urls: this.modsManager.config.catalog?.urls || [DEFAULT_CATALOG_URL],
      submitUrl: this.modsManager.config.catalog?.submitUrl || DEFAULT_SUBMIT_MOD_URL,
      defaultCatalogUrl: DEFAULT_CATALOG_URL,
      mods: enrichedMods,
      revokedMods: catalogData.revokedMods || [],
      errors: catalogData.errors || [],
      fromCache: Boolean(catalogData.fromCache),
    };
  }

  /**
   * Рекурсивно рассчитывает порядок установки недостающих зависимостей `requires` (защищено от циклов).
   */
  resolveDependencyInstallPlan(targetModId, catalogById) {
    const toInstall = [];
    const toInstallIds = new Set();
    const toEnable = [];
    const toEnableIds = new Set();
    const missingFromCatalog = [];
    const missingSet = new Set();
    const visiting = new Set();

    const visitModId = (modId, isRoot) => {
      if (visiting.has(modId)) {
        return;
      }
      visiting.add(modId);

      const localMod = this.modsManager.getModById(modId);
      const catalogEntry = catalogById.get(modId);

      if (!isRoot && localMod) {
        if (!localMod.enabled && !toEnableIds.has(modId)) {
          toEnableIds.add(modId);
          toEnable.push(modId);
        }
        const localRequires = (localMod.manifest?.relations || []).filter((rel) => rel.type === 'requires');
        for (const req of localRequires) {
          visitModId(req.mod, false);
        }
        visiting.delete(modId);
        return;
      }

      if (!catalogEntry) {
        if (!localMod && !missingSet.has(modId)) {
          missingSet.add(modId);
          missingFromCatalog.push(modId);
        }
        visiting.delete(modId);
        return;
      }

      const requiredRelations = (catalogEntry.relations || []).filter((rel) => rel.type === 'requires');
      for (const req of requiredRelations) {
        visitModId(req.mod, false);
      }

      if ((isRoot || !localMod) && !toInstallIds.has(modId)) {
        toInstallIds.add(modId);
        toInstall.push(catalogEntry);
      }

      visiting.delete(modId);
    };

    visitModId(targetModId, true);
    return { toInstall, toEnable, missingFromCatalog };
  }

  /**
   * Скачивает `.zip` релиза, проверяет SHA-256 (если задан), синтаксис и атомарно ставит в `mods/<id>/`.
   */
  async downloadAndInstallArchive({ downloadUrl, expectedSha256 = '', expectedSubpath = '', expectedModId = '' }) {
    ensureCreativeDirs(this.paths);
    const { buffer } = await downloadBufferWithLimit(downloadUrl, ZIP_DOWNLOAD_TIMEOUT_MS, MAX_REMOTE_ZIP_BYTES);
    const actualSha256 = crypto.createHash('sha256').update(buffer).digest('hex');

    if (expectedSha256 && actualSha256 !== expectedSha256.toLowerCase()) {
      throw new Error('Контрольная сумма SHA-256 скачанного архива не совпала с каталогом');
    }

    const { manifest, files } = extractModFromZipBuffer(buffer, expectedSubpath);
    if (expectedModId && manifest.id !== expectedModId) {
      throw new Error(`В архиве найден мод "${manifest.id}", а ожидался "${expectedModId}"`);
    }

    verifyModFilesSyntax(files, manifest.id);
    installExtractedFilesAtomically(this.paths.modsDir, manifest.id, files);

    return { manifest, sha256: actualSha256 };
  }

  /**
   * Устанавливает мод из каталога вместе с недостающими зависимостями `requires` в один клик.
   */
  async installModFromCatalog(modId) {
    const cleanId = String(modId || '').trim().toLowerCase();
    if (!MOD_ID_RE.test(cleanId)) {
      throw new Error('Некорректный ID мода');
    }

    if (!this.cachedCatalog) {
      await this.fetchCatalog({ forceRefresh: true });
    }
    const catalogById = new Map((this.cachedCatalog?.mods || []).map((item) => [item.id, item]));
    if (!catalogById.has(cleanId)) {
      await this.fetchCatalog({ forceRefresh: true });
      for (const item of this.cachedCatalog?.mods || []) {
        catalogById.set(item.id, item);
      }
    }

    if (!catalogById.has(cleanId)) {
      throw new Error(`Мод "${cleanId}" не найден в каталоге`);
    }

    const plan = this.resolveDependencyInstallPlan(cleanId, catalogById);
    if (plan.missingFromCatalog.length > 0) {
      throw new Error(`Не удалось найти обязательные зависимости в каталоге: ${plan.missingFromCatalog.join(', ')}`);
    }

    const installedIds = [];
    const enabledIds = [];

    for (const entry of plan.toInstall) {
      const wasExisting = Boolean(this.modsManager.getModById(entry.id));
      const { manifest, sha256 } = await this.downloadAndInstallArchive({
        downloadUrl: entry.downloadUrl,
        expectedSha256: entry.sha256,
        expectedSubpath: entry.path,
        expectedModId: entry.id,
      });

      this.modsManager.updateCatalogConfig((catalogCfg) => {
        const previousSource = catalogCfg.installedSources[manifest.id];
        catalogCfg.installedSources[manifest.id] = {
          sourceType: 'catalog',
          repo: entry.repo,
          path: entry.path,
          releaseTag: entry.releaseTag,
          version: manifest.version,
          sha256,
          downloadUrl: entry.downloadUrl,
          autoUpdate: previousSource ? Boolean(previousSource.autoUpdate) : true,
          updatedAt: Date.now(),
        };
      });

      // Новые моды и зависимости сразу включаем; для уже установленного сохраняем прежнее состояние
      if (!wasExisting) {
        this.modsManager.config.enabledMods[manifest.id] = true;
      }
      installedIds.push(manifest.id);
    }

    for (const depId of plan.toEnable) {
      this.modsManager.config.enabledMods[depId] = true;
      enabledIds.push(depId);
    }

    const snapshot = this.modsManager.saveConfigAndNotify();
    if (this.cachedCatalog) {
      this.syncModsManagerCatalogState(this.cachedCatalog);
    }
    const updatedSnapshot = this.modsManager.getSnapshot();
    this.modsManager.notifyChange(updatedSnapshot);

    return {
      modId: cleanId,
      installedIds,
      enabledIds,
      snapshot: updatedSnapshot || snapshot,
    };
  }

  /**
   * Загружает опубликованные релизы репозитория постранично (`per_page=100`),
   * чтобы редко обновляемые моды монорепозитория не терялись за пределами первой страницы.
   */
  async fetchGithubReleases(repoSlug, modIdHint = '', explicitTag = '') {
    const collectedReleases = [];
    for (let pageNumber = 1; pageNumber <= MAX_RELEASE_PAGES; pageNumber += 1) {
      const releasesApiUrl = `${this.githubApiBase}/repos/${repoSlug}/releases?per_page=${RELEASES_PER_PAGE}&page=${pageNumber}`;
      const pageItems = await fetchJsonWithTimeout(releasesApiUrl, RELEASE_API_TIMEOUT_MS);
      if (!Array.isArray(pageItems) || pageItems.length === 0) {
        break;
      }
      collectedReleases.push(...pageItems);

      // Если на этой странице уже нашёлся подходящий релиз, дальнейшие страницы не запрашиваем
      if (selectMatchingGithubRelease(collectedReleases, modIdHint, explicitTag)) {
        break;
      }
      if (pageItems.length < RELEASES_PER_PAGE) {
        break;
      }
    }
    return collectedReleases;
  }

  /**
   * Устанавливает мод напрямую по ссылке на GitHub-репозиторий (строго через опубликованные GitHub Releases).
   */
  async installModFromGithubUrl(rawUrl, { subpath = '' } = {}) {
    const parsed = parseGithubModUrl(rawUrl);
    if (!parsed) {
      throw new Error('Укажите корректную ссылку на GitHub-репозиторий (например https://github.com/owner/repo)');
    }

    const effectiveSubpath = normalizeSubpath(subpath || parsed.subpath);
    const hintModId = effectiveSubpath ? path.posix.basename(effectiveSubpath) : '';
    const releases = await this.fetchGithubReleases(parsed.repo, hintModId, parsed.releaseTag);
    const selectedRelease = selectMatchingGithubRelease(releases, hintModId, parsed.releaseTag);

    if (!selectedRelease) {
      throw new Error(
        `В репозитории ${parsed.repo} нет опубликованных GitHub Releases. Автор должен создать хотя бы один Release.`
      );
    }

    const { downloadUrl } = resolveReleaseZipUrl(selectedRelease, parsed.repo, hintModId, this.githubWebBase);
    if (!downloadUrl) {
      throw new Error(`У релиза ${selectedRelease.tag_name} в ${parsed.repo} не найден .zip архив`);
    }

    const { manifest, sha256 } = await this.downloadAndInstallArchive({
      downloadUrl,
      expectedSubpath: effectiveSubpath,
    });

    const wasExisting = Boolean(this.modsManager.getModById(manifest.id));
    this.modsManager.updateCatalogConfig((catalogCfg) => {
      const previousSource = catalogCfg.installedSources[manifest.id];
      catalogCfg.installedSources[manifest.id] = {
        sourceType: 'github',
        repo: parsed.repo,
        path: effectiveSubpath,
        releaseTag: String(selectedRelease.tag_name || ''),
        version: manifest.version,
        sha256,
        downloadUrl,
        autoUpdate: previousSource ? Boolean(previousSource.autoUpdate) : true,
        updatedAt: Date.now(),
      };
    });

    if (!wasExisting) {
      this.modsManager.config.enabledMods[manifest.id] = true;
    }

    const snapshot = this.modsManager.saveConfigAndNotify();
    if (this.cachedCatalog) {
      this.syncModsManagerCatalogState(this.cachedCatalog);
    }
    const updatedSnapshot = this.modsManager.getSnapshot();
    this.modsManager.notifyChange(updatedSnapshot);

    return {
      modId: manifest.id,
      modName: manifest.name,
      version: manifest.version,
      releaseTag: String(selectedRelease.tag_name || ''),
      snapshot: updatedSnapshot || snapshot,
    };
  }

  /**
   * Обновляет один установленный мод до свежего GitHub Release, строго сохраняя его
   * пользовательские настройки, данные и текущее состояние enabled (включён/выключен).
   */
  async updateSingleMod(modId, { overrideRelease = null } = {}) {
    const cleanId = String(modId || '').trim().toLowerCase();
    const localMod = this.modsManager.getModById(cleanId);
    if (!localMod) {
      throw new Error(`Мод "${cleanId}" не установлен`);
    }

    const previousEnabled = localMod.enabled;
    const installedSources = this.modsManager.config.catalog?.installedSources || {};
    const existingSource = installedSources[cleanId] || null;

    let targetRelease = overrideRelease;
    if (!targetRelease) {
      const catalogEntry = (this.cachedCatalog?.mods || []).find((item) => item.id === cleanId) || null;
      if (catalogEntry) {
        targetRelease = {
          sourceType: 'catalog',
          repo: catalogEntry.repo,
          path: catalogEntry.path,
          releaseTag: catalogEntry.releaseTag,
          version: catalogEntry.version,
          sha256: catalogEntry.sha256,
          downloadUrl: catalogEntry.downloadUrl,
        };
      } else if (existingSource?.sourceType === 'github' && existingSource.repo) {
        const releases = await this.fetchGithubReleases(existingSource.repo, cleanId);
        const latestRelease = selectMatchingGithubRelease(releases, cleanId);
        if (!latestRelease) {
          throw new Error(`В репозитории ${existingSource.repo} не найдены GitHub Releases`);
        }
        const { downloadUrl } = resolveReleaseZipUrl(latestRelease, existingSource.repo, cleanId, this.githubWebBase);
        targetRelease = {
          sourceType: 'github',
          repo: existingSource.repo,
          path: existingSource.path,
          releaseTag: String(latestRelease.tag_name || ''),
          version: String(latestRelease.tag_name || '').replace(/^[^0-9]*/, '') || existingSource.version,
          sha256: '',
          downloadUrl,
        };
      }
    }

    if (!targetRelease || !targetRelease.downloadUrl) {
      throw new Error(`У мода "${cleanId}" нет привязанного источника обновлений`);
    }

    const { manifest, sha256 } = await this.downloadAndInstallArchive({
      downloadUrl: targetRelease.downloadUrl,
      expectedSha256: targetRelease.sha256,
      expectedSubpath: targetRelease.path,
      expectedModId: cleanId,
    });

    this.modsManager.updateCatalogConfig((catalogCfg) => {
      catalogCfg.installedSources[cleanId] = {
        sourceType: targetRelease.sourceType || existingSource?.sourceType || 'catalog',
        repo: targetRelease.repo || existingSource?.repo || '',
        path: targetRelease.path ?? existingSource?.path ?? '',
        releaseTag: targetRelease.releaseTag || '',
        version: manifest.version,
        sha256,
        downloadUrl: targetRelease.downloadUrl,
        autoUpdate: existingSource ? Boolean(existingSource.autoUpdate) : true,
        updatedAt: Date.now(),
      };
    });

    // Строго сохраняем прежнее состояние включения/выключения мода (выключенный не включается сам!)
    this.modsManager.config.enabledMods[cleanId] = previousEnabled;
    const snapshot = this.modsManager.saveConfigAndNotify();
    if (this.cachedCatalog) {
      this.syncModsManagerCatalogState(this.cachedCatalog);
    }
    const finalSnapshot = this.modsManager.getSnapshot();
    this.modsManager.notifyChange(finalSnapshot);

    return {
      modId: cleanId,
      version: manifest.version,
      releaseTag: targetRelease.releaseTag || '',
      snapshot: finalSnapshot || snapshot,
    };
  }

  /**
   * Включает или выключает автообновление для конкретного мода по отдельности.
   */
  setModAutoUpdate(modId, enabled) {
    const cleanId = String(modId || '').trim().toLowerCase();
    const localMod = this.modsManager.getModById(cleanId);
    if (!localMod) {
      throw new Error(`Мод "${cleanId}" не найден`);
    }

    const shouldAutoUpdate = Boolean(enabled);
    let actualAutoUpdate = shouldAutoUpdate;
    const catalogEntry = (this.cachedCatalog?.mods || []).find((item) => item.id === cleanId) || null;

    this.modsManager.updateCatalogConfig((catalogCfg) => {
      const existingSource = catalogCfg.installedSources[cleanId];
      if (existingSource) {
        existingSource.autoUpdate = shouldAutoUpdate;
      } else if (catalogEntry) {
        catalogCfg.installedSources[cleanId] = {
          sourceType: 'catalog',
          repo: catalogEntry.repo,
          path: catalogEntry.path,
          releaseTag: '',
          version: localMod.manifest?.version || '1.0.0',
          sha256: '',
          downloadUrl: catalogEntry.downloadUrl,
          autoUpdate: shouldAutoUpdate,
          updatedAt: Date.now(),
        };
      } else {
        actualAutoUpdate = false;
        catalogCfg.installedSources[cleanId] = {
          sourceType: 'local',
          repo: '',
          path: '',
          releaseTag: '',
          version: localMod.manifest?.version || '1.0.0',
          sha256: '',
          downloadUrl: '',
          autoUpdate: false,
          updatedAt: Date.now(),
        };
      }
    });

    const snapshot = this.modsManager.saveConfigAndNotify();
    return { modId: cleanId, autoUpdate: actualAutoUpdate, snapshot };
  }

  /**
   * Обновляет список URL-источников каталога и ссылку публикации.
   */
  async setCatalogSources({ urls, submitUrl, resetDefault = false } = {}) {
    this.modsManager.updateCatalogConfig((catalogCfg) => {
      if (resetDefault) {
        catalogCfg.urls = [DEFAULT_CATALOG_URL];
        catalogCfg.submitUrl = DEFAULT_SUBMIT_MOD_URL;
        return;
      }
      if (Array.isArray(urls)) {
        catalogCfg.urls = urls;
      }
      if (typeof submitUrl === 'string' && submitUrl.trim()) {
        catalogCfg.submitUrl = submitUrl.trim();
      }
    });

    this.modsManager.saveConfigAndNotify();
    return await this.fetchCatalog({ forceRefresh: true });
  }

  /**
   * Проверяет обновления всех установленных модов (из каталога и по прямым GitHub-ссылкам)
   * и при `applyAutoUpdates: true` автоматически обновляет те, у которых включён `autoUpdate`.
   */
  async checkAndApplyUpdates({ applyAutoUpdates = true } = {}) {
    if (this.isCheckingUpdates) {
      return { updatedIds: [], availableCount: 0 };
    }
    this.isCheckingUpdates = true;

    try {
      await this.fetchCatalog({ forceRefresh: true });
      const catalogById = new Map((this.cachedCatalog?.mods || []).map((item) => [item.id, item]));
      const revokedSet = new Set(this.cachedCatalog?.revokedMods || []);
      const installedSources = this.modsManager.config.catalog?.installedSources || {};

      const directGithubUpdates = {};
      const autoUpdateQueue = [];

      for (const localMod of this.modsManager.mods) {
        const sourceRecord = installedSources[localMod.id] || null;
        if (!sourceRecord || sourceRecord.sourceType === 'local' || revokedSet.has(localMod.id)) {
          continue;
        }

        const catalogEntry = catalogById.get(localMod.id);
        if (catalogEntry) {
          if (isNewerCatalogRelease(sourceRecord, localMod.manifest?.version, catalogEntry)) {
            if (applyAutoUpdates && sourceRecord.autoUpdate) {
              autoUpdateQueue.push({ modId: localMod.id, release: catalogEntry });
            }
          }
          continue;
        }

        // Мод установлен по прямой ссылке GitHub и не состоит в общем каталоге
        if (sourceRecord.sourceType === 'github' && sourceRecord.repo) {
          try {
            const releases = await this.fetchGithubReleases(sourceRecord.repo, localMod.id);
            const latestRelease = selectMatchingGithubRelease(releases, localMod.id);
            if (!latestRelease) {
              continue;
            }
            const tagString = String(latestRelease.tag_name || '');
            const tagVersionMatch = tagString.match(/(\d+\.\d+(?:\.\d+)?(?:-[0-9a-z.-]+)?)$/i);
            const candidateVersion = tagVersionMatch ? tagVersionMatch[1] : localMod.manifest?.version || '0.0.0';
            const candidateRelease = {
              sourceType: 'github',
              repo: sourceRecord.repo,
              path: sourceRecord.path,
              releaseTag: tagString,
              version: candidateVersion,
              releaseNotes: String(latestRelease.body || '').trim().slice(0, 800),
              sha256: '',
              downloadUrl: resolveReleaseZipUrl(latestRelease, sourceRecord.repo, localMod.id, this.githubWebBase).downloadUrl,
            };

            if (isNewerCatalogRelease(sourceRecord, localMod.manifest?.version, candidateRelease)) {
              directGithubUpdates[localMod.id] = candidateRelease;
              if (applyAutoUpdates && sourceRecord.autoUpdate) {
                autoUpdateQueue.push({ modId: localMod.id, release: candidateRelease });
              }
            }
          } catch (err) {
            this.logger(`[catalog] Failed to check GitHub releases for ${localMod.id}:`, err?.message || String(err));
          }
        }
      }

      const updatedIds = [];
      for (const task of autoUpdateQueue) {
        try {
          await this.updateSingleMod(task.modId, { overrideRelease: task.release });
          updatedIds.push(task.modId);
          delete directGithubUpdates[task.modId];
          this.logger(`[catalog] Auto-updated mod "${task.modId}" to ${task.release.version || task.release.releaseTag}`);
        } catch (err) {
          this.logger(`[catalog] Auto-update failed for "${task.modId}":`, err?.message || String(err));
        }
      }

      this.syncModsManagerCatalogState(this.cachedCatalog, directGithubUpdates);
      const latestSnapshot = this.modsManager.getSnapshot();
      this.modsManager.notifyChange(latestSnapshot);

      const availableCount = Object.keys(this.modsManager.catalogRuntimeState.availableUpdates || {}).length;
      return { updatedIds, availableCount, snapshot: latestSnapshot };
    } finally {
      this.isCheckingUpdates = false;
    }
  }

  /**
   * Вручную обновляет все моды, для которых найдена новая версия (включая моды с выключенным автообновлением).
   */
  async updateAllAvailable() {
    await this.checkAndApplyUpdates({ applyAutoUpdates: false });
    const pendingUpdates = { ...(this.modsManager.catalogRuntimeState.availableUpdates || {}) };
    const updatedIds = [];
    const failed = [];

    for (const [modId, releaseInfo] of Object.entries(pendingUpdates)) {
      try {
        await this.updateSingleMod(modId, { overrideRelease: releaseInfo });
        updatedIds.push(modId);
      } catch (err) {
        failed.push({ modId, error: err?.message || String(err) });
      }
    }

    return { updatedIds, failed, snapshot: this.modsManager.getSnapshot() };
  }

  /**
   * Безопасно открывает внешнюю HTTP(S)-ссылку (GitHub, форму публикации) в системном браузере.
   */
  openExternalUrl(rawUrl) {
    let parsedUrl;
    try {
      parsedUrl = new URL(String(rawUrl || '').trim());
    } catch {
      return { ok: false, error: 'Некорректная ссылка' };
    }
    if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
      return { ok: false, error: 'Разрешены только HTTP/HTTPS ссылки' };
    }

    try {
      if (IS_WIN) {
        // rundll32 безопасно открывает URL без оболочки cmd и риска инъекции метасимволов (&, |)
        const child = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', parsedUrl.href], {
          detached: true,
          stdio: 'ignore',
        });
        child.unref();
      } else if (IS_MAC) {
        const child = spawn('open', [parsedUrl.href], { detached: true, stdio: 'ignore' });
        child.unref();
      } else {
        const child = spawn('xdg-open', [parsedUrl.href], { detached: true, stdio: 'ignore' });
        child.unref();
      }
      return { ok: true, url: parsedUrl.href };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  }
}
