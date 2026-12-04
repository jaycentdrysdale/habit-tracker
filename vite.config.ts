import { defineConfig, loadEnv, type Plugin, type ViteDevServer } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { readFileSync } from 'node:fs'

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }

/**
 * Runs the API (server/router.ts) inside the Vite dev server, so `npm run dev`
 * serves both the app and /api/* without needing the Vercel CLI. On Vercel the
 * same router runs as the serverless function in api/index.ts.
 */
function localApi(): Plugin {
  return {
    name: 'streakly-local-api',
    configureServer(server: ViteDevServer) {
      server.middlewares.use(async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
        if (!req.url?.startsWith('/api/')) return next()
        try {
          const { handle } = await server.ssrLoadModule('/server/router.ts')
          await handle(req, res)
        } catch (err) {
          server.ssrFixStacktrace(err as Error)
          console.error(err)
          res.statusCode = 500
          res.end(JSON.stringify({ error: 'Local API failed to load. See the terminal.' }))
        }
      })
    },
    // `npm run preview` (the production build) gets the same API, loaded through tsx.
    configurePreviewServer(server) {
      let router: Promise<{ handle: (req: IncomingMessage, res: ServerResponse) => Promise<void> }> | null = null
      server.middlewares.use(async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
        if (!req.url?.startsWith('/api/')) return next()
        router ??= import('tsx/esm/api').then(({ tsImport }) => tsImport('./server/router.ts', import.meta.url))
        await (await router).handle(req, res)
      })
    },
  }
}

export default defineConfig(({ mode }) => {
  // Make .env / .env.local values (SQL_CONNECTION_STRING, VAPID keys…) visible to the local API.
  Object.assign(process.env, { ...loadEnv(mode, process.cwd(), ''), ...process.env })
  // The local dev/preview servers are never "production" for the API (see server/config.ts).
  process.env.STREAKLY_LOCAL = '1'

  return {
    // Shown on the About page; bump "version" in package.json when you release.
    define: { __APP_VERSION__: JSON.stringify(version) },
    plugins: [
      react(),
      localApi(),
      // Offline support: caches the app shell, styles and fonts so the
      // home-screen app opens without a connection. New versions install
      // themselves in the background and apply on the next launch.
      VitePWA({
        registerType: 'autoUpdate',
        injectRegister: 'script-defer',
        manifest: false, // we ship our own public/manifest.webmanifest
        workbox: {
          globPatterns: ['**/*.{html,js,css,woff2,png,svg,jpg,webp,webmanifest}'],
          // iPhone startup pictures: iOS fetches the one it needs when the app is added to the home screen.
          globIgnores: ['splash/**'],
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/api\//], // never answer API calls with the cached page
          cleanupOutdatedCaches: true,
          // A new version takes over as soon as it's installed (src/lib/appUpdates.ts then
          // reloads the page once). Without these it waits until every tab is closed.
          skipWaiting: true,
          clientsClaim: true,
          importScripts: ['push-sw.js'], // push notification handlers (public/push-sw.js)
        },
      }),
    ],
    server: { port: 5173, open: true },
  }
})
