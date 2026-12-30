# Antigravity Creative — Mod Developer SDK

Каждый мод — это обычная папка внутри `~/.gemini/antigravity/creative/mods/<mod-id>/` без шага сборки. При сохранении любого файла ядро автоматически перезагружает мод в живом окне Antigravity.

## Структура мода

```text
~/.gemini/antigravity/creative/mods/my-mod/
  manifest.json    # Обязательно: метаданные, claims, relations, схема настроек
  icon.png         # Опционально: фото/картинка иконки мода (png/webp/jpg/svg/gif/avif, до 512 КБ)
  renderer.js      # Опционально: код в окне Antigravity (получает ctx)
  style.css        # Опционально: CSS (скоупится через html[data-ag-cr-mod-<id>="1"])
  backend.mjs      # Опционально: Node.js-бэкенд (OAuth, файлы, API без CORS)
```

## `manifest.json`

```json
{
  "id": "my-mod",
  "name": "My Awesome Mod",
  "version": "1.0.0",
  "author": "You",
  "description": "Краткое описание.",
  "icon": "icon.png",
  "iconFit": "cover",
  "defaultEnabled": true,
  "claims": ["sidebar:footer-custom"],
  "relations": [
    { "mod": "accounts", "type": "integrates", "reason": "Разбивает статистику отдельно по каждому аккаунту." },
    { "mod": "extra-send", "type": "modifies", "reason": "Добавляет тематическое свечение к радиальному меню." }
  ],
  "entry": {
    "renderer": "renderer.js",
    "style": "style.css",
    "backend": "backend.mjs"
  },
  "settings": [
    { "type": "section", "label": "Основные" },
    { "key": "enabledFeature", "type": "toggle", "label": "Включить фичу", "default": true },
    { "key": "opacity", "type": "slider", "label": "Прозрачность", "min": 10, "max": 100, "step": 5, "unit": "%", "default": 80 },
    { "key": "mode", "type": "select", "label": "Режим", "default": "auto", "options": [{ "value": "auto", "label": "Авто" }, { "value": "compact", "label": "Компактный" }] },
    { "key": "preset", "type": "segmented", "label": "Стиль", "default": "a", "options": [{ "value": "a", "label": "A" }, { "value": "b", "label": "B" }] },
    { "key": "accent", "type": "color", "label": "Цвет", "default": "#fa8616" },
    { "key": "customTitle", "type": "text", "label": "Заголовок", "default": "", "placeholder": "Введите текст..." },
    { "key": "shortcut", "type": "hotkey", "label": "Горячая клавиша", "default": "" },
    { "key": "runNow", "type": "button", "label": "Действие", "buttonLabel": "Запустить" },

    { "type": "section", "label": "Интеграция с Accounts", "whenMod": "accounts" },
    { "key": "splitByAccount", "type": "toggle", "label": "Разделять по аккаунтам", "default": true }
  ]
}
```

Поддерживается условное отображение полей:
- `visibleWhen`: `{ "key": "enabledFeature", "equals": true }` или `{ "key": "mode", "in": ["auto", "compact"] }` — зависит от другой настройки этого же мода.
- `whenMod`: `"accounts"` или `["accounts", "quota-dock"]` — показывает секцию или поле **только пока указанный мод установлен и активен**. Если повесить `whenMod` на `section`, скрывается вся секция вместе с её полями (сохранённые значения в `config.json` при этом не теряются).

### Фото-иконка мода (`icon` и `iconFit`)
- **Файл в папке мода (рекомендуется):** укажите относительный путь `"icon": "icon.png"` (или `"assets/icon.webp"`, `.jpg`, `.jpeg`, `.gif`, `.avif`, `.svg`) — ядро само перекодирует файл в безопасный `data:image/...` URI (не блокируется CSP) и включает файл в экспорт/импорт `.zip` и hot-reload.
- **Автопоиск:** если поле `icon` не задано, ядро автоматически подхватит файл `icon.webp` / `icon.png` / `icon.jpg` / `icon.jpeg` / `icon.svg` / `icon.gif` / `icon.avif` в корне папки мода.
- **Также поддерживаются:** `data:image/...` URI или inline `<svg>...</svg>` прямо в `manifest.icon` (SVG санитизируется и рендерится изолированно через `<img>`).
- **Режим вписывания (`iconFit`):** `"cover"` (по умолчанию — заполняет скруглённый квадрат без полей, идеально для фото/арта) или `"contain"` (с аккуратным внутренним отступом, удобно для прозрачных логотипов).
- **Рекомендации:** квадратное изображение `128×128` или `256×256` px (`webp`/`png`/`jpg`), размер файла строго до `512 КБ`. В `renderer.js` готовый data URL также доступен через `ctx.iconUrl`.

