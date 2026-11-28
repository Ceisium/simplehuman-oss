import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const file = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  test: { include: ["tests/**/*.test.ts"] },
  resolve: {
    alias: [
      { find: "server-only", replacement: file("./tests/helpers/server-only.ts") },
      { find: "next/image", replacement: file("./src/components/Image.tsx") },
      { find: "@/lib/auth-client", replacement: file("./src/lib/auth-client.ts") },
      { find: "@", replacement: file("./src/ui") },
    ],
  },
});
