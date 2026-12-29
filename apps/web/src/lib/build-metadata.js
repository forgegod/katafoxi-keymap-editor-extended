import { execFileSync } from 'node:child_process'
import { env } from 'node:process'

/** @param {...string} args */
function readGit(...args) {
  try {
    return execFileSync('git', args, {
      cwd: new URL('.', import.meta.url),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim()
  } catch {
    return ''
  }
}

// Build-time only. Cloudflare forwards these public values to Vite through Docker.
export function readBuildMetadata(overrides = env, git = readGit) {
  const sha =
    overrides.APP_COMMIT_SHA?.trim() ||
    overrides.CF_PAGES_COMMIT_SHA?.trim() ||
    overrides.GITHUB_SHA?.trim() ||
    git('rev-parse', 'HEAD')
  const date = overrides.APP_BUILD_DATE?.trim() || git('show', '-s', '--format=%cI', 'HEAD')
  const timestamp = Date.parse(date)

  return {
    APP_COMMIT_SHA: sha.slice(0, 7),
    APP_COMMIT_COUNT: overrides.APP_COMMIT_COUNT?.trim() || git('rev-list', '--count', 'HEAD'),
    APP_BUILD_DATE: Number.isFinite(timestamp) ? new Date(timestamp).toISOString().slice(0, 10) : ''
  }
}
