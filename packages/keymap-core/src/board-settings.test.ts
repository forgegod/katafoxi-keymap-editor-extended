import { expect, it } from 'vitest'
import { boardReport, boardState, planBoardPatch, validateBoardPatch } from './board-settings.js'

it('changes only the last live setting and keeps mixed endings and comments', () => {
  const text = '# hello\r\nCONFIG_ZMK_STUDIO=y\nCONFIG_ZMK_IDLE_TIMEOUT=1\rCONFIG_ZMK_IDLE_TIMEOUT = 30 # note'
  const patch = { CONFIG_ZMK_IDLE_TIMEOUT: 60, CONFIG_ZMK_KEYBOARD_NAME: 'A #2' }
  const { content } = planBoardPatch(text, patch)
  expect(content).toBe(text.replace('30', '60') + '\r\nCONFIG_ZMK_KEYBOARD_NAME="A #2"')
  expect(planBoardPatch(content, patch).diff).toEqual([])
})

it('rejects invalid patches and inactive dependencies', () => {
  for (const patch of [null, {}, [], { CONFIG_ZMK_SLEEP: 1 }, { CONFIG_ZMK_KEYBOARD_NAME: 'A"\nCONFIG_FOO=y' },
    { CONFIG_ZMK_KEYBOARD_NAME: 'x'.repeat(17) }, { CONFIG_ZMK_RGB_UNDERGLOW_BRT_STEP: 101 },
    { CONFIG_ZMK_BACKLIGHT_BRT_STEP: 0 }, { CONFIG_ZMK_MACRO_DEFAULT_TAP_MS: 1.5 }]) {
    expect(() => validateBoardPatch(patch)).toThrow()
  }
  expect(() => planBoardPatch('', { CONFIG_ZMK_IDLE_SLEEP_TIMEOUT: 50000 })).toThrow(/sleep/)
  expect(() => planBoardPatch('CONFIG_ZMK_SLEEP=y', { CONFIG_ZMK_IDLE_SLEEP_TIMEOUT: 1 })).toThrow(/idle/)
  expect(planBoardPatch('CONFIG_ZMK_SLEEP=y\nCONFIG_ZMK_IDLE_SLEEP_TIMEOUT=50000',
    { CONFIG_ZMK_SLEEP: false }).content).toBe('CONFIG_ZMK_SLEEP=n\n# CONFIG_ZMK_IDLE_SLEEP_TIMEOUT=50000')
})

it('checks all targets, configured brightness and animation conflicts', () => {
  const rgb = 'CONFIG_ZMK_RGB_UNDERGLOW=y'
  const step = { CONFIG_ZMK_RGB_UNDERGLOW_BRT_STEP: 0 }
  expect(planBoardPatch('', step, [rgb]).content).toContain('BRT_STEP=0')
  expect(() => planBoardPatch('', step, [rgb, ''])).toThrow(/RGB/)
  const start = { CONFIG_ZMK_RGB_UNDERGLOW_BRT_START: 60 }
  expect(() => planBoardPatch(rgb, start, ['CONFIG_ZMK_RGB_UNDERGLOW_BRT_MAX=30'])).toThrow(/range/)
  expect(() => planBoardPatch(rgb, start, [], { brightness: 70 })).toThrow(/conflicts/)
})

it('requires power-off support where explicitly disabled and accepts valid dependencies', () => {
  expect(() => planBoardPatch('CONFIG_HAS_POWEROFF=n', { CONFIG_ZMK_SLEEP: true })).toThrow(/power-off/)
  const conf = ['CONFIG_ZMK_DISPLAY=y', 'CONFIG_ZMK_BACKLIGHT=y', 'CONFIG_USB_DEVICE_STACK=y'].join('\n')
  const result = planBoardPatch(conf, {
    CONFIG_ZMK_SLEEP: true, CONFIG_ZMK_IDLE_TIMEOUT: 15000, CONFIG_ZMK_IDLE_SLEEP_TIMEOUT: 15000,
    CONFIG_ZMK_DISPLAY_BLANK_ON_IDLE: true, CONFIG_ZMK_BACKLIGHT_AUTO_OFF_USB: true,
    CONFIG_ZMK_MACRO_DEFAULT_TAP_MS: 8, CONFIG_ZMK_MACRO_DEFAULT_WAIT_MS: 13,
    CONFIG_ZMK_COMBO_MAX_PRESSED_COMBOS: 5, CONFIG_ZMK_BEHAVIORS_QUEUE_SIZE: 120
  })
  expect(result.diff).toHaveLength(9)
  expect(result.content).toContain('CONFIG_ZMK_IDLE_SLEEP_TIMEOUT=15000')
})

it('measures BLE names in UTF-8 bytes', () => {
  expect(() => validateBoardPatch({ CONFIG_ZMK_KEYBOARD_NAME: 'Клавиатура Софле' })).toThrow(/16 UTF-8 bytes/)
  expect(validateBoardPatch({ CONFIG_ZMK_KEYBOARD_NAME: 'é'.repeat(8) })).toBeDefined()
})

it('only requires USB for RGB auto-off when USB is explicitly disabled', () => {
  const rgb = 'CONFIG_ZMK_RGB_UNDERGLOW=y'
  const patch = { CONFIG_ZMK_RGB_UNDERGLOW_AUTO_OFF_USB: true }
  expect(planBoardPatch(rgb, patch).content).toContain('AUTO_OFF_USB=y')
  for (const disabled of ['CONFIG_USB_DEVICE_STACK=n', 'CONFIG_ZMK_USB=n']) {
    expect(() => planBoardPatch(rgb, patch, [disabled])).toThrow(/USB/)
    expect(planBoardPatch('CONFIG_ZMK_BACKLIGHT=y', { CONFIG_ZMK_BACKLIGHT_AUTO_OFF_USB: true }, [disabled])
      .content).toContain('AUTO_OFF_USB=y')
  }
})

it('ignores empty assignments and allows overriding the SSD1306 blanking default', () => {
  const conf = 'CONFIG_ZMK_DISPLAY=y\nCONFIG_SSD1306=y\nCONFIG_ZMK_IDLE_TIMEOUT= # empty'
  const initial = boardState(boardReport(conf))
  expect(initial.values.CONFIG_ZMK_IDLE_TIMEOUT).toBe(30000)
  expect(initial.blankingDeclared).toBe(false)
  expect(initial.values.CONFIG_ZMK_DISPLAY_BLANK_ON_IDLE).toBe(true)
  const { content } = planBoardPatch(conf, { CONFIG_ZMK_DISPLAY_BLANK_ON_IDLE: false })
  expect(boardState(boardReport(content)).values.CONFIG_ZMK_DISPLAY_BLANK_ON_IDLE).toBe(false)
})

it('leaves existing sleep conflicts alone for unrelated patches', () => {
  const conf = 'CONFIG_ZMK_SLEEP=y\nCONFIG_ZMK_IDLE_SLEEP_TIMEOUT=200'
  expect(planBoardPatch(conf, { CONFIG_ZMK_MACRO_DEFAULT_WAIT_MS: 8 }).diff).toHaveLength(1)
  expect(() => planBoardPatch(conf, { CONFIG_ZMK_IDLE_TIMEOUT: 500 })).toThrow(/Sleep timeout/)
})
