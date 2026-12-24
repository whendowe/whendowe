// SPDX-License-Identifier: AGPL-3.0-or-later
// The app on an emulated phone, against a real instance started here (DESIGN §10 rc74, *Checks*).
// It taps what a person would, finds things by the words on the screen, and asks Android itself,
// not the app, what is in its calendars. Run from the repo root by .github/workflows/mobile.yml,
// with a booted emulator on adb and the root's packages installed:
//   node mobile/tests/emulator/run.mjs <apk> <folder for screenshots>
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const [apk, shots] = process.argv.slice(2);
if (apk === undefined || shots === undefined) throw new Error("usage: run.mjs <apk> <shots>");
mkdirSync(shots, { recursive: true });

const APP = "org.whendowe.app.dev";
const PORT = "8080";
/** This machine, as the emulator reaches it. */
const INSTANCE = `http://10.0.2.2:${PORT}`;

const adb = (...args) => execFileSync("adb", args, { encoding: "utf8", maxBuffer: 1 << 26 });
/** One command for the phone's own shell, which splits it again: quote what has spaces. */
const phone = (command) => adb("shell", command);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

let shot = 0;
function screenshot(name) {
  shot += 1;
  const png = execFileSync("adb", ["exec-out", "screencap", "-p"], { maxBuffer: 1 << 26 });
  writeFileSync(path.join(shots, `${String(shot).padStart(2, "0")}-${name}.png`), png);
}

/** What is on the screen: every node's words and middle. Empty while the screen is moving. */
function nodes() {
  let xml;
  try {
    phone("rm -f /sdcard/ui.xml; uiautomator dump /sdcard/ui.xml");
    xml = phone("cat /sdcard/ui.xml");
  } catch {
    return [];
  }
  return [...xml.matchAll(/<node ([^>]*)>/g)].map(([, attributes]) => {
    const of = (name) =>
      (new RegExp(`(?:^| )${name}="([^"]*)"`).exec(attributes)?.[1] ?? "")
        .replaceAll("&#10;", "\n")
        .replaceAll("&quot;", '"')
        .replaceAll("&apos;", "'")
        .replaceAll("&amp;", "&");
    const [l, t, r, b] = (of("bounds").match(/-?\d+/g) ?? ["0", "0", "0", "0"]).map(Number);
    return {
      words: [of("text"), of("content-desc")],
      kind: of("class"),
      x: Math.round((l + r) / 2),
      y: Math.round((t + b) / 2),
      drawn: r > l && b > t,
    };
  });
}

const says = (what) => (node) =>
  node.drawn && node.words.some((w) => (typeof what === "string" ? w === what : what.test(w)));
const isKind = (kind) => (node) => node.drawn && node.kind === kind;

async function see(what, { match = says(what), seconds = 60, scroll = false } = {}) {
  const until = Date.now() + seconds * 1000;
  let last = [];
  while (Date.now() < until) {
    last = nodes();
    const found = last.find(match);
    if (found !== undefined) return found;
    if (scroll) phone("input swipe 500 1300 500 800 300");
    await sleep(1000);
  }
  screenshot("not-found");
  const words = last.flatMap((n) => n.words).filter((w) => w !== "");
  throw new Error(`never saw ${what}. On the screen: ${JSON.stringify(words)}`);
}
async function tap(what, options) {
  const { x, y } = await see(what, options);
  phone(`input tap ${x} ${y}`);
  await sleep(500);
}

/** The phone's calendars as any other app sees them, from Android's own provider. */
function calendars() {
  const rows = phone(
    "content query --uri content://com.android.calendar/calendars --projection _id:calendar_displayName:account_type:calendar_access_level:visible:sync_events",
  );
  return rows
    .split("\n")
    .filter((line) => line.startsWith("Row:"))
    .map((line) =>
      Object.fromEntries(
        line
          .replace(/^Row: \d+ /, "")
          .split(", ")
          .map((pair) => pair.split("=")),
      ),
    );
}
/** Android's own list of what is in one calendar, a line for each. */
const eventsIn = (calendar) =>
  phone(
    `content query --uri content://com.android.calendar/events --projection _id:title:eventLocation:dtstart:dtend:deleted --where calendar_id=${calendar}`,
  ).trim();
/**
 * Add an event as another app does. `content` splits each value at its colons, takes a backslash
 * for an escape, and says what it refuses on stdout with exit code 0: silence is the only yes.
 */
function insertEvent(values) {
  const binds = Object.entries(values).map(([column, [type, value]]) => {
    const escaped = String(value).replace(/[\\:]/g, "\\$&");
    return `--bind '${column}:${type}:${escaped.replaceAll("'", "'\\''")}'`;
  });
  const said = phone(
    `content insert --uri content://com.android.calendar/events ${binds.join(" ")} 2>&1`,
  );
  if (said.trim() !== "") throw new Error(`content insert: ${said.trim().split("\n").at(-1)}`);
}
const ours = () => calendars().filter((c) => c.calendar_displayName === "WhenDoWe");
function must(holds, what) {
  if (!holds) throw new Error(what);
  console.log(`ok: ${what}`);
}

