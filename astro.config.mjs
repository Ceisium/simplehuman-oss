import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';
import { workerCompatibleSource } from './build/worker-compat.mjs';
import { fileURLToPath } from 'node:url';
const file = (path) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  output: 'server',
  adapter: cloudflare({ imageService: 'passthrough' }),
  integrations: [react({ include: ['**/*.tsx'] })],
  session: false,
  devToolbar: { enabled: false },
  // Extra dev hostnames (for example a private tailnet name), comma separated.
  server: { host: '127.0.0.1', port: 3000, ...(process.env.SIMPLEHUMAN_DEV_HOSTS ? { allowedHosts: process.env.SIMPLEHUMAN_DEV_HOSTS.split(',') } : {}) },
  vite: {
    define: {
      'import.meta.env.SIMPLEHUMAN_DEV_HOSTS': JSON.stringify(process.env.SIMPLEHUMAN_DEV_HOSTS || ''),
      // A private demo build (local or tailnet only). Never set for a real deploy.
      'import.meta.env.SIMPLEHUMAN_DEMO_BUILD': JSON.stringify(process.env.SIMPLEHUMAN_DEMO_BUILD === '1'),
    },
    ssr: { noExternal: ['email-reply-parser'] },
    optimizeDeps: { exclude: ['email-reply-parser'] },
    plugins: [tailwindcss(), {name:'simplehuman-worker-compat',enforce:'pre',transform(source,id){const code=workerCompatibleSource(id,source);return code===null?null:{code,map:null};}}],
    resolve: {
      alias: [
        { find: /^email-reply-parser$/, replacement: file('./src/vendor/email-reply-parser/emailreplyparser.js') },
        { find: /^css-tree$/, replacement: file('./node_modules/css-tree/dist/csstree.esm.js') },
        { find: 'next/image', replacement: file('./src/components/Image.tsx') },
        { find: '@/lib/auth-client', replacement: file('./src/lib/auth-client.ts') },
        { find: '@', replacement: file('./src/ui') },
      ],
      dedupe: ['react', 'react-dom'],
    },
  },
});
