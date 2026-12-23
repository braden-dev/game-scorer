import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { copyFile } from 'node:fs/promises'
import { resolve } from 'node:path'

// GitHub Pages serves this from /<repo>/, so the deploy workflow sets
// BUILD_BASE. Locally and on Cloudflare Pages root, everything runs from '/'.
const base = process.env.BUILD_BASE || '/'
const deployTarget = process.env.DEPLOY_TARGET || 'github-pages'

function spaFallbackPlugin() {
  let outputDirectory
  return {
    name: 'scorebook-spa-fallback',
    configResolved(config) {
      outputDirectory = resolve(config.root, config.build.outDir)
    },
    async writeBundle() {
      if (deployTarget === 'cloudflare-pages') return
      if (!outputDirectory) throw new Error('Could not generate SPA fallback: output directory is unknown')
      await copyFile(resolve(outputDirectory, 'index.html'), resolve(outputDirectory, '404.html'))
    },
  }
}

export default defineConfig({
  base,
  server: { port: 5173, open: true },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/')) return 'vendor-react'
          if (id.includes('node_modules/@supabase/')) return 'vendor-supabase'
          if (id.includes('node_modules/motion/') || id.includes('node_modules/framer-motion/')) return 'vendor-motion'
          if (id.includes('node_modules/lucide-react/')) return 'vendor-icons'
          if (id.includes('node_modules/three/')) return 'vendor-three'
          return undefined
        },
      },
    },
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icons/apple-touch-icon.png', 'icons/favicon-32.png'],
      manifest: {
        name: 'Game Scorer',
        short_name: 'Scorer',
        description: 'Tabletop scorekeeper for Farkle, Dutch Blitz, 3-13, Yacht Dice, and Any Game — solo or live multiplayer.',
        theme_color: '#15110E',
        background_color: '#15110E',
        display: 'standalone',
        // Absolute, not '.' — iOS resolves a relative start_url against the
        // manifest's own location, which silently sends the installed app to
        // the wrong path. Safari also opens links in the browser rather than
        // the app when scope is left unset.
        start_url: base,
        scope: base,
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
          { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,svg,woff2,webmanifest}'],
        navigateFallbackDenylist: [/^\/v1\//, /^\/api\//],
        cleanupOutdatedCaches: true,
      },
    }),
    spaFallbackPlugin(),
  ],
})
