import { HOST_LAYOUT_KEY_IDS } from './host-key-id.js'
import { parseKeycodeOsSupport } from './keycode-os.js'
import type { KeycodeDef, NormalizedKeycode } from './types.js'

function shortestAlias(aliases: string[]): string {
  return [...aliases].sort((a, b) => a.length - b.length)[0].replace(/^KC_/, '')
}

/** Normalize raw ZMK keycode catalog for the editor UI. */
export function normalizeZmkKeycodes(keycodes: KeycodeDef[]): NormalizedKeycode[] {
  const fnPattern = /^(.+?)\((code)\)$/

  return keycodes.reduce<NormalizedKeycode[]>((acc, keycode) => {
    const { description, context, symbol, faIcon } = keycode
    const os = parseKeycodeOsSupport(keycode.os)
    const aliases = keycode.names.filter(name => !name.match(fnPattern))
    const fnCode = keycode.names.map(name => name.match(fnPattern)).find(v => !!v)
    const base = {
      aliases,
      description,
      context,
      faIcon,
      ...(os ? { os } : {}),
      symbol: symbol || shortestAlias(aliases),
      params: [] as string[]
    }

    for (const code of aliases) {
      acc.push({
        ...base,
        code,
        isModifier: !!fnCode
      })
    }

    if (fnCode) {
      acc.push({
        ...base,
        code: fnCode[1],
        params: fnCode[2].split(','),
        isModifier: false
      })
    }

    return acc
  }, [])
}

export function getBehaviourParams(
  parsedParams: Array<{ value?: string | number }>,
  behaviour: { code?: string; params?: unknown[]; commands?: Array<{ code: string; additionalParams?: unknown[] }> } | undefined
): unknown[] {
  // Unknown external behaviors have no schema; retain their existing arguments
  // as raw values instead of treating them as parameterless bindings.
  if (!behaviour) return parsedParams.map(() => 'raw')
  const firstParsedParam = parsedParams?.[0] ?? {}
  // A UC_* macro expands to both binding cells in firmware. Keep its single
  // source token opaque instead of appending an empty second parameter.
  if (behaviour.code === '&uc' && parsedParams.length === 1 &&
    /^UC_/.test(String(firstParsedParam.value))) return ['raw']
  const commands = Object.fromEntries((behaviour.commands ?? []).map(c => [c.code, c]))
  const firstValue = (firstParsedParam as { value?: string }).value
  return [
    ...(behaviour.params ?? []),
    ...(behaviour.params?.[0] === 'command'
      ? (commands[String(firstValue)]?.additionalParams ?? [])
      : [])
  ]
}

