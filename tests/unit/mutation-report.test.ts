// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import {
  merged,
  onlyPart,
  type Part,
  partOf,
  type Report,
  runToStartFrom,
  summary,
} from "../../scripts/mutation-report.js";

// The nightly mutation tests' own arithmetic: a partial night must never read as a good one.

type Mutant = Report["files"][string]["mutants"][number];
const mutant = (id: string, line: number, status: string, more: Partial<Mutant> = {}): Mutant => ({
  id,
  mutatorName: "BooleanLiteral",
  replacement: "false",
  status,
  location: { start: { line, column: 11 }, end: { line, column: 15 } },
  ...more,
});
const SOURCE = "const a = true;\nconst b = true;\nconst c = true;\n";
const report = (files: Record<string, Mutant[]>, source = SOURCE): Report => ({
  files: Object.fromEntries(
    Object.entries(files).map(([file, mutants]) => [file, { source, mutants }]),
  ),
});
const part = (n: number, planned: Record<string, number>, more: Partial<Part>): Part => ({
  part: n,
  outcome: "finished",
  plan: { files: planned, reused: 0 },
  report: report({}),
  previous: undefined,
  ...more,
});
const AT = "https://example.test/blob/abc";

describe("which part has a file", () => {
  it("is from 1 to the number of parts, and depends on the name only", () => {
    const names = ["src/a.ts", "src/b.ts", "src/c.ts", "src/d.ts"];
    expect(names.map((name) => partOf(name, 3))).toEqual([3, 1, 2, 3]);
  });

  it("an earlier night's results are cut to the part's own files", () => {
    const all = report({ "src/a.ts": [], "src/b.ts": [], "src/c.ts": [] });
    expect(Object.keys(onlyPart(all, 1, 3).files)).toEqual(["src/b.ts"]);
    expect(Object.keys(onlyPart(all, 3, 3).files)).toEqual(["src/a.ts"]);
  });
});

describe("which run to start from", () => {
  const artifact = (id: number, head_branch: string, created_at: string, expired = false) => ({
    name: "mutation-part-1",
    expired,
    created_at,
    workflow_run: { id, head_branch },
  });

  it("is this branch's newest, before a newer one of another branch", () => {
    const artifacts = [
      artifact(1, "main", "2026-12-01T03:00:00Z"),
      artifact(2, "main", "2026-12-02T03:00:00Z"),
      artifact(3, "feat/x", "2026-12-03T03:00:00Z"),
      artifact(4, "main", "2026-12-04T03:00:00Z", true),
    ];
    expect(runToStartFrom({ artifacts }, "main")).toBe(2);
    expect(runToStartFrom({ artifacts }, "feat/y")).toBe(3);
  });

  it("is none when nothing usable is kept", () => {
    const artifacts = [artifact(1, "main", "2026-12-01T03:00:00Z", true)];
    expect(runToStartFrom({ artifacts }, "main")).toBeUndefined();
  });
});

describe("the parts as one report", () => {
  it("a test the parts number differently is one test, and mutants keep apart", () => {
    const tested = (file: string, first: string, second: string): Report => ({
      ...report({ [file]: [mutant("0", 1, "Killed", { killedBy: [second], coveredBy: [first] })] }),
      testFiles: {
        "tests/x.test.ts": {
          tests: [
            { id: first, name: "one" },
            { id: second, name: "two" },
          ],
        },
      },
    });
    const whole = merged([
      part(1, {}, { report: tested("src/b.ts", "0", "1") }),
      part(2, {}, { report: tested("src/c.ts", "7", "3") }),
    ]);
    expect(whole.testFiles?.["tests/x.test.ts"]?.tests).toEqual([
      { id: "0", name: "one" },
      { id: "1", name: "two" },
    ]);
    expect(whole.files["src/b.ts"]?.mutants[0]).toMatchObject({ id: "1-0", killedBy: ["1"] });
    expect(whole.files["src/c.ts"]?.mutants[0]).toMatchObject({
      id: "2-0",
      killedBy: ["1"],
      coveredBy: ["0"],
    });
  });
});

