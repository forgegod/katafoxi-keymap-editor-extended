# <img alt="ZMKee logo" height="32" src="./apps/web/public/editor-icon.png" /> ZMK Keymap Editor Extended (ZMKee)

**A browser editor for ZMK keymaps that shows both what your firmware sends and the national characters your operating system actually types.**

**[Open the live editor](https://zmkee.forgegod.workers.dev/)** · [Static GitHub Pages build](https://zmkee.github.io/katafoxi-keymap-editor-extended/) · [Technical Reference](docs/technical-reference.md)

![Composed English and Russian legends on the Lark demo board](docs/screenshots/demo-lark.png)

## Why ZMKee?

ZMK decides which keycode or behavior a key sends, while your host OS layout decides which character appears on screen. ZMKee keeps both visible together so you can edit firmware bindings and multilingual legends side by side without mentally translating between them.

## Main features

### Composed firmware & OS legends
- View up to two host languages on every keycap across four modifier levels (`tap`, `Shift`, `AltGr`, `Shift+AltGr`), alongside the underlying ZMK binding.
- Click any key to open **KeyEditor** and switch between **Firmware (`.keymap`)** and **OS Characters**. Edit glyphs with the inline symbol catalog or copy levels between languages with **Adapt**.
- Highlight layout mismatches with **Differences** marks and compare multiple language stacks.
- Import existing Linux `.xkb`, Windows `.klc`, and macOS `.keylayout` files, and export customized OS layouts ready for installation.

![Unified KeyEditor showing OS Characters and inline symbol catalog](docs/screenshots/key-editor-os.png)

### Visual ZMK editing
- **Layers & conditional layers:** Add, rename, duplicate, reorder, and delete layers, toggle per-layer color washes, and define conditional layer rules.
- **Visual Combos:** Author key chords directly on the keyboard with timeouts, prior-idle settings, layer filters, and an interactive chord dictionary.
- **Matrix Scheme & Encoders:** Inspect full row/column matrix wiring with **Scheme** and edit per-layer rotary encoder `sensor-bindings` directly below the board.
- **Behaviors & Macros:** Configure hold-taps, Homerow/Autoshift presets, `&rgblayer` presets, and visual macro/behavior definitions while preserving untouched DTS source.

![Visual Combos editor and chord dictionary](docs/screenshots/combos.png)

![Matrix Scheme wiring view and rotary encoder sensor bindings](docs/screenshots/scheme-lily58.png)

### Built-in Unicode picker (`&uc`)
- Pick from a searchable grid of curated `urob/zmk-unicode` aliases or enter code points directly for Normal and Shift outputs.
- Switch host Unicode input modes (`UC_SET_*`) and see automatic compatibility checks against your active English base layout.

![Built-in Unicode picker with curated aliases](docs/screenshots/unicode-picker.png)

### Sharp MiP display combinations
- Browse **Left screen**, **Right artwork**, and **Matched sets** while two live 68×160 previews respond to typing and layer changes.
- Choose the Chart or Bongo Cat variant in the **Keebart Mod** group, or try either artwork in the **Balloon & Mountain** group. In **Tune**, the RGB Control Overlay card sits above the other display features.
- On supported firmware, choose the screens switched by each display key, set the startup screen, and move entries to define press order. Copy a Kconfig snippet or stage the companion settings for a GitHub commit.

![Light-edition Sharp MiP showroom with two live screens, Tune, and visual shelves](docs/screenshots/display-combinations.png)

### Flexible sources & accessibility
- **Start (Demo):** Explore bundled keyboards immediately (Corne, Corne Choc Pro BT, Sofle, Lily58, Glove80, Kyria, Lark, Sweep, Planck, PNCATEHO, and more) with an interactive tour.
- **GitHub:** Sign in through the [zmkee GitHub App](https://github.com/apps/zmkee) to load your `zmk-config` and commit keymap, host-layout, and display updates directly.
- **Clipboard & Browser Filesystem:** Paste `.keymap` text (with optional layout JSON) or open and save a local `.keymap` directly from supported browsers.
- **USB Studio:** Connect a compatible unlocked ZMK Studio keyboard over Web Serial to inspect and adjust supported live settings.
- **Light & Dark themes:** Built to WCAG 2.2 AA contrast and keyboard-navigation standards across desktop and mobile viewports.

## Quick start (local)

Use Node 24 (`>=22.19.0`, pinned in `.nvmrc`) and pnpm `9.15.0`:

```bash
pnpm install
pnpm dev
```

Open `http://127.0.0.1:5173`. See [running-locally.md](running-locally.md) for environment flags, GitHub App setup, and test commands.

## Documentation

| Document | Contents |
| --- | --- |
| [docs/technical-reference.md](docs/technical-reference.md) | Source and persistence boundaries, host-snapshot co-commits, deliberate limits, stack overview, and verification commands |
| [running-locally.md](running-locally.md) | Local development setup, `.env` configuration, and test suites |
| [docs/architecture.md](docs/architecture.md) | Runtime boundaries, persistence model, and security guarantees |
| [docs/TARGET_SYSTEM.md](docs/TARGET_SYSTEM.md) | Product specification and editor contracts |
| [docs/unicode-picker.md](docs/unicode-picker.md) | `&uc` Unicode picker rules and English-layout compatibility checks |
| [docs/display-ecosystems.md](docs/display-ecosystems.md) | Display capability registry, previews, and hardware profiles |
| [docs/symbol-differences.md](docs/symbol-differences.md) | Host-layout difference visualization rules |
| [docs/ui-design-language.md](docs/ui-design-language.md) | Design tokens, WCAG 2.2 AA standards, and visual gates |
| [docs/adr/README.md](docs/adr/README.md) | Architecture decision records |
| [docs/deploy-cloudflare.md](docs/deploy-cloudflare.md) | Cloudflare Workers & Containers deployment guide |
| [docs/deploy-vps.md](docs/deploy-vps.md) | Self-hosted VPS deployment guide |
| [AGENTS.md](AGENTS.md) | Repository ownership and contributor contracts |

## Fork lineage & license

This project builds on two open-source ZMK editors:

- [nickcoutsos/keymap-editor](https://github.com/nickcoutsos/keymap-editor) — the original ZMK keymap editor.
- [katafoxi/keymap-editor-extended](https://github.com/katafoxi/keymap-editor-extended) — the extended fork that introduced host-layout legends and its separate deployment at [zmk-keymap-editor.com](https://zmk-keymap-editor.com/).

This repository ([zmkee/katafoxi-keymap-editor-extended](https://github.com/zmkee/katafoxi-keymap-editor-extended)) is maintained under the [zmkee](https://github.com/zmkee) organization and deployed at **[zmkee.forgegod.workers.dev](https://zmkee.forgegod.workers.dev/)**.

Licensed under the MIT License. ZMK keycode data is derived from ZMK documentation (MIT).
