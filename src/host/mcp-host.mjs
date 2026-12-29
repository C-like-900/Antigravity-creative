// ============================================================================
// Antigravity Creative — Zero-Tool MCP Lifecycle Host (0 токенов контекста)
// Работает как нативный stdio-процесс плагина Google Antigravity:
// - отдаёт пустой список tools/list -> занимает ровно 0 токенов контекста модели;
// - удерживает leader-lock с heartbeat, чтобы работал строго один инъектор;
// - автоматически подхватывает лидерство при падении/перезапуске прошлого хоста;
// - при выключении плагина в Plugins (EOF пока LS жив) мгновенно откатывает UI.
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { CreativeInjector } from './injector.mjs';
import { ensureCreativeDirs, isAntigravityCliHost, resolveCreativePaths } from './paths.mjs';

// ============================================================================
// 1. Константы и состояние хоста
// ============================================================================

const SUPPORTED_PROTOCOL_VERSIONS = new Set(['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']);
const DEFAULT_PROTOCOL_VERSION = '2025-03-26';

const MAX_LOG_FILE_BYTES = 512 * 1024;
const HEARTBEAT_INTERVAL_MS = 5000;
const LOCK_STALE_TIMEOUT_MS = 16000;
const LS_HEALTH_TIMEOUT_MS = 450;
const LATE_BOOT_GUARD_DELAY_MS = 1200;

const paths = resolveCreativePaths();
ensureCreativeDirs(paths);

const SERVER_VERSION = readPluginVersion();
const IS_CLI_HOST = isAntigravityCliHost(process.env);

let injector = null;
let isLeader = false;
let leaderStartedAt = 0;
let heartbeatTimer = null;
let standbyTimer = null;
let hasLoggedStandby = false;
let isShuttingDown = false;
let useContentLengthFraming = false;

/**
 * Считывает версию плагина из plugin.json (при недоступности возвращает '1.0.0').
 */
function readPluginVersion() {
  try {
    const manifestPath = path.join(paths.pluginRoot, 'plugin.json');
    if (fs.existsSync(manifestPath)) {
      const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      if (typeof parsed?.version === 'string' && parsed.version.trim()) {
        return parsed.version.trim();
      }
    }
  } catch {
    // Повреждённый или отсутствующий plugin.json не должен мешать запуску хоста
  }
  return '1.0.0';
}

// ============================================================================
// 2. Логирование и управление leader-lock с heartbeat
// ============================================================================

/**
 * Дописывает строку события хоста в creative.log с префиксом PID процесса.
 */
function appendHostLog(...logArgs) {
  try {
    fs.mkdirSync(paths.creativeHome, { recursive: true });
    const formattedArgs = logArgs
      .map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg)))
      .join(' ');
    const line = `[${new Date().toISOString()}] [mcp-host:${process.pid}] ${formattedArgs}\n`;

    if (fs.existsSync(paths.logFile) && fs.statSync(paths.logFile).size > MAX_LOG_FILE_BYTES) {
      fs.writeFileSync(paths.logFile, '');
    }
    fs.appendFileSync(paths.logFile, line, 'utf8');
  } catch {
    // Ошибка записи в лог не должна прерывать работу протокола MCP
  }
}

/**
 * Проверяет, жив ли процесс с указанным PID на уровне ОС (сигнал 0).
 */
function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM означает, что процесс существует, но принадлежит другому пользователю/уровню прав
    return err?.code === 'EPERM';
  }
}

/**
 * Читает текущий файл .host.lock.json (или null, если его нет / он повреждён).
 */
function readLockFile() {
  try {
    if (!fs.existsSync(paths.lockFile)) {
      return null;
    }
    return JSON.parse(fs.readFileSync(paths.lockFile, 'utf8'));
  } catch {
    // Неполный или битый lock-файл считаем отсутствующим
    return null;
  }
}

/**
 * Проверяет, принадлежит ли lock живому процессу со свежим heartbeat.
 * Проверка heartbeat защищает от зависшего lock-файла и повторного использования PID в Windows.
 */
function isLockFresh(lockData, nowMs = Date.now()) {
  if (!lockData || !Number.isInteger(lockData.pid) || lockData.pid <= 0) {
    return false;
  }
  if (!isPidAlive(lockData.pid)) {
    return false;
  }
  if (typeof lockData.heartbeatAt !== 'number' || !Number.isFinite(lockData.heartbeatAt)) {
    return false;
  }
  return (nowMs - lockData.heartbeatAt) <= LOCK_STALE_TIMEOUT_MS;
}

