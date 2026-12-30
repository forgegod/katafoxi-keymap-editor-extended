# Demo keyboard fixtures

Bundled sample layouts + keymaps for the SPA **Demo** source (first-visit onboarding).

| Id | Layout source | Keymap |
|----|---------------|--------|
| `keebart_3w6_pro` | Staggered split with two 1.5u inner thumbs | 36 keys |
| `corne` | [keymap-editor-contrib](https://github.com/nickcoutsos/keymap-editor-contrib/blob/main/keyboard-data/corne.json) | ZMK shield default |
| `corne_choc_pro_wired` | Corne with OLED previews | 46 or 40 positions |
| `corne_mx_pro` | Corne with MX switches | 46 or 40 positions |
| `corne_choc_pro` | Keebart base `default_layout` with verified Sharp MiP slots | Keebart base keymap with 46 or 40 binding positions |
| `glove80` | same contrib repo | ZMK Glove80 default with layer `#define`s expanded, tap-dance retained, demo combos |
| `kabarga` | [zmk-kabarga](https://github.com/aroum/zmk-kabarga) `config/kabarga.json` | Upstream keymap with layer `#define`s expanded to numbers, plus demo gap/anchor combos |
| `kyria` | same contrib repo | ZMK Kyria default with dual encoders and demo combos |
| `lark` | [`fixtures/lark`](../lark/) (sibling; not under `demo/`) | Vendored LARK keymap |
| `lily58` | same contrib repo | ZMK shield default |
| `nice60` | same contrib repo | ZMK nice!60 default plus demo combos |
| `piantor_pro_bt` | Keebart with Sharp MiP slots in the split | 42 or 36 binding positions |
| `planck` | same contrib repo (`planck_rev6`) | ZMK Planck Rev6 default, grid layout only, demo combos |
| `pncateho` | Dual-half 2×4 + thumbs (from [zmk-PNCATEHO](https://github.com/aroum/zmk-PNCATEHO) transform) | Chord firmware with combos expanded from `chords.dtsi` |
| `sofle` | same contrib repo | ZMK shield default with layer `#define`s expanded, dual encoders, demo combos |
| `sofle_choc_pro_wired` | Sofle with OLED previews | 60 positions including two encoder presses |
| `sofle_choc_pro` | Keebart base `default_layout` with verified Sharp MiP slots | Keebart base keymap with 60 binding positions and two encoders |
| `cradio` | same contrib repo (Sweep) | Small demo keymap sized to the 34-key layout |

Product code loads these as opaque fixture ids via `apps/web/src/lib/demo/catalog.ts` (`catalog.json` + Vite-imported files). The SPA lists demos alphabetically by display name. Do not teach compose/host-layout domain logic about these board names.

## Keebart Start templates

The wireless templates adapt [zmkee/keebart-zmk-config](https://github.com/zmkee/keebart-zmk-config) from revision `4b86877ad8e19a5caac9e1725568200e667e7c2a`.
The upstream root [MIT license](LICENSE.keebart-zmk-config) credits Copyright (c) 2025-2026 keebart-zmk-config Contributors.

The [wired boards](https://www.keebart.com/de/vergleich) use QMK. Their demo bindings use the editor’s ZMK syntax for local exploration. OLED previews cannot produce a ZMK display configuration.

The default keymap matches the first layout. Each alternate layout points to a separate file in `x_layout_keymaps`. Five-column bindings use home-row modifiers and put Escape and Backspace on the thumbs.

- **Corne Choc Pro** screens replace positions 6 and 20 on the left and 7 and 21 on the right. Five-column layouts use 5 and 17 on the left and 6 and 18 on the right.
- **Sofle Choc Pro** keeps both encoder presses below the displays. The BT model mounts the displays at 180°.
- **Piantor Pro BT** keeps all keys visible with both screens inside the 3.5u gap.
