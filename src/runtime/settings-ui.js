// ============================================================================
// Antigravity Creative — Интерфейс управления модами внутри Settings
// Встраивает раздел «ANTIGRAVITY CREATIVE -> Creative Mods» в нативное окно
// настроек Antigravity (как в модальном окне, так и на странице /settings),
// рендерит список модов, встроенные страницы декларативных настроек и ZIP-импорт.
// ============================================================================

(function initAntigravityCreativeSettingsUi() {
  const creativeApi = window.__agCreative;
  if (!creativeApi) {
    return;
  }

  // ==========================================================================
  // 1. Константы, SVG-иконки и состояние интерфейса настроек
  // ==========================================================================

  const escapeHtml = creativeApi.dom.escapeHtml;
  const DEFAULT_NOTICE_DURATION_MS = 3200;
  const CATALOG_RPC_TIMEOUT_MS = 45000;
  const SLIDER_DEBOUNCE_MS = 35;
  const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;

  const ICON_SPARK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/></svg>';
  const ICON_PLUS = '<svg viewBox="0 0 16 16" width="13.5" height="13.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M8 3v10M3 8h10"/></svg>';
  const ICON_REFRESH = '<svg viewBox="0 0 16 16" width="13.5" height="13.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M13.5 8a5.5 5.5 0 1 1-1.35-3.6M13.5 2.8v2.7h-2.7"/></svg>';
  const ICON_EXTERNAL = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 2.5h4v4M13.5 2.5L7.5 8.5M12 9v3.5a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1H7"/></svg>';
  const ICON_UPDATE = '<svg viewBox="0 0 16 16" width="13.5" height="13.5" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M8 12.5V3.5M4.5 7L8 3.5 11.5 7"/></svg>';
  const ICON_SEARCH = '<svg viewBox="0 0 16 16" width="13.5" height="13.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L13.5 13.5"/></svg>';
  const ICON_GEAR = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="2.3"/><path d="M13.2 9.6a1.1 1.1 0 0 0 .22 1.2l.04.04a1.33 1.33 0 1 1-1.88 1.88l-.04-.04a1.1 1.1 0 0 0-1.2-.22 1.1 1.1 0 0 0-.67 1.01v.12a1.33 1.33 0 1 1-2.66 0v-.06a1.1 1.1 0 0 0-.72-1.01 1.1 1.1 0 0 0-1.2.22l-.04.04a1.33 1.33 0 1 1-1.88-1.88l.04-.04a1.1 1.1 0 0 0 .22-1.2 1.1 1.1 0 0 0-1.01-.67h-.12a1.33 1.33 0 1 1 0-2.66h.06a1.1 1.1 0 0 0 1.01-.72 1.1 1.1 0 0 0-.22-1.2l-.04-.04a1.33 1.33 0 1 1 1.88-1.88l.04.04a1.1 1.1 0 0 0 1.2.22h.05a1.1 1.1 0 0 0 .67-1.01v-.12a1.33 1.33 0 1 1 2.66 0v.06a1.1 1.1 0 0 0 .67 1.01 1.1 1.1 0 0 0 1.2-.22l.04-.04a1.33 1.33 0 1 1 1.88 1.88l-.04.04a1.1 1.1 0 0 0-.22 1.2v.05a1.1 1.1 0 0 0 1.01.67h.12a1.33 1.33 0 1 1 0 2.66h-.06a1.1 1.1 0 0 0-1.01.67Z"/></svg>';
  const ICON_UP = '<svg viewBox="0 0 16 16" width="13.5" height="13.5" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 10L8 6.5L11.5 10"/></svg>';
  const ICON_DOWN = '<svg viewBox="0 0 16 16" width="13.5" height="13.5" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 6L8 9.5L11.5 6"/></svg>';
  const ICON_CHECK = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5L6.5 11.5L12.5 4.8"/></svg>';
  const ICON_CLOSE = '<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
  const ICON_BACK = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M10 3.5L5.5 8L10 12.5"/></svg>';
  const ICON_EXPORT = '<svg viewBox="0 0 16 16" width="13.5" height="13.5" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2.5v7.5M5 7l3 3 3-3M2.5 11.5v1.5a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-1.5"/></svg>';
  const ICON_TRASH = '<svg viewBox="0 0 16 16" width="13.5" height="13.5" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.5h10M6 4.5V3a.8.8 0 0 1 .8-.8h2.4a.8.8 0 0 1 .8.8v1.5M4.5 4.5l.6 8.3a1 1 0 0 0 1 .9h3.8a1 1 0 0 0 1-.9l.6-8.3"/></svg>';

  /**
   * Возвращает активную локаль интерфейса Antigravity (`'ru'` или `'en'`).
   */
  function getUiLocale() {
    return creativeApi.i18n?.getLocale?.() === 'ru' ? 'ru' : 'en';
  }

  /**
   * Выбирает строку для активного языка Antigravity (`ru` или `en`).
   */
  function tr(ruText, enText) {
    return getUiLocale() === 'ru' ? ruText : enText;
  }

  /**
   * Возвращает словарь локализации из `manifest.i18n` или `catalogEntry.i18n` для текущей локали.
   */
  function getI18nBucket(manifestOrEntry) {
    const locale = getUiLocale();
    const i18nMap = manifestOrEntry?.i18n;
    if (!i18nMap || typeof i18nMap !== 'object') {
      return null;
    }
    return i18nMap[locale] || null;
  }

  /**
   * Возвращает локализованное название мода (если указано в `i18n[locale].name`, иначе базовое `name`).
   */
  function getLocalizedModName(manifestOrEntry) {
    const bucket = getI18nBucket(manifestOrEntry);
    return bucket?.name || manifestOrEntry?.name || manifestOrEntry?.id || '';
  }

  /**
   * Возвращает локализованное описание мода (если указано в `i18n[locale].description`, иначе базовое `description`).
   */
  function getLocalizedModDescription(manifestOrEntry) {
    const bucket = getI18nBucket(manifestOrEntry);
    return bucket?.description || manifestOrEntry?.description || '';
  }

  /**
   * Возвращает локализованную причину связи `relations[].reason`.
   */
  function getLocalizedRelationReason(manifestOrEntry, targetModId, fallbackReason) {
    const bucket = getI18nBucket(manifestOrEntry);
    return bucket?.relations?.[targetModId] || fallbackReason || '';
  }

  /**
   * Применяет переводы из `manifest.i18n[locale]` к одному элементу схемы `manifest.settings` (секции или полю).
   */
  function getLocalizedFieldDef(manifest, fieldDef) {
    if (!fieldDef || typeof fieldDef !== 'object') {
      return fieldDef;
    }
    const bucket = getI18nBucket(manifest);
    if (!bucket) {
      return fieldDef;
    }

    if (fieldDef.type === 'section') {
      const sectionLookupKey = fieldDef.key || fieldDef.label || fieldDef.title || '';
      const sectionPatch =
        (fieldDef.key && bucket.sections?.[fieldDef.key]) ||
        (sectionLookupKey && bucket.sections?.[sectionLookupKey]) ||
        null;
      if (!sectionPatch) {
        return fieldDef;
      }
      return {
        ...fieldDef,
        label: sectionPatch.label || fieldDef.label || fieldDef.title || '',
        description: sectionPatch.description ?? fieldDef.description,
      };
    }

    const fieldPatch = fieldDef.key ? bucket.settings?.[fieldDef.key] : null;
    if (!fieldPatch) {
      return fieldDef;
    }

    let localizedOptions = fieldDef.options;
    if (Array.isArray(fieldDef.options) && fieldPatch.options && typeof fieldPatch.options === 'object') {
      localizedOptions = fieldDef.options.map((option) => {
        const optionValue = typeof option === 'object' && option !== null ? option.value : option;
        const translatedLabel = fieldPatch.options[String(optionValue)];
        if (!translatedLabel) {
          return option;
        }
        return { value: optionValue, label: translatedLabel };
      });
    }

    return {
      ...fieldDef,
      label: fieldPatch.label || fieldDef.label,
      description: fieldPatch.description ?? fieldDef.description,
      placeholder: fieldPatch.placeholder ?? fieldDef.placeholder,
      unit: fieldPatch.unit ?? fieldDef.unit,
      buttonLabel: fieldPatch.buttonLabel || fieldDef.buttonLabel,
      options: localizedOptions,
    };
  }

  function getConflictKindLabel(kind) {
    const isRu = getUiLocale() === 'ru';
    switch (kind) {
      case 'claim':
        return isRu ? 'общий слот' : 'shared UI slot';
      case 'css-vars':
        return isRu ? 'общие CSS-переменные темы' : 'shared theme CSS variables';
      case 'css-selector':
        return isRu ? 'пересекающиеся CSS-селекторы' : 'overlapping CSS selectors';
      case 'runtime-slot':
        return isRu ? 'эксклюзивный runtime-слот' : 'exclusive runtime slot';
      case 'dom-element':
        return isRu ? 'один и тот же DOM-элемент' : 'same DOM element';
      default:
        return String(kind || '');
    }
  }

  // Для кириллицы в JS RegExp `\b` не работает (считает буквами только ASCII) — используем Unicode-границы `[^\p{L}\p{N}]`
  const SETTINGS_MARKER_INDIVIDUAL_PATTERNS = [
    /(?:^|[^\p{L}\p{N}])(?:Preferences|Параметры|Настройки)(?=$|[^\p{L}\p{N}])/iu,
    /(?:^|[^\p{L}\p{N}])(?:General|Общие)(?=$|[^\p{L}\p{N}])/iu,
    /(?:^|[^\p{L}\p{N}])(?:Appearance|Внешний вид)(?=$|[^\p{L}\p{N}])/iu,
    /(?:^|[^\p{L}\p{N}])(?:Keyboard Shortcuts|Сочетания клавиш)(?=$|[^\p{L}\p{N}])/iu,
    /(?:^|[^\p{L}\p{N}])(?:Notifications|Уведомления)(?=$|[^\p{L}\p{N}])/iu,
    /(?:^|[^\p{L}\p{N}])(?:Models(?:\s*&\s*Usage)?|Модели|Использование)(?=$|[^\p{L}\p{N}])/iu,
    /(?:^|[^\p{L}\p{N}])(?:Permissions|Права доступа|Разрешения)(?=$|[^\p{L}\p{N}])/iu,
    /(?:^|[^\p{L}\p{N}])(?:Browser|Браузер)(?=$|[^\p{L}\p{N}])/iu,
    /(?:^|[^\p{L}\p{N}])(?:Environments|Окружения|Среды)(?=$|[^\p{L}\p{N}])/iu,
    /(?:^|[^\p{L}\p{N}])(?:Customizations?|Кастомизация)(?=$|[^\p{L}\p{N}])/iu,
    /(?:^|[^\p{L}\p{N}])(?:Account|Аккаунт)(?=$|[^\p{L}\p{N}])/iu,
    /(?:^|[^\p{L}\p{N}])(?:Give Feedback|Send Feedback|Обратная связь|Отправить отзыв)(?=$|[^\p{L}\p{N}])/iu,
  ];

  const OTHER_SETTINGS_SECTIONS_RE =
    /(?:^|[^\p{L}\p{N}])(?:Preferences|System|Projects|Agent|Appearance|Параметры|Настройки|Система|Проекты|Агент|Внешний вид)(?=$|[^\p{L}\p{N}])/iu;

  const REFERENCE_ICON_TAB_RE =
    /^(?:appearance|voice|keyboard shortcuts|shortcuts|notifications|permissions|browser|environments|customizations?|account|models(?:\s*&\s*usage)?|usage|agent|editor|terminal|privacy|about|внешний вид|голос|сочетания клавиш|уведомления|права доступа|разрешения|браузер|окружения|среды|кастомизация|аккаунт|модели|использование|агент|редактор|терминал|конфиденциальность|о программе)$/i;
  const REFERENCE_ANY_TAB_RE =
    /^(?:general|appearance|voice|keyboard shortcuts|shortcuts|notifications|permissions|browser|environments|customizations?|account|models(?:\s*&\s*usage)?|usage|agent|editor|terminal|privacy|about|общие|внешний вид|голос|сочетания клавиш|уведомления|права доступа|разрешения|браузер|окружения|среды|кастомизация|аккаунт|модели|использование|агент|редактор|терминал|конфиденциальность|о программе)$/i;

  let mountedDialog = null;
  let hasMountedConvoAnchor = false;
  let navContainer = null;
  let rightPane = null;
  let nativeNavColumn = null;
  let nativeRightColumn = null;
  let activeSection = ''; // '' (нативная вкладка) | 'mods' | 'catalog' | 'mod:<id>'
  let lastNavSignature = '';
  let searchQuery = '';
  let statusNotice = '';
  let noticeTimerId = 0;
  let popupBackdrop = null;
  let popupModId = '';
  let domObserver = null;
  let scanFrameId = 0;
  let unsubscribeCore = null;
  let hiddenFileInput = null;
  let nativeClickCaptureHandler = null;
  let settingsButtonClickHandler = null;
  let popstateHandler = null;
  let navStyleMetrics = null;
  let rightPaneMetrics = null;
  let activeSelectCleanup = null;
  let isRelationsCollapsed = false;
  let activeRelationTooltip = null;

  // Состояние подстраницы «Каталог модов»
  let catalogData = null;
  let isCatalogLoading = false;
  let catalogLoadError = '';
  let catalogSearchQuery = '';
  let catalogFilter = 'all'; // 'all' | 'available' | 'installed' | 'updates'
  let isGithubUrlBarOpen = false;
  let githubUrlDraft = '';
  let githubSubpathDraft = '';
  let isGithubInstalling = false;
  let isSourcesPanelOpen = false;
  let newSourceUrlDraft = '';
  let isUpdatingAll = false;
  const busyCatalogModIds = new Set();

  /**
   * Скрывает всплывающую подсказку тега связи (если она открыта).
   */
  function hideRelationTooltip() {
    if (!activeRelationTooltip) {
      return;
    }
    try {
      activeRelationTooltip.remove();
    } catch {
      // Подсказка могла быть уже удалена
    }
    activeRelationTooltip = null;
  }

  /**
   * Показывает компактную тематическую подсказку рядом с тегом связи при наведении или фокусе.
   */
  function showRelationTooltip(anchorElement, { title, statusText, reason, clickable }) {
    hideRelationTooltip();
    if (!anchorElement || !anchorElement.isConnected) {
      return;
    }

    const tooltipElement = document.createElement('div');
    tooltipElement.className = 'ag-cr-rel-tooltip';
    tooltipElement.setAttribute('role', 'tooltip');
    tooltipElement.setAttribute('data-ag-cr-owned', '1');
    tooltipElement.innerHTML = `
      <div class="ag-cr-rel-tooltip-head">
        <span class="ag-cr-rel-tooltip-title">${escapeHtml(title)}</span>
        <span class="ag-cr-rel-tooltip-status">${escapeHtml(statusText)}</span>
      </div>
      ${reason ? `<div class="ag-cr-rel-tooltip-reason">${escapeHtml(reason)}</div>` : ''}
      ${clickable ? `<div class="ag-cr-rel-tooltip-hint">${escapeHtml(tr('Нажмите, чтобы открыть настройки мода', 'Click to open mod settings'))}</div>` : ''}
    `;

    tooltipElement.style.visibility = 'hidden';
    document.body.appendChild(tooltipElement);
    activeRelationTooltip = tooltipElement;

    const anchorRect = anchorElement.getBoundingClientRect();
    const tooltipWidth = tooltipElement.offsetWidth;
    const tooltipHeight = tooltipElement.offsetHeight;
    const viewportWidth = window.innerWidth || 1280;
    const viewportHeight = window.innerHeight || 800;

    let leftPx = Math.round(anchorRect.left);
    if (leftPx + tooltipWidth > viewportWidth - 10) {
      leftPx = Math.max(10, viewportWidth - tooltipWidth - 10);
    }
    let topPx = Math.round(anchorRect.bottom + 6);
    if (topPx + tooltipHeight > viewportHeight - 10 && anchorRect.top - tooltipHeight - 6 >= 10) {
      topPx = Math.round(anchorRect.top - tooltipHeight - 6);
    }

    tooltipElement.style.left = `${Math.max(10, leftPx)}px`;
    tooltipElement.style.top = `${Math.max(10, topPx)}px`;
    tooltipElement.style.visibility = 'visible';
  }

  /**
   * Закрывает открытое выпадающее меню кастомного select (если есть).
   */
  function closeActiveSelectMenu() {
    if (!activeSelectCleanup) {
      return;
    }
    const cleanupFn = activeSelectCleanup;
    activeSelectCleanup = null;
    try {
      cleanupFn();
    } catch {
      // Меню могло быть уже удалено при закрытии окна настроек
    }
  }

  /**
   * Показывает временное статусное уведомление в верхней части панели Creative Mods.
   */
  function showNotice(message, durationMs = DEFAULT_NOTICE_DURATION_MS) {
    statusNotice = String(message || '');
    if (noticeTimerId) {
      clearTimeout(noticeTimerId);
      noticeTimerId = 0;
    }
    if (statusNotice && durationMs > 0) {
      noticeTimerId = setTimeout(() => {
        statusNotice = '';
        noticeTimerId = 0;
        renderPane();
      }, durationMs);
    }
    renderPane();
  }

  /**
   * Проверяет, имеет ли CSS-фон видимую непрозрачность (не transparent и alpha > 0.01).
   */
  function hasVisibleBackground(backgroundColor) {
    if (!backgroundColor || backgroundColor === 'transparent' || backgroundColor === 'rgba(0, 0, 0, 0)') {
      return false;
    }
    const rgbaMatch = backgroundColor.match(/rgba?\([^,]+,[^,]+,[^,]+(?:,\s*([\d.]+))?\)/i);
    if (!rgbaMatch) {
      return true;
    }
    return rgbaMatch[1] === undefined || parseFloat(rgbaMatch[1]) > 0.01;
  }

  // ==========================================================================
  // 2. Поиск нативного окна Settings и синхронизация его геометрии
  // ==========================================================================

  /**
   * Подсчитывает количество характерных разделов настроек Antigravity в тексте контейнера.
   */
  function countSettingsMarkers(textContent) {
    let hitCount = 0;
    for (let i = 0; i < SETTINGS_MARKER_INDIVIDUAL_PATTERNS.length; i += 1) {
      if (SETTINGS_MARKER_INDIVIDUAL_PATTERNS[i].test(textContent)) {
        hitCount += 1;
      }
    }
    return hitCount;
  }

  /**
   * Ищет внутри диалога настроек две основные горизонтальные колонки: левую навигацию и правый контент.
   */
  function findSettingsTwoColumnSplit(dialogElement, dialogRect) {
    const searchDepthFirst = (node, depth) => {
      if (!node || depth > 8 || !node.children) {
        return null;
      }
      const tallChildren = Array.from(node.children).filter((child) => {
        if (child.hasAttribute?.('data-ag-cr-owned')) {
          return false;
        }
        const childRect = child.getBoundingClientRect?.();
        return childRect && childRect.width >= 120 && childRect.height >= dialogRect.height * 0.55;
      });

      if (tallChildren.length >= 2) {
        const sortedByLeft = tallChildren.sort(
          (firstEl, secondEl) => firstEl.getBoundingClientRect().left - secondEl.getBoundingClientRect().left
        );
        const leftRect = sortedByLeft[0].getBoundingClientRect();
        const rightRect = sortedByLeft[sortedByLeft.length - 1].getBoundingClientRect();
        const isTwoPaneLayout =
          leftRect.width >= 120 &&
          leftRect.width <= 420 &&
          rightRect.width >= 240 &&
          rightRect.left >= leftRect.right - 12;
        if (isTwoPaneLayout) {
          return {
            leftCol: sortedByLeft[0],
            rightCol: sortedByLeft[sortedByLeft.length - 1],
          };
        }
      }

      for (let i = 0; i < node.children.length; i += 1) {
        const nestedResult = searchDepthFirst(node.children[i], depth + 1);
        if (nestedResult) {
          return nestedResult;
        }
      }
      return null;
    };

    return searchDepthFirst(dialogElement, 0);
  }

  /**
   * Находит самый компактный элемент в списке, чей текст соответствует регулярному выражению.
   */
  function findSmallestElementMatchingText(elementList, pattern) {
    let bestElement = null;
    let smallestArea = Infinity;
    for (let i = 0; i < elementList.length; i += 1) {
      const element = elementList[i];
      const text = String(element.textContent || '').trim();
      if (!pattern.test(text)) {
        continue;
      }
      const rect = element.getBoundingClientRect?.();
      if (!rect || rect.width < 36 || rect.height < 12 || rect.height > 54) {
        continue;
      }
      const area = rect.width * rect.height;
      if (area < smallestArea) {
        smallestArea = area;
        bestElement = element;
      }
    }
    return bestElement;
  }

  /**
   * Проверяет, помечена ли нативная кнопка навигации атрибутами активного состояния.
   */
  function isMarkedAsActiveNav(element) {
    return (
      element.getAttribute?.('aria-current') === 'page' ||
      element.getAttribute?.('aria-selected') === 'true' ||
      element.getAttribute?.('data-active') === 'true' ||
      element.getAttribute?.('data-state') === 'active'
    );
  }

  /**
   * Находит открытое окно Settings Antigravity и определяет якорную точку для вставки «Creative Mods»
   * прямо под разделом «Conversations» (или внизу списка вкладок), а также эталонные кнопки для замеров.
   */
  function findNativeSettingsDialog() {
    const candidates = [];
    const seenElements = new Set();
    const addCandidate = (element) => {
      if (!element || !element.isConnected || seenElements.has(element) || element.closest?.('.ag-cr-popup-backdrop')) {
        return;
      }
      seenElements.add(element);
      candidates.push(element);
    };

    document
      .querySelectorAll(
        '[role="dialog"], [aria-modal="true"], [data-testid*="settings-modal" i], [data-testid*="settings-dialog" i], [data-testid*="settings-view" i], [data-testid*="settings-page" i]'
      )
      .forEach(addCandidate);

    const isSettingsUrl = /\/settings(?:\/|$)/i.test(String(location?.pathname || ''));
    if (isSettingsUrl) {
      addCandidate(document.querySelector('[data-testid="sidebar-split"]'));
      addCandidate(document.getElementById('root')?.firstElementChild);
      addCandidate(document.body);
    }

    for (let i = 0; i < candidates.length; i += 1) {
      const dialogElement = candidates[i];
      if (dialogElement.querySelector?.('[data-testid="conversation-view"]') && !isSettingsUrl) {
        continue;
      }
      const dialogRect = dialogElement.getBoundingClientRect?.();
      if (!dialogRect || dialogRect.width < 420 || dialogRect.height < 300) {
        continue;
      }

      const searchInput = dialogElement.querySelector(
        'input[placeholder*="Search settings" i], input[placeholder*="Поиск" i], input[type="search"]'
      );
      const markerHits = countSettingsMarkers(dialogElement.textContent || '');
      const looksLikeSettings = Boolean(searchInput) || markerHits >= 3 || (isSettingsUrl && markerHits >= 2);
      if (!looksLikeSettings) {
        continue;
      }

      const columns = findSettingsTwoColumnSplit(dialogElement, dialogRect);
      if (!columns) {
        continue;
      }
      const { leftCol, rightCol } = columns;

      const leftButtons = Array.from(leftCol.querySelectorAll('button, a, [role="button"]')).filter(
        (element) => !element.closest?.('[data-ag-cr-owned="1"]')
      );
      const allLeftElements = Array.from(
        leftCol.querySelectorAll('button, a, [role="button"], div, span, p, h1, h2, h3, h4, label')
      ).filter((element) => !element.closest?.('[data-ag-cr-owned="1"]'));

      const feedbackElement =
        findSmallestElementMatchingText(leftButtons, /^(?:give feedback|send feedback|обратная связь|отправить отзыв)$/i) ||
        findSmallestElementMatchingText(allLeftElements, /^(?:give feedback|send feedback|обратная связь|отправить отзыв)$/i);
      const notInProjectLabel = findSmallestElementMatchingText(allLeftElements, /^(?:not in project|без проекта|вне проекта)$/i);
      const systemLabel = findSmallestElementMatchingText(allLeftElements, /^(?:system|система|preferences|параметры|настройки)$/i);
      const browserButton = findSmallestElementMatchingText(leftButtons, /^(?:browser|браузер)$/i);

      // Предпочитаем настоящую <button> для пункта «Conversations», чтобы не цепляться за внутренний <span>
      let conversationsButton = findSmallestElementMatchingText(leftButtons, /^(?:conversations|разговоры|диалоги)$/i);
      if (!conversationsButton) {
        conversationsButton = findSmallestElementMatchingText(allLeftElements, /^(?:conversations|разговоры|диалоги)$/i);
        if (conversationsButton) {
          const interactiveParent = conversationsButton.closest?.('button, a, [role="button"]');
          if (interactiveParent && leftCol.contains(interactiveParent)) {
            conversationsButton = interactiveParent;
          }
        }
      }

      // Ищем НЕАКТИВНУЮ нативную кнопку с SVG-иконкой как эталон размеров/шрифта (без жирного веса активной вкладки)
      let refIconBtn = null;
      let refActiveBtn = null;
      let lastNavBtn = null;
      const leftColumnRect = leftCol.getBoundingClientRect();

      for (let btnIndex = 0; btnIndex < leftButtons.length; btnIndex += 1) {
        const button = leftButtons[btnIndex];
        const buttonText = String(button.textContent || '').trim();
        const buttonRect = button.getBoundingClientRect?.();
        if (!buttonRect || buttonRect.width < 70 || buttonRect.height < 22 || buttonRect.height > 48) {
          continue;
        }
        if (
          !buttonText ||
          /@/.test(buttonText) ||
          /^(?:give feedback|send feedback|обратная связь|отправить отзыв|back|назад|sign out|выйти)$/i.test(buttonText)
        ) {
          continue;
        }
        if (feedbackElement && buttonRect.top >= feedbackElement.getBoundingClientRect().top - 4) {
          continue;
        }
        if (buttonRect.top < leftColumnRect.bottom - 90) {
          lastNavBtn = button;
        }

        let backgroundColor = '';
        try {
          backgroundColor = getComputedStyle(button).backgroundColor;
        } catch {
          // Игнорируем ошибку чтения стиля
        }

        const isActiveStyle = hasVisibleBackground(backgroundColor) || isMarkedAsActiveNav(button);
        if (
          !refActiveBtn &&
          isActiveStyle &&
          (button.querySelector('svg') || REFERENCE_ANY_TAB_RE.test(buttonText) || /^(?:conversations|разговоры|диалоги|общие)$/i.test(buttonText))
        ) {
          refActiveBtn = button;
        }
        if (!refIconBtn && !isActiveStyle && button.querySelector('svg') && REFERENCE_ICON_TAB_RE.test(buttonText)) {
          refIconBtn = button;
        }
      }

      if (!refIconBtn) {
        refIconBtn =
          leftButtons.find(
            (button) => !isMarkedAsActiveNav(button) && button.querySelector('svg') && REFERENCE_ANY_TAB_RE.test(String(button.textContent || '').trim())
          ) || null;
      }

      const anchorBtn =
        conversationsButton ||
        lastNavBtn ||
        refIconBtn ||
        findSmallestElementMatchingText(leftButtons, /^(?:environments|customizations?|browser|appearance|general|окружения|среды|кастомизация|браузер|внешний вид|общие)$/i);

      let navParent = null;
      let insertBeforeNode = null;

      if (anchorBtn) {
        // Поднимаемся только внутри компактной секции «NOT IN PROJECT + Conversations» (высота <= 120px)
        let sectionWrapper = anchorBtn;
        while (sectionWrapper.parentElement && sectionWrapper.parentElement !== leftCol) {
          const parentElement = sectionWrapper.parentElement;
          if (feedbackElement && parentElement.contains(feedbackElement)) {
            break;
          }
          const parentRect = parentElement.getBoundingClientRect?.();
          const hasOtherSections = OTHER_SETTINGS_SECTIONS_RE.test(String(parentElement.textContent || ''));
          if (hasOtherSections || !parentRect || parentRect.height > 120) {
            break;
          }
          sectionWrapper = parentElement;
        }
        if (sectionWrapper.parentElement) {
          navParent = sectionWrapper.parentElement;
          insertBeforeNode = sectionWrapper.nextSibling;
        }
      }

      if (!navParent && feedbackElement) {
        let feedbackWrapper = feedbackElement;
        while (feedbackWrapper.parentElement && feedbackWrapper.parentElement !== leftCol) {
          const parentElement = feedbackWrapper.parentElement;
          if (anchorBtn && parentElement.contains(anchorBtn)) {
            break;
          }
          feedbackWrapper = parentElement;
        }
        if (feedbackWrapper.parentElement) {
          navParent = feedbackWrapper.parentElement;
          insertBeforeNode = feedbackWrapper;
        }
      }

      if (!navParent) {
        navParent = leftCol;
      }

      return {
        dialog: dialogElement,
        leftCol,
        navParent,
        insertBeforeNode,
        anchorBtn,
        hasConvoAnchor: Boolean(conversationsButton),
        refIconBtn,
        refActiveBtn,
        sectionHeaderEl: notInProjectLabel || systemLabel,
        systemLabel,
        browserBtn: browserButton,
        rightCol,
      };
    }

    return null;
  }

  /**
   * Полностью отвязывает наши элементы меню и правой панели от закрытого окна Settings.
   */
  function detachFromDialog() {
    closeActiveSelectMenu();
    hideRelationTooltip();

    if (nativeNavColumn && nativeClickCaptureHandler) {
      try {
        nativeNavColumn.removeEventListener('click', nativeClickCaptureHandler, true);
      } catch {
        // Колонка навигации могла быть уже удалена React
      }
    }
    nativeClickCaptureHandler = null;

    if (mountedDialog) {
      try {
        mountedDialog.removeAttribute('data-ag-cr-settings-active');
      } catch {
        // Диалог мог быть уже удалён
      }
    }
    if (nativeNavColumn) {
      syncMutedNativeActiveBtn(false);
      try {
        nativeNavColumn.removeAttribute('data-ag-cr-native-nav');
      } catch {
        // Игнорируем ошибку на отсоединённом элементе
      }
    }
    if (navContainer) {
      try {
        navContainer.remove();
      } catch {
        // Контейнер мог быть уже удалён
      }
      navContainer = null;
    }
    if (rightPane) {
      try {
        rightPane.remove();
      } catch {
        // Правая панель могла быть уже удалена
      }
      rightPane = null;
    }

    mountedDialog = null;
    hasMountedConvoAnchor = false;
    nativeNavColumn = null;
    nativeRightColumn = null;
    activeSection = '';
    lastNavSignature = '';
    navStyleMetrics = null;
    rightPaneMetrics = null;
  }

  /**
   * При открытии нашего раздела временно снимает активную подсветку с нативной вкладки Settings,
   * чтобы одновременно не светились два пункта меню.
   */
  function syncMutedNativeActiveBtn(shouldSuppress) {
    if (!nativeNavColumn) {
      return;
    }
    try {
      nativeNavColumn.querySelectorAll('[data-ag-cr-muted-active="1"]').forEach((element) => {
        element.removeAttribute('data-ag-cr-muted-active');
      });
      if (!shouldSuppress) {
        return;
      }

      const navButtons = nativeNavColumn.querySelectorAll('button, a, [role="button"]');
      for (let i = 0; i < navButtons.length; i += 1) {
        const button = navButtons[i];
        if (button.closest?.('[data-ag-cr-owned="1"]')) {
          continue;
        }
        const rect = button.getBoundingClientRect?.();
        if (!rect || rect.width < 80 || rect.height < 22 || rect.height > 48) {
          continue;
        }
        const backgroundColor = getComputedStyle(button).backgroundColor || '';
        if (hasVisibleBackground(backgroundColor)) {
          button.setAttribute('data-ag-cr-muted-active', '1');
        }
      }
    } catch {
      // Игнорируем ошибку чтения стилей при закрытии диалога
    }
  }

  /**
   * Переключает активный раздел нашей панели: `''` (скрыть), `'mods'` (список) или `'mod:<id>'` (настройки мода).
   */
  function setActiveSection(nextSection) {
    closeActiveSelectMenu();
    hideRelationTooltip();
    const previousSection = activeSection;
    activeSection = nextSection || '';

    if (mountedDialog) {
      if (activeSection) {
        mountedDialog.setAttribute('data-ag-cr-settings-active', '1');
      } else {
        mountedDialog.removeAttribute('data-ag-cr-settings-active');
      }
    }

    syncMutedNativeActiveBtn(Boolean(activeSection));

    if (rightPane) {
      if (activeSection && nativeRightColumn?.isConnected) {
        measureRightPaneMetrics(nativeRightColumn);
      }
      rightPane.classList.toggle('is-open', Boolean(activeSection));
      if (previousSection !== activeSection) {
        rightPane.scrollTop = 0;
      }
    }

    renderNav();
    if (activeSection === 'catalog' && !catalogData && !isCatalogLoading) {
      void loadCatalogData(false);
    }
    if (activeSection) {
      renderPane(true);
    }
  }

  /**
   * Находит первую непустую текстовую ноду внутри элемента и возвращает её координату `left` и родителя.
   */
  function getFirstTextInfo(element) {
    if (!element) {
      return null;
    }
    try {
      const treeWalker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      let textNode = treeWalker.nextNode();
      while (textNode) {
        if (textNode.nodeValue && textNode.nodeValue.trim()) {
          const textRange = document.createRange();
          textRange.selectNodeContents(textNode);
          const rect = textRange.getBoundingClientRect();
          if (rect && rect.width > 0) {
            return { left: rect.left, el: textNode.parentElement || element };
          }
        }
        textNode = treeWalker.nextNode();
      }
    } catch {
      // Игнорируем ошибку TreeWalker на отсоединённом узле
    }
    return null;
  }

  /**
   * Применяет измеренные метрики отступов, типографики и свитчей к правой панели Creative Mods.
   */
  function applyRightPaneMetrics() {
    if (!rightPane || !rightPaneMetrics) {
      return;
    }
    const metrics = rightPaneMetrics;
    if (metrics.padTop) rightPane.style.setProperty('--ag-cr-pane-pad-t', metrics.padTop);
    if (metrics.padLeft) rightPane.style.setProperty('--ag-cr-pane-pad-l', metrics.padLeft);
    if (metrics.padRight) rightPane.style.setProperty('--ag-cr-pane-pad-r', metrics.padRight);
    if (metrics.h1Size) rightPane.style.setProperty('--ag-cr-h1-size', metrics.h1Size);
    if (metrics.h1Weight) rightPane.style.setProperty('--ag-cr-h1-weight', metrics.h1Weight);
    if (metrics.h1LineHeight) rightPane.style.setProperty('--ag-cr-h1-lh', metrics.h1LineHeight);
    if (metrics.cardRadius) rightPane.style.setProperty('--ag-cr-card-radius', metrics.cardRadius);
    if (metrics.switchWidth) rightPane.style.setProperty('--ag-cr-sw-w', metrics.switchWidth);
    if (metrics.switchHeight) rightPane.style.setProperty('--ag-cr-sw-h', metrics.switchHeight);
    if (metrics.switchKnob) rightPane.style.setProperty('--ag-cr-sw-knob', metrics.switchKnob);
    if (metrics.switchPad) rightPane.style.setProperty('--ag-cr-sw-pad', metrics.switchPad);
    if (metrics.switchTravel) rightPane.style.setProperty('--ag-cr-sw-travel', metrics.switchTravel);
  }

  /**
   * Снимает геометрические мерки с нативной правой колонки Settings (отступы, заголовки, тумблеры, радиусы).
   * Цвета принципиально НЕ копирует — они всегда живые через CSS-переменные текущей темы Antigravity.
   */
  function measureRightPaneMetrics(rightColumnElement) {
    if (!rightColumnElement || !rightColumnElement.isConnected || !rightPane) {
      return;
    }

    try {
      const columnRect = rightColumnElement.getBoundingClientRect?.();
      if (!columnRect || columnRect.width < 260) {
        return;
      }

      const nextMetrics = { ...(rightPaneMetrics || {}) };

      // 1. Заголовок раздела и горизонтальные поля контента
      const headings = rightColumnElement.querySelectorAll('h1, h2');
      let nativeHeading = null;
      for (let i = 0; i < headings.length; i += 1) {
        const heading = headings[i];
        if (heading.closest?.('[data-ag-cr-owned="1"]')) {
          continue;
        }
        const rect = heading.getBoundingClientRect?.();
        if (rect && rect.width >= 30 && rect.height >= 16 && rect.top >= columnRect.top - 4 && rect.top < columnRect.top + 140) {
          nativeHeading = heading;
          break;
        }
      }

      if (nativeHeading) {
        const headingRect = nativeHeading.getBoundingClientRect();
        const headingStyle = getComputedStyle(nativeHeading);
        const fontSizePx = parseFloat(headingStyle.fontSize);
        if (Number.isFinite(fontSizePx) && fontSizePx >= 15 && fontSizePx <= 28) {
          nextMetrics.h1Size = `${fontSizePx}px`;
          nextMetrics.h1Weight = headingStyle.fontWeight || '600';
          nextMetrics.h1LineHeight = headingStyle.lineHeight || '1.3';
        }

        const topPadding = Math.round(headingRect.top - columnRect.top);
        if (topPadding >= 14 && topPadding <= 64) {
          nextMetrics.padTop = `${topPadding}px`;
        }

        let contentLeft = headingRect.left;
        let contentRight = null;
        let ancestor = nativeHeading.parentElement;
        while (ancestor && ancestor !== rightColumnElement) {
          const boxRect = ancestor.getBoundingClientRect();
          const boxStyle = getComputedStyle(ancestor);
          const innerLeft = boxRect.left + (parseFloat(boxStyle.paddingLeft) || 0);
          const innerRight = boxRect.right - (parseFloat(boxStyle.paddingRight) || 0);
          const innerWidth = innerRight - innerLeft;
          const isContentColumn =
            innerWidth >= 320 &&
            innerWidth <= columnRect.width - 24 &&
            innerLeft >= columnRect.left + 12 &&
            innerRight <= columnRect.right - 12;
          if (isContentColumn) {
            contentLeft = innerLeft;
            contentRight = innerRight;
            break;
          }
          ancestor = ancestor.parentElement;
        }

        const padLeft = Math.round(contentLeft - columnRect.left);
        const padRight = contentRight !== null ? Math.round(columnRect.right - contentRight) : padLeft;
        if (padLeft >= 16 && padLeft <= 120) {
          nextMetrics.padLeft = `${padLeft}px`;
        }
        if (padRight >= 16 && padRight <= 120) {
          nextMetrics.padRight = `${padRight}px`;
        }
      }

      // 2. Точная геометрия нативного тумблера [role="switch"]
      const nativeSwitches = rightColumnElement.querySelectorAll(
        '[role="switch"], button[aria-checked="true"], button[aria-checked="false"]'
      );
      for (let i = 0; i < nativeSwitches.length; i += 1) {
        const switchElement = nativeSwitches[i];
        if (switchElement.closest?.('[data-ag-cr-owned="1"]')) {
          continue;
        }
        const switchRect = switchElement.getBoundingClientRect?.();
        const isSwitchShape =
          switchRect &&
          switchRect.width >= 24 &&
          switchRect.width <= 56 &&
          switchRect.height >= 12 &&
          switchRect.height <= 32 &&
          switchRect.width >= switchRect.height * 1.35;
        if (!isSwitchShape) {
          continue;
        }

        const switchWidth = Math.round(switchRect.width);
        const switchHeight = Math.round(switchRect.height);
        const knobElement = switchElement.querySelector('span, div') || switchElement.firstElementChild;
        const knobRect = knobElement?.getBoundingClientRect?.();
        let knobSize = Math.max(10, switchHeight - 4);
        if (
          knobRect &&
          knobRect.width >= 10 &&
          knobRect.width <= switchHeight - 2 &&
          knobRect.height >= 10 &&
          knobRect.height <= switchHeight - 2
        ) {
          knobSize = Math.round(Math.min(knobRect.width, knobRect.height));
        }

        const switchPad = Math.max(1, (switchHeight - knobSize) / 2);
        const switchTravel = Math.max(8, switchWidth - knobSize - switchPad * 2);
        nextMetrics.switchWidth = `${switchWidth}px`;
        nextMetrics.switchHeight = `${switchHeight}px`;
        nextMetrics.switchKnob = `${knobSize}px`;
        nextMetrics.switchPad = `${switchPad}px`;
        nextMetrics.switchTravel = `${switchTravel}px`;
        break;
      }

      // 3. Радиус скругления нативных карточек/списков
      const containerBlocks = rightColumnElement.querySelectorAll('div, section');
      for (let i = 0; i < containerBlocks.length && i < 160; i += 1) {
        const block = containerBlocks[i];
        if (block.closest?.('[data-ag-cr-owned="1"]')) {
          continue;
        }
        const blockRect = block.getBoundingClientRect?.();
        if (!blockRect || blockRect.width < 320 || blockRect.height < 48) {
          continue;
        }
        const blockStyle = getComputedStyle(block);
        const borderWidth = parseFloat(blockStyle.borderTopWidth) || 0;
        const borderRadius = parseFloat(blockStyle.borderRadius) || 0;
        if (borderWidth > 0 && blockStyle.borderTopStyle !== 'none' && borderRadius >= 4 && borderRadius <= 16) {
          nextMetrics.cardRadius = `${Math.round(borderRadius)}px`;
          if (!nextMetrics.padLeft) {
            const fallbackPadLeft = Math.round(blockRect.left - columnRect.left);
            const fallbackPadRight = Math.round(columnRect.right - blockRect.right);
            if (fallbackPadLeft >= 16 && fallbackPadLeft <= 120) {
              nextMetrics.padLeft = `${fallbackPadLeft}px`;
            }
            if (fallbackPadRight >= 16 && fallbackPadRight <= 120) {
              nextMetrics.padRight = `${fallbackPadRight}px`;
            }
          }
          break;
        }
      }

      rightPaneMetrics = nextMetrics;
      applyRightPaneMetrics();
    } catch {
      // Игнорируем ошибку замеров при анимации открытия/закрытия модалки
    }
  }

  /**
   * Применяет вычисленную геометрию и типографику к секции «ANTIGRAVITY CREATIVE» в левом меню Settings.
   */
  function applyNavStyleMetrics() {
    if (!navContainer || !navStyleMetrics) {
      return;
    }
    const metrics = navStyleMetrics;
    navContainer.style.marginTop = metrics.sectionMarginTop;
    navContainer.style.paddingLeft = metrics.insetLeft;
    navContainer.style.paddingRight = metrics.insetRight;
    navContainer.style.setProperty('--ag-cr-nav-radius', metrics.buttonRadius);
    navContainer.style.setProperty('--ag-cr-nav-weight', metrics.fontWeight);
    navContainer.style.setProperty('--ag-cr-nav-font-size', metrics.fontSize);
    navContainer.style.setProperty('--ag-cr-nav-line-height', metrics.lineHeight);
    navContainer.style.setProperty('--ag-cr-nav-letter-spacing', metrics.letterSpacing);
    navContainer.style.setProperty('--ag-cr-nav-icon-size', metrics.iconSize);
    navContainer.style.setProperty('--ag-cr-nav-icon-gap', metrics.iconGap);
    if (metrics.activeWeight) {
      navContainer.style.setProperty('--ag-cr-nav-active-weight', metrics.activeWeight);
    }

    const titleElement = navContainer.querySelector('.ag-cr-settings-nav-title');
    if (titleElement) {
      titleElement.style.paddingLeft = metrics.headerPadLeft;
      titleElement.style.paddingBottom = metrics.headerPadBottom;
      titleElement.style.fontSize = metrics.headerFontSize;
      titleElement.style.fontWeight = metrics.headerFontWeight;
      titleElement.style.letterSpacing = metrics.headerLetterSpacing;
      titleElement.style.lineHeight = metrics.headerLineHeight;
    }

    const navButton = navContainer.querySelector('.ag-cr-settings-nav-btn');
    if (navButton) {
      navButton.style.paddingTop = metrics.buttonPadTop;
      navButton.style.paddingBottom = metrics.buttonPadBottom;
      navButton.style.paddingLeft = metrics.buttonPadLeft;
      navButton.style.paddingRight = metrics.buttonPadRight;
      navButton.style.minHeight = metrics.buttonHeight;
    }
  }

  /**
   * Выравнивает наш блок в левом меню Settings пиксель-в-пиксель под нативную кнопку навигации.
   */
  function alignNavToNativeButton(foundDialog) {
    if (!navContainer || !foundDialog?.anchorBtn) {
      return;
    }

    try {
      const anchorRect = foundDialog.anchorBtn.getBoundingClientRect();
      const navRect = navContainer.getBoundingClientRect();
      if (anchorRect.width < 40 || navRect.width < 40) {
        return;
      }

      // Если flex-растяжение создало пропасть между Conversations и нашим блоком — ставим прямо за anchorBtn
      if (navRect.top - anchorRect.bottom > 48 && foundDialog.anchorBtn.parentElement) {
        foundDialog.anchorBtn.parentElement.insertBefore(navContainer, foundDialog.anchorBtn.nextSibling);
      }

      const pillRef = foundDialog.refIconBtn || foundDialog.anchorBtn;
      const pillRect = pillRef.getBoundingClientRect();
      const updatedNavRect = navContainer.getBoundingClientRect();
      const buttonStyle = getComputedStyle(pillRef);
      const activeButtonStyle = foundDialog.refActiveBtn ? getComputedStyle(foundDialog.refActiveBtn) : null;
      const headerStyle = foundDialog.sectionHeaderEl ? getComputedStyle(foundDialog.sectionHeaderEl) : null;

      // Учитываем возможный CSS transform: scale() во время анимации появления диалога
      const scaleX = pillRef.offsetWidth > 0 ? (pillRect.width / pillRef.offsetWidth) : 1;
      const safeScale = scaleX > 0.2 ? scaleX : 1;

      const insetLeft = Math.max(0, Math.round((pillRect.left - updatedNavRect.left) / safeScale));
      const insetRight = Math.max(0, Math.round((updatedNavRect.right - pillRect.right) / safeScale));

      const parsePositiveRadius = (value) => (parseFloat(value) > 0 ? value : '');
      const buttonRadius =
        parsePositiveRadius(buttonStyle.borderRadius) ||
        parsePositiveRadius(activeButtonStyle?.borderRadius) ||
        '8px';

      const refSvg = pillRef.querySelector('svg');
      const svgRect = refSvg ? refSvg.getBoundingClientRect() : null;
      const textInfo = getFirstTextInfo(pillRef);
      const activeTextInfo = getFirstTextInfo(foundDialog.refActiveBtn);
      const headerTextInfo = getFirstTextInfo(foundDialog.sectionHeaderEl);

      const textStyle = textInfo?.el ? getComputedStyle(textInfo.el) : buttonStyle;
      const activeTextStyle = activeTextInfo?.el ? getComputedStyle(activeTextInfo.el) : activeButtonStyle;
      const headerTextStyle = headerTextInfo?.el ? getComputedStyle(headerTextInfo.el) : headerStyle;
      const textLeft = textInfo ? textInfo.left : null;
      const headerTextLeft = headerTextInfo ? headerTextInfo.left : null;

      let buttonPadLeftPx = parseFloat(buttonStyle.paddingLeft) || 10;
      if (svgRect) {
        buttonPadLeftPx = Math.max(0, Math.round((svgRect.left - pillRect.left) / safeScale));
      } else if (textLeft !== null) {
        buttonPadLeftPx = Math.max(0, Math.round((textLeft - pillRect.left) / safeScale));
      }

      const iconSizePx = svgRect && svgRect.width >= 10 && svgRect.width <= 22
        ? Math.round(svgRect.width / safeScale)
        : 15;
      const iconGapPx = svgRect && textLeft !== null && textLeft > svgRect.right
        ? Math.max(4, Math.min(18, Math.round((textLeft - svgRect.right) / safeScale)))
        : (parseFloat(buttonStyle.columnGap || buttonStyle.gap) || 10);
      const headerPadLeftPx = headerTextLeft !== null
        ? Math.max(0, Math.round((headerTextLeft - pillRect.left) / safeScale))
        : buttonPadLeftPx;
      const buttonPadRightPx = Math.max(0, Math.round(parseFloat(buttonStyle.paddingRight) || buttonPadLeftPx));

      let headerPadBottomPx = 6;
      if (foundDialog.sectionHeaderEl && foundDialog.anchorBtn) {
        const headerRect = foundDialog.sectionHeaderEl.getBoundingClientRect();
        const convoRect = foundDialog.anchorBtn.getBoundingClientRect();
        const rawPadBottom = parseFloat(headerStyle?.paddingBottom) || 0;
        const measuredGap = Math.round(rawPadBottom + Math.max(0, (convoRect.top - headerRect.bottom) / safeScale));
        if (measuredGap >= 2 && measuredGap <= 20) {
          headerPadBottomPx = measuredGap;
        }
      }

      let sectionGapPx = 18;
      if (foundDialog.browserBtn && foundDialog.systemLabel) {
        const browserRect = foundDialog.browserBtn.getBoundingClientRect();
        const systemRect = foundDialog.systemLabel.getBoundingClientRect();
        const rawPadTop = parseFloat(getComputedStyle(foundDialog.systemLabel).paddingTop) || 0;
        const measuredSectionGap = Math.round(rawPadTop + Math.max(0, (systemRect.top - browserRect.bottom) / safeScale));
        if (measuredSectionGap >= 10 && measuredSectionGap <= 34) {
          sectionGapPx = measuredSectionGap;
        }
      }

      const parsedInactiveWeight = parseInt(textStyle.fontWeight || buttonStyle.fontWeight || '400', 10);
      const safeInactiveWeight =
        Number.isFinite(parsedInactiveWeight) && parsedInactiveWeight >= 300 && parsedInactiveWeight <= 450
          ? String(parsedInactiveWeight)
          : '400';

      const parsedActiveWeight = parseInt(activeTextStyle?.fontWeight || activeButtonStyle?.fontWeight || '500', 10);
      const safeActiveWeight =
        Number.isFinite(parsedActiveWeight) && parsedActiveWeight >= 450 && parsedActiveWeight <= 650
          ? String(parsedActiveWeight)
          : '500';

      navStyleMetrics = {
        sectionMarginTop: `${sectionGapPx}px`,
        insetLeft: `${insetLeft}px`,
        insetRight: `${insetRight}px`,
        buttonRadius,
        buttonPadTop: buttonStyle.paddingTop || '6px',
        buttonPadBottom: buttonStyle.paddingBottom || '6px',
        buttonPadLeft: `${buttonPadLeftPx}px`,
        buttonPadRight: `${buttonPadRightPx}px`,
        buttonHeight: `${Math.round(pillRect.height / safeScale)}px`,
        fontWeight: safeInactiveWeight,
        fontSize: textStyle.fontSize || buttonStyle.fontSize || '13.5px',
        lineHeight: textStyle.lineHeight || buttonStyle.lineHeight || '1.35',
        letterSpacing: textStyle.letterSpacing || buttonStyle.letterSpacing || 'normal',
        iconSize: `${iconSizePx}px`,
        iconGap: `${iconGapPx}px`,
        headerPadLeft: `${headerPadLeftPx}px`,
        headerPadBottom: `${headerPadBottomPx}px`,
        headerFontSize: headerTextStyle?.fontSize || headerStyle?.fontSize || '11px',
        headerFontWeight: headerTextStyle?.fontWeight || headerStyle?.fontWeight || '500',
        headerLetterSpacing: headerTextStyle?.letterSpacing || headerStyle?.letterSpacing || '0.04em',
        headerLineHeight: headerTextStyle?.lineHeight || headerStyle?.lineHeight || '1.3',
        activeWeight: safeActiveWeight,
      };
      applyNavStyleMetrics();
    } catch {
      // Игнорируем временную ошибку замеров во время перерисовки модалки
    }
  }

  // ==========================================================================
  // 3. Монтирование в окно Settings и рендер пункта «Creative Mods»
  // ==========================================================================

  /**
   * Встраивает навигацию и правую панель в открытое окно Settings (или отвязывает их при закрытии).
   */
  function ensureMountedInSettings() {
    const foundDialog = findNativeSettingsDialog();
    if (!foundDialog) {
      if (mountedDialog) {
        detachFromDialog();
      }
      return;
    }

    // Если уже смонтированы в этот же диалог — при появлении «Conversations» просто переносим якорь под него
    if (mountedDialog === foundDialog.dialog && navContainer?.isConnected && rightPane?.isConnected) {
      if (!hasMountedConvoAnchor && foundDialog.hasConvoAnchor) {
        hasMountedConvoAnchor = true;
        if (foundDialog.insertBeforeNode && foundDialog.insertBeforeNode.parentElement === foundDialog.navParent) {
          foundDialog.navParent.insertBefore(navContainer, foundDialog.insertBeforeNode);
        } else {
          foundDialog.navParent.appendChild(navContainer);
        }
        alignNavToNativeButton(foundDialog);
      }
      return;
    }

    detachFromDialog();
    mountedDialog = foundDialog.dialog;
    hasMountedConvoAnchor = Boolean(foundDialog.hasConvoAnchor);
    nativeNavColumn = foundDialog.leftCol;
    nativeRightColumn = foundDialog.rightCol;
    nativeNavColumn.setAttribute('data-ag-cr-native-nav', '1');

    // Задаём position: relative правой колонке, чтобы наша панель ложилась поверх неё, не перекрывая крестик X
    try {
      if (getComputedStyle(foundDialog.rightCol).position === 'static') {
        foundDialog.rightCol.style.position = 'relative';
      }
    } catch {
      // Игнорируем ошибку вычисления стиля
    }

    navContainer = document.createElement('div');
    navContainer.className = 'ag-cr-settings-nav';
    navContainer.setAttribute('data-ag-cr-owned', '1');
    if (foundDialog.insertBeforeNode && foundDialog.insertBeforeNode.parentElement === foundDialog.navParent) {
      foundDialog.navParent.insertBefore(navContainer, foundDialog.insertBeforeNode);
    } else {
      foundDialog.navParent.appendChild(navContainer);
    }
    renderNav(true);
    alignNavToNativeButton(foundDialog);

    rightPane = document.createElement('div');
    rightPane.className = 'ag-cr-settings-pane';
    rightPane.setAttribute('data-ag-cr-owned', '1');
    foundDialog.rightCol.appendChild(rightPane);
    measureRightPaneMetrics(foundDialog.rightCol);

    setTimeout(() => {
      if (nativeRightColumn?.isConnected && !activeSection) {
        measureRightPaneMetrics(nativeRightColumn);
      }
    }, 120);

    // Клик по любому нативному пункту левого меню сразу скрывает нашу панель, чтобы родные вкладки открывались без задержек
    nativeClickCaptureHandler = (event) => {
      const target = event.target;
      if (!target || target.closest?.('.ag-cr-settings-nav') || target.closest?.('input, textarea')) {
        return;
      }
      if (target.closest?.('button, a, [role="button"], [tabindex], [class*="cursor-pointer"]')) {
        if (activeSection) {
          setActiveSection('');
        }
        setTimeout(() => {
          if (nativeRightColumn?.isConnected && !activeSection) {
            measureRightPaneMetrics(nativeRightColumn);
          }
        }, 80);
      }
    };
    nativeNavColumn.addEventListener('click', nativeClickCaptureHandler, true);
  }

  /**
   * Проверяет, есть ли у мода настраиваемые параметры в схеме manifest.settings.
   */
  function hasConfigurableSettings(mod) {
    const schema = mod?.manifest?.settings;
    return Array.isArray(schema) && schema.some((item) => item && item.type && item.type !== 'section');
  }

  /**
   * Проверяет, удовлетворяет ли поле/секция условию `whenMod` (строка или массив ID активных модов).
   */
  function isWhenModSatisfied(whenModSpec, activeModIds) {
    if (!whenModSpec) {
      return true;
    }
    if (typeof whenModSpec === 'string') {
      const cleanId = whenModSpec.trim().toLowerCase();
      return !cleanId || activeModIds.has(cleanId);
    }
    if (Array.isArray(whenModSpec)) {
      return whenModSpec.every((item) => {
        const cleanId = String(item || '').trim().toLowerCase();
        return !cleanId || activeModIds.has(cleanId);
      });
    }
    return true;
  }

  /**
   * Собирает категории связей для подстраницы настроек мода:
   * «Требует», «Изменяет», «Интеграции» и входящую строку «Изменён» (только для активных `modifies`).
   */
  function collectModRelationRows(mod, allMods) {
    const modById = new Map(allMods.map((item) => [item.id, item]));
    const declaredRelations = Array.isArray(mod?.manifest?.relations) ? mod.manifest.relations : [];
    const runtimePatches = typeof creativeApi.getRuntimeModifications === 'function'
      ? creativeApi.getRuntimeModifications()
      : [];

    const buildTagDescriptor = (targetModId, relationKind, reason) => {
      const targetMod = modById.get(targetModId);
      const displayName = targetMod ? getLocalizedModName(targetMod.manifest) : targetModId;

      if (relationKind === 'requires') {
        if (!targetMod) {
          return { modId: targetModId, label: displayName, stateClass: 'is-req-missing', statusText: tr('Не установлен (обязателен)', 'Not installed (required)'), reason, clickable: false };
        }
        if (!targetMod.enabled) {
          return { modId: targetModId, label: displayName, stateClass: 'is-req-warn', statusText: tr('Выключен (требуется включить)', 'Disabled (must be enabled)'), reason, clickable: true };
        }
        if (targetMod.loadError) {
          return { modId: targetModId, label: displayName, stateClass: 'is-req-missing', statusText: tr('Ошибка загрузки зависимости', 'Dependency load error'), reason, clickable: true };
        }
        if (!targetMod.active) {
          return { modId: targetModId, label: displayName, stateClass: 'is-req-warn', statusText: tr('Не активен', 'Inactive'), reason, clickable: true };
        }
        return { modId: targetModId, label: displayName, stateClass: 'is-active', statusText: tr('Активен', 'Active'), reason, clickable: true };
      }

      if (!targetMod) {
        return { modId: targetModId, label: displayName, stateClass: 'is-missing', statusText: tr('Не установлен', 'Not installed'), reason, clickable: false };
      }
      if (targetMod.active) {
        return { modId: targetModId, label: displayName, stateClass: 'is-active', statusText: tr('Активен', 'Active'), reason, clickable: true };
      }
      return { modId: targetModId, label: displayName, stateClass: 'is-disabled', statusText: tr('Установлен, выключен', 'Installed, disabled'), reason, clickable: true };
    };

    const requiresTags = declaredRelations
      .filter((relation) => relation.type === 'requires')
      .map((relation) =>
        buildTagDescriptor(relation.mod, 'requires', getLocalizedRelationReason(mod.manifest, relation.mod, relation.reason))
      );

    const modifiesTags = [];
    const seenModifiesTargets = new Set();
    for (const relation of declaredRelations) {
      if (relation.type !== 'modifies') {
        continue;
      }
      seenModifiesTargets.add(relation.mod);
      modifiesTags.push(
        buildTagDescriptor(relation.mod, 'modifies', getLocalizedRelationReason(mod.manifest, relation.mod, relation.reason))
      );
    }
    for (const patch of runtimePatches) {
      if (patch.sourceModId !== mod.id || seenModifiesTargets.has(patch.targetModId)) {
        continue;
      }
      seenModifiesTargets.add(patch.targetModId);
      modifiesTags.push(
        buildTagDescriptor(
          patch.targetModId,
          'modifies',
          patch.reason || tr('Активный CSS-патч (обнаружено автоматически)', 'Active CSS patch (detected automatically)')
        )
      );
    }

    const integratesTags = declaredRelations
      .filter((relation) => relation.type === 'integrates')
      .map((relation) =>
        buildTagDescriptor(relation.mod, 'integrates', getLocalizedRelationReason(mod.manifest, relation.mod, relation.reason))
      );

    // Входящая строка «Изменён» показывает ТОЛЬКО активные моды, которые явно модифицируют текущий мод (не `integrates`)
    const modifiedByTags = [];
    const seenIncomingModifiers = new Set();
    for (const otherMod of allMods) {
      if (otherMod.id === mod.id || !otherMod.active) {
        continue;
      }
      const otherRelations = Array.isArray(otherMod.manifest?.relations) ? otherMod.manifest.relations : [];
      const matchingModify = otherRelations.find((rel) => rel.type === 'modifies' && rel.mod === mod.id);
      if (matchingModify) {
        seenIncomingModifiers.add(otherMod.id);
        modifiedByTags.push(
          buildTagDescriptor(
            otherMod.id,
            'modified-by',
            getLocalizedRelationReason(otherMod.manifest, mod.id, matchingModify.reason)
          )
        );
      }
    }
    for (const patch of runtimePatches) {
      if (patch.targetModId !== mod.id || seenIncomingModifiers.has(patch.sourceModId)) {
        continue;
      }
      seenIncomingModifiers.add(patch.sourceModId);
      modifiedByTags.push(
        buildTagDescriptor(
          patch.sourceModId,
          'modified-by',
          patch.reason || tr('Применяет CSS-патч к этому моду (обнаружено автоматически)', 'Applies CSS patch to this mod (detected automatically)')
        )
      );
    }

    const rows = [];
    if (requiresTags.length > 0) {
      rows.push({ kind: 'requires', label: tr('Требует', 'Requires'), tags: requiresTags });
    }
    if (modifiesTags.length > 0) {
      rows.push({ kind: 'modifies', label: tr('Изменяет', 'Modifies'), tags: modifiesTags });
    }
    if (integratesTags.length > 0) {
      rows.push({ kind: 'integrates', label: tr('Интеграции', 'Integrates'), tags: integratesTags });
    }
    if (modifiedByTags.length > 0) {
      rows.push({ kind: 'modified-by', label: tr('Изменён', 'Modified by'), tags: modifiedByTags });
    }
    return rows;
  }

  /**
   * Определяет, можно ли открыть подстраницу мода (есть настройки или хотя бы одна связь).
   */
  function canOpenModSubpage(mod, allMods) {
    if (hasConfigurableSettings(mod)) {
      return true;
    }
    return collectModRelationRows(mod, allMods).length > 0;
  }

  /**
   * Формирует HTML плашки невыполненных обязательных зависимостей (`requires`) для включённого мода.
   */
  function buildMissingRequiresHtml(mod, isSafeMode) {
    const missingList = Array.isArray(mod?.missingRequires) ? mod.missingRequires : [];
    if (!mod?.enabled || isSafeMode || missingList.length === 0) {
      return '';
    }

    const hasHardError = missingList.some((item) => item.status === 'missing' || item.status === 'error');
    const boxClass = hasHardError ? 'ag-cr-dep-box is-error' : 'ag-cr-dep-box is-warn';

    const itemsHtml = missingList
      .map((item) => {
        if (item.status === 'missing') {
          return `<div class="ag-cr-dep-item"><span>${tr('Мод не работает: требуется установить', 'Mod inactive: requires installing')} <strong>${escapeHtml(item.modName)}</strong></span></div>`;
        }
        if (item.status === 'disabled') {
          return `<div class="ag-cr-dep-item"><span>${tr('Мод не работает: требуется включить', 'Mod inactive: requires enabling')} <strong>${escapeHtml(item.modName)}</strong></span><button type="button" class="ag-cr-btn ag-cr-dep-enable-btn" data-cr-enable-mod="${escapeHtml(item.modId)}">${tr('Включить', 'Enable')}</button></div>`;
        }
        if (item.status === 'error') {
          return `<div class="ag-cr-dep-item"><span>${tr('Мод не работает: ошибка в требуемом моде', 'Mod inactive: error in required mod')} <strong>${escapeHtml(item.modName)}</strong></span></div>`;
        }
        return `<div class="ag-cr-dep-item"><span>${tr('Мод не работает: у требуемого мода не выполнены зависимости —', 'Mod inactive: required mod has unmet dependencies —')} <strong>${escapeHtml(item.modName)}</strong></span></div>`;
      })
      .join('');

    return `<div class="${boxClass}">${itemsHtml}</div>`;
  }

  /**
   * Навешивает обработчики на кнопки быстрого включения требуемых модов внутри контейнера.
   */
  function bindQuickEnableDependencyButtons(containerElement) {
    containerElement.querySelectorAll('[data-cr-enable-mod]').forEach((enableButton) => {
      enableButton.addEventListener('click', (event) => {
        event.stopPropagation();
        const requiredModId = enableButton.getAttribute('data-cr-enable-mod');
        if (!requiredModId) {
          return;
        }
        creativeApi.callHost('creative:toggleMod', { modId: requiredModId, enabled: true }).catch((err) => {
          showNotice(`${tr('Ошибка включения', 'Enable error')}: ${err?.message || err}`);
        });
      });
    });
  }

  /**
   * Строит компактный блок прямоугольных цветных тегов связей под заголовком настроек мода.
   */
  function buildRelationsBlockElement(relationRows, onToggleCollapse) {
    if (!relationRows || relationRows.length === 0) {
      return null;
    }

    const totalTagsCount = relationRows.reduce((sum, row) => sum + row.tags.length, 0);
    const blockElement = document.createElement('div');
    blockElement.className = `ag-cr-relations-block${isRelationsCollapsed ? ' is-collapsed' : ''}`;

    if (isRelationsCollapsed) {
      const expandButton = document.createElement('button');
      expandButton.type = 'button';
      expandButton.className = 'ag-cr-relations-toggle';
      expandButton.textContent = tr(`Показать связи (${totalTagsCount})`, `Show relations (${totalTagsCount})`);
      expandButton.addEventListener('click', () => {
        isRelationsCollapsed = false;
        hideRelationTooltip();
        onToggleCollapse();
      });
      blockElement.appendChild(expandButton);
      return blockElement;
    }

    relationRows.forEach((row, rowIndex) => {
      const rowElement = document.createElement('div');
      rowElement.className = 'ag-cr-relations-row';

      const labelElement = document.createElement('span');
      labelElement.className = 'ag-cr-relations-label';
      labelElement.textContent = `${row.label}:`;

      const tagsContainer = document.createElement('div');
      tagsContainer.className = 'ag-cr-relations-tags';

      for (const tag of row.tags) {
        const tagElement = document.createElement(tag.clickable ? 'button' : 'span');
        if (tag.clickable) {
          tagElement.type = 'button';
        }
        tagElement.className = `ag-cr-rel-tag ${tag.stateClass}${tag.clickable ? ' is-clickable' : ''}`;
        tagElement.textContent = tag.label;

        const tooltipPayload = {
          title: tag.label,
          statusText: tag.statusText,
          reason: tag.reason,
          clickable: tag.clickable,
        };
        tagElement.addEventListener('mouseenter', () => showRelationTooltip(tagElement, tooltipPayload));
        tagElement.addEventListener('mouseleave', hideRelationTooltip);
        if (tag.clickable) {
          tagElement.addEventListener('focus', () => showRelationTooltip(tagElement, tooltipPayload));
          tagElement.addEventListener('blur', hideRelationTooltip);
          tagElement.addEventListener('click', (event) => {
            event.stopPropagation();
            hideRelationTooltip();
            setActiveSection(`mod:${tag.modId}`);
          });
        }

        tagsContainer.appendChild(tagElement);
      }

      rowElement.append(labelElement, tagsContainer);

      // Кнопка «Скрыть» аккуратно располагается справа от первой строки без лишнего заголовка
      if (rowIndex === 0) {
        const collapseButton = document.createElement('button');
        collapseButton.type = 'button';
        collapseButton.className = 'ag-cr-relations-toggle';
        collapseButton.textContent = tr('Скрыть', 'Hide');
        collapseButton.addEventListener('click', () => {
          isRelationsCollapsed = true;
          hideRelationTooltip();
          onToggleCollapse();
        });
        rowElement.appendChild(collapseButton);
      }

      blockElement.appendChild(rowElement);
    });

    return blockElement;
  }

  /**
   * Возвращает HTML фото-иконки мода (или аккуратную букву-заглушку при `fallback: true`).
   */
  function renderModIconHtml(mod, { large = false, fallback = false } = {}) {
    const iconSrc = typeof mod?.iconDataUrl === 'string' ? mod.iconDataUrl : '';
    const sizeClass = large ? ' is-lg' : '';

    if (iconSrc) {
      const fitClass = mod?.manifest?.iconFit === 'contain' ? ' is-contain' : '';
      return `<div class="ag-cr-mod-icon${sizeClass}${fitClass}"><img src="${escapeHtml(iconSrc)}" alt="" loading="lazy" decoding="async"/></div>`;
    }
    if (fallback) {
      const initialLetter = String(mod?.manifest?.name || mod?.id || '?').trim().charAt(0).toUpperCase() || '?';
      return `<div class="ag-cr-mod-icon${sizeClass} is-fallback" aria-hidden="true">${escapeHtml(initialLetter)}</div>`;
    }
    return '';
  }

  /**
   * Отрисовывает блок «ANTIGRAVITY CREATIVE -> Creative Mods» в левой колонке Settings.
   */
  function renderNav(forceRender) {
    if (!navContainer || !navContainer.isConnected) {
      return;
    }

    const snapshot = creativeApi.getSnapshot();
    const mods = snapshot?.mods || [];
    const conflictsByMod = creativeApi.getConflictsByMod();
    const conflictedModsCount = Object.values(conflictsByMod).reduce(
      (total, list) => total + (list.length > 0 ? 1 : 0),
      0
    );
    const hasAnyError = mods.some((mod) => {
      const hasMissingRequired =
        mod.enabled &&
        !snapshot?.safeMode &&
        Array.isArray(mod.missingRequires) &&
        mod.missingRequires.some((item) => item.status === 'missing' || item.status === 'error');
      return Boolean(mod.loadError || creativeApi.getRuntimeError(mod.id) || hasMissingRequired);
    });
    const hasAnyDisabledRequired = mods.some(
      (mod) =>
        mod.enabled &&
        !snapshot?.safeMode &&
        Array.isArray(mod.missingRequires) &&
        mod.missingRequires.some((item) => item.status === 'disabled' || item.status === 'unmet-chain')
    );
    const hasWarningBadge = conflictedModsCount > 0 || hasAnyDisabledRequired;
    const isActive = Boolean(activeSection);

    const navSignature = `${getUiLocale()}|${isActive ? 1 : 0}|${hasWarningBadge ? 1 : 0}|${hasAnyError ? 1 : 0}`;
    if (!forceRender && navSignature === lastNavSignature && navContainer.querySelector('button[data-cr-nav="mods"]')) {
      return;
    }
    lastNavSignature = navSignature;

    let navButton = navContainer.querySelector('button[data-cr-nav="mods"]');
    if (!navButton) {
      navContainer.innerHTML = '<div class="ag-cr-settings-nav-title">Antigravity Creative</div>';
      navButton = document.createElement('button');
      navButton.type = 'button';
      navButton.className = 'ag-cr-settings-nav-btn';
      navButton.setAttribute('data-cr-nav', 'mods');
      navButton.addEventListener('click', (event) => {
        event.stopPropagation();
        setActiveSection('mods');
      });
      navContainer.appendChild(navButton);
      if (navStyleMetrics) {
        applyNavStyleMetrics();
      }
    }

    navButton.classList.toggle('is-active', isActive);
    const statusDotsHtml = hasAnyError || hasWarningBadge
      ? `<span class="ag-cr-settings-nav-badges">
          ${hasAnyError ? `<span class="ag-cr-nav-dot is-error" title="${escapeHtml(tr('Есть ошибки или отсутствующие зависимости модов', 'Mod errors or missing dependencies'))}"></span>` : ''}
          ${hasWarningBadge ? `<span class="ag-cr-nav-dot is-warn" title="${escapeHtml(tr('Обнаружен конфликт или выключенная зависимость', 'Conflict or disabled dependency detected'))}"></span>` : ''}
        </span>`
      : '';

    navButton.innerHTML = `
      <span class="ag-cr-settings-nav-left">${ICON_SPARK}<span class="ag-cr-settings-nav-label">Creative Mods</span></span>
      ${statusDotsHtml}
    `;
  }

  // ==========================================================================
  // 4. Декларативный конструктор контролов настроек
  // ==========================================================================

  /**
   * Вычисляет условие `visibleWhen` поля настройки по текущим значениям формы.
   */
  function isFieldVisible(fieldDef, currentValues) {
    const condition = fieldDef?.visibleWhen;
    if (!condition || typeof condition !== 'object' || !condition.key) {
      return true;
    }
    const currentValue = currentValues[condition.key];
    if (Object.prototype.hasOwnProperty.call(condition, 'equals')) {
      return currentValue === condition.equals;
    }
    if (Object.prototype.hasOwnProperty.call(condition, 'notEquals')) {
      return currentValue !== condition.notEquals;
    }
    if (Array.isArray(condition.in)) {
      return condition.in.includes(currentValue);
    }
    return true;
  }

  function buildToggleControl(fieldDef, currentValues, onValueChange) {
    const initialValue = Boolean(currentValues[fieldDef.key]);
    const switchButton = document.createElement('button');
    switchButton.type = 'button';
    switchButton.className = `ag-cr-switch${initialValue ? ' is-on' : ''}`;
    switchButton.setAttribute('role', 'switch');
    switchButton.setAttribute('aria-checked', String(initialValue));
    switchButton.innerHTML = '<span class="ag-cr-switch-knob"></span>';

    switchButton.addEventListener('click', () => {
      const nextValue = !currentValues[fieldDef.key];
      switchButton.classList.toggle('is-on', nextValue);
      switchButton.setAttribute('aria-checked', String(nextValue));
      onValueChange(fieldDef.key, nextValue);
    });
    return switchButton;
  }

  function buildSliderControl(fieldDef, currentValue, onValueChange) {
    const wrapper = document.createElement('div');
    wrapper.className = 'ag-cr-slider-wrap';

    const rangeInput = document.createElement('input');
    rangeInput.type = 'range';
    rangeInput.className = 'ag-cr-slider';
    const minValue = Number(fieldDef.min ?? 0);
    const maxValue = Number(fieldDef.max ?? 100);
    rangeInput.min = String(minValue);
    rangeInput.max = String(maxValue);
    rangeInput.step = String(fieldDef.step ?? 1);
    rangeInput.value = String(currentValue ?? fieldDef.default ?? minValue);

    const syncSliderFill = (value) => {
      const span = maxValue - minValue;
      const percent = span > 0 ? Math.max(0, Math.min(100, ((Number(value) - minValue) / span) * 100)) : 0;
      rangeInput.style.setProperty('--ag-cr-pct', `${percent.toFixed(1)}%`);
    };
    syncSliderFill(rangeInput.value);

    const valueLabel = document.createElement('span');
    valueLabel.className = 'ag-cr-slider-val';
    const formatValue = (value) => `${value}${fieldDef.unit ? fieldDef.unit : ''}`;
    valueLabel.textContent = formatValue(rangeInput.value);

    let debounceTimerId = 0;
    rangeInput.addEventListener('input', () => {
      const numericValue = Number(rangeInput.value);
      valueLabel.textContent = formatValue(numericValue);
      syncSliderFill(numericValue);
      if (debounceTimerId) {
        clearTimeout(debounceTimerId);
      }
      debounceTimerId = setTimeout(() => {
        onValueChange(fieldDef.key, numericValue);
      }, SLIDER_DEBOUNCE_MS);
    });

    wrapper.append(rangeInput, valueLabel);
    return wrapper;
  }

  /**
   * Строит кастомный выпадающий список с полной клавиатурной навигацией и автопозиционированием в окне.
   */
  function buildSelectControl(fieldDef, currentValue, onValueChange) {
    const rawOptions = Array.isArray(fieldDef.options) ? fieldDef.options : [];
    const normalizedOptions = rawOptions.map((option) => ({
      value: typeof option === 'object' && option !== null ? option.value : option,
      label: String(typeof option === 'object' && option !== null ? (option.label ?? option.value) : option),
    }));

    let selectedValue = currentValue;
    const getSelectedIndex = () =>
      Math.max(
        0,
        normalizedOptions.findIndex(
          (option) => option.value === selectedValue || String(option.value) === String(selectedValue)
        )
      );

    const triggerButton = document.createElement('button');
    triggerButton.type = 'button';
    triggerButton.className = 'ag-cr-select-trigger';
    triggerButton.setAttribute('role', 'combobox');
    triggerButton.setAttribute('aria-haspopup', 'listbox');
    triggerButton.setAttribute('aria-expanded', 'false');

    const valueSpan = document.createElement('span');
    valueSpan.className = 'ag-cr-select-value';
    valueSpan.textContent = normalizedOptions[getSelectedIndex()]?.label ?? String(selectedValue ?? '');

    const chevronSpan = document.createElement('span');
    chevronSpan.className = 'ag-cr-select-chev';
    chevronSpan.innerHTML = ICON_DOWN;
    triggerButton.append(valueSpan, chevronSpan);

    let isMenuOpen = false;

    const openDropdownMenu = () => {
      if (normalizedOptions.length === 0) {
        return;
      }
      closeActiveSelectMenu();
      isMenuOpen = true;
      triggerButton.classList.add('is-open');
      triggerButton.setAttribute('aria-expanded', 'true');

      const menuElement = document.createElement('div');
      menuElement.className = 'ag-cr-select-menu';
      menuElement.setAttribute('role', 'listbox');
      menuElement.setAttribute('data-ag-cr-owned', '1');
      menuElement.style.visibility = 'hidden';

      let focusedIndex = getSelectedIndex();
      const optionButtons = [];

      const syncFocusedOption = (nextIndex) => {
        if (optionButtons.length === 0) {
          return;
        }
        focusedIndex = ((nextIndex % optionButtons.length) + optionButtons.length) % optionButtons.length;
        optionButtons.forEach((button, index) => {
          button.classList.toggle('is-focused', index === focusedIndex);
        });
        optionButtons[focusedIndex]?.scrollIntoView?.({ block: 'nearest' });
      };

      const commitOptionAtIndex = (index) => {
        const chosenOption = normalizedOptions[index];
        if (!chosenOption) {
          return;
        }
        selectedValue = chosenOption.value;
        valueSpan.textContent = chosenOption.label;
        closeActiveSelectMenu();
        try {
          triggerButton.focus();
        } catch {
          // Кнопка могла потерять фокус при перерендере
        }
        onValueChange(fieldDef.key, chosenOption.value);
      };

      normalizedOptions.forEach((option, index) => {
        const optionButton = document.createElement('button');
        optionButton.type = 'button';
        const isSelected = option.value === selectedValue || String(option.value) === String(selectedValue);
        optionButton.className = `ag-cr-select-opt${isSelected ? ' is-selected' : ''}${index === focusedIndex ? ' is-focused' : ''}`;
        optionButton.setAttribute('role', 'option');
        optionButton.setAttribute('aria-selected', String(isSelected));
        optionButton.innerHTML = `<span class="ag-cr-select-opt-label">${escapeHtml(option.label)}</span><span class="ag-cr-select-opt-check">${isSelected ? ICON_CHECK : ''}</span>`;

        optionButton.addEventListener('mouseenter', () => {
          focusedIndex = index;
          optionButtons.forEach((button, buttonIndex) => {
            button.classList.toggle('is-focused', buttonIndex === index);
          });
        });
        optionButton.addEventListener('mousedown', (event) => event.preventDefault());
        optionButton.addEventListener('click', (event) => {
          event.stopPropagation();
          commitOptionAtIndex(index);
        });

        optionButtons.push(optionButton);
        menuElement.appendChild(optionButton);
      });

      document.body.appendChild(menuElement);

      const positionDropdown = () => {
        if (!triggerButton.isConnected || !menuElement.isConnected) {
          closeActiveSelectMenu();
          return;
        }
        const triggerRect = triggerButton.getBoundingClientRect();
        const viewportWidth = window.innerWidth || 1280;
        const viewportHeight = window.innerHeight || 800;
        if (triggerRect.width < 10 || triggerRect.bottom < 0 || triggerRect.top > viewportHeight) {
          closeActiveSelectMenu();
          return;
        }

        const minWidth = Math.max(Math.round(triggerRect.width), 160);
        menuElement.style.minWidth = `${minWidth}px`;
        const menuWidth = Math.min(viewportWidth - 16, Math.max(minWidth, menuElement.offsetWidth));
        const clampedLeft = Math.max(8, Math.min(viewportWidth - menuWidth - 8, Math.round(triggerRect.left)));
        const spaceBelow = Math.max(80, viewportHeight - triggerRect.bottom - 10);
        const spaceAbove = Math.max(80, triggerRect.top - 10);
        const naturalHeight = menuElement.scrollHeight + 4;
        const shouldOpenUpward = naturalHeight > spaceBelow && spaceAbove > spaceBelow;
        const maxHeight = Math.min(280, shouldOpenUpward ? spaceAbove : spaceBelow);

        menuElement.style.left = `${clampedLeft}px`;
        menuElement.style.maxHeight = `${Math.round(maxHeight)}px`;
        if (shouldOpenUpward) {
          menuElement.style.top = '';
          menuElement.style.bottom = `${Math.round(viewportHeight - triggerRect.top + 4)}px`;
        } else {
          menuElement.style.bottom = '';
          menuElement.style.top = `${Math.round(triggerRect.bottom + 4)}px`;
        }
        menuElement.style.visibility = 'visible';
      };

      positionDropdown();
      optionButtons[focusedIndex]?.scrollIntoView?.({ block: 'nearest' });

      const scrollContainer = triggerButton.closest?.('.ag-cr-settings-pane, .ag-cr-popup-body') || null;
      const handleOutsidePointerDown = (event) => {
        if (menuElement.contains(event.target) || triggerButton.contains(event.target)) {
          return;
        }
        closeActiveSelectMenu();
      };
      const handleKeyDown = (event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          closeActiveSelectMenu();
          try {
            triggerButton.focus();
          } catch {
            // Игнорируем ошибку фокуса
          }
        } else if (event.key === 'ArrowDown') {
          event.preventDefault();
          event.stopPropagation();
          syncFocusedOption(focusedIndex + 1);
        } else if (event.key === 'ArrowUp') {
          event.preventDefault();
          event.stopPropagation();
          syncFocusedOption(focusedIndex - 1);
        } else if (event.key === 'Home') {
          event.preventDefault();
          event.stopPropagation();
          syncFocusedOption(0);
        } else if (event.key === 'End') {
          event.preventDefault();
          event.stopPropagation();
          syncFocusedOption(optionButtons.length - 1);
        } else if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          event.stopPropagation();
          commitOptionAtIndex(focusedIndex);
        } else if (event.key === 'Tab') {
          closeActiveSelectMenu();
        }
      };

      document.addEventListener('pointerdown', handleOutsidePointerDown, true);
      window.addEventListener('keydown', handleKeyDown, true);
      window.addEventListener('resize', positionDropdown);
      scrollContainer?.addEventListener('scroll', positionDropdown, { passive: true });

      activeSelectCleanup = () => {
        isMenuOpen = false;
        triggerButton.classList.remove('is-open');
        triggerButton.setAttribute('aria-expanded', 'false');
        document.removeEventListener('pointerdown', handleOutsidePointerDown, true);
        window.removeEventListener('keydown', handleKeyDown, true);
        window.removeEventListener('resize', positionDropdown);
        scrollContainer?.removeEventListener('scroll', positionDropdown);
        try {
          menuElement.remove();
        } catch {
          // Меню могло быть уже удалено
        }
      };
    };

    triggerButton.addEventListener('click', (event) => {
      event.stopPropagation();
      if (isMenuOpen) {
        closeActiveSelectMenu();
      } else {
        openDropdownMenu();
      }
    });

    triggerButton.addEventListener('keydown', (event) => {
      if (isMenuOpen) {
        return;
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openDropdownMenu();
      }
    });

    return triggerButton;
  }

  function buildSegmentedControl(fieldDef, currentValue, onValueChange) {
    const segmentedContainer = document.createElement('div');
    segmentedContainer.className = 'ag-cr-segmented';
    const options = Array.isArray(fieldDef.options) ? fieldDef.options : [];

    for (const option of options) {
      const optionValue = typeof option === 'object' && option !== null ? option.value : option;
      const optionLabel = typeof option === 'object' && option !== null ? (option.label ?? option.value) : option;
      const segmentButton = document.createElement('button');
      segmentButton.type = 'button';
      segmentButton.className = `ag-cr-seg-btn${optionValue === currentValue ? ' is-active' : ''}`;
      segmentButton.textContent = String(optionLabel);
      segmentButton.addEventListener('click', () => {
        segmentedContainer.querySelectorAll('.ag-cr-seg-btn').forEach((btn) => btn.classList.remove('is-active'));
        segmentButton.classList.add('is-active');
        onValueChange(fieldDef.key, optionValue);
      });
      segmentedContainer.appendChild(segmentButton);
    }

    return segmentedContainer;
  }

  function buildNumberControl(fieldDef, currentValue, onValueChange) {
    const numberInput = document.createElement('input');
    numberInput.type = 'number';
    numberInput.className = 'ag-cr-input';
    numberInput.style.width = '88px';
    if (fieldDef.min !== undefined) numberInput.min = String(fieldDef.min);
    if (fieldDef.max !== undefined) numberInput.max = String(fieldDef.max);
    if (fieldDef.step !== undefined) numberInput.step = String(fieldDef.step);
    numberInput.value = String(currentValue ?? fieldDef.default ?? 0);
    numberInput.addEventListener('change', () => onValueChange(fieldDef.key, Number(numberInput.value)));
    return numberInput;
  }

  function buildTextControl(fieldDef, currentValue, onValueChange) {
    const textInput = document.createElement('input');
    textInput.type = 'text';
    textInput.className = 'ag-cr-input';
    textInput.style.width = '190px';
    textInput.placeholder = String(fieldDef.placeholder || '');
    textInput.value = String(currentValue ?? '');
    textInput.addEventListener('change', () => onValueChange(fieldDef.key, textInput.value));
    return textInput;
  }

  function buildTextareaControl(fieldDef, currentValue, onValueChange) {
    const textarea = document.createElement('textarea');
    textarea.className = 'ag-cr-textarea';
    textarea.placeholder = String(fieldDef.placeholder || '');
    textarea.value = String(currentValue ?? '');
    textarea.addEventListener('change', () => onValueChange(fieldDef.key, textarea.value));
    return textarea;
  }

  function buildColorControl(fieldDef, currentValue, onValueChange) {
    const wrapper = document.createElement('div');
    wrapper.className = 'ag-cr-color-wrap';

    let hostPrimaryColor = '#3b82f6';
    try {
      const cssPrimary = getComputedStyle(document.documentElement).getPropertyValue('--primary').trim();
      if (HEX_COLOR_RE.test(cssPrimary)) {
        hostPrimaryColor = cssPrimary;
      }
    } catch {
      // Используем базовый синий акцент, если --primary не в формате #rrggbb
    }

    const colorPicker = document.createElement('input');
    colorPicker.type = 'color';
    colorPicker.className = 'ag-cr-color-swatch';
    colorPicker.value = HEX_COLOR_RE.test(String(currentValue || '')) ? String(currentValue) : hostPrimaryColor;

    const hexInput = document.createElement('input');
    hexInput.type = 'text';
    hexInput.className = 'ag-cr-input';
    hexInput.style.width = '84px';
    hexInput.value = colorPicker.value;

    colorPicker.addEventListener('input', () => {
      hexInput.value = colorPicker.value;
      onValueChange(fieldDef.key, colorPicker.value);
    });
    hexInput.addEventListener('change', () => {
      const trimmedHex = hexInput.value.trim();
      if (HEX_COLOR_RE.test(trimmedHex)) {
        colorPicker.value = trimmedHex;
        onValueChange(fieldDef.key, trimmedHex);
      } else {
        hexInput.value = colorPicker.value;
      }
    });

    wrapper.append(colorPicker, hexInput);
    return wrapper;
  }

  function buildHotkeyControl(fieldDef, currentValues, onValueChange) {
    const notSetLabel = tr('Не назначено', 'Not set');
    const hotkeyButton = document.createElement('button');
    hotkeyButton.type = 'button';
    hotkeyButton.className = 'ag-cr-hotkey-btn';
    hotkeyButton.textContent = currentValues[fieldDef.key] || notSetLabel;

    let isRecording = false;
    const handleKeyCapture = (event) => {
      if (!isRecording) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();

      if (event.key === 'Escape') {
        isRecording = false;
        hotkeyButton.classList.remove('is-recording');
        hotkeyButton.textContent = currentValues[fieldDef.key] || notSetLabel;
        window.removeEventListener('keydown', handleKeyCapture, true);
        return;
      }
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) {
        return;
      }

      const keyParts = [];
      if (event.ctrlKey) keyParts.push('Ctrl');
      if (event.altKey) keyParts.push('Alt');
      if (event.shiftKey) keyParts.push('Shift');
      if (event.metaKey) keyParts.push('Meta');
      keyParts.push(event.key.length === 1 ? event.key.toUpperCase() : event.key);

      const combo = keyParts.join('+');
      isRecording = false;
      hotkeyButton.classList.remove('is-recording');
      hotkeyButton.textContent = combo;
      window.removeEventListener('keydown', handleKeyCapture, true);
      onValueChange(fieldDef.key, combo);
    };

    hotkeyButton.addEventListener('click', () => {
      if (isRecording) {
        return;
      }
      isRecording = true;
      hotkeyButton.classList.add('is-recording');
      hotkeyButton.textContent = tr('Нажмите клавиши…', 'Press keys…');
      window.addEventListener('keydown', handleKeyCapture, true);
    });

    return hotkeyButton;
  }

  function buildActionButtonControl(modId, fieldDef) {
    const actionButton = document.createElement('button');
    actionButton.type = 'button';
    actionButton.className = 'ag-cr-btn';
    actionButton.textContent = String(fieldDef.buttonLabel || fieldDef.label || tr('Выполнить', 'Run'));
    actionButton.addEventListener('click', () => creativeApi.triggerModAction(modId, fieldDef.key));
    return actionButton;
  }

  /**
   * Подбирает и создаёт нужный DOM-контрол для декларативного поля из manifest.settings.
   */
  function buildSettingControlElement(modId, fieldDef, currentValues, onValueChange) {
    const currentValue = currentValues[fieldDef.key];
    switch (fieldDef.type) {
      case 'toggle':
        return buildToggleControl(fieldDef, currentValues, onValueChange);
      case 'slider':
        return buildSliderControl(fieldDef, currentValue, onValueChange);
      case 'select':
        return buildSelectControl(fieldDef, currentValue, onValueChange);
      case 'segmented':
      case 'radio':
        return buildSegmentedControl(fieldDef, currentValue, onValueChange);
      case 'number':
        return buildNumberControl(fieldDef, currentValue, onValueChange);
      case 'text':
        return buildTextControl(fieldDef, currentValue, onValueChange);
      case 'textarea':
        return buildTextareaControl(fieldDef, currentValue, onValueChange);
      case 'color':
        return buildColorControl(fieldDef, currentValue, onValueChange);
      case 'hotkey':
        return buildHotkeyControl(fieldDef, currentValues, onValueChange);
      case 'button':
        return buildActionButtonControl(modId, fieldDef);
      default:
        return null;
    }
  }

  /**
   * Определяет, должна ли строка поля переходить в вертикальную компоновку (например для textarea или длинных segmented-переключателей).
   */
  function shouldStackFieldRow(fieldDef) {
    if (fieldDef.type === 'textarea' || Boolean(fieldDef.stacked)) {
      return true;
    }
    if (fieldDef.type !== 'segmented' || !Array.isArray(fieldDef.options)) {
      return false;
    }
    const estimatedWidthPx = fieldDef.options.reduce((total, option) => {
      const labelText = String(typeof option === 'object' && option !== null ? (option.label ?? option.value ?? '') : option);
      return total + 22 + labelText.length * 7;
    }, 6);
    return fieldDef.options.length > 6 || estimatedWidthPx > 320;
  }

  /**
   * Рендерит декларативную форму настроек мода в указанный контейнер (используется и на подстранице, и в pop-up).
   */
  function renderSettingsFieldsInto(containerElement, mod) {
    closeActiveSelectMenu();
    containerElement.innerHTML = '';

    const schema = Array.isArray(mod?.manifest?.settings) ? mod.manifest.settings : [];
    const currentValues = { ...(mod?.settings || {}) };
    const snapshotMods = creativeApi.getSnapshot()?.mods || [];
    const activeModIds = new Set(snapshotMods.filter((item) => item.active).map((item) => item.id));

    if (schema.length === 0) {
      const emptyBanner = document.createElement('div');
      emptyBanner.className = 'ag-cr-banner';
      emptyBanner.textContent = tr('У этого мода нет настраиваемых параметров.', 'This mod has no configurable settings.');
      containerElement.appendChild(emptyBanner);
      return;
    }

    const syncGroupVisibility = () => {
      containerElement.querySelectorAll('[data-cr-field-idx]').forEach((fieldNode) => {
        const fieldIndex = Number(fieldNode.getAttribute('data-cr-field-idx'));
        fieldNode.style.display = isFieldVisible(schema[fieldIndex], currentValues) ? '' : 'none';
      });
      containerElement.querySelectorAll('.ag-cr-settings-group').forEach((groupNode) => {
        const cardNode = groupNode.querySelector('.ag-cr-settings-card');
        if (!cardNode) {
          return;
        }
        const hasVisibleRow = Array.from(cardNode.children).some((child) => child.style.display !== 'none');
        groupNode.style.display = hasVisibleRow ? '' : 'none';
      });
    };

    const handleSettingChange = (key, value) => {
      currentValues[key] = value;
      // Отправляем изменение в хост мгновенно — живой мод получит его через ctx.settings.onChange
      creativeApi.callHost('creative:setModSetting', { modId: mod.id, key, value }).catch((err) => {
        showNotice(`${tr('Ошибка сохранения', 'Save error')}: ${err?.message || err}`);
      });
      syncGroupVisibility();
    };

    let currentGroupCard = null;
    let currentSectionWhenMod = null;
    let renderedControlCount = 0;

    const ensureGroupCard = () => {
      if (!currentGroupCard) {
        const groupElement = document.createElement('div');
        groupElement.className = 'ag-cr-settings-group';
        const cardElement = document.createElement('div');
        cardElement.className = 'ag-cr-settings-card';
        groupElement.appendChild(cardElement);
        containerElement.appendChild(groupElement);
        currentGroupCard = cardElement;
      }
      return currentGroupCard;
    };

    schema.forEach((rawFieldDef, fieldIndex) => {
      if (!rawFieldDef || !rawFieldDef.type) {
        return;
      }
      const fieldDef = getLocalizedFieldDef(mod.manifest, rawFieldDef);

      if (fieldDef.type === 'section') {
        currentSectionWhenMod = fieldDef.whenMod || null;
        if (!isWhenModSatisfied(currentSectionWhenMod, activeModIds)) {
          currentGroupCard = null;
          return;
        }

        const groupElement = document.createElement('div');
        groupElement.className = 'ag-cr-settings-group';

        const sectionHeader = document.createElement('div');
        sectionHeader.className = 'ag-cr-field-section';
        sectionHeader.setAttribute('data-cr-field-idx', String(fieldIndex));
        sectionHeader.style.display = isFieldVisible(fieldDef, currentValues) ? '' : 'none';
        sectionHeader.innerHTML = `<div class="ag-cr-field-section-title">${escapeHtml(fieldDef.label || fieldDef.title || '')}</div>${fieldDef.description ? `<div class="ag-cr-field-section-desc">${escapeHtml(fieldDef.description)}</div>` : ''}`;

        const cardElement = document.createElement('div');
        cardElement.className = 'ag-cr-settings-card';
        groupElement.append(sectionHeader, cardElement);
        containerElement.appendChild(groupElement);
        currentGroupCard = cardElement;
        return;
      }

      // Скрываем поля, привязанные к неактивному моду через `whenMod` (на уровне секции или самого поля)
      if (!isWhenModSatisfied(currentSectionWhenMod, activeModIds) || !isWhenModSatisfied(fieldDef.whenMod, activeModIds)) {
        return;
      }

      const rowElement = document.createElement('div');
      rowElement.className = `ag-cr-field${shouldStackFieldRow(fieldDef) ? ' is-stacked' : ''}`;
      rowElement.setAttribute('data-cr-field-idx', String(fieldIndex));
      rowElement.style.display = isFieldVisible(fieldDef, currentValues) ? '' : 'none';

      const infoBlock = document.createElement('div');
      infoBlock.className = 'ag-cr-field-info';
      infoBlock.innerHTML = `<span class="ag-cr-field-label">${escapeHtml(fieldDef.label || fieldDef.key || '')}</span>${fieldDef.description ? `<span class="ag-cr-field-desc">${escapeHtml(fieldDef.description)}</span>` : ''}`;
      rowElement.appendChild(infoBlock);

      const controlContainer = document.createElement('div');
      controlContainer.className = 'ag-cr-field-ctrl';
      if (fieldDef.type === 'textarea') {
        controlContainer.style.width = '100%';
      }

      const controlElement = buildSettingControlElement(mod.id, fieldDef, currentValues, handleSettingChange);
      if (controlElement) {
        controlContainer.appendChild(controlElement);
      }

      rowElement.appendChild(controlContainer);
      ensureGroupCard().appendChild(rowElement);
      renderedControlCount += 1;
    });

    if (renderedControlCount === 0) {
      const conditionalEmptyBanner = document.createElement('div');
      conditionalEmptyBanner.className = 'ag-cr-banner';
      conditionalEmptyBanner.textContent = tr(
        'Дополнительные настройки появятся после включения связанных модов.',
        'Additional settings will appear once related mods are enabled.'
      );
      containerElement.appendChild(conditionalEmptyBanner);
      return;
    }

    syncGroupVisibility();
  }

  // ==========================================================================
  // 5. Всплывающее окно настроек (fallback) и импорт/экспорт .zip
  // ==========================================================================

  function closeSettingsPopup() {
    closeActiveSelectMenu();
    if (popupBackdrop) {
      try {
        popupBackdrop.remove();
      } catch {
        // Оверлей мог быть уже удалён
      }
      popupBackdrop = null;
    }
    popupModId = '';
  }

  /**
   * Открывает резервный диалог настроек мода поверх окна (используется при необходимости вне подстраницы).
   */
  function openSettingsPopup(modId) {
    const snapshot = creativeApi.getSnapshot();
    const mod = (snapshot?.mods || []).find((item) => item.id === modId);
    if (!mod) {
      return;
    }

    closeSettingsPopup();
    popupModId = modId;

    const backdrop = document.createElement('div');
    backdrop.className = 'ag-cr-popup-backdrop';
    backdrop.setAttribute('data-ag-cr-owned', '1');

    const dialog = document.createElement('div');
    dialog.className = 'ag-cr-popup';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    const modDisplayName = getLocalizedModName(mod.manifest);
    const modDisplayDesc = getLocalizedModDescription(mod.manifest);
    dialog.innerHTML = `
      <div class="ag-cr-popup-head">
        <div class="ag-cr-mod-title-block">
          ${renderModIconHtml(mod)}
          <div style="min-width:0;">
            <h3 class="ag-cr-popup-title">${escapeHtml(modDisplayName)} — ${tr('Настройки', 'Settings')}</h3>
            <p class="ag-cr-popup-sub">${escapeHtml(modDisplayDesc || `v${mod.manifest.version}`)}</p>
          </div>
        </div>
        <button type="button" class="ag-cr-icon-btn" data-cr-pop="close" title="${tr('Закрыть', 'Close')}">${ICON_CLOSE}</button>
      </div>
      <div class="ag-cr-popup-body"></div>
      <div class="ag-cr-popup-foot">
        <button type="button" class="ag-cr-btn" data-cr-pop="reset">${tr('Сбросить по умолчанию', 'Reset to defaults')}</button>
        <button type="button" class="ag-cr-btn is-primary" data-cr-pop="close">${tr('Готово', 'Done')}</button>
      </div>
    `;

    const popupBody = dialog.querySelector('.ag-cr-popup-body');
    renderSettingsFieldsInto(popupBody, mod);

    dialog.querySelectorAll('[data-cr-pop="close"]').forEach((button) => {
      button.addEventListener('click', closeSettingsPopup);
    });
    dialog.querySelector('[data-cr-pop="reset"]')?.addEventListener('click', async () => {
      try {
        const result = await creativeApi.callHost('creative:resetModSettings', { modId: mod.id });
        const refreshedMod = (result?.snapshot?.mods || []).find((item) => item.id === mod.id);
        if (refreshedMod) {
          renderSettingsFieldsInto(popupBody, refreshedMod);
        }
        showNotice(tr(`Настройки «${modDisplayName}» сброшены.`, `Settings for "${modDisplayName}" reset.`));
      } catch (err) {
        showNotice(`${tr('Ошибка сброса', 'Reset error')}: ${err?.message || err}`);
      }
    });

    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop) {
        closeSettingsPopup();
      }
    });

    const handleEscape = (event) => {
      if (event.key === 'Escape' && popupBackdrop === backdrop) {
        event.stopPropagation();
        closeSettingsPopup();
        window.removeEventListener('keydown', handleEscape, true);
      }
    };
    window.addEventListener('keydown', handleEscape, true);

    backdrop.appendChild(dialog);
    document.body.appendChild(backdrop);
    popupBackdrop = backdrop;
  }

  /**
   * Открывает системный диалог выбора .zip-файла и отправляет архив на импорт в Node-хост.
   */
  function triggerZipImport() {
    if (!hiddenFileInput) {
      hiddenFileInput = document.createElement('input');
      hiddenFileInput.type = 'file';
      hiddenFileInput.accept = '.zip';
      hiddenFileInput.style.display = 'none';
      hiddenFileInput.setAttribute('data-ag-cr-owned', '1');
      document.body.appendChild(hiddenFileInput);
    }

    hiddenFileInput.value = '';
    hiddenFileInput.onchange = async () => {
      const selectedFile = hiddenFileInput.files?.[0];
      if (!selectedFile) {
        return;
      }
      try {
        const arrayBuffer = await selectedFile.arrayBuffer();
        const bytes = new Uint8Array(arrayBuffer);
        let binaryString = '';
        for (let i = 0; i < bytes.length; i += 1) {
          binaryString += String.fromCharCode(bytes[i]);
        }
        const base64Archive = btoa(binaryString);
        const result = await creativeApi.callHost('creative:importZip', { base64: base64Archive });
        const importedName = result?.modName || result?.modId;
        showNotice(tr(`Импортирован мод «${importedName}»!`, `Imported mod "${importedName}"!`));
      } catch (err) {
        showNotice(`${tr('Ошибка импорта ZIP', 'ZIP import error')}: ${err?.message || err}`, 5000);
      }
    };
    hiddenFileInput.click();
  }

  /**
   * Запрашивает ZIP-архив указанного мода у Node-хоста и запускает скачивание файла в браузере.
   */
  async function triggerZipExport(modId) {
    try {
      const result = await creativeApi.callHost('creative:exportZip', { modId });
      if (!result?.base64) {
        return;
      }
      const binaryString = atob(result.base64);
      const bytes = new Uint8Array(binaryString.length);
      for (let i = 0; i < binaryString.length; i += 1) {
        bytes[i] = binaryString.charCodeAt(i);
      }
      const blob = new Blob([bytes], { type: 'application/zip' });
      const downloadUrl = URL.createObjectURL(blob);
      const downloadLink = document.createElement('a');
      downloadLink.href = downloadUrl;
      downloadLink.download = result.filename || `${modId}.zip`;
      document.body.appendChild(downloadLink);
      downloadLink.click();
      downloadLink.remove();
      setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
      showNotice(tr(`Экспортирован ${downloadLink.download}`, `Exported ${downloadLink.download}`));
    } catch (err) {
      showNotice(`${tr('Ошибка экспорта', 'Export error')}: ${err?.message || err}`, 4500);
    }
  }

  // ==========================================================================
  // 6. Рендер правой панели (список модов и встроенная страница настроек мода)
  // ==========================================================================

  /**
   * Загружает индекс каталога модов через Node-хост и обновляет UI каталога.
   */
  async function loadCatalogData(forceRefresh = false) {
    if (isCatalogLoading) {
      return;
    }
    isCatalogLoading = true;
    catalogLoadError = '';
    if (activeSection === 'catalog') {
      renderPane(true);
    }

    try {
      const response = await creativeApi.callHost('catalog:fetch', { forceRefresh }, CATALOG_RPC_TIMEOUT_MS);
      catalogData = response || null;
      if (response?.errors?.length > 0 && (!response.mods || response.mods.length === 0)) {
        catalogLoadError = response.errors.map((item) => item.error).join('; ');
      }
    } catch (err) {
      catalogLoadError = err?.message || String(err);
    } finally {
      isCatalogLoading = false;
      if (activeSection === 'catalog') {
        renderPane(true);
      }
    }
  }

  /**
   * Открывает внешнюю HTTP(S)-ссылку (GitHub-репо, форму публикации) в системном браузере через хост.
   */
  function openExternalLink(url) {
    if (!url) {
      return;
    }
    creativeApi.callHost('catalog:openExternalUrl', { url }).catch((err) => {
      showNotice(`${tr('Не удалось открыть ссылку', 'Failed to open link')}: ${err?.message || err}`);
    });
  }

  /**
   * Возвращает HTML системной верхней карточки управления модом:
   * два главных тумблера («Включён» и «Автообновление») + кнопка ручного обновления при наличии новой версии.
   */
  function buildModManagementCardElement(mod) {
    const catalogMeta = mod.catalogMeta || {};
    const sourceType = catalogMeta.sourceType || 'local';
    const canToggleAutoUpdate = sourceType !== 'local' || Boolean(catalogMeta.inCatalog);
    const isAutoUpdateOn = Boolean(catalogMeta.autoUpdate);
    const availableUpdate = catalogMeta.availableUpdate || null;
    const isUpdatingThisMod = busyCatalogModIds.has(mod.id);

    let autoUpdateDesc = tr(
      'Локальный мод без источника в каталоге — файлы не перезаписываются.',
      'Local mod without a catalog source — files are never overwritten.'
    );
    if (sourceType === 'catalog') {
      const repoNote = catalogMeta.repo ? ` (${catalogMeta.repo})` : '';
      const tagNote = catalogMeta.releaseTag ? ` · ${catalogMeta.releaseTag}` : '';
      autoUpdateDesc = tr(
        `Обновляется из каталога по новым GitHub Releases${repoNote}${tagNote}.`,
        `Updates from catalog via new GitHub Releases${repoNote}${tagNote}.`
      );
    } else if (sourceType === 'github') {
      const tagNote = catalogMeta.releaseTag ? ` · ${catalogMeta.releaseTag}` : '';
      autoUpdateDesc = tr(
        `Установлен с GitHub (${catalogMeta.repo || 'репозиторий'}${tagNote}).`,
        `Installed from GitHub (${catalogMeta.repo || 'repository'}${tagNote}).`
      );
    } else if (catalogMeta.inCatalog) {
      autoUpdateDesc = tr(
        'Мод найден в каталоге. Включите, чтобы получать обновления из GitHub Releases.',
        'Mod found in catalog. Enable to receive updates from GitHub Releases.'
      );
    }

    const modDisplayName = getLocalizedModName(mod.manifest);
    const groupElement = document.createElement('div');
    groupElement.className = 'ag-cr-settings-group';
    groupElement.innerHTML = `
      <div class="ag-cr-settings-card">
        <div class="ag-cr-field">
          <div class="ag-cr-field-info">
            <span class="ag-cr-field-label">${tr('Включён', 'Enabled')}</span>
            <span class="ag-cr-field-desc">${tr('Включает или отключает работу этого мода в Antigravity.', 'Enables or disables this mod in Antigravity.')}</span>
          </div>
          <div class="ag-cr-field-ctrl">
            <button type="button" class="ag-cr-switch${mod.enabled ? ' is-on' : ''}" role="switch" aria-checked="${mod.enabled}" data-cr-sub="toggle" title="${mod.enabled ? tr('Выключить мод', 'Disable mod') : tr('Включить мод', 'Enable mod')}">
              <span class="ag-cr-switch-knob"></span>
            </button>
          </div>
        </div>
        <div class="ag-cr-field">
          <div class="ag-cr-field-info">
            <span class="ag-cr-field-label">${tr('Автообновление', 'Auto-update')}</span>
            <span class="ag-cr-field-desc">${escapeHtml(autoUpdateDesc)}</span>
          </div>
          <div class="ag-cr-field-ctrl">
            ${
              availableUpdate
                ? `<button type="button" class="ag-cr-btn is-primary" data-cr-sub="update-now" ${isUpdatingThisMod ? 'disabled' : ''}>${isUpdatingThisMod ? tr('Обновление…', 'Updating…') : `${tr('Обновить', 'Update')} → v${escapeHtml(availableUpdate.version)}`}</button>`
                : ''
            }
            <button type="button" class="ag-cr-switch${isAutoUpdateOn ? ' is-on' : ''}${!canToggleAutoUpdate ? ' is-disabled-switch' : ''}" role="switch" aria-checked="${isAutoUpdateOn}" data-cr-sub="auto-update" ${!canToggleAutoUpdate ? `disabled title="${escapeHtml(tr('Локальный мод без источника в каталоге', 'Local mod without a catalog source'))}"` : `title="${escapeHtml(isAutoUpdateOn ? tr('Отключить автообновление', 'Disable auto-update') : tr('Включить автообновление', 'Enable auto-update'))}"`}>
              <span class="ag-cr-switch-knob"></span>
            </button>
          </div>
        </div>
      </div>
    `;

    groupElement.querySelector('[data-cr-sub="toggle"]')?.addEventListener('click', () => {
      const latestMod = creativeApi.getSnapshot()?.mods?.find((item) => item.id === mod.id);
      const nextEnabled = !(latestMod ? latestMod.enabled : mod.enabled);
      creativeApi.callHost('creative:toggleMod', { modId: mod.id, enabled: nextEnabled }).catch((err) => {
        showNotice(`${tr('Ошибка переключения', 'Toggle error')}: ${err?.message || err}`);
      });
    });

    groupElement.querySelector('[data-cr-sub="auto-update"]')?.addEventListener('click', () => {
      if (!canToggleAutoUpdate) {
        return;
      }
      const latestMod = creativeApi.getSnapshot()?.mods?.find((item) => item.id === mod.id);
      const nextAuto = !(latestMod?.catalogMeta ? latestMod.catalogMeta.autoUpdate : isAutoUpdateOn);
      creativeApi.callHost('catalog:setModAutoUpdate', { modId: mod.id, enabled: nextAuto }).catch((err) => {
        showNotice(`${tr('Ошибка сохранения автообновления', 'Auto-update save error')}: ${err?.message || err}`);
      });
    });

    groupElement.querySelector('[data-cr-sub="update-now"]')?.addEventListener('click', async () => {
      if (busyCatalogModIds.has(mod.id)) {
        return;
      }
      busyCatalogModIds.add(mod.id);
      renderPane(true);
      try {
        const result = await creativeApi.callHost('catalog:updateMod', { modId: mod.id }, CATALOG_RPC_TIMEOUT_MS);
        const nextVer = result?.version || availableUpdate.version;
        showNotice(tr(`Мод «${modDisplayName}» обновлён до v${nextVer}!`, `Mod "${modDisplayName}" updated to v${nextVer}!`));
      } catch (err) {
        showNotice(`${tr('Ошибка обновления', 'Update error')}: ${err?.message || err}`, 5000);
      } finally {
        busyCatalogModIds.delete(mod.id);
        renderPane(true);
      }
    });

    return groupElement;
  }

  /**
   * Рендерит встроенную подстраницу настроек конкретного мода с кнопкой «Вернуться»,
   * тегами связей и двумя главными пунктами («Включён» и «Автообновление»).
   */
  function renderModSettingsSubpage(mod, allMods, isSafeMode, forceRender) {
    const relationRows = collectModRelationRows(mod, allMods);
    const catalogMeta = mod.catalogMeta || {};
    const activeModsSignature = allMods
      .map((item) => `${item.id}:${item.enabled ? 1 : 0}:${item.active ? 1 : 0}`)
      .join(',');
    const relationsSignature = relationRows
      .map((row) => `${row.kind}:${row.tags.map((tag) => `${tag.modId}=${tag.stateClass}`).join(',')}`)
      .join('|');
    const missingReqSignature = (mod.missingRequires || []).map((item) => `${item.modId}:${item.status}`).join(',');
    const catalogMetaSignature = [
      catalogMeta.sourceType || 'local',
      catalogMeta.autoUpdate ? 1 : 0,
      catalogMeta.inCatalog ? 1 : 0,
      catalogMeta.availableUpdate?.version || '',
      catalogMeta.isRevoked ? 1 : 0,
      busyCatalogModIds.has(mod.id) ? 1 : 0,
    ].join('/');

    // Сохраняем фокус, позицию скролла и плавность перетаскивания слайдера, пока не изменились локаль/моды/связи/иконка
    const pageMetaSignature = [
      getUiLocale(),
      mod.iconDataUrl ? mod.contentHash : '',
      mod.manifest?.iconFit || 'cover',
      isSafeMode ? 1 : 0,
      isRelationsCollapsed ? 1 : 0,
      activeModsSignature,
      relationsSignature,
      missingReqSignature,
      catalogMetaSignature,
    ].join('::');

    const isSameRenderedPage =
      !forceRender &&
      rightPane.getAttribute('data-cr-rendered-section') === activeSection &&
      rightPane.getAttribute('data-cr-rendered-meta') === pageMetaSignature;

    if (isSameRenderedPage) {
      const headerSwitch = rightPane.querySelector('[data-cr-sub="toggle"]');
      if (headerSwitch) {
        headerSwitch.classList.toggle('is-on', Boolean(mod.enabled));
        headerSwitch.setAttribute('aria-checked', String(Boolean(mod.enabled)));
        headerSwitch.title = mod.enabled ? tr('Выключить мод', 'Disable mod') : tr('Включить мод', 'Enable mod');
      }
      const noticeSlot = rightPane.querySelector('[data-cr-sub="notice"]');
      if (noticeSlot) {
        noticeSlot.textContent = statusNotice || '';
        noticeSlot.style.display = statusNotice ? '' : 'none';
      }
      return;
    }

    hideRelationTooltip();
    const canResetSettings = hasConfigurableSettings(mod);
    const missingRequiresHtml = buildMissingRequiresHtml(mod, isSafeMode);
    const revokedHtml = catalogMeta.isRevoked
      ? `<div class="ag-cr-error-box">${tr('Этот мод удалён владельцем из каталога и не будет обновляться автоматически.', 'This mod was removed from the catalog by its owner and will not auto-update.')}</div>`
      : '';
    const modDisplayName = getLocalizedModName(mod.manifest);
    const modDisplayDesc = getLocalizedModDescription(mod.manifest);

    rightPane.setAttribute('data-cr-rendered-section', activeSection);
    rightPane.setAttribute('data-cr-rendered-meta', pageMetaSignature);
    rightPane.innerHTML = `
      <div class="ag-cr-pane-inner">
        <div class="ag-cr-pane-header">
          <button type="button" class="ag-cr-back-btn" data-cr-sub="back">${ICON_BACK}<span>${tr('Вернуться', 'Back')}</span></button>
          <div class="ag-cr-pane-title-row" style="align-items:flex-start;">
            <div class="ag-cr-mod-title-block" style="flex:1 1 260px;min-width:0;">
              ${renderModIconHtml(mod, { large: true })}
              <div style="flex:1 1 auto;min-width:0;">
                <div class="ag-cr-mod-head">
                  <h2 class="ag-cr-pane-title">${escapeHtml(modDisplayName)}</h2>
                  <span class="ag-cr-mod-ver">v${escapeHtml(mod.manifest.version)}</span>
                  ${mod.hasBackend ? '<span class="ag-cr-mod-tag">Node</span>' : ''}
                </div>
                ${modDisplayDesc ? `<p class="ag-cr-pane-subtitle">${escapeHtml(modDisplayDesc)}</p>` : ''}
              </div>
            </div>
            <div class="ag-cr-mod-actions">
              ${catalogMeta.repo ? `<button type="button" class="ag-cr-btn" data-cr-sub="open-repo" title="${escapeHtml(tr('Открыть репозиторий на GitHub', 'Open GitHub repository'))}">${ICON_EXTERNAL}<span>GitHub</span></button>` : ''}
              ${canResetSettings ? `<button type="button" class="ag-cr-btn" data-cr-sub="reset">${tr('Сбросить', 'Reset')}</button>` : ''}
            </div>
          </div>
          <div data-cr-sub="relations-slot"></div>
        </div>
        ${revokedHtml}
        ${missingRequiresHtml}
        <div class="ag-cr-banner" data-cr-sub="notice" style="display:${statusNotice ? '' : 'none'}">${escapeHtml(statusNotice)}</div>
        <div class="ag-cr-pane-body"></div>
      </div>
    `;

    const relationsSlot = rightPane.querySelector('[data-cr-sub="relations-slot"]');
    const relationsBlock = buildRelationsBlockElement(relationRows, () => renderPane(true));
    if (relationsSlot) {
      if (relationsBlock) {
        relationsSlot.replaceWith(relationsBlock);
      } else {
        relationsSlot.remove();
      }
    }

    bindQuickEnableDependencyButtons(rightPane);

    rightPane.querySelector('[data-cr-sub="back"]')?.addEventListener('click', () => setActiveSection('mods'));
    rightPane.querySelector('[data-cr-sub="open-repo"]')?.addEventListener('click', () => {
      if (catalogMeta.repo) {
        openExternalLink(`https://github.com/${catalogMeta.repo}`);
      }
    });
    rightPane.querySelector('[data-cr-sub="reset"]')?.addEventListener('click', async () => {
      try {
        await creativeApi.callHost('creative:resetModSettings', { modId: mod.id });
        statusNotice = tr(`Настройки «${modDisplayName}» сброшены.`, `Settings for "${modDisplayName}" reset.`);
        renderPane(true);
        if (noticeTimerId) {
          clearTimeout(noticeTimerId);
        }
        noticeTimerId = setTimeout(() => {
          statusNotice = '';
          noticeTimerId = 0;
          renderPane(false);
        }, DEFAULT_NOTICE_DURATION_MS);
      } catch (err) {
        showNotice(`${tr('Ошибка', 'Error')}: ${err?.message || err}`);
      }
    });

    const bodyElement = rightPane.querySelector('.ag-cr-pane-body');
    const customSettingsHost = document.createElement('div');
    customSettingsHost.className = 'ag-cr-custom-settings-host';

    if (canResetSettings) {
      renderSettingsFieldsInto(customSettingsHost, mod);
    }

    bodyElement.innerHTML = '';
    bodyElement.appendChild(buildModManagementCardElement(mod));
    if (canResetSettings) {
      bodyElement.appendChild(customSettingsHost);
    }
  }

  /**
   * Создаёт DOM-карточку одного мода на странице «Каталог модов».
   */
  function buildCatalogCardElement(catalogMod, installedModsById, catalogModsById) {
    const localMod = installedModsById.get(catalogMod.id) || null;
    const isInstalled = Boolean(localMod);
    const availableUpdate = localMod?.catalogMeta?.availableUpdate || null;
    const hasUpdate = Boolean(isInstalled && (availableUpdate || catalogMod.hasUpdate));
    const isBusy = busyCatalogModIds.has(catalogMod.id);

    const cardElement = document.createElement('div');
    cardElement.className = 'ag-cr-mod-card';

    const displayName = getLocalizedModName(catalogMod);
    const displayDesc = getLocalizedModDescription(catalogMod);

    const iconHtml = catalogMod.iconDataUrl
      ? `<div class="ag-cr-mod-icon${catalogMod.iconFit === 'contain' ? ' is-contain' : ''}"><img src="${escapeHtml(catalogMod.iconDataUrl)}" alt="" loading="lazy" decoding="async"/></div>`
      : `<div class="ag-cr-mod-icon is-fallback" aria-hidden="true">${escapeHtml(String(displayName || catalogMod.id).trim().charAt(0).toUpperCase() || '?')}</div>`;

    const relationGroups = [
      { type: 'requires', label: tr('Требует', 'Requires') },
      { type: 'modifies', label: tr('Изменяет', 'Modifies') },
      { type: 'integrates', label: tr('Интеграции', 'Integrates') },
    ];
    const relationRowsHtml = relationGroups
      .map((group) => {
        const items = (catalogMod.relations || []).filter((rel) => rel.type === group.type);
        if (items.length === 0) {
          return '';
        }
        const tagsHtml = items
          .map((rel) => {
            const targetLocal = installedModsById.get(rel.mod);
            const targetRemote = catalogModsById.get(rel.mod);
            const tagLabel = targetLocal
              ? getLocalizedModName(targetLocal.manifest)
              : targetRemote
                ? getLocalizedModName(targetRemote)
                : rel.mod;
            let stateClass = 'is-missing';
            if (targetLocal?.active) {
              stateClass = 'is-active';
            } else if (targetLocal) {
              stateClass = group.type === 'requires' ? 'is-req-warn' : 'is-disabled';
            } else if (group.type === 'requires') {
              stateClass = targetRemote ? 'is-req-warn' : 'is-req-missing';
            }
            const localizedReason = getLocalizedRelationReason(catalogMod, rel.mod, rel.reason);
            const titleAttr = localizedReason ? ` title="${escapeHtml(localizedReason)}"` : '';
            return `<span class="ag-cr-rel-tag ${stateClass}"${titleAttr}>${escapeHtml(tagLabel)}</span>`;
          })
          .join('');
        return `<div class="ag-cr-relations-row"><span class="ag-cr-relations-label">${group.label}:</span><div class="ag-cr-relations-tags">${tagsHtml}</div></div>`;
      })
      .filter(Boolean)
      .join('');

    const extraDeps = !isInstalled
      ? [
          ...(catalogMod.installDependencies || []).map((dep) => dep.name),
          ...(catalogMod.enableDependencies || []).map((dep) => `${dep.name} (${tr('включится', 'will enable')})`),
        ]
      : [];
    const missingDeps = !isInstalled ? catalogMod.missingDependencies || [] : [];

    let depsHintHtml = '';
    if (missingDeps.length > 0) {
      depsHintHtml = `<div class="ag-cr-catalog-dep-warn">${tr('Отсутствует обязательный мод в каталоге', 'Missing required mod in catalog')}: ${escapeHtml(missingDeps.join(', '))}</div>`;
    } else if (extraDeps.length > 0) {
      depsHintHtml = `<div class="ag-cr-catalog-dep-hint">${tr('Установится вместе с', 'Will also install')}: <strong>${escapeHtml(extraDeps.join(', '))}</strong></div>`;
    }

    let actionButtonsHtml = '';
    if (isBusy) {
      actionButtonsHtml = `<button type="button" class="ag-cr-btn is-primary" disabled>${isInstalled ? tr('Обновление…', 'Updating…') : tr('Установка…', 'Installing…')}</button>`;
    } else if (hasUpdate) {
      actionButtonsHtml = `<button type="button" class="ag-cr-btn is-primary" data-cat-act="update">${tr('Обновить', 'Update')} → v${escapeHtml(catalogMod.version)}</button>`;
    } else if (isInstalled) {
      actionButtonsHtml = `<span class="ag-cr-catalog-installed-pill">${tr('Установлено', 'Installed')}</span>`;
    } else if (missingDeps.length > 0) {
      actionButtonsHtml = `<button type="button" class="ag-cr-btn" disabled>${tr('Нет зависимости', 'Missing dependency')}</button>`;
    } else {
      const baseInstallLabel = tr('Установить', 'Install');
      const installLabel = extraDeps.length > 0 ? `${baseInstallLabel} (+${extraDeps.length})` : baseInstallLabel;
      actionButtonsHtml = `<button type="button" class="ag-cr-btn is-primary" data-cat-act="install">${installLabel}</button>`;
    }

    cardElement.innerHTML = `
      <div class="ag-cr-mod-row">
        <div class="ag-cr-mod-left">
          ${iconHtml}
          <div class="ag-cr-mod-meta">
            <div class="ag-cr-mod-head">
              <span class="ag-cr-mod-name">${escapeHtml(displayName)}</span>
              <span class="ag-cr-mod-ver">v${escapeHtml(catalogMod.version)}</span>
              ${catalogMod.hasBackend ? '<span class="ag-cr-mod-tag">Node</span>' : ''}
              ${catalogMod.author ? `<span class="ag-cr-catalog-author">@${escapeHtml(catalogMod.author)}</span>` : ''}
            </div>
            ${displayDesc ? `<div class="ag-cr-mod-desc">${escapeHtml(displayDesc)}</div>` : ''}
            ${relationRowsHtml ? `<div class="ag-cr-relations-block ag-cr-catalog-relations">${relationRowsHtml}</div>` : ''}
            ${depsHintHtml}
          </div>
        </div>
        <div class="ag-cr-mod-actions ag-cr-catalog-actions">
          ${catalogMod.repoUrl ? `<button type="button" class="ag-cr-icon-btn" data-cat-act="github" title="${escapeHtml(tr('Открыть на GitHub', 'Open on GitHub'))}">${ICON_EXTERNAL}</button>` : ''}
          ${actionButtonsHtml}
        </div>
      </div>
    `;

    cardElement.querySelector('[data-cat-act="github"]')?.addEventListener('click', () => {
      openExternalLink(catalogMod.releaseUrl || catalogMod.repoUrl);
    });
    cardElement.querySelector('[data-cat-act="install"]')?.addEventListener('click', async () => {
      if (busyCatalogModIds.has(catalogMod.id)) {
        return;
      }
      busyCatalogModIds.add(catalogMod.id);
      renderPane(true);
      try {
        const result = await creativeApi.callHost('catalog:install', { modId: catalogMod.id }, CATALOG_RPC_TIMEOUT_MS);
        const totalInstalled = result?.installedIds?.length || 1;
        const msg =
          totalInstalled > 1
            ? tr(`Установлен «${displayName}» (+${totalInstalled - 1} завис.)!`, `Installed "${displayName}" (+${totalInstalled - 1} deps)!`)
            : tr(`Мод «${displayName}» установлен!`, `Mod "${displayName}" installed!`);
        showNotice(msg);
        await loadCatalogData(false);
      } catch (err) {
        showNotice(`${tr('Ошибка установки', 'Install error')}: ${err?.message || err}`, 5000);
      } finally {
        busyCatalogModIds.delete(catalogMod.id);
        renderPane(true);
      }
    });
    cardElement.querySelector('[data-cat-act="update"]')?.addEventListener('click', async () => {
      if (busyCatalogModIds.has(catalogMod.id)) {
        return;
      }
      busyCatalogModIds.add(catalogMod.id);
      renderPane(true);
      try {
        const result = await creativeApi.callHost('catalog:updateMod', { modId: catalogMod.id }, CATALOG_RPC_TIMEOUT_MS);
        const nextVer = result?.version || catalogMod.version;
        showNotice(tr(`Мод «${displayName}» обновлён до v${nextVer}!`, `Mod "${displayName}" updated to v${nextVer}!`));
        await loadCatalogData(false);
      } catch (err) {
        showNotice(`${tr('Ошибка обновления', 'Update error')}: ${err?.message || err}`, 5000);
      } finally {
        busyCatalogModIds.delete(catalogMod.id);
        renderPane(true);
      }
    });

    return cardElement;
  }

  /**
   * Отрисовывает подстраницу «Каталог модов» (открывается по кнопке «+ Добавить мод»).
   */
  function renderCatalogSubpage(snapshot, installedMods) {
    rightPane.setAttribute('data-cr-rendered-section', 'catalog');
    rightPane.removeAttribute('data-cr-rendered-meta');

    const installedModsById = new Map(installedMods.map((mod) => [mod.id, mod]));
    const remoteMods = Array.isArray(catalogData?.mods) ? catalogData.mods : [];
    const catalogModsById = new Map(remoteMods.map((mod) => [mod.id, mod]));
    const catalogUrls = catalogData?.urls || snapshot?.catalog?.urls || [];
    const submitUrl =
      catalogData?.submitUrl ||
      snapshot?.catalog?.submitUrl ||
      'https://github.com/C-like-900/Antigravity-creative-registry/issues/new?template=submit-mod.yml';

    const queryLower = catalogSearchQuery.trim().toLowerCase();
    const filteredRemoteMods = remoteMods.filter((remoteMod) => {
      const localMod = installedModsById.get(remoteMod.id);
      const isInstalled = Boolean(localMod);
      const hasUpdate = Boolean(isInstalled && (localMod?.catalogMeta?.availableUpdate || remoteMod.hasUpdate));

      if (catalogFilter === 'available' && isInstalled) {
        return false;
      }
      if (catalogFilter === 'installed' && !isInstalled) {
        return false;
      }
      if (catalogFilter === 'updates' && !hasUpdate) {
        return false;
      }
      if (!queryLower) {
        return true;
      }
      const localizedName = getLocalizedModName(remoteMod).toLowerCase();
      const localizedDesc = getLocalizedModDescription(remoteMod).toLowerCase();
      return (
        remoteMod.id.includes(queryLower) ||
        String(remoteMod.name || '').toLowerCase().includes(queryLower) ||
        localizedName.includes(queryLower) ||
        String(remoteMod.description || '').toLowerCase().includes(queryLower) ||
        localizedDesc.includes(queryLower) ||
        String(remoteMod.author || '').toLowerCase().includes(queryLower)
      );
    });

    const githubInstallBarHtml = isGithubUrlBarOpen
      ? `<div class="ag-cr-catalog-panel">
          <div class="ag-cr-catalog-panel-title">${tr('Установить мод напрямую по ссылке GitHub Releases', 'Install a mod directly from GitHub Releases')}</div>
          <div class="ag-cr-catalog-url-row">
            <input type="text" class="ag-cr-input ag-cr-catalog-url-input" data-cat-in="gh-url" placeholder="https://github.com/owner/repo" value="${escapeHtml(githubUrlDraft)}"/>
            <input type="text" class="ag-cr-input ag-cr-catalog-path-input" data-cat-in="gh-path" placeholder="${escapeHtml(tr('Папка (опционально, напр. mods/my-mod)', 'Subpath (optional, e.g. mods/my-mod)'))}" value="${escapeHtml(githubSubpathDraft)}"/>
            <button type="button" class="ag-cr-btn is-primary" data-cat-act="gh-install" ${isGithubInstalling ? 'disabled' : ''}>${isGithubInstalling ? tr('Установка…', 'Installing…') : tr('Установить', 'Install')}</button>
          </div>
          <div class="ag-cr-field-desc">${tr('Скачивает последний опубликованный GitHub Release (.zip) и включает автообновление для этого мода.', 'Downloads the latest published GitHub Release (.zip) and enables auto-update for this mod.')}</div>
        </div>`
      : '';

    const sourcesPanelHtml = isSourcesPanelOpen
      ? `<div class="ag-cr-catalog-panel">
          <div class="ag-cr-catalog-panel-head">
            <span class="ag-cr-catalog-panel-title">${tr('Источники каталога (catalog.json)', 'Catalog sources (catalog.json)')}</span>
            <button type="button" class="ag-cr-btn" data-cat-act="src-reset">${tr('Сбросить по умолчанию', 'Reset to defaults')}</button>
          </div>
          <div class="ag-cr-catalog-sources-list">
            ${
              catalogUrls.length > 0
                ? catalogUrls
                    .map(
                      (url, index) => `
                  <div class="ag-cr-catalog-source-item">
                    <span class="ag-cr-catalog-source-url">${escapeHtml(url)}</span>
                    <button type="button" class="ag-cr-icon-btn is-danger" data-cat-src-del="${index}" title="${escapeHtml(tr('Удалить источник', 'Remove source'))}">${ICON_CLOSE}</button>
                  </div>`
                    )
                    .join('')
                : `<div class="ag-cr-field-desc">${tr('Нет подключённых URL каталогов.', 'No catalog URLs configured.')}</div>`
            }
          </div>
          <div class="ag-cr-catalog-url-row">
            <input type="text" class="ag-cr-input ag-cr-catalog-url-input" data-cat-in="new-src" placeholder="https://example.github.io/registry/catalog.json" value="${escapeHtml(newSourceUrlDraft)}"/>
            <button type="button" class="ag-cr-btn" data-cat-act="src-add">${tr('Добавить URL', 'Add URL')}</button>
          </div>
        </div>`
      : '';

    rightPane.innerHTML = `
      <div class="ag-cr-pane-inner">
        <div class="ag-cr-pane-header">
          <button type="button" class="ag-cr-back-btn" data-cat-act="back">${ICON_BACK}<span>${tr('Вернуться', 'Back')}</span></button>
          <div class="ag-cr-pane-title-row">
            <div>
              <h2 class="ag-cr-pane-title">${tr('Каталог модов', 'Mod Catalog')}</h2>
              <p class="ag-cr-pane-subtitle">${tr('Установка и автообновления из GitHub Releases', 'Install and auto-update via GitHub Releases')}</p>
            </div>
            <div class="ag-cr-header-actions">
              <button type="button" class="ag-cr-btn${isGithubUrlBarOpen ? ' is-primary' : ''}" data-cat-act="toggle-gh-bar">${ICON_PLUS}<span>${tr('По ссылке GitHub', 'From GitHub URL')}</span></button>
              <button type="button" class="ag-cr-btn" data-cat-act="publish">${ICON_EXTERNAL}<span>${tr('Опубликовать свой мод', 'Publish your mod')}</span></button>
            </div>
          </div>
          ${githubInstallBarHtml}
          <div class="ag-cr-toolbar">
            <div class="ag-cr-search-wrap">
              ${ICON_SEARCH}
              <input type="text" class="ag-cr-search" data-cat-in="search" placeholder="${escapeHtml(tr('Поиск по названию, описанию, автору…', 'Search by name, description, author…'))}" value="${escapeHtml(catalogSearchQuery)}"/>
            </div>
            <div class="ag-cr-segmented" data-cat-filter-group="1">
              <button type="button" class="ag-cr-seg-btn${catalogFilter === 'all' ? ' is-active' : ''}" data-cat-filter="all">${tr('Все', 'All')}</button>
              <button type="button" class="ag-cr-seg-btn${catalogFilter === 'available' ? ' is-active' : ''}" data-cat-filter="available">${tr('Новые', 'New')}</button>
              <button type="button" class="ag-cr-seg-btn${catalogFilter === 'installed' ? ' is-active' : ''}" data-cat-filter="installed">${tr('Установлены', 'Installed')}</button>
              <button type="button" class="ag-cr-seg-btn${catalogFilter === 'updates' ? ' is-active' : ''}" data-cat-filter="updates">${tr('Обновления', 'Updates')}</button>
            </div>
            <button type="button" class="ag-cr-btn" data-cat-act="refresh" ${isCatalogLoading ? 'disabled' : ''}>${ICON_REFRESH}<span>${isCatalogLoading ? tr('Загрузка…', 'Loading…') : tr('Обновить', 'Refresh')}</span></button>
            <button type="button" class="ag-cr-btn${isSourcesPanelOpen ? ' is-primary' : ''}" data-cat-act="toggle-sources">${tr('Источники', 'Sources')}</button>
          </div>
          ${sourcesPanelHtml}
        </div>
        <div class="ag-cr-pane-body"></div>
      </div>
    `;

    rightPane.querySelector('[data-cat-act="back"]')?.addEventListener('click', () => setActiveSection('mods'));
    rightPane.querySelector('[data-cat-act="publish"]')?.addEventListener('click', () => openExternalLink(submitUrl));
    rightPane.querySelector('[data-cat-act="toggle-gh-bar"]')?.addEventListener('click', () => {
      isGithubUrlBarOpen = !isGithubUrlBarOpen;
      renderPane(true);
    });
    rightPane.querySelector('[data-cat-act="toggle-sources"]')?.addEventListener('click', () => {
      isSourcesPanelOpen = !isSourcesPanelOpen;
      renderPane(true);
    });
    rightPane.querySelector('[data-cat-act="refresh"]')?.addEventListener('click', () => {
      void loadCatalogData(true);
    });

    const searchInput = rightPane.querySelector('[data-cat-in="search"]');
    searchInput?.addEventListener('input', () => {
      catalogSearchQuery = searchInput.value;
      const cursorPosition = searchInput.selectionStart;
      renderPane(true);
      const refocusedInput = rightPane.querySelector('[data-cat-in="search"]');
      if (refocusedInput) {
        refocusedInput.focus();
        refocusedInput.setSelectionRange(cursorPosition, cursorPosition);
      }
    });

    rightPane.querySelectorAll('[data-cat-filter]').forEach((filterBtn) => {
      filterBtn.addEventListener('click', () => {
        catalogFilter = filterBtn.getAttribute('data-cat-filter') || 'all';
        renderPane(true);
      });
    });

    const ghUrlInput = rightPane.querySelector('[data-cat-in="gh-url"]');
    const ghPathInput = rightPane.querySelector('[data-cat-in="gh-path"]');
    ghUrlInput?.addEventListener('input', () => {
      githubUrlDraft = ghUrlInput.value;
    });
    ghPathInput?.addEventListener('input', () => {
      githubSubpathDraft = ghPathInput.value;
    });
    rightPane.querySelector('[data-cat-act="gh-install"]')?.addEventListener('click', async () => {
      if (isGithubInstalling || !githubUrlDraft.trim()) {
        return;
      }
      isGithubInstalling = true;
      renderPane(true);
      try {
        const result = await creativeApi.callHost(
          'catalog:installFromUrl',
          { url: githubUrlDraft.trim(), path: githubSubpathDraft.trim() },
          CATALOG_RPC_TIMEOUT_MS
        );
        githubUrlDraft = '';
        githubSubpathDraft = '';
        isGithubUrlBarOpen = false;
        const installedName = result?.modName || result?.modId;
        const installedVersion = result?.version || '1.0.0';
        showNotice(tr(`Установлен «${installedName}» (v${installedVersion})!`, `Installed "${installedName}" (v${installedVersion})!`));
      } catch (err) {
        showNotice(`${tr('Ошибка установки с GitHub', 'GitHub install error')}: ${err?.message || err}`, 5500);
      } finally {
        isGithubInstalling = false;
        renderPane(true);
      }
    });

    const newSrcInput = rightPane.querySelector('[data-cat-in="new-src"]');
    newSrcInput?.addEventListener('input', () => {
      newSourceUrlDraft = newSrcInput.value;
    });
    rightPane.querySelector('[data-cat-act="src-add"]')?.addEventListener('click', async () => {
      const candidate = newSourceUrlDraft.trim();
      if (!candidate) {
        return;
      }
      try {
        const nextUrls = Array.from(new Set([...catalogUrls, candidate]));
        catalogData = await creativeApi.callHost('catalog:setSources', { urls: nextUrls }, CATALOG_RPC_TIMEOUT_MS);
        newSourceUrlDraft = '';
        showNotice(tr('Источник каталога добавлен.', 'Catalog source added.'));
        renderPane(true);
      } catch (err) {
        showNotice(`${tr('Ошибка добавления источника', 'Add source error')}: ${err?.message || err}`);
      }
    });
    rightPane.querySelector('[data-cat-act="src-reset"]')?.addEventListener('click', async () => {
      try {
        catalogData = await creativeApi.callHost('catalog:setSources', { resetDefault: true }, CATALOG_RPC_TIMEOUT_MS);
        showNotice(tr('Восстановлен каталог по умолчанию.', 'Default catalog restored.'));
        renderPane(true);
      } catch (err) {
        showNotice(`${tr('Ошибка сброса источников', 'Reset sources error')}: ${err?.message || err}`);
      }
    });
    rightPane.querySelectorAll('[data-cat-src-del]').forEach((delBtn) => {
      delBtn.addEventListener('click', async () => {
        const delIndex = Number(delBtn.getAttribute('data-cat-src-del'));
        const nextUrls = catalogUrls.filter((_url, idx) => idx !== delIndex);
        try {
          catalogData = await creativeApi.callHost('catalog:setSources', { urls: nextUrls }, CATALOG_RPC_TIMEOUT_MS);
          renderPane(true);
        } catch (err) {
          showNotice(`${tr('Ошибка удаления источника', 'Remove source error')}: ${err?.message || err}`);
        }
      });
    });

    const bodyElement = rightPane.querySelector('.ag-cr-pane-body');

    if (statusNotice) {
      const noticeBanner = document.createElement('div');
      noticeBanner.className = 'ag-cr-banner';
      noticeBanner.textContent = statusNotice;
      bodyElement.appendChild(noticeBanner);
    }

    if (catalogLoadError) {
      const errBanner = document.createElement('div');
      errBanner.className = 'ag-cr-banner is-warn';
      errBanner.textContent = tr(
        `Не удалось загрузить каталог: ${catalogLoadError}. Вы всё ещё можете установить любой мод по прямой ссылке GitHub.`,
        `Failed to load catalog: ${catalogLoadError}. You can still install any mod directly from a GitHub URL.`
      );
      bodyElement.appendChild(errBanner);
    }

    if (isCatalogLoading && remoteMods.length === 0) {
      const loadingBanner = document.createElement('div');
      loadingBanner.className = 'ag-cr-banner';
      loadingBanner.textContent = tr('Загружаем список модов из каталога…', 'Loading mods from catalog…');
      bodyElement.appendChild(loadingBanner);
      return;
    }

    if (filteredRemoteMods.length === 0) {
      const emptyBanner = document.createElement('div');
      emptyBanner.className = 'ag-cr-banner';
      emptyBanner.textContent =
        remoteMods.length === 0
          ? tr(
              'В каталоге пока нет опубликованных модов. Нажмите «Опубликовать свой мод» или «+ По ссылке GitHub».',
              'No mods published in this catalog yet. Click "Publish your mod" or "+ From GitHub URL".'
            )
          : tr('По выбранному фильтру моды не найдены.', 'No mods match the current filter.');
      bodyElement.appendChild(emptyBanner);
      return;
    }

    const sectionHead = document.createElement('div');
    sectionHead.className = 'ag-cr-section-head';
    sectionHead.innerHTML = `<span class="ag-cr-section-label">${tr('Доступно в каталоге', 'Available in catalog')}</span><span class="ag-cr-section-count">${filteredRemoteMods.length}</span>`;
    bodyElement.appendChild(sectionHead);

    const listElement = document.createElement('div');
    listElement.className = 'ag-cr-mod-list';
    bodyElement.appendChild(listElement);

    for (const catalogMod of filteredRemoteMods) {
      listElement.appendChild(buildCatalogCardElement(catalogMod, installedModsById, catalogModsById));
    }
  }

  /**
   * Создаёт DOM-карточку одного мода в общем списке Creative Mods.
   */
  function buildModCardElement(mod, { allMods, totalModsCount, isSafeMode, conflicts, showIconColumn }) {
    const errorMessage = mod.loadError || creativeApi.getRuntimeError(mod.id);
    const missingRequires = Array.isArray(mod.missingRequires) ? mod.missingRequires : [];
    const catalogMeta = mod.catalogMeta || {};
    const availableUpdate = catalogMeta.availableUpdate || null;
    const isRevoked = Boolean(catalogMeta.isRevoked);
    const isUpdating = busyCatalogModIds.has(mod.id);
    const hasActiveMissingReq = mod.enabled && !isSafeMode && missingRequires.length > 0;
    const hasHardMissingReq =
      hasActiveMissingReq && missingRequires.some((item) => item.status === 'missing' || item.status === 'error');
    const canConfigure = true; // У каждого мода открывается страница с главными пунктами (Включён + Автообновление)

    const cardElement = document.createElement('div');
    cardElement.className = [
      'ag-cr-mod-card',
      !mod.enabled || isSafeMode ? 'is-disabled' : '',
      conflicts.length > 0 || (hasActiveMissingReq && !hasHardMissingReq) ? 'has-conflict' : '',
      errorMessage || hasHardMissingReq || isRevoked ? 'has-error' : '',
    ]
      .filter(Boolean)
      .join(' ');

    const modDisplayName = getLocalizedModName(mod.manifest);
    const modDisplayDesc = getLocalizedModDescription(mod.manifest);
    const missingRequiresHtml = buildMissingRequiresHtml(mod, isSafeMode);
    const revokedHtml = isRevoked
      ? `<div class="ag-cr-error-box">${tr('Мод удалён из каталога владельцем. Автообновление отключено.', 'Mod was removed from catalog by its owner. Auto-update disabled.')}</div>`
      : '';

    const conflictHtml = conflicts.length > 0
      ? `<div class="ag-cr-conflict-box">
          <div class="ag-cr-conflict-head">
            <span>⚠ ${tr('Конфликт модов', 'Mod conflict')} (${conflicts.length})</span>
          </div>
          ${conflicts
            .map((conflict) => {
              const kindText = getConflictKindLabel(conflict.kind);
              const targetsText = (conflict.targets || []).slice(0, 4).join(', ');
              return `<div class="ag-cr-conflict-item">${tr('С', 'With')} <strong>${escapeHtml(conflict.withModName)}</strong>: ${escapeHtml(kindText)} (${escapeHtml(targetsText)})</div>`;
            })
            .join('')}
          <div class="ag-cr-conflict-hint">${tr('Приоритет определяет порядок применения (↑ выше в списке — главнее). Моды не отключаются автоматически.', 'Priority sets load order (↑ higher in list wins). Mods are not disabled automatically.')}</div>
        </div>`
      : '';

    const errorHtml = errorMessage ? `<div class="ag-cr-error-box">${escapeHtml(errorMessage)}</div>` : '';

    cardElement.innerHTML = `
      <div class="ag-cr-mod-row">
        <div class="ag-cr-mod-left">
          ${showIconColumn ? renderModIconHtml(mod, { fallback: true }) : ''}
          <div class="ag-cr-mod-meta">
            <div class="ag-cr-mod-head">
              <span class="ag-cr-mod-name">${escapeHtml(modDisplayName)}</span>
              <span class="ag-cr-mod-ver">v${escapeHtml(mod.manifest.version)}</span>
              ${mod.hasBackend ? '<span class="ag-cr-mod-tag">Node</span>' : ''}
            </div>
            ${modDisplayDesc ? `<div class="ag-cr-mod-desc">${escapeHtml(modDisplayDesc)}</div>` : ''}
          </div>
        </div>
        <div class="ag-cr-mod-actions">
          ${
            availableUpdate
              ? `<button type="button" class="ag-cr-btn ag-cr-update-pill" data-mact="update" ${isUpdating ? 'disabled' : ''} title="${escapeHtml(`${tr('Обновить до', 'Update to')} v${availableUpdate.version}`)}">${ICON_UPDATE}<span>${isUpdating ? '…' : `v${escapeHtml(availableUpdate.version)}`}</span></button>`
              : ''
          }
          <button type="button" class="ag-cr-icon-btn is-subtle" data-mact="up" title="${escapeHtml(`${tr('Выше приоритет', 'Move up')} (#${mod.priority + 1})`)}" ${mod.priority <= 0 ? 'disabled' : ''}>${ICON_UP}</button>
          <button type="button" class="ag-cr-icon-btn is-subtle" data-mact="down" title="${escapeHtml(`${tr('Ниже приоритет', 'Move down')} (#${mod.priority + 1})`)}" ${mod.priority >= totalModsCount - 1 ? 'disabled' : ''}>${ICON_DOWN}</button>
          ${canConfigure ? `<button type="button" class="ag-cr-icon-btn" data-mact="settings" title="${escapeHtml(tr('Настройки', 'Settings'))}">${ICON_GEAR}</button>` : ''}
          <button type="button" class="ag-cr-icon-btn is-subtle" data-mact="export" title="${escapeHtml(tr('Экспорт в .zip', 'Export .zip'))}">${ICON_EXPORT}</button>
          <button type="button" class="ag-cr-icon-btn is-danger" data-mact="delete" title="${escapeHtml(tr('Удалить мод', 'Delete mod'))}">${ICON_TRASH}</button>
          <button type="button" class="ag-cr-switch${mod.enabled ? ' is-on' : ''}" role="switch" aria-checked="${mod.enabled}" data-mact="toggle" title="${escapeHtml(mod.enabled ? tr('Выключить', 'Disable') : tr('Включить', 'Enable'))}">
            <span class="ag-cr-switch-knob"></span>
          </button>
        </div>
      </div>
      ${revokedHtml}
      ${missingRequiresHtml}
      ${conflictHtml}
      ${errorHtml}
    `;

    bindQuickEnableDependencyButtons(cardElement);

    cardElement.querySelector('[data-mact="update"]')?.addEventListener('click', async () => {
      if (busyCatalogModIds.has(mod.id)) {
        return;
      }
      busyCatalogModIds.add(mod.id);
      renderPane(true);
      try {
        const result = await creativeApi.callHost('catalog:updateMod', { modId: mod.id }, CATALOG_RPC_TIMEOUT_MS);
        const nextVer = result?.version || availableUpdate?.version;
        showNotice(tr(`Мод «${modDisplayName}» обновлён до v${nextVer}!`, `Mod "${modDisplayName}" updated to v${nextVer}!`));
      } catch (err) {
        showNotice(`${tr('Ошибка обновления', 'Update error')}: ${err?.message || err}`, 5000);
      } finally {
        busyCatalogModIds.delete(mod.id);
        renderPane(true);
      }
    });

    cardElement.querySelector('[data-mact="toggle"]')?.addEventListener('click', () => {
      creativeApi.callHost('creative:toggleMod', { modId: mod.id, enabled: !mod.enabled }).catch((err) => {
        showNotice(`${tr('Ошибка переключения', 'Toggle error')}: ${err?.message || err}`);
      });
    });
    cardElement.querySelector('[data-mact="settings"]')?.addEventListener('click', () => {
      setActiveSection(`mod:${mod.id}`);
    });
    cardElement.querySelector('[data-mact="up"]')?.addEventListener('click', () => {
      creativeApi.callHost('creative:moveMod', { modId: mod.id, direction: 'up' }).catch(() => {
        // Ошибка перемещения безопасно игнорируется
      });
    });
    cardElement.querySelector('[data-mact="down"]')?.addEventListener('click', () => {
      creativeApi.callHost('creative:moveMod', { modId: mod.id, direction: 'down' }).catch(() => {
        // Ошибка перемещения безопасно игнорируется
      });
    });
    cardElement.querySelector('[data-mact="export"]')?.addEventListener('click', () => {
      void triggerZipExport(mod.id);
    });
    cardElement.querySelector('[data-mact="delete"]')?.addEventListener('click', () => {
      if (!window.confirm(tr(`Удалить мод «${modDisplayName}» из папки mods/?`, `Delete mod "${modDisplayName}" from mods/?`))) {
        return;
      }
      creativeApi.callHost('creative:deleteMod', { modId: mod.id }).catch((err) => {
        showNotice(`${tr('Ошибка удаления', 'Delete error')}: ${err?.message || err}`);
      });
    });

    return cardElement;
  }

  /**
   * Отрисовывает главную страницу «Creative Mods» (поиск, тулбар, Safe Mode и список карточек модов).
   */
  function renderModsListPage(snapshot, mods, isSafeMode, conflictsByMod) {
    rightPane.setAttribute('data-cr-rendered-section', 'mods');

    const normalizedQuery = searchQuery.trim().toLowerCase();
    const filteredMods = normalizedQuery
      ? mods.filter(
          (mod) =>
            mod.id.includes(normalizedQuery) ||
            String(mod.manifest.name || '').toLowerCase().includes(normalizedQuery) ||
            getLocalizedModName(mod.manifest).toLowerCase().includes(normalizedQuery) ||
            String(mod.manifest.description || '').toLowerCase().includes(normalizedQuery) ||
            getLocalizedModDescription(mod.manifest).toLowerCase().includes(normalizedQuery)
        )
      : mods;

    const availableUpdatesCount = mods.filter((mod) => Boolean(mod.catalogMeta?.availableUpdate)).length;

    rightPane.innerHTML = `
      <div class="ag-cr-pane-inner">
        <div class="ag-cr-pane-header">
          <div class="ag-cr-pane-title-row">
            <div>
              <h2 class="ag-cr-pane-title">Creative Mods</h2>
              <p class="ag-cr-pane-subtitle">${tr('Модульные расширения интерфейса · 0 токенов контекста', 'Modular UI extensions · 0 context tokens')}</p>
            </div>
            <div class="ag-cr-header-actions">
              ${
                availableUpdatesCount > 0
                  ? `<button type="button" class="ag-cr-btn" data-cr-act="update-all" ${isUpdatingAll ? 'disabled' : ''}>${ICON_UPDATE}<span>${isUpdatingAll ? tr('Обновление…', 'Updating…') : `${tr('Обновить все', 'Update all')} (${availableUpdatesCount})`}</span></button>`
                  : ''
              }
              <button type="button" class="ag-cr-btn is-primary" data-cr-act="open-catalog">${ICON_PLUS}<span>${tr('Добавить мод', 'Add mod')}</span></button>
            </div>
          </div>
          <div class="ag-cr-toolbar">
            <div class="ag-cr-search-wrap">
              ${ICON_SEARCH}
              <input type="text" class="ag-cr-search" placeholder="${escapeHtml(tr('Поиск модов…', 'Search mods…'))}" value="${escapeHtml(searchQuery)}"/>
            </div>
            <button type="button" class="ag-cr-btn" data-cr-act="reload">${tr('Перезагрузить', 'Reload')}</button>
            <button type="button" class="ag-cr-btn" data-cr-act="import">${tr('Импорт .zip', 'Import .zip')}</button>
            <button type="button" class="ag-cr-btn" data-cr-act="open-dir">${tr('Папка mods', 'Mods folder')}</button>
            <button type="button" class="ag-cr-btn${isSafeMode ? ' is-warn' : ''}" data-cr-act="safe-mode">${isSafeMode ? tr('Выйти из Safe Mode', 'Exit Safe Mode') : 'Safe Mode'}</button>
          </div>
        </div>
        <div class="ag-cr-pane-body"></div>
      </div>
    `;

    rightPane.querySelector('[data-cr-act="open-catalog"]')?.addEventListener('click', () => {
      setActiveSection('catalog');
    });
    rightPane.querySelector('[data-cr-act="update-all"]')?.addEventListener('click', async () => {
      if (isUpdatingAll) {
        return;
      }
      isUpdatingAll = true;
      renderPane(true);
      try {
        const result = await creativeApi.callHost('catalog:updateAll', {}, CATALOG_RPC_TIMEOUT_MS);
        const count = result?.updatedIds?.length || 0;
        showNotice(
          count > 0
            ? tr(`Обновлено модов: ${count}.`, `Updated ${count} mod(s).`)
            : tr('Все моды уже актуальны.', 'All mods are already up to date.')
        );
      } catch (err) {
        showNotice(`${tr('Ошибка обновления', 'Update error')}: ${err?.message || err}`, 5000);
      } finally {
        isUpdatingAll = false;
        renderPane(true);
      }
    });

    const searchInput = rightPane.querySelector('.ag-cr-search');
    searchInput?.addEventListener('input', () => {
      searchQuery = searchInput.value;
      const cursorPosition = searchInput.selectionStart;
      renderPane();
      const refocusedInput = rightPane.querySelector('.ag-cr-search');
      if (refocusedInput) {
        refocusedInput.focus();
        refocusedInput.setSelectionRange(cursorPosition, cursorPosition);
      }
    });

    rightPane.querySelector('[data-cr-act="reload"]')?.addEventListener('click', async () => {
      try {
        await creativeApi.callHost('creative:reloadAll');
        showNotice(tr('Все моды перезагружены.', 'All mods reloaded.'));
      } catch (err) {
        showNotice(`${tr('Ошибка перезагрузки', 'Reload error')}: ${err?.message || err}`);
      }
    });
    rightPane.querySelector('[data-cr-act="import"]')?.addEventListener('click', triggerZipImport);
    rightPane.querySelector('[data-cr-act="open-dir"]')?.addEventListener('click', () => {
      creativeApi.callHost('creative:openModsFolder').catch((err) => {
        showNotice(`${tr('Ошибка', 'Error')}: ${err?.message || err}`);
      });
    });
    rightPane.querySelector('[data-cr-act="safe-mode"]')?.addEventListener('click', () => {
      creativeApi.callHost('creative:setSafeMode', { enabled: !isSafeMode }).catch((err) => {
        showNotice(`${tr('Ошибка', 'Error')}: ${err?.message || err}`);
      });
    });

    const bodyElement = rightPane.querySelector('.ag-cr-pane-body');

    if (statusNotice) {
      const noticeBanner = document.createElement('div');
      noticeBanner.className = 'ag-cr-banner';
      noticeBanner.textContent = statusNotice;
      bodyElement.appendChild(noticeBanner);
    }

    if (isSafeMode) {
      const safeModeBanner = document.createElement('div');
      safeModeBanner.className = 'ag-cr-banner is-warn';
      safeModeBanner.innerHTML = tr(
        '<span><strong>Safe Mode активен:</strong> все моды временно выгружены. Antigravity работает в чистом нативном режиме.</span>',
        '<span><strong>Safe Mode active:</strong> all mods are temporarily unloaded. Antigravity is running in clean native mode.</span>'
      );
      bodyElement.appendChild(safeModeBanner);
    }

    if (filteredMods.length === 0) {
      const emptyBanner = document.createElement('div');
      emptyBanner.className = 'ag-cr-banner';
      emptyBanner.textContent = mods.length === 0
        ? tr(
            `Папка модов пуста (${snapshot?.modsDir || '~/.gemini/antigravity/creative/mods'}). Нажмите «+ Добавить мод» или «Импорт .zip».`,
            `Mods folder is empty (${snapshot?.modsDir || '~/.gemini/antigravity/creative/mods'}). Click "+ Add mod" or "Import .zip".`
          )
        : tr('По вашему запросу моды не найдены.', 'No mods match your search.');
      bodyElement.appendChild(emptyBanner);
      return;
    }

    const sectionHead = document.createElement('div');
    sectionHead.className = 'ag-cr-section-head';
    sectionHead.innerHTML = `<span class="ag-cr-section-label">${tr('Моды', 'Mods')}</span><span class="ag-cr-section-count">${filteredMods.length}</span>`;
    bodyElement.appendChild(sectionHead);

    const listElement = document.createElement('div');
    listElement.className = 'ag-cr-mod-list';
    bodyElement.appendChild(listElement);

    const showIconColumn = filteredMods.some((mod) => Boolean(mod.iconDataUrl));

    for (const mod of filteredMods) {
      const cardElement = buildModCardElement(mod, {
        allMods: mods,
        totalModsCount: mods.length,
        isSafeMode,
        conflicts: conflictsByMod[mod.id] || [],
        showIconColumn,
      });
      listElement.appendChild(cardElement);
    }
  }

  /**
   * Обновляет содержимое правой панели в зависимости от текущего активного раздела.
   */
  function renderPane(forceRender = false) {
    if (!rightPane || !rightPane.isConnected || !activeSection) {
      return;
    }

    const snapshot = creativeApi.getSnapshot();
    const mods = snapshot?.mods || [];
    const isSafeMode = Boolean(snapshot?.safeMode);
    const conflictsByMod = creativeApi.getConflictsByMod();

    if (activeSection === 'catalog') {
      renderCatalogSubpage(snapshot, mods);
      return;
    }

    if (activeSection.startsWith('mod:')) {
      const targetModId = activeSection.slice(4);
      const targetMod = mods.find((mod) => mod.id === targetModId);
      if (!targetMod) {
        setActiveSection('mods');
        return;
      }
      renderModSettingsSubpage(targetMod, mods, isSafeMode, forceRender);
      return;
    }

    renderModsListPage(snapshot, mods, isSafeMode, conflictsByMod);
  }

  // ==========================================================================
  // 7. Наблюдатель DOM и жизненный цикл UI настроек
  // ==========================================================================

  function scheduleSettingsScan() {
    if (scanFrameId) {
      return;
    }
    scanFrameId = requestAnimationFrame(() => {
      scanFrameId = 0;
      ensureMountedInSettings();
    });
  }

  /**
   * Обрабатывает мутации DOM: игнорирует частый стриминг текста в чате и синхронно
   * монтирует пункт «Creative Mods» в том же кадре отрисовки при открытии Settings.
   */
  function handleDomMutations(mutations) {
    let isUrgentMount = false;
    let sawRelevantMutation = false;
    const bodyElement = document.body;
    const rootDocElement = document.documentElement;

    for (let i = 0; i < mutations.length; i += 1) {
      const mutation = mutations[i];
      const target = mutation.target;
      if (!target || target.nodeType !== 1) {
        continue;
      }

      // Пропускаем собственные элементы и частые обновления в области сообщений чата
      if (
        target.closest?.(
          '[data-ag-cr-owned="1"], [data-testid="conversation-view"], [data-testid="autoscroll-viewport"], .ag-cr-pe-stage-host, .ag-cr-pe-sidebar-fx, .ag-cr-qd-dock, .ag-cr-qd-pop'
        )
      ) {
        continue;
      }

      if (mutation.type === 'attributes') {
        if (target.getAttribute?.('role') === 'dialog' || target.getAttribute?.('aria-modal') === 'true') {
          sawRelevantMutation = true;
          isUrgentMount = true;
          break;
        }
        if (mountedDialog && (target === mountedDialog || mountedDialog.contains(target))) {
          sawRelevantMutation = true;
        }
        continue;
      }

      const isPortalOrDialogLevel =
        target === bodyElement ||
        target === rootDocElement ||
        target.id === 'root' ||
        target.hasAttribute?.('data-radix-portal') ||
        target.hasAttribute?.('data-base-ui-portal') ||
        (mountedDialog && mountedDialog.contains(target));
      if (!isPortalOrDialogLevel) {
        continue;
      }

      sawRelevantMutation = true;
      for (let nodeIndex = 0; nodeIndex < mutation.addedNodes.length; nodeIndex += 1) {
        const addedNode = mutation.addedNodes[nodeIndex];
        const isDialogNode =
          addedNode &&
          addedNode.nodeType === 1 &&
          (addedNode.getAttribute?.('role') === 'dialog' ||
            addedNode.getAttribute?.('aria-modal') === 'true' ||
            addedNode.querySelector?.('[role="dialog"], [aria-modal="true"]'));
        if (isDialogNode) {
          isUrgentMount = true;
          break;
        }
      }

      if (!isUrgentMount && mountedDialog && (!mountedDialog.isConnected || !hasMountedConvoAnchor)) {
        isUrgentMount = true;
      }
      if (isUrgentMount) {
        break;
      }
    }

    if (!sawRelevantMutation) {
      return;
    }

    // Монтируем синхронно в микротаске MutationObserver (0 мс задержка при открытии Settings)
    if (isUrgentMount) {
      ensureMountedInSettings();
    } else if (!mountedDialog) {
      const hasOpenDialogOrRoute =
        Boolean(document.querySelector('[role="dialog"], [aria-modal="true"]')) ||
        /\/settings(?:\/|$)/i.test(String(location?.pathname || ''));
      if (hasOpenDialogOrRoute) {
        ensureMountedInSettings();
      }
    } else if (!mountedDialog.isConnected || !navContainer?.isConnected) {
      scheduleSettingsScan();
    }
  }

  creativeApi._initSettingsUi = function initSettingsUi() {
    ensureMountedInSettings();

    domObserver = new MutationObserver(handleDomMutations);
    domObserver.observe(document.body || document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-state', 'open', 'hidden', 'aria-hidden'],
    });

    settingsButtonClickHandler = (event) => {
      const clickedButton = event.target?.closest?.('[data-testid="settings-button"], button, a');
      if (!clickedButton || clickedButton.closest?.('[data-ag-cr-owned="1"]')) {
        return;
      }
      const isSettingsButton =
        clickedButton.getAttribute?.('data-testid') === 'settings-button' ||
        /^(?:settings|настройки)$/i.test(String(clickedButton.textContent || '').trim());
      if (!isSettingsButton) {
        return;
      }
      scheduleSettingsScan();
      setTimeout(ensureMountedInSettings, 60);
      setTimeout(ensureMountedInSettings, 200);
      setTimeout(ensureMountedInSettings, 450);
    };
    document.addEventListener('click', settingsButtonClickHandler, true);

    popstateHandler = () => scheduleSettingsScan();
    window.addEventListener('popstate', popstateHandler);

    unsubscribeCore = creativeApi.subscribe(() => {
      renderNav();
      if (mountedDialog?.isConnected) {
        const foundDialog = findNativeSettingsDialog();
        if (foundDialog) {
          alignNavToNativeButton(foundDialog);
        }
      }
      if (activeSection) {
        renderPane();
      }
    });
  };

  creativeApi._destroySettingsUi = function destroySettingsUi() {
    if (scanFrameId) {
      cancelAnimationFrame(scanFrameId);
      scanFrameId = 0;
    }
    if (noticeTimerId) {
      clearTimeout(noticeTimerId);
      noticeTimerId = 0;
    }
    if (domObserver) {
      try {
        domObserver.disconnect();
      } catch {
        // Обсервер мог быть уже отключён
      }
      domObserver = null;
    }
    if (settingsButtonClickHandler) {
      try {
        document.removeEventListener('click', settingsButtonClickHandler, true);
      } catch {
        // Слушатель мог быть уже снят
      }
      settingsButtonClickHandler = null;
    }
    if (popstateHandler) {
      try {
        window.removeEventListener('popstate', popstateHandler);
      } catch {
        // Слушатель мог быть уже снят
      }
      popstateHandler = null;
    }
    if (unsubscribeCore) {
      try {
        unsubscribeCore();
      } catch {
        // Подписка могла быть уже отменена
      }
      unsubscribeCore = null;
    }

    closeSettingsPopup();
    closeActiveSelectMenu();
    hideRelationTooltip();
    detachFromDialog();

    if (hiddenFileInput) {
      try {
        hiddenFileInput.remove();
      } catch {
        // Скрытый input мог быть уже удалён
      }
      hiddenFileInput = null;
    }
  };
})();
