import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'icons/icon-192.svg', 'icons/icon-512.svg', 'robots.txt', 'sitemap.xml', 'push-sw.js'],
      manifest: {
        id: '/',
        name: 'ShopDesk Family Shop Management',
        short_name: 'ShopDesk',
        description: 'Monitor sales, cash shifts, stock and purchasing from anywhere.',
        theme_color: '#06264d',
        background_color: '#f4f7fb',
        display: 'standalone',
        display_override: ['standalone', 'minimal-ui'],
        launch_handler: { client_mode: 'focus-existing' },
        prefer_related_applications: false,
        orientation: 'any',
        start_url: '/',
        scope: '/',
        categories: ['business', 'finance', 'productivity'],
        shortcuts: [
          { name: 'New sale', short_name: 'Sell', url: '/?page=Point%20of%20Sale' },
          { name: 'Inventory', short_name: 'Stock', url: '/?page=Inventory' },
          { name: 'Reports', short_name: 'Reports', url: '/?page=Reports' },
        ],
        icons: [
          { src: '/icons/icon-192.svg', sizes: '192x192', type: 'image/svg+xml', purpose: 'any maskable' },
          { src: '/icons/icon-512.svg', sizes: '512x512', type: 'image/svg+xml', purpose: 'any maskable' },
        ],
      },
      workbox: {
        navigateFallback: '/index.html',
        inlineWorkboxRuntime: true,
        importScripts: ['push-sw.js'],
        globPatterns: ['**/*.{js,css,html,svg,woff2,webp,jpg,txt,xml}'],
      },
    }),
  ],
  server: { port: 5173 },
})
