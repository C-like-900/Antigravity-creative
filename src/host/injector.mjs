// ============================================================================
// Antigravity Creative — CDP-инъектор и двусторонний RPC-мост
// Находит открытые окна Antigravity, внедряет клиентский рантайм, отслеживает
// навигацию/перезагрузки страниц, рассылает hot-reload снимки и обрабатывает
// команды модов и настроек из окна через Runtime.addBinding.
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CatalogService } from './catalog.mjs';
import { CdpSession, discoverLiveCdpTargetPort, inspectAntigravityPages, readActiveCdpPorts } from './cdp.mjs';
import { readModData, writeModData } from './config.mjs';
import { ModsManager } from './mods-manager.mjs';
import { resolveCreativePaths } from './paths.mjs';
import {
  buildBootstrapExpression,
  buildReplyExpression,
  buildStatePushExpression,
  buildTeardownExpression,
} from './runtime-bundle.mjs';

// ============================================================================
// 1. Константы моста и таймауты
// ============================================================================

export const BRIDGE_BINDING_NAME = '__agCreativeBridge';

const MAX_LOG_FILE_BYTES = 512 * 1024;
const LIVENESS_CHECK_INTERVAL_MS = 15000;
const PAGE_RELOAD_REINJECT_DELAY_MS = 250;
const DEFAULT_POLL_INTERVAL_MS = 2500;
const INITIAL_AUTO_UPDATE_DELAY_MS = 25000;
const DEFAULT_AUTO_UPDATE_INTERVAL_MS = 60 * 60 * 1000;
const CLI_LOCK_HEARTBEAT_MS = 5000;
const CLI_LOCK_STALE_MS = 16000;

const TIMEOUT_CONNECT_MS = 3500;
const TIMEOUT_ALIVE_CHECK_MS = 2000;
const TIMEOUT_BOOTSTRAP_MS = 8000;
const TIMEOUT_STATE_PUSH_MS = 6000;
const TIMEOUT_BRIDGE_REPLY_MS = 15000;
const TIMEOUT_TEARDOWN_MS = 3000;

// ============================================================================
// 2. Класс CreativeInjector
// ============================================================================

export class CreativeInjector {
  constructor({ paths = resolveCreativePaths(), version = '1.0.0', logger = null } = {}) {
    this.paths = paths;
    this.version = version;
    this.logger = typeof logger === 'function' ? logger : (...args) => this.appendLog(...args);
    this.sessions = new Map(); // targetId -> { session, page, port, injectedRev, lastAliveAt }
    this.pollTimer = null;
    this.initialUpdateTimer = null;
    this.autoUpdateInterval = null;
    this.stopped = false;
    this._lastDiagSig = '';

    this.modsManager = new ModsManager(paths, {
      onChange: (snapshot) => {
        void this.broadcastSnapshot(snapshot);
      },
      logger: this.logger,
    });
    this.modsManager.reload();
    this.catalogService = new CatalogService({
      modsManager: this.modsManager,
      paths: this.paths,
      logger: this.logger,
    });
  }

