import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import {
  COACH_TOUR_STEPS,
  COACH_TOUR_STORAGE_KEY,
  clearCoachTourDone,
  readCoachTourDone,
  writeCoachTourDone
} from './coach-tour'

describe('coach-tour', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    localStorage.clear()
  })

  it('lists click, OS Characters, legend, eyes, and bring-own steps', () => {
    const ids = COACH_TOUR_STEPS.map(step => step.id)
    expect(ids).toEqual([
      'click-key',
      'os-characters',
      'legend',
      'layer-eye',
      'language-eye',
      'bring-own'
    ])
    expect(COACH_TOUR_STEPS.filter(step => step.expandLegend).map(s => s.id)).toEqual([
      'legend',
      'layer-eye'
    ])
    expect(COACH_TOUR_STEPS[4].selector).toBe('[data-tour="language-eye"]')
    expect(COACH_TOUR_STEPS[0].body).not.toMatch(/sample|table/)
    expect(COACH_TOUR_STEPS[2].body).toContain('Manage layers & rules')
    expect(COACH_TOUR_STEPS.at(-1)?.finish).toBe(true)
    expect(COACH_TOUR_STEPS.filter(step => step.keebartStarter).map(step => step.id)).toEqual(['bring-own'])
    expect(COACH_TOUR_STEPS.at(-1)?.keebartStarter).toBe(
      'Own a Keebart ZMK board? Fork zmkee/keebart-zmk-config to save keymap and display changes, enable GitHub Actions in your fork to build firmware, then install the ZMKee GitHub App on it.'
    )
  })

  it('persists done flag in localStorage', () => {
    expect(readCoachTourDone()).toBe(false)
    writeCoachTourDone()
    expect(localStorage.getItem(COACH_TOUR_STORAGE_KEY)).toBe('1')
    expect(readCoachTourDone()).toBe(true)
    clearCoachTourDone()
    expect(readCoachTourDone()).toBe(false)
  })
})
