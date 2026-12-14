import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  test: {
    // `node` by default, because most of this suite is pure arithmetic over pin
    // dimensions and needs no DOM. The few component tests opt in per file with
    // `// @vitest-environment jsdom` at the top, which keeps the DOM cost on the
    // files that actually render something.
    environment: "node",
    setupFiles: ["./vitest.setup.ts"],
    // `.tsx` as well as `.ts`: the component tests (keyboard order, the empty
    // search state) are `.test.tsx`. Playwright owns `tests/e2e`.
    //
    // **`scripts/` joined at M12.** The publish script's ladder builder and its
    // resumability logic are the only code in this project that can lose 20 000
    // objects or leave a row pointing at files that do not exist, and both are
    // testable with no AWS at all — `sharp` is a devDependency and present here,
    // so the tests run the real encoder rather than a mock of it.
    include: [
      "src/**/*.{test,spec}.{ts,tsx}",
      "scripts/**/*.{test,spec}.{ts,tsx}",
    ],
  },
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "src") },
  },
});
