// ============================================================================
// Antigravity Creative — Интерактивная логика официального сайта (GitHub Pages)
// Без фреймворков и без сборки:
// - переключение 3 тем на лету (Тёмная / Pixel Ember / Extra High);
// - лёгкий 2D-симулятор пиксельного огня по краям экрана (Bayer 4x4 + искры);
// - переключение RU / EN с автоопределением языка браузера;
// - живая загрузка каталога модов из catalog.json и последнего релиза ядра;
// - интерактивные вкладки превью, Lightbox и копирование команд установки.
// ============================================================================

(() => {
  'use strict';

  // ==========================================================================
  // 1. Константы URL, встроенные скриншоты и резервный список модов
  // ==========================================================================

  const CATALOG_JSON_URL = 'https://c-like-900.github.io/Antigravity-creative-registry/catalog.json';
  const CATALOG_BASE_URL = 'https://c-like-900.github.io/Antigravity-creative-registry/';
  const LATEST_RELEASE_API_URL = 'https://api.github.com/repos/C-like-900/Antigravity-creative/releases/latest';
  const MODS_SCREENSHOT_BASE_URL = 'https://raw.githubusercontent.com/C-like-900/Antigravity-creative-mods/main/assets/screenshots/';

  const STORAGE_THEME_KEY = 'ag-creative-site-theme';
  const STORAGE_LANG_KEY = 'ag-creative-site-lang';

  const HERO_PREVIEWS = {
    'pixel-ember': {
      src: `${MODS_SCREENSHOT_BASE_URL}pixel-ember.png`,
      caption: {
        ru: 'Pixel Ember — живая пиксельная тема с режимом перегрева Extra High',
        en: 'Pixel Ember — live animated pixel fire theme with Extra High overheat mode',
      },
    },
    accounts: {
      src: `${MODS_SCREENSHOT_BASE_URL}accounts.png`,
      caption: {
        ru: 'Accounts — менеджер аккаунтов и квот Gemini / Claude прямо в сайдбаре',
        en: 'Accounts — multi-account switcher and Gemini / Claude quotas right in the sidebar',
      },
    },
    tokens: {
      src: `${MODS_SCREENSHOT_BASE_URL}tokens.png`,
      caption: {
        ru: 'Token Usage — графики, фильтры и тепловая карта расхода токенов',
        en: 'Token Usage — charts, filters, and activity heatmap for token usage',
      },
    },
    'creative-mods': {
      src: './screenshots/creative-mods.png',
      caption: {
        ru: 'Creative Mods — нативный раздел управления модами в настройках Antigravity',
        en: 'Creative Mods — native mod management section inside Antigravity Settings',
      },
    },
    'mod-catalog': {
      src: './screenshots/mod-catalog.png',
      caption: {
        ru: 'Каталог модов — установка в 1 клик и автообновления из GitHub Releases',
        en: 'Mod Catalog — 1-click install and automatic updates from GitHub Releases',
      },
    },
  };

  // Скриншоты для модов автора (для любых новых модов сообщества карточки рендерятся автоматически без них)
  const KNOWN_MOD_SCREENSHOTS = {
    'pixel-ember': `${MODS_SCREENSHOT_BASE_URL}pixel-ember.png`,
    accounts: `${MODS_SCREENSHOT_BASE_URL}accounts.png`,
    tokens: `${MODS_SCREENSHOT_BASE_URL}tokens.png`,
    'quota-dock': `${MODS_SCREENSHOT_BASE_URL}quota-dock.png`,
    'extra-send': `${MODS_SCREENSHOT_BASE_URL}extra-send.png`,
    separator: `${MODS_SCREENSHOT_BASE_URL}separator.png`,
    'emoji-chat': `${MODS_SCREENSHOT_BASE_URL}emoji-chat.png`,
  };

  // Порядок показа избранных модов в витрине
  const FEATURED_MOD_ORDER = [
    'pixel-ember',
    'accounts',
    'tokens',
    'quota-dock',
    'extra-send',
    'separator',
    'emoji-chat',
  ];

  // Резервный список модов на случай, если GitHub Pages временно недоступен
  const FALLBACK_CATALOG_MODS = [
    {
      id: 'pixel-ember',
      name: 'Pixel Ember',
      version: '2.0.1',
      author: 'C-like-900',
      repo: 'C-like-900/Antigravity-creative-mods',
      iconUrl: 'icons/pixel-ember.svg',
      description: 'Живая пиксельная тема с физикой огня, искрами, режимом перегрева Extra High и горящими чатами в сайдбаре.',
      i18n: {
        en: {
          name: 'Pixel Ember',
          description: 'Live animated pixel fire theme with sparks, Extra High overheat mode, and burning active chats in the sidebar.',
        },
      },
    },
    {
      id: 'accounts',
      name: 'Accounts',
      version: '2.2.0',
      author: 'C-like-900',
      repo: 'C-like-900/Antigravity-creative-mods',
      iconUrl: 'icons/accounts.svg',
      description: 'Менеджер аккаунтов в сайдбаре: 5-часовые и недельные квоты Gemini и Claude, вход через Google OAuth и переключение аккаунтов.',
      i18n: {
        en: {
          name: 'Accounts',
          description: 'Standalone account manager in the sidebar: 5h & weekly Gemini/Claude quotas, Google OAuth, and quick account switching.',
        },
      },
    },
    {
      id: 'tokens',
      name: 'Token Usage',
      version: '2.1.1',
      author: 'C-like-900',
      repo: 'C-like-900/Antigravity-creative-mods',
      iconUrl: 'icons/tokens.svg',
      description: 'Подробная статистика расхода токенов (Input / Cache / Output) по дням, моделям, проектам и аккаунтам с тепловой картой.',
      i18n: {
        en: {
          name: 'Token Usage',
          description: 'Interactive token analytics (Input / Cache / Output) by day, model, project, and account with an activity heatmap.',
        },
      },
    },
    {
      id: 'quota-dock',
      name: 'Quota Dock',
      version: '1.0.1',
      author: 'C-like-900',
      repo: 'C-like-900/Antigravity-creative-mods',
      iconUrl: 'icons/quota-dock.svg',
      description: 'Компактный виджет остатка 5-часовых и недельных лимитов прямо над кнопкой «Настройки» с таймерами сброса.',
      i18n: {
        en: {
          name: 'Quota Dock',
          description: 'Compact 5h and weekly quota widget right above the Settings button with live reset timers.',
        },
      },
    },
    {
      id: 'extra-send',
      name: 'Extra Send',
      version: '1.2.1',
      author: 'C-like-900',
      repo: 'C-like-900/Antigravity-creative-mods',
      iconUrl: 'icons/extra-send.svg',
      description: 'Радиальное меню на кнопке отправки: отложенная отправка по таймеру, рассылка в несколько чатов и ожидание сброса лимитов.',
      i18n: {
        en: {
          name: 'Extra Send',
          description: 'Radial menu on the Send button for delayed sends, multi-chat broadcast, and quota-aware queuing.',
        },
      },
    },
    {
      id: 'separator',
      name: 'Separator',
      version: '1.0.1',
      author: 'C-like-900',
      repo: 'C-like-900/Antigravity-creative-mods',
      iconUrl: 'icons/separator.svg',
      description: 'Разделяет выбор модели и уровня рассуждений в панели ввода на две отдельные нативные кнопки.',
      i18n: {
        en: {
          name: 'Separator',
          description: 'Splits model selection and reasoning effort into two separate native buttons in the chat composer.',
        },
      },
    },
    {
      id: 'emoji-chat',
      name: 'Emoji Chat',
      version: '1.3.0',
      author: 'C-like-900',
      repo: 'C-like-900/Antigravity-creative-mods',
      iconUrl: 'icons/emoji-chat.svg',
      description: 'Автоматически подбирает подходящий эмодзи по контексту чата и показывает его в сайдбаре и шапке окна.',
      i18n: {
        en: {
          name: 'Emoji Chat',
          description: 'Automatically picks a contextual emoji for each conversation and displays it in the sidebar and window header.',
        },
      },
    },
  ];

  // ==========================================================================
  // 2. Словарь локализации интерфейса сайта (RU / EN)
  // ==========================================================================

  const TRANSLATIONS = {
    ru: {
      pageTitle: 'Antigravity Creative — Моды и живые темы для Google Antigravity',
      navFeatures: 'Возможности',
      navMods: 'Моды',
      navInstall: 'Установка',
      navAuthors: 'Свой мод',
      themeDark: 'Тёмная',
      themeDarkFull: 'Стандартная тёмная',
      themeXhighFull: 'Перегрев Extra High',
      heroEyebrow: '0 токенов контекста · 0 зависимостей · Windows, macOS, Linux',
      heroTitle: 'Моды и живые темы для Google Antigravity',
      heroSubtitle:
        'Меняйте оформление приложения, отслеживайте квоты и расход токенов, переключайте аккаунты и добавляйте новые функции прямо в нативный интерфейс — в один клик из настроек.',
      heroInstallBtn: 'Установить за 10 секунд',
      heroModsBtn: 'Посмотреть моды',
      heroTryTheme: 'Попробуйте тему прямо на сайте:',
      tabAccounts: 'Аккаунты',
      tabTokens: 'Токены',
      tabCatalog: 'Каталог модов',
      zoomBtn: 'Увеличить',
      featuresTitle: 'Что это даёт и чем отличается от обычных плагинов',
      featuresDesc: 'Спроектировано так, чтобы не мешать моделям, не тормозить интерфейс и не требовать возни с кодом.',
      feat1Title: '0 токенов контекста',
      feat1Body: 'Не добавляет лишних MCP-инструментов и скиллов в промпт. Работает как лёгкий локальный слой поверх интерфейса Antigravity.',
      feat2Title: 'Ничего лишнего по умолчанию',
      feat2Body: 'После установки появляется только аккуратный раздел Creative Mods в Настройках — вы сами выбираете, какие темы и виджеты поставить.',
      feat3Title: 'Каталог и автообновления',
      feat3Body: 'Установка в 1 клик, автоматическая доустановка зависимостей и тихие обновления из стабильных GitHub Releases без потери настроек.',
      feat4Title: 'Живые настройки и мгновенный откат',
      feat4Body: 'Параметры применяются на лету без перезапуска окна. Любой мод отключается одним тумблером, а выключение плагина возвращает чистый интерфейс.',
      modsTitle: 'Готовые моды и живой каталог',
      modsDesc:
        'Все моды ниже ставятся в один клик прямо внутри Antigravity → Настройки → Creative Mods → + Добавить мод. Новые моды сообщества появляются здесь автоматически.',
      catalogLoading: 'Загрузка живого каталога...',
      catalogLiveCount: (count) => `В живом каталоге: ${count}`,
      catalogFallbackCount: (count) => `Модов в витрине: ${count}`,
      catalogSearchPlaceholder: 'Поиск мода по названию, описанию или автору...',
      filterAll: 'Все',
      filterScreenshots: 'Со скриншотами',
      filterCommunity: 'Сообщество',
      modsEmpty: 'По этому фильтру пока ничего не найдено.',
      tagBackend: 'Node-бэкенд',
      tagCommunity: 'Сообщество',
      tagAuthorPack: 'Подборка автора',
      openGithub: 'GitHub →',
      installTitle: 'Установка за 10 секунд',
      installDesc: 'Понадобится только установленный Node.js 20+. Выберите удобный способ — командой или обычным архивом без терминала.',
      installTabWinPs: 'Windows (1 команда)',
      installTabWinZip: 'Windows (архив без терминала)',
      installTabUnix: 'macOS / Linux',
      installWinPsLead: 'Откройте PowerShell, вставьте эту строку и нажмите Enter — установщик сам скачает последний релиз и подключит плагин:',
      installZipTitle: 'Готовый архив последнего релиза',
      installZipSub: 'Скачайте архив, распакуйте в любую папку и запустите Install-Windows.bat двойным кликом.',
      downloadZipBtn: 'Скачать ZIP',
      zipStep1: 'Скачайте архив <strong>antigravity-creative.zip</strong> по кнопке выше.',
      zipStep2: 'Распакуйте в любую папку и дважды кликните по <strong>Install-Windows.bat</strong>.',
      zipStep3: 'Откройте <strong>Antigravity → Настройки → Creative Mods → + Добавить мод</strong>.',
      installUnixLead: 'Выполните одну команду в терминале — она установит плагин и настроит каталог модов:',
      copyBtn: 'Скопировать',
      copiedBtn: '✓ Скопировано',
      cdpBadge: 'Важный шаг',
      cdpTitle: 'Запускайте Antigravity с отладочным портом',
      cdpDesc:
        'На Windows: ПКМ по ярлыку Antigravity → <strong>Свойства</strong> → в поле <strong>Объект</strong> допишите в конце через пробел флаг ниже, нажмите ОК и перезапустите приложение.',
      uninstallSummary: 'Как удалить Antigravity Creative',
      uninstallNote: 'Запустите <strong>Uninstall-Windows.bat</strong> из архива или выполните команду ниже (ваши моды и настройки сохранятся):',
      authorsTitle: 'Сделайте и опубликуйте свой мод',
      authorsDesc:
        'Любой разработчик может написать тему, виджет или страницу для Antigravity и за минуту выложить их в общий каталог — без ручной модерации и с автообновлениями.',
      publishModBtn: 'Опубликовать мод',
      readSdkBtn: 'Открыть SDK.md',
      authorStep1Title: 'Соберите мод',
      authorStep1Desc: 'Создайте <code>manifest.json</code> + <code>renderer.js</code> / <code>style.css</code> / <code>backend.mjs</code> по SDK и проверьте локально в Antigravity.',
      authorStep2Title: 'Опубликуйте GitHub Release',
      authorStep2Desc: 'Выложите код в публичный репозиторий и нажмите <strong>Releases → Publish release</strong> (например, тег <code>v1.0.0</code>).',
      authorStep3Title: 'Отправьте ссылку боту',
      authorStep3Desc: 'Укажите ссылку на репозиторий в форме каталога — бот проверит мод за 30–60 секунд и добавит его всем пользователям (и на этот сайт).',
      footerRepo: 'Репозиторий',
      footerReleases: 'Релизы',
      footerModsRepo: 'Моды автора',
      footerRegistry: 'Реестр каталога',
    },
    en: {
      pageTitle: 'Antigravity Creative — Mods & Live Themes for Google Antigravity',
      navFeatures: 'Features',
      navMods: 'Mods',
      navInstall: 'Install',
      navAuthors: 'Build a Mod',
      themeDark: 'Dark',
      themeDarkFull: 'Standard Dark',
      themeXhighFull: 'Extra High Overheat',
      heroEyebrow: '0 context tokens · 0 dependencies · Windows, macOS, Linux',
      heroTitle: 'Mods & Live Themes for Google Antigravity',
      heroSubtitle:
        'Customize the look of Antigravity, track quotas and token usage, switch accounts, and add workflow tools directly inside the native UI — installed in one click from Settings.',
      heroInstallBtn: 'Install in 10 Seconds',
      heroModsBtn: 'Browse Mods',
      heroTryTheme: 'Try live themes right on this page:',
      tabAccounts: 'Accounts',
      tabTokens: 'Token Usage',
      tabCatalog: 'Mod Catalog',
      zoomBtn: 'Zoom',
      featuresTitle: 'Why use Antigravity Creative',
      featuresDesc: 'Built to stay out of the model context, keep the UI fast, and require zero manual tinkering.',
      feat1Title: '0 Context Tokens',
      feat1Body: 'Adds zero MCP tools or skills to your prompts. Runs as a lightweight local layer directly on top of the Antigravity UI.',
      feat2Title: 'Clean by Default',
      feat2Body: 'Installing the platform only adds a Creative Mods section inside Settings — you decide which themes and widgets to enable.',
      feat3Title: '1-Click Catalog & Auto-Updates',
      feat3Body: 'Install mods and their dependencies in one click, with silent updates from stable GitHub Releases while preserving your settings.',
      feat4Title: 'Live Settings & Instant Rollback',
      feat4Body: 'Every setting applies instantly without restarting the window. Toggle any mod off anytime, or disable the plugin to restore stock UI.',
      modsTitle: 'Ready-to-use Mods & Live Catalog',
      modsDesc:
        'Every mod below installs in one click inside Antigravity → Settings → Creative Mods → + Add mod. New community mods appear here automatically.',
      catalogLoading: 'Loading live catalog...',
      catalogLiveCount: (count) => `Live catalog: ${count} mods`,
      catalogFallbackCount: (count) => `Featured mods: ${count}`,
      catalogSearchPlaceholder: 'Search mods by name, description, or author...',
      filterAll: 'All',
      filterScreenshots: 'With screenshots',
      filterCommunity: 'Community',
      modsEmpty: 'No mods match the current filter yet.',
      tagBackend: 'Node backend',
      tagCommunity: 'Community',
      tagAuthorPack: 'Author pack',
      openGithub: 'GitHub →',
      installTitle: 'Install in 10 Seconds',
      installDesc: 'Requires Node.js 20+. Choose a one-line installer or a simple Windows ZIP archive with no terminal needed.',
      installTabWinPs: 'Windows (1 command)',
      installTabWinZip: 'Windows (ZIP, no terminal)',
      installTabUnix: 'macOS / Linux',
      installWinPsLead: 'Open PowerShell, paste this command, and press Enter — it downloads the latest release and installs the plugin automatically:',
      installZipTitle: 'Latest release archive',
      installZipSub: 'Download the archive, extract it anywhere, and double-click Install-Windows.bat.',
      downloadZipBtn: 'Download ZIP',
      zipStep1: 'Download <strong>antigravity-creative.zip</strong> using the button above.',
      zipStep2: 'Extract the archive anywhere and double-click <strong>Install-Windows.bat</strong>.',
      zipStep3: 'Open <strong>Antigravity → Settings → Creative Mods → + Add mod</strong>.',
      installUnixLead: 'Run a single command in your terminal to install the plugin and initialize the mod catalog:',
      copyBtn: 'Copy',
      copiedBtn: '✓ Copied',
      cdpBadge: 'Important',
      cdpTitle: 'Launch Antigravity with the debugging port flag',
      cdpDesc:
        'On Windows: right-click your Antigravity shortcut → <strong>Properties</strong> → append the flag below to the end of <strong>Target</strong> after a space, click OK, and restart.',
      uninstallSummary: 'How to uninstall Antigravity Creative',
      uninstallNote: 'Run <strong>Uninstall-Windows.bat</strong> from the archive or execute the command below (your mods and settings are preserved):',
      authorsTitle: 'Build & Publish Your Own Mod',
      authorsDesc:
        'Anyone can build a theme, widget, or full sidebar page for Antigravity and publish it to the shared catalog in under a minute — fully automated.',
      publishModBtn: 'Submit a Mod',
      readSdkBtn: 'Read SDK.md',
      authorStep1Title: 'Build your mod',
      authorStep1Desc: 'Create <code>manifest.json</code> + <code>renderer.js</code> / <code>style.css</code> / <code>backend.mjs</code> using the SDK and test locally.',
      authorStep2Title: 'Publish a GitHub Release',
      authorStep2Desc: 'Push to a public GitHub repository and click <strong>Releases → Publish release</strong> (for example tag <code>v1.0.0</code>).',
      authorStep3Title: 'Submit to the catalog bot',
      authorStep3Desc: 'Paste your repo URL into the catalog form — the bot verifies and publishes your mod in 30–60 seconds for all users (and this page).',
      footerRepo: 'Repository',
      footerReleases: 'Releases',
      footerModsRepo: 'Author Mods',
      footerRegistry: 'Catalog Registry',
    },
  };

  // ==========================================================================
  // 3. Состояние страницы и утилиты локализации
  // ==========================================================================

  const pageState = {
    theme: detectInitialTheme(),
    lang: detectInitialLang(),
    activePreviewKey: 'pixel-ember',
    activeFilter: 'all',
    searchQuery: '',
    mods: FALLBACK_CATALOG_MODS.slice(),
    isLiveCatalogLoaded: false,
  };

  function detectInitialTheme() {
    try {
      const savedTheme = localStorage.getItem(STORAGE_THEME_KEY);
      if (savedTheme === 'dark' || savedTheme === 'ember' || savedTheme === 'xhigh') {
        return savedTheme;
      }
    } catch {
      // Доступ к localStorage может быть ограничен в приватном режиме
    }
    return 'ember';
  }

  function detectInitialLang() {
    try {
      const savedLang = localStorage.getItem(STORAGE_LANG_KEY);
      if (savedLang === 'ru' || savedLang === 'en') {
        return savedLang;
      }
    } catch {
      // Игнорируем недоступность localStorage
    }
    const browserLang = String(navigator.language || 'en').toLowerCase();
    return browserLang.startsWith('ru') ? 'ru' : 'en';
  }

  function tr(key) {
    const dict = TRANSLATIONS[pageState.lang] || TRANSLATIONS.ru;
    return dict[key] !== undefined ? dict[key] : TRANSLATIONS.ru[key];
  }

  function escapeHtml(rawText) {
    return String(rawText || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ==========================================================================
  // 4. Переключение темы и локализации
  // ==========================================================================

  function applyTheme(nextTheme) {
    if (nextTheme !== 'dark' && nextTheme !== 'ember' && nextTheme !== 'xhigh') {
      return;
    }
    pageState.theme = nextTheme;
    document.documentElement.setAttribute('data-theme', nextTheme);

    try {
      localStorage.setItem(STORAGE_THEME_KEY, nextTheme);
    } catch {
      // Игнорируем ограничение записи в localStorage
    }

    document.querySelectorAll('[data-theme-option]').forEach((buttonElement) => {
      const isMatch = buttonElement.getAttribute('data-theme-option') === nextTheme;
      buttonElement.classList.toggle('is-active', isMatch);
    });

    if (pixelFireController) {
      pixelFireController.setTheme(nextTheme);
    }
  }

  function applyLanguage(nextLang) {
    if (nextLang !== 'ru' && nextLang !== 'en') {
      return;
    }
    pageState.lang = nextLang;
    document.documentElement.lang = nextLang;
    document.title = tr('pageTitle');

    try {
      localStorage.setItem(STORAGE_LANG_KEY, nextLang);
    } catch {
      // Игнорируем ограничение записи в localStorage
    }

    const langToggleBtn = document.getElementById('langToggleBtn');
    if (langToggleBtn) {
      langToggleBtn.textContent = nextLang === 'ru' ? 'EN' : 'RU';
    }

    document.querySelectorAll('[data-i18n]').forEach((element) => {
      const key = element.getAttribute('data-i18n');
      const translatedValue = tr(key);
      if (typeof translatedValue !== 'string') {
        return;
      }
      if (translatedValue.includes('<')) {
        element.innerHTML = translatedValue;
      } else {
        element.textContent = translatedValue;
      }
    });

    document.querySelectorAll('[data-i18n-placeholder]').forEach((inputElement) => {
      const key = inputElement.getAttribute('data-i18n-placeholder');
      const translatedValue = tr(key);
      if (typeof translatedValue === 'string') {
        inputElement.setAttribute('placeholder', translatedValue);
      }
    });

    updateHeroPreview(pageState.activePreviewKey);
    updateCatalogStatusPill();
    renderModsGrid();
  }

  // ==========================================================================
  // 5. Интерактивная витрина Hero и Lightbox
  // ==========================================================================

  function updateHeroPreview(previewKey) {
    const previewConfig = HERO_PREVIEWS[previewKey];
    if (!previewConfig) {
      return;
    }
    pageState.activePreviewKey = previewKey;

    const imageElement = document.getElementById('heroPreviewImg');
    const captionElement = document.getElementById('heroPreviewCaption');
    const captionText = previewConfig.caption[pageState.lang] || previewConfig.caption.ru;

    if (imageElement && imageElement.getAttribute('src') !== previewConfig.src) {
      imageElement.style.opacity = '0.25';
      imageElement.src = previewConfig.src;
      imageElement.alt = captionText;
      imageElement.onload = () => {
        imageElement.style.opacity = '1';
      };
    } else if (imageElement) {
      imageElement.alt = captionText;
    }

    if (captionElement) {
      captionElement.textContent = captionText;
    }

    document.querySelectorAll('#heroTabs .stage-tab').forEach((tabButton) => {
      const isSelected = tabButton.getAttribute('data-preview') === previewKey;
      tabButton.classList.toggle('is-active', isSelected);
      tabButton.setAttribute('aria-selected', isSelected ? 'true' : 'false');
    });
  }

  function openLightbox(imageSrc, captionText) {
    const modal = document.getElementById('lightboxModal');
    const imageElement = document.getElementById('lightboxImg');
    const captionElement = document.getElementById('lightboxCaption');
    if (!modal || !imageElement || !captionElement) {
      return;
    }
    imageElement.src = imageSrc;
    imageElement.alt = captionText || '';
    captionElement.textContent = captionText || '';
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeLightbox() {
    const modal = document.getElementById('lightboxModal');
    if (!modal || modal.hidden) {
      return;
    }
    modal.hidden = true;
    document.body.style.overflow = '';
  }

  // ==========================================================================
  // 6. Живой каталог модов (catalog.json) и последний релиз ядра
  // ==========================================================================

  function resolveLocalizedModField(mod, fieldName) {
    if (pageState.lang !== 'ru') {
      const localized = mod?.i18n?.[pageState.lang]?.[fieldName];
      if (typeof localized === 'string' && localized.trim()) {
        return localized.trim();
      }
      const englishFallback = mod?.i18n?.en?.[fieldName];
      if (typeof englishFallback === 'string' && englishFallback.trim()) {
        return englishFallback.trim();
      }
    }
    return String(mod?.[fieldName] || '').trim();
  }

  function resolveModIconUrl(mod) {
    let rawIcon = '';
    if (typeof mod?.iconUrl === 'string' && mod.iconUrl.trim()) {
      rawIcon = mod.iconUrl.trim();
    } else if (typeof mod?.icon === 'string' && mod.icon.trim()) {
      rawIcon = mod.icon.trim();
    }
    if (!rawIcon) {
      return '';
    }
    if (/^https?:\/\//i.test(rawIcon)) {
      return rawIcon;
    }
    const cleanRelativePath = rawIcon.replace(/^\/+/, '');
    try {
      return new URL(cleanRelativePath, CATALOG_BASE_URL).href;
    } catch {
      return `${CATALOG_BASE_URL}${cleanRelativePath}`;
    }
  }

  function resolveModScreenshotUrl(mod) {
    if (typeof mod?.screenshotUrl === 'string' && /^https?:\/\//i.test(mod.screenshotUrl.trim())) {
      return mod.screenshotUrl.trim();
    }
    return KNOWN_MOD_SCREENSHOTS[String(mod?.id || '').toLowerCase()] || '';
  }

  function isAuthorCollectionMod(mod) {
    return String(mod?.repo || '').toLowerCase() === 'c-like-900/antigravity-creative-mods';
  }

  function updateCatalogStatusPill() {
    const statusPill = document.getElementById('catalogStatusPill');
    if (!statusPill) {
      return;
    }
    const formatter = pageState.isLiveCatalogLoaded ? tr('catalogLiveCount') : tr('catalogFallbackCount');
    statusPill.textContent = typeof formatter === 'function' ? formatter(pageState.mods.length) : `${pageState.mods.length}`;
  }

  function renderModsGrid() {
    const gridElement = document.getElementById('modsGrid');
    if (!gridElement) {
      return;
    }

    const queryLower = pageState.searchQuery.trim().toLowerCase();
    const sortedMods = pageState.mods.slice().sort((firstMod, secondMod) => {
      const firstIndex = FEATURED_MOD_ORDER.indexOf(firstMod.id);
      const secondIndex = FEATURED_MOD_ORDER.indexOf(secondMod.id);
      if (firstIndex !== -1 && secondIndex !== -1) {
        return firstIndex - secondIndex;
      }
      if (firstIndex !== -1) {
        return -1;
      }
      if (secondIndex !== -1) {
        return 1;
      }
      return String(firstMod.name || firstMod.id).localeCompare(String(secondMod.name || secondMod.id));
    });

    const filteredMods = sortedMods.filter((mod) => {
      const screenshotUrl = resolveModScreenshotUrl(mod);
      if (pageState.activeFilter === 'featured' && !screenshotUrl) {
        return false;
      }
      if (pageState.activeFilter === 'community' && isAuthorCollectionMod(mod)) {
        return false;
      }
      if (!queryLower) {
        return true;
      }
      const haystack = [
        mod.id,
        resolveLocalizedModField(mod, 'name'),
        resolveLocalizedModField(mod, 'description'),
        mod.author,
        mod.repo,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(queryLower);
    });

    if (filteredMods.length === 0) {
      gridElement.innerHTML = `<div class="mods-empty">${escapeHtml(tr('modsEmpty'))}</div>`;
      return;
    }

    const cardsHtml = filteredMods
      .map((mod, cardIndex) => {
        const displayName = resolveLocalizedModField(mod, 'name') || mod.id;
        const displayDescription = resolveLocalizedModField(mod, 'description');
        const iconUrl = resolveModIconUrl(mod);
        const screenshotUrl = resolveModScreenshotUrl(mod);
        const repoUrl = mod.repo
          ? `https://github.com/${mod.repo}${mod.path ? `/tree/main/${mod.path}` : ''}`
          : 'https://github.com/C-like-900/Antigravity-creative-mods';
        const isHeroWideCard = cardIndex === 0 && mod.id === 'pixel-ember' && Boolean(screenshotUrl);
        const authorLabel = mod.author ? `@${mod.author}` : '';
        const tags = [];

        if (mod.hasBackend) {
          tags.push(tr('tagBackend'));
        }
        tags.push(isAuthorCollectionMod(mod) ? tr('tagAuthorPack') : tr('tagCommunity'));

        const shotMarkup = screenshotUrl
          ? `<div class="mod-shot-wrap" data-zoom-src="${escapeHtml(screenshotUrl)}" data-zoom-caption="${escapeHtml(displayName)}">
               <img class="mod-shot-img" src="${escapeHtml(screenshotUrl)}" alt="${escapeHtml(displayName)}" loading="lazy" />
               <span class="mod-shot-zoom">${escapeHtml(tr('zoomBtn'))}</span>
             </div>`
          : '';

        const iconMarkup = iconUrl
          ? `<img src="${escapeHtml(iconUrl)}" alt="" loading="lazy" data-fallback-letter="${escapeHtml(displayName.slice(0, 1).toUpperCase())}" />`
          : `<span>${escapeHtml(displayName.slice(0, 1).toUpperCase())}</span>`;

        return `
          <article class="mod-card${isHeroWideCard ? ' mod-card-wide' : ''}">
            ${shotMarkup}
            <div class="mod-card-body">
              <div class="mod-card-head">
                <div class="mod-icon">${iconMarkup}</div>
                <div class="mod-title-group">
                  <div class="mod-title-line">
                    <h3 class="mod-name">${escapeHtml(displayName)}</h3>
                    ${mod.version ? `<span class="mod-ver">v${escapeHtml(mod.version)}</span>` : ''}
                  </div>
                  ${authorLabel ? `<div class="mod-author">${escapeHtml(authorLabel)}</div>` : ''}
                </div>
              </div>
              <p class="mod-desc">${escapeHtml(displayDescription)}</p>
              <div class="mod-footer">
                <div class="mod-tags">
                  ${tags.map((tagLabel) => `<span class="mod-tag">${escapeHtml(tagLabel)}</span>`).join('')}
                </div>
                <a class="mod-link" href="${escapeHtml(repoUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(tr('openGithub'))}</a>
              </div>
            </div>
          </article>
        `;
      })
      .join('');

    gridElement.innerHTML = cardsHtml;

    // Если внешняя иконка не загрузилась — заменяем её аккуратной монограммой без «битой» картинки
    gridElement.querySelectorAll('.mod-icon img').forEach((iconImg) => {
      iconImg.addEventListener('error', () => {
        const parentBox = iconImg.parentElement;
        if (!parentBox) {
          return;
        }
        const fallbackLetter = iconImg.getAttribute('data-fallback-letter') || 'M';
        parentBox.innerHTML = `<span>${escapeHtml(fallbackLetter)}</span>`;
      });
    });
  }

  async function loadLiveCatalog() {
    try {
      const response = await fetch(`${CATALOG_JSON_URL}?ts=${Math.floor(Date.now() / 60000)}`, {
        cache: 'no-cache',
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const payload = await response.json();
      if (Array.isArray(payload?.mods) && payload.mods.length > 0) {
        pageState.mods = payload.mods;
        pageState.isLiveCatalogLoaded = true;
      }
    } catch {
      // Оставляем встроенный резервный список модов, если сеть или GitHub Pages недоступны
      pageState.isLiveCatalogLoaded = false;
    }
    updateCatalogStatusPill();
    renderModsGrid();
  }

  async function loadLatestCoreRelease() {
    try {
      const response = await fetch(LATEST_RELEASE_API_URL, {
        headers: { Accept: 'application/vnd.github+json' },
      });
      if (!response.ok) {
        return;
      }
      const releaseData = await response.json();
      const tagName = String(releaseData?.tag_name || '').trim();
      const versionBadge = document.getElementById('coreVersionBadge');
      if (tagName && versionBadge) {
        versionBadge.textContent = tagName;
      }

      const zipAsset = Array.isArray(releaseData?.assets)
        ? releaseData.assets.find((asset) => /^antigravity-creative\.zip$/i.test(String(asset?.name || '')))
        : null;
      const directZipLink = document.getElementById('directZipLink');
      if (zipAsset?.browser_download_url && directZipLink) {
        directZipLink.href = zipAsset.browser_download_url;
      }
    } catch {
      // Ссылка /releases/latest/download/antigravity-creative.zip работает и без API
    }
  }

  // ==========================================================================
  // 7. Лёгкий 2D-движок пиксельного огня по бокам экрана (Ember / Extra High)
  // ==========================================================================

  function createPixelFireController() {
    const leftCanvas = document.getElementById('fireCanvasLeft');
    const rightCanvas = document.getElementById('fireCanvasRight');
    if (!leftCanvas || !rightCanvas) {
      return null;
    }

    const prefersReducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReducedMotion) {
      return null;
    }

    const leftContext = leftCanvas.getContext('2d');
    const rightContext = rightCanvas.getContext('2d');
    if (!leftContext || !rightContext) {
      return null;
    }

    const PIXEL_SIZE = 7;
    const TARGET_FPS = 24;
    const FRAME_INTERVAL_MS = 1000 / TARGET_FPS;

    // 4x4 матрица упорядоченного дизеринга Байера для «честной» пиксельной градации огня
    const BAYER_4X4 = [
      0, 8, 2, 10,
      12, 4, 14, 6,
      3, 11, 1, 9,
      15, 7, 13, 5,
    ];

    const EMBER_PALETTE = [
      [0, 0, 0, 0],
      [62, 16, 8, 125],
      [118, 26, 8, 190],
      [178, 44, 8, 230],
      [226, 74, 10, 248],
      [248, 120, 18, 255],
      [255, 178, 42, 255],
    ];

    const OVERHEAT_RIM_PALETTE = [
      [0, 0, 0, 0],
      [72, 18, 66, 145],
      [124, 28, 104, 205],
      [182, 48, 138, 235],
      [228, 78, 92, 248],
      [248, 126, 28, 255],
      [255, 186, 52, 255],
    ];

    let activeTheme = pageState.theme;
    let wingCols = 0;
    let wingRows = 0;
    let animationFrameId = 0;
    let lastFrameTimeMs = 0;
    let simTimeSeconds = 0;
    let leftImageData = null;
    let rightImageData = null;
    const sparks = [];

    function resizeCanvases() {
      const viewportWidth = window.innerWidth || 1280;
      const viewportHeight = window.innerHeight || 800;
      const sideMarginPx = Math.floor((viewportWidth - 1140) / 2);
      const wingWidthPx = viewportWidth < 860
        ? 0
        : Math.max(76, Math.min(230, sideMarginPx + 36));

      if (wingWidthPx < 48) {
        wingCols = 0;
        wingRows = 0;
        leftCanvas.width = 0;
        rightCanvas.width = 0;
        return;
      }

      wingCols = Math.max(8, Math.ceil(wingWidthPx / PIXEL_SIZE));
      wingRows = Math.max(24, Math.ceil(viewportHeight / PIXEL_SIZE));

      leftCanvas.width = wingCols;
      leftCanvas.height = wingRows;
      leftCanvas.style.width = `${wingCols * PIXEL_SIZE}px`;
      leftCanvas.style.height = `${viewportHeight}px`;

      rightCanvas.width = wingCols;
      rightCanvas.height = wingRows;
      rightCanvas.style.width = `${wingCols * PIXEL_SIZE}px`;
      rightCanvas.style.height = `${viewportHeight}px`;

      leftImageData = leftContext.createImageData(wingCols, wingRows);
      rightImageData = rightContext.createImageData(wingCols, wingRows);
    }

    function pseudoNoise(xCoord, yCoord, timeVal) {
      const waveA = Math.sin(xCoord * 0.48 + timeVal * 2.2) * Math.cos(yCoord * 0.14 - timeVal * 3.0);
      const waveB = Math.sin((xCoord * 0.27 - yCoord * 0.13) + timeVal * 1.9);
      const waveC = Math.cos(yCoord * 0.26 + timeVal * 4.1 + xCoord * 0.19);
      return (waveA * 0.46 + waveB * 0.32 + waveC * 0.22) * 0.5 + 0.5;
    }

    function updateSparks(isOverheat) {
      const maxSparks = isOverheat ? 26 : 12;
      if (sparks.length < maxSparks && Math.random() < (isOverheat ? 0.52 : 0.25)) {
        const isLeft = Math.random() < 0.5;
        sparks.push({
          isLeft,
          x: 1 + Math.random() * Math.max(3, wingCols * (isOverheat ? 0.42 : 0.24)),
          y: Math.random() * wingRows,
          vx: (0.08 + Math.random() * 0.22) * (isOverheat ? 1.45 : 1),
          vy: -(0.18 + Math.random() * 0.35),
          life: 1,
          decay: 0.016 + Math.random() * 0.022,
          isViolet: isOverheat && Math.random() < 0.52,
        });
      }

      for (let i = sparks.length - 1; i >= 0; i -= 1) {
        const spark = sparks[i];
        spark.x += spark.vx;
        spark.y += spark.vy;
        spark.life -= spark.decay;
        if (spark.life <= 0 || spark.y < 0 || spark.x >= wingCols) {
          sparks.splice(i, 1);
        }
      }
    }

    function renderWing(imageData, isLeftWing, isOverheat) {
      const pixels = imageData.data;
      pixels.fill(0);

      const maxReach = isOverheat ? 0.78 : 0.52;
      const maxPaletteIndex = EMBER_PALETTE.length - 1;

      for (let y = 0; y < wingRows; y += 1) {
        const normY = y / wingRows;
        // Мягкие органичные языки пламени вдоль боковой кромки без плоской жёлтой полосы
        const verticalWave = 0.64 + 0.36 * Math.sin(normY * Math.PI * 1.9 + simTimeSeconds * 0.45);

        for (let x = 0; x < wingCols; x += 1) {
          const distFromEdge = isLeftWing ? x : (wingCols - 1 - x);
          const normDist = distFromEdge / wingCols;
          const noiseVal = pseudoNoise(distFromEdge + (isLeftWing ? 0 : 19), y, simTimeSeconds);
          const reach = maxReach * verticalWave * (0.42 + noiseVal * 0.76);
          const rawHeat = 1 - (normDist / Math.max(0.08, reach));

          if (rawHeat <= 0) {
            continue;
          }

          // Степень 1.18 даёт сочное красно-оранжевое ядро и редкие золотые языки вместо сплошного жёлтого края
          const shapedHeat = Math.pow(Math.min(1, rawHeat), 1.18) * (isOverheat ? 0.94 : 0.84);
          const bayerThreshold = (BAYER_4X4[((y & 3) << 2) | (x & 3)] + 0.5) / 16;
          const scaled = shapedHeat * maxPaletteIndex;
          const lowIndex = Math.floor(scaled);
          const highIndex = Math.min(maxPaletteIndex, lowIndex + 1);
          const paletteIndex = (scaled - lowIndex) > bayerThreshold ? highIndex : lowIndex;

          if (paletteIndex <= 0) {
            continue;
          }

          const useOverheatRim = isOverheat && paletteIndex <= 4 && normDist > reach * 0.34;
          const rgba = useOverheatRim ? OVERHEAT_RIM_PALETTE[paletteIndex] : EMBER_PALETTE[paletteIndex];
          const offset = (y * wingCols + x) * 4;
          pixels[offset] = rgba[0];
          pixels[offset + 1] = rgba[1];
          pixels[offset + 2] = rgba[2];
          pixels[offset + 3] = rgba[3];
        }
      }

      for (let i = 0; i < sparks.length; i += 1) {
        const spark = sparks[i];
        if (spark.isLeft !== isLeftWing) {
          continue;
        }
        const pixelX = Math.round(isLeftWing ? spark.x : (wingCols - 1 - spark.x));
        const pixelY = Math.round(spark.y);
        if (pixelX < 0 || pixelX >= wingCols || pixelY < 0 || pixelY >= wingRows) {
          continue;
        }
        const offset = (pixelY * wingCols + pixelX) * 4;
        if (spark.isViolet) {
          pixels[offset] = 224;
          pixels[offset + 1] = 104;
          pixels[offset + 2] = 216;
        } else {
          pixels[offset] = 255;
          pixels[offset + 1] = 198;
          pixels[offset + 2] = 64;
        }
        pixels[offset + 3] = Math.round(Math.min(1, spark.life * 1.4) * 255);
      }
    }

    function stepFrame(timestampMs) {
      if (activeTheme === 'dark' || document.hidden || wingCols === 0) {
        animationFrameId = 0;
        return;
      }

      animationFrameId = window.requestAnimationFrame(stepFrame);
      if (timestampMs - lastFrameTimeMs < FRAME_INTERVAL_MS) {
        return;
      }
      lastFrameTimeMs = timestampMs;

      const isOverheat = activeTheme === 'xhigh';
      simTimeSeconds += isOverheat ? 0.055 : 0.036;
      updateSparks(isOverheat);
      renderWing(leftImageData, true, isOverheat);
      renderWing(rightImageData, false, isOverheat);
      leftContext.putImageData(leftImageData, 0, 0);
      rightContext.putImageData(rightImageData, 0, 0);
    }

    function ensureRunning() {
      if (activeTheme === 'dark' || document.hidden || wingCols === 0) {
        if (animationFrameId) {
          window.cancelAnimationFrame(animationFrameId);
          animationFrameId = 0;
        }
        return;
      }
      if (!animationFrameId) {
        animationFrameId = window.requestAnimationFrame(stepFrame);
      }
    }

    resizeCanvases();
    window.addEventListener('resize', () => {
      resizeCanvases();
      ensureRunning();
    });
    document.addEventListener('visibilitychange', () => {
      ensureRunning();
    });

    ensureRunning();

    return {
      setTheme(nextTheme) {
        activeTheme = nextTheme;
        sparks.length = 0;
        ensureRunning();
      },
    };
  }

  // ==========================================================================
  // 8. Инициализация обработчиков событий
  // ==========================================================================

  let pixelFireController = null;

  function bindEventListeners() {
    // Кнопки живого переключения темы (в шапке и в Hero)
    document.querySelectorAll('[data-theme-option]').forEach((buttonElement) => {
      buttonElement.addEventListener('click', () => {
        applyTheme(buttonElement.getAttribute('data-theme-option'));
      });
    });

    // Кнопка переключения языка RU / EN
    const langToggleBtn = document.getElementById('langToggleBtn');
    if (langToggleBtn) {
      langToggleBtn.addEventListener('click', () => {
        applyLanguage(pageState.lang === 'ru' ? 'en' : 'ru');
      });
    }

    // Вкладки предпросмотра в Hero
    document.querySelectorAll('#heroTabs .stage-tab').forEach((tabButton) => {
      tabButton.addEventListener('click', () => {
        updateHeroPreview(tabButton.getAttribute('data-preview'));
      });
    });

    // Открытие Lightbox по клику на превью Hero или кнопку «Увеличить»
    const openHeroZoom = () => {
      const preview = HERO_PREVIEWS[pageState.activePreviewKey];
      if (!preview) {
        return;
      }
      openLightbox(preview.src, preview.caption[pageState.lang] || preview.caption.ru);
    };
    document.getElementById('heroZoomBtn')?.addEventListener('click', openHeroZoom);
    document.querySelector('.stage-media-wrap')?.addEventListener('click', openHeroZoom);

    // Делегированный клик по карточкам модов для увеличения скриншотов
    document.getElementById('modsGrid')?.addEventListener('click', (event) => {
      const zoomContainer = event.target.closest?.('[data-zoom-src]');
      if (!zoomContainer) {
        return;
      }
      openLightbox(
        zoomContainer.getAttribute('data-zoom-src'),
        zoomContainer.getAttribute('data-zoom-caption') || '',
      );
    });

    // Закрытие Lightbox
    document.querySelectorAll('[data-lightbox-close="1"]').forEach((closeTarget) => {
      closeTarget.addEventListener('click', closeLightbox);
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        closeLightbox();
      }
    });

    // Поиск и фильтры каталога
    const searchInput = document.getElementById('catalogSearchInput');
    if (searchInput) {
      searchInput.addEventListener('input', () => {
        pageState.searchQuery = searchInput.value;
        renderModsGrid();
      });
    }

    document.querySelectorAll('.filter-pill').forEach((filterButton) => {
      filterButton.addEventListener('click', () => {
        pageState.activeFilter = filterButton.getAttribute('data-filter') || 'all';
        document.querySelectorAll('.filter-pill').forEach((pill) => {
          pill.classList.toggle('is-active', pill === filterButton);
        });
        renderModsGrid();
      });
    });

    // Вкладки установки (Windows PowerShell / ZIP / macOS & Linux)
    document.querySelectorAll('.install-tab').forEach((tabButton) => {
      tabButton.addEventListener('click', () => {
        const targetPanel = tabButton.getAttribute('data-install-tab');
        document.querySelectorAll('.install-tab').forEach((tab) => {
          const isSelected = tab === tabButton;
          tab.classList.toggle('is-active', isSelected);
          tab.setAttribute('aria-selected', isSelected ? 'true' : 'false');
        });
        document.querySelectorAll('.install-panel').forEach((panel) => {
          panel.classList.toggle('is-active', panel.getAttribute('data-install-panel') === targetPanel);
        });
      });
    });

    // Кнопки копирования команд
    document.querySelectorAll('[data-copy-target]').forEach((copyButton) => {
      copyButton.addEventListener('click', async () => {
        const codeId = copyButton.getAttribute('data-copy-target');
        const codeElement = codeId ? document.getElementById(codeId) : null;
        if (!codeElement) {
          return;
        }
        const textToCopy = String(codeElement.textContent || '').trim();
        try {
          await navigator.clipboard.writeText(textToCopy);
        } catch {
          const fallbackArea = document.createElement('textarea');
          fallbackArea.value = textToCopy;
          fallbackArea.style.position = 'fixed';
          fallbackArea.style.opacity = '0';
          document.body.appendChild(fallbackArea);
          fallbackArea.select();
          document.execCommand('copy');
          fallbackArea.remove();
        }
        copyButton.classList.add('is-copied');
        copyButton.textContent = tr('copiedBtn');
        window.setTimeout(() => {
          copyButton.classList.remove('is-copied');
          copyButton.textContent = tr('copyBtn');
        }, 1800);
      });
    });
  }

  pixelFireController = createPixelFireController();
  bindEventListeners();
  applyTheme(pageState.theme);
  applyLanguage(pageState.lang);
  loadLiveCatalog();
  loadLatestCoreRelease();
})();
