// SPDX-License-Identifier: AGPL-3.0-or-later
// What the nightly mutation tests (scripts/mutation-night.ts) make of Stryker's results: which
// files belong to which part, which earlier results to start from, and the summary a person reads.
import { z } from "zod";

const Position = z.object({ line: z.number(), column: z.number() });
const Mutant = z.looseObject({
  id: z.string(),
  mutatorName: z.string(),
  replacement: z.string().optional(),
  status: z.string(),
  location: z.object({ start: Position, end: Position }),
  coveredBy: z.array(z.string()).optional(),
  killedBy: z.array(z.string()).optional(),
});
const Test = z.looseObject({
  id: z.string(),
  name: z.string(),
  location: z.looseObject({ start: Position }).optional(),
});
/** Stryker's report, as its incremental file holds it. Fields not named here are kept. */
export const Report = z.looseObject({
  files: z.record(z.string(), z.looseObject({ source: z.string(), mutants: z.array(Mutant) })),
  testFiles: z.record(z.string(), z.looseObject({ tests: z.array(Test) })).optional(),
});
export type Report = z.infer<typeof Report>;
type Mutant = z.infer<typeof Mutant>;

/** From scripts/mutation-plan.mjs: mutants per file, and how many needed no new test run. */
export const Plan = z.object({ files: z.record(z.string(), z.number()), reused: z.number() });
/** How one part's night ended. `stopped`: at the time limit, with its results saved. */
export const Outcome = z.enum(["finished", "stopped", "failed"]);

export type Part = {
  part: number;
  outcome: z.infer<typeof Outcome>;
  plan: z.infer<typeof Plan>;
  report: Report;
  /** What it started from: the results of an earlier night. */
  previous: Report | undefined;
};

/** The part (1 to `parts`) a file belongs to: from its name alone, so it never moves. */
export function partOf(file: string, parts: number): number {
  let sum = 0;
  for (const char of file) sum += char.charCodeAt(0);
  return (sum % parts) + 1;
}

/** Only this part's files: Stryker would carry anyone else's old results along for ever. */
export function onlyPart(report: Report, part: number, parts: number): Report {
  const files = Object.entries(report.files).filter(([file]) => partOf(file, parts) === part);
  return { ...report, files: Object.fromEntries(files) };
}

export const Artifacts = z.object({
  artifacts: z.array(
    z.object({
      name: z.string(),
      expired: z.boolean(),
      created_at: z.string(),
      workflow_run: z.object({ id: z.number(), head_branch: z.string().nullable() }).nullable(),
    }),
  ),
});

/**
 * The run to start from: this branch's newest results, else anyone's newest. Results from another
 * branch are safe to start from, because Stryker compares the sources and re-tests what differs.
 */
export function runToStartFrom(
  { artifacts }: z.infer<typeof Artifacts>,
  branch: string,
): number | undefined {
  const usable = artifacts
    .filter((a) => !a.expired && a.workflow_run !== null)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const own = usable.find((a) => a.workflow_run?.head_branch === branch);
  return (own ?? usable[0])?.workflow_run?.id;
}

/** The parts' reports as one. Each part numbers its mutants and tests itself, so both are renumbered. */
export function merged(parts: readonly Part[]): Report {
  const files: Report["files"] = {};
  const testFiles: NonNullable<Report["testFiles"]> = {};
  const idByTest = new Map<string, string>();
  for (const { part, report } of parts) {
    const newId = new Map<string, string>();
    for (const [file, { tests, ...rest }] of Object.entries(report.testFiles ?? {})) {
      testFiles[file] ??= { ...rest, tests: [] };
      for (const test of tests) {
        const key = JSON.stringify([file, test.location?.start, test.name]);
        let id = idByTest.get(key);
        if (id === undefined) {
          id = String(idByTest.size);
          idByTest.set(key, id);
          testFiles[file].tests.push({ ...test, id });
        }
        newId.set(test.id, id);
      }
    }
    const renumbered = (ids: string[] | undefined) => ids?.flatMap((id) => newId.get(id) ?? []);
    for (const [file, result] of Object.entries(report.files)) {
      const mutants = result.mutants.map((m) => ({
        ...m,
        id: `${part}-${m.id}`,
        coveredBy: renumbered(m.coveredBy),
        killedBy: renumbered(m.killedBy),
      }));
      files[file] = { ...result, mutants };
    }
  }
  return { ...parts[0]?.report, files, testFiles };
}

