import { DEMO_CATALOG } from './demo/catalog'
import type { KeyboardSelectionSource } from './editor.svelte.js'
import type { ColorScheme } from './theme'

export const BUG_REPORT_TEMPLATE = 'bug_report.yml'
export const FEATURE_REQUEST_TEMPLATE = 'feature_request.yml'
export const FEEDBACK_ENV_FIELD_ID = 'environment'

const issueUrl = 'https://github.com/zmkee/katafoxi-keymap-editor-extended/issues/new'
const sourceLabels: Record<KeyboardSelectionSource, string> = {
  demo: 'Start',
  clipboard: 'Clipboard',
  usb: 'USB',
  filesystem: 'Filesystem',
  github: 'GitHub',
  local: 'Local'
}

interface FeedbackContext {
  source: KeyboardSelectionSource | null
  boardId?: string
  releaseLabel: string
  theme: ColorScheme
  width: number
  height: number
}

export function buildFeedbackIssueUrl(kind: 'bug' | 'feature', context: FeedbackContext): string {
  const { source, boardId, releaseLabel, theme, width, height } = context
  const board = source === 'demo' && DEMO_CATALOG.some(entry => entry.id === boardId)
    ? boardId
    : 'custom'
  const diagnostics = [
    source && `Source: ${sourceLabels[source]}`,
    `Board: ${board}`,
    `Theme: ${theme}`,
    `Viewport: ${width}x${height}`
  ].filter(Boolean).join('\n')
  const url = new URL(issueUrl)
  url.searchParams.set('template', kind === 'bug' ? BUG_REPORT_TEMPLATE : FEATURE_REQUEST_TEMPLATE)
  // Only the optional build label is unbounded. Drop it whole rather than slicing encoded text.
  if (releaseLabel) {
    url.searchParams.set(FEEDBACK_ENV_FIELD_ID, `ZMKee: ${releaseLabel}\n${diagnostics}`)
    if (url.href.length <= 1800) return url.href
  }
  url.searchParams.set(FEEDBACK_ENV_FIELD_ID, diagnostics)
  return url.href
}
