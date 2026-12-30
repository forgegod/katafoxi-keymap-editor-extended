import { describe, expect, it } from 'vitest'
import { DEMO_CATALOG } from './demo/catalog'
import {
  KEEBART_ZMK_CONFIG_CLONE_CMD,
  KEEBART_ZMK_CONFIG_FORK_URL,
  KEEBART_ZMK_CONFIG_REPO,
  KEEBART_ZMK_CONFIG_URL
} from './keebart-repo'

describe('Keebart firmware repository', () => {
  it('uses the canonical GitHub repository for forks and HTTPS clones', () => {
    expect(KEEBART_ZMK_CONFIG_REPO).toBe('zmkee/keebart-zmk-config')
    expect(KEEBART_ZMK_CONFIG_URL).toBe('https://github.com/zmkee/keebart-zmk-config')
    expect(KEEBART_ZMK_CONFIG_FORK_URL).toBe('https://github.com/zmkee/keebart-zmk-config/fork')
    expect(KEEBART_ZMK_CONFIG_CLONE_CMD).toBe('git clone https://github.com/zmkee/keebart-zmk-config.git')
  })

  it('matches every Keebart ZMK template', () => {
    const templates = DEMO_CATALOG.filter(({ hardware }) =>
      hardware?.brand === 'keebart' && hardware.firmware === 'zmk'
    )
    expect(templates.length).toBeGreaterThan(0)
    for (const template of templates) {
      expect(template.repoUrl, template.id).toBe(KEEBART_ZMK_CONFIG_URL)
    }
  })
})