type Tally = { noticed: number; survived: number; untested: number };

function tally(mutants: readonly Mutant[]): Tally {
  const count = (...statuses: string[]) =>
    mutants.filter((m) => statuses.includes(m.status)).length;
  return {
    noticed: count("Killed", "Timeout"),
    survived: count("Survived"),
    untested: count("NoCoverage"),
  };
}

/** Stryker's own score: noticed, of all that could have been. A partial night's would flatter: what
 *  is tested again, and so comes late, is mostly what survived before. */
function score({ noticed, survived, untested }: Tally): string {
  const all = noticed + survived + untested;
  return all === 0 ? "none" : `${((100 * noticed) / all).toFixed(1)}%`;
}

const missed = (m: Mutant) => m.status === "Survived" || m.status === "NoCoverage";

/** The code a mutant replaces. Stryker counts lines and columns from 1. */
function original(source: string, { start, end }: Mutant["location"]): string {
  const lines = source.split("\n").slice(start.line - 1, end.line);
  const last = lines.length - 1;
  lines[last] = (lines[last] ?? "").slice(0, end.column - 1);
  lines[0] = (lines[0] ?? "").slice(start.column - 1);
  return lines.join("\n");
}

/** Missed mutants by what they change, not by line number: code above them moves them about. */
function missedByChange(file: string, { source, mutants }: Report["files"][string]) {
  const lines = source.split("\n");
  return mutants.filter(missed).map((m) => {
    const from = original(source, m.location);
    const line = lines[m.location.start.line - 1]?.trim();
    const key = JSON.stringify([file, m.mutatorName, line, from, m.replacement]);
    return { file, mutant: m, from, key };
  });
}

/** Mutants missed now that weren't missed in the results this part started from. */
function newlyMissed(report: Report, previous: Report | undefined) {
  const before = new Map<string, number>();
  for (const [file, result] of Object.entries(previous?.files ?? {})) {
    for (const { key } of missedByChange(file, result)) before.set(key, (before.get(key) ?? 0) + 1);
  }
  return Object.entries(report.files)
    .flatMap(([file, result]) => missedByChange(file, result))
    .filter(({ key }) => {
      const left = before.get(key) ?? 0;
      before.set(key, left - 1);
      return left <= 0;
    });
}

