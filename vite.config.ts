/// <reference types="vitest" />
import { defineConfig } from 'vitest/config'
import { loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'node:path'
import { VitePWA } from 'vite-plugin-pwa'
// @ts-ignore - type definitions might not match runtime exports
import { sentryVitePlugin } from '@sentry/vite-plugin'
import { visualizer } from 'rollup-plugin-visualizer'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return {
    define: {
      'import.meta.env.VITE_FIREBASE_API_KEY': JSON.stringify(env.VITE_FIREBASE_API_KEY),
      'import.meta.env.VITE_FIREBASE_AUTH_DOMAIN': JSON.stringify(env.VITE_FIREBASE_AUTH_DOMAIN),
      'import.meta.env.VITE_FIREBASE_PROJECT_ID': JSON.stringify(env.VITE_FIREBASE_PROJECT_ID),
      'import.meta.env.VITE_FIREBASE_STORAGE_BUCKET': JSON.stringify(env.VITE_FIREBASE_STORAGE_BUCKET),
      'import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID': JSON.stringify(env.VITE_FIREBASE_MESSAGING_SENDER_ID),
      'import.meta.env.VITE_FIREBASE_APP_ID': JSON.stringify(env.VITE_FIREBASE_APP_ID),
    },
    test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./vitest.setup.ts'],
    // Keep memory usage predictable on developer machines and CI runners.
    fileParallelism: false,
    maxWorkers: 2,
    exclude: [
      'node_modules',
      'dist',
      'tests/e2e/**',
      'tests/security/**',
      'tests/active-backend/delivery-e2e.test.ts',
      'tests/active-backend/firestore-rules.test.ts',
      'tests/active-backend/payroll-e2e.test.ts',
      'functions/**',
      '**/*.int.test.ts',
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      exclude: [
        'scripts/**',
        'src/main.tsx',
        'src/App.tsx',
        'src/vite-env.d.ts',
        'src/theme/**',
        'src/assets/**',
        'src/icons/**',
        'src/**/*.d.ts',
        'src/shared/services/business/paymentService.ts',
        'src/shared/services/business/analyticsService.ts',
        'src/shared/utils/**',
        'src/shared/lib/firebase.ts'
      ],
      thresholds: {
        statements: 70,
        // Branch & Function coverage thresholds tuned for V8 transpilation artifacts (e.g. async/await state machines and React hook callbacks).
        branches: 60,
        functions: 62,
        lines: 70
      }
    }
  },
  plugins: [
    react(), 
    tailwindcss(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'autoUpdate',
      injectRegister: null,
      injectManifest: {
        rollupFormat: 'iife',
        sourcemap: false,
        // Exclude massive vendor chunks and reports/charts from precache
        // These will load dynamically when the user actually visits those routes!
        globIgnores: [
          '**/node_modules/**/*',
          '**/vendor-charts-*.js',
          '**/vendor-reports-*.js',
          '**/html2canvas-*.js',
          '**/vendor-maps-*.js',
          '**/vendor-sentry-*.js',
          '**/jszip*.js',
          '**/purify*.js',
          '**/BusinessAnalyticsPage-*.js',
          '**/Admin*Page-*.js',
          '**/PayrollDashboardPage-*.js',
          '**/StaffManagementPage-*.js',
          '**/AuditLogsPage-*.js',
          '**/ProductionBoardPage-*.js',
          '**/SubscriptionWizardPage-*.js',
          '**/SubscriptionDetailsPage-*.js',
          '**/PaymentVerificationPage-*.js',
          '**/*.map',
          '**/favicon-preview.html',
          '**/bug_report/**/*',
        ],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
      },
      pwaAssets: {
        disabled: true,
        config: false,
      },
      devOptions: {
        enabled: true,
        type: 'module',
      },
      manifest: {
        id: '/',
        name: 'Mysuru Paakashale ERP',
        short_name: 'Paakashale',
        description: 'ERP for Mysuru Paakashale',
        start_url: '/',
        scope: '/',
        orientation: 'portrait-primary',
        categories: ['food', 'business', 'productivity'],
        theme_color: '#4A235A',
        background_color: '#fef1e8',
        display: 'standalone',
        display_override: ['window-controls-overlay', 'standalone', 'minimal-ui'],
        icons: [
          {
            src: '/pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: '/pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: '/pwa-maskable-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'maskable'
          },
          {
            src: '/pwa-maskable-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable'
          }
        ],
        shortcuts: [
          {
            name: 'Dashboard',
            short_name: 'Dashboard',
            description: 'Main operational overview and subscriptions',
            url: '/dashboard',
            icons: [{ src: '/pwa-192x192.png', sizes: '192x192' }]
          },
          {
            name: 'Kitchen Board',
            short_name: 'Kitchen',
            description: 'Production and kitchen orders',
            url: '/kitchen/production',
            icons: [{ src: '/pwa-192x192.png', sizes: '192x192' }]
          },
          {
            name: 'Delivery Operations',
            short_name: 'Deliveries',
            description: 'Delivery routes and dispatch',
            url: '/delivery',
            icons: [{ src: '/pwa-192x192.png', sizes: '192x192' }]
          }
        ]
      }
    }),
    ...(process.env.SENTRY_AUTH_TOKEN
      ? [
          sentryVitePlugin({
            org: process.env.SENTRY_ORG,
            project: process.env.SENTRY_PROJECT,
            authToken: process.env.SENTRY_AUTH_TOKEN,
            sourcemaps: {
              filesToDeleteAfterUpload: ['./dist/**/*.map'],
            },
            // Only upload source maps for production builds
            telemetry: false,
          }),
        ]
      : []),
    ...(process.env.ANALYZE === 'true'
      ? [
          visualizer({
            filename: 'bundle-stats.html',
            gzipSize: true,
            brotliSize: true,
          }),
        ]
      : []),
  ],
  resolve: {
    alias: {
      '@reduxjs/toolkit': path.resolve(__dirname, './node_modules/@reduxjs/toolkit/dist/redux-toolkit.legacy-esm.js'),
      '@hookform/resolvers/zod': path.resolve(__dirname, './node_modules/@hookform/resolvers/zod/dist/zod.js'),
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
  },
  build: {
    target: 'esnext',
    sourcemap: process.env.SENTRY_AUTH_TOKEN ? 'hidden' : false, // Generates hidden maps for Sentry upload without browser sourceMappingURL comment only when SENTRY_AUTH_TOKEN is present
    modulePreload: false, // Don't inject <link rel="modulepreload"> for lazy chunks
    // Split heavy, rarely-changed vendor code into its own chunks so route
    // navigations don't re-download it, and the main bundle stays lean.
    rollupOptions: {
      output: {
        manualChunks(id) {
          // Keep Vite and CommonJS runtime helpers in the main vendor-react chunk
          if (
            id.includes('vite/preload-helper') ||
            id.includes('commonjsHelpers')
          ) {
            return 'vendor-react';
          }

          // @sentry must be checked BEFORE react
          if (id.includes('@sentry')) return 'vendor-sentry';

          // React, ReactDOM, Scheduler, React Router, and React runtime shims
          if (
            id === 'react' ||
            id === 'react-dom' ||
            id === 'react-is' ||
            id === 'react/jsx-runtime' ||
            id === 'react/jsx-dev-runtime' ||
            id === 'scheduler' ||
            id === 'use-sync-external-store' ||
            id === 'react-router' ||
            id === 'react-router-dom' ||
            /[\\/](react|react-dom|react-is|react-router|react-router-dom|scheduler|use-sync-external-store)[\\/]/.test(id)
          ) {
            return 'vendor-react';
          }

          if (!id.includes('node_modules')) return undefined;
          
          // Core UI styling utilities used application-wide
          if (/[\\/](clsx|tailwind-merge|class-variance-authority)[\\/]/.test(id)) {
            return 'vendor-ui';
          }
          
          if (/[\\/](leaflet|react-leaflet)[\\/]/.test(id)) return 'vendor-maps';
          if (/[\\/](jspdf|jspdf-autotable|fast-png|pako|fflate|iobuffer)[\\/]/.test(id)) return 'vendor-reports';
          
          // Surgical vendor chunks
          if (/[\\/](firebase|@firebase)[\\/]/.test(id)) return 'vendor-firebase';
          if (/[\\/]lucide-react[\\/]/.test(id)) return 'vendor-icons';
          if (/[\\/]@tanstack[\\/]react-query[\\/]/.test(id)) return 'vendor-query';
          if (/[\\/](react-hook-form|@hookform[\\/]resolvers)[\\/]/.test(id)) return 'vendor-forms';
          if (/[\\/]@babel[\\/]runtime[\\/]/.test(id)) return 'vendor-helpers';
          
          return undefined;
        },
      },
    },
  },
  }
})
