import { hostLayoutFromKeysyms, type HostLayout } from './host-layout.js'
import { glyphToKeysym } from './xkb-keysyms.js'

// US and German input sources, by physical position. Each tuple is base,
// Shift, Option, Shift+Option. Dead levels are marked separately below.
// Position reference: VS Code keyboardLayouts/{en,de}.darwin.ts (Microsoft, MIT).
// https://github.com/microsoft/vscode/tree/main/src/vs/workbench/services/keybinding/browser/keyboardLayouts
const rows = [
  ['A', 'aAåÅ', 'aAåÅ'], ['B', 'bB∫ı', 'bB∫‹'], ['C', 'cCçÇ', 'cCçÇ'],
  ['D', 'dD∂Î', 'dD∂™'], ['E', 'eE´´', 'eE€‰'], ['F', 'fFƒÏ', 'fFƒÏ'],
  ['G', 'gG©˝', 'gG©Ì'], ['H', 'hH˙Ó', 'hHªÓ'], ['I', 'iIˆˆ', 'iI⁄Û'],
  ['J', 'jJ∆Ô', 'jJºı'], ['K', 'kK˚', 'kK∆ˆ'], ['L', 'lL¬Ò', 'lL@ﬂ'],
  ['M', 'mMµÂ', 'mMµ˘'], ['N', 'nN˜˜', 'nN~›'], ['O', 'oOøØ', 'oOøØ'],
  ['P', 'pPπ∏', 'pPπ∏'], ['Q', 'qQœŒ', 'qQ«»'], ['R', 'rR®‰', 'rR®¸'],
  ['S', 'sSßÍ', 'sS‚Í'], ['T', 'tT†ˇ', 'tT†˝'], ['U', 'uU¨¨', 'uU¨Á'],
  ['V', 'vV√◊', 'vV√◊'], ['W', 'wW∑„', 'wW∑„'], ['X', 'xX≈˛', 'xX≈Ù'],
  ['Y', 'yY¥Á', 'zZΩˇ'], ['Z', 'zZΩ¸', 'yY¥‡'],
  ['N1', '1!¡⁄', '1!¡¬'], ['N2', '2@™€', '2"“”'], ['N3', '3#£‹', '3§¶#'],
  ['N4', '4$¢›', '4$¢£'], ['N5', '5%∞ﬁ', '5%[ﬁ'], ['N6', '6^§ﬂ', '6&]^'],
  ['N7', '7&¶‡', '7/|\\'], ['N8', '8*•°', '8({˜'], ['N9', '9(ª·', '9)}·'],
  ['N0', '0)º‚', '0=≠¯'], ['MINUS', '-_–—', 'ß?¿˙'], ['EQUAL', '=+≠±', "´`'˚"],
  ['LBKT', '[{“”', 'üÜ•°'], ['RBKT', ']}‘’', '+*±'], ['BSLH', '\\|«»', "#'‘’"],
  ['SEMI', ';:…Ú', 'öÖœŒ'], ['SQT', "'\"æÆ", 'äÄæÆ'], ['GRAVE', '`~``', '^°„“'],
  ['COMMA', ',<≤¯', ',;∞˛'], ['DOT', '.>≥˘', '.:…÷'], ['SLASH', '/?÷¿', '-_–—'],
  ['NON_US_BSLH', '§±§±', '<>≤≥'], ['SPACE', '  \u00a0\u00a0', '  \u00a0\u00a0']
]

const dead: Record<string, string> = {
  'en:E:2': 'dead_acute', 'en:I:2': 'dead_circumflex', 'en:GRAVE:2': 'dead_grave',
  'en:N:2': 'dead_tilde', 'en:U:2': 'dead_diaeresis',
  'de:GRAVE:0': 'dead_circumflex', 'de:EQUAL:0': 'dead_acute', 'de:EQUAL:1': 'dead_grave',
  'de:N:2': 'dead_tilde', 'de:U:2': 'dead_diaeresis', 'de:N6:3': 'dead_circumflex'
}

export function macOsSystemLayout(id: string, language: string): HostLayout {
  const entries = rows.map(([zmk, us, german]) => {
    const levels = [...(language === 'de' ? german : us)].map((glyph, index) => {
      const result = glyphToKeysym(glyph)
      if (!result.ok) throw new Error('Invalid macOS profile glyph')
      return dead[`${language}:${zmk}:${index}`] ?? result.keysym
    })
    return [zmk, levels] as const
  })
  return hostLayoutFromKeysyms(id, [...entries, ['ENTER', Array(4).fill('Return')]])
}
