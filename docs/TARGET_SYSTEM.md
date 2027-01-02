# Target system

Vision for this fork of the keymap editor. Living document — update when product intent changes. Decisions belong in [ADR](adr/).

## Product intent

A browser editor that shows what a key **actually produces**, not only what a ZMK `.keymap` line says.

Users combine:

1. **Firmware keymap** (ZMK layers, behaviors, hold-taps, etc.)
2. **Host input layouts** (e.g. Windows/Linux layouts for EN + RU and AltGr levels)

so each physical key can show a compact **composed legend** (host-resolved glyphs from the selected language columns + optional hold annotation), not a single-layer dump of the text file.

Editing should stay honest to ZMK: composed view is an **editor** over firmware bindings — a stack row opens KeyEditor for that layer — where Firmware edits the ZMK binding and OS Characters edits the selected host profiles.

## UI language

The SPA chrome is **English only** for now (labels, buttons, hints, notices). Agents and contributors should not add new non-English UI strings; rename leftover tails when touching a screen. Glyphs on keycaps (including Cyrillic) are content, not chrome.

## Persistence (product)

Primary user workflows (aligned with upstream intent):

| Source | Role |
|--------|------|
| **Demo** | First-visit onboarding: bundled fixtures under `packages/keymap-core/fixtures/` (catalog in `fixtures/demo/`, Lark host maps in `fixtures/lark/`). Edits stay in the browser; there is no firmware write path. Loaded only via `apps/web/src/lib/demo/`. |
| **GitHub** | Load/save `zmk-config` via GitHub App + OAuth. `config/info.json` is optional; when it is absent, a matching `config/<keymap-name>.json` physical layout is accepted. Without either, the board is a flat rectangle from the binding count (same idea as Clipboard). Commit still writes keymap (+ host snapshot), not layout. Host layouts ship in the same commit as `host_keymap/snapshot.json` ([ADR 0005](adr/0005-host-keymap-github-snapshot.md)); IndexedDB is draft/cache for that path. |
| **Clipboard** | Paste `.keymap` (info.json optional — otherwise a flat rectangular board); **Copy .keymap** puts spliced firmware text on the system clipboard (and in a dialog) for paste into the user’s repo. |
| **Filesystem** | Capability-gated secure-context browser pickers: one existing raw `.keymap`, fresh exact-file authorization for every Save, read-only folder discovery and optional geometry. Host files and sidecars are not written; current boundaries and evidence are in [CAP-002](product/capabilities/CAP-002-keymap-sources-and-persistence.md). |

The Node API exists mainly for **GitHub secrets and commits**. It is not the long-term home for “open my firmware folder on disk.” Host layout **tables** for GitHub live in the repo snapshot; the API only forwards that file with the keymap commit.

After a Clipboard/GitHub rectangular load, **Layout discovery** can preview an explicitly supplied, attributed offline metadata catalog and accept validated session geometry. Explicit layout JSON still wins; unknown/invalid metadata preserves the editable fallback. Acceptance and JSON download are separate explicit actions, neither a layout-file write. No real-board catalog or remote include resolution is bundled; current provenance, ambiguity and source-proof limits are in [CAP-002](product/capabilities/CAP-002-keymap-sources-and-persistence.md).

### Dev-only local bridge

Sibling/`zmk-config` junction + `GET/POST /layout|/keymap` is a **development adapter** so we can iterate on a cloned firmware repo quickly. Do not grow product features that *require* this path. Prefer the same file contracts as GitHub (parse/generate/splice in `keymap-core`). Host layouts on the local adapter stay in the browser (IndexedDB); GitHub uses `host_keymap/snapshot.json` ([ADR 0005](adr/0005-host-keymap-github-snapshot.md)).

See [ADR 0001](adr/0001-persistence-github-first.md).

## Runtime shape

```
apps/web          Svelte 5 + Vite SPA — UI, pickers, composed key editor
apps/api          Thin Hono API — GitHub OAuth/App + optional dev-local I/O
packages/keymap-core   Pure TS — parse/generate/splice .keymap, host-layout registry, compose
```

