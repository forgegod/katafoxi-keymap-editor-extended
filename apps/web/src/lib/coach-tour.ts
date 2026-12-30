/** First-visit coach tour (demo only). English UI copy. */
import { KEEBART_ZMK_CONFIG_REPO } from './keebart-repo'

export const COACH_TOUR_STORAGE_KEY = 'coachTourDone'

export type CoachTourStepId =
  | 'click-key'
  | 'os-characters'
  | 'legend'
  | 'layer-eye'
  | 'language-eye'
  | 'bring-own'

export type CoachTourStep = {
  id: CoachTourStepId
  title: string
  body: string
  keebartStarter?: string
  /** CSS selector under #app-root / document. */
  selector: string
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
    body: 'Open Manage layers & rules to change firmware layers and their priority. Choose languages and profiles in Host to see what your computer types.',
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
    body: 'Use the eye next to a language flag to show or hide that language on the keys. Add another language with + Lang.',
    selector: '[data-tour="language-eye"]'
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
