import { defineConfig, triggers } from 'cf/config';

// The project site at simplehuman.cc: static files only, no Worker code.
export default defineConfig(({ mode }) => ({
  accountId: process.env.CLOUDFLARE_ACCOUNT_ID,
  worker: {
    name: 'simplehuman-site',
    compatibilityDate: '2026-10-30',
    workersDev: false,
    previewUrls: false,
    assets: { htmlHandling: 'auto-trailing-slash', notFoundHandling: '404-page' },
    triggers: mode === 'production' ? [triggers.fetch({ pattern: 'simplehuman.cc/*', zone: 'simplehuman.cc' })] : [],
  },
}));