- **Domain logic** lives in `keymap-core` and runs in the browser (and on the API only when needed for GitHub/dev I/O).
- **UI** does not own ZMK encode/decode.
- **API** does not own editor state or compose presentation.

## Key editor

Click a stacked keycap row. Switch between Firmware and OS Characters in one dialog. The Firmware tab edits the selected layer’s ZMK binding.

- Behaviour chips, then the value list for the active slot. `code` is Keyboard/Keypad, `command` is that behaviour's commands (`&mkp`, `&msc`, `&mmv`, `&bt`, `&out`, …), `layer` and `mod` are the layer or modifier slot (`&mo`, `&mt`, `&lt`).
- Enter applies a complete binding. Esc cancels. An unfinished hold-tap stays open.
- Pointing behaviours remind that firmware needs `CONFIG_ZMK_POINTING=y`. The editor only adds `#include <dt-bindings/zmk/pointing.h>`.
- Hold-tap nodes are read into the keymap. Edit key changes tapping term and flavor for every key that uses `&mt` or `&lt`. The next row offers two presets: Homerow (`&hm`, modifier + key, with term, flavor, quick-tap, and prior-idle) and Autoshift (`&as`, one key — hold sends that key shifted, tap sends it — with a shared term). Apply adds its node when the keymap does not have it. Cancel leaves the hold-tap list unchanged. A hold-tap already in the file keeps its name and can still be assigned. Save rewrites those timing lines and inserts missing preset nodes when `holdTaps` is set. Separately, **Inspector → Behaviors** creates/configures named definitions on Demo and verified Clipboard, with global-versus-invocation scope and source-preview Apply. Unsupported source and stock override coverage remain restricted; current schemas, boundaries and evidence belong to [CAP-001](product/capabilities/CAP-001-firmware-keymap-editing.md).
- **Recipes**: one built-in chip, `&rgblayer` (Layer + RGB). Apply writes `&rgblayer <layer> RGB_COLOR_HSB(h,s,b)` and ensures a fixed `zmk,behavior-macro-two-param` node under `behaviors` on Save when `rgbLayerRecipe` is set or a binding already uses `&rgblayer`. The dialog shows layer chips plus an HSB picker. This recipe remains separate from **Inspector → Macros**. Demo/verified-Clipboard sequence authoring uses source preview/confirmation and core validation, while unsupported macros remain opaque. Current limits and evidence belong to [CAP-001](product/capabilities/CAP-001-firmware-keymap-editing.md), not an open-ended macro editor promise.

## Unicode input

The `&uc` behavior has a dedicated [Unicode picker](unicode-picker.md) for
normal/Shift code points, curated upstream aliases, and runtime input-mode
switches. It requires `urob/zmk-unicode` and host input setup; Save adds the
module header but never changes `west.yml` or OS settings.

## Conditional layers

A then-layer is on only while every if-layer is active (Lower + Raise → Adjust). The rule lives on the layer strip, beside the layer it turns on: that row keeps an accent rail, and its name tooltip reads `When Lower and Raise are held, show Adjust`. Hovering it highlights the held layers in the table and the keys that activate them; hovering a held layer highlights the then-layer row. On a key that holds an if-layer (`&mo` or `&lt`), the then-layer row is struck through: that binding does not fire while the key stays down. `&to`, `&tog`, and `&sl` leave the key free and stay unmarked. Add and remove sit under Add Layer. Parse/splice live in `keymap-core` (`dts-conditional-layers`); Save rewrites the `conditional_layers { … }` block with the keymap contract ([ADR 0002](adr/0002-keymap-file-contract.md)). Deleting a layer renumbers the rules and drops one that loses its then-layer or no longer has two held layers. Imported rules keep their held sets and targets, including covered targets that warrant a warning. A partially parsed block stays under source ownership and the composer stays unavailable.

