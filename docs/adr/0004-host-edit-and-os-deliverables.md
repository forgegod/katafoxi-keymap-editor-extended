# ADR 0004: Host-edit session and OS install deliverables

- **Status:** Accepted
- **Date:** 2026-09-26

## Context

Host layouts live in the browser (IndexedDB) and are edited beside the ZMK keymap. Early UX tried to reach host edit by hovering the full decode card (click cells, revert, bridge delays, pin). That raced with stacked layer rows, stuck multiple cards, and blurred “peek” vs “edit”.

ZMK already has a visible chrome pipeline (Source → draft → Write files / GitHub). Host work had only a buried **Export xkb** in the profile menu. That export is an `xkb_symbols` **section** for round-trip / advanced paste — not a drop-in Linux `ru.xkb` or a Windows `.klc`. Agents and users confused “export” with “install on the OS.”

## Decision

### Unified KeyEditor amendment (2026-12-27)

1. Click a keycap row to open **Firmware (.keymap)** and **OS Characters** in one dialog. Hover and focus still highlight the layer. This retires the hover decode card and Alt+click session. A selected typewriter chord has an explicit **OS characters** action.
2. OS Characters follows the current draft HID keycode, including an unapplied binding. The panel explains when a binding has no character levels. Each host edit affects every key sending that code. The inline symbol catalog belongs to the same dialog and uses ordinary Tab navigation.
3. Two language selectors start on the keycap pair. **Adapt** copies a raw keysym at level 0, 1, 2 or 3, including AltGr or Option and their shifted levels. **Copy non-empty** applies the same operation across all four levels. Empty sources, `NoSymbol`, `VoidSymbol` and display placeholders cannot erase a destination. Explicit Clear and Revert remain available. Amber marks differences from the copy origin. Revert restores the source layout’s keysym, with the primary layout as fallback for imports.
4. Preserve `dead_*` names and warn that macOS export emits literal accents. Require confirmation before breaking an unshifted English service character (0–9, a–f, u) used by `&uc`. Include staged bindings and check again at Apply.
5. Stage OS edits by language, HID code and level. **Apply** saves host edits first, forking built-ins only when needed. A host failure keeps the dialog and drafts open. Then apply firmware changes together. **Cancel**, Escape and backdrop dismissal discard both drafts. Host edits stay outside firmware undo history and never enter `.keymap` serialization. Use **Host → Export** to install applied changes.

### Chrome and export amendment (2026-12-27)

1. The top bar groups source, publication status, recovery and discard controls, undo/redo and the source’s write action. On GitHub, **Latest** is the branch’s Actions firmware build: neutral until a firmware artifact can be downloaded, then filled, with no commit hash in the label. A successful run with a firmware artifact downloads the zip through the API; the browser never sees the installation token. Any other finished state opens the Actions page. An unpublished binding washes that layer’s row until publish. The OS Characters panel’s first line is `Was …`, and the ZMK / Windows / Linux identifiers stay on the next line. Adding, renaming or removing a layer changes the firmware draft without a per-key mark. Undo only walks the in-memory stack.
2. **Host** owns language visibility, profiles, modifier levels, **+ Lang**, **Differences**, **Stack** and **Pairs**. English remains column zero even with its eye off. At three or more languages, Stack can show every language on L0 and mute the higher layer pills. Differences names the compared keycap pair on the keyboard stage. On narrow screens the explanation expands there.
3. **Layer** owns firmware visibility, Colors, Scheme and the two-column **Manage layers & rules** drawer. The Layer table contains no host sample. Colors applies to the pills, keycaps, table rows, KeyEditor tabs and encoder rows. **Combos** sits with **Macros** and **Behaviors** in the workspace panels.
4. **Host → Export** is the single install entry point. Select a profile in its language menu first. The Linux, Windows and macOS buttons open their respective sheets and remain available for reinstall. Each gets the same green wash only while `isHostDirty` is true. GitHub compares the host snapshot independently through `isHostRepoDirty` for publication. Profile menus retain import and profile management. The Linux-only download action is retired.

