import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEMO_CATALOG } from './demo/catalog'
import {
  BUG_REPORT_TEMPLATE,
  FEATURE_REQUEST_TEMPLATE,
  FEEDBACK_ENV_FIELD_ID,
  buildFeedbackIssueUrl
} from './feedback-links'

const repository = 'https://github.com/zmkee/katafoxi-keymap-editor-extended'
const context = {
  source: 'demo',
  boardId: DEMO_CATALOG[0].id,
  releaseLabel: 'v2.2.0+123 · abc1234',
  theme: 'dark',
  width: 360,
  height: 640
} as const

function readTemplate(file: string) {
  return readFileSync(resolve(import.meta.dirname, '../../../../.github/ISSUE_TEMPLATE', file), 'utf8')
}

describe('GitHub feedback forms', () => {
  it.each([
    ['bug', BUG_REPORT_TEMPLATE, 'bug', ['summary', 'steps', 'expected', FEEDBACK_ENV_FIELD_ID, 'notes']],
    ['feature', FEATURE_REQUEST_TEMPLATE, 'enhancement', ['problem', 'proposal', 'hardware', FEEDBACK_ENV_FIELD_ID]]
  ] as const)('prefills the editable environment in the %s form', (kind, template, label, fields) => {
    const url = new URL(buildFeedbackIssueUrl(kind, context))
    expect(url.origin + url.pathname).toBe(repository + '/issues/new')
    expect([...url.searchParams.keys()]).toEqual(['template', 'environment'])
    expect(url.searchParams.get('template')).toBe(template)
    expect(url.searchParams.get('environment')).toBe([
      'ZMKee: v2.2.0+123 · abc1234',
      'Source: Start',
      `Board: ${context.boardId}`,
      'Theme: dark',
      'Viewport: 360x640'
    ].join('\n'))

    const yaml = readTemplate(template)
    expect(yaml).toContain(`labels: ["${label}"]`)
    expect(Array.from(yaml.matchAll(/^\s*id:\s*([a-z0-9_-]+)/gm), m => m[1])).toEqual(fields)
    expect(Array.from(yaml.matchAll(/^\s*- type:\s*(\w+)/gm), m => m[1]))
      .toEqual(fields.map(() => expect.stringMatching(/^(input|textarea)$/)))
  })

  it('keeps blank issues and a repository contact link', () => {
    const config = readTemplate('config.yml')
    expect(config).toContain('blank_issues_enabled: true')
    expect(config).toContain(`url: ${repository}`)
  })
})

describe('feedback privacy', () => {
  it('omits the source line and hides the board when no source is loaded', () => {
    const url = new URL(buildFeedbackIssueUrl('bug', { ...context, source: null }))
    expect(url.searchParams.get('environment')).toBe(
      'ZMKee: v2.2.0+123 · abc1234\nBoard: custom\nTheme: dark\nViewport: 360x640'
    )
  })

  it.each([
    ['clipboard', 'Clipboard'],
    ['usb', 'USB'],
    ['filesystem', 'Filesystem'],
    ['github', 'GitHub'],
    ['local', 'Local']
  ] as const)('reports only safe diagnostics for %s even with a known board ID', (source, label) => {
    const privateContext = {
      ...context,
      source,
      releaseLabel: '',
      github: { repository: 'private/repo', branch: 'secret-branch' },
      filename: '/home/user/work.keymap',
      token: 'gho_secret',
      keymap: 'bindings = <&kp A>;',
      hostLayout: 'private layout'
    }
    const url = new URL(buildFeedbackIssueUrl('bug', privateContext))
    expect([...url.searchParams.entries()]).toEqual([
      ['template', 'bug_report.yml'],
      ['environment', `Source: ${label}\nBoard: custom\nTheme: dark\nViewport: 360x640`]
    ])
  })

  it.each([undefined, 'private/board.keymap', context.boardId + '&token=secret'])(
    'rejects unlisted demo ID %s',
    boardId => {
      const url = new URL(buildFeedbackIssueUrl('feature', { ...context, boardId }))
      expect(url.searchParams.get('environment')?.split('\n')[2]).toBe('Board: custom')
    }
  )

  it('keeps the encoded URL within budget without breaking the environment field', () => {
    const url = buildFeedbackIssueUrl('feature', { ...context, releaseLabel: '·'.repeat(500) })
    expect(url.length).toBeLessThanOrEqual(1800)
    expect(new URL(url).searchParams.get('environment')).toBe(
      `Source: Start\nBoard: ${context.boardId}\nTheme: dark\nViewport: 360x640`
    )
  })
})
