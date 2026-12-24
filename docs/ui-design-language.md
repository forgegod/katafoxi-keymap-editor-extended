# Editor design language

## Authority and reference sources

These are contributor and AI-agent rules for maintaining the existing editor, not a claim that every current surface already complies. Implementation progress belongs to the owning CHG; CAPs describe tested runtime behavior.

Use these source references together:

- `apps/web/src/app.css` — semantic colors, both themes, typography, chrome height and overlay stack.
- `apps/web/src/lib/components/ComboPanel.svelte` — compact panel, header, property groups, fields and action hierarchy.
- `apps/web/src/lib/components/Combo.css` — dense secondary button treatment.
- `apps/web/src/lib/components/Common/Button.svelte` — reusable ordinary actions, semantic variants, hover, disabled and keyboard-focus states.
- `apps/web/src/lib/components/Common/Modal.svelte` — dialog semantics, focus trap, Escape, focus return and portal placement.

The source selector is `.combo-panel`, with the accessible name `Combos`. Never depend on generated `svelte-*` class suffixes: they are build artifacts, not design identifiers.

## Theme, color and meaning

- Use semantic custom properties from `app.css`; do not introduce feature-local hex palettes, literal white/black surfaces or a separate dark-only theme. Add a shared role only when an existing role cannot express the meaning, and define it for both themes.
- Use `--surface` for the ordinary editor shell, `--surface-sunken` for inset controls/groups, `--border` and the softer border roles for boundaries, and `--text` / `--text-muted` for primary and supporting copy. Use shade-based `color-mix` for subtle washes so they invert with the theme.
- Use `--accent` for ordinary interaction, focus and selected-state emphasis. Solid green means ready firmware publication or selected-key state, not generic Save/Apply inside a staged dialog. Host-install readiness uses the existing green wash. Destructive actions use danger tokens; warnings use `--warn*`, not a new feature color or an undefined `--warning` role.
- Preserve documented domain-specific exceptions. CAP-002 explicitly makes Filesystem Grant write access red; this permission warning is not an ordinary neutral action to recolor during an unrelated cleanup. Host decode/install surfaces retain their warm `--paper*` family. Code previews may use existing code tokens, not a new palette.
- Never copy a fallback color or missing state from an older component merely because that component is a visual reference. The shared tokens and semantic contracts take precedence.
- Sharp MiP previews represent a reflective display. Use the local `--mip-bg`, `--mip-fg`, `--mip-grid`, and bezel tokens for the display face. Keep the light reflective face and dark ink in either app theme. The firmware polarity control swaps the face and ink. Surrounding captions, cards and controls use app theme tokens.
- In dark mode, use dark `--on-accent` ink over solid accent and ready publish fills. The `publish` variant with `.ready` uses `--ok` at rest and `--ok-strong` on hover. Use `--layer-ink-0` through `--layer-ink-3` for layer label text against the rendered layer wash. These combinations must reach 4.5:1 for ordinary text. Large text, required non-text UI indicators and keyboard focus rings must reach 3:1 against adjacent surfaces.

## Typography and density

- Inherit the application font for controls; native button/input typography must not introduce a second UI font. Keep monospace for source, bindings and other code content, not ordinary action labels.
- Use the shared chrome scale: `--font-xs` 11px, `--font-sm` 12px, `--font-md` 13px, `--font-lg` 15px and `--font-xl` 18px. `--font-icon` is 16px. Keycap/decode glyph content is a separate contract; do not resize it as chrome.
- Keep computed text size at or above 11px (`--font-xs`) in chrome, badges and cards. Decorative SVG pixel art uses the display artwork's own scale.
- Use compact hierarchy: a short named header, restrained supporting copy, grouped settings, then local actions. Avoid browser-default heading/paragraph margins and oversized feature-local headings.
- Keep ordinary toolbar buttons at `--chrome-h` (30px). Combos' existing 22px buttons and 20px quiet variant are known pre-existing WCAG target-size debt outside the current visual gate. Define and test any new compact shared treatment explicitly.
- Keep interactive targets, including new compact controls, at least 24×24 CSS px under the editor's WCAG 2.2 AA target-size floor (2.5.8). Measure the actual hit area, including an associated label when it activates a native checkbox or radio. A 24px visual row needs an equally large interactive area.

## Panels, fields and spacing

