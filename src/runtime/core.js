// ============================================================================
// Antigravity Creative — Клиентское ядро рантайма (window.__agCreative)
// Работает внутри Electron-окна Antigravity:
// - обеспечивает двусторонний RPC-мост к Node-хосту через CDP Runtime.addBinding;
// - предоставляет модам ресурсно-отслеживаемый SDK (`ctx`) с авто-очисткой;
// - монтирует UI-слоты сайдбара (нижний футер и полноэкранные страницы);
// - отслеживает конфликты модов в рантайме и гарантирует чистый teardown.
// ============================================================================

(function initAntigravityCreativeCore() {
  // ==========================================================================
  // 1. Константы и внутреннее состояние рантайма
  // ==========================================================================

  const CORE_STYLE_ID = 'ag-cr-core-css';
  const SYNC_INTERVAL_MS = 1000;
  const PRUNE_DECORATIONS_EVERY_TICKS = 15;
  const DEFAULT_BRIDGE_TIMEOUT_MS = 4500;
  const LOCAL_FALLBACK_TIMEOUT_MS = 900;
  const DEFAULT_MOD_RPC_TIMEOUT_MS = 30000;
  const MAX_REDUX_FIBER_VISITS = 15000;

  const SETTINGS_LABEL_RE = /^(?:settings|настройки|设置|設定)$/i;
  const PLUGINS_LABEL_RE = /^(?:plugins|плагины|插件|プラグイン)$/i;
  const AUTOMATIONS_LABEL_RE = /^(?:automations|автоматизации|自动化|自動化)$/i;
  const NEW_CONVO_LABEL_RE = /^(?:\+\s*)?(?:new conversation|new chat|новый разговор|новый диалог|новый чат|新对话|新しい会話)$/i;

  const RU_SIDEBAR_MARKER_RE = /^(?:\+\s*)?(?:настройки|плагины|автоматизации|новый разговор|новый диалог|новый чат|проекты|этот компьютер|показать меньше|показать больше)$/i;
  const EN_SIDEBAR_MARKER_RE = /^(?:\+\s*)?(?:settings|plugins|automations|new conversation|new chat|projects|this computer|show less|show more)$/i;
  const RU_COMPOSER_MARKER_RE = /(?:задайте любой вопрос|локальная копия)/i;
  const EN_COMPOSER_MARKER_RE = /(?:ask anything|local copy)/i;

  const FALLBACK_PAGE_ICON_SVG =
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2.5" y="2.5" width="11" height="11" rx="2.5"/></svg>';

  const LOCAL_FALLBACK_ACTIONS = new Set([
    'creative:toggleMod',
    'creative:setModSetting',
    'creative:resetModSettings',
    'creative:moveMod',
    'creative:setSafeMode',
  ]);

  let isRuntimeActive = false;
  let runtimeVersion = '1.0.0';
  let currentSnapshot = null;
  let pendingRpcCalls = new Map();
  let nextRpcSequence = 1;
  let stateListeners = new Set();
  let localeListeners = new Set();
  let currentHostLocale = 'en';
  let langAttrObserver = null;
  let syncTimerId = 0;

  // Загруженные моды: modId -> запись состояния, контекста и списка disposers
  const mountedMods = new Map();

  // Межмодовый реестр: опубликованные API, реактивные подписки (whenActive / whenApi) и CSS-патчи
  const exposedModApis = new Map(); // modId -> произвольный объект API
  const modWatchers = new Set(); // { ownerModId, targetModId, requireApi, callback, isActiveRun, activeCleanup, targetRecordRef, lastApiRef, disposed }
  const runtimeModPatches = new Map(); // patchKey -> { sourceModId, targetModId, reason, cssText, styleEl, disposed }
  let nextModPatchSeq = 1;
  let isApplyingSnapshot = false;
  let pendingMountIds = new Set();

  // Трекер конфликтов в рантайме (эксклюзивные слоты + общие DOM-элементы)
  const runtimeClaims = new Map(); // claimKey -> Set<modId>
  const domDecorations = new Map(); // `${tag}::${nodeId}` -> { el, tag, mods: Set<modId> }
  let nextDomNodeId = 1;
  const domNodeIds = new WeakMap();

  // Реестры UI-слотов в левом сайдбаре
  const sidebarFooters = new Map(); // `${modId}:${slotId}` -> запись футера
  const sidebarPages = new Map(); // `${modId}:${pageId}` -> запись полноэкранной страницы
  let activeSidebarPageKey = '';
  let activeSidebarPageHost = null;
  let activeSidebarPageDispose = null;
  let cachedSidebarPageChrome = null;
  let sidebarFooterContainer = null;
  let sidebarPageNavContainer = null;
  let sidebarNavClickHandler = null;
  let lastSidebarNavStyleSig = '';
  let syncTickCount = 0;

  // Кэш пути к Redux-стору в дереве React Fiber (чтобы не обходить всё дерево на каждом вызове)
  let cachedReduxStore = null;
  let cachedReduxRoot = null;
  let cachedReduxPath = null;

  /**
   * Экранирует HTML-спецсимволы для безопасной подстановки строк в разметку.
   */
  function escapeHtml(rawText) {
    return String(rawText ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /**
   * Проверяет, имеет ли CSS-цвет видимую непрозрачность (не transparent и alpha > 0.01).
   */
  function isVisibleCssColor(colorString) {
    if (!colorString || colorString === 'transparent' || colorString === 'rgba(0, 0, 0, 0)') {
      return false;
    }
    const rgbaMatch = String(colorString).match(/rgba?\([^,]+,[^,]+,[^,]+(?:,\s*([\d.]+))?\)/i);
    if (!rgbaMatch) {
      return true;
    }
    return rgbaMatch[1] === undefined || parseFloat(rgbaMatch[1]) > 0.01;
  }

  // ==========================================================================
  // 2. Локальный fallback и RPC-мост к Node-хосту
  // ==========================================================================

  /**
   * Применяет базовые переключения (вкл/выкл, настройки, порядок, Safe Mode) локально в памяти,
   * чтобы UI настроек оставался отзывчивым даже если Node-хост временно отключён.
   */
  function applyLocalFallbackMutation(action, rawPayload) {
    if (!currentSnapshot) {
      return null;
    }

    const nextSnapshot = {
      ...currentSnapshot,
      revision: (currentSnapshot.revision || 0) + 1,
      mods: (currentSnapshot.mods || []).map((mod) => ({
        ...mod,
        settings: { ...(mod.settings || {}) },
      })),
    };
    const payload = rawPayload || {};

    if (action === 'creative:toggleMod') {
      const targetMod = nextSnapshot.mods.find((mod) => mod.id === payload.modId);
      if (targetMod) {
        targetMod.enabled = Boolean(payload.enabled);
      }
      recomputeLocalFallbackDependencies(nextSnapshot);
      applyHostSnapshot(nextSnapshot);
      return nextSnapshot;
    }

    if (action === 'creative:setModSetting') {
      const targetMod = nextSnapshot.mods.find((mod) => mod.id === payload.modId);
      if (targetMod) {
        targetMod.settings[payload.key] = payload.value;
      }
      applyHostSnapshot(nextSnapshot);
      return { snapshot: nextSnapshot, settings: targetMod?.settings || {} };
    }

    if (action === 'creative:resetModSettings') {
      const targetMod = nextSnapshot.mods.find((mod) => mod.id === payload.modId);
      if (targetMod) {
        const schema = Array.isArray(targetMod.manifest?.settings) ? targetMod.manifest.settings : [];
        const resetValues = {};
        for (const fieldDef of schema) {
          if (fieldDef?.key && fieldDef.type !== 'section' && fieldDef.type !== 'button') {
            resetValues[fieldDef.key] = fieldDef.default;
          }
        }
        targetMod.settings = resetValues;
      }
      applyHostSnapshot(nextSnapshot);
      return { snapshot: nextSnapshot, settings: targetMod?.settings || {} };
    }

    if (action === 'creative:moveMod') {
      const currentIndex = nextSnapshot.mods.findIndex((mod) => mod.id === payload.modId);
      const targetIndex = payload.direction === 'up' ? currentIndex - 1 : currentIndex + 1;
      if (currentIndex >= 0 && targetIndex >= 0 && targetIndex < nextSnapshot.mods.length) {
        const [movedMod] = nextSnapshot.mods.splice(currentIndex, 1);
        nextSnapshot.mods.splice(targetIndex, 0, movedMod);
        nextSnapshot.mods.forEach((mod, priorityIndex) => {
          mod.priority = priorityIndex;
        });
      }
      applyHostSnapshot(nextSnapshot);
      return nextSnapshot;
    }

    if (action === 'creative:setSafeMode') {
      nextSnapshot.safeMode = Boolean(payload.enabled);
      recomputeLocalFallbackDependencies(nextSnapshot);
      applyHostSnapshot(nextSnapshot);
      return nextSnapshot;
    }

    return null;
  }

  /**
   * Отправляет асинхронный RPC-запрос в Node-хост через CDP-биндинг `window.__agCreativeBridge`.
   */
  function callHost(action, payload = {}, timeoutMs = DEFAULT_BRIDGE_TIMEOUT_MS) {
    const canLocalFallback = LOCAL_FALLBACK_ACTIONS.has(action);

    if (currentSnapshot && currentSnapshot.hostConnected === false && canLocalFallback) {
      return Promise.resolve(applyLocalFallbackMutation(action, payload));
    }

    const bridgeFn = window.__agCreativeBridge;
    if (typeof bridgeFn !== 'function') {
      if (canLocalFallback) {
        return Promise.resolve(applyLocalFallbackMutation(action, payload));
      }
      return Promise.reject(
        new Error(
          translateByLocale(
            'Включите плагин Antigravity Creative в Plugins для связи с хостом',
            'Enable the Antigravity Creative plugin in Plugins to connect to host'
          )
        )
      );
    }

    const requestId = `cr-${Date.now()}-${nextRpcSequence}`;
    nextRpcSequence += 1;

    return new Promise((resolve, reject) => {
      const effectiveTimeoutMs = canLocalFallback ? LOCAL_FALLBACK_TIMEOUT_MS : timeoutMs;
      const timerId = setTimeout(() => {
        pendingRpcCalls.delete(requestId);
        if (canLocalFallback) {
          if (currentSnapshot) {
            currentSnapshot.hostConnected = false;
          }
          resolve(applyLocalFallbackMutation(action, payload));
          return;
        }
        reject(
          new Error(
            translateByLocale(
              'Хост не отвечает (включите Antigravity Creative в Plugins)',
              'Host is not responding (enable Antigravity Creative in Plugins)'
            )
          )
        );
      }, effectiveTimeoutMs);

      pendingRpcCalls.set(requestId, { resolve, reject, timerId });

      try {
        bridgeFn(JSON.stringify({ reqId: requestId, action, payload }));
      } catch (err) {
        clearTimeout(timerId);
        pendingRpcCalls.delete(requestId);
        if (canLocalFallback) {
          resolve(applyLocalFallbackMutation(action, payload));
        } else {
          reject(err);
        }
      }
    });
  }

  /**
   * Принимает ответ от Node-хоста и завершает соответствующий ожидающий Promise.
   */
  function onHostReply(requestId, result) {
    const pendingEntry = pendingRpcCalls.get(requestId);
    if (!pendingEntry) {
      return;
    }
    pendingRpcCalls.delete(requestId);
    clearTimeout(pendingEntry.timerId);

    if (result && result.ok) {
      pendingEntry.resolve(result.data);
    } else {
      pendingEntry.reject(new Error(result?.error || 'Host bridge error'));
    }
  }

  // ==========================================================================
  // 3. Устойчивые DOM-хелперы и чтение состояния Antigravity (React / Redux)
  // ==========================================================================

  /**
   * Проверяет, что DOM-элемент подключён, не скрыт стилями и имеет достаточные размеры на экране.
   */
  function isVisuallyVisible(element, minWidth = 120, minHeight = 120) {
    if (!element || !element.isConnected) {
      return false;
    }
    if (element.hidden || element.getAttribute?.('data-visible') === 'false') {
      return false;
    }
    if (element.closest?.('[hidden], [data-visible="false"]')) {
      return false;
    }

    if (typeof element.offsetWidth === 'number' && typeof element.offsetHeight === 'number') {
      if (element.offsetWidth < minWidth || element.offsetHeight < minHeight) {
        return false;
      }
    } else {
      const rect = element.getBoundingClientRect?.();
      if (!rect || rect.width < minWidth || rect.height < minHeight) {
        return false;
      }
    }

    try {
      const computedStyle = getComputedStyle(element);
      if (
        computedStyle.display === 'none' ||
        computedStyle.visibility === 'hidden' ||
        parseFloat(computedStyle.opacity) < 0.05
      ) {
        return false;
      }
    } catch {
      // Если стили недоступны (редкий случай при отсоединении), считаем элемент видимым по размерам
    }
    return true;
  }

  /**
   * Возвращает true, если элемент находится внутри второстепенной панели (сабагента, side-panel или sidecar).
   */
  function isSecondaryPaneNode(element) {
    return Boolean(
      element?.closest?.(
        '[data-testid="subagent-tab-conversation"], [data-testid="side-panel-v2"], [data-testid="sidecar-iframe-slot"]'
      )
    );
  }

  /**
   * Находит корневой элемент левого сайдбара Antigravity.
   */
  function findSidebar() {
    const sidebarSplit = document.querySelector('[data-testid="sidebar-split"]');
    const leftPane = sidebarSplit?.children?.[0];
    if (leftPane && leftPane.isConnected && !leftPane.querySelector('[data-testid="conversation-view"]')) {
      return leftPane;
    }
    return null;
  }

  /**
   * Находит точку вставки прямо над кнопкой `Settings` в нижней части левого сайдбара.
   */
  function findSidebarSettingsSlot(sidebarElement) {
    const sidebarRoot = sidebarElement || findSidebar();
    if (!sidebarRoot || !sidebarRoot.isConnected) {
      return null;
    }
    const sidebarRect = sidebarRoot.getBoundingClientRect?.();
    if (!sidebarRect || sidebarRect.height < 140) {
      return null;
    }

    const interactiveElements = sidebarRoot.querySelectorAll('button, a, [role="button"]');
    let settingsElement = null;
    let lowestBottomEdge = -1;

    for (let i = 0; i < interactiveElements.length; i += 1) {
      const candidate = interactiveElements[i];
      if (!candidate || !candidate.isConnected || candidate.closest?.('.ag-cr-sidebar-footer-host')) {
        continue;
      }
      const textLabel = String(candidate.textContent || '').trim();
      const ariaLabel = String(candidate.getAttribute?.('aria-label') || '').trim();
      if (!SETTINGS_LABEL_RE.test(textLabel) && !SETTINGS_LABEL_RE.test(ariaLabel)) {
        continue;
      }

      const rect = candidate.getBoundingClientRect?.();
      const isInBottomHalf = rect && rect.width >= 24 && rect.height >= 16 && rect.top >= sidebarRect.top + sidebarRect.height * 0.55;
      if (isInBottomHalf && rect.bottom > lowestBottomEdge) {
        lowestBottomEdge = rect.bottom;
        settingsElement = candidate;
      }
    }

    if (!settingsElement) {
      return null;
    }

    // Поднимаемся на уровень компактной обёртки футера, не захватывая список диалогов
    let anchorElement = settingsElement;
    while (anchorElement.parentElement && anchorElement.parentElement !== sidebarRoot) {
      const parentElement = anchorElement.parentElement;
      const parentRect = parentElement.getBoundingClientRect?.();
      if (!parentRect || parentRect.height > 96) {
        break;
      }
      if (parentElement.querySelector?.('[data-testid="conversation-row-sidebar"], [data-testid="conversation-list-sidebar"]')) {
        break;
      }
      anchorElement = parentElement;
    }

    if (!anchorElement.parentElement) {
      return null;
    }
    return {
      parent: anchorElement.parentElement,
      before: anchorElement,
      settingsEl: settingsElement,
    };
  }

  /**
   * Находит видимый корневой контейнер основного активного чата.
   */
  function findVisibleChatRoot() {
    const conversationViews = document.querySelectorAll('[data-testid="conversation-view"]');
    for (let i = 0; i < conversationViews.length; i += 1) {
      const view = conversationViews[i];
      if (!isSecondaryPaneNode(view) && isVisuallyVisible(view, 160, 140)) {
        return view;
      }
    }
    return null;
  }

  /**
   * Поднимается от дочернего узла к ближайшему прямого потомку контейнера-сплита.
   */
  function climbToDirectChild(startElement, containerElement) {
    let currentElement = startElement;
    while (currentElement && currentElement.parentElement && currentElement.parentElement !== containerElement) {
      currentElement = currentElement.parentElement;
    }
    return currentElement && currentElement.parentElement === containerElement ? currentElement : null;
  }

  /**
   * Поднимается от якоря приветствия/композера к корневому контейнеру стартового экрана Home.
   */
  function climbToHomeContainer(anchorElement) {
    if (!anchorElement) {
      return null;
    }
    const legacyHome = anchorElement.closest?.('.agy-home');
    if (legacyHome && isVisuallyVisible(legacyHome, 160, 140)) {
      return legacyHome;
    }

    const auxSplit = anchorElement.closest?.('[data-testid="aux-pane-split"]');
    if (auxSplit) {
      const auxChild = climbToDirectChild(anchorElement, auxSplit);
      if (auxChild && isVisuallyVisible(auxChild, 160, 140)) {
        return auxChild;
      }
    }

    const sheet = anchorElement.closest?.('.agy-sheet');
    if (sheet && !sheet.querySelector('[data-testid="sidebar-split"]') && isVisuallyVisible(sheet, 160, 140)) {
      return sheet;
    }

    const sidebarSplit = anchorElement.closest?.('[data-testid="sidebar-split"]');
    if (sidebarSplit) {
      const splitChild = climbToDirectChild(anchorElement, sidebarSplit);
      if (splitChild && isVisuallyVisible(splitChild, 160, 140)) {
        return splitChild;
      }
    }

    return anchorElement.parentElement || anchorElement;
  }

  /**
   * Находит видимый корневой элемент стартового экрана («New Conversation» / Home).
   */
  function findVisibleHomeRoot() {
    const legacyHomes = document.querySelectorAll('.agy-home');
    for (let i = 0; i < legacyHomes.length; i += 1) {
      if (!isSecondaryPaneNode(legacyHomes[i]) && isVisuallyVisible(legacyHomes[i], 160, 140)) {
        return legacyHomes[i];
      }
    }

    const greetings = document.querySelectorAll('[data-testid="home-greeting"]');
    for (let i = 0; i < greetings.length; i += 1) {
      if (!isSecondaryPaneNode(greetings[i]) && isVisuallyVisible(greetings[i], 40, 20)) {
        const homeHost = climbToHomeContainer(greetings[i]);
        if (homeHost) {
          return homeHost;
        }
      }
    }

    const composerInputs = document.querySelectorAll('[data-testid="agent-input-box"], .surface-composer-card');
    for (let i = 0; i < composerInputs.length; i += 1) {
      const inputBox = composerInputs[i];
      const isOutsideChat = !inputBox.closest?.('[data-testid="conversation-view"]');
      if (isOutsideChat && !isSecondaryPaneNode(inputBox) && isVisuallyVisible(inputBox, 120, 32)) {
        const homeHost = climbToHomeContainer(inputBox);
        if (homeHost) {
          return homeHost;
        }
      }
    }

    return null;
  }

  /**
   * Проверяет, подходит ли контейнер для размещения постоянной сцены (не содержит browser-hole и видим).
   */
  function isValidStageContainer(element) {
    if (!element) {
      return false;
    }
    if (element.hasAttribute?.('data-browser-hole') || element.querySelector?.('[data-browser-hole]')) {
      return false;
    }
    return isVisuallyVisible(element, 160, 140);
  }

  /**
   * Находит устойчивый корневой контейнер правой рабочей области, который переживает переключение чатов.
   */
  function findPersistentStageRoot(viewElement) {
    if (!viewElement || !viewElement.isConnected) {
      return null;
    }

    const auxSplit = viewElement.closest?.('[data-testid="aux-pane-split"]');
    if (auxSplit) {
      const auxChild = climbToDirectChild(viewElement, auxSplit);
      if (isValidStageContainer(auxChild)) {
        return auxChild;
      }
    }

    const sheet = viewElement.closest?.('.agy-sheet');
    if (sheet && !sheet.querySelector?.('[data-testid="sidebar-split"]') && isValidStageContainer(sheet)) {
      return sheet;
    }

    const sidebarSplit = viewElement.closest?.('[data-testid="sidebar-split"]');
    if (sidebarSplit) {
      const splitChild = climbToDirectChild(viewElement, sidebarSplit);
      if (isValidStageContainer(splitChild)) {
        return splitChild;
      }
    }

    return viewElement;
  }

  /**
   * Извлекает геометрию скруглений и границ из CSSStyleDeclaration (элемента или его псевдоэлемента).
   */
  function readCornerMetricsFromStyle(computedStyle) {
    if (!computedStyle) {
      return null;
    }
    const tl = parseFloat(computedStyle.borderTopLeftRadius) || 0;
    const tr = parseFloat(computedStyle.borderTopRightRadius) || 0;
    const br = parseFloat(computedStyle.borderBottomRightRadius) || 0;
    const bl = parseFloat(computedStyle.borderBottomLeftRadius) || 0;
    const maxR = Math.max(tl, tr, br, bl);
    if (maxR < 3) {
      return null;
    }

    return {
      tl,
      tr,
      br,
      bl,
      maxR,
      bt: parseFloat(computedStyle.borderTopWidth) || 0,
      brw: parseFloat(computedStyle.borderRightWidth) || 0,
      bb: parseFloat(computedStyle.borderBottomWidth) || 0,
      blw: parseFloat(computedStyle.borderLeftWidth) || 0,
      hasInsetShadow: /inset/i.test(computedStyle.boxShadow || ''),
      clipsOverflow:
        computedStyle.overflow === 'hidden' ||
        computedStyle.overflow === 'clip' ||
        computedStyle.overflowX === 'hidden' ||
        computedStyle.overflowY === 'hidden',
    };
  }

  /**
   * Находит скруглённую рамку листа («sheet frame») вокруг активной области чата/Home.
   * Возвращает её DOM-элемент, прямоугольник и точные радиусы углов.
   */
  function findRoundedSheetFrame(activeElement, stageRoot, explicitRootRect) {
    const rootRect = explicitRootRect || stageRoot?.getBoundingClientRect?.();
    if (!rootRect) {
      return null;
    }

    const minFrameWidth = rootRect.width * 0.76;
    const minFrameHeight = rootRect.height * 0.72;

    const inspectCandidateFrame = (element) => {
      if (!element || !element.isConnected || element === document.body || element === document.documentElement) {
        return null;
      }
      if (
        element.hasAttribute?.('data-ag-cr-owned') ||
        element.classList?.contains?.('ag-cr-stage-host') ||
        element.matches?.(
          '[role="dialog"], [data-testid="agent-input-box"], .surface-composer-card, [data-testid="autoscroll-viewport"]'
        )
      ) {
        return null;
      }
      if (element.querySelector?.('[data-testid="sidebar-split"]')) {
        return null;
      }

      try {
        const rect = element.getBoundingClientRect?.();
        if (!rect || rect.width < minFrameWidth || rect.height < minFrameHeight) {
          return null;
        }
        const computedStyle = getComputedStyle(element);
        let cornerSpec = readCornerMetricsFromStyle(computedStyle);
        let isFromPseudoElement = false;

        if (!cornerSpec) {
          for (const pseudo of ['::after', '::before']) {
            const pseudoStyle = getComputedStyle(element, pseudo);
            if (!pseudoStyle || !pseudoStyle.content || pseudoStyle.content === 'none' || pseudoStyle.content === 'normal') {
              continue;
            }
            const pseudoSpec = readCornerMetricsFromStyle(pseudoStyle);
            if (pseudoSpec) {
              cornerSpec = pseudoSpec;
              isFromPseudoElement = true;
              break;
            }
          }
        }
        if (!cornerSpec) {
          return null;
        }

        let hasPseudoInsetRim = false;
        if (!cornerSpec.hasInsetShadow) {
          for (const pseudo of ['::after', '::before']) {
            const pseudoStyle = getComputedStyle(element, pseudo);
            if (!pseudoStyle || !pseudoStyle.content || pseudoStyle.content === 'none' || pseudoStyle.content === 'normal') {
              continue;
            }
            if (/inset/i.test(pseudoStyle.boxShadow || '')) {
              hasPseudoInsetRim = true;
              break;
            }
          }
        }

        const hasBorder =
          (cornerSpec.bt + cornerSpec.brw + cornerSpec.bb + cornerSpec.blw) > 0 ||
          cornerSpec.hasInsetShadow ||
          hasPseudoInsetRim ||
          isFromPseudoElement;

        return {
          el: element,
          rect,
          ...cornerSpec,
          hasBorder,
          area: rect.width * rect.height,
        };
      } catch {
        // Игнорируем отсоединённый элемент, если DOM перестроился во время обхода
        return null;
      }
    };

    // Шаг 1: поднимаемся вверх по предкам от активного элемента
    let bestAncestorFrame = null;
    let currentElement = activeElement || stageRoot;
    let ascendDepth = 0;
    while (currentElement && ascendDepth < 12) {
      ascendDepth += 1;
      const frameHit = inspectCandidateFrame(currentElement);
      if (frameHit) {
        bestAncestorFrame = frameHit;
        if (frameHit.hasBorder) {
          break;
        }
      }
      if (currentElement.classList?.contains?.('agy-shell') || currentElement.classList?.contains?.('agy-inset-shell')) {
        break;
      }
      currentElement = currentElement.parentElement;
    }

    // Шаг 2: неглубокий BFS вниз от stageRoot (в новых версиях Antigravity рамка часто лежит на 1–3 уровня глубже)
    let bestDescendantFrame = null;
    const bfsQueue = [];
    const visitedNodes = new Set();

    if (stageRoot?.isConnected) {
      bfsQueue.push({ node: stageRoot, depth: 0 });
      visitedNodes.add(stageRoot);
    }
    if (activeElement?.isConnected && !visitedNodes.has(activeElement)) {
      bfsQueue.push({ node: activeElement, depth: 0 });
      visitedNodes.add(activeElement);
    }

    let inspectedCount = 0;
    while (bfsQueue.length > 0 && inspectedCount < 90) {
      const { node, depth } = bfsQueue.shift();
      inspectedCount += 1;
      const frameHit = inspectCandidateFrame(node);
      if (frameHit) {
        const isBetterFrame =
          !bestDescendantFrame ||
          (frameHit.hasBorder && !bestDescendantFrame.hasBorder) ||
          (frameHit.hasBorder === bestDescendantFrame.hasBorder && frameHit.area < bestDescendantFrame.area);
        if (isBetterFrame) {
          bestDescendantFrame = frameHit;
        }
      }
      if (depth >= 6 || !node.children) {
        continue;
      }
      for (let i = 0; i < node.children.length; i += 1) {
        const childElement = node.children[i];
        if (!childElement || visitedNodes.has(childElement)) {
          continue;
        }
        const testId = childElement.getAttribute?.('data-testid') || '';
        if (testId === 'autoscroll-viewport' || testId === 'agent-input-box') {
          continue;
        }
        if (
          childElement.hasAttribute?.('data-ag-cr-owned') ||
          childElement.classList?.contains?.('ag-cr-stage-host') ||
          childElement.classList?.contains?.('surface-composer-card')
        ) {
          continue;
        }
        visitedNodes.add(childElement);
        bfsQueue.push({ node: childElement, depth: depth + 1 });
      }
    }

    if (
      bestDescendantFrame &&
      (!bestAncestorFrame || bestDescendantFrame.hasBorder || bestDescendantFrame.area <= bestAncestorFrame.area)
    ) {
      return bestDescendantFrame;
    }
    if (bestAncestorFrame) {
      return bestAncestorFrame;
    }

    const fallbackSheet = (activeElement || stageRoot)?.closest?.('.agy-sheet, .agy-inset-shell');
    return fallbackSheet ? inspectCandidateFrame(fallbackSheet) : null;
  }

  /**
   * Считывает CSS-переменную `--card-radius` с ближайших контейнеров оболочки Antigravity.
   */
  function readCssCardRadius(element) {
    const probeElements = [
      element?.closest?.('.agy-inset-shell'),
      element?.closest?.('.agy-sheet'),
      element,
      document.documentElement,
    ];
    for (let i = 0; i < probeElements.length; i += 1) {
      const probeElement = probeElements[i];
      if (!probeElement || !probeElement.isConnected) {
        continue;
      }
      try {
        const radiusValue = parseFloat(getComputedStyle(probeElement).getPropertyValue('--card-radius'));
        if (Number.isFinite(radiusValue) && radiusValue >= 3 && radiusValue <= 32) {
          return radiusValue;
        }
      } catch {
        // Игнорируем ошибку чтения стиля на отсоединённом узле
      }
    }
    return 0;
  }

  /**
   * Восстанавливает React Fiber-узел по ранее сохранённому пути шагов (`child` / `sibling`).
   */
  function resolveCachedFiberByPath(startFiber, pathSteps) {
    let currentFiber = startFiber;
    for (let i = 0; i < pathSteps.length && currentFiber; i += 1) {
      currentFiber = pathSteps[i] === 'child' ? currentFiber.child : currentFiber.sibling;
    }
    return currentFiber || null;
  }

  /**
   * Находит живой Redux-стор Antigravity в дереве React Fiber (с кэшированием пути для O(depth) доступа).
   */
  function findReduxStore() {
    try {
      const rootElement = document.getElementById('root') || document.body?.firstElementChild;
      if (!rootElement) {
        cachedReduxStore = null;
        cachedReduxRoot = null;
        cachedReduxPath = null;
        return null;
      }

      const reactKey = Object.keys(rootElement).find(
        (key) => key.startsWith('__reactContainer') || key.startsWith('__reactFiber')
      );
      const startFiber = reactKey ? (rootElement[reactKey]?.current || rootElement[reactKey]) : null;
      if (!startFiber) {
        return null;
      }

      // Быстрый путь: проверяем кэшированный путь к Redux Provider
      if (cachedReduxStore && cachedReduxRoot === rootElement && cachedReduxPath) {
        const liveFiber = resolveCachedFiberByPath(startFiber, cachedReduxPath);
        const cachedStoreCandidate = liveFiber?.memoizedProps?.value?.store;
        if (
          cachedStoreCandidate &&
          typeof cachedStoreCandidate.getState === 'function' &&
          typeof cachedStoreCandidate.dispatch === 'function'
        ) {
          try {
            cachedStoreCandidate.getState();
            cachedReduxStore = cachedStoreCandidate;
            return cachedStoreCandidate;
          } catch {
            // Стор был пересоздан — переходим к полному поиску ниже
          }
        }
        cachedReduxStore = null;
        cachedReduxPath = null;
      }

      // Полный BFS-поиск Redux Provider в дереве React Fiber
      const searchQueue = [{ fiber: startFiber, pathSteps: [] }];
      let visitedCount = 0;
      while (searchQueue.length > 0 && visitedCount < MAX_REDUX_FIBER_VISITS) {
        const { fiber, pathSteps } = searchQueue.shift();
        visitedCount += 1;
        const contextValue = fiber?.memoizedProps?.value;
        if (
          contextValue &&
          typeof contextValue === 'object' &&
          contextValue.store &&
          typeof contextValue.store.getState === 'function' &&
          typeof contextValue.store.dispatch === 'function'
        ) {
          cachedReduxStore = contextValue.store;
          cachedReduxRoot = rootElement;
          cachedReduxPath = pathSteps;
          return contextValue.store;
        }
        if (fiber?.child) {
          searchQueue.push({ fiber: fiber.child, pathSteps: pathSteps.concat('child') });
        }
        if (fiber?.sibling) {
          searchQueue.push({ fiber: fiber.sibling, pathSteps: pathSteps.concat('sibling') });
        }
      }
    } catch {
      // При недоступности React-дерева безопасно возвращаем null
    }
    return null;
  }

  /**
   * Возвращает текущий снимок Redux-состояния Antigravity (или null).
   */
  function getReduxState() {
    try {
      return findReduxStore()?.getState?.() || null;
    } catch {
      // Игнорируем ошибки чтения состояния во время рендера React
      return null;
    }
  }

  /**
   * Определяет ID текущего открытого диалога (из DOM-атрибута, URL или Redux).
   * На стартовом экране Home возвращает пустую строку.
   */
  function getActiveConversationId() {
    const chatView = findVisibleChatRoot();
    if (!chatView && findVisibleHomeRoot()) {
      return '';
    }

    try {
      const attrCascadeId = chatView?.getAttribute?.('data-cascade-id');
      if (attrCascadeId && attrCascadeId.trim()) {
        return attrCascadeId.trim();
      }
    } catch {
      // Переходим к запасному чтению из URL
    }

    try {
      const urlMatch = String(location?.pathname || '').match(/\/c\/([0-9a-f-]{8,})/i);
      if (urlMatch && urlMatch[1]) {
        return urlMatch[1];
      }
    } catch {
      // Переходим к чтению из Redux
    }

    try {
      const reduxCascadeId = getReduxState()?.conversation?.convoState?.cascadeId;
      if (typeof reduxCascadeId === 'string' && reduxCascadeId.trim()) {
        return reduxCascadeId.trim();
      }
    } catch {
      // Redux мог быть ещё не инициализирован
    }

    return '';
  }

  /**
   * Возвращает словарь сводок по всем диалогам из Redux (для отслеживания горящих/завершённых чатов).
   */
  function getTrajectorySummaries() {
    const reduxState = getReduxState();
    if (!reduxState) {
      return null;
    }
    const primary = reduxState.trajectorySummaries?.summaries || null;
    const fallback = reduxState.cascadeTrajectorySummaries || null;
    if (!primary && !fallback) {
      return null;
    }
    return { primary, fallback };
  }

  /**
   * Проверяет, выполняется ли сейчас генерация/работа агента в указанном диалоге.
   */
  function isSummaryRunning(summary) {
    if (!summary || typeof summary !== 'object') {
      return false;
    }
    const status = summary.status;
    return Boolean(
      status === 2 ||
      /^(?:(?:CASCADE_(?:RUN_)?STATUS|RUN_STATE)_)?RUNNING$/i.test(String(status || '')) ||
      summary.notFullyIdle ||
      summary.fullyIdle === false ||
      summary.hasRunningSubagents === true ||
      summary.hasActiveChildren === true
    );
  }

  /**
   * Проверяет, ждёт ли диалог подтверждения или ввода со стороны пользователя.
   */
  function isSummaryWaiting(summary) {
    if (!summary || typeof summary !== 'object') {
      return false;
    }
    const statusText = String(summary.status || '');
    return Boolean(
      /WAIT|PENDING|APPROV|INPUT|QUESTION/i.test(statusText) ||
      summary.waitingForUser === true ||
      summary.needsUserInput === true ||
      summary.hasPendingApproval === true ||
      summary.pendingApproval === true ||
      summary.hasWaitingSteps === true
    );
  }

  /**
   * Нормализует склеенный текст из соседних `<span>` в селекторе модели
   * (например `"Gemini NeonСверхвысокий"` → `"Gemini Neon Сверхвысокий"`).
   */
  function normalizeModelLabelText(rawText) {
    return String(rawText || '')
      .replace(/([A-Za-z0-9])([\u0400-\u04FF])/g, '$1 $2')
      .replace(/([\u0400-\u04FF])([A-Za-z])/g, '$1 $2')
      .replace(/([a-z])([A-Z][a-z])/g, '$1 $2')
      .replace(/([a-z])(XHigh|XLow)(?=$|[^A-Za-z0-9])/g, '$1 $2')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Собирает текст из всех текстовых узлов элемента через пробел, чтобы соседние `<span>` не слипались.
   */
  function extractReadableElementText(element) {
    if (!element) {
      return '';
    }
    const textParts = [];
    const collectTextNodes = (node) => {
      if (!node) {
        return;
      }
      if (node.nodeType === 3) {
        const piece = String(node.nodeValue || '').trim();
        if (piece) {
          textParts.push(piece);
        }
        return;
      }
      if (node.nodeType === 1 && node.childNodes && node.childNodes.length > 0) {
        for (let i = 0; i < node.childNodes.length; i += 1) {
          collectTextNodes(node.childNodes[i]);
        }
      }
    };
    collectTextNodes(element);
    const joined = textParts.length > 0 ? textParts.join(' ') : String(element.textContent || '');
    return normalizeModelLabelText(joined);
  }

  /**
   * Приводит сырой код языка (`ru-RU`, `en-US` и т.п.) к поддерживаемому коду `'ru'` или `'en'`.
   */
  function normalizeLocaleCode(rawLocale) {
    const cleaned = String(rawLocale || '').trim().toLowerCase();
    if (/^ru(?:$|[-_])/.test(cleaned)) {
      return 'ru';
    }
    return 'en';
  }

  /**
   * Определяет активный язык интерфейса Antigravity (`'ru'` или `'en'`).
   * Приоритет: живые DOM-маркеры сайдбара/композера (надёжнее `<html lang="en">` в Electron)
   * → `document.documentElement.lang` / `document.body.lang` → `navigator.language`.
   */
  function detectHostLocale() {
    let ruScore = 0;
    let enScore = 0;

    try {
      const sidebarElement = findSidebar();
      if (sidebarElement) {
        const sidebarControls = sidebarElement.querySelectorAll('button, a, [role="button"], span, div');
        const scanLimit = Math.min(sidebarControls.length, 180);
        for (let i = 0; i < scanLimit; i += 1) {
          const element = sidebarControls[i];
          if (
            !element ||
            element.closest?.('[data-ag-cr-owned="1"], .ag-cr-sidebar-footer-host, .ag-cr-sidebar-page-nav, [data-testid="conversation-row-sidebar"]')
          ) {
            continue;
          }
          if (element.children && element.children.length > 2) {
            continue;
          }
          const text = String(element.textContent || '').trim();
          const ariaLabel = String(element.getAttribute?.('aria-label') || '').trim();
          const sample = text || ariaLabel;
          if (!sample || sample.length > 40) {
            continue;
          }
          if (RU_SIDEBAR_MARKER_RE.test(sample)) {
            ruScore += 1;
          } else if (EN_SIDEBAR_MARKER_RE.test(sample)) {
            enScore += 1;
          }
        }
      }

      if (ruScore === 0 && enScore === 0) {
        const composerInput = document.querySelector(
          '[data-testid="agent-input-box"] [data-placeholder], [data-testid="agent-input-box"] textarea, [data-testid="agent-input-box"] [contenteditable="true"], .surface-composer-card [data-placeholder]'
        );
        if (composerInput) {
          const hintText = [
            composerInput.getAttribute?.('data-placeholder'),
            composerInput.getAttribute?.('placeholder'),
            composerInput.getAttribute?.('aria-label'),
          ]
            .filter(Boolean)
            .join(' ');
          if (RU_COMPOSER_MARKER_RE.test(hintText)) {
            ruScore += 2;
          } else if (EN_COMPOSER_MARKER_RE.test(hintText)) {
            enScore += 2;
          }
        }
      }
    } catch {
      // Игнорируем временную ошибку обхода DOM при перестроении окна
    }

    if (ruScore > enScore) {
      return 'ru';
    }
    if (enScore > ruScore) {
      return 'en';
    }

    const docLang = String(document.documentElement?.lang || document.body?.lang || '').trim();
    if (docLang) {
      return normalizeLocaleCode(docLang);
    }

    const navLang = typeof navigator !== 'undefined' ? String(navigator.language || '') : '';
    if (navLang) {
      return normalizeLocaleCode(navLang);
    }

    return 'en';
  }

  /**
   * Возвращает текущую активную локаль интерфейса Antigravity (`'ru'` или `'en'`).
   */
  function getHostLocale() {
    return currentHostLocale;
  }

  /**
   * Перепроверяет активную локаль Antigravity и при смене уведомляет моды и UI настроек.
   */
  function refreshHostLocale() {
    const nextLocale = detectHostLocale();
    if (nextLocale === currentHostLocale) {
      return currentHostLocale;
    }
    const previousLocale = currentHostLocale;
    currentHostLocale = nextLocale;

    for (const listener of Array.from(localeListeners)) {
      try {
        listener(nextLocale, previousLocale);
      } catch {
        // Ошибка в подписчике локали одного мода не должна срывать остальных
      }
    }
    notifyStateListeners();
    return currentHostLocale;
  }

  /**
   * Подписывает колбэк на смену активного языка интерфейса Antigravity.
   */
  function subscribeHostLocale(listener) {
    if (typeof listener !== 'function') {
      return () => {};
    }
    localeListeners.add(listener);
    return () => localeListeners.delete(listener);
  }

  /**
   * Возвращает локализованную строку по активному языку Antigravity.
   * Поддерживает вызов `t({ ru: '...', en: '...' }, params)` или `t('Русский', 'English')`.
   */
  function translateByLocale(translationsOrRu, paramsOrEn) {
    let rawText = '';
    let interpolationParams = null;

    if (typeof translationsOrRu === 'string') {
      rawText = currentHostLocale === 'ru'
        ? translationsOrRu
        : (typeof paramsOrEn === 'string' ? paramsOrEn : translationsOrRu);
    } else if (translationsOrRu && typeof translationsOrRu === 'object') {
      rawText = String(
        translationsOrRu[currentHostLocale] ??
          translationsOrRu.en ??
          translationsOrRu.ru ??
          ''
      );
      if (paramsOrEn && typeof paramsOrEn === 'object') {
        interpolationParams = paramsOrEn;
      }
    }

    if (!interpolationParams) {
      return rawText;
    }
    return rawText.replace(/\{([a-z0-9_]+)\}/gi, (_match, key) =>
      Object.prototype.hasOwnProperty.call(interpolationParams, key) ? String(interpolationParams[key]) : `{${key}}`
    );
  }

  /**
   * Считывает текст активного селектора модели в главном чате (например «Gemini Neon Сверхвысокий»).
   */
  function getActiveModelLabel() {
    const triggers = document.querySelectorAll('[data-testid="model-selector-trigger"]');
    for (let i = 0; i < triggers.length; i += 1) {
      const trigger = triggers[i];
      if (!isSecondaryPaneNode(trigger) && isVisuallyVisible(trigger, 30, 14)) {
        const labelText = extractReadableElementText(trigger);
        if (labelText) {
          return labelText;
        }
      }
    }
    return '';
  }

  /**
   * Проверяет системную настройку доступности «Уменьшить движение» (`prefers-reduced-motion`).
   */
  function isMotionReduced() {
    try {
      return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
    } catch {
      return false;
    }
  }

  /**
   * Определяет текущую цветовую схему окна Antigravity (`'light'` или `'dark'`).
   */
  function getColorScheme() {
    try {
      const rootStyle = getComputedStyle(document.documentElement);
      const schemeValue = rootStyle.colorScheme || '';
      if (/light/i.test(schemeValue) && !/dark/i.test(schemeValue)) {
        return 'light';
      }
      if (
        document.body?.classList?.contains?.('theme-light') ||
        document.body?.classList?.contains?.('light-theme')
      ) {
        return 'light';
      }
      const backgroundColor = getComputedStyle(document.body || document.documentElement).backgroundColor || '';
      const rgbMatch = backgroundColor.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
      if (rgbMatch) {
        const luminance = 0.2126 * Number(rgbMatch[1]) + 0.7152 * Number(rgbMatch[2]) + 0.0722 * Number(rgbMatch[3]);
        if (luminance > 145) {
          return 'light';
        }
      }
    } catch {
      // По умолчанию считаем тему тёмной
    }
    return 'dark';
  }

  // ==========================================================================
  // 4. Трекер конфликтов в рантайме (слоты + общие DOM-элементы)
  // ==========================================================================

  function registerRuntimeClaim(modId, claimKey) {
    const cleanKey = String(claimKey || '').trim();
    if (!cleanKey) {
      return;
    }
    if (!runtimeClaims.has(cleanKey)) {
      runtimeClaims.set(cleanKey, new Set());
    }
    runtimeClaims.get(cleanKey).add(modId);
  }

  function unregisterRuntimeClaim(modId, claimKey) {
    const owners = runtimeClaims.get(claimKey);
    if (!owners) {
      return;
    }
    owners.delete(modId);
    if (owners.size === 0) {
      runtimeClaims.delete(claimKey);
    }
  }

  /**
   * Обновляет диагностический атрибут `data-ag-cr-owners` на декорированном DOM-узле.
   */
  function syncDomDecorationAttribute(entry) {
    try {
      if (!entry.el.isConnected) {
        return;
      }
      if (entry.mods.size === 0) {
        entry.el.removeAttribute('data-ag-cr-owners');
      } else {
        entry.el.setAttribute('data-ag-cr-owners', Array.from(entry.mods).join(','));
      }
    } catch {
      // Узел мог стать недоступным для изменения атрибутов
    }
  }

  /**
   * Помечает DOM-элемент как декорированный указанным модом и возвращает функцию снятия пометки.
   */
  function decorateDomNode(modId, element, tag) {
    if (!element || !element.nodeType) {
      return () => {};
    }

    let nodeId = domNodeIds.get(element);
    if (!nodeId) {
      nodeId = nextDomNodeId;
      nextDomNodeId += 1;
      domNodeIds.set(element, nodeId);
    }

    const decorationKey = `${tag}::${nodeId}`;
    let entry = domDecorations.get(decorationKey);
    if (!entry) {
      entry = { el: element, tag: String(tag || 'dom'), mods: new Set() };
      domDecorations.set(decorationKey, entry);
    }
    entry.mods.add(modId);
    syncDomDecorationAttribute(entry);

    return () => {
      const currentEntry = domDecorations.get(decorationKey);
      if (!currentEntry) {
        return;
      }
      currentEntry.mods.delete(modId);
      if (currentEntry.mods.size === 0) {
        domDecorations.delete(decorationKey);
      }
      syncDomDecorationAttribute(currentEntry);
    };
  }

  /**
   * Очищает записи о декорациях для DOM-элементов, которые React уже удалил со страницы.
   */
  function pruneDetachedDomDecorations() {
    if (domDecorations.size === 0) {
      return;
    }
    for (const [key, entry] of domDecorations.entries()) {
      if (!entry?.el?.isConnected) {
        domDecorations.delete(key);
      }
    }
  }

  /**
   * Снимает все runtime-claims и DOM-декорации, принадлежащие выгружаемому моду.
   */
  function clearRuntimeClaimsForMod(modId) {
    for (const [key, owners] of Array.from(runtimeClaims.entries())) {
      owners.delete(modId);
      if (owners.size === 0) {
        runtimeClaims.delete(key);
      }
    }

    for (const [key, entry] of Array.from(domDecorations.entries())) {
      if (!entry.mods.has(modId)) {
        continue;
      }
      entry.mods.delete(modId);
      if (entry.mods.size === 0) {
        domDecorations.delete(key);
      }
      syncDomDecorationAttribute(entry);
    }
  }

  /**
   * Объединяет статические конфликты (от Node-хоста) и живые конфликты рантайма по каждому моду.
   */
  function getConflictsByMod() {
    const conflictsByMod = {};
    const mods = currentSnapshot?.mods || [];
    const modNameById = new Map();

    for (const mod of mods) {
      modNameById.set(mod.id, mod.manifest?.name || mod.id);
      conflictsByMod[mod.id] = [];
    }

    const pushUniqueConflict = (modId, withModId, kind, targets) => {
      if (!conflictsByMod[modId] || modId === withModId || !targets.length) {
        return;
      }
      const existing = conflictsByMod[modId].find(
        (conflict) => conflict.withModId === withModId && conflict.kind === kind
      );
      if (existing) {
        for (const target of targets) {
          if (!existing.targets.includes(target)) {
            existing.targets.push(target);
          }
        }
        return;
      }
      conflictsByMod[modId].push({
        withModId,
        withModName: modNameById.get(withModId) || withModId,
        kind,
        targets: [...targets],
      });
    };

    // 1. Статические конфликты из манифестов и CSS (приходят от хоста)
    const staticConflicts = currentSnapshot?.staticConflicts || {};
    for (const [modId, conflictList] of Object.entries(staticConflicts)) {
      if (!Array.isArray(conflictList)) {
        continue;
      }
      for (const item of conflictList) {
        pushUniqueConflict(modId, item.withModId, item.kind, item.targets || []);
      }
    }

    // 2. Конфликты эксклюзивных runtime-слотов
    for (const [claimKey, ownerSet] of runtimeClaims.entries()) {
      if (ownerSet.size < 2) {
        continue;
      }
      const owners = Array.from(ownerSet);
      for (let i = 0; i < owners.length; i += 1) {
        for (let j = i + 1; j < owners.length; j += 1) {
          pushUniqueConflict(owners[i], owners[j], 'runtime-slot', [claimKey]);
          pushUniqueConflict(owners[j], owners[i], 'runtime-slot', [claimKey]);
        }
      }
    }

    // 3. Конфликты на одном и том же живом DOM-элементе
    for (const entry of domDecorations.values()) {
      if (!entry.el.isConnected || entry.mods.size < 2) {
        continue;
      }
      const owners = Array.from(entry.mods);
      for (let i = 0; i < owners.length; i += 1) {
        for (let j = i + 1; j < owners.length; j += 1) {
          pushUniqueConflict(owners[i], owners[j], 'dom-element', [entry.tag]);
          pushUniqueConflict(owners[j], owners[i], 'dom-element', [entry.tag]);
        }
      }
    }

    return conflictsByMod;
  }

  // ==========================================================================
  // 5. UI-слоты сайдбара (нижний футер + полноэкранные страницы модов)
  // ==========================================================================

  /**
   * Поддерживает контейнер нижних виджетов сайдбара (например Quota Dock) прямо над кнопкой Settings.
   */
  function syncSidebarFooterSlot() {
    if (sidebarFooters.size === 0) {
      if (sidebarFooterContainer) {
        try {
          sidebarFooterContainer.remove();
        } catch {
          // Контейнер мог быть уже удалён при перерисовке сайдбара
        }
        sidebarFooterContainer = null;
      }
      return;
    }

    const sidebarElement = findSidebar();
    const settingsSlot = sidebarElement ? findSidebarSettingsSlot(sidebarElement) : null;
    if (!settingsSlot || !settingsSlot.parent || !settingsSlot.before || !settingsSlot.before.isConnected) {
      return;
    }

    if (!sidebarFooterContainer) {
      sidebarFooterContainer = document.createElement('div');
      sidebarFooterContainer.className = 'ag-cr-sidebar-footer-host';
      sidebarFooterContainer.setAttribute('data-ag-cr-owned', '1');
    }

    const needsReinsert =
      sidebarFooterContainer.parentElement !== settingsSlot.parent ||
      sidebarFooterContainer.nextElementSibling !== settingsSlot.before;
    if (needsReinsert) {
      settingsSlot.parent.insertBefore(sidebarFooterContainer, settingsSlot.before);
    }

    const orderedFooters = Array.from(sidebarFooters.values()).sort(
      (firstItem, secondItem) => (firstItem.order - secondItem.order) || firstItem.id.localeCompare(secondItem.id)
    );

    for (let i = 0; i < orderedFooters.length; i += 1) {
      const footerItem = orderedFooters[i];
      if (!footerItem.el) {
        footerItem.el = document.createElement('div');
        footerItem.el.className = 'ag-cr-sidebar-footer-item';
        footerItem.el.setAttribute('data-ag-cr-mod', footerItem.modId);
        footerItem.el.setAttribute('data-ag-cr-slot', footerItem.id);
        try {
          const maybeDispose = footerItem.mount(footerItem.el);
          if (typeof maybeDispose === 'function') {
            footerItem.dispose = maybeDispose;
          }
        } catch (err) {
          recordModError(footerItem.modId, err);
        }
      }
      if (sidebarFooterContainer.children[i] !== footerItem.el) {
        sidebarFooterContainer.insertBefore(footerItem.el, sidebarFooterContainer.children[i] || null);
      }
    }
  }

  /**
   * Закрывает открытую полноэкранную страницу мода и возвращает подсветку нативным пунктам сайдбара.
   */
  function closeActiveSidebarPage() {
    if (activeSidebarPageDispose) {
      try {
        activeSidebarPageDispose();
      } catch {
        // Ошибка очистки закрываемой страницы не должна мешать закрытию
      }
      activeSidebarPageDispose = null;
    }

    if (activeSidebarPageHost) {
      try {
        activeSidebarPageHost.remove();
      } catch {
        // Контейнер мог быть уже отсоединён
      }
      activeSidebarPageHost = null;
    }

    activeSidebarPageKey = '';
    for (const page of sidebarPages.values()) {
      page.navBtn?.classList?.remove?.('is-active');
    }

    const sidebarElement = findSidebar();
    if (sidebarElement) {
      try {
        sidebarElement.removeAttribute('data-ag-cr-page-open');
        sidebarElement.querySelectorAll('[data-ag-cr-sb-muted-active="1"]').forEach((element) => {
          element.removeAttribute('data-ag-cr-sb-muted-active');
        });
      } catch {
        // Сайдбар мог быть скрыт в узком окне
      }
    }
  }

  /**
   * Извлекает толщину внутренней кромки из вычисленного `box-shadow` вида
   * `rgba(...) 0px 0px 0px 0.5px inset` (нативный приём обводки листа Antigravity).
   */
  function extractInsetRimWidth(boxShadowValue) {
    if (!boxShadowValue || boxShadowValue === 'none' || !/inset/i.test(boxShadowValue)) {
      return '';
    }
    const insetMatch = boxShadowValue.match(
      /0(?:px)?\s+0(?:px)?\s+0(?:px)?\s+([0-9]+(?:\.[0-9]+)?px)\s+inset/i
    );
    if (!insetMatch) {
      return '';
    }
    const numericWidth = parseFloat(insetMatch[1]);
    if (!Number.isFinite(numericWidth) || numericWidth <= 0 || numericWidth > 3) {
      return '';
    }
    return `${numericWidth}px`;
  }

  /**
   * Считывает только толщину рамки листа Antigravity (сначала `inset box-shadow` на `::after`/`::before`,
   * затем обычный `border-width`), НЕ замораживая вычисленные цвета темы.
   */
  function readFrameStroke(frameElement) {
    if (!frameElement || !frameElement.isConnected) {
      return { rimWidth: '' };
    }

    const pseudoTargets = ['::after', '::before', null];
    for (let i = 0; i < pseudoTargets.length; i += 1) {
      const pseudo = pseudoTargets[i];
      try {
        const computedStyle = pseudo ? getComputedStyle(frameElement, pseudo) : getComputedStyle(frameElement);
        if (!computedStyle) {
          continue;
        }
        if (pseudo && (!computedStyle.content || computedStyle.content === 'none' || computedStyle.content === 'normal')) {
          continue;
        }

        const insetRimWidth = extractInsetRimWidth(computedStyle.boxShadow);
        if (insetRimWidth) {
          return { rimWidth: insetRimWidth };
        }

        const topBorderWidth = parseFloat(computedStyle.borderTopWidth) || 0;
        const leftBorderWidth = parseFloat(computedStyle.borderLeftWidth) || 0;

        if (topBorderWidth > 0 && computedStyle.borderTopStyle !== 'none' && isVisibleCssColor(computedStyle.borderTopColor)) {
          return { rimWidth: computedStyle.borderTopWidth };
        }
        if (leftBorderWidth > 0 && computedStyle.borderLeftStyle !== 'none' && isVisibleCssColor(computedStyle.borderLeftColor)) {
          return { rimWidth: computedStyle.borderLeftWidth };
        }
      } catch {
        // Игнорируем ошибку чтения стиля псевдоэлемента
      }
    }
    return { rimWidth: '' };
  }

  /**
   * Измеряет высоту верхней панели заголовка окна и отступы/скругление листа Antigravity,
   * чтобы полноэкранные страницы модов (Accounts, Tokens) визуально сливались с родным интерфейсом.
   */
  function measureSidebarPageChrome(activeView, stageRoot) {
    const cachedChrome = cachedSidebarPageChrome;
    const fallbackChrome = {
      top: cachedChrome?.top ?? 40,
      right: cachedChrome?.right ?? 0,
      bottom: cachedChrome?.bottom ?? 0,
      left: cachedChrome?.left ?? 0,
      radius: cachedChrome?.radius ?? 12,
      rimWidth: cachedChrome?.rimWidth || '0.5px',
      isTopOfWindow: true,
      framed: true,
    };

    if (!stageRoot || !stageRoot.isConnected) {
      return fallbackChrome;
    }

    try {
      const rootRect = stageRoot.getBoundingClientRect?.();
      if (!rootRect || rootRect.width < 120 || rootRect.height < 120) {
        return fallbackChrome;
      }

      const isTopOfWindow = rootRect.top <= 20;
      const sheetFrame = findRoundedSheetFrame(activeView, stageRoot, rootRect);
      const rawRadius = Math.round(sheetFrame?.maxR || readCssCardRadius(stageRoot) || cachedChrome?.radius || 12);
      const radius = Math.max(10, Math.min(24, rawRadius));

      // Если stageRoot уже начинается ниже нативного titlebar (например внутренний .agy-sheet),
      // внешний нативный лист уже сам рисует верхний отступ, скругление и тонкую границу.
      if (!isTopOfWindow) {
        return {
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          radius,
          rimWidth: '',
          isTopOfWindow: false,
          framed: false,
        };
      }

      let topInset = 0;
      let rightInset = cachedChrome?.right ?? 0;
      let bottomInset = cachedChrome?.bottom ?? 0;
      let leftInset = cachedChrome?.left ?? 0;
      let rimWidth = cachedChrome?.rimWidth || '0.5px';
      let wasMeasuredFromFrame = false;

      if (sheetFrame && sheetFrame.rect) {
        const frameTopGap = Math.round(sheetFrame.rect.top - rootRect.top);
        const frameLeftGap = Math.round(sheetFrame.rect.left - rootRect.left);
        const frameRightGap = Math.round(rootRect.right - sheetFrame.rect.right);
        const frameBottomGap = Math.round(rootRect.bottom - sheetFrame.rect.bottom);

        if (frameTopGap >= 20 && frameTopGap <= 84) {
          topInset = frameTopGap;
          wasMeasuredFromFrame = true;
        }
        if (frameLeftGap >= 0 && frameLeftGap <= 24) {
          leftInset = frameLeftGap;
        }
        if (frameRightGap >= 0 && frameRightGap <= 24) {
          rightInset = frameRightGap;
        }
        if (frameBottomGap >= 0 && frameBottomGap <= 24) {
          bottomInset = frameBottomGap;
        }

        const stroke = readFrameStroke(sheetFrame.el);
        if (stroke.rimWidth) {
          rimWidth = stroke.rimWidth;
        }
      }

      // Запасной замер по верхнему тулбару, если лист не дал явного верхнего отступа
      if (topInset < 20) {
        const toolbarElement =
          stageRoot.querySelector?.('[data-testid="pane-titlebar-toolbar"], [data-testid="title-menu-bar"]') ||
          document.querySelector?.('[data-testid="pane-titlebar-toolbar"]');
        if (toolbarElement && toolbarElement.isConnected) {
          const toolbarRect = toolbarElement.getBoundingClientRect?.();
          const isPlausibleToolbar =
            toolbarRect &&
            toolbarRect.height >= 28 &&
            toolbarRect.height <= 64 &&
            toolbarRect.bottom > rootRect.top + 16 &&
            toolbarRect.bottom - rootRect.top <= 72;
          if (isPlausibleToolbar) {
            let barBottom = toolbarRect.bottom;
            const toolbarParent = toolbarElement.parentElement;
            if (toolbarParent && toolbarParent !== stageRoot) {
              const parentRect = toolbarParent.getBoundingClientRect?.();
              const isWrapperBar =
                parentRect &&
                parentRect.height >= toolbarRect.height &&
                parentRect.height <= 68 &&
                parentRect.top >= rootRect.top - 4 &&
                parentRect.bottom >= barBottom;
              if (isWrapperBar) {
                barBottom = parentRect.bottom;
              }
            }
            topInset = Math.max(topInset, Math.round(barBottom - rootRect.top));
          }
        }
      }

      // Запасной замер по положению первой кнопки навигации в левом сайдбаре
      if (topInset < 20) {
        const sidebarElement = findSidebar();
        const firstNavButton = sidebarElement?.querySelector?.(
          '[data-testid="new-conversation-button"], [data-testid="automations-button"], [data-testid="plugins-button"]'
        );
        if (sidebarElement && firstNavButton) {
          const sidebarRect = sidebarElement.getBoundingClientRect?.();
          const firstNavRect = firstNavButton.getBoundingClientRect?.();
          if (sidebarRect && firstNavRect) {
            const topGap = Math.round(firstNavRect.top - sidebarRect.top);
            if (topGap >= 34 && topGap <= 60) {
              topInset = topGap;
            }
          }
        }
      }

      if (topInset < 20) {
        topInset = cachedChrome?.top >= 20 ? cachedChrome.top : 40;
      }

      const measuredChrome = {
        top: topInset,
        right: rightInset,
        bottom: bottomInset,
        left: leftInset,
        radius,
        rimWidth,
        isTopOfWindow: true,
        framed: true,
      };

      if (wasMeasuredFromFrame || !cachedSidebarPageChrome) {
        cachedSidebarPageChrome = { ...measuredChrome };
      }
      return measuredChrome;
    } catch {
      return fallbackChrome;
    }
  }

  /**
   * Записывает измеренные CSS-переменные отступов и скруглений на хост полноэкранной страницы мода.
   */
  function applySidebarPageChrome(hostElement, chrome) {
    if (!hostElement || !chrome) {
      return;
    }
    hostElement.setAttribute('data-ag-cr-page-drag', chrome.isTopOfWindow ? '1' : '0');
    hostElement.setAttribute('data-ag-cr-page-framed', chrome.framed ? '1' : '0');
    hostElement.style.setProperty('--ag-cr-page-inset-top', `${chrome.top}px`);
    hostElement.style.setProperty('--ag-cr-page-inset-right', `${chrome.right}px`);
    hostElement.style.setProperty('--ag-cr-page-inset-bottom', `${chrome.bottom}px`);
    hostElement.style.setProperty('--ag-cr-page-inset-left', `${chrome.left}px`);
    hostElement.style.setProperty('--ag-cr-page-radius', `${chrome.radius}px`);

    if (chrome.rimWidth) {
      hostElement.style.setProperty('--ag-cr-page-rim-w', chrome.rimWidth);
    } else {
      hostElement.style.removeProperty('--ag-cr-page-rim-w');
    }

    if (!chrome.framed) {
      hostElement.style.borderRadius = `${chrome.radius}px`;
    } else {
      hostElement.style.removeProperty('border-radius');
    }
  }

  /**
   * Находит правую рабочую область для монтирования полноэкранной страницы мода.
   */
  function resolveSidebarPageStageRoot(activeView) {
    const persistentRoot = findPersistentStageRoot(activeView);
    if (persistentRoot) {
      return persistentRoot;
    }

    const sidebarSplit = document.querySelector('[data-testid="sidebar-split"]');
    if (!sidebarSplit || !sidebarSplit.children) {
      return null;
    }

    let widestRightPane = null;
    let widestWidth = 0;
    for (let i = 1; i < sidebarSplit.children.length; i += 1) {
      const childElement = sidebarSplit.children[i];
      const childRect = childElement?.getBoundingClientRect?.();
      if (childRect && childRect.width >= 200 && childRect.width > widestWidth) {
        widestWidth = childRect.width;
        widestRightPane = childElement;
      }
    }

    return widestRightPane?.querySelector?.('.agy-sheet') || widestRightPane || null;
  }

  /**
   * Временно приглушает активную подсветку нативных кнопок в сайдбаре, чтобы не было двойного выделения.
   */
  function muteNativeActiveSidebarItems(sidebarElement) {
    if (!sidebarElement) {
      return;
    }
    try {
      sidebarElement.setAttribute('data-ag-cr-page-open', '1');
      sidebarElement.querySelectorAll('button, a, [role="button"]').forEach((buttonElement) => {
        if (buttonElement.closest?.('[data-ag-cr-owned="1"]')) {
          return;
        }
        const backgroundColor = getComputedStyle(buttonElement).backgroundColor || '';
        if (isVisibleCssColor(backgroundColor)) {
          buttonElement.setAttribute('data-ag-cr-sb-muted-active', '1');
        }
      });
    } catch {
      // Игнорируем ошибки чтения стилей при быстрой смене DOM
    }
  }

  /**
   * Открывает зарегистрированную полноэкранную страницу мода поверх правой рабочей области.
   */
  function openSidebarPage(pageKey) {
    const pageRecord = sidebarPages.get(pageKey);
    if (!pageRecord) {
      return;
    }
    if (activeSidebarPageKey === pageKey && activeSidebarPageHost?.isConnected) {
      return;
    }
    closeActiveSidebarPage();

    const activeView = findVisibleChatRoot() || findVisibleHomeRoot();
    const stageRoot = resolveSidebarPageStageRoot(activeView);
    if (!stageRoot) {
      return;
    }

    try {
      if (getComputedStyle(stageRoot).position === 'static') {
        stageRoot.style.position = 'relative';
      }
    } catch {
      // Игнорируем ошибку вычисления стилей
    }

    const chrome = measureSidebarPageChrome(activeView, stageRoot);
    const hostElement = document.createElement('div');
    hostElement.className = 'ag-cr-sidebar-page-host';
    hostElement.setAttribute('data-ag-cr-owned', '1');
    hostElement.setAttribute('data-ag-cr-page', pageRecord.id);
    applySidebarPageChrome(hostElement, chrome);

    const topSpacer = document.createElement('div');
    topSpacer.className = 'ag-cr-sidebar-page-spacer';
    topSpacer.setAttribute('data-ag-cr-owned', '1');

    const bodyElement = document.createElement('div');
    bodyElement.className = 'ag-cr-sidebar-page-body';
    bodyElement.setAttribute('data-ag-cr-owned', '1');

    const mountElement = document.createElement('div');
    mountElement.className = 'ag-cr-sidebar-page-mount';
    mountElement.setAttribute('data-ag-cr-owned', '1');
    bodyElement.appendChild(mountElement);

    hostElement.append(topSpacer, bodyElement);
    stageRoot.appendChild(hostElement);

    activeSidebarPageKey = pageKey;
    activeSidebarPageHost = hostElement;
    pageRecord.navBtn?.classList?.add?.('is-active');
    muteNativeActiveSidebarItems(findSidebar());

    try {
      const cleanupFn = pageRecord.render(mountElement, { close: closeActiveSidebarPage });
      if (typeof cleanupFn === 'function') {
        activeSidebarPageDispose = cleanupFn;
      }
    } catch (err) {
      recordModError(pageRecord.modId, err);
    }
  }

  /**
   * Измеряет точное положение и типографику первой текстовой ноды внутри эталонной кнопки.
   */
  function measureButtonTextMetrics(referenceButton) {
    let textLeft = null;
    let textOwnerElement = referenceButton;
    try {
      const treeWalker = document.createTreeWalker(referenceButton, NodeFilter.SHOW_TEXT);
      let textNode = treeWalker.nextNode();
      while (textNode) {
        if (textNode.nodeValue && textNode.nodeValue.trim()) {
          const textRange = document.createRange();
          textRange.selectNodeContents(textNode);
          const textRect = textRange.getBoundingClientRect();
          if (textRect && textRect.width > 0) {
            textLeft = textRect.left;
            textOwnerElement = textNode.parentElement || referenceButton;
            break;
          }
        }
        textNode = treeWalker.nextNode();
      }
    } catch {
      // Если TreeWalker недоступен, используем саму кнопку
    }
    return { textLeft, textOwnerElement };
  }

  /**
   * Синхронизирует размеры, отступы и шрифт наших кнопок страниц в сайдбаре с нативной кнопкой `Plugins`.
   * Копирует ТОЛЬКО геометрию и типографику — цвета всегда остаются живыми через CSS-токены темы.
   */
  function styleSidebarPageNavToNative(referenceButton) {
    if (!sidebarPageNavContainer || !referenceButton) {
      return;
    }
    try {
      const refRect = referenceButton.getBoundingClientRect();
      const navRect = sidebarPageNavContainer.getBoundingClientRect();
      if (refRect.width < 100 || navRect.width < 100) {
        return;
      }

      const geometrySignature = [
        Math.round(refRect.left),
        Math.round(refRect.right),
        Math.round(refRect.height),
        Math.round(navRect.left),
        Math.round(navRect.right),
      ].join('|');
      if (geometrySignature === lastSidebarNavStyleSig) {
        return;
      }
      lastSidebarNavStyleSig = geometrySignature;

      const buttonStyle = getComputedStyle(referenceButton);
      const rawInsetLeft = Math.round(refRect.left - navRect.left);
      const rawInsetRight = Math.round(navRect.right - refRect.right);
      const insetLeft = rawInsetLeft >= 0 && rawInsetLeft <= 40 ? rawInsetLeft : 0;
      const insetRight = rawInsetRight >= 0 && rawInsetRight <= 40 ? rawInsetRight : 0;
      sidebarPageNavContainer.style.paddingLeft = `${insetLeft}px`;
      sidebarPageNavContainer.style.paddingRight = `${insetRight}px`;

      const iconSvg = referenceButton.querySelector('svg');
      const iconRect = iconSvg ? iconSvg.getBoundingClientRect() : null;
      const { textLeft, textOwnerElement } = measureButtonTextMetrics(referenceButton);
      const textStyle = getComputedStyle(textOwnerElement);

      const paddingLeft = iconRect
        ? Math.max(0, Math.min(28, Math.round(iconRect.left - refRect.left)))
        : (parseFloat(buttonStyle.paddingLeft) || 8);
      const paddingRight = Math.max(0, Math.min(28, Math.round(parseFloat(buttonStyle.paddingRight) || paddingLeft)));
      const iconSize = iconRect && iconRect.width >= 11 && iconRect.width <= 22 ? Math.round(iconRect.width) : 16;
      const iconGap = iconRect && textLeft !== null && textLeft > iconRect.right
        ? Math.max(4, Math.min(18, Math.round(textLeft - iconRect.right)))
        : (parseFloat(buttonStyle.columnGap || buttonStyle.gap) || 8);
      const borderRadius = parseFloat(buttonStyle.borderRadius) > 0 ? buttonStyle.borderRadius : '8px';

      sidebarPageNavContainer.style.setProperty('--ag-cr-sb-pad-l', `${paddingLeft}px`);
      sidebarPageNavContainer.style.setProperty('--ag-cr-sb-pad-r', `${paddingRight}px`);
      sidebarPageNavContainer.style.setProperty('--ag-cr-sb-pad-t', buttonStyle.paddingTop || '6px');
      sidebarPageNavContainer.style.setProperty('--ag-cr-sb-pad-b', buttonStyle.paddingBottom || '6px');
      sidebarPageNavContainer.style.setProperty('--ag-cr-sb-h', `${Math.round(refRect.height)}px`);
      sidebarPageNavContainer.style.setProperty('--ag-cr-sb-radius', borderRadius);
      sidebarPageNavContainer.style.setProperty('--ag-cr-sb-size', textStyle.fontSize || buttonStyle.fontSize || '14px');
      sidebarPageNavContainer.style.setProperty('--ag-cr-sb-weight', textStyle.fontWeight || buttonStyle.fontWeight || '400');
      sidebarPageNavContainer.style.setProperty('--ag-cr-sb-lh', textStyle.lineHeight || buttonStyle.lineHeight || '1.35');
      sidebarPageNavContainer.style.setProperty('--ag-cr-sb-icon-size', `${iconSize}px`);
      sidebarPageNavContainer.style.setProperty('--ag-cr-sb-icon-gap', `${iconGap}px`);
    } catch {
      // Игнорируем временную ошибку измерения при сворачивании сайдбара
    }
  }

  /**
   * Находит якорную кнопку в верхней части сайдбара (Plugins / Automations / New Conversation)
   * и эталонную кнопку для копирования типографики.
   */
  function findSidebarNavAnchors(sidebarElement) {
    const visibleOrNull = (element) => (element && isVisuallyVisible(element, 40, 18) ? element : null);

    let pluginsBtn = visibleOrNull(sidebarElement.querySelector('[data-testid="plugins-button"]'));
    let automationsBtn = visibleOrNull(sidebarElement.querySelector('[data-testid="automations-button"]'));
    let newConvoBtn = visibleOrNull(sidebarElement.querySelector('[data-testid="new-conversation-button"]'));
    let settingsRefBtn = visibleOrNull(sidebarElement.querySelector('[data-testid="settings-button"]'));

    if (!pluginsBtn || !automationsBtn || !newConvoBtn || !settingsRefBtn) {
      const buttons = sidebarElement.querySelectorAll('button, a, [role="button"]');
      for (let i = 0; i < buttons.length; i += 1) {
        const element = buttons[i];
        if (!element || element.closest?.('.ag-cr-sidebar-page-nav') || element.closest?.('.ag-cr-sidebar-footer-host')) {
          continue;
        }
        if (!isVisuallyVisible(element, 40, 18)) {
          continue;
        }
        const labelText = String(element.textContent || '').trim();
        if (!pluginsBtn && PLUGINS_LABEL_RE.test(labelText)) {
          pluginsBtn = element;
        } else if (!automationsBtn && AUTOMATIONS_LABEL_RE.test(labelText)) {
          automationsBtn = element;
        } else if (!newConvoBtn && NEW_CONVO_LABEL_RE.test(labelText)) {
          newConvoBtn = element;
        } else if (!settingsRefBtn && SETTINGS_LABEL_RE.test(labelText)) {
          settingsRefBtn = element;
        }
      }
    }

    const anchorBtn = pluginsBtn || automationsBtn || newConvoBtn;
    const styleRefBtn = pluginsBtn || automationsBtn || settingsRefBtn || anchorBtn;
    return { anchorBtn, styleRefBtn };
  }

  /**
   * Гарантирует однократную привязку клика по нативным пунктам сайдбара для автозакрытия страниц модов.
   */
  function ensureSidebarNavDismissListener() {
    if (sidebarNavClickHandler) {
      return;
    }
    sidebarNavClickHandler = (event) => {
      if (!activeSidebarPageKey) {
        return;
      }
      const target = event.target;
      if (!target || target.closest?.('.ag-cr-sidebar-page-nav') || target.closest?.('.ag-cr-sidebar-page-host')) {
        return;
      }
      const clickedNativeNav = target.closest?.(
        '[data-testid="sidebar-split"] > :first-child button, [data-testid="sidebar-split"] > :first-child a, [data-testid="conversation-row-sidebar"]'
      );
      if (!clickedNativeNav) {
        return;
      }
      // Не закрываем страницу при клике по Settings или Quota Dock, чтобы настройки можно было крутить вживую
      if (clickedNativeNav.closest?.('.ag-cr-sidebar-footer-host')) {
        return;
      }
      const clickedLabel = String(clickedNativeNav.textContent || clickedNativeNav.getAttribute?.('aria-label') || '').trim();
      if (SETTINGS_LABEL_RE.test(clickedLabel)) {
        return;
      }
      closeActiveSidebarPage();
    };
    document.addEventListener('click', sidebarNavClickHandler, true);
  }

  /**
   * Монтирует и синхронизирует список кнопок полноэкранных страниц модов под пунктом `Plugins`.
   */
  function syncSidebarPagesSlot() {
    if (sidebarPages.size === 0) {
      closeActiveSidebarPage();
      if (sidebarPageNavContainer) {
        try {
          sidebarPageNavContainer.remove();
        } catch {
          // Контейнер мог быть уже удалён
        }
        sidebarPageNavContainer = null;
      }
      return;
    }

    const sidebarElement = findSidebar();
    if (!sidebarElement) {
      return;
    }
    ensureSidebarNavDismissListener();

    const { anchorBtn, styleRefBtn } = findSidebarNavAnchors(sidebarElement);
    if (!anchorBtn || !anchorBtn.parentElement) {
      return;
    }

    // Выходим из горизонтальной flex-обёртки кнопки, чтобы блок страниц вставлялся вертикально в колонку
    let insertionAnchor = anchorBtn;
    while (insertionAnchor.parentElement && insertionAnchor.parentElement !== sidebarElement) {
      const parentElement = insertionAnchor.parentElement;
      try {
        const parentStyle = getComputedStyle(parentElement);
        const isVerticalColumn =
          parentStyle.display === 'block' ||
          (parentStyle.display.includes('flex') && parentStyle.flexDirection === 'column');
        if (isVerticalColumn) {
          break;
        }
      } catch {
        break;
      }
      insertionAnchor = parentElement;
    }
    if (!insertionAnchor.parentElement) {
      return;
    }

    if (!sidebarPageNavContainer) {
      sidebarPageNavContainer = document.createElement('div');
      sidebarPageNavContainer.className = 'ag-cr-sidebar-page-nav';
      sidebarPageNavContainer.setAttribute('data-ag-cr-owned', '1');
    }

    const needsReinsert =
      sidebarPageNavContainer.parentElement !== insertionAnchor.parentElement ||
      insertionAnchor.nextElementSibling !== sidebarPageNavContainer;
    if (needsReinsert) {
      insertionAnchor.parentElement.insertBefore(sidebarPageNavContainer, insertionAnchor.nextElementSibling);
    }

    const orderedPages = Array.from(sidebarPages.entries()).sort(
      ([, firstPage], [, secondPage]) => (firstPage.order - secondPage.order) || firstPage.label.localeCompare(secondPage.label)
    );

    for (let i = 0; i < orderedPages.length; i += 1) {
      const [pageKey, pageRecord] = orderedPages[i];
      if (!pageRecord.navBtn) {
        const navButton = document.createElement('button');
        navButton.type = 'button';
        navButton.className = 'ag-cr-sidebar-page-btn';
        navButton.setAttribute('data-ag-cr-sidebar-page', pageRecord.id);
        navButton.innerHTML = `${pageRecord.iconSvg || FALLBACK_PAGE_ICON_SVG}<span class="ag-cr-sidebar-page-label">${escapeHtml(pageRecord.label)}</span>`;
        navButton.addEventListener('click', (event) => {
          event.stopPropagation();
          openSidebarPage(pageKey);
        });
        pageRecord.navBtn = navButton;
      }
      if (sidebarPageNavContainer.children[i] !== pageRecord.navBtn) {
        sidebarPageNavContainer.insertBefore(pageRecord.navBtn, sidebarPageNavContainer.children[i] || null);
      }
    }

    styleSidebarPageNavToNative(styleRefBtn);
  }

  // ==========================================================================
  // 6. Межмодовый реестр (`ctx.mods`), фабрика `ctx` и жизненный цикл модов
  // ==========================================================================

  /**
   * Записывает ошибку рантайма в карточку конкретного мода и уведомляет UI настроек.
   */
  function recordModError(modId, error) {
    const modRecord = mountedMods.get(modId);
    const errorMessage = error?.stack
      ? String(error.stack).split('\n').slice(0, 3).join(' | ')
      : String(error?.message || error || 'Unknown mod error');
    if (modRecord) {
      modRecord.runtimeError = errorMessage;
    }
    notifyStateListeners();
  }

  /**
   * Нормализует ID мода для межмодовых проверок.
   */
  function normalizeModId(rawModId) {
    return String(rawModId || '').trim().toLowerCase();
  }

  /**
   * Возвращает запись мода из текущего снимка хоста по ID.
   */
  function findSnapshotMod(modId) {
    const cleanId = normalizeModId(modId);
    if (!cleanId) {
      return null;
    }
    const mods = currentSnapshot?.mods || [];
    for (let i = 0; i < mods.length; i += 1) {
      if (mods[i].id === cleanId) {
        return mods[i];
      }
    }
    return null;
  }

  /**
   * Возвращает компактную публичную карточку мода для `ctx.mods.getInfo`.
   */
  function getPublicModInfo(modId) {
    const snapshotMod = findSnapshotMod(modId);
    if (!snapshotMod) {
      return null;
    }
    return {
      id: snapshotMod.id,
      name: snapshotMod.manifest?.name || snapshotMod.id,
      version: snapshotMod.manifest?.version || '1.0.0',
      enabled: Boolean(snapshotMod.enabled),
      active: isModActiveNow(snapshotMod.id),
      hasBackend: Boolean(snapshotMod.hasBackend),
    };
  }

  /**
   * Проверяет, активен ли мод прямо сейчас (с учётом модов, монтируемых в текущем пакете снимка).
   */
  function isModActiveNow(modId) {
    const cleanId = normalizeModId(modId);
    if (!cleanId || currentSnapshot?.safeMode) {
      return false;
    }
    return mountedMods.has(cleanId) || pendingMountIds.has(cleanId);
  }

  /**
   * Пересчитывает поля `active` и `missingRequires` в локальном fallback-режиме (когда хост отключён).
   */
  function recomputeLocalFallbackDependencies(snapshot) {
    const mods = Array.isArray(snapshot?.mods) ? snapshot.mods : [];
    const isSafeMode = Boolean(snapshot?.safeMode);
    const modById = new Map(mods.map((mod) => [mod.id, mod]));
    const activeIds = new Set();

    if (!isSafeMode) {
      for (const mod of mods) {
        if (mod.enabled && !mod.loadError) {
          activeIds.add(mod.id);
        }
      }
    }

    let hasChanged = true;
    while (hasChanged) {
      hasChanged = false;
      for (const modId of Array.from(activeIds)) {
        const relations = modById.get(modId)?.manifest?.relations || [];
        const hasUnmet = relations.some((rel) => rel.type === 'requires' && !activeIds.has(rel.mod));
        if (hasUnmet) {
          activeIds.delete(modId);
          hasChanged = true;
        }
      }
    }

    for (const mod of mods) {
      const missingRequires = [];
      const relations = mod.manifest?.relations || [];
      for (const relation of relations) {
        if (relation.type !== 'requires') {
          continue;
        }
        const targetMod = modById.get(relation.mod);
        if (!targetMod) {
          missingRequires.push({ modId: relation.mod, modName: relation.mod, status: 'missing', reason: relation.reason || '' });
        } else if (!targetMod.enabled) {
          missingRequires.push({ modId: targetMod.id, modName: targetMod.manifest?.name || targetMod.id, status: 'disabled', reason: relation.reason || '' });
        } else if (targetMod.loadError) {
          missingRequires.push({ modId: targetMod.id, modName: targetMod.manifest?.name || targetMod.id, status: 'error', reason: relation.reason || '' });
        } else if (!isSafeMode && !activeIds.has(targetMod.id)) {
          missingRequires.push({ modId: targetMod.id, modName: targetMod.manifest?.name || targetMod.id, status: 'unmet-chain', reason: relation.reason || '' });
        }
      }
      mod.active = activeIds.has(mod.id);
      mod.missingRequires = missingRequires;
    }
  }

  /**
   * Сортирует моды для монтирования так, чтобы целевые моды связей запускались раньше зависимых.
   */
  function orderActiveModsForMount(activeMods) {
    const modById = new Map(activeMods.map((mod) => [mod.id, mod]));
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

    for (const mod of activeMods) {
      visitMod(mod);
    }
    return orderedMods;
  }

  /**
   * Безопасно запускает cleanup-функцию активной подписки `whenActive` / `whenApi`.
   */
  function runWatcherCleanup(watcher) {
    if (typeof watcher.activeCleanup === 'function') {
      const cleanupFn = watcher.activeCleanup;
      watcher.activeCleanup = null;
      try {
        cleanupFn();
      } catch (err) {
        recordModError(watcher.ownerModId, err);
      }
    }
    watcher.isActiveRun = false;
    watcher.targetRecordRef = null;
    watcher.lastApiRef = undefined;
  }

  /**
   * Синхронизирует состояние одной межмодовой подписки с текущими смонтированными модами и их API.
   */
  function reconcileSingleWatcher(watcher) {
    if (watcher.disposed || !mountedMods.has(watcher.ownerModId)) {
      runWatcherCleanup(watcher);
      modWatchers.delete(watcher);
      return;
    }

    const targetRecord = mountedMods.get(watcher.targetModId);
    const isTargetRunning = Boolean(targetRecord && !currentSnapshot?.safeMode);
    if (!isTargetRunning) {
      if (watcher.isActiveRun) {
        runWatcherCleanup(watcher);
      }
      return;
    }

    // Если целевой мод был перезагружен (новый объект modRecord), сначала корректно очищаем старую связку
    if (watcher.isActiveRun && watcher.targetRecordRef !== targetRecord) {
      runWatcherCleanup(watcher);
    }

    if (watcher.requireApi) {
      const targetApi = exposedModApis.get(watcher.targetModId);
      if (targetApi === undefined) {
        if (watcher.isActiveRun) {
          runWatcherCleanup(watcher);
        }
        return;
      }
      if (watcher.isActiveRun && watcher.lastApiRef === targetApi) {
        return;
      }
      if (watcher.isActiveRun) {
        runWatcherCleanup(watcher);
      }

      watcher.isActiveRun = true;
      watcher.targetRecordRef = targetRecord;
      watcher.lastApiRef = targetApi;
      try {
        const maybeCleanup = watcher.callback(targetApi, getPublicModInfo(watcher.targetModId));
        if (typeof maybeCleanup === 'function') {
          watcher.activeCleanup = maybeCleanup;
        }
      } catch (err) {
        recordModError(watcher.ownerModId, err);
      }
      return;
    }

    if (watcher.isActiveRun) {
      return;
    }

    watcher.isActiveRun = true;
    watcher.targetRecordRef = targetRecord;
    try {
      const maybeCleanup = watcher.callback(getPublicModInfo(watcher.targetModId));
      if (typeof maybeCleanup === 'function') {
        watcher.activeCleanup = maybeCleanup;
      }
    } catch (err) {
      recordModError(watcher.ownerModId, err);
    }
  }

  /**
   * Проходит по всем зарегистрированным подпискам `whenActive` / `whenApi` и приводит их в актуальное состояние.
   */
  function reconcileModWatchers() {
    for (const watcher of Array.from(modWatchers)) {
      reconcileSingleWatcher(watcher);
    }
  }

  /**
   * Монтирует CSS-патчи `ctx.mods.patchStyle` в `<head>` строго пока оба мода (источник и цель) активны.
   */
  function reconcileModPatches() {
    const headElement = document.head || document.documentElement;
    let hasVisibilityChange = false;

    for (const [patchKey, patchEntry] of Array.from(runtimeModPatches.entries())) {
      if (patchEntry.disposed || !mountedMods.has(patchEntry.sourceModId)) {
        if (patchEntry.styleEl) {
          try {
            patchEntry.styleEl.remove();
          } catch {
            // Тег <style> патча мог быть уже удалён
          }
          patchEntry.styleEl = null;
          hasVisibilityChange = true;
        }
        runtimeModPatches.delete(patchKey);
        continue;
      }

      const isTargetActive = mountedMods.has(patchEntry.targetModId) && !currentSnapshot?.safeMode;
      if (isTargetActive && !patchEntry.styleEl) {
        const styleElement = document.createElement('style');
        styleElement.setAttribute('data-ag-cr-owned', '1');
        styleElement.setAttribute('data-ag-cr-mod-patch', `${patchEntry.sourceModId}->${patchEntry.targetModId}`);
        styleElement.textContent = patchEntry.cssText;
        headElement.appendChild(styleElement);
        patchEntry.styleEl = styleElement;
        hasVisibilityChange = true;
      } else if (!isTargetActive && patchEntry.styleEl) {
        try {
          patchEntry.styleEl.remove();
        } catch {
          // Тег <style> патча мог быть уже удалён
        }
        patchEntry.styleEl = null;
        hasVisibilityChange = true;
      }
    }

    return hasVisibilityChange;
  }

  /**
   * Возвращает список активных в рантайме CSS-патчей между модами (для отображения в UI настроек).
   */
  function getRuntimeModifications() {
    const activePatches = [];
    const seenPairs = new Set();

    for (const patchEntry of runtimeModPatches.values()) {
      if (patchEntry.disposed || !patchEntry.styleEl) {
        continue;
      }
      const pairKey = `${patchEntry.sourceModId}->${patchEntry.targetModId}`;
      if (seenPairs.has(pairKey)) {
        continue;
      }
      seenPairs.add(pairKey);
      activePatches.push({
        sourceModId: patchEntry.sourceModId,
        targetModId: patchEntry.targetModId,
        reason: patchEntry.reason || '',
      });
    }

    return activePatches;
  }

  /**
   * Создаёт изолированный объект `ctx` для мода. Все слушатели, таймеры, обсерверы,
   * стили и слоты автоматически записываются в `disposers` и очищаются при выгрузке.
   */
  function createModContext(modData) {
    const modId = modData.id;
    const disposers = [];
    const settingsListeners = new Set();
    const actionHandlers = new Map();
    const currentSettings = { ...(modData.settings || {}) };

    const trackDisposer = (disposeFn) => {
      if (typeof disposeFn === 'function') {
        disposers.push(disposeFn);
      }
      return disposeFn;
    };

    const ctx = {
      modId,
      manifest: modData.manifest,
      iconUrl: modData.iconDataUrl || '',

      onDispose(disposeFn) {
        return trackDisposer(disposeFn);
      },

      addEventListener(target, eventType, listener, options) {
        if (!target || typeof target.addEventListener !== 'function') {
          return () => {};
        }
        target.addEventListener(eventType, listener, options);
        const removeFn = () => {
          try {
            target.removeEventListener(eventType, listener, options);
          } catch {
            // Цель могла стать недоступной при выгрузке
          }
        };
        trackDisposer(removeFn);
        return removeFn;
      },

      setInterval(callback, intervalMs) {
        const intervalId = window.setInterval(callback, intervalMs);
        trackDisposer(() => window.clearInterval(intervalId));
        return intervalId;
      },

      setTimeout(callback, delayMs) {
        const timeoutId = window.setTimeout(callback, delayMs);
        trackDisposer(() => window.clearTimeout(timeoutId));
        return timeoutId;
      },

      observeMutation(target, callback, options) {
        if (!target || typeof MutationObserver !== 'function') {
          return null;
        }
        const observer = new MutationObserver(callback);
        observer.observe(target, options || { childList: true, subtree: true });
        trackDisposer(() => {
          try {
            observer.disconnect();
          } catch {
            // Обсервер мог быть уже отключён
          }
        });
        return observer;
      },

      observeResize(target, callback) {
        if (!target || typeof ResizeObserver !== 'function') {
          return null;
        }
        const observer = new ResizeObserver(callback);
        observer.observe(target);
        trackDisposer(() => {
          try {
            observer.disconnect();
          } catch {
            // Обсервер мог быть уже отключён
          }
        });
        return observer;
      },

      injectCss(cssText, idSuffix = 'extra') {
        const styleElement = document.createElement('style');
        styleElement.setAttribute('data-ag-cr-owned', '1');
        styleElement.setAttribute('data-ag-cr-mod-css', `${modId}:${idSuffix}`);
        styleElement.textContent = String(cssText || '');
        (document.head || document.documentElement).appendChild(styleElement);

        const removeStyle = () => {
          try {
            styleElement.remove();
          } catch {
            // Тег <style> мог быть уже удалён
          }
        };
        trackDisposer(removeStyle);
        return {
          setText(nextCssText) {
            styleElement.textContent = String(nextCssText || '');
          },
          dispose: removeStyle,
        };
      },

      claim(claimKey) {
        registerRuntimeClaim(modId, claimKey);
        const releaseClaim = () => unregisterRuntimeClaim(modId, claimKey);
        trackDisposer(releaseClaim);
        return releaseClaim;
      },

      settings: {
        get(key) {
          return currentSettings[key];
        },
        all() {
          return { ...currentSettings };
        },
        async set(key, value) {
          currentSettings[key] = value;
          return await callHost('creative:setModSetting', { modId, key, value });
        },
        onChange(listener) {
          if (typeof listener !== 'function') {
            return () => {};
          }
          settingsListeners.add(listener);
          const unsubscribe = () => settingsListeners.delete(listener);
          trackDisposer(unsubscribe);
          return unsubscribe;
        },
        onAction(actionKey, handler) {
          if (typeof handler !== 'function') {
            return () => {};
          }
          actionHandlers.set(actionKey, handler);
          const unregister = () => actionHandlers.delete(actionKey);
          trackDisposer(unregister);
          return unregister;
        },
      },

      storage: {
        async get() {
          return await callHost('creative:storageGet', { modId });
        },
        async set(data) {
          return await callHost('creative:storageSet', { modId, data });
        },
      },

      rpc: {
        async call(method, args, options) {
          const timeoutMs = Number(options?.timeoutMs) > 0 ? Number(options.timeoutMs) : DEFAULT_MOD_RPC_TIMEOUT_MS;
          return await callHost('mod:rpc', { modId, method, args }, timeoutMs);
        },
      },

      mods: {
        isInstalled(targetModId) {
          return Boolean(findSnapshotMod(targetModId));
        },
        isActive(targetModId) {
          return isModActiveNow(targetModId);
        },
        getInfo(targetModId) {
          return getPublicModInfo(targetModId);
        },
        expose(api) {
          exposedModApis.set(modId, api);
          trackDisposer(() => {
            if (exposedModApis.get(modId) === api) {
              exposedModApis.delete(modId);
            }
          });
          if (!isApplyingSnapshot) {
            reconcileModWatchers();
          }
        },
        getApi(targetModId) {
          const cleanTargetId = normalizeModId(targetModId);
          if (!cleanTargetId || !mountedMods.has(cleanTargetId)) {
            return null;
          }
          const exposed = exposedModApis.get(cleanTargetId);
          return exposed !== undefined ? exposed : null;
        },
        whenActive(targetModId, callback) {
          const cleanTargetId = normalizeModId(targetModId);
          if (!cleanTargetId || cleanTargetId === modId || typeof callback !== 'function') {
            return () => {};
          }
          const watcher = {
            ownerModId: modId,
            targetModId: cleanTargetId,
            requireApi: false,
            callback,
            isActiveRun: false,
            activeCleanup: null,
            targetRecordRef: null,
            lastApiRef: undefined,
            disposed: false,
          };
          modWatchers.add(watcher);

          const unsubscribe = () => {
            if (watcher.disposed) {
              return;
            }
            watcher.disposed = true;
            runWatcherCleanup(watcher);
            modWatchers.delete(watcher);
          };
          trackDisposer(unsubscribe);

          if (!isApplyingSnapshot) {
            reconcileSingleWatcher(watcher);
          }
          return unsubscribe;
        },
        whenApi(targetModId, callback) {
          const cleanTargetId = normalizeModId(targetModId);
          if (!cleanTargetId || cleanTargetId === modId || typeof callback !== 'function') {
            return () => {};
          }
          const watcher = {
            ownerModId: modId,
            targetModId: cleanTargetId,
            requireApi: true,
            callback,
            isActiveRun: false,
            activeCleanup: null,
            targetRecordRef: null,
            lastApiRef: undefined,
            disposed: false,
          };
          modWatchers.add(watcher);

          const unsubscribe = () => {
            if (watcher.disposed) {
              return;
            }
            watcher.disposed = true;
            runWatcherCleanup(watcher);
            modWatchers.delete(watcher);
          };
          trackDisposer(unsubscribe);

          if (!isApplyingSnapshot) {
            reconcileSingleWatcher(watcher);
          }
          return unsubscribe;
        },
        patchStyle(targetModId, cssText, options = {}) {
          const cleanTargetId = normalizeModId(targetModId);
          if (!cleanTargetId || cleanTargetId === modId) {
            return { setText() {}, dispose() {} };
          }
          const patchKey = `${modId}->${cleanTargetId}:${nextModPatchSeq}`;
          nextModPatchSeq += 1;

          const patchEntry = {
            sourceModId: modId,
            targetModId: cleanTargetId,
            reason: typeof options?.reason === 'string' ? options.reason.trim().slice(0, 240) : '',
            cssText: String(cssText || ''),
            styleEl: null,
            disposed: false,
          };
          runtimeModPatches.set(patchKey, patchEntry);

          const disposePatch = () => {
            if (patchEntry.disposed) {
              return;
            }
            patchEntry.disposed = true;
            const hadStyle = Boolean(patchEntry.styleEl);
            if (patchEntry.styleEl) {
              try {
                patchEntry.styleEl.remove();
              } catch {
                // Тег <style> мог быть уже удалён
              }
              patchEntry.styleEl = null;
            }
            runtimeModPatches.delete(patchKey);
            if (hadStyle && !isApplyingSnapshot) {
              notifyStateListeners();
            }
          };
          trackDisposer(disposePatch);

          if (!isApplyingSnapshot) {
            const changed = reconcileModPatches();
            if (changed) {
              notifyStateListeners();
            }
          }

          return {
            setText(nextCssText) {
              patchEntry.cssText = String(nextCssText || '');
              if (patchEntry.styleEl) {
                patchEntry.styleEl.textContent = patchEntry.cssText;
              }
            },
            dispose: disposePatch,
          };
        },
      },

      dom: {
        escapeHtml,
        isVisuallyVisible,
        isSecondaryPaneNode,
        findSidebar,
        findSidebarSettingsSlot,
        findVisibleChatRoot,
        findVisibleHomeRoot,
        findPersistentStageRoot,
        findRoundedSheetFrame,
        readCssCardRadius,
        decorate(element, tag) {
          const removeDecoration = decorateDomNode(modId, element, tag);
          trackDisposer(removeDecoration);
          return removeDecoration;
        },
      },

      state: {
        findReduxStore,
        getReduxState,
        getActiveConversationId,
        getTrajectorySummaries,
        isSummaryRunning,
        isSummaryWaiting,
        getActiveModelLabel,
        isMotionReduced,
        getColorScheme,
        getLocale: getHostLocale,
      },

      i18n: {
        getLocale: getHostLocale,
        onChange(listener) {
          if (typeof listener !== 'function') {
            return () => {};
          }
          const wrappedListener = (nextLocale, prevLocale) => {
            try {
              listener(nextLocale, prevLocale);
            } catch (err) {
              recordModError(modId, err);
            }
          };
          const unsubscribe = subscribeHostLocale(wrappedListener);
          trackDisposer(unsubscribe);
          return unsubscribe;
        },
        t: translateByLocale,
      },

      slots: {
        registerSidebarFooter({ id = 'main', order = 50, mount }) {
          if (typeof mount !== 'function') {
            return () => {};
          }
          const slotKey = `${modId}:${id}`;
          const footerRecord = { modId, id, order, mount, el: null, dispose: null };
          sidebarFooters.set(slotKey, footerRecord);
          syncSidebarFooterSlot();

          const unregisterFooter = () => {
            const current = sidebarFooters.get(slotKey);
            if (current !== footerRecord) {
              return;
            }
            sidebarFooters.delete(slotKey);
            try {
              current.dispose?.();
            } catch {
              // Ошибки dispose виджета при выгрузке игнорируем
            }
            try {
              current.el?.remove();
            } catch {
              // Элемент мог быть уже удалён
            }
            syncSidebarFooterSlot();
          };
          trackDisposer(unregisterFooter);
          return unregisterFooter;
        },

        registerSidebarPage({ id = 'main', label = modData.manifest.name, iconSvg = '', order = 50, render }) {
          if (typeof render !== 'function') {
            return () => {};
          }
          const pageKey = `${modId}:${id}`;
          const pageRecord = { modId, id, label, iconSvg, order, render, navBtn: null };
          sidebarPages.set(pageKey, pageRecord);
          syncSidebarPagesSlot();

          const handle = () => {
            const current = sidebarPages.get(pageKey);
            if (current !== pageRecord) {
              return;
            }
            if (activeSidebarPageKey === pageKey) {
              closeActiveSidebarPage();
            }
            sidebarPages.delete(pageKey);
            try {
              current.navBtn?.remove();
            } catch {
              // Кнопка могла быть уже удалена
            }
            syncSidebarPagesSlot();
          };

          handle.update = (patch = {}) => {
            if (sidebarPages.get(pageKey) !== pageRecord) {
              return;
            }
            if (typeof patch.label === 'string' && patch.label.trim()) {
              pageRecord.label = patch.label.trim();
              const labelElement = pageRecord.navBtn?.querySelector?.('.ag-cr-sidebar-page-label');
              if (labelElement) {
                labelElement.textContent = pageRecord.label;
              }
            }
            if (typeof patch.order === 'number' && Number.isFinite(patch.order)) {
              pageRecord.order = patch.order;
              syncSidebarPagesSlot();
            }
          };

          handle.open = () => openSidebarPage(pageKey);
          handle.close = () => {
            if (activeSidebarPageKey === pageKey) {
              closeActiveSidebarPage();
            }
          };
          handle.isOpen = () => activeSidebarPageKey === pageKey && Boolean(activeSidebarPageHost?.isConnected);

          trackDisposer(handle);
          return handle;
        },
      },
    };

    return { ctx, disposers, settingsListeners, actionHandlers, currentSettings };
  }

  /**
   * Полностью выгружает мод, вызывая его disposers в обратном порядке (LIFO) и удаляя его CSS.
   */
  function unmountMod(modId) {
    const modRecord = mountedMods.get(modId);
    if (!modRecord) {
      return;
    }
    mountedMods.delete(modId);

    for (let i = modRecord.disposers.length - 1; i >= 0; i -= 1) {
      try {
        modRecord.disposers[i]();
      } catch {
        // Ошибка в одном disposer не должна прерывать очистку остальных ресурсов мода
      }
    }

    if (modRecord.styleEl) {
      try {
        modRecord.styleEl.remove();
      } catch {
        // Тег <style> мог быть уже удалён
      }
    }

    try {
      document.documentElement.removeAttribute(`data-ag-cr-mod-${modId}`);
    } catch {
      // Игнорируем ошибку снятия атрибута
    }

    clearRuntimeClaimsForMod(modId);
    exposedModApis.delete(modId);

    if (!isApplyingSnapshot) {
      reconcileModPatches();
      reconcileModWatchers();
    }
  }

  /**
   * Монтирует мод в окне Antigravity: добавляет скоуп-атрибут, CSS и запускает renderer.js в изоляции.
   */
  function mountMod(modData) {
    unmountMod(modData.id);

    const { ctx, disposers, settingsListeners, actionHandlers, currentSettings } = createModContext(modData);
    const modRecord = {
      id: modData.id,
      hash: modData.contentHash,
      priority: modData.priority,
      ctx,
      disposers,
      settingsListeners,
      actionHandlers,
      currentSettings,
      styleEl: null,
      runtimeError: '',
    };
    mountedMods.set(modData.id, modRecord);

    // Помечаем <html> атрибутом, чтобы CSS мода мог скоупиться через html[data-ag-cr-mod-<id>="1"]
    try {
      document.documentElement.setAttribute(`data-ag-cr-mod-${modData.id}`, '1');
    } catch {
      // Игнорируем ошибку установки атрибута
    }

    if (modData.styleCss) {
      const styleElement = document.createElement('style');
      styleElement.setAttribute('data-ag-cr-owned', '1');
      styleElement.setAttribute('data-ag-cr-mod-css', modData.id);
      styleElement.setAttribute('data-ag-cr-priority', String(modData.priority));
      styleElement.textContent = modData.styleCss;
      (document.head || document.documentElement).appendChild(styleElement);
      modRecord.styleEl = styleElement;
    }

    if (modData.rendererCode && modData.rendererCode.trim()) {
      try {
        const modFactory = new Function('ctx', 'Creative', modData.rendererCode);
        const maybeDispose = modFactory(ctx, window.__agCreative);
        if (typeof maybeDispose === 'function') {
          modRecord.disposers.push(maybeDispose);
        }
      } catch (err) {
        recordModError(modData.id, err);
      }
    }
  }

  /**
   * Выстраивает теги `<style>` модов в `<head>` так, чтобы мод с приоритетом #0 стоял последним и побеждал в каскаде CSS.
   */
  function reorderModStylesByPriority(activeMods) {
    const headElement = document.head || document.documentElement;
    const reversedByPriority = [...activeMods].sort((firstMod, secondMod) => secondMod.priority - firstMod.priority);
    for (const mod of reversedByPriority) {
      const modRecord = mountedMods.get(mod.id);
      if (modRecord?.styleEl && modRecord.styleEl.isConnected) {
        headElement.appendChild(modRecord.styleEl);
      }
    }
  }

  /**
   * Применяет свежий снимок состояния от Node-хоста:
   * - выгружает отключённые моды;
   * - перегружает только те моды, у которых изменился `contentHash`;
   * - реактивно обновляет настройки уже работающих модов без мерцания.
   */
  function applyHostSnapshot(nextSnapshot) {
    if (!nextSnapshot || typeof nextSnapshot !== 'object') {
      return;
    }

    const mods = Array.isArray(nextSnapshot.mods) ? nextSnapshot.mods : [];
    const isSafeMode = Boolean(nextSnapshot.safeMode);
    const shouldBeActive = new Map();

    for (const mod of mods) {
      const hasUnmetRequires = Array.isArray(mod.missingRequires) && mod.missingRequires.length > 0;
      const isRunnable =
        typeof mod.active === 'boolean'
          ? (!isSafeMode && mod.active && !mod.loadError)
          : (!isSafeMode && mod.enabled && !mod.loadError && !hasUnmetRequires);
      if (isRunnable) {
        shouldBeActive.set(mod.id, mod);
      }
    }

    const previousIconsById = new Map((currentSnapshot?.mods || []).map((mod) => [mod.id, mod.iconDataUrl || '']));

    // Обновляем currentSnapshot ДО монтирования модов, чтобы ctx.mods.isInstalled / getInfo видели свежий состав модов.
    // Громоздкие строки rendererCode и styleCss в памяти после монтирования не храним — экономим RAM.
    currentSnapshot = {
      ...nextSnapshot,
      catalog: nextSnapshot.catalog || currentSnapshot?.catalog || null,
      mods: mods.map((mod) => ({
        id: mod.id,
        priority: mod.priority,
        enabled: mod.enabled,
        active: shouldBeActive.has(mod.id),
        missingRequires: Array.isArray(mod.missingRequires) ? mod.missingRequires : [],
        catalogMeta: mod.catalogMeta || null,
        manifest: mod.manifest,
        settings: mod.settings,
        iconDataUrl: mod.iconOmitted ? (previousIconsById.get(mod.id) || '') : (mod.iconDataUrl || ''),
        hasBackend: mod.hasBackend,
        contentHash: mod.contentHash,
        loadError: mod.loadError,
      })),
    };

    isApplyingSnapshot = true;
    pendingMountIds = new Set(shouldBeActive.keys());
    try {
      for (const modId of Array.from(mountedMods.keys())) {
        if (!shouldBeActive.has(modId)) {
          unmountMod(modId);
        }
      }

      // Монтируем целевые моды связей раньше зависимых, чтобы их API успели зарегистрироваться
      const orderedActiveMods = orderActiveModsForMount(Array.from(shouldBeActive.values()));

      for (const mod of orderedActiveMods) {
        const modId = mod.id;
        const existingRecord = mountedMods.get(modId);
        if (!existingRecord || existingRecord.hash !== mod.contentHash) {
          if (!mod.codeOmitted) {
            mountMod(mod);
          }
          continue;
        }

        existingRecord.priority = mod.priority;
        const previousJson = JSON.stringify(existingRecord.currentSettings);
        const nextJson = JSON.stringify(mod.settings || {});
        if (previousJson !== nextJson) {
          const previousSettingsCopy = { ...existingRecord.currentSettings };
          for (const key of Object.keys(existingRecord.currentSettings)) {
            delete existingRecord.currentSettings[key];
          }
          Object.assign(existingRecord.currentSettings, mod.settings || {});

          for (const listener of existingRecord.settingsListeners) {
            try {
              listener({ ...existingRecord.currentSettings }, previousSettingsCopy);
            } catch (err) {
              recordModError(modId, err);
            }
          }
        }
      }
    } finally {
      isApplyingSnapshot = false;
      pendingMountIds = new Set();
    }

    reorderModStylesByPriority(Array.from(shouldBeActive.values()));
    reconcileModPatches();
    reconcileModWatchers();
    syncSidebarFooterSlot();
    syncSidebarPagesSlot();
    notifyStateListeners();
  }

  /**
   * Запускает действие кнопки (`type: "button"`) из настроек указанного мода.
   */
  function triggerModAction(modId, actionKey) {
    const modRecord = mountedMods.get(modId);
    if (!modRecord) {
      return;
    }
    const handler = modRecord.actionHandlers.get(actionKey);
    if (typeof handler === 'function') {
      try {
        handler();
      } catch (err) {
        recordModError(modId, err);
      }
    }
  }

  /**
   * Уведомляет всех подписчиков (например UI настроек) об изменении состояния платформы.
   */
  function notifyStateListeners() {
    for (const listener of stateListeners) {
      try {
        listener();
      } catch {
        // Ошибка в одном подписчике не должна срывать остальных
      }
    }
  }

  /**
   * Внедряет или обновляет базовый `<style>` самой платформы Antigravity Creative.
   */
  function ensureCoreStyle(cssText) {
    let styleElement = document.getElementById(CORE_STYLE_ID);
    if (!styleElement) {
      styleElement = document.createElement('style');
      styleElement.id = CORE_STYLE_ID;
      styleElement.setAttribute('data-ag-cr-owned', '1');
      (document.head || document.documentElement).appendChild(styleElement);
    }
    styleElement.textContent = String(cssText || '');
  }

  // ==========================================================================
  // 7. Инициализация, полный откат (destroy) и публичное API
  // ==========================================================================

  /**
   * Запускает клиентское ядро платформы в окне Antigravity.
   */
  function boot(payload) {
    if (isRuntimeActive) {
      destroy();
    }
    isRuntimeActive = true;
    runtimeVersion = payload?.version || '1.0.0';
    currentHostLocale = detectHostLocale();
    document.documentElement.setAttribute('data-ag-cr-active', '1');
    ensureCoreStyle(payload?.baseCss || '');
    applyHostSnapshot(payload?.snapshot || { mods: [], safeMode: false, staticConflicts: {} });

    if (typeof window.__agCreative._initSettingsUi === 'function') {
      window.__agCreative._initSettingsUi();
    }

    if (typeof MutationObserver === 'function' && document.documentElement) {
      try {
        langAttrObserver = new MutationObserver(() => {
          refreshHostLocale();
        });
        langAttrObserver.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ['lang'],
        });
      } catch {
        // Игнорируем ошибку наблюдения за атрибутом lang
      }
    }

    syncTickCount = 0;
    syncTimerId = window.setInterval(() => {
      if (!isRuntimeActive || document.hidden) {
        return;
      }
      refreshHostLocale();
      syncSidebarFooterSlot();
      syncSidebarPagesSlot();
      syncTickCount += 1;
      if (syncTickCount % PRUNE_DECORATIONS_EVERY_TICKS === 0) {
        pruneDetachedDomDecorations();
      }
    }, SYNC_INTERVAL_MS);
  }

  /**
   * Полностью выгружает платформу и все моды, возвращая окну первозданный нативный вид Antigravity.
   */
  function destroy() {
    isRuntimeActive = false;

    if (syncTimerId) {
      window.clearInterval(syncTimerId);
      syncTimerId = 0;
    }

    if (langAttrObserver) {
      try {
        langAttrObserver.disconnect();
      } catch {
        // Обсервер мог быть уже отключён
      }
      langAttrObserver = null;
    }

    if (sidebarNavClickHandler) {
      try {
        document.removeEventListener('click', sidebarNavClickHandler, true);
      } catch {
        // Игнорируем ошибку снятия слушателя при уничтожении документа
      }
      sidebarNavClickHandler = null;
    }

    if (typeof window.__agCreative?._destroySettingsUi === 'function') {
      try {
        window.__agCreative._destroySettingsUi();
      } catch {
        // Ошибка уничтожения UI настроек не должна мешать выгрузке модов
      }
    }

    for (const modId of Array.from(mountedMods.keys())) {
      unmountMod(modId);
    }

    closeActiveSidebarPage();
    sidebarFooters.clear();
    sidebarPages.clear();

    if (sidebarFooterContainer) {
      try {
        sidebarFooterContainer.remove();
      } catch {
        // Контейнер мог быть уже удалён
      }
      sidebarFooterContainer = null;
    }
    if (sidebarPageNavContainer) {
      try {
        sidebarPageNavContainer.remove();
      } catch {
        // Контейнер мог быть уже удалён
      }
      sidebarPageNavContainer = null;
    }
    lastSidebarNavStyleSig = '';

    const coreStyleElement = document.getElementById(CORE_STYLE_ID);
    if (coreStyleElement) {
      try {
        coreStyleElement.remove();
      } catch {
        // Стиль мог быть уже удалён
      }
    }

    document.querySelectorAll('[data-ag-cr-owned="1"]').forEach((ownedElement) => {
      try {
        ownedElement.remove();
      } catch {
        // Узел мог быть уже удалён вместе с родителем
      }
    });

    document.documentElement.removeAttribute('data-ag-cr-active');

    for (const pendingEntry of pendingRpcCalls.values()) {
      clearTimeout(pendingEntry.timerId);
      pendingEntry.reject(new Error('Creative runtime destroyed'));
    }
    pendingRpcCalls.clear();
    stateListeners.clear();
    localeListeners.clear();
    runtimeClaims.clear();
    domDecorations.clear();
    exposedModApis.clear();
    modWatchers.clear();
    runtimeModPatches.clear();
    isApplyingSnapshot = false;
    pendingMountIds = new Set();
  }

  window.__agCreative = {
    get active() {
      return isRuntimeActive;
    },
    get version() {
      return runtimeVersion;
    },
    getSnapshot() {
      return currentSnapshot;
    },
    getRuntimeError(modId) {
      return mountedMods.get(modId)?.runtimeError || '';
    },
    isModActive(modId) {
      return isModActiveNow(modId);
    },
    getRuntimeModifications,
    getConflictsByMod,
    callHost,
    triggerModAction,
    subscribe(listener) {
      stateListeners.add(listener);
      return () => stateListeners.delete(listener);
    },
    boot,
    applyHostSnapshot,
    destroy,
    _onHostReply: onHostReply,
    _initSettingsUi: null,
    _destroySettingsUi: null,
    i18n: {
      getLocale: getHostLocale,
      onChange: subscribeHostLocale,
      t: translateByLocale,
      detectLocale: detectHostLocale,
      refreshLocale: refreshHostLocale,
      normalizeModelLabelText,
    },
    dom: { escapeHtml, findSidebar, isVisuallyVisible },
  };
})();
