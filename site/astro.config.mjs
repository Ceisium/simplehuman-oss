import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';

// Static project site. Packages come from the repository root.
export default defineConfig({
  output: 'static',
  adapter: cloudflare({ imageService: 'passthrough' }),
  session: false,
  devToolbar: { enabled: false },
});
