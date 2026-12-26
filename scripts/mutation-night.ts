// SPDX-License-Identifier: AGPL-3.0-or-later
// The nightly mutation tests (.github/workflows/soak.yml), so that every night adds to the last.
//
//   tsx scripts/mutation-night.ts run <part>/<parts> <minutes>
//   tsx scripts/mutation-night.ts summary <parts> <folder of the parts' artifacts>
//
// `run` tests one part of src/. It starts from that part's results of an earlier night, kept as an
// artifact (GitHub drops caches when the repo's 10 GB are full, which a busy day does), and at the
// time limit asks Stryker to stop. Stryker then saves what it has (its handler for SIGTERM), and
// the next night tests only the rest and what changed. `summary` makes one report of the parts.
import { execFileSync, spawn } from "node:child_process";
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { z } from "zod";
import {
  Artifacts,
  merged,
  Outcome,
  onlyPart,
  type Part,
  Plan,
  partOf,
  Report,
  runToStartFrom,
  summary,
} from "./mutation-report.js";

/** What a part leaves for the next night and for the summary; the workflow uploads it. */
const NIGHT = "reports/night";
const STATE = "state.json";
/** How long Stryker may take to save once asked to stop. */
const GRACE_MINUTES = 5;

const readJson = (path: string): unknown => JSON.parse(readFileSync(path, "utf8"));
const gh = (...args: string[]) =>
  execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });

function env(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === "") throw new Error(`${name} is not set`);
  return value;
}

/** An earlier night's results for this part. An error here stops the job: starting over instead
 *  would replace good results with fewer. */
function previousReport(part: number, parts: number): Report | undefined {
  const name = `mutation-part-${part}`;
  const repo = env("GITHUB_REPOSITORY");
  const listed = gh("api", `repos/${repo}/actions/artifacts?name=${name}&per_page=100`);
  const run = runToStartFrom(Artifacts.parse(JSON.parse(listed)), env("GITHUB_REF_NAME"));
  if (run === undefined) {
    // TEMPORARY: the cache of 24 December, once.
    if (existsSync("reports/stryker-incremental.json")) {
      console.log("Starting from the old cache.");
      return onlyPart(
        Report.parse(readJson("reports/stryker-incremental.json")),
        part,
        parts,
      );
    }
    console.log("No earlier results: starting from nothing.");
    return undefined;
  }
  console.log(`Starting from the results of run ${run}.`);
  gh("run", "download", String(run), "-R", repo, "-n", name, "-D", "reports/earlier");
  const state = join("reports/earlier", STATE);
  return existsSync(state) ? onlyPart(Report.parse(readJson(state)), part, parts) : undefined;
}

/** This part's files of what stryker.config.json mutates (its exclusions are exact paths). */
function filesOf(part: number, parts: number): string[] {
  const { mutate } = z
    .object({ mutate: z.array(z.string()) })
    .parse(readJson("stryker.config.json"));
  return readdirSync("src", { recursive: true, encoding: "utf8" })
    .map((file) => `src/${file}`)
    .filter((file) => file.endsWith(".ts") && !mutate.includes(`!${file}`))
    .filter((file) => partOf(file, parts) === part)
    .sort();
}

async function run(part: number, parts: number, minutes: number): Promise<void> {
  const deadline = Date.now() + minutes * 60_000;
  const incremental = "reports/stryker-incremental.json";
  mkdirSync(NIGHT, { recursive: true });
  const previous = previousReport(part, parts);
  if (previous !== undefined) {
    writeFileSync(incremental, JSON.stringify(previous));
    // Also what the next night starts from, should this one fail.
    copyFileSync(incremental, join(NIGHT, STATE));
    copyFileSync(incremental, join(NIGHT, "previous.json"));
  }
  const savedAt = () => statSync(incremental, { throwIfNoEntry: false })?.mtimeMs;
  const before = savedAt();

  const stryker = spawn(
    process.execPath,
    [
      "node_modules/@stryker-mutator/core/bin/stryker.js",
      "run",
      ...["--mutate", filesOf(part, parts).join(",")],
      ...["--appendPlugins", "./scripts/mutation-plan.mjs"],
      ...["--reporters", "progress-append-only,mutation-plan"],
    ],
    { stdio: "inherit" },
  );
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    console.log("Asking Stryker to stop and save.");
    stryker.kill("SIGTERM");
    setTimeout(() => stryker.kill("SIGKILL"), GRACE_MINUTES * 60_000).unref();
  };
  const timer = setTimeout(stop, Math.max(0, deadline - Date.now()));
  // GitHub cancelling the job.
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  const exitCode = await new Promise<number | null>((resolve, reject) => {
    stryker.on("exit", resolve);
    stryker.on("error", reject);
  });
  clearTimeout(timer);

  const saved = savedAt() !== before;
  if (saved) copyFileSync(incremental, join(NIGHT, STATE));
  const outcome = !saved ? "failed" : exitCode === 0 ? "finished" : stopping ? "stopped" : "failed";
  writeFileSync(join(NIGHT, "outcome.json"), JSON.stringify(outcome));
  console.log(`Part ${part} of ${parts}: ${outcome} (Stryker's exit code ${exitCode}).`);
  if (outcome === "failed") process.exitCode = 1;
}

function readPart(folder: string, part: number): Part | undefined {
  const at = (file: string) => join(folder, `mutation-part-${part}`, file);
  if (![STATE, "plan.json", "outcome.json"].every((file) => existsSync(at(file)))) return undefined;
  return {
    part,
    outcome: Outcome.parse(readJson(at("outcome.json"))),
    plan: Plan.parse(readJson(at("plan.json"))),
    report: Report.parse(readJson(at(STATE))),
    previous: existsSync(at("previous.json"))
      ? Report.parse(readJson(at("previous.json")))
      : undefined,
  };
}

/** Stryker's own report page, which it writes only when a run finishes. */
function reportPage(report: Report): string {
  const viewer = createRequire(import.meta.url).resolve(
    "mutation-testing-elements/dist/mutation-test-elements.js",
  );
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Mutation tests</title><script>${readFileSync(viewer, "utf8")}</script></head>
<body>
<mutation-test-report-app></mutation-test-report-app>
<script>document.querySelector("mutation-test-report-app").report = ${JSON.stringify(report).replaceAll("<", "\\u003c")};</script>
</body>
</html>
`;
}

function summarise(parts: number, folder: string): void {
  const done = Array.from({ length: parts }, (_, i) => i + 1).flatMap(
    (part) => readPart(folder, part) ?? [],
  );
  const source = `${env("GITHUB_SERVER_URL")}/${env("GITHUB_REPOSITORY")}/blob/${env("GITHUB_SHA")}`;
  const text = summary(done, parts, source);
  console.log(text);
  appendFileSync(env("GITHUB_STEP_SUMMARY"), text);
  mkdirSync("reports/mutation", { recursive: true });
  const tested = done.filter((p) => p.outcome !== "failed");
  writeFileSync("reports/mutation/index.html", reportPage(merged(tested)));
}

const whole = z.coerce.number().int().positive();
const [command, first = "", second = ""] = process.argv.slice(2);
if (command === "run") {
  const [part, parts] = z.tuple([whole, whole]).parse(first.split("/"));
  await run(part, parts, whole.parse(second));
} else if (command === "summary") {
  summarise(whole.parse(first), second);
} else {
  throw new Error(
    "Usage: mutation-night.ts run <part>/<parts> <minutes> | summary <parts> <folder>",
  );
}
