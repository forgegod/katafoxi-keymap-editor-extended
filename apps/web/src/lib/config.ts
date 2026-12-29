function parseBoolean(val: string | undefined | null): boolean {
  return !!val && ['1', 'on', 'yes', 'true'].includes(val.toString().toLowerCase())
}

export const apiBaseUrl = import.meta.env.VITE_API_BASE_URL || ''
export const githubAppName = import.meta.env.VITE_GITHUB_APP_NAME || ''
export const enableGitHub = parseBoolean(import.meta.env.VITE_ENABLE_GITHUB)
export const enableLocal = parseBoolean(import.meta.env.VITE_ENABLE_LOCAL)

const baseVersion = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : ''
const commitCount = typeof __APP_COMMIT_COUNT__ !== 'undefined' ? __APP_COMMIT_COUNT__ : ''
const buildDate = typeof __APP_BUILD_DATE__ !== 'undefined' ? __APP_BUILD_DATE__ : ''

const countSeparator = baseVersion.includes('-') || baseVersion.includes('+') ? '.' : '+'
export const appVersion =
  baseVersion && commitCount ? `${baseVersion}${countSeparator}${commitCount}` : baseVersion
export const appCommitSha = typeof __APP_COMMIT_SHA__ !== 'undefined' ? __APP_COMMIT_SHA__ : ''

const versionLabel = appVersion ? `v${appVersion}${buildDate ? ` (${buildDate})` : ''}` : ''
export const releaseLabel = [versionLabel, appCommitSha].filter(Boolean).join(' · ')