/**
 * Записывает наш PID и свежую метку heartbeat в .host.lock.json.
 */
function writeLeaderLock() {
  try {
    fs.writeFileSync(
      paths.lockFile,
      JSON.stringify({
        pid: process.pid,
        source: 'mcp-host',
        startedAt: leaderStartedAt,
        heartbeatAt: Date.now(),
        version: SERVER_VERSION,
      }),
      'utf8'
    );
  } catch {
    // Временная блокировка файла на Windows будет повторена на следующем heartbeat
  }
}

/**
 * Пытается захватить лидерство. Автоматически перехватывает lock у cli-watch или протухших процессов.
 */
function tryAcquireLeaderLock() {
  try {
    const existingLock = readLockFile();
    if (existingLock?.pid && existingLock.pid !== process.pid) {
      const isFresh = isLockFresh(existingLock);
      if (existingLock.source === 'cli-watch') {
        // Бесшовно забираем управление у временного watcher из установщика
        if (isFresh) {
          try {
            process.kill(existingLock.pid, 'SIGTERM');
          } catch {
            // CLI watcher мог уже завершиться
          }
        }
        appendHostLog(`Taking over from cli-watch (pid=${existingLock.pid}, fresh=${isFresh})`);
      } else if (isFresh) {
        return false;
      } else {
        appendHostLog(
          `Taking over stale lock (old pid=${existingLock.pid}, source=${existingLock.source || 'unknown'}, heartbeatAt=${existingLock.heartbeatAt || 'none'})`
        );
      }
    }

    leaderStartedAt = Date.now();
    writeLeaderLock();
    return true;
  } catch {
    // При непредвиденной ошибке ФС разрешаем запуск, чтобы не оставить пользователя без модов
    return true;
  }
}

/**
 * Удаляет .host.lock.json при завершении, только если он всё ещё принадлежит текущему процессу.
 */
function releaseLeaderLock() {
  if (!isLeader) {
    return;
  }
  try {
    const existingLock = readLockFile();
    if (existingLock?.pid === process.pid) {
      fs.unlinkSync(paths.lockFile);
    }
  } catch {
    // Файл мог уже быть удалён или перезаписан новым лидером
  }
}

// ============================================================================
// 3. Супервизия CreativeInjector, heartbeat и standby failover
// ============================================================================

function stopHeartbeat() {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
}

function stopStandby() {
  if (standbyTimer) {
    clearInterval(standbyTimer);
    standbyTimer = null;
  }
}

/**
 * Периодически обновляет heartbeat лидера; если другой здоровый mcp-host перехватил lock,
 * мягко уступает лидерство без отката UI и переходит в режим ожидания.
 */
function startHeartbeat() {
  stopHeartbeat();
  heartbeatTimer = setInterval(() => {
    if (isShuttingDown || !isLeader) {
      return;
    }

    const existingLock = readLockFile();
    const hasAnotherHealthyLeader =
      existingLock?.pid &&
      existingLock.pid !== process.pid &&
      existingLock.source === 'mcp-host' &&
      isLockFresh(existingLock);

    if (hasAnotherHealthyLeader) {
      appendHostLog(`Stepping down: another healthy mcp-host (pid=${existingLock.pid}) holds lock.`);
      isLeader = false;
      stopHeartbeat();
      const previousInjector = injector;
      injector = null;
      if (previousInjector) {
        void previousInjector.stop({ teardownUi: false });
      }
      ensureStandbyFailover();
      return;
    }

    writeLeaderLock();
  }, HEARTBEAT_INTERVAL_MS);
  heartbeatTimer.unref();
}

/**
 * Переводит резервный экземпляр mcp-host в тихий режим ожидания с проверкой каждые 5 секунд.
 */
function ensureStandbyFailover() {
  if (isShuttingDown || IS_CLI_HOST || isLeader || standbyTimer) {
    return;
  }

  if (!hasLoggedStandby) {
    hasLoggedStandby = true;
    const existingLock = readLockFile();
    appendHostLog(`Leader lock held by live mcp-host (pid=${existingLock?.pid || '?'}); entering standby failover.`);
  }

  standbyTimer = setInterval(() => {
    if (isShuttingDown || isLeader || injector) {
      stopStandby();
      return;
    }
    startInjectorIfLeader();
  }, HEARTBEAT_INTERVAL_MS);
  standbyTimer.unref();
}

