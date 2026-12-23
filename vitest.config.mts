import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src"), "server-only": path.resolve(__dirname, "test/server-only-stub.ts") } },
  // One file at a time: the files share one test database, and the sync test drops and rebuilds it.
  test: { environment: "node", include: ["test/**/*.test.ts"], fileParallelism: false },
});