// --- the instance ---
const data = mkdtempSync(path.join(tmpdir(), "whendowe-"));
const env = {
  ...process.env,
  PORT,
  DATABASE_URL: `file:${data}/whendowe.db`,
  KEY_FILE: `${data}/token-key`,
  PUBLIC_BASE_URL: INSTANCE,
  MAIL_PROVIDER: "disabled",
};
const node = ["--import", "tsx"];
execFileSync("node", [...node, "deploy/node/migrate.ts"], { env, stdio: "inherit" });
const server = spawn("node", [...node, "deploy/node/server.ts"], { env, stdio: "inherit" });
for (let i = 0; ; i += 1) {
  const up = await fetch(`http://localhost:${PORT}/healthz`).then(
    (r) => r.ok,
    () => false,
  );
  if (up) break;
  if (i === 60) throw new Error("the instance didn't start");
  await sleep(1000);
}

const open = () => phone(`am start -W -n ${APP}/.MainActivity`);
const close = () => phone(`am force-stop ${APP}`);

try {
  adb("install", "-r", apk);

  // --- the address, and the pages ---
  open();
  await see("Which WhenDoWe?", { seconds: 120 });
  screenshot("address");
  await tap("the address field", { match: isKind("android.widget.EditText") });
  phone("input text http://10.0.2.2:9");
  phone("input keyevent KEYCODE_ENTER");
  await see(/^Nothing answered there/);
  screenshot("address-no-answer");
  // Typed over: all of it selected first.
  await tap("the address field", { match: isKind("android.widget.EditText") });
  phone("input keycombination 113 29");
  phone(`input text ${INSTANCE}`);
  phone("input keyevent KEYCODE_ENTER");
  await see("App settings", { seconds: 90 });
  // The page's own words, which reach here only through the WebView.
  const page = (await (await fetch(`http://localhost:${PORT}/`)).text()).match(/<h1[^>]*>([^<]+)</);
  if (page?.[1] !== undefined) await see(page[1].trim(), { seconds: 90 });
  await sleep(3000);
  screenshot("pages");

  // --- the calendar ---
  must(ours().length === 0, "no WhenDoWe calendar before it is turned on");
  await tap("App settings");
  await see("Calendar on this phone");
  screenshot("settings-off");
  await tap("Turn on the calendar", { scroll: true });
  await see("Android's question", { match: says(/^allow$/i) });
  screenshot("permission");
  await tap("Allow", { match: says(/^allow$/i) });
  await see("Nothing has been added to it.", { scroll: true });
  screenshot("settings-on");

  const [calendar, ...more] = ours();
  must(calendar !== undefined && more.length === 0, "one calendar named WhenDoWe");
  must(calendar.account_type === "LOCAL", "it is the phone's own, of no account");
  must(Number(calendar.calendar_access_level) >= 500, "other apps may write to it");
  must(calendar.visible === "1" && calendar.sync_events === "1", "it is shown");

  // Another app adds an event: the shell is one, and no sync adapter.
  const start = Math.floor(Date.now() / 3_600_000) * 3_600_000 + 7 * 86_400_000;
  insertEvent({
    calendar_id: ["i", calendar._id],
    title: ["s", "Concert from another app"],
    eventLocation: ["s", "Lucerna, Prague"],
    description: ["s", "https://example.org/concert"],
    dtstart: ["l", start],
    dtend: ["l", start + 7_200_000],
    eventTimezone: ["s", "Europe/Prague"],
  });
  const inIt = eventsIn(calendar._id);
  console.log(inIt);
  must(
    inIt.includes("title=Concert from another app"),
    "Android has the event the other app added",
  );
  // Left and come back to, as someone does who added it in the other app.
  phone("input keyevent KEYCODE_HOME");
  await sleep(2000);
  open();
  await see("Concert from another app", { scroll: true });
  await see("Lucerna, Prague");
  screenshot("settings-with-an-event");

  // --- back, and a restart ---
  phone("input keyevent KEYCODE_BACK");
  await see("the pages", { match: isKind("android.webkit.WebView") });
  close();
  open();
  await tap("App settings", { seconds: 120 });
  await see("Concert from another app", { scroll: true });
  must(ours().length === 1, "after a restart it is the same calendar, and no second one");
  phone("cmd uimode night yes");
  await sleep(3000);
  screenshot("settings-dark");

  // --- turned off, after asking ---
  await tap("Turn off the calendar", { scroll: true });
  await see("Remove the WhenDoWe calendar?");
  screenshot("asked-before-removing");
  await tap("Keep it", { match: says(/^keep it$/i) });
  must(ours().length === 1, "kept, when the person says so");
  await tap("Turn off the calendar", { scroll: true });
  await tap("Remove", { match: says(/^remove$/i) });
  await see("Turn on the calendar", { scroll: true });
  must(ours().length === 0, "removed, when the person says so");

  // --- nothing answering ---
  close();
  server.kill();
  await sleep(1000);
  open();
  await see("Can't open WhenDoWe", { seconds: 120 });
  screenshot("no-answer-dark");
  console.log("all of it works");
} catch (error) {
  screenshot("failed");
  writeFileSync(path.join(shots, "logcat.txt"), adb("logcat", "-d", "-t", "5000"));
  throw error;
} finally {
  server.kill();
}
