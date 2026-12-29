// ============================================================================
// Antigravity Creative — Клиент Chrome DevTools Protocol (CDP)
// Находит открытые окна Antigravity по локальному порту DevToolsActivePort
// и управляет WebSocket-сессией для инъекции рантайма и двустороннего RPC.
// ============================================================================

import fs from 'node:fs';
import { resolveDevToolsPortFiles } from './paths.mjs';

// ============================================================================
// 1. Константы и поиск локальных портов CDP
// ============================================================================

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

const CDP_HTTP_LIST_TIMEOUT_MS = 2000;
const CDP_CONNECT_TIMEOUT_MS = 3500;
const CDP_COMMAND_TIMEOUT_MS = 6000;
const CDP_EVALUATE_TIMEOUT_MS = 8000;

const EXCLUDED_URL_SCHEMES_RE = /^(?:devtools|chrome|chrome-extension|data|about|blob|view-source|vscode-webview|plugin|agy-favicon|agy-browser):/i;
const ALLOWED_DESKTOP_SCHEMES_RE = /^(?:file|vscode-file|agy|antigravity|app):\/\//i;
const CONVERSATION_PATH_RE = /\/c\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:[/?#]|$)/i;

/**
 * Проверяет, что URL указывает на локальный loopback-адрес по HTTP/HTTPS.
 */
export function isLoopbackHttpUrl(rawUrl) {
  try {
    const parsedUrl = new URL(String(rawUrl || '').trim());
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      return false;
    }
    return LOOPBACK_HOSTS.has(parsedUrl.hostname.toLowerCase());
  } catch {
    // Некорректный URL не может быть локальным окном Antigravity
    return false;
  }
}

/**
 * Читает список уникальных CDP-портов из переменной AG_CDP_PORT или файлов DevToolsActivePort.
 */
export function readActiveCdpPorts() {
  if (process.env.AG_CDP_PORT) {
    const explicitPort = parseInt(process.env.AG_CDP_PORT, 10);
    return Number.isInteger(explicitPort) && explicitPort > 0 ? [explicitPort] : [];
  }

  const activePorts = [];
  const seenPorts = new Set();

  for (const portFilePath of resolveDevToolsPortFiles()) {
    try {
      const content = fs.readFileSync(portFilePath, 'utf8');
      const firstLine = content.split(/\r?\n/)[0].trim();
      const parsedPort = parseInt(firstLine, 10);
      if (Number.isInteger(parsedPort) && parsedPort > 0 && !seenPorts.has(parsedPort)) {
        seenPorts.add(parsedPort);
        activePorts.push(parsedPort);
      }
    } catch {
      // Файл DevToolsActivePort может отсутствовать для альтернативных путей
    }
  }

  return activePorts;
}

// ============================================================================
// 2. Фильтрация и обнаружение главных окон Antigravity
// ============================================================================

/**
 * Определяет, является ли CDP-таргет основным GUI-окном Antigravity (а не DevTools,
 * встроенным браузером, sharedProcess или sidecar-фреймом).
 */