### Локализация манифеста (`manifest.i18n`)

Ядро автоматически определяет активный язык интерфейса Antigravity (`ru` / `en`) и переводит собственный UI (`Creative Mods`, `Каталог модов`, карточки настроек). Чтобы название, описание, настройки и причины связей вашего мода также автоматически переключались между языками, добавьте опциональный блок `i18n` в `manifest.json`:

```json
{
  "id": "my-mod",
  "name": "My Mod",
  "description": "Краткое описание на русском.",
  "relations": [
    { "mod": "accounts", "type": "integrates", "reason": "Разбивает статистику по аккаунтам." }
  ],
  "settings": [
    { "type": "section", "label": "Основные", "description": "Базовые опции." },
    {
      "key": "mode",
      "type": "segmented",
      "label": "Режим",
      "description": "Выберите режим работы.",
      "default": "auto",
      "options": [
        { "value": "auto", "label": "Авто" },
        { "value": "compact", "label": "Компактный" }
      ]
    }
  ],
  "i18n": {
    "en": {
      "description": "Short description in English.",
      "relations": {
        "accounts": "Splits statistics per account."
      },
      "sections": {
        "Основные": { "label": "General", "description": "Basic options." }
      },
      "settings": {
        "mode": {
          "label": "Mode",
          "description": "Choose operating mode.",
          "options": {
            "auto": "Auto",
            "compact": "Compact"
          }
        }
      }
    }
  }
}
```

- Для секций (`type: "section"`) ключом в `sections` может быть либо `section.key` (если задан), либо исходный `section.label`.
- Для полей в `settings[key]` поддерживаются: `label`, `description`, `placeholder`, `unit`, `buttonLabel` и словарь `options: { [value]: "Перевод" }`.
- Поля `name`, `description` и `relations` из `i18n` автоматически пробрасываются в `catalog.json` и используются в карточках каталога модов.
- Блок полностью обратно совместим: если `i18n` не задан, отображаются базовые строки манифеста.

## Взаимодействие между модами (`relations`, `whenMod`, `ctx.mods`)

Если ваш мод зависит от другого мода, модифицирует его или открывает дополнительные функции при его наличии — **обязательно объявите связь в `manifest.json` (`relations`) и используйте `ctx.mods`**.

### Три типа связей в `manifest.json` -> `relations`

| `type` | Смысл | Как отображается пользователю |
|---|---|---|
| `"requires"` | Мод **не может работать** без указанного мода. | Если требуемого мода нет или он выключен, ваш мод **не запускается**, а в списке и настройках появляется плашка (для выключенного — с кнопкой «Включить»). |
| `"modifies"` | Ваш мод **изменяет чужой мод** (его UI, стили или поведение). | В ваших настройках появляется тег в строке **«Изменяет»**, а в настройках целевого мода автоматически появляется строка **«Изменён»** (пока ваш мод активен). |
| `"integrates"` | Ваш мод **меняет сам себя / добавляет плюшки**, если установлен второй мод (не меняя сам чужой мод). | Показывается только в ваших настройках в строке **«Интеграции»**. Целевой мод не захламляется. |

> **Правило чистоты:** глобальные темы (меняющие общие CSS-переменные Antigravity вроде `--background` / `--primary`) **не нужно** объявлять как `modifies` для всех остальных модов. Указывайте `modifies` / `integrates` только для осознанной поддержки конкретного мода. Поле `reason` (до 240 символов) показывается при наведении на тег.

### Клиентский API `ctx.mods` (внутри `renderer.js`)

Все подписки и CSS-патчи автоматически очищаются при выключении или hot-reload любого из двух модов.

