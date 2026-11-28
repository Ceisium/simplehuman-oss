declare module "*.css";
// Build-time flags from astro.config.mjs (vite define).
interface ImportMeta {
  readonly env: { readonly SIMPLEHUMAN_DEMO_BUILD?: boolean; readonly SIMPLEHUMAN_DEV_HOSTS?: string; readonly [key: string]: unknown };
}
