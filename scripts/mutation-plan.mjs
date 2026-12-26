// SPDX-License-Identifier: AGPL-3.0-or-later
// A StrykerJS reporter for the nightly (scripts/mutation-night.ts): writes how many mutants
// each file has before any is tested, so a run that is stopped can say what it didn't reach.
import { mkdirSync, writeFileSync } from "node:fs";
import { relative } from "node:path";

class MutationPlanReporter {
  onMutationTestingPlanReady({ mutantPlans }) {
    const files = {};
    let reused = 0;
    for (const { plan, mutant } of mutantPlans) {
      const file = relative(process.cwd(), mutant.fileName);
      files[file] = (files[file] ?? 0) + 1;
      if (plan === "EarlyResult") reused++;
    }
    mkdirSync("reports/night", { recursive: true });
    writeFileSync("reports/night/plan.json", JSON.stringify({ files, reused }));
  }
}

export const strykerPlugins = [
  { kind: "Reporter", name: "mutation-plan", injectableClass: MutationPlanReporter },
];
