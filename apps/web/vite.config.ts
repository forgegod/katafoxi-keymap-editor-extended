import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig } from 'vite'
import { execSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const repoRoot = path.resolve(__dirname, '../..')
const coreSrc = path.resolve(repoRoot, 'packages/keymap-core/src/index.ts')

function readAppVersion(): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(repoRoot, 'package.json'), 'utf8')) as {
      version?: string
    }
    return typeof pkg.version === 'string' ? pkg.version : ''
  } catch {
    return ''
  }
}

function readCommitSha(): string {
  const envSha = process.env.CF_PAGES_COMMIT_SHA || process.env.GITHUB_SHA || ''
  if (envSha) return envSha.slice(0, 7)
  try {
    return execSync('git rev-parse --short HEAD', {
      cwd: repoRoot,
      stdio: ['ignore', 'pipe', 'ignore']
    })
      .toString()
      .trim()
  } catch {
    return ''
  }
}

const apiProxy = process.env.API_PROXY || 'http://127.0.0.1:8080'
const vitePort = Number(process.env.VITE_PORT || 5173)

export default defineConfig({
  plugins: [svelte()],
  define: {
    __APP_VERSION__: JSON.stringify(readAppVersion()),
    __APP_COMMIT_SHA__: JSON.stringify(readCommitSha())
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
      // Resolve core to its sources so edits under packages/keymap-core/src
      // apply without a rebuild. apps/api keeps using dist.
      '@keymap-editor/keymap-core': coreSrc
    }
  },
  server: {
    host: '127.0.0.1',
    port: vitePort,
    strictPort: Boolean(process.env.VITE_PORT),
    proxy: {
      '/health': apiProxy,
      '/layout': apiProxy,
      '/keymap': apiProxy,
      '/github': apiProxy
    }
  }
})
