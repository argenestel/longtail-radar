import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import { nodePolyfills } from 'vite-plugin-node-polyfills'
import { fileURLToPath } from 'node:url'

const shim = fileURLToPath(new URL('./src/shims/anchor-default.ts', import.meta.url))

/** Route only @arcium-hq/client's import of @anchor-lang/core through the default-export shim. */
function anchorDefaultForArcium(): Plugin {
  return {
    name: 'anchor-default-for-arcium',
    enforce: 'pre',
    resolveId(id, importer) {
      if (id === '@anchor-lang/core' && importer && importer.includes('@arcium-hq')) return shim
      return null
    },
  }
}

function socialImageUrls(siteUrl?: string): Plugin {
  return {
    name: 'social-image-urls',
    apply: 'build',
    transformIndexHtml(html) {
      if (!siteUrl?.trim()) return html
      const origin = new URL(siteUrl).origin
      if (!/^https?:\/\//.test(origin)) throw new Error('VITE_SITE_URL must be an HTTP(S) origin')
      const image = `${origin}/og-image.png`.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')
      return html.replaceAll('content="/og-image.png"', () => `content="${image}"`)
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), ['VITE_CLUSTER', 'VITE_SITE_URL', 'SHROUD_API'])
  const isDevnet = (env.VITE_CLUSTER || 'devnet') === 'devnet'
  return {
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
        // Keep the engine's notification calls intact without shipping Mantine.
        '@mantine/notifications': fileURLToPath(new URL('./src/notifications.tsx', import.meta.url)),
      },
    },
    plugins: [anchorDefaultForArcium(), socialImageUrls(env.VITE_SITE_URL), react(), nodePolyfills({ include: ['buffer', 'crypto', 'stream', 'util', 'events', 'vm'], globals: { Buffer: true, process: true } })],
    optimizeDeps: { exclude: ['@arcium-hq/client'] },
    server: isDevnet ? { proxy: { '/api': { target: env.SHROUD_API || 'https://shroud-api.tail1be00b.ts.net', changeOrigin: true } } } : undefined,
  }
})