**Manage layers & rules** offers a new conditional rule only for an unused pair of distinct non-base layers with a higher target. For $n$ layers there are $\binom{n-1}{3}$ slots (0, 1, 4 and 10 for 3 through 6 layers). Order of the two held layers is immaterial. The composer filters both sets of choices from the same available slots. After adding a rule, focus moves to its Remove button. When no slot remains, a status message replaces the Add control.

## Encoders

The knob's press is a normal matrix key. Rotation is `sensor-bindings` on each layer: one binding per encoder, clockwise argument then counter-clockwise (`&inc_dec_kp C_VOL_UP C_VOL_DN`). When any layer has that property, a strip above the board shows that layer's turns. Hovering a legend row previews its layer; with no hover the strip shows the base layer. Click a direction to edit that turn in KeyEditor: CW and CCW are separate key slots, and hold-tap presets stay hidden. A new layer copies the previous layer's list so a board that requires the property on every layer still builds. Save writes the lists back when `sensorBindings` is set; a keymap that never had them is left alone. GPIO and shield discovery stay out of this pass.

## Combos

Open **Inspector → Combos** to pick `key-positions` on the matrix, edit the chord binding in KeyEditor, and set per-combo `timeout-ms`, `layers`, `slow-release`, and `require-prior-idle-ms`. Parse/splice live in `keymap-core` (`dts-combos`); Save rewrites the `combos { … }` block with the rest of the keymap contract ([ADR 0002](adr/0002-keymap-file-contract.md)). Outside edit mode the board shows gap beads for adjacent two-key chords (horizontal or vertical) and side anchor beads for non-adjacent pairs or three-or-more chords; beads sit on the layer strip they apply to, and hovering a bead peeks those keys. When combos outnumber the keys, a collapsible **chord dictionary** under the board is a typewriter index (`combo-dictionary-index` in core): hover a familiar key to peek the chord on the small board; a key with both a plain and an `LS()` / US-shift output splits top/bottom so each half peeks its own chord. Index halves paint `keycapFace` packs for that HID key (base+AltGr vs Shift+AltGr+Shift, second language on the accent color). Non-shift wraps (`LA(TAB)`, `LC(DEL)`, …) stay on that key as compact mod chips (`⎇TAB`, `⌃⌦`) so they are not lost under the plain half. Click opens Combos and selects that combo without hiding the index — KeyEditor opens from Binding in the panel. Only the selected chord’s **OS characters** action opens KeyEditor at the corresponding tap or Shift level. Both combo entry points exclude shared timing, presets and recipes. Outputs that are not a typing key sit in an Other row. On-board beads stay off while the dictionary is open. Editor hints prefer two to five keys, but a 1-key or 6+ combo that ZMK would compile does not trap Combos mode. Two 2+ key chords with the same key set on a shared layer still block exit (omitted `layers` counts as every layer). A shorter chord nested in a longer one stays valid. Empty new rows are dropped on exit. Deleting a layer renumbers each combo's `layers` filter the same way as conditional-layer rules; a combo whose filter listed only the deleted layer is dropped, not broadened to every remaining layer. `&mo`, `&lt`, `&to`, `&tog`, and `&sl` layer arguments on keys, combo bindings, and encoder turns shift with that delete; a ref to the deleted layer becomes `&trans`.

## Keycap / compose (target UX)