### Unified discard and recovery amendment (`946863b`)

The top-bar **Discard changes** control replaced **Discard draft** and the
separate **Discard host changes** button in Host. Its confirmation lists any
unpublished firmware, stored firmware draft and GitHub host changes at risk.
Pending firmware recovery also offers **Restore draft**. On GitHub the same
confirmation covers browser-local host edits when the server omits host writes
([ADR 0005](0005-host-keymap-github-snapshot.md)).

Outside GitHub, browser-only host edits survive firmware discard. Filesystem
**Save .keymap** writes only firmware. Discard leaves disk files untouched,
and neither restore nor discard resolves a pending save attempt. Use
**Reconcile save** to check the file.

### OS deliverables

1. **Linux dialog:** per active custom language — copy/download `xkb_symbols` section, copyable example paths, install steps. Prefer **`symbols/au`** for English (not the huge `us` file) and **`legacy`** in `symbols/ru` for Russian. Mention `sudo` for system paths. Cards appear for active custom layouts, including previously exported ones.
2. **Windows dialog:** link to official MSKLC download, install steps, and **Download .klc** for each active user layout. One of those files is one language. When the legend also has a **Cyrillic** language (`windowsCapsPairingRecommended`: ru, uk, bg), the dialog explains and offers a combined file: English stays the Windows language, that language’s levels 0 and 1 sit on Caps Lock, and AltGr comes from that language. An English AltGr symbol is written only where the other language’s AltGr level is empty. The same AltGr symbols are repeated on the Caps Lock row. Dense Latin layouts (fr, de, es, pl, …) fill all four levels and often use dead keys — do **not** offer Caps pairing for them; the dialog tells the user to download separate `.klc` files and switch with Win+Space. Do not pretend a checklist `.txt` is a `.klc`.
3. **macOS** previews and downloads a `.keylayout` for each active custom language. The sheet includes installation steps and warns when dead keys become literal accents.

### Differences

Intent, north star, and product desires: [symbol-differences.md](../symbol-differences.md).

When two languages are drawn on the keycap, **Differences** paints marks. Neither is stored in the legend view. The compared pair is the keycap pair (`hostKeycapLanguages` / `symbolAlignPairFromView`), not English × `open` alone — so a ru–fr keycap compares those two layouts.

