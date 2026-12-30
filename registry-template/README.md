# Antigravity Creative — Шаблон собственного реестра модов

Готовый шаблон для запуска собственного каталога модов **Antigravity Creative** на бесплатных **GitHub Pages + GitHub Actions** без отдельного сервера.

## Как развернуть свой реестр

1. Создайте публичный репозиторий `<your-username>/<your-registry>` и загрузите в ветку `main` содержимое папки `registry-template/`.
2. Откройте **Settings → Pages**: выберите **Source:** `Deploy from a branch`, ветку **`main`** и папку **`/docs`** → **Save**.
3. Откройте **Settings → Actions → General → Workflow permissions**: включите **Read and write permissions** → **Save**.
4. Создайте метки Issues: `mod-submission`, `remove`, `ban`.
5. Подключите ваш URL `https://<your-username>.github.io/<your-registry>/catalog.json` в **Antigravity Creative → Каталог модов → Источники**.

## Что входит в шаблон

- `.github/ISSUE_TEMPLATE/submit-mod.yml` и `.github/workflows/submit-mod.yml` — автоматический приём и проверка заявок от авторов модов.
- `.github/workflows/build-catalog.yml` — периодическая синхронизация новых GitHub Releases в `docs/catalog.json` каждые 30 минут.
- `.github/workflows/moderate-mod.yml` — модерация заявок владельцем реестра по меткам `remove` (удалить конкретный мод) и `ban` (забанить автора и отозвать его моды).
- `author-templates/release-mods.yml` — готовый workflow автосборки `.zip`-релизов для репозиториев авторов модов.