- **ZMK legends** (compact codes on a raw layer0 row, and inside KeyEditor): helpers in `packages/keymap-core` `compose.ts` (`layerLegendSymbol`, `keycapLegend`, `isHoldTapBehavior`, `isHoldTapBinding`). Binding tokens stay ZMK (`1`, `LCTRL`, `LC(DEL)`).
  - Layers: `L1` (index, not the layer name).
  - Left modifiers unmarked (`⌃ ⎇ ⌘ ⇧`); right side `R⌃` / `R⎇` / `R⌘` / `R⇧`. Alt is the ISO alternative-key symbol.
  - Compact chords drop parens: `LC(DEL)` → `⌃⌦`, `LS(CAPS)` → `⇧⇪`, and a short token `LA(F4)` → `⎇F4`, `LA(TAB)` → `⎇TAB`, `LA(ESC)` → `⎇ESC` (`F1`–`F12`).
  - Host level controls show AltGr as `R⌥` and Shift+AltGr as `⇧R⌥`. macOS profiles use `⌥` and `⇧⌥` for these levels.
  - Mouse scroll keeps the family prefix: `SCRL⬆` `SCRL⬇` `SCRL⬅` `SCRL➡`. Pause/Break is `⏸`. Volume up / down / mute are `🔊` `🔉` `🔇`. Tooltip keeps the raw code.
  - Behaviour on the cap: hide `&kp`; hide the behaviour token when the hold-tap pill is shown (`&mt`, `&lt`, and a named hold-tap such as `&hm`); `&rgblayer` shows `Ln` plus a color swatch (`rgbLayerLegend`); `&none` / `&trans` / instant binds are the center legend; other behaviours stay a small corner mark.
  - Caps Lock `⇪`. Browser back/forward `←` / `→` (not cursor `⏴` `⏵`). Number-row `-` / `=` (not the words `MINUS` / `EQUAL`). Tooltip keeps the raw code.
  - Keypad (`KP_*`): same glyph as the number row (`7`), boxed. Operators `+ - / *`, plus `KP_ENTER` `⮐`, `KP_DOT` `.`, `KP_EQUAL` `=`. Color is only a light fill. Host composed stays the same glyph.
- **Composed view**: an N-column `ComposedLegend` in core (visible extras; a hidden base column is kept so the firmware alphabet remains when its glyphs are off the key). The keycap draws at most two languages (`onKeycap`): any pair, so Russian and Ukrainian can sit together while English stays the hidden reference. The keycap and OS Characters panel share the same `hostLevels` / `resolveHostColumns` path. Hold badges come from the binding (`holdRef`), not from the letter.
- **Keycap face contract** (one fill path — agents must not reinvent this):
  - **Core** `keycapFace(legend)` / `formatKeycapFace` is the only board content API. No `keycapColumns`, no AltGr-pair helper for the board. For each on-keycap language (≤2), emit **exactly four** levels: base → shift → AltGr → AltGr+Shift. Empty or AltGr-toggle-off → `ˬ` (`empty: true`). Do not collapse shared letter pairs, do not drop an on-keycap language, never `/`. Attach `hold` when present (`⧗R⎇`, …) after the packs. Compact form: `bBˬˬиИˬˬ` or `bBˬˬиИˬˬ ⧗R⎇`.
  - **UI** (`KeyCap.svelte`): paint that face and **scale-to-fit** if the layer row is too narrow. Show `ˬ` only while the layer slot is hovered/focused (placeholders still reserve width). No second packing step in Svelte.
  - **OS Characters** shows an em dash for an empty level. Keycap placeholders are never copied.
- Host glyphs are editable in **KeyEditor → OS Characters**. A fuller standalone host-layout editor remains future work. An xkb section writer round-trips layouts for Linux paste/download; the Host chrome lane also writes a `.klc` file for MSKLC (one language per file, plus a combined English file with that language on Caps Lock only when a **Cyrillic** language is on the board — `windowsCapsPairingRecommended`: ru, uk, bg). Dense Latin layouts and Greek stay separate `.klc` files and Win+Space.

## Host layouts

Core domain code (compose, host-layout registry) does **not** know any concrete keyboard. Built-in host data is OS language tables (`HOST_LANGUAGES`: en, ru, uk, de, fr, pl, es, it, pt, br, cs, da, sv, hu, tr, ro, fi, no, el, bg) plus vendored xkb modules. Named boards appear only as fixtures (`packages/keymap-core/fixtures/lark/`, `fixtures/demo/`) and the Demo catalog loader — see [running-locally.md](../running-locally.md) and [AGENTS.md](../AGENTS.md).

