# Antigravity Creative

Чистая кроссплатформенная платформа кастомизации и менеджмента модов для **Google Antigravity** (Windows / macOS / Linux).

- **Чистый нативный UI/UX по умолчанию** — 0 встроенных модов из коробки, без навязанных панелей, баннеров и чужих фич.
- **0 токенов в контексте модели** — 0 MCP-инструментов, 0 AI-скиллов и 0 внешних npm-зависимостей.
- **Нативное управление в `⚙ Settings → ANTIGRAVITY CREATIVE`** — список модов, включение/выключение, встроенные подстраницы настроек, фото-иконки, межмодовые связи (`requires`, `modifies`, `integrates`), импорт/экспорт `.zip`, Safe Mode.
- **Каталог модов и автообновления через GitHub Releases** — кнопка **«+ Добавить мод»** открывает встроенный каталог модов с установкой в 1 клик, авто-разрешением зависимостей `requires`, прямым импортом по ссылке GitHub и индивидуальным автообновлением для каждого мода.
- **3-уровневый детектор конфликтов** — мягкое предупреждение при пересечении слотов, CSS-переменных, CSS-селекторов или DOM-элементов + управление приоритетом (`↑` / `↓`).
- **Нулевой шаг сборки и авто-hot-reload** — моды хранятся в `~/.gemini/antigravity/creative/mods/<id>/` и обновляются сразу при сохранении файла.

---

## Быстрая установка

Требуется только **Node.js 20+** (внешние npm-зависимости не нужны).

### Способ 1 — в 1 команду (рекомендуется)

**Windows (PowerShell):**
```powershell
irm https://raw.githubusercontent.com/C-like-900/Antigravity-creative/main/scripts/install-remote.ps1 | iex
```

**macOS / Linux:**
```bash
curl -fsSL https://raw.githubusercontent.com/C-like-900/Antigravity-creative/main/scripts/install-remote.sh | bash
```

### Способ 2 — скачать готовый релиз (Windows без терминала)

1. Откройте страницу [**Releases**](https://github.com/C-like-900/Antigravity-creative/releases/latest) и скачайте **`antigravity-creative.zip`**.
2. Распакуйте архив в любую папку.
3. На **Windows** запустите **`Install-Windows.bat`** двойным кликом (на **macOS / Linux** выполните `node scripts/install.mjs`).
4. Откройте **Antigravity → `⚙ Settings` → `ANTIGRAVITY CREATIVE` → `Creative Mods` → `+ Добавить мод`** — все официальные моды ставятся в 1 клик!

### Удаление

- Из распакованного архива: запустите **`Uninstall-Windows.bat`** (или `node scripts/install.mjs --uninstall`).
- В 1 команду (Windows PowerShell):
  ```powershell
  $env:AG_CREATIVE_UNINSTALL='1'; irm https://raw.githubusercontent.com/C-like-900/Antigravity-creative/main/scripts/install-remote.ps1 | iex
  ```
- Ваши моды и настройки в `~/.gemini/antigravity/creative/` сохраняются (для полного удаления добавьте `--purge-data` / `-PurgeData`).

> **Примечание по CDP:** для живой инъекции модов Antigravity должен быть запущен с флагом `--remote-debugging-port=0`. При выключении плагина **Antigravity Creative** в разделе **Plugins** весь инжектированный DOM и CSS откатывается мгновенно.

---

## Экосистема репозиториев

- **Платформа (ядро):** [`C-like-900/Antigravity-creative`](https://github.com/C-like-900/Antigravity-creative)
- **Каталог модов (реестр):** [`C-like-900/Antigravity-creative-registry`](https://github.com/C-like-900/Antigravity-creative-registry)
- **Официальные моды (7 модов):** [`C-like-900/Antigravity-creative-mods`](https://github.com/C-like-900/Antigravity-creative-mods) (`Accounts`, `Emoji Chat`, `Extra Send`, `Pixel Ember`, `Quota Dock`, `Separator`, `Token Usage`).

## Разработка и публикация своих модов

- Подробное руководство по SDK, манифесту, фото-иконкам и межмодовым связям: [SDK.md](./SDK.md).
- Шаблон собственного реестра и workflow авторелиза `.zip`: [`registry-template/`](./registry-template/).
- Опубликовать свой мод в официальном каталоге можно прямо из UI кнопкой **«Опубликовать свой мод»** или через [форму публикации](https://github.com/C-like-900/Antigravity-creative-registry/issues/new?template=submit-mod.yml).

## Лицензия

[MIT](./LICENSE)
