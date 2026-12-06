import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@erp/shared": path.resolve(__dirname, "../../packages/shared/src/index.ts"),
      "@erp/db": path.resolve(__dirname, "../../packages/db/src/client.ts"),
    },
  },
  test: { environment: "node", testTimeout: 20000 },
});
