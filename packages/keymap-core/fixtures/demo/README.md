# Demo keyboard fixtures

Bundled sample layouts + keymaps for the SPA **Demo** source (first-visit onboarding).

| Id | Layout source | Keymap |
|----|---------------|--------|
| `corne` | [keymap-editor-contrib](https://github.com/nickcoutsos/keymap-editor-contrib/blob/main/keyboard-data/corne.json) | ZMK shield default |
| `corne_choc_pro` | Keebart base `default_layout` with verified Sharp MiP slots | Keebart base keymap with 46 binding positions |
| `glove80` | same contrib repo | ZMK Glove80 default with layer `#define`s expanded, tap-dance retained, demo combos |
| `kabarga` | [zmk-kabarga](https://github.com/aroum/zmk-kabarga) `config/kabarga.json` | Upstream keymap with layer `#define`s expanded to numbers, plus demo gap/anchor combos |
| `kyria` | same contrib repo | ZMK Kyria default with dual encoders and demo combos |
| `lark` | [`fixtures/lark`](../lark/) (sibling; not under `demo/`) | Vendored LARK keymap |
| `lily58` | same contrib repo | ZMK shield default |
| `nice60` | same contrib repo | ZMK nice!60 default plus demo combos |
| `piantor_pro_bt` | Keebart base `default_layout`, display pending coords | Keebart base keymap with 42 binding positions |
| `planck` | same contrib repo (`planck_rev6`) | ZMK Planck Rev6 default, grid layout only, demo combos |
| `pncateho` | Dual-half 2×4 + thumbs (from [zmk-PNCATEHO](https://github.com/aroum/zmk-PNCATEHO) transform) | Chord firmware with combos expanded from `chords.dtsi` |
| `sofle` | same contrib repo | ZMK shield default with layer `#define`s expanded, dual encoders, demo combos |
| `sofle_choc_pro` | Keebart base `default_layout` with verified Sharp MiP slots | Keebart base keymap with 60 binding positions and two encoders |
| `cradio` | same contrib repo (Sweep) | Small demo keymap sized to the 34-key layout |

Product code loads these as opaque fixture ids via `apps/web/src/lib/demo/catalog.ts` (`catalog.json` + Vite-imported files). The SPA lists demos alphabetically by display name. Do not teach compose/host-layout domain logic about these board names.

## Keebart Start templates

The three Keebart templates come from [forgegod/keebart-zmk-config at `4b86877ad8e19a5caac9e1725568200e667e7c2a`](https://github.com/forgegod/keebart-zmk-config/tree/4b86877ad8e19a5caac9e1725568200e667e7c2a).
The upstream root [MIT license](LICENSE.keebart-zmk-config) credits Copyright (c) 2025-2026 keebart-zmk-config Contributors.
Each template includes the base keymap from `config/` and only the corresponding JSON `default_layout`.

- **Corne Choc Pro BT** uses the verified 160×68 portrait Sharp MiP slots at 0°. The central slot replaces positions 6 and 20, and the peripheral slot replaces 7 and 21. All four bindings remain in the base keymap.
- **Sofle Choc Pro BT** uses the verified 160×68 portrait Sharp MiP slots at 180°. Both encoder positions below the displays remain visible.
- **Piantor Pro BT** is pending display coordinate verification from a physical photo. Use the Start display sandbox to preview the displays in the dialog.

The verified coordinates, replacements, and rotations match `x_displays_layouts` in the pinned source's `boards/shields/sharp_mip/presets.json`.
