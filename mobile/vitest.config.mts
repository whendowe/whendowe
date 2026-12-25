// SPDX-License-Identifier: AGPL-3.0-or-later
import { defineConfig } from "vitest/config";

// The app's own tests, on Node: what doesn't draw is kept free of React Native, so it runs here.
// What draws is run on the emulated phone (.github/workflows/mobile.yml).

// rrule's CommonJS build has names Node can't see; Vite takes its other one, as Metro can either.
const server = { deps: { inline: ["rrule"] } };

export default defineConfig({
  test: {
    projects: [
      { test: { name: "unit", include: ["tests/unit/**/*.test.ts"], server } },
      {
        test: {
          name: "property",
          include: ["tests/property/**/*.test.ts"],
          server,
          // As at the root: the budget is Hegel's (tests/property/budget.ts); this only catches a hang.
          testTimeout: process.env.SOAK === undefined ? 30_000 : 300_000,
        },
      },
    ],
  },
});