// HID usage IDs from ZMK dt-bindings/zmk/{keys,hid_usage}.h, using editor
// catalog spellings. Host keys below share the canonical compose identities.
const studioUsages = new Map<number, string>(
  HOST_LAYOUT_KEY_IDS.map(key => [0x070000 + key.hid, key.zmk])
)
const keyUsages: Record<number, string> = {
  0x29: 'ESC', 0x2a: 'BSPC', 0x2b: 'TAB', 0x32: 'NON_US_HASH', 0x3a: 'F1', 0x3b: 'F2', 0x3c: 'F3',
  0x3d: 'F4', 0x3e: 'F5', 0x3f: 'F6', 0x40: 'F7', 0x41: 'F8', 0x42: 'F9', 0x43: 'F10', 0x44: 'F11',
  0x45: 'F12', 0x46: 'PSCRN', 0x47: 'SLCK', 0x48: 'PAUSE_BREAK', 0x49: 'INS', 0x4a: 'HOME', 0x4b: 'PG_UP',
  0x4c: 'DEL', 0x4d: 'END', 0x4e: 'PG_DN', 0x4f: 'RIGHT', 0x50: 'LEFT', 0x51: 'DOWN', 0x52: 'UP',
  0x53: 'KP_NUM', 0x54: 'KP_SLASH', 0x55: 'KP_MULTIPLY', 0x56: 'KP_MINUS', 0x57: 'KP_PLUS',
  0x58: 'KP_ENTER', 0x59: 'KP_N1', 0x5a: 'KP_N2', 0x5b: 'KP_N3', 0x5c: 'KP_N4', 0x5d: 'KP_N5',
  0x5e: 'KP_N6', 0x5f: 'KP_N7', 0x60: 'KP_N8', 0x61: 'KP_N9', 0x62: 'KP_N0', 0x63: 'KP_DOT',
  0x65: 'K_APP', 0x66: 'K_PWR', 0x67: 'KP_EQUAL', 0x68: 'F13', 0x69: 'F14', 0x6a: 'F15', 0x6b: 'F16',
  0x6c: 'F17', 0x6d: 'F18', 0x6e: 'F19', 0x6f: 'F20', 0x70: 'F21', 0x71: 'F22', 0x72: 'F23', 0x73: 'F24',
  0x74: 'K_EXEC', 0x75: 'K_HELP', 0x76: 'K_MENU', 0x77: 'K_SELECT', 0x78: 'K_STOP', 0x79: 'K_REDO',
  0x7a: 'K_UNDO', 0x7b: 'K_CUT', 0x7c: 'K_COPY', 0x7d: 'K_PASTE', 0x7e: 'K_FIND', 0x7f: 'K_MUTE',
  0x80: 'K_VOL_UP', 0x81: 'K_VOL_DN', 0x82: 'LCAPS', 0x83: 'LNLCK', 0x84: 'LSLCK', 0x85: 'KP_COMMA',
  0x86: 'KP_EQUAL_AS400', 0x87: 'INT1', 0x88: 'INT2', 0x89: 'INT3', 0x8a: 'INT4', 0x8b: 'INT5',
  0x8c: 'INT6', 0x8d: 'INT7', 0x8e: 'INT8', 0x8f: 'INT9', 0x90: 'LANG1', 0x91: 'LANG2', 0x92: 'LANG3',
  0x93: 'LANG4', 0x94: 'LANG5', 0x95: 'LANG6', 0x96: 'LANG7', 0x97: 'LANG8', 0x98: 'LANG9',
  0x99: 'ALT_ERASE', 0x9a: 'SYSREQ', 0x9b: 'K_CANCEL', 0x9c: 'CLEAR', 0x9d: 'PRIOR', 0x9e: 'RET2',
  0x9f: 'SEPARATOR', 0xa0: 'OUT', 0xa1: 'OPER', 0xa2: 'CLEAR_AGAIN', 0xa3: 'CRSEL', 0xa4: 'EXSEL',
  0xb6: 'KP_LPAR', 0xb7: 'KP_RPAR', 0xd8: 'KP_CLEAR',
  // Use consistent ZMK spellings for standalone modifiers, including host aliases.
  0xe0: 'LCTRL', 0xe1: 'LSHFT', 0xe2: 'LALT', 0xe3: 'LGUI',
  0xe4: 'RCTRL', 0xe5: 'RSHFT', 0xe6: 'RALT', 0xe7: 'RGUI',
  0xe8: 'K_PP', 0xe9: 'K_STOP2', 0xea: 'K_PREV', 0xeb: 'K_NEXT', 0xec: 'K_EJECT',
  0xed: 'K_VOL_UP2', 0xee: 'K_VOL_DN2', 0xef: 'K_MUTE2', 0xf0: 'K_WWW', 0xf1: 'K_BACK', 0xf2: 'K_FORWARD',
  0xf3: 'K_STOP3', 0xf4: 'K_FIND2', 0xf5: 'K_SCROLL_UP', 0xf6: 'K_SCROLL_DOWN', 0xf7: 'K_EDIT',
  0xf8: 'K_SLEEP', 0xf9: 'K_LOCK', 0xfa: 'K_REFRESH', 0xfb: 'K_CALC'
}
for (const [id, code] of Object.entries(keyUsages)) studioUsages.set(0x070000 + Number(id), code)