/**
 * Захватывает лидерство и запускает CreativeInjector; если лидер уже есть — включает standby.
 */
function startInjectorIfLeader() {
  if (IS_CLI_HOST || injector || isShuttingDown) {
    return;
  }
  if (!tryAcquireLeaderLock()) {
    ensureStandbyFailover();
    return;
  }

  stopStandby();
  hasLoggedStandby = false;
  isLeader = true;
  startHeartbeat();
  appendHostLog(`Acquired leadership (v${SERVER_VERSION}), starting watcher.`);

  try {
    injector = new CreativeInjector({ paths, version: SERVER_VERSION });
    injector.startWatch();
  } catch (err) {
    appendHostLog('Failed to start CreativeInjector:', err?.stack || err?.message || String(err));
    stopHeartbeat();
    releaseLeaderLock();
    isLeader = false;
  }
}

// ============================================================================
// 4. Жизненный цикл и корректное завершение
// ============================================================================

/**
 * Проверяет, жив ли Language Server Antigravity.
 * Если stdin закрылся при живом LS — пользователь выключил плагин в UI Plugins,
 * значит нужно мгновенно откатить внедрённый DOM и стили.
 */
async function isAntigravityLsAlive() {
  const lsAddress = String(process.env.ANTIGRAVITY_LS_ADDRESS || '').trim();
  if (!lsAddress || lsAddress === 'test.invalid') {
    return false;
  }

  const healthUrl = /^https?:\/\//i.test(lsAddress)
    ? `${lsAddress.replace(/\/+$/, '')}/healthz`
    : `http://${lsAddress}/healthz`;

  try {
    const response = await fetch(healthUrl, { signal: AbortSignal.timeout(LS_HEALTH_TIMEOUT_MS) });
    return response.ok;
  } catch {
    // Недоступный LS означает, что закрывается само приложение Antigravity
    return false;
  }
}

/**
 * Освобождает ресурсы, lock-файл и (если плагин отключён наживую) откатывает UI в окнах.
 */
async function shutdown(reason) {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;

  stopHeartbeat();
  stopStandby();
  const wasLeader = isLeader;
  releaseLeaderLock();
  isLeader = false;

  try {
    if (injector) {
      const shouldTeardownUi = reason === 'stdin-end' ? await isAntigravityLsAlive() : false;
      appendHostLog(`Shutdown (${reason}): wasLeader=${wasLeader}, teardownUi=${shouldTeardownUi}`);
      await injector.stop({ teardownUi: shouldTeardownUi });
      injector = null;
    }
  } catch (err) {
    appendHostLog('Shutdown error:', err?.message || String(err));
  }

  process.exit(0);
}

// ============================================================================
// 5. Транспорт и обработчик JSON-RPC 2.0 (0 MCP-инструментов)
// ============================================================================

/**
 * Отправляет JSON-RPC сообщение в stdout в том же формате фрейминга, в котором пришёл запрос.
 */
function sendJsonRpc(payload) {
  if (isShuttingDown) {
    return;
  }
  const serialized = JSON.stringify(payload);
  try {
    if (useContentLengthFraming) {
      const byteLength = Buffer.byteLength(serialized, 'utf8');
      process.stdout.write(`Content-Length: ${byteLength}\r\n\r\n${serialized}`);
    } else {
      process.stdout.write(serialized + '\n');
    }
  } catch {
    // Закрытый stdout означает, что родительский процесс уже завершается
  }
}

/**
 * Обрабатывает входящий запрос MCP. Специально возвращает пустые списки tools/resources/prompts,
 * чтобы платформа не занимала ни одного токена в контексте AI-модели.
 */
