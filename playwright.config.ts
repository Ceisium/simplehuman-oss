import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests",
  testMatch: [
    "cloudflare-launch.spec.ts",
    "cloudflare-sign-in.spec.ts",
    "loading-speed.spec.ts",
    "email-images.spec.ts",
    "email-layout.spec.ts",
    "mail-body.spec.ts",
    "navigation.spec.ts",
    "email-images-private.spec.ts",
    "rate-resilience.spec.ts",
    "action-expiry.spec.ts",
    "react-mail.spec.ts",
    "shortcut-matrix.spec.ts",
    "privacy-calendar-ux.spec.ts",
  ],
  fullyParallel: false,
  workers: 1,
  timeout: 45000,
  expect: { timeout: 10000 },
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:3000",
    viewport: { width: 1536, height: 960 },
    headless: true,
    video: process.env.SIMPLEHUMAN_UX_REPORT
      ? { mode: "on", size: { width: 1120, height: 700 } }
      : "off",
    launchOptions: {
      slowMo: Number(process.env.SIMPLEHUMAN_QA_SLOW_MS || 0),
    },
  },
  outputDir: "test-results",
});