describe("the summary", () => {
  it("a full night gives its score, over the missed as well as the noticed", () => {
    const mutants = [
      mutant("0", 1, "Killed"),
      mutant("1", 1, "Timeout"),
      mutant("2", 2, "Survived"),
      mutant("3", 3, "NoCoverage"),
      mutant("4", 3, "Ignored"),
    ];
    const text = summary(
      [part(1, { "src/b.ts": 5 }, { report: report({ "src/b.ts": mutants }) })],
      1,
      AT,
    );
    expect(text).toContain("## Mutation tests: complete");
    expect(text).toContain("**All 5 mutants have a result. Score: 50.0%.**");
    expect(text).toContain("Noticed 2, survived 1, in code no test runs 1.");
    expect(text).not.toMatch(/partial/i);
  });

  it("a stopped night says it's partial, how far it got and where it didn't", () => {
    const text = summary(
      [
        part(
          1,
          { "src/b.ts": 1, "src/e.ts": 3 },
          { outcome: "stopped", report: report({ "src/b.ts": [mutant("0", 1, "Killed")] }) },
        ),
      ],
      1,
      AT,
    );
    expect(text).toContain("## Mutation tests: PARTIAL");
    expect(text).toContain("**Partial: 1 of 4 mutants have a result.**");
    expect(text).toContain("**No score yet**: from 25.0% to 100.0%, by how the rest turn out.");
    expect(text).toContain("src/e.ts (3).");
  });

  it("a file not finished has no score of its own yet", () => {
    const mutants = [mutant("0", 1, "Killed"), mutant("1", 2, "Survived")];
    const stopped = part(
      1,
      { "src/b.ts": 3 },
      { outcome: "stopped", report: report({ "src/b.ts": mutants }) },
    );
    expect(summary([stopped], 1, AT)).toContain(
      `| [src/b.ts](${AT}/src/b.ts) | not yet | 1 | 0 | 1 |`,
    );
  });

  it("a part that failed or left nothing makes it partial, and its old results aren't counted", () => {
    const old = report({ "src/a.ts": [mutant("0", 1, "Killed")] });
    const text = summary(
      [
        part(
          1,
          { "src/b.ts": 1 },
          { report: report({ "src/b.ts": [mutant("0", 1, "Survived")] }) },
        ),
        part(3, { "src/a.ts": 1 }, { outcome: "failed", report: old }),
      ],
      3,
      AT,
    );
    expect(text).toContain("## Mutation tests: PARTIAL");
    expect(text).toContain("**Part 2 of 3 failed");
    expect(text).toContain("**Part 3 of 3 failed");
    expect(text).toContain("**No score yet**: from 0.0% to 0.0% for the files counted");
    expect(text).not.toContain("src/a.ts");
  });

  it("no results at all is not a score", () => {
    const text = summary([], 3, AT);
    expect(text).toContain("## Mutation tests: PARTIAL");
    expect(text).toContain("**No results.**");
    expect(text).not.toContain("%");
  });

  it("newly missed: by the change, not the line it moved to", () => {
    const previous = report({
      "src/b.ts": [mutant("0", 1, "Survived"), mutant("1", 2, "Killed"), mutant("2", 3, "Killed")],
    });
    const now = report(
      {
        "src/b.ts": [
          mutant("0", 2, "Survived"),
          mutant("1", 3, "Survived"),
          mutant("2", 4, "Killed"),
        ],
      },
      `// a line added above\n${SOURCE}`,
    );
    const text = summary([part(1, { "src/b.ts": 3 }, { report: now, previous })], 1, AT);
    expect(text).toContain("### Newly missed: 1\n");
    expect(text).toContain(
      `| [src/b.ts:3](${AT}/src/b.ts#L3) | 1 | <code>true</code> | <code>false</code> | no test failed |`,
    );
    expect(text).not.toContain("src/b.ts:2]");
  });

  it("a second miss of the same change is new", () => {
    const same = "x(true);\n";
    const at = (id: string, line: number) =>
      mutant(id, line, "Survived", {
        location: { start: { line, column: 3 }, end: { line, column: 7 } },
      });
    const text = summary(
      [
        part(
          1,
          { "src/b.ts": 2 },
          {
            report: report({ "src/b.ts": [at("0", 1), at("1", 2)] }, same + same),
            previous: report({ "src/b.ts": [at("0", 1)] }, same),
          },
        ),
      ],
      1,
      AT,
    );
    expect(text).toContain("### Newly missed: 1\n");
  });

  it("is short, worst line first, and code in it is only text", () => {
    const line = 'const h = "<b>|`x`</b>";\n';
    const source = line.repeat(40);
    const mutants = Array.from({ length: 40 }, (_, i) =>
      mutant(String(i), i + 1, "NoCoverage", { replacement: "`|<i>`" }),
    );
    mutants.push(mutant("40", 40, "NoCoverage", { mutatorName: "Other" }));
    const text = summary(
      [part(1, { "src/b.ts": 41 }, { report: report({ "src/b.ts": mutants }, source) })],
      1,
      AT,
    );
    const rows = text.split("\n").filter((row) => row.startsWith("| [src/b.ts:"));
    expect(rows).toHaveLength(25);
    expect(rows[0]).toContain("src/b.ts:40](");
    expect(rows[0]).toContain("| 2 |");
    expect(text).toContain("The worst 25 of 40 lines.");
    expect(text).toContain("<code>&#96;&#124;&#60;i&#62;&#96;</code>");
    expect(text).not.toContain("<b>");
  });
});