function handleRpcMessage(message) {
  if (!message || typeof message !== 'object') {
    return;
  }

  const hasRequestId = Object.prototype.hasOwnProperty.call(message, 'id') && message.id !== undefined;
  const method = String(message.method || '');

  if (method === 'notifications/initialized') {
    startInjectorIfLeader();
    return;
  }
  if (!hasRequestId) {
    return;
  }

  const requestId = message.id;

  if (method === 'initialize') {
    const requestedVersion = String(message.params?.protocolVersion || '').trim();
    const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.has(requestedVersion)
      ? requestedVersion
      : DEFAULT_PROTOCOL_VERSION;
    startInjectorIfLeader();
    sendJsonRpc({
      jsonrpc: '2.0',
      id: requestId,
      result: {
        protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'antigravity-creative-host', version: SERVER_VERSION },
      },
    });
    return;
  }

  if (method === 'ping') {
    sendJsonRpc({ jsonrpc: '2.0', id: requestId, result: {} });
    return;
  }
  if (method === 'tools/list') {
    sendJsonRpc({ jsonrpc: '2.0', id: requestId, result: { tools: [] } });
    return;
  }
  if (method === 'resources/list') {
    sendJsonRpc({ jsonrpc: '2.0', id: requestId, result: { resources: [] } });
    return;
  }
  if (method === 'resources/templates/list') {
    sendJsonRpc({ jsonrpc: '2.0', id: requestId, result: { resourceTemplates: [] } });
    return;
  }
  if (method === 'prompts/list') {
    sendJsonRpc({ jsonrpc: '2.0', id: requestId, result: { prompts: [] } });
    return;
  }

  sendJsonRpc({
    jsonrpc: '2.0',
    id: requestId,
    error: { code: -32601, message: `Method not found: ${method}` },
  });
}

// Поддерживаем оба формата stdin-транспорта MCP: Content-Length (LSP-стиль) и NDJSON по строкам
let stdinBuffer = Buffer.alloc(0);

process.stdin.on('data', (chunk) => {
  stdinBuffer = Buffer.concat([stdinBuffer, chunk]);

  while (stdinBuffer.length > 0) {
    const headerPreview = stdinBuffer.subarray(0, Math.min(stdinBuffer.length, 64)).toString('utf8');

    if (/^Content-Length:\s*\d+/i.test(headerPreview)) {
      useContentLengthFraming = true;
      const headerSeparatorIndex = stdinBuffer.indexOf('\r\n\r\n');
      if (headerSeparatorIndex < 0) {
        break;
      }

      const headerText = stdinBuffer.subarray(0, headerSeparatorIndex).toString('utf8');
      const lengthMatch = /Content-Length:\s*(\d+)/i.exec(headerText);
      if (!lengthMatch) {
        stdinBuffer = stdinBuffer.subarray(headerSeparatorIndex + 4);
        continue;
      }

      const bodyByteLength = parseInt(lengthMatch[1], 10);
      const frameEndIndex = headerSeparatorIndex + 4 + bodyByteLength;
      if (stdinBuffer.length < frameEndIndex) {
        break;
      }

      const bodyString = stdinBuffer.subarray(headerSeparatorIndex + 4, frameEndIndex).toString('utf8');
      stdinBuffer = stdinBuffer.subarray(frameEndIndex);
      try {
        handleRpcMessage(JSON.parse(bodyString));
      } catch {
        // Битый JSON-фрейм пропускаем, чтобы не ронять MCP-сервер
      }
    } else {
      const newlineIndex = stdinBuffer.indexOf('\n');
      if (newlineIndex < 0) {
        break;
      }

      const rawLine = stdinBuffer.subarray(0, newlineIndex).toString('utf8').trim();
      stdinBuffer = stdinBuffer.subarray(newlineIndex + 1);
      if (!rawLine) {
        continue;
      }
      try {
        handleRpcMessage(JSON.parse(rawLine));
      } catch {
        // Пропускаем невалидную строку
      }
    }
  }
});

process.stdin.on('end', () => void shutdown('stdin-end'));
process.stdin.on('close', () => void shutdown('stdin-end'));
process.on('SIGINT', () => void shutdown('sigint'));
process.on('SIGTERM', () => void shutdown('sigterm'));

process.on('uncaughtException', (err) => {
  appendHostLog('uncaughtException:', err?.stack || err?.message || String(err));
});
process.on('unhandledRejection', (err) => {
  appendHostLog('unhandledRejection:', err?.stack || err?.message || String(err));
});

appendHostLog(`Started (v${SERVER_VERSION}, cliHost=${IS_CLI_HOST})`);

// Страховка: запускаем watcher даже если клиент задерживает отправку initialize
const lateBootGuard = setTimeout(() => {
  if (!isShuttingDown && !injector && !isLeader) {
    startInjectorIfLeader();
  }
}, LATE_BOOT_GUARD_DELAY_MS);
lateBootGuard.unref();
