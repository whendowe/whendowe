// SPDX-License-Identifier: AGPL-3.0-or-later
import { defineConfig } from "vitest/config";

// Four projects, one gate (DESIGN.md §9): unit + property (Hegel) + contract run
// under plain Node (Hegel's native core cannot run inside workerd); the workers
// project runs the same contract suite against real D1 bindings in workerd.
export default defineConfig({
  test: {
    // Coverage gate: collected by the Node-side projects (`npm run check` passes
    // --coverage); thresholds fail the gate if coverage drops. Ratchet-only: raise
    // them as milestones land, never lower (AGENTS.md: don't weaken the verifier).
    coverage: {
      provider: "v8",
      include: ["src/**"],
      exclude: [
        // Workerd-only driver: exercised by the workers project, which cannot
        // emit v8 coverage (no coverage hooks inside workerd).
        "src/db/d1.ts",
        // Drizzle codegen input: its behavior ships as generated SQL, covered
        // by the contract suite on both drivers.
        "src/db/schema.ts",
      ],
      reporter: ["text", "lcov"],
      thresholds: {
        // Fourteen CI runs on 2026-12-31 measured statements 96.58-96.59, branches
        // 91.51-91.54, functions 98.17-98.18 and lines 98.22-98.23: the floors sit just
        // under them, as the page scripts' do (tests/browser/coverage.ts).
        statements: 96,
        branches: 91,
        functions: 97.5,
        lines: 97.5,
      },
    },
    projects: [
      {
        test: { name: "unit", include: ["tests/unit/**/*.test.ts"] },
      },
      {
        test: {
          name: "property",
          include: ["tests/property/**/*.test.ts"],
          // Gate vs soak (DESIGN.md §9). `npm run soak` sets SOAK=1, which raises
          // Hegel's budget to 5000 cases (tests/property/budget.ts). Neither mode
          // could previously finish inside vitest's 5s default:
          //
          //   soak  — the DST wall-clock property needs ~85s at 5000 cases, so it
          //           was killed mid-run. The nightly had therefore never once
          //           passed since it was written: a timeout, not a property
          //           violation, 60 nights running.
          //   gate  — at the gate budget the same property measures 996ms on a CI
          //           runner but 4.5–5.8s on slow hardware once v8 coverage
          //           instrumentation and parallel projects are in play. Observed
          //           locally: 5784ms fail, then 4984ms pass with 16ms to spare.
          //           A verifier that fails at random on the machine you actually
          //           develop on is one you learn to ignore.
          //
          // Neither number loosens the verifier. The case BUDGET — what the
          // properties actually explore — is untouched in both modes, and a
          // timeout is a hang-detector, not an assertion. 30s still catches a
          // genuine runaway at gate budget (30x the CI measurement) while leaving
          // slow hardware ~5x headroom.
          testTimeout: process.env.SOAK === undefined ? 30_000 : 300_000,
        },
      },
      {
        test: { name: "contract", include: ["tests/contract/**/*.test.ts"] },
      },
      "./vitest.workers.config.ts",
    ],
  },
});
