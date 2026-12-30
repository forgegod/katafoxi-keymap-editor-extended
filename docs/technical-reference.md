# Technical Reference

Detailed source boundaries, persistence contracts, deliberate limits, runtime architecture, and verification commands for **ZMK Keymap Editor Extended (ZMKee)**.

For a user-focused feature overview, see [README.md](../README.md).

## Deployment endpoints

- **Live full-stack deployment (Cloudflare Workers + Containers):** [zmkee.forgegod.workers.dev](https://zmkee.forgegod.workers.dev/)
  - Hosts the Svelte 5 SPA and Hono API on the same origin.
  - Supports **Start (Demo)**, **Clipboard**, capability-gated browser **Filesystem**, **USB Studio**, and **GitHub** OAuth/App loading and commits.
  - GitHub OAuth tokens remain on the server; the browser receives only an `HttpOnly` session cookie. The `/health` endpoint is public; repository loading and commits require sign-in and App authorization.
- **Static GitHub Pages build:** [zmkee.github.io/katafoxi-keymap-editor-extended](https://zmkee.github.io/katafoxi-keymap-editor-extended/)
  - Supports **Start (Demo)**, **Clipboard**, capability-gated browser **Filesystem**, and **USB Studio** workflows.
  - Does not provide GitHub login, repository commits, or the development-only Local adapter.

## Source, draft, and persistence boundaries

| Source | What it does | Important boundary |
| --- | --- | --- |
| **Start (Demo)** | Loads bundled sample keyboards for in-browser exploration. | Browser-only; no firmware publication. |
| **Clipboard** | Imports `.keymap` text (optionally with layout JSON); **Copy .keymap** writes spliced DTS back to the clipboard. | Manual transfer back to a firmware repository. |
| **Filesystem** | Opens one existing raw `.keymap`, or discovers direct entries in a chosen folder (read-only). | Every **Save** requires fresh same-file picker proof and writes firmware only — no sidecars, layouts, host files, or multi-file saves. |
| **GitHub** | Loads an authorized `zmk-config`, lets the user choose an eligible keymap file, and commits against a pinned base SHA. | Stale heads reject the commit instead of overwriting newer remote work. |
| **USB Studio** | Connects over Web Serial to an unlocked, compatible ZMK Studio RPC session. | Updates supported live keyboard settings only; does not write repository files or add browser firmware-draft persistence. |
| **Local** | Development-only adapter for a configured sibling `zmk-config`. | Not the browser Filesystem source and not the long-term product persistence path. |

### Source-preserving editing & recovery

- **DTS preservation:** Known edits splice into existing DTS where proven safe, while external `#define` / `#include` preambles and opaque bindings or arguments are retained rather than silently normalized. Legacy `&reset` is preserved alongside current behaviors like `&sys_reset` and `&studio_unlock`.
- **Host-layout co-commits:** OS edits save to a custom browser profile (`Apply` copies a system layout on first edit) without altering `.keymap` or ZMK undo history. GitHub commits can co-commit a compatible, owned host-layout snapshot and generated host deliverables with the firmware; the API rejects invalid, unsupported, ambiguous, or unowned host output instead of publishing unproven browser state.
- **Draft recovery & leave protection:** Browser IndexedDB stores draft/cache recovery and host layouts, paired with native leave-page protection for unpublished firmware or protected GitHub recovery and explicit discard/reconcile paths.
- **Exact GitHub identity:** Remembers repository, branch, and keymap-file identity with explicit missing/ambiguous states and path-specific layout errors.
- **Offline geometry discovery:** Clipboard and GitHub optionally accept a reviewed offline layout catalog with provenance preview and explicit session-only adoption or validated JSON download. When physical geometry is absent, the editor renders an editable rectangular fallback reflecting binding count rather than hardware geometry.
- **Bounded visual authoring:** Macro and custom behavior authoring is enabled for validated subsets on Demo and verified Clipboard sources with source preview and confirmation before rewriting; unsupported or unproven definitions remain read-only and source-preserved.

## Deliberate limits

- Not a firmware compiler, flasher, general DTS/C-preprocessor editor, or OS-layout installer.
- Macro and behavior authoring intentionally covers a bounded, validated subset and does not convert opaque source, remote repositories, or arbitrary ZMK definitions into editable syntax.
- Host-layout imports and exports cover [documented subsets](TARGET_SYSTEM.md#macos-keylayout) of `.xkb`, `.klc`, and macOS `.keylayout` XML. Stateful macOS dead keys are unsupported.
- Physical geometry is accepted only from supplied metadata or an explicit reviewed catalog choice; a fallback rectangle is never treated as a hardware claim.
- `&uc` Unicode bindings require the `urob/zmk-unicode` firmware module and host OS input setup, which remain the user's responsibility.
- Browser storage and recovery are not publication; always review generated firmware diffs and build/flash through your normal ZMK workflow.

## Monorepo & runtime stack

- **`packages/keymap-core`** — Pure TypeScript domain library for ZMK parsing/splicing/serialization, combos, conditional layers, hold-taps, encoder `sensor-bindings`, display capability catalogs, host-layout registry/composition, and `.xkb`/`.klc`/`.keylayout`/snapshot generators.
- **`apps/web`** — Svelte 5 + Vite single-page application.
- **`apps/api`** — Thin Hono API for GitHub OAuth/App sessions, repository commits, and the optional development Local adapter.
- **`apps/cloudflare`** — Cloudflare Worker + Container adapter hosting the same SPA and API.

## Development & verification checks

Use Node `24.21.0` (pinned in `.nvmrc`, minimum `>=22.19.0`) and `pnpm@9.15.0`.

```bash
pnpm test            # Workspace unit and component tests (Vitest)
pnpm lint            # TypeScript and Svelte checks
pnpm build           # Build keymap-core, SPA, and Hono API
pnpm test:e2e        # Playwright browser smoke and WCAG/layout tests
pnpm test:e2e:prod   # Production SPA/API smoke tests
pnpm test:e2e:pages  # Static GitHub Pages workflow smoke tests
```

For full local setup, environment variables, and source-specific instructions, see [running-locally.md](../running-locally.md).
