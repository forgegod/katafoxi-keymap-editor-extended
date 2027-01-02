/** First-visit coach tour (demo only). English UI copy. */
import { KEEBART_ZMK_CONFIG_REPO } from './keebart-repo'

export const COACH_TOUR_STORAGE_KEY = 'coachTourDone'

export type CoachTourStepId =
  | 'click-key'
  | 'os-characters'
  | 'legend'
  | 'layer-eye'
  | 'language-eye'
  | 'host-selections'
  | 'os-overview'
  | 'macros'
  | 'behaviors'
  | 'displays'
  | 'scheme'
  | 'combos'
  | 'bring-own'

export type CoachTourStep = {
  id: CoachTourStepId
  title: string
  body: string
  keebartStarter?: string
  /** CSS selector(s) under #app-root / document. Array forms use union bounds. */
  selector: string | string[]
  /** Expand the host-legend strip so layer rows and eyes are visible. */
  expandLegend?: boolean
  /** Last step shows Paste / GitHub actions instead of Next. */
  finish?: boolean
}

export const COACH_TOUR_STEPS: CoachTourStep[] = [
  {
    id: 'click-key',
    title: 'Edit a key',
    body: 'Click a row on the highlighted key to edit what the firmware sends on that layer (ZMK binding).',
    selector: '[data-tour="legend-key"]'
  },
  {
    id: 'os-characters',
    title: 'Edit what the OS types',
    body: 'Click a key and choose OS Characters. Pick a symbol or adapt it from another language, then Apply.',
    selector: '[data-tour="legend-key"]'
  },
  {
    id: 'legend',
    title: 'Layers and languages',
    body: 'Open Manage layers & rules to reorder, duplicate, or adjust firmware layers and conditional rules.',
    selector: '[data-tour="legend-main"]',
    expandLegend: true
  },
  {
    id: 'layer-eye',
    title: 'Show or hide a layer',
    body: 'Use the eye next to a layer name to show or hide that layer on the keys. Layer 0 can switch between host glyphs and raw ZMK codes.',
    selector: '[data-tour="layer-eye"]',
    expandLegend: true
  },
  {
    id: 'language-eye',
    title: 'Show or hide a language',
    body: 'Use the eye next to a language flag to show or hide that language on the keys.',
    selector: '[data-tour="language-eye"]'
  },
  {
    id: 'host-selections',
    title: 'Host selections',
    body: "Pick your PC's OS layout profile per language so keycaps show what your OS types. Use + Lang to compare languages, Differences (2+ languages) to mark symbol changes, and Stack (3+ languages) for one row per language.",
    selector: ['.chrome-host .lane-label', '.chrome-host .lang-head', '.chrome-host .lang-menu', '.chrome-host .view-toggle']
  },
  {
    id: 'os-overview',
    title: 'OS overview & Export',
    body: 'Pairs saves language+profile sets (with optional OS tags). Status shows Ready (OS built-in) for standard profiles—with Windows still offering combined files when paired—or Custom (export for OS) when custom edits need exporting and installing. Export opens install guides with Linux (.symbols.txt), Windows (.klc), and macOS (.keylayout) files.',
    selector: ['.chrome-host .pairs', '.chrome-host .chrome-status', '.chrome-host .unicode-badge', '.chrome-host .host-export']
  },
  {
    id: 'macros',
    title: 'Macros',
    body: 'Open Inspector → Macros to build reusable key sequences—including Text to sequence—and assign them to keys or combos.',
    selector: '[data-tour="inspector-tool"]'
  },
  {
    id: 'behaviors',
    title: 'Behaviors',
    body: 'Open Inspector → Behaviors to create or tune shared ZMK definitions like hold-taps and mod-morphs for keys, combos, and encoders.',
    selector: '[data-tour="inspector-tool"]'
  },
  {
    id: 'displays',
    title: 'Displays',
    body: 'Open Displays to customize Sharp MiP or OLED screens, live-test typing and RGB overlays, enable key cycling, and export or stage .conf settings.',
    selector: '[data-tour="displays-tool"]'
  },
  {
    id: 'scheme',
    title: 'Scheme',
    body: 'Turn on Scheme beside the layer colors to see the full matrix with row and column numbers.',
    selector: '[data-tour="scheme-tool"]'
  },
  {
    id: 'combos',
    title: 'Combos',
    body: 'Open Inspector → Combos to edit multi-key chords on the board. Encoder boards also show Sensor bindings below the keys.',
    selector: '[data-tour="inspector-tool"]'
  },
  {
    id: 'bring-own',
    title: 'Bring your own keymap',
    body: 'Demo edits stay in this browser. Paste a .keymap from your firmware repo, or connect GitHub to commit.',
    keebartStarter: `Own a Keebart ZMK board? Fork ${KEEBART_ZMK_CONFIG_REPO} to save keymap and display changes, enable GitHub Actions in your fork to build firmware, then install the ZMKee GitHub App on it.`,
    selector: '.chrome-source .source-menu, .chrome-source',
    finish: true
  }
]

export function readCoachTourDone(): boolean {
  try {
    return localStorage.getItem(COACH_TOUR_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

export function writeCoachTourDone() {
  try {
    localStorage.setItem(COACH_TOUR_STORAGE_KEY, '1')
  } catch {
    /* private mode */
  }
}

export function clearCoachTourDone() {
  try {
    localStorage.removeItem(COACH_TOUR_STORAGE_KEY)
  } catch {
    /* private mode */
  }
}