  /**
   * Записывает диагностическую строку в creative.log (с авто-обнулением при превышении 512 КБ).
   */
  appendLog(...logArgs) {
    try {
      fs.mkdirSync(this.paths.creativeHome, { recursive: true });
      const formattedArgs = logArgs
        .map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg)))
        .join(' ');
      const line = `[${new Date().toISOString()}] ${formattedArgs}\n`;

      if (fs.existsSync(this.paths.logFile) && fs.statSync(this.paths.logFile).size > MAX_LOG_FILE_BYTES) {
        fs.writeFileSync(this.paths.logFile, '');
      }
      fs.appendFileSync(this.paths.logFile, line, 'utf8');
    } catch {
      // Ошибка записи лога не должна нарушать работу основного цикла инъекции
    }
  }

  /**
   * Логирует повторяющееся диагностическое сообщение только один раз, пока его сигнатура не изменится.
   */
  logDiagnosticOnce(signature, ...logArgs) {
    if (this._lastDiagSig === signature) {
      return;
    }
    this._lastDiagSig = signature;
    this.logger(...logArgs);
  }

  /**
   * Проверяет уже подключённую сессию окна: при изменении ревизии досылает снимок,
   * а при падении страницы/рантайма закрывает старую сессию для переподключения.
   */
  async verifyOrSyncExistingSession(targetId, existingEntry, hostConnected) {
    const nowMs = Date.now();
    const needsRevisionSync = existingEntry.injectedRev !== this.modsManager.revision;
    const isAliveCheckDue = !existingEntry.lastAliveAt || (nowMs - existingEntry.lastAliveAt) >= LIVENESS_CHECK_INTERVAL_MS;

    let isRuntimeAlive = true;
    if (needsRevisionSync || isAliveCheckDue) {
      isRuntimeAlive = await existingEntry.session
        .evaluate('Boolean(window.__agCreative && window.__agCreative.active)', false, TIMEOUT_ALIVE_CHECK_MS)
        .catch(() => false);
      if (isRuntimeAlive) {
        existingEntry.lastAliveAt = nowMs;
      }
    }

    if (isRuntimeAlive) {
      if (needsRevisionSync) {
        const pushExpr = buildStatePushExpression({ ...this.modsManager.getSnapshot(), hostConnected });
        await existingEntry.session.evaluate(pushExpr, false, TIMEOUT_STATE_PUSH_MS).catch(() => {
          // Если страница перегружается прямо сейчас, следующий тик переподключит её
        });
        existingEntry.injectedRev = this.modsManager.revision;
      }
      return true;
    }

    existingEntry.session.close();
    this.sessions.delete(targetId);
    return false;
  }

  /**
   * Подключается к конкретному окну Antigravity по CDP, регистрирует RPC-биндинг и внедряет рантайм.
   */
  async attachAndInjectTarget(page, port, { hostConnected = true } = {}) {
    if (this.stopped) {
      return false;
    }

    const existingEntry = this.sessions.get(page.id);
    if (existingEntry && !existingEntry.session.closed) {
      const synced = await this.verifyOrSyncExistingSession(page.id, existingEntry, hostConnected);
      if (synced) {
        return true;
      }
    }

    let session;
    try {
      session = await CdpSession.connect(page.webSocketDebuggerUrl, TIMEOUT_CONNECT_MS);
    } catch (err) {
      this.logDiagnosticOnce(
        `connect-fail:${port}:${page.id}:${err?.message || ''}`,
        '[cdp] Connect failed:',
        page.title || page.url,
        err?.message || String(err)
      );
      return false;
    }

    const sessionEntry = {
      session,
      page,
      port,
      injectedRev: -1,
      lastAliveAt: 0,
    };
    this.sessions.set(page.id, sessionEntry);

    session.onClose = () => {
      if (this.sessions.get(page.id) === sessionEntry) {
        this.sessions.delete(page.id);
      }
    };

    try {
      await session.send('Runtime.enable');
      await session.send('Page.enable');
      await session.send('Runtime.addBinding', { name: BRIDGE_BINDING_NAME });

      session.on('Runtime.bindingCalled', (params) => {
        if (params?.name !== BRIDGE_BINDING_NAME) {
          return;
        }
        void this.handleBridgeCall(sessionEntry, params.payload);
      });

      // При перезагрузке окна автоматически возвращаем рантайм на место
      session.on('Page.loadEventFired', () => {
        if (this.stopped || session.closed) {
          return;
        }
        setTimeout(() => {
          if (!this.stopped && !session.closed) {
            void this.injectIntoSession(sessionEntry, { hostConnected });
          }
        }, PAGE_RELOAD_REINJECT_DELAY_MS);
      });

      return await this.injectIntoSession(sessionEntry, { hostConnected });
    } catch (err) {
      this.logger('Failed to attach target:', page.title || page.url, err?.message || String(err));
      session.close();
      this.sessions.delete(page.id);
      return false;
    }
  }

  /**
   * Выполняет полную загрузку (bootstrap) рантайма в открытой CDP-сессии.
   */
  async injectIntoSession(sessionEntry, { hostConnected = true } = {}) {
    if (this.stopped || sessionEntry.session.closed) {
      return false;
    }

    const snapshot = { ...this.modsManager.getSnapshot(), hostConnected };
    const bootstrapExpr = buildBootstrapExpression(this.paths.pluginRoot, snapshot, this.version);
    const evalResult = await sessionEntry.session.evaluate(bootstrapExpr, false, TIMEOUT_BOOTSTRAP_MS);

    if (evalResult && evalResult.ok) {
      const isFirstInject = sessionEntry.injectedRev < 0;
      sessionEntry.injectedRev = snapshot.revision;
      sessionEntry.lastAliveAt = Date.now();
      if (isFirstInject) {
        this._lastDiagSig = 'ok';
        this.logger(
          `[cdp] Injected into target (port=${sessionEntry.port}, mods=${evalResult.mods ?? 0}):`,
          sessionEntry.page.title || sessionEntry.page.url
        );
      }
      return true;
    }

    this.logger('[cdp] Bootstrap returned non-ok:', sessionEntry.page.title || sessionEntry.page.url, evalResult);
    return false;
  }

  /**
   * Рассылает актуальный снимок состояния модов во все активные окна Antigravity.
   */
  async broadcastSnapshot(snapshot) {
    const payload = { ...snapshot, hostConnected: true };
    const pushExpr = buildStatePushExpression(payload);

    for (const sessionEntry of Array.from(this.sessions.values())) {
      if (sessionEntry.session.closed) {
        continue;
      }
      try {
        const wasApplied = await sessionEntry.session.evaluate(pushExpr, false, TIMEOUT_STATE_PUSH_MS);
        if (wasApplied) {
          sessionEntry.injectedRev = snapshot.revision;
        } else {
          await this.injectIntoSession(sessionEntry);
        }
      } catch {
        // Окно могло закрыться или перезагружаться в момент рассылки
      }
    }
  }

  // ============================================================================
  // 3. Обработка команд от клиентского рантайма и модов (RPC Bridge)
  // ============================================================================

  /**
   * Выполняет конкретное действие моста и возвращает результат, который уйдёт в браузер.
   */
  async dispatchBridgeAction(action, payload) {
    switch (action) {
      case 'creative:getState':
        return { ok: true, data: this.modsManager.getSnapshot() };

      case 'creative:toggleMod':
        return { ok: true, data: this.modsManager.toggleMod(payload.modId, payload.enabled) };

      case 'creative:setModSetting':
        return { ok: true, data: this.modsManager.setModSetting(payload.modId, payload.key, payload.value) };

      case 'creative:resetModSettings':
        return { ok: true, data: this.modsManager.resetModSettings(payload.modId) };

      case 'creative:moveMod':
        return { ok: true, data: this.modsManager.moveMod(payload.modId, payload.direction) };

      case 'creative:setSafeMode':
        return { ok: true, data: this.modsManager.setSafeMode(payload.enabled) };

      case 'creative:reloadAll': {
        const snapshot = this.modsManager.reload();
        await this.broadcastSnapshot(snapshot);
        return { ok: true, data: snapshot };
      }

      case 'creative:importZip':
        return { ok: true, data: this.modsManager.importModFromZipBase64(payload.base64) };

      case 'creative:exportZip':
        return { ok: true, data: this.modsManager.exportModToZipBase64(payload.modId) };

      case 'creative:deleteMod':
        return { ok: true, data: this.modsManager.deleteMod(payload.modId) };

      case 'creative:openModsFolder': {
        const openResult = this.modsManager.openModsFolder();
        return { ok: Boolean(openResult.ok), data: openResult, error: openResult.error };
      }

      case 'creative:storageGet':
        return { ok: true, data: readModData(this.paths.dataDir, String(payload.modId || '')) };

      case 'creative:storageSet':
        return { ok: true, data: writeModData(this.paths.dataDir, String(payload.modId || ''), payload.data) };

      case 'catalog:fetch':
        return {
          ok: true,
          data: await this.catalogService.fetchCatalog({ forceRefresh: Boolean(payload.forceRefresh) }),
        };

      case 'catalog:install':
        return {
          ok: true,
          data: await this.catalogService.installModFromCatalog(String(payload.modId || '')),
        };

      case 'catalog:installFromUrl':
        return {
          ok: true,
          data: await this.catalogService.installModFromGithubUrl(String(payload.url || ''), {
            subpath: String(payload.path || ''),
          }),
        };

      case 'catalog:updateMod':
        return {
          ok: true,
          data: await this.catalogService.updateSingleMod(String(payload.modId || '')),
        };

      case 'catalog:updateAll':
        return {
          ok: true,
          data: await this.catalogService.updateAllAvailable(),
        };

      case 'catalog:setModAutoUpdate':
        return {
          ok: true,
          data: this.catalogService.setModAutoUpdate(String(payload.modId || ''), Boolean(payload.enabled)),
        };

      case 'catalog:setSources':
        return {
          ok: true,
          data: await this.catalogService.setCatalogSources(payload),
        };

      case 'catalog:checkUpdates':
        return {
          ok: true,
          data: await this.catalogService.checkAndApplyUpdates({
            applyAutoUpdates: payload.applyAutoUpdates !== false,
          }),
        };

      case 'catalog:openExternalUrl': {
        const openResult = this.catalogService.openExternalUrl(String(payload.url || ''));
        return { ok: Boolean(openResult.ok), data: openResult, error: openResult.error };
      }

      case 'mod:rpc': {
        const rpcData = await this.modsManager.callBackendMethod(
          String(payload.modId || ''),
          String(payload.method || ''),
          payload.args
        );
        return { ok: true, data: rpcData };
      }

      default:
        return { ok: false, error: `Unknown bridge action: ${action}` };
    }
  }

  /**
   * Принимает сырой вызов из `window.__agCreativeBridge`, выполняет действие и возвращает ответ в окно.
   */
  async handleBridgeCall(sessionEntry, rawPayload) {
    let message;
    try {
      message = JSON.parse(String(rawPayload || '{}'));
    } catch {
      // Некорректный JSON от клиента безопасно отбрасываем
      return;
    }

    const requestId = typeof message?.reqId === 'string' ? message.reqId : '';
    const sendReply = async (replyPayload) => {
      if (!requestId || sessionEntry.session.closed) {
        return;
      }
      try {
        await sessionEntry.session.evaluate(
          buildReplyExpression(requestId, replyPayload),
          false,
          TIMEOUT_BRIDGE_REPLY_MS
        );
      } catch {
        // Сессия могла закрыться до того, как ответ успел дойти в окно
      }
    };

    try {
      const action = String(message?.action || '');
      const payload = message?.payload || {};
      const replyPayload = await this.dispatchBridgeAction(action, payload);
      await sendReply(replyPayload);
    } catch (err) {
      await sendReply({ ok: false, error: err?.message || String(err) });
    }
  }

  /**
   * Сканирует все активные CDP-порты и внедряет рантайм в каждое найденное главное окно Antigravity.
   */
  async scanAndInjectOnce({ hostConnected = true } = {}) {
    const activePorts = readActiveCdpPorts();
    if (activePorts.length === 0) {
      this.logDiagnosticOnce(
        'no-ports',
        '[cdp] No DevToolsActivePort file found. Launch Antigravity with --remote-debugging-port=0.'
      );
      return [];
    }

    const injectResults = [];
    const portErrors = [];
    const emptyPorts = [];

    for (const port of activePorts) {
      let inspection;
      try {
        inspection = await inspectAntigravityPages(port);
      } catch (err) {
        const errorDetail = err?.cause?.code || err?.code || err?.message || 'unreachable';
        portErrors.push(`${port}:${errorDetail}`);
        continue;
      }

      if (inspection.pages.length === 0) {
        emptyPorts.push({ port, total: inspection.total, sample: inspection.sampleRejected });
        continue;
      }

      for (const page of inspection.pages) {
        const isOk = await this.attachAndInjectTarget(page, port, { hostConnected });
        injectResults.push({ port, id: page.id, title: page.title || page.url, ok: isOk });
      }
    }

    if (injectResults.length === 0) {
      if (emptyPorts.length > 0) {
        const diagSig = `empty:${emptyPorts.map((item) => `${item.port}:${item.total}`).join('|')}`;
        this.logDiagnosticOnce(diagSig, '[cdp] CDP reachable but 0 targets matched main window:', emptyPorts);
      } else if (portErrors.length > 0) {
        const diagSig = `err:${portErrors.join('|')}`;
        this.logDiagnosticOnce(
          diagSig,
          '[cdp] DevToolsActivePort unreachable (stale port or Antigravity launched without --remote-debugging-port=0):',
          portErrors.join('; ')
        );
      }
    } else if (injectResults.some((item) => item.ok)) {
      this._lastDiagSig = 'ok';
    }

    return injectResults;
  }

  /**
   * Выполняет мгновенный откат всех внедрённых элементов UI во всех открытых окнах Antigravity.
   */
  async teardownAllWindows() {
    const teardownExpr = buildTeardownExpression();

    for (const sessionEntry of Array.from(this.sessions.values())) {
      if (!sessionEntry.session.closed) {
        await sessionEntry.session.evaluate(teardownExpr, false, TIMEOUT_TEARDOWN_MS).catch(() => {
          // Окно могло уже закрыться до завершения отката
        });
        sessionEntry.session.close();
      }
    }
    this.sessions.clear();

    // Также подчищаем окна, к которым у текущего процесса не было открытой сессии (например при CLI --teardown)
    const { pages } = await discoverLiveCdpTargetPort();
    for (const page of pages) {
      try {
        const tempSession = await CdpSession.connect(page.webSocketDebuggerUrl, TIMEOUT_ALIVE_CHECK_MS);
        await tempSession.evaluate(teardownExpr, false, TIMEOUT_TEARDOWN_MS).catch(() => {
          // Игнорируем ошибку отката на закрывающейся странице
        });
        tempSession.close();
      } catch {
        // Не удалось временно подключиться к странице — пропускаем
      }
    }
  }

  /**
   * Запускает постоянный цикл наблюдения за окнами Antigravity и папкой модов.
   */
  startWatch() {
    this.stopped = false;
    this.modsManager.startWatching();
    const pollIntervalMs = this.modsManager.config.pollIntervalMs || DEFAULT_POLL_INTERVAL_MS;

    const runPollTick = async () => {
      if (this.stopped) {
        return;
      }
      try {
        await this.scanAndInjectOnce();
      } catch {
        // Сетевые и CDP-ошибки одного тика не должны останавливать дальнейший опрос
      }
      if (!this.stopped) {
        this.pollTimer = setTimeout(runPollTick, pollIntervalMs);
      }
    };

    void runPollTick();

    // Фоновая проверка и автообновление модов из каталога/GitHub Releases
    const runBackgroundUpdateCheck = () => {
      if (this.stopped) {
        return;
      }
      this.catalogService.checkAndApplyUpdates({ applyAutoUpdates: true }).catch((err) => {
        this.logger('[catalog] Background update check failed:', err?.message || String(err));
      });
    };

    const checkIntervalMinutes = Number(this.modsManager.config.catalog?.autoUpdateCheckMinutes) || 60;
    const checkIntervalMs = Math.max(5 * 60 * 1000, checkIntervalMinutes * 60 * 1000) || DEFAULT_AUTO_UPDATE_INTERVAL_MS;

    this.initialUpdateTimer = setTimeout(runBackgroundUpdateCheck, INITIAL_AUTO_UPDATE_DELAY_MS);
    this.initialUpdateTimer.unref?.();

    this.autoUpdateInterval = setInterval(runBackgroundUpdateCheck, checkIntervalMs);
    this.autoUpdateInterval.unref?.();
  }

  /**
   * Останавливает цикл инъектора, закрывает CDP-сессии и выгружает Node-бэкенды.
   */
  async stop({ teardownUi = false } = {}) {
    this.stopped = true;
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.initialUpdateTimer) {
      clearTimeout(this.initialUpdateTimer);
      this.initialUpdateTimer = null;
    }
    if (this.autoUpdateInterval) {
      clearInterval(this.autoUpdateInterval);
      this.autoUpdateInterval = null;
    }
    this.modsManager.stopWatching();

    if (teardownUi) {
      await this.teardownAllWindows();
    } else {
      for (const sessionEntry of this.sessions.values()) {
        sessionEntry.session.close();
      }
      this.sessions.clear();
    }

    await this.modsManager.disposeBackends();
  }
}

