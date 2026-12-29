import { afterEach, describe, expect, it, vi } from 'vitest'
import { readBuildMetadata } from './build-metadata.js'

describe('web release', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('identifies a preview build by commit count, UTC date and short SHA', async () => {
    vi.stubGlobal('__APP_VERSION__', '2.2.0-preview')
    vi.stubGlobal('__APP_COMMIT_COUNT__', '123')
    vi.stubGlobal('__APP_BUILD_DATE__', '2026-12-29')
    vi.stubGlobal('__APP_COMMIT_SHA__', 'abc1234')

    const { appVersion, appCommitSha, releaseLabel } = await import('./config')
    expect(appVersion).toBe('2.2.0-preview.123')
    expect(appCommitSha).toBe('abc1234')
    expect(releaseLabel).toBe('v2.2.0-preview.123 (2026-12-29) · abc1234')
  })

  it('uses build metadata for stable versions without a prerelease suffix', async () => {
    vi.stubGlobal('__APP_VERSION__', '2.2.0')
    vi.stubGlobal('__APP_COMMIT_COUNT__', '123')
    expect((await import('./config')).releaseLabel).toBe('v2.2.0+123')
  })

  it('falls back to the package version without Git metadata', async () => {
    vi.stubGlobal('__APP_VERSION__', '2.2.0-preview')
    const { appVersion, appCommitSha, releaseLabel } = await import('./config')
    expect(appVersion).toBe('2.2.0-preview')
    expect(appCommitSha).toBe('')
    expect(releaseLabel).toBe('v2.2.0-preview')
  })

  it('omits empty fields while retaining the legacy SHA label', async () => {
    vi.stubGlobal('__APP_VERSION__', '2.2.0')
    vi.stubGlobal('__APP_COMMIT_COUNT__', '')
    vi.stubGlobal('__APP_BUILD_DATE__', '')
    vi.stubGlobal('__APP_COMMIT_SHA__', 'abc1234')
    expect((await import('./config')).releaseLabel).toBe('v2.2.0 · abc1234')
  })

  it('has no label when build constants are undefined', async () => {
    expect((await import('./config')).releaseLabel).toBe('')
  })
})

describe('build metadata', () => {
  it('prefers explicit build arguments over CI and checkout metadata', () => {
    const metadata = readBuildMetadata({
      APP_COMMIT_SHA: ' abc123456789 ',
      APP_COMMIT_COUNT: ' 456 ',
      APP_BUILD_DATE: ' 2026-12-29 ',
      CF_PAGES_COMMIT_SHA: '1111111',
      GITHUB_SHA: '2222222'
    })
    expect(metadata).toEqual({
      APP_COMMIT_SHA: 'abc1234',
      APP_COMMIT_COUNT: '456',
      APP_BUILD_DATE: '2026-12-29'
    })
  })

  it('falls back to the checkout for blank fields and converts the commit time to UTC', () => {
    const git = (command: string) => {
      if (command === 'rev-parse') return 'fedcba987654'
      if (command === 'rev-list') return '321'
      return '2026-12-29T01:30:00+02:00'
    }
    expect(readBuildMetadata({ APP_COMMIT_COUNT: ' ' }, git)).toEqual({
      APP_COMMIT_SHA: 'fedcba9',
      APP_COMMIT_COUNT: '321',
      APP_BUILD_DATE: '2026-12-28'
    })
  })

  it('retains the Pages and GitHub SHA fallbacks when Git is unavailable', () => {
    const noGit = () => ''
    const ci = { CF_PAGES_COMMIT_SHA: '1111111122', GITHUB_SHA: '2222222233' }
    expect(readBuildMetadata(ci, noGit).APP_COMMIT_SHA).toBe('1111111')
    expect(readBuildMetadata({ ...ci, CF_PAGES_COMMIT_SHA: ' ' }, noGit)).toEqual({
      APP_COMMIT_SHA: '2222222',
      APP_COMMIT_COUNT: '',
      APP_BUILD_DATE: ''
    })
  })

  it('keeps individual Docker overrides when the other fields are unavailable', () => {
    expect(readBuildMetadata({ APP_COMMIT_COUNT: '42' }, () => '')).toEqual({
      APP_COMMIT_SHA: '',
      APP_COMMIT_COUNT: '42',
      APP_BUILD_DATE: ''
    })
  })
})
