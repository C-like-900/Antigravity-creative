# Antigravity Creative

Чистая кроссплатформенная платформа кастомизации и менеджмента модов для **Google Antigravity** (Windows / macOS / Linux).

- **Чистый нативный UI/UX по умолчанию** — 0 встроенных модов из коробки, без навязанных панелей, баннеров и чужих фич.
- **0 токенов в контексте модели** — 0 MCP-инструментов, 0 AI-скиллов и 0 внешних npm-зависимостей.
- **Нативное управление в `⚙ Settings → ANTIGRAVITY CREATIVE`** — список модов, включение/выключение, встроенные подстраницы настроек, фото-иконки, межмодовые связи (`requires`, `modifies`, `integrates`), импорт/экспорт `.zip`, Safe Mode.
- **Каталог модов и автообновления через GitHub Releases** — кнопка **«+ Добавить мод»** открывает встроенный каталог модов с установкой в 1 клик, авто-разрешением зависимостей `requires`, прямым импортом по ссылке GitHub и индивидуальным автообновлением для каждого мода.
- **3-уровневый детектор конфликтов** — мягкое предупреждение при пересечении слотов, CSS-переменных, CSS-селекторов или DOM-элементов + управление приоритетом (`↑` / `↓`).
- **Нулевой шаг сборки и авто-hot-reload** — моды хранятся в `~/.gemini/antigravity/creative/mods/<id>/` и обновляются сразу при сохранении файла.

## Экосистема репозиториев

- **Платформа (ядро):** [`C-like-900/Antigravity-creative`](https://github.com/C-like-900/Antigravity-creative)
- **Каталог модов (реестр):** [`C-like-900/Antigravity-creative-registry`](https://github.com/C-like-900/Antigravity-creative-registry)
- **Официальные моды:** [`C-like-900/Antigravity-creative-mods`](https://github.com/C-like-900/Antigravity-creative-mods) (`Pixel Ember`, `Quota Dock`, `Accounts`, `Token Usage`, `Extra Send`, `Separator`, `Emoji Chat` — устанавливаются в 1 клик из встроенного каталога).

## Установка

Требуется **Node.js 20+** (внешние npm-зависимости не нужны).

**Windows (PowerShell):**
```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\Install-Creative.ps1
```

**macOS / Linux / кроссплатформенно:**
```bash
node scripts/install.mjs
```

**Удаление:**
```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\Install-Creative.ps1 -Uninstall
```

> **Примечание по CDP:** для живой инъекции модов Antigravity должен быть запущен с флагом `--remote-debugging-port=0`. При выключении плагина **Antigravity Creative** в разделе **Plugins** весь инжектированный DOM и CSS откатывается мгновенно.

## Разработка и публикация своих модов

- Подробное руководство по SDK, манифесту, фото-иконкам и межмодовым связям: [SDK.md](./SDK.md).
- Шаблон собственного реестра и workflow авторелиза `.zip`: [`registry-template/`](./registry-template/).
- Опубликовать свой мод в официальном каталоге можно прямо из UI кнопкой **«Опубликовать свой мод»** или через [форму публикации](https://github.com/C-like-900/Antigravity-creative-registry/issues/new?template=submit-mod.yml).

## Лицензия

[MIT](./LICENSE)