// ============================================================================
// 4. Режим прямого CLI-запуска (--once | --watch | --teardown)
// ============================================================================

/**
 * Запускает фоновый CLI-watcher с heartbeat lock-файлом, который может быть
 * бесшовно перехвачен основным mcp-host при следующем старте Antigravity.
 */
function runCliWatchMode(injector) {
  const cliStartedAt = Date.now();
  const lockFilePath = injector.paths.lockFile;

  const writeCliLock = () => {
    try {
      fs.mkdirSync(injector.paths.creativeHome, { recursive: true });
      fs.writeFileSync(
        lockFilePath,
        JSON.stringify({
          pid: process.pid,
          source: 'cli-watch',
          startedAt: cliStartedAt,
          heartbeatAt: Date.now(),
        }),
        'utf8'
      );
    } catch {
      // Временная недоступность lock-файла не критична для CLI-режима
    }
  };

  try {
    if (fs.existsSync(lockFilePath)) {
      const previousLock = JSON.parse(fs.readFileSync(lockFilePath, 'utf8'));
      const isFresh =
        typeof previousLock?.heartbeatAt === 'number' &&
        (Date.now() - previousLock.heartbeatAt) <= CLI_LOCK_STALE_MS;
      if (previousLock?.pid && previousLock.pid !== process.pid && previousLock.source === 'cli-watch' && isFresh) {
        try {
          process.kill(previousLock.pid, 'SIGTERM');
        } catch {
          // Старый процесс мог завершиться самостоятельно
        }
      }
    }
    writeCliLock();
  } catch {
    // Повреждённый lock-файл будет перезаписан ниже
  }

  const heartbeatTimer = setInterval(writeCliLock, CLI_LOCK_HEARTBEAT_MS);
  heartbeatTimer.unref();

  console.log('[creative] Watching Antigravity windows and mods at:', injector.paths.modsDir);
  injector.startWatch();

  const handleShutdownSignal = async () => {
    clearInterval(heartbeatTimer);
    try {
      if (fs.existsSync(lockFilePath)) {
        const currentLock = JSON.parse(fs.readFileSync(lockFilePath, 'utf8'));
        if (currentLock?.pid === process.pid) {
          fs.unlinkSync(lockFilePath);
        }
      }
    } catch {
      // Lock-файл мог уже быть заменён новым процессом
    }
    await injector.stop({ teardownUi: false });
    process.exit(0);
  };

  process.on('SIGINT', handleShutdownSignal);
  process.on('SIGTERM', handleShutdownSignal);
}

const isExecutedDirectly =
  Boolean(process.argv[1]) && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isExecutedDirectly) {
  const cliArgs = new Set(process.argv.slice(2));
  const injector = new CreativeInjector({
    logger: (...logArgs) => console.log('[creative]', ...logArgs),
  });

  if (cliArgs.has('--teardown')) {
    await injector.teardownAllWindows();
    await injector.stop({ teardownUi: false });
    console.log('[creative] Teardown complete.');
    process.exit(0);
  }

  if (cliArgs.has('--watch')) {
    runCliWatchMode(injector);
  } else {
    const injectResults = await injector.scanAndInjectOnce({ hostConnected: false });
    if (injectResults.length === 0) {
      console.log('[creative] No running Antigravity CDP windows found (DevToolsActivePort missing or closed).');
    } else {
      for (const item of injectResults) {
        console.log(`[creative] [${item.ok ? 'OK' : 'FAIL'}] port=${item.port} ${item.title}`);
      }
    }
    // Закрываем разовые WebSocket-сессии без отката внедрённого UI
    await injector.stop({ teardownUi: false });
    process.exit(0);
  }
}