- `ctx.mods.isInstalled(modId)` → `boolean` — установлен ли мод в папке `mods/`.
- `ctx.mods.isActive(modId)` → `boolean` — установлен ли, включён и работает ли прямо сейчас.
- `ctx.mods.getInfo(modId)` → `{ id, name, version, enabled, active, hasBackend } | null`.
- `ctx.mods.whenActive(modId, (info) => cleanup)` — **главный паттерн**: если мода нет — ничего не делает; как только мод активен (сразу или позже при включении) — запускает колбэк; при выключении или перезагрузке — сам вызывает возвращённую `cleanup()`.
- `ctx.mods.expose(api)` — публикует публичный JS-API вашего мода для других модов.
- `ctx.mods.getApi(modId)` — синхронно возвращает опубликованный API активного мода (или `null`).
- `ctx.mods.whenApi(modId, (api, info) => cleanup)` — реактивно подключается, когда целевой мод активен **и** вызвал `ctx.mods.expose(api)`.
- `ctx.mods.patchStyle(targetModId, cssText, { reason })` — накладывает CSS-патч поверх другого мода строго пока активны оба мода; автоматически снимается при выключении любого из них и автоматически отображается в тегах «Изменяет» / «Изменён». Возвращает `{ setText(css), dispose() }`.

#### Примеры (copy-paste)

```js
// Пример 1: визуально доработать другой мод, только если он активен
ctx.mods.whenActive('extra-send', () => {
  const patch = ctx.mods.patchStyle('extra-send', '.ag-es-ring { box-shadow: 0 0 18px var(--primary); }', {
    reason: 'Добавляет огненное свечение радиальному меню',
  });
  return () => patch.dispose();
});

// Пример 2: функциональная интеграция (мод Accounts делится API, мод Tokens читает его)
// В accounts/renderer.js:
ctx.mods.expose({ getActiveAccount, listAccounts, onAccountChange });

// В tokens/renderer.js:
ctx.mods.whenApi('accounts', (accountsApi) => {
  enablePerAccountTabs(accountsApi);
  return () => disablePerAccountTabs();
});
```

### Межмодовый API в Node-бэкенде (`hostCtx.mods` внутри `backend.mjs`)

- `hostCtx.mods.isInstalled(modId)` → `boolean`
- `hostCtx.mods.isActive(modId)` → `boolean`
- `hostCtx.mods.getInfo(modId)` → `{ id, name, version, enabled, active, hasBackend } | null`
- `await hostCtx.mods.call(targetModId, methodName, payload)` — вызывает метод другого активного `backend.mjs`.

```js
if (hostCtx.mods.isActive('accounts')) {
  const accountsData = await hostCtx.mods.call('accounts', 'getDashboard', { platform: 'antigravity' });
}
```

## Renderer API (`ctx` внутри `renderer.js`)

Все слушатели, таймеры, обсерверы, CSS, слоты и межмодовые подписки, зарегистрированные через `ctx`, **автоматически очищаются** при выключении или hot-reload мода.

- **Жизненный цикл:** `ctx.onDispose(fn)`, `ctx.addEventListener(target, type, fn, opts)`, `ctx.setInterval(fn, ms)`, `ctx.setTimeout(fn, ms)`, `ctx.observeMutation(el, cb, opts)`, `ctx.observeResize(el, cb)`, `ctx.injectCss(cssText, suffix)`.
- **Настройки:** `ctx.settings.get(key)`, `ctx.settings.all()`, `ctx.settings.set(key, val)`, `ctx.settings.onChange((next, prev) => ...)`, `ctx.settings.onAction(buttonKey, () => ...)`.
- **Локализация (`ctx.i18n`):**
  - `ctx.i18n.getLocale()` → `'ru' | 'en'` — активный язык интерфейса Antigravity (приоритетно по живым DOM-маркерам сайдбара/композера, затем `html.lang`, затем `navigator.language`).
  - `ctx.i18n.onChange((nextLocale, prevLocale) => ...)` — реактивная подписка на смену языка Antigravity без перезагрузки окна (автоочистка при выгрузке мода).
  - `ctx.i18n.t({ ru: 'Осталось: {n}', en: 'Left: {n}' }, { n: 5 })` или `ctx.i18n.t('Русский', 'English')` — быстрый выбор локализованной строки.
- **Межмодовое взаимодействие:** `ctx.mods.isInstalled(id)`, `ctx.mods.isActive(id)`, `ctx.mods.getInfo(id)`, `ctx.mods.expose(api)`, `ctx.mods.getApi(id)`, `ctx.mods.whenActive(id, cb)`, `ctx.mods.whenApi(id, cb)`, `ctx.mods.patchStyle(targetId, css, opts)`.
- **Хранилище:** `await ctx.storage.get()`, `await ctx.storage.set(obj)` → сохраняется в `~/.gemini/antigravity/creative/data/<mod-id>.json`.
- **Node RPC:** `await ctx.rpc.call('methodName', args)` → вызывает метод из `backend.mjs`.
- **UI-слоты:**
  - `ctx.slots.registerSidebarFooter({ id, order, mount(hostEl) })` — виджет над `⚙ Settings` в левом сайдбаре.
  - `ctx.slots.registerSidebarPage({ id, label, iconSvg, order, render(hostEl, { close }) })` — нативный пункт под `Plugins` в сайдбаре + полноэкранная страница в основном окне с автоматическим верхним отступом под нативный titlebar.