1. **Position** (amber underline): a non-basic non-letter (national ornament such as `№`) with no key and level shared by both keycap languages (`Different position` / `Only in one language`). Letters are not marked. All four levels count; AltGr column toggles do not hide these marks.
2. **Basic** (stronger wash): typewriter punctuation from `BASIC_ALIGN_GLYPHS` (`isBasicAlignGlyph`: punct half of `MARKS` plus `` ` `` and `~`; digits stay out). Serious when the mark has no shared place, exists in only one layout (`Only in one language (Linux split)`), or sits on this key in only one language even when a shared place exists elsewhere (`On this key only in one language`) — the Linux two-file install cannot reach that chord from the other language, while a paired Windows file often still can.
3. **Win AltGr** (red outline): only when English and `open` are both on the keycap and `windowsCapsPairingRecommended(open)` is true. AltGr or AltGr+Shift is non-empty in both and the glyphs differ. That is the combined Windows file (`mergedAltGr` / `hostLayoutsToCapsKlc`): the open language wins, and an English symbol is written only where that language’s AltGr cell is empty. A national–national keycap (ru–fr) shows position/basic only. Two separate Windows layouts, switched with Win+Space, each keep their own AltGr; the outline is about the combined file. Adapt is an explicit user edit and does not change this export rule.

### Missing basics

The Host lane lists basic glyphs a changed host layout (`user:`) does not contain anywhere (`missingBasicGlyphs`). System columns stay quiet. A column with its eye off still counts. A letter counts as present when either case appears on any level. The set is that language's alphabet (Russian includes `ё` and `ъ`; Ukrainian uses `і ї є ґ` and not `ы э ъ ё`; German adds `ä ö ü ß`) plus digits and typewriter punctuation with each mark's shifted partner. A glyph the language's primary system layout never produces is not required. A keypad binding on the keymap (`KP_N3`, `KP_PLUS`, `KP_MINUS`) counts as present for every language; `KP_DOT` does not, because it follows the locale decimal separator. A shifted alias such as `PLUS` does not count: the host layout reads that report. Leaving a system position (`ъ` key now holds `ю`) is not a gap while the glyph still occurs. The list is not stored.

### `.klc` writer

`hostLayoutToKlc` / `encodeKlc` in `packages/keymap-core` (`klc-write.ts`). The browser downloads UTF-16 LE with BOM and CRLF, which is what MSKLC opens. MSKLC then builds the installer; the editor does not assign a custom KLID (`a000…`). `LOCALEID` stays the language id (`00000407` for German). `DESCRIPTIONS` and `LANGUAGENAMES` use `0409` because those strings are English.

Characters come from the host layout’s four keysyms. Levels 0, 1, 2, 3 land on shift states 0, 1, 6, 7. The Ctrl column (state 2) is `-1`, except space, which stays `0020`. The writer adds states 6 and 7 when a layout uses those levels even if the locale list omitted them. ASCII letters and digits are written as themselves; other characters are four hex digits. A `dead_*` keysym is `id@` plus one `DEADKEY` section.

`hostLayoutsToCapsKlc` is the same writer with a second layout. The base layout fills the normal letters and the virtual keys. Where the second layout’s levels 0 and 1 differ, the key is `SGCap` and the next line holds that alphabet for Caps Lock and Caps Lock+Shift. AltGr columns come from the second layout; a base AltGr symbol fills a level the second layout leaves empty. Those AltGr symbols are copied onto the Caps Lock row. Shift states 6 and 7 are added when either layout uses them. `LOCALEID` stays English (`00000409`). A new language still needs its own `WINDOWS_LOCALES` entry for a one-language file. The description stays readable (`English + Russian`). The DLL id is separate: three letters from each language plus a two-digit version (`EngRus01`), because MSKLC allows eight letters and digits and Windows keeps the old DLL when that id does not change. The browser stores the last version per caps language and advances it on each combined download.

MSKLC splits a section on CRLF only. A `KEYNAME` or `KEYNAME_EXT` block written with bare LF becomes one key name: scan code `01` and the rest of the list as its label. Project → Build rewrites the loaded file before `kbdutool`, so the same text can compile from the command line and still fail in the GUI. The rewritten C then reports `C2061` (identifier `Right`, from the glued `"Right Shift"`) and `C2021` / `C2059` (`0e`, the next scan code, read as a number). `KeyboardVerify.log` does not fail that build. Duplicate glyphs are the layout. Cyrillic and symbols outside CP1252 are expected on the combined file, whose `LOCALEID` stays `00000409`.

What is data, and what the writer infers:

| Piece | Where | Adding a language |
| --- | --- | --- |
| Locale name, `LOCALEID`, English language name, shift states | `WINDOWS_LOCALES` in `klc-locale.ts`, keyed by `HostLanguageId` | Required. The record is total, so a new language fails the build until the entry exists. |
| Letter virtual keys | Inferred from a Latin letter on the key | Nothing. Cyrillic and other non-Latin letters keep the US-position VK (`Q` stays `Q` on Russian й). |
| Punctuation VK that is not the US one | `vkByZmk` on that locale (German `MINUS` → `OEM_4`) | Only when a stock `.klc` shows the VK moved and it is not a letter. |
| Dead-key compositions | `WINDOWS_DEAD_KEYS` in `klc-dead.ts`, shared | A new accent is one entry. The same accent with a different spacing character is `deadIdByKeysym` (US International acute is `0027`, not `00b4`). An unknown `dead_*` is written as `-1`. |
| Caps Lock that is not the shift glyph | `sgcapByZmk` (codepoint) | Only for layouts like the Czech number row (`SGCap` plus a `-1 -1` row). Ordinary case pairs are inferred (`1`, `4`, or `5`). |

Scan codes for the typewriter block are the evdev code (`HostKeyId.scan`). Do not vendor Microsoft `.klc` dumps into the repo; they are a local oracle for filling the tables above.

### Importing a host layout

The language profile menu has one **Import layout…** dialog for files and pasted text. Core identifies XKB symbols, Windows MSKLC tables or macOS keyboard XML from the contents. An extension can suggest a reader when markers are missing. It cannot override the content or resolve conflicting formats. The preview shows the format, offers a section selector for multi-section XKB and explains the Windows Caps Lock behavior. Even a single-section file requires **Import**. Unsupported, ambiguous or malformed input leaves the profiles unchanged and the dialog open for correction.

The existing readers and user-layout store retain the original filename (or `paste`) and origin metadata. XKB stores `{ from: 'xkb', fileName, section }`, Windows stores `{ from: 'klc', fileName, role }` with role `single`, `base` or `caps`, and macOS stores `{ from: 'keylayout', fileName }`. Import leaves firmware serialization and ZMK history unchanged.

### Reading a `.klc`

Windows import uses `parseKlc` and `decodeKlc` in `klc-read.ts`. A file with one alphabet becomes one user layout on the column that imported it. A file whose Caps Lock rows carry another alphabet (the shape `hostLayoutsToCapsKlc` writes; eight or more keys whose unshifted or shifted character differs) becomes two layouts: the base language is `LOCALEID`, and the Caps Lock language is guessed from distinctive letters among the catalog languages. AltGr in that file stays on the Caps Lock language. An English AltGr symbol that was only filling a hole cannot be told apart and lands on the Caps Lock language too. Virtual keys, the Ctrl column, key names, and custom dead-key compositions are not stored. A few `SGCap` rows that only replace Shift stay in the one layout, and those Caps Lock characters are dropped. If the Caps Lock letters are not one of those languages, import from that language’s column so the second layout has a place to go.

### Persistence reminder

IndexedDB already persists user layouts. Host **Changed** means “there is an active user layout to install,” not “unsaved in the browser” and not “uncommitted to GitHub.” Git dirty for the host half of a GitHub session is separate (`isHostRepoDirty` / Commit); see [ADR 0005](0005-host-keymap-github-snapshot.md).

## Consequences

- Keep layer hover independent of editing. KeyEditor owns both drafts.
- Do not put **Show empty row** or blank-top-row auto-hide back; default view hides only `absent` slots, and **Scheme** is the board disclosure for the full matrix.
- Keep the Win AltGr mark independent of manual Adapt. The mark follows the combined Windows file: the open language wins, and an empty national cell keeps the base symbol.
- Do not add API routes that own host layout files on the server disk; GitHub Commit writes `host_keymap/snapshot.json` through the existing keyboard-files path ([ADR 0005](0005-host-keymap-github-snapshot.md)). Install remains client-side download/copy + OS tools.
- KLC export stays one writer. A new host language adds a `WINDOWS_LOCALES` entry (and a dead-key row only when the accent is new). Do not grow a second `.klc` implementation in the web app, and do not commit stock Microsoft `.klc` files. KLC import stays the one reader in `klc-read.ts`. Do not store a paired file as a third profile type.
- Every `.klc` line is CRLF. A bare LF inside `KEYNAME` is the `Right` / `0e` compile failure above. Leave `KeyboardVerify.log` warnings alone: do not drop characters, and do not move the combined file off `00000409`, to silence them.
- UI chrome stays English; a short Russian tip on the Russian Linux card is allowed as install **content** for that language only (see TARGET / ui-english).

## Related

- [symbol-differences.md](../symbol-differences.md) — Differences mode intent and contract
- [TARGET_SYSTEM.md](../TARGET_SYSTEM.md) — product UX summary
- [0001](0001-persistence-github-first.md) — GitHub-first persistence
- [0002](0002-keymap-file-contract.md) — ZMK `#define` expansion vs host deliverables
- [0005](0005-host-keymap-github-snapshot.md) — host snapshot co-committed with ZMK on GitHub