const consumerUsages: Record<number, string> = {
  0x30: 'C_PWR', 0x31: 'C_RESET', 0x32: 'C_SLEEP', 0x34: 'C_SLEEP_MODE', 0x40: 'C_MENU',
  0x41: 'C_MENU_PICK', 0x42: 'C_MENU_UP', 0x43: 'C_MENU_DOWN', 0x44: 'C_MENU_LEFT', 0x45: 'C_MENU_RIGHT',
  0x46: 'C_MENU_ESC', 0x47: 'C_MENU_INC', 0x48: 'C_MENU_DEC', 0x60: 'C_DATA_ON_SCREEN',
  0x61: 'C_CAPTIONS', 0x65: 'C_SNAPSHOT', 0x67: 'C_PIP', 0x69: 'C_RED', 0x6a: 'C_GREEN', 0x6b: 'C_BLUE',
  0x6c: 'C_YELLOW', 0x6d: 'C_ASPECT', 0x6f: 'C_BRI_UP', 0x70: 'C_BRI_DN', 0x72: 'C_BKLT_TOG',
  0x73: 'C_BRI_MIN', 0x74: 'C_BRI_MAX', 0x75: 'C_BRI_AUTO', 0x82: 'C_MODE_STEP', 0x83: 'C_CHAN_LAST',
  0x88: 'C_MEDIA_COMPUTER', 0x89: 'C_MEDIA_TV', 0x8a: 'C_MEDIA_WWW', 0x8b: 'C_MEDIA_DVD',
  0x8c: 'C_MEDIA_PHONE', 0x8d: 'C_MEDIA_GUIDE', 0x8e: 'C_MEDIA_VIDEOPHONE', 0x8f: 'C_MEDIA_GAMES',
  0x90: 'C_MEDIA_MESSAGES', 0x91: 'C_MEDIA_CD', 0x92: 'C_MEDIA_VCR', 0x93: 'C_MEDIA_TUNER',
  0x94: 'C_QUIT', 0x95: 'C_HELP', 0x96: 'C_MEDIA_TAPE', 0x97: 'C_MEDIA_CABLE', 0x98: 'C_MEDIA_SATELLITE',
  0x9a: 'C_MEDIA_HOME', 0x9c: 'C_CHAN_INC', 0x9d: 'C_CHAN_DEC', 0xa0: 'C_MEDIA_VCR_PLUS', 0xb0: 'C_PLAY',
  0xb1: 'C_PAUSE', 0xb2: 'C_REC', 0xb3: 'C_FF', 0xb4: 'C_RW', 0xb5: 'C_NEXT', 0xb6: 'C_PREV',
  0xb7: 'C_STOP', 0xb8: 'C_EJECT', 0xb9: 'C_SHUFFLE', 0xbc: 'C_REPEAT', 0xbf: 'C_SLOW2',
  0xcc: 'C_STOP_EJECT', 0xcd: 'C_PLAY_PAUSE', 0xcf: 'C_VOICE_COMMAND', 0xe2: 'C_MUTE',
  0xe5: 'C_BASS_BOOST', 0xe9: 'C_VOL_UP', 0xea: 'C_VOL_DN', 0xf5: 'C_SLOW', 0x173: 'C_ALT_AUDIO_INC',
  0x183: 'C_AL_CCC', 0x184: 'C_AL_WORD', 0x185: 'C_AL_TEXT_EDITOR', 0x186: 'C_AL_SHEET',
  0x187: 'C_AL_GRAPHICS_EDITOR', 0x188: 'C_AL_PRESENTATION', 0x189: 'C_AL_DB', 0x18a: 'C_AL_MAIL',
  0x18b: 'C_AL_NEWS', 0x18c: 'C_AL_VOICEMAIL', 0x18d: 'C_AL_CONTACTS', 0x18e: 'C_AL_CAL',
  0x18f: 'C_AL_TASK_MANAGER', 0x190: 'C_AL_JOURNAL', 0x191: 'C_AL_FINANCE', 0x192: 'C_AL_CALC',
  0x193: 'C_AL_AV_CAPTURE_PLAYBACK', 0x194: 'C_AL_MY_COMPUTER', 0x196: 'C_AL_WWW', 0x199: 'C_AL_CHAT',
  0x19c: 'C_AL_LOGOFF', 0x19e: 'C_AL_LOCK', 0x19f: 'C_AL_CONTROL_PANEL', 0x1a2: 'C_AL_SELECT_TASK',
  0x1a3: 'C_AL_NEXT_TASK', 0x1a4: 'C_AL_PREV_TASK', 0x1a6: 'C_AL_HELP', 0x1a7: 'C_AL_DOCS',
  0x1ab: 'C_AL_SPELL', 0x1ae: 'C_AL_KEYBOARD_LAYOUT', 0x1b1: 'C_AL_SCREEN_SAVER', 0x1b4: 'C_AL_FILES',
  0x1b6: 'C_AL_IMAGES', 0x1b7: 'C_AL_AUDIO', 0x1b8: 'C_AL_MOVIES', 0x1bc: 'C_AL_IM', 0x1bd: 'C_AL_TIPS',
  0x201: 'C_AC_NEW', 0x202: 'C_AC_OPEN', 0x203: 'C_AC_CLOSE', 0x204: 'C_AC_EXIT', 0x207: 'C_AC_SAVE',
  0x208: 'C_AC_PRINT', 0x209: 'C_AC_PROPS', 0x21a: 'C_AC_UNDO', 0x21b: 'C_AC_COPY', 0x21c: 'C_AC_CUT',
  0x21d: 'C_AC_PASTE', 0x21f: 'C_AC_FIND', 0x221: 'C_AC_SEARCH', 0x222: 'C_AC_GOTO', 0x223: 'C_AC_HOME',
  0x224: 'C_AC_BACK', 0x225: 'C_AC_FORWARD', 0x226: 'C_AC_STOP', 0x227: 'C_AC_REFRESH',
  0x22a: 'C_AC_BOOKMARKS', 0x22d: 'C_AC_ZOOM_IN', 0x22e: 'C_AC_ZOOM_OUT', 0x22f: 'C_AC_ZOOM',
  0x232: 'C_AC_VIEW_TOGGLE', 0x233: 'C_AC_SCROLL_UP', 0x234: 'C_AC_SCROLL_DOWN', 0x23d: 'C_AC_EDIT',
  0x25f: 'C_AC_CANCEL', 0x269: 'C_AC_INS', 0x26a: 'C_AC_DEL', 0x279: 'C_AC_REDO', 0x289: 'C_AC_REPLY',
  0x28b: 'C_AC_FORWARD_MAIL', 0x28c: 'C_AC_SEND', 0x29f: 'C_AC_DESKTOP_SHOW_ALL_WINDOWS',
  0x2c7: 'C_KBIA_PREV', 0x2c8: 'C_KBIA_NEXT', 0x2c9: 'C_KBIA_PREV_GRP', 0x2ca: 'C_KBIA_NEXT_GRP',
  0x2cb: 'C_KBIA_ACCEPT', 0x2cc: 'C_KBIA_CANCEL'
}
for (const [id, code] of Object.entries(consumerUsages)) studioUsages.set(0x0c0000 + Number(id), code)

export const STUDIO_KEYCODES = Array.from(studioUsages, ([usage, code]) => ({ usage, code }))
  .sort((a, b) => a.usage - b.usage)

export const STUDIO_MODIFIERS = ['LC', 'LS', 'LA', 'LG', 'RC', 'RS', 'RA', 'RG'] as const

export function decodeStudioHid(value: number) {
  const usage = value & 0xffffff
  const mask = value >>> 24
  const code = studioUsages.get(usage)
  const modifiers = STUDIO_MODIFIERS.filter((_, bit) => mask & (1 << bit))
  const label = modifiers.reduceRight<string>((key, mod) => `${mod}(${key})`, code ?? `0x${usage.toString(16)}`)
  return { usage, page: usage >>> 16, id: usage & 0xffff, code, modifiers, label }
}

export function encodeStudioHid(usage: number, modifiers: readonly string[]): number {
  const mask = STUDIO_MODIFIERS.reduce((bits, mod, bit) =>
    modifiers.includes(mod) ? bits | (1 << bit) : bits, 0)
  return ((mask << 24) | (usage & 0xffffff)) >>> 0
}