- **DOM-якоря:** `ctx.dom.findSidebar()`, `ctx.dom.findVisibleChatRoot()`, `ctx.dom.findVisibleHomeRoot()`, `ctx.dom.findPersistentStageRoot(view)`, `ctx.dom.findRoundedSheetFrame(activeEl, stageRoot)`, `ctx.dom.decorate(el, claimTag)`.
- **Состояние Antigravity:** `ctx.state.getReduxState()`, `ctx.state.getActiveConversationId()`, `ctx.state.getTrajectorySummaries()`, `ctx.state.isSummaryRunning(sum)`, `ctx.state.isSummaryWaiting(sum)`, `ctx.state.getActiveModelLabel()` (автоматически разлепляет соседние `<span>` вроде `"Gemini NeonСверхвысокий"`), `ctx.state.getLocale()`, `ctx.state.isMotionReduced()`, `ctx.state.getColorScheme()`.
- **Конфликты:** объявляйте `claims` в `manifest.json` и вызывайте `ctx.claim('...')` / `ctx.dom.decorate(el, '...')`, чтобы детектор конфликтов корректно предупреждал пользователя.

## Node Backend API (`backend.mjs`)

```js
export function createBackend(hostCtx) {
  return {
    methods: {
      async hello(payload) {
        const saved = hostCtx.readData();
        return { greeting: `Hi ${payload?.name || 'world'}`, saved };
      },
    },
    dispose() {
      // Закрыть серверы / таймеры при выключении или hot-reload мода
    },
  };
}
```

## Публикация в каталоге и автообновления (GitHub Releases `.zip`)

Пользователи могут устанавливать моды в 1 клик через **Settings → Creative Mods → + Добавить мод** (из общего каталога или напрямую по ссылке на GitHub-репозиторий). Публикация и автообновления работают **строго через стабильные GitHub Releases** (не Draft и не Pre-release) в формате **`.zip`**.

### Вариант 1: Один мод в репозитории
- В корне репозитория лежит `manifest.json` (и остальные файлы мода).
- При каждом обновлении поднимайте `"version"` в `manifest.json` и публикуйте GitHub Release с тегом `v1.0.0`, `v1.1.0` и т.д. (желательно прикрепить готовый `<mod-id>-<version>.zip`, иначе каталог автоматически возьмёт ZIP тега).

### Вариант 2: Несколько модов в одном репозитории (монорепозиторий)
- Разложите моды по папкам `mods/<mod-id>/manifest.json` внутри ветки `main`.
- Создавайте отдельные GitHub Releases для каждого мода с тегом **`<mod-id>-v<version>`** (например `pixel-ember-v2.1.0`) и прикрепляйте `<mod-id>-<version>.zip` с файлами только этого мода.
- **Автоматизация:** скопируйте `registry-template/author-templates/release-mods.yml` в `.github/workflows/release-mods.yml` вашего репозитория — после каждого `git push` с обновлённой версией в `manifest.json` GitHub Actions сам упакует `.zip` и опубликует релиз.

### Как добавить мод в общий каталог
1. Убедитесь, что репозиторий публичный и в нём опубликован хотя бы один GitHub Release.
2. В Antigravity Creative откройте **Creative Mods → + Добавить мод → Опубликовать свой мод** и заполните форму (ссылка на репозиторий + опционально папка `mods/<mod-id>`).
3. Бот автоматически проверит, что вы владелец репозитория, `manifest.json` валиден, `id` свободен, а все `.js`/`.mjs` файлы проходят `node --check`, после чего сразу добавит мод в каталог.
4. У пользователей с включённым **«Автообновление»** на странице настроек мода новые релизы подтягиваются автоматически с сохранением настроек, данных и состояния «Включён/Выключен». Обязательные зависимости (`relations` с `type: "requires"`) при установке из каталога доустанавливаются автоматически в один клик.