export function isAntigravityMainTarget(target) {
  if (!target || typeof target !== 'object' || !target.webSocketDebuggerUrl) {
    return false;
  }

  const targetType = String(target.type || '').trim().toLowerCase();
  const targetUrl = String(target.url || '').trim();
  const targetTitle = String(target.title || '').trim();

  if (!targetUrl) {
    return false;
  }
  if (EXCLUDED_URL_SCHEMES_RE.test(targetUrl)) {
    return false;
  }
  if (/sharedProcess\.html/i.test(targetUrl)) {
    return false;
  }
  if (/(?:^|[/?#&=._-])wcvbrowser(?:[/?#&=._-]|$)/i.test(targetUrl) || /\bwcvbrowser\b/i.test(targetTitle)) {
    return false;
  }

  let pathname = targetUrl;
  try {
    pathname = new URL(targetUrl).pathname || '';
  } catch {
    // Для нестандартных схем оставляем исходный URL для проверки пути
  }
  if (/\/sidecars?\//i.test(pathname)) {
    return false;
  }

  // Для встроенных webview/iframe разрешаем только хостовые чаты на loopback
  if (targetType !== 'page') {
    if (targetType === 'iframe' || targetType === 'webview') {
      const isHostExtensionFrame = /[?&]extension(?:View|Variant)=/i.test(targetUrl);
      const isConversationFrame = CONVERSATION_PATH_RE.test(targetUrl);
      return isLoopbackHttpUrl(targetUrl) && (isHostExtensionFrame || isConversationFrame);
    }
    return false;
  }

  if (/^https?:/i.test(targetUrl)) {
    return isLoopbackHttpUrl(targetUrl);
  }
  return ALLOWED_DESKTOP_SCHEMES_RE.test(targetUrl);
}

/**
 * Запрашивает список всех CDP-таргетов на порту и возвращает подходящие окна + диагностику.
 */
export async function inspectAntigravityPages(port) {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`, {
    signal: AbortSignal.timeout(CDP_HTTP_LIST_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`CDP HTTP ${response.status}`);
  }

  const rawTargets = await response.json();
  const targetList = Array.isArray(rawTargets) ? rawTargets : [];
  const pages = targetList.filter(isAntigravityMainTarget);

  // Сохраняем до 5 отклонённых таргетов для диагностики, если не найдено ни одного главного окна
  const sampleRejected = pages.length === 0
    ? targetList.slice(0, 5).map((target) => ({
        type: String(target?.type || ''),
        title: String(target?.title || '').slice(0, 60),
        url: String(target?.url || '').slice(0, 120),
      }))
    : [];

  return {
    total: targetList.length,
    pages,
    sampleRejected,
  };
}

/**
 * Возвращает список главных окон Antigravity на указанном порту CDP.
 */
export async function listAntigravityPages(port) {
  const inspection = await inspectAntigravityPages(port);
  return inspection.pages;
}

/**
 * Перебирает активные порты CDP и возвращает первый порт, на котором найдены живые окна Antigravity.
 */
export async function discoverLiveCdpTargetPort() {
  const activePorts = readActiveCdpPorts();
  for (const port of activePorts) {
    try {
      const pages = await listAntigravityPages(port);
      if (pages.length > 0) {
        return { port, pages };
      }
    } catch {
      // Порт мог остаться от завершившегося процесса Antigravity — пробуем следующий
    }
  }
  return { port: activePorts[0] || null, pages: [] };
}

// ============================================================================
// 3. WebSocket-сессия CDP
// ============================================================================

/**
 * Лёгкая обёртка над встроенным Node.js WebSocket для отправки команд CDP
 * и подписки на события (Runtime.bindingCalled, Page.loadEventFired).
 */
export class CdpSession {
  constructor(socket) {
    this.socket = socket;
    this.nextRequestId = 1;
    this.pendingRequests = new Map();
    this.eventListeners = new Map();
    this.closed = false;
    this.onClose = null;

    socket.addEventListener('message', (event) => {
      this.handleIncomingMessage(event);
    });

    const handleSocketClosed = () => {
      this.handleClosed();
    };
    socket.addEventListener('close', handleSocketClosed);
    socket.addEventListener('error', handleSocketClosed);
  }

  /**
   * Разбирает входящее сообщение CDP: событие пересылает подписчикам, ответ — в ожидающий Promise.
   */
  handleIncomingMessage(event) {
    let message;
    try {
      const rawData = typeof event.data === 'string' ? event.data : String(event.data);
      message = JSON.parse(rawData);
    } catch {
      // Некорректный JSON-фрейм безопасно пропускаем
      return;
    }

    if (message.method) {
      const listeners = this.eventListeners.get(message.method);
      if (listeners) {
        for (const listener of listeners) {
          try {
            listener(message.params);
          } catch {
            // Ошибка в одном подписчике не должна срывать обработку остальных событий
          }
        }
      }
      return;
    }

    const pendingRequest = message.id && this.pendingRequests.get(message.id);
    if (!pendingRequest) {
      return;
    }

    this.pendingRequests.delete(message.id);
    clearTimeout(pendingRequest.timer);

    if (message.error) {
      pendingRequest.reject(new Error(message.error.message || JSON.stringify(message.error)));
    } else {
      pendingRequest.resolve(message.result);
    }
  }

  /**
   * Помечает сессию закрытой, отклоняет все ожидающие запросы и уведомляет владельца.
   */
  handleClosed() {
    if (this.closed) {
      return;
    }
    this.closed = true;

    for (const pendingRequest of this.pendingRequests.values()) {
      clearTimeout(pendingRequest.timer);
      pendingRequest.reject(new Error('CDP connection closed'));
    }
    this.pendingRequests.clear();

    if (typeof this.onClose === 'function') {
      try {
        this.onClose();
      } catch {
        // Ошибки колбэка закрытия не должны падать как необработанные исключения
      }
    }
  }

  /**
   * Открывает новое WebSocket-подключение к CDP-таргету с таймаутом.
   */
  static connect(wsUrl, timeoutMs = CDP_CONNECT_TIMEOUT_MS) {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(wsUrl);
      const connectTimer = setTimeout(() => {
        try {
          socket.close();
        } catch {
          // Сокет мог быть уже в закрытом состоянии
        }
        reject(new Error('CDP connect timeout'));
      }, timeoutMs);

      socket.addEventListener('open', () => {
        clearTimeout(connectTimer);
        resolve(new CdpSession(socket));
      }, { once: true });

      socket.addEventListener('error', () => {
        clearTimeout(connectTimer);
        reject(new Error('CDP connect failed'));
      }, { once: true });
    });
  }

  /**
   * Отправляет команду протокола CDP и возвращает Promise с результатом.
   */
  send(method, params = {}, timeoutMs = CDP_COMMAND_TIMEOUT_MS) {
    if (this.closed) {
      return Promise.reject(new Error('CDP connection closed'));
    }

    const requestId = this.nextRequestId;
    this.nextRequestId += 1;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRequests.delete(requestId);
        reject(new Error(`CDP ${method} timeout`));
      }, timeoutMs);

      this.pendingRequests.set(requestId, { resolve, reject, timer });
      this.socket.send(JSON.stringify({ id: requestId, method, params }));
    });
  }

  /**
   * Подписывает обработчик на указанное CDP-событие.
   */
  on(method, listener) {
    if (!this.eventListeners.has(method)) {
      this.eventListeners.set(method, []);
    }
    this.eventListeners.get(method).push(listener);
  }

  /**
   * Выполняет JS-выражение в контексте страницы Antigravity и возвращает результат по значению.
   */
  async evaluate(expression, awaitPromise = false, timeoutMs = CDP_EVALUATE_TIMEOUT_MS) {
    const response = await this.send(
      'Runtime.evaluate',
      {
        expression,
        returnByValue: true,
        awaitPromise,
      },
      timeoutMs
    );

    if (response?.exceptionDetails) {
      const errorText =
        response.exceptionDetails.exception?.description ||
        response.exceptionDetails.text ||
        'CDP eval error';
      throw new Error(errorText);
    }

    return response?.result?.value;
  }

  /**
   * Закрывает WebSocket-соединение с окном Antigravity.
   */
  close() {
    if (this.closed) {
      return;
    }
    try {
      this.socket.close();
    } catch {
      // Игнорируем ошибку закрытия уже разорванного сокета
    }
  }
}
