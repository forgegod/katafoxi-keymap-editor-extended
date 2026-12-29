import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig } from 'vite'
import fs from 'node:fs'
import path from 'node:path'
import { readBuildMetadata } from './src/lib/build-metadata.js'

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

const metadata = readBuildMetadata()
const apiProxy = process.env.API_PROXY || 'http://127.0.0.1:8080'
const vitePort = Number(process.env.VITE_PORT || 5173)

export default defineConfig({
  plugins: [svelte()],
  define: {
    __APP_VERSION__: JSON.stringify(readAppVersion()),
    __APP_COMMIT_SHA__: JSON.stringify(metadata.APP_COMMIT_SHA),
    __APP_COMMIT_COUNT__: JSON.stringify(metadata.APP_COMMIT_COUNT),
    __APP_BUILD_DATE__: JSON.stringify(metadata.APP_BUILD_DATE)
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