- **Registry.** `hostLayout(id)` / `hostLayoutMeta(id)` resolve both builtins and layouts registered at runtime. Builtin xkb sections parse on first use. `registerHostLayout` / `unregisterHostLayout` make an imported or copied layout available to the keycap, OS Characters panel, and profile menu the same way as a system id.
- **Storage in the layout.** Each `HostLayout` stores four **keysyms** per key and derives glyphs. `'NoSymbol'` is explicit. Non-character bases (`dead_*`, `Multi_key`) stay in the table; composition filters them.
- **Legend view.** `HostLegendView = { columns, open, keycap? }`. `columns[0]` is the base language. Each `HostColumn` is `{ language, layoutId, visible, altGr, altGrShift }`. The default is primary system English only (`system-us`, `us(basic)`, AltGr on, `open: null`). That column is the firmware key-code alphabet: ZMK sends US positions, and it is not a language picker. Every other catalog language, including Russian, is a host language the user chooses for that keyboard. `open` is the national language paired with English for the combined Windows file. Differences mode compares the two languages on `keycap` (Win AltGr marks only when English and a Caps-compatible `open` language are both drawn). `keycap` is which languages are drawn on the key, at most two, and it does not have to include English. Older saves omit `keycap`; those still draw the visible base plus `open`. The eye hides a language's glyphs. Hiding English leaves the column in place. Showing a national language while English is hidden and one other national is already drawn puts both on the key; while English is drawn, showing another national replaces the previous one. The choice is stored in IndexedDB under the same identity as an unpublished draft (source, repository, branch, keyboard name). On GitHub, Commit also writes it into `host_keymap/snapshot.json` with the referenced user layout tables ([ADR 0005](adr/0005-host-keymap-github-snapshot.md)); a load with that file wins over IndexedDB. A browser-wide legend left by the old English+Russian default is ignored; any other saved browser-wide view is adopted by the first keymap opened and then removed, so the next keyboard starts from English again.
- **Assemblies.** **Host → Pairs → Save layout pair** remembers up to eight views per keyboard in IndexedDB. Choose an optional OS tag before saving. The save form suggests macOS only when every profile is a macOS layout. Loading an untagged pair keeps it untagged. **Use macOS built-in layouts** switches only the listed system profiles with a macOS equivalent. User profiles remain selected. **Edit** gives a chip an optional label (32 characters) and OS tag. **Save as copy** keeps the same columns under another name or OS. Tags organize choices. Each column’s profile determines the symbols. Selecting a chip restores its columns, open language, keycap choices and metadata. Layout edits appear in every assembly referencing the edited profile.
- **Layer view.** Firmware-layer visibility is a separate `LayerView = { shown, layer0Raw }` on the editor (`editor.layerView`). It is not part of the host-legend view. Hover a layer row in the Layer drawer, or a stacked layer row on the board, to set `legendHover` and highlight bindings that activate that layer (`&mo` / `&to` / `&lt` / …).
- **Edit OS Characters in KeyEditor.** Hover highlights the layer. Click to inspect the binding, unpublished `Was …` value, cross-OS identifiers, behavior and timing notes. The OS panel follows the pending firmware code and explains firmware-only bindings. The grid starts on the keycap pair and lets either selector choose another configured language without changing the board. Select a level to use the inline catalog. Adapt copies raw keysyms across languages at the same level (0–3). Whole-key Adapt skips empty source levels. Amber marks changes from the layout origin. Revert restores that origin, including macOS Option levels. English service-key edits require confirmation when the keymap uses `&uc`, including staged bindings.
- **Apply and Cancel.** Stage edits by language, keycode and level across layer switches. Every key sending the same code shares the character. Apply saves OS edits first, creating a user copy of a system profile only when needed. If saving fails, the dialog remains open. Firmware edits apply together after the OS save succeeds. Cancel discards both drafts. OS edits leave firmware serialization and history unchanged. See [ADR 0004](adr/0004-host-edit-and-os-deliverables.md).
- **Chrome lanes.** Header splits **ZMK** (Source, then a short **Draft** or dot for **Up to date**, undo/redo, Discard beside Draft, then Write files / Commit and on GitHub a neutral **Latest** firmware chip that fills when an artifact can be downloaded; spare width stays after that cluster) from **Host** (shown once a keymap is loaded; language controls, layout pairs, deliverable status and OS exports). A light/dark **theme** toggle sits in the header chrome and persists in `localStorage` (default dark). Tour replay for Demo sits with the theme control. An unpublished binding washes that layer’s row until publish. Layer add, rename, and remove stay Draft without a per-key mark. Undo/redo walk **ZMK draft** history only (not host-layout edits in KeyEditor, and not scheme-mode `promoteAbsentKey` layout mutations). Discard draft restores the last loaded keymap and the board layout baseline (so promoted absent slots return).
- **Layer** has visibility pills, **Colors**, **Scheme**, and **Manage layers & rules**. The drawer has two columns, **Layer** and **Priority & actions**, followed by Add Layer and conditional rules. Colors controls the tint on pills, keycap rows, table rows, KeyEditor tabs and encoder rows. Visible layers have solid borders and open eyes. Hidden layers have dashed borders and slashed eyes. **Scheme** shows the full physical matrix with row and column rails. On narrow screens, use the pan controls to explore it. The default hides only absent positions.
- **Host** keeps language eyes, flags, codes, profiles, level toggles, **+ Lang**, **Differences**, **Stack** and **Pairs** available while the drawer is closed. It reports missing basic symbols and profile messages. The inline symbol picker lives in **KeyEditor → OS Characters**. **Stack** appears at three languages and temporarily hides L1 and higher on the board without changing visibility preferences. **Differences** compares the two keycap languages. The keyboard stage names the pair and explains the Position, Basic and eligible Win AltGr marks. Narrow screens put the explanations behind a disclosure.
- **Host → Export** gives all three systems equal weight. A green wash means host deliverables have changed since export. A separate GitHub comparison controls **Discard host changes**. Linux / Windows / macOS open install dialogs: copy/download xkb sections with path hints (English → prefer `symbols/au`; Russian → prefer `legacy` in `symbols/ru`; note `sudo` for system files); Windows links MSKLC and downloads one UTF-16 `.klc` per changed language, and, when a Cyrillic language is on the board (`windowsCapsPairingRecommended`: ru, uk, bg), one English `.klc` with that language on Caps Lock and that language’s AltGr (`hostLayoutsToCapsKlc`). Dense Latin layouts (fr, de, es, pl, …) and Greek get separate files only — the dialog tells the user to switch with Win+Space. The writer is shared (`hostLayoutToKlc`). A new language needs a `WINDOWS_LOCALES` entry; letter virtual keys and ordinary Caps Lock are inferred. Dead-key tables are shared. Contract: [ADR 0004](adr/0004-host-edit-and-os-deliverables.md).
- **Profile = layout.** One id space: catalog ids (`system-us`, `system-ru-legacy`, …) and user layouts `user:<uuid>`. A profile menu entry is a layout. Copies (including the first applied edit of a built-in) materialize the source table. Browser IndexedDB stores user layouts once and each keyboard's legend view (`columns`, `open`, `keycap`) separately. Select a profile first, then use **Host → Export** for all three formats.
- **Keyboard-repo host files.** GitHub Commit/Load use `host_keymap/snapshot.json` for the live legend view and referenced user layout tables ([ADR 0005](adr/0005-host-keymap-github-snapshot.md)). The same Commit also writes generated `host_keymap/linux/*.xkb`, `host_keymap/windows/*.klc` and `host_keymap/macos/*.keylayout` install sources for download after an OS reinstall. IndexedDB remains the SoT for Demo and the draft/cache mirror after a GitHub load. Remembered assemblies stay browser-only for now.
- **Import layout…** in a language’s profile menu accepts a file or pasted text. The preview identifies Linux XKB (`.xkb`), Windows (`.klc`) or macOS (`.keylayout`) by content, even with a missing or incorrect extension. The filename is a fallback hint. Choose a section when an XKB file has several. Review the format and click **Import** to save. A single layout fills the selected language column. A paired Windows layout fills the base and Caps Lock languages, with AltGr on the latter. Imports leave the firmware `.keymap` and undo history unchanged. See [ADR 0004](adr/0004-host-edit-and-os-deliverables.md).
- **Vendored xkb ships eagerly.** All `system-*-symbols.ts` blobs sit in the web entry chunk (`host-languages.ts` and `host-layout-catalog.ts` import them statically). The default view needs only `us`; other languages load from the same tables when chosen. After Demo fixtures moved to `import()`, a production build (2026-10) is about **1.49 MB min / ~343 KB gzip** for `index-*.js`, plus small per-demo chunks (~3–10 KB each). `host-symbols.json` and `zmk-keycodes.json` stay in that entry. An older split experiment saved only −25.8 KB gzip when the app was smaller, and it is all-or-nothing: Rollup follows the static catalog imports, so a dynamic import in `host-layout-import.ts` alone is defeated. Doing it properly means an async preload in front of the synchronous `hostLayout()` used during render, whose failure mode is a silently blank legend. **Do not make the host registry async for this.** Deferred; **revisit lazy language tables only with an explicit async catalog API before the next large language wave.**