const LONGEST = 60;
/** Code in a table cell: one short line, with nothing Markdown or HTML would read. */
function code(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  const short = line.length > LONGEST ? `${line.slice(0, LONGEST)}…` : line;
  const safe = short.replace(/[&<>|`*_[\]\\~]/g, (c) => `&#${c.charCodeAt(0)};`);
  return safe === "" ? "(nothing)" : `<code>${safe}</code>`;
}

const number = (n: number) => n.toLocaleString("en");
const LINES_SHOWN = 25;
const FILES_SHOWN = 10;

/** The job summary. `source` is where a file's lines can be read, e.g. `https://…/blob/<sha>`. */
export function summary(done: readonly Part[], parts: number, source: string): string {
  const tested = done.filter((p) => p.outcome !== "failed");
  const results = tested.flatMap((p) => Object.entries(p.report.files));
  const waiting = tested
    .flatMap((p) =>
      Object.entries(p.plan.files).map(([file, planned]) => ({
        file,
        left: planned - (p.report.files[file]?.mutants.length ?? 0),
      })),
    )
    .filter(({ left }) => left > 0)
    .sort((a, b) => b.left - a.left);
  const total = tested.flatMap((p) => Object.values(p.plan.files)).reduce((a, b) => a + b, 0);
  const left = waiting.reduce((sum, w) => sum + w.left, 0);
  const lost = Array.from({ length: parts }, (_, i) => i + 1).filter(
    (n) => !tested.some((p) => p.part === n),
  );
  const partial = left > 0 || lost.length > 0;
  const all = tally(results.flatMap(([, { mutants }]) => mutants));
  const out: string[] = [];

  out.push(`## Mutation tests: ${partial ? "PARTIAL" : "complete"}`, "");
  if (total === 0) {
    out.push("**No results.** Every part failed: see its log. This says nothing about the tests.");
    return `${out.join("\n")}\n`;
  }
  out.push(
    "Each mutant is one small deliberate mistake in `src/`. A test should fail for it; one that survives shows a check that is missing. This is a report, not a gate.",
    "",
  );
  if (partial) {
    out.push(`**Partial: ${number(total - left)} of ${number(total)} mutants have a result.**`);
    if (left > 0) out.push(`The other ${number(left)} are next in line for the next night.`);
    for (const n of lost) {
      out.push(
        `**Part ${n} of ${parts} failed, and none of its files are counted here**: see its log.`,
      );
    }
    const lowest = score({ ...all, survived: all.survived + left });
    const highest = score({ ...all, noticed: all.noticed + left });
    out.push(
      "",
      `**No score yet**: from ${lowest} to ${highest}${lost.length > 0 ? " for the files counted" : ""}, by how the rest turn out.`,
    );
  } else {
    out.push(`**All ${number(total)} mutants have a result. Score: ${score(all)}.**`);
  }
  const reused = tested.reduce((sum, p) => sum + p.plan.reused, 0);
  out.push(
    "",
    `Noticed ${number(all.noticed)}, survived ${number(all.survived)}, in code no test runs ${number(all.untested)}. ` +
      `${number(reused)} needed no new test; ${number(total - left - reused)} were tested this time.`,
    "",
  );

  const fresh = tested.flatMap((p) => newlyMissed(p.report, p.previous));
  const byLine = new Map<string, typeof fresh>();
  for (const one of fresh) {
    const at = `${one.file}#L${one.mutant.location.start.line}`;
    byLine.set(at, [...(byLine.get(at) ?? []), one]);
  }
  const worst = [...byLine].sort(([, a], [, b]) => b.length - a.length).slice(0, LINES_SHOWN);
  out.push(`### Newly missed: ${number(fresh.length)}`, "");
  if (worst.length > 0) {
    const shown =
      byLine.size > worst.length
        ? `The worst ${worst.length} of ${number(byLine.size)} lines. `
        : "";
    out.push(
      `${shown}Missed now, and not in the results this run started from. After a night cut short, that includes older ones it had not reached.`,
      "",
      "| Line | Missed | For example | Became | Why |",
      "| --- | ---: | --- | --- | --- |",
      ...worst.map(([at, found]) => {
        const first = found[0];
        const why = first?.mutant.status === "Survived" ? "no test failed" : "no test runs it";
        return `| [${at.replace("#L", ":")}](${source}/${at}) | ${found.length} | ${code(first?.from ?? "")} | ${code(first?.mutant.replacement ?? first?.mutant.mutatorName ?? "")} | ${why} |`;
      }),
    );
  } else {
    out.push("None.");
  }

  const files = results
    .map(([file, { mutants }]) => ({ file, ...tally(mutants) }))
    .filter((f) => f.survived + f.untested > 0)
    .sort((a, b) => b.survived + b.untested - (a.survived + a.untested));
  out.push(
    "",
    `### Files with the most missed${partial ? " (so far)" : ""}`,
    "",
    "| File | Score | Survived | No test runs it | Not reached |",
    "| --- | ---: | ---: | ---: | ---: |",
    ...files.slice(0, FILES_SHOWN).map((f) => {
      const unreached = waiting.find((w) => w.file === f.file)?.left ?? 0;
      return `| [${f.file}](${source}/${f.file}) | ${unreached > 0 ? "not yet" : score(f)} | ${f.survived} | ${f.untested} | ${unreached} |`;
    }),
  );
  if (waiting.length > 0) {
    const more =
      waiting.length > FILES_SHOWN ? `, and ${waiting.length - FILES_SHOWN} more files` : "";
    const listed = waiting.slice(0, FILES_SHOWN).map((w) => `${w.file} (${number(w.left)})`);
    out.push("", `### Not reached`, "", `${listed.join(", ")}${more}.`);
  }
  out.push(
    "",
    "Every mutant, with its code and tests: the `mutation-report` artifact of this run.",
  );
  return `${out.join("\n")}\n`;
}
