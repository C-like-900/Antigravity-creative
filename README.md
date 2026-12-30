**Русский** | [English](./README.en.md)

# Antigravity Creative

Менеджер модов и тем для **Google Antigravity** (Windows, macOS, Linux).

Позволяет менять оформление приложения, добавлять виджеты, дашборды и удобные инструменты прямо в интерфейс Antigravity — без влияния на работу моделей и без лишней нагрузки на контекст.

> **Сайт проекта (обзор, скриншоты, живой каталог и установка в 1 клик):** [c-like-900.github.io/Antigravity-creative](https://c-like-900.github.io/Antigravity-creative/)

<p align="center">
  <img src="./docs/screenshots/creative-mods.png" alt="Раздел Creative Mods в настройках Antigravity" width="880" />
</p>

## Зачем это нужно

- **Ничего лишнего после установки.** Само приложение добавляет только раздел **Creative Mods** в настройки Antigravity — дальше вы сами выбираете, какие моды ставить.
- **Встроенный каталог модов.** Темы и расширения ставятся в один клик прямо из настроек и сами обновляются при выходе новых версий.
- **Живые настройки.** Все параметры модов применяются сразу, без перезапуска окна.
- **Поддержка русского и английского языков.** Интерфейс автоматически подстраивается под выбранный язык Antigravity.
- **Безопасный режим и быстрый откат.** Любой мод отключается одним тумблером; при выключении плагина в разделе «Плагины» интерфейс возвращается к стандартному виду.

<p align="center">
  <img src="./docs/screenshots/mod-catalog.png" alt="Встроенный каталог модов" width="435" />
  <img src="./docs/screenshots/mod-settings.png" alt="Настройки отдельного мода" width="435" />
</p>

---

## Установка

Понадобится установленный **Node.js 20+** ([скачать с nodejs.org](https://nodejs.org/)).

### Способ 1 — в одну команду

**Windows (PowerShell):**
```powershell
irm https://raw.githubusercontent.com/C-like-900/Antigravity-creative/main/scripts/install-remote.ps1 | iex
```

**macOS / Linux:**
```bash
curl -fsSL https://raw.githubusercontent.com/C-like-900/Antigravity-creative/main/scripts/install-remote.sh | bash
```

### Способ 2 — без терминала (Windows)

1. Скачайте **`antigravity-creative.zip`** со страницы [Releases](https://github.com/C-like-900/Antigravity-creative/releases/latest).
2. Распакуйте архив в любую папку.
3. Запустите **`Install-Windows.bat`** двойным кликом.

### Важный шаг: запуск Antigravity с отладочным портом

Чтобы моды могли подключаться к окну Antigravity, приложение нужно запускать с флагом `--remote-debugging-port=0`:

- **Windows:** нажмите правой кнопкой по ярлыку Antigravity → **Свойства** → в поле **Объект** допишите в конце через пробел `--remote-debugging-port=0` → **ОК** и перезапустите Antigravity.
- **macOS / Linux:** запускайте Antigravity с аргументом `--remote-debugging-port=0`.

После запуска откройте **Настройки → Creative Mods → `+ Добавить мод`** — там уже ждут готовые моды.

---

## Готовые моды

Подборка модов, которые я сделал для себя и выложил в открытый доступ (со скриншотами каждого): **[Antigravity-creative-mods](https://github.com/C-like-900/Antigravity-creative-mods)**

- **Pixel Ember** — живая пиксельная огненная тема для чата и сайдбара.
- **Quota Dock** — компактный виджет 5-часовых и недельных лимитов над кнопкой «Настройки».
- **Accounts** — переключение аккаунтов и просмотр лимитов по моделям прямо в сайдбаре.
- **Token Usage** — графики и тепловая карта расхода токенов по дням, моделям и проектам.
- **Extra Send** — радиальное меню на кнопке отправки: отложенная отправка, рассылка в несколько чатов и ожидание сброса лимитов.
- **Separator** — разделяет выбор модели и уровня рассуждений на две удобные кнопки.
- **Emoji Chat** — автоматически подбирает подходящий эмодзи к каждому чату.

---

## Удаление

- Если скачивали архив: запустите **`Uninstall-Windows.bat`** (или `node scripts/install.mjs --uninstall`).
- В одну команду (Windows PowerShell):
  ```powershell
  $env:AG_CREATIVE_UNINSTALL='1'; irm https://raw.githubusercontent.com/C-like-900/Antigravity-creative/main/scripts/install-remote.ps1 | iex
  ```

Ваши установленные моды и настройки в `~/.gemini/antigravity/creative/` сохраняются. Если нужно удалить и их, добавьте флаг `--purge-data` (`-PurgeData`).

---

## Ссылки и разработка модов

- **Моды от автора (со скриншотами):** [Antigravity-creative-mods](https://github.com/C-like-900/Antigravity-creative-mods)
- **Каталог модов и публикация своих расширений:** [Antigravity-creative-registry](https://github.com/C-like-900/Antigravity-creative-registry)
- **Документация для разработчиков модов:** [SDK.md](./SDK.md)

## Лицензия

[MIT](./LICENSE)