- Follow the Combos hierarchy, not its exact sidebar dimensions. Its shell uses an 8px radius, 8px/10px padding, a 6px content gap and a subtle 1px shade border; its inset property group uses a 6px radius, 7px/8px padding and a sunken wash. Dialogs may be wider and use their existing modal elevation; do not force them into a 16rem sidebar.
- Group related fields in compact sections. Use layout `gap` for consistent spacing rather than accumulating per-button margins. The reference action gap is 4px and the header gap is 8px; keep the same restrained density when wrapping.
- Style text/number inputs, selects and textareas intentionally: inherited typography, token-based foreground/background, a 1px border, a small radius, consistent padding and a visible focus state. Keep native checkbox/select semantics; do not replace them with inaccessible decorative elements.
- Use `box-sizing: border-box`, shrinkable children and wrapping action rows. At narrow widths, stack or wrap fields and labels without clipping actions. Preserve source text with wrapping or a bounded preview scroller, never silent truncation.
- Keep dialogs inside the viewport with one owning main vertical scroll region. A bounded source preview may scroll independently. Preserve the existing 1280×720 and 360×640 containment contract; hiding overflow is not a fix for unreachable controls.

## Buttons and interaction states

- Use `Common/Button.svelte` for ordinary chrome and dialog actions. Choose its existing `outline`, `accent`, `accentOutline`, `danger`, `publish`, `softReady` or `icon` variant by meaning. A staged confirmation may be accent; it must not impersonate publication.
- A raw semantic `<button>` is allowed for a specialized board/chip/drag control or an established dense control, but it needs an explicit shared or local styling contract. A class name, a margin-only rule, or a user-agent default is not a styling contract. Do not restyle every button globally or reuse a feature-specific `.combo-btn` class in unrelated features.
- If ordinary actions require a compact size, extend the existing shared primitive with an explicit size contract rather than copying its CSS into each feature. That extension is implementation work, not an API that already exists.
- Cover resting, hover, `:focus-visible`, disabled and selected/pressed states where relevant. Preserve a visible keyboard-focus outline; the shared reference is 2px `--accent` with 1px offset. Disabled controls must remain visibly distinct and genuinely disabled, not just faded clickable text.
- Keep destructive labels and disabled/refusal reasons understandable without color. Preserve accessible names, explicit button types, form semantics, shortcut hints, focus return and existing staged Apply/Cancel boundaries. Styling never grants source ownership or bypasses a guard.
- Do not target Svelte hash classes or rely on a parent's scoped selector reaching into a child component. Check how shared-component classes and sidecar styles actually reach the rendered element.

## Required workflow for future UI changes

1. Read this contract and `AGENTS.md`. Identify the closest established reference and existing primitive before adding styles.
2. Review every state changed by the feature, not just its toolbar launcher: empty/list, form, invocation, source preview, validation/read-only and disabled/busy states as applicable.
3. Verify rendered computed typography, surfaces, borders, semantic variants, focus and disabled treatment in both light and dark themes. A raw-button count, a class assertion or happy-dom alone cannot prove styling. Compare equivalent roles; compact controls need not equal toolbar dimensions.
4. Exercise keyboard activation, Tab focus, Escape and focus return, and check desktop/narrow wrapping and scroll reachability with real browser tests. Preserve existing transaction/source-preservation tests.
5. Capture and inspect representative rendered application states in both themes. Do not call an uninspected screenshot visually approved. Name the bounded state/viewport coverage rather than claiming an all-screen audit.
6. For material surface changes, update behavior/style evidence and inspect affected states in the same implementation slice.
7. Run the affected web tests, lint, and browser gates. Keep CSS sidecars split; follow the root Vite HMR rule rather than inlining a stylesheet to mask a cache failure.

## Visual and accessibility gate

Run `pnpm exec playwright test e2e/visual-wcag-gate.spec.ts`. The gate covers the ZMKee toolbar, folded and unfolded Layer panel, Symbol difference marks, Display combinations and its pinned staging feedback, Sensor bindings, and the KeyEditor Consumer selection. It checks light and dark at 1280×720 and 360×640 using a bundled demo and a synthetic local fixture. External browser requests are blocked.

Playwright checks computed text and UI contrast, authored focus outlines, font and target size, ARIA references and states, horizontal fit of the page and owning containers, fixed dialog bounds, and pinned footer reachability. Viewport captures use reduced motion and are saved under the ignored `test-results/visual-wcag-gate/` directory for visual review. Future changes must supply focused browser evidence for the surfaces they touch.