### macOS keylayout

Select **macOS US** or **macOS German** in the English or German profile menu to preview Option symbols. Use **Import layout…** for a `.keylayout` file or pasted XML. **OS Characters** stages symbol edits. Apply forks a built-in profile. The editor does not inspect the current OS input source.

The [Apple XML format](https://developer.apple.com/library/archive/technotes/tn2056/_index.html) subset uses one modifier map and one key map set for ANSI and ISO. It supports the typewriter block, Space and Return, with one Unicode scalar or an empty output at each of base, Shift, Option and Shift+Option. The map indexes come from the modifier selectors and default index. Left-only selectors produce a warning because the editor uses both sides. Files may use UTF-8 or BOM-marked UTF-16. Import rejects actions, terminators, inherited maps, conflicting selectors, extra hardware maps and multi-character outputs before saving any profile.

**Host → Export → macOS** previews and downloads UTF-8 XML for each custom language. The sheet and XML warn when an existing profile contains dead keys that export as literal accent marks. The XML 1.1 export includes standard service and keypad keys, defaults for absent Space and Return, Caps Lock for letter case pairs and ANSI Control shortcuts. Import checks those derived maps before retaining the four editable levels. Custom service, Caps Lock and Control outputs are unsupported. Copy the file to `~/Library/Keyboard Layouts/`, log out and back in, then add the input source in System Settings → Keyboard → Input Sources → Edit → Others.

## Keymap file contract

Accepted in [ADR 0002](adr/0002-keymap-file-contract.md):

- Preserve user `.keymap` preamble on Save via **template** or **in-place bindings splice** (else default template + warning).
- DTS import expands `#define` aliases in bindings (`VU` → `C_VOL_UP`); Save writes expanded tokens; UI shows `macros_expanded` (no reverse-sub yet).
- `keymap.json` is the editor interchange format and becomes the preferred reload source after Save.

## Out of scope (for now)

- Full DTS AST rewriter
- Collaborating multiplayer editing
- Building firmware in-app
- Growing a general-purpose local filesystem server

## Related docs

- [symbol-differences.md](symbol-differences.md) — Differences mode intent (keycap pair, basic vs ornament, Linux split)
- [running-locally.md](../running-locally.md) — how to run the monorepo, and how to run `pnpm test` / `pnpm test:e2e`
- [AGENTS.md](../AGENTS.md) — short guidance for coding agents
- [adr/](adr/) — architecture decision records
