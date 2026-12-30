[Русский](./README.md) | **English**

# Antigravity Creative

A lightweight mod and theme manager for **Google Antigravity** (Windows, macOS, Linux).

Customize the appearance of Antigravity and add widgets, dashboards, and workflow tools directly into the native UI — without touching model context or installing heavy dependencies.

> **Project website (overview, screenshots, live mod catalog & 1-click install):** [c-like-900.github.io/Antigravity-creative](https://c-like-900.github.io/Antigravity-creative/)

<p align="center">
  <img src="./docs/screenshots/creative-mods.png" alt="Creative Mods section inside Antigravity Settings" width="880" />
</p>

## Highlights

- **Clean by default.** Installing the app only adds a **Creative Mods** section to Antigravity Settings — you choose which mods to install.
- **Built-in mod catalog.** Browse and install themes or extensions in one click, with automatic updates via GitHub Releases.
- **Live settings.** Changes apply immediately without restarting the window.
- **Automatic Russian & English UI.** Follows your active Antigravity interface language.
- **Safe Mode & instant rollback.** Toggle any mod on or off anytime; disabling the plugin restores the stock Antigravity UI immediately.

<p align="center">
  <img src="./docs/screenshots/mod-catalog.png" alt="Built-in Mod Catalog" width="435" />
  <img src="./docs/screenshots/mod-settings.png" alt="Per-mod live settings page" width="435" />
</p>

---

## Installation

Requires **Node.js 20+** ([nodejs.org](https://nodejs.org/)).

### Option 1 — One-line install

**Windows (PowerShell):**
```powershell
irm https://raw.githubusercontent.com/C-like-900/Antigravity-creative/main/scripts/install-remote.ps1 | iex
```

**macOS / Linux:**
```bash
curl -fsSL https://raw.githubusercontent.com/C-like-900/Antigravity-creative/main/scripts/install-remote.sh | bash
```

### Option 2 — Download release archive (Windows, no terminal)

1. Download **`antigravity-creative.zip`** from [Releases](https://github.com/C-like-900/Antigravity-creative/releases/latest).
2. Extract it anywhere.
3. Double-click **`Install-Windows.bat`**.

### Important: launch Antigravity with `--remote-debugging-port=0`

Mods attach to the Antigravity window over the local debugging port:

- **Windows:** right-click your Antigravity shortcut → **Properties** → append `--remote-debugging-port=0` at the end of **Target** → **OK** and restart Antigravity.
- **macOS / Linux:** pass `--remote-debugging-port=0` when launching Antigravity.

Once running, open **Settings → Creative Mods → `+ Add mod`** to browse and install mods in one click.

---

## Ready-to-use Mods

A collection of mods I built for myself and shared publicly (with screenshots for each): **[Antigravity-creative-mods](https://github.com/C-like-900/Antigravity-creative-mods)**:

- **Pixel Ember** — animated pixel fire theme for chat edges and active sidebar tasks.
- **Quota Dock** — compact 5h / 7d quota widget right above Settings.
- **Accounts** — multi-account switcher and per-model quota viewer in the sidebar.
- **Token Usage** — charts and activity heatmap for token usage by model, project, and account.
- **Extra Send** — radial menu on the Send button for delayed send, multi-chat broadcast, and quota-aware queuing.
- **Separator** — splits model and reasoning effort into two separate native buttons.
- **Emoji Chat** — automatically assigns a contextual emoji to each conversation.

---

## Uninstall

- From the extracted archive: run **`Uninstall-Windows.bat`** (or `node scripts/install.mjs --uninstall`).
- One-line command (Windows PowerShell):
  ```powershell
  $env:AG_CREATIVE_UNINSTALL='1'; irm https://raw.githubusercontent.com/C-like-900/Antigravity-creative/main/scripts/install-remote.ps1 | iex
  ```

Your mods and settings in `~/.gemini/antigravity/creative/` are preserved by default (pass `--purge-data` / `-PurgeData` to remove them as well).

---

## Links & Mod Development

- **Mods by the author (with screenshots):** [Antigravity-creative-mods](https://github.com/C-like-900/Antigravity-creative-mods)
- **Mod catalog & submissions:** [Antigravity-creative-registry](https://github.com/C-like-900/Antigravity-creative-registry)
- **Mod Developer SDK:** [SDK.md](./SDK.md)

## License

[MIT](./LICENSE)
