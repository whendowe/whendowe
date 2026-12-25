// SPDX-License-Identifier: AGPL-3.0-or-later
// The app on an emulated phone, against a real instance started here (DESIGN §10 rc74, *Checks*).
// It taps what a person would, finds things by the words on the screen, and asks Android itself,
// not the app, what is in its calendars. Run from the repo root by .github/workflows/mobile.yml,
// with a booted emulator on adb and the root's packages installed:
//   node mobile/tests/emulator/run.mjs <apk> <folder for screenshots>
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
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

/** Whether the app has been opened, and should be there: in front or behind. */
let running = false;
/**
 * Android's own record of the app's crashes since the log was cleared: empty when there were none.
 * Others crash too, uiautomator among them, and are only in the whole log. A record is the lines of
 * one process, its own or, for native code, the one that reports on it, and it names the app.
 */
function crashes() {
  const byProcess = new Map();
  for (const line of adb("logcat", "-b", "crash", "-d", "-v", "threadtime").split("\n")) {
    const pid = /^\S+ \S+ +(\d+) /.exec(line)?.[1];
    if (pid !== undefined) byProcess.set(pid, [...(byProcess.get(pid) ?? []), line]);
  }
  return [...byProcess.values()]
    .map((lines) => lines.join("\n"))
    .filter((record) => record.includes(APP))
    .join("\n");
}
/** Fail at once, saying why, when the app has died, whether or not Android started it again. */
function mustLive() {
  if (!running) return;
  // pidof answers 1 for none, which adb passes on.
  const pid = phone(`pidof ${APP} || true`).trim();
  const crashed = crashes();
  if (pid !== "" && crashed === "") return;
  running = false;
  throw new Error(`the app died:\n${appLog() || "(nothing in the log)"}`);
}
/** What the app's own code logged, and its crashes. */
const appLog = () =>
  [adb("logcat", "-d", "-v", "time", "-s", "ReactNativeJS:V", "ReactNative:W"), crashes()]
    .map((text) => text.trim().split("\n").slice(-200).join("\n"))
    .join("\n");

let shot = 0;
function screenshot(name) {
  shot += 1;
  const png = execFileSync("adb", ["exec-out", "screencap", "-p"], { maxBuffer: 1 << 26 });
  writeFileSync(path.join(shots, `${String(shot).padStart(2, "0")}-${name}.png`), png);
}

/** The last description of the screen, for when something isn't in it. */
let lastXml = "";
/** What is on the screen: every node's words and middle. Empty while the screen is moving. */
function nodes() {
  let xml;
  try {
    phone("rm -f /sdcard/ui.xml; uiautomator dump /sdcard/ui.xml");
    xml = phone("cat /sdcard/ui.xml");
    lastXml = xml;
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

/** Whether the phone is set to dark, for putting it back. */
let night = "no";
/**
 * Have the web view describe its page anew. What uiautomator reads is a description that the web
 * view keeps while it is being asked, and now and then one stops part of the way down the page and
 * stays so. It is dropped once nobody has asked for some seconds; leaving the app and coming back,
 * and at the second try drawing the page in the other colours, has all of it looked at again. The
 * page itself is not loaded again, and nothing in it is touched.
 */
async function describeAnew(time) {
  phone("input keyevent KEYCODE_HOME");
  await sleep(8000);
  phone(`am start -W -n ${APP}/.MainActivity`);
  if (time > 1) {
    phone(`cmd uimode night ${night === "no" ? "yes" : "no"}`);
    await sleep(1000);
    phone(`cmd uimode night ${night}`);
  }
  await sleep(1000);
}
/** How long to look at a web page before that, and between one time and the next. */
const ANEW_AFTER_MS = 15_000;
/** With less of the wait left than this, it isn't begun: there must be time to look after it. */
const ANEW_TAKES_MS = 15_000;

async function see(what, { match = says(what), seconds = 60, scroll = false } = {}) {
  const until = Date.now() + seconds * 1000;
  let last = [];
  let looks = 0;
  let anew = 0;
  let since = Date.now();
  while (Date.now() < until) {
    mustLive();
    last = nodes();
    const found = last.find(match);
    if (found !== undefined) {
      if (anew > 0) console.log(`note: ${what} was there after the page was described anew`);
      return found;
    }
    // Within the same wait, and only for a web page: what isn't on it is still not found.
    const now = Date.now();
    const due = now - since > ANEW_AFTER_MS && until - now > ANEW_TAKES_MS;
    if (due && last.some(isKind("android.webkit.WebView"))) {
      anew += 1;
      console.log(`note: no ${what} on the web page so far; having it described anew (${anew})`);
      await describeAnew(anew);
      since = Date.now();
      continue;
    }
    // Down the screen for a while, then back up it: what is looked for may be either way.
    if (scroll) {
      const down = Math.floor(looks / 6) % 2 === 0;
      phone(down ? "input swipe 500 1300 500 800 300" : "input swipe 500 800 500 1300 300");
    }
    looks += 1;
    await sleep(1000);
  }
  screenshot("not-found");
  writeFileSync(path.join(shots, "not-found.xml"), lastXml);
  const words = last.flatMap((n) => n.words).filter((w) => w !== "");
  const times = anew === 0 ? "" : ` (the page was described anew ${anew} times)`;
  throw new Error(`never saw ${what}${times}. On the screen: ${JSON.stringify(words)}`);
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
  // This build says it is a test build, and an instance lets those in only where it is told to.
  APP_TEST_BUILDS: "on",
};
/** Whether this branch's server can be connected to: the app's M2 can be on one before it is. */
const withApi = existsSync("src/app-api/contract.ts");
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

/** Something done on the website, by the server's own code (instance.mjs). */
const website = (...what) =>
  execFileSync("node", [...node, "mobile/tests/emulator/instance.mjs", ...what], {
    env,
    encoding: "utf8",
  });
const count = (text, what) => text.split(what).length - 1;
/** The button says Syncing… until it is done. */
async function syncNow() {
  await tap("Sync now", { scroll: true });
  await sleep(1500);
  await see("Sync now", { scroll: true });
}

/** Start the app with an intent, its plain one or another app's, and see that it stays up. */
async function start(intent = "") {
  phone(`am start -W -n ${APP}/.MainActivity ${intent}`);
  running = true;
  // One that dies at the start does so within a moment, and Android goes back home.
  for (let i = 0; i < 5; i += 1) {
    await sleep(1000);
    mustLive();
  }
}
const open = () => start();
/** What another app's share menu does with a text. */
const share = (text) =>
  start(`-a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT '${text}'`);
function close() {
  running = false;
  phone(`am force-stop ${APP}`);
}

try {
  // Room for all of the run, and none of what the emulator said as it booted.
  adb("logcat", "-G", "16M");
  adb("logcat", "-b", "all", "-c");
  adb("install", "-r", apk);

  // --- the address, and the pages ---
  await open();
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
  // The link that makes the first account, where the instance has the app's part (rc74 M1):
  // pasted as somebody pastes the sign-in link they were sent.
  const setup = withApi
    ? execFileSync("node", [...node, "deploy/node/cli.ts", "setup-link"], { env, encoding: "utf8" })
    : "";
  phone(`input text '${/https?:\/\/\S+/.exec(setup)?.[0] ?? INSTANCE}'`);
  phone("input keyevent KEYCODE_ENTER");
  await see("App settings", { seconds: 90 });
  // The page's own words, which reach here only through the WebView.
  const page = (await (await fetch(`http://localhost:${PORT}/`)).text()).match(/<h1[^>]*>([^<]+)</);
  if (withApi) {
    await see("Make this instance yours", { seconds: 90 });
    await tap("the first field", { match: isKind("android.widget.EditText") });
    await sleep(1000);
    phone("input text Ada");
    // To the next field: the keyboard is over the page now, and may have moved it.
    phone("input keyevent KEYCODE_TAB");
    phone("input text ada@example.org");
    phone("input keyevent KEYCODE_ENTER");
    await sleep(3000);
  } else if (page?.[1] !== undefined) await see(page[1].trim(), { seconds: 90 });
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
  const added = {
    calendar_id: ["i", calendar._id],
    title: ["s", "Concert from another app"],
    eventLocation: ["s", "Lucerna, Prague"],
    description: ["s", "https://example.org/concert"],
    dtstart: ["l", start],
    dtend: ["l", start + 7_200_000],
    eventTimezone: ["s", "Europe/Prague"],
  };
  insertEvent(added);
  const inIt = eventsIn(calendar._id);
  console.log(inIt);
  must(
    inIt.includes("title=Concert from another app"),
    "Android has the event the other app added",
  );
  // Left and come back to, as someone does who added it in the other app.
  phone("input keyevent KEYCODE_HOME");
  await sleep(2000);
  await open();
  await see("Concert from another app", { scroll: true });
  await see("Lucerna, Prague");
  screenshot("settings-with-an-event");

  if (withApi) {
    // --- connecting, and what was added is saved ---
    await tap("Connect", { scroll: true });
    await see("Connect this phone?", { seconds: 90 });
    screenshot("connect-page");
    await tap("Connect", { scroll: true });
    await see(/^Last synced/, { seconds: 90, scroll: true });
    screenshot("connected");
    await see("Saved to What's on", { scroll: true });
    must(eventsIn(calendar._id) === inIt, "what the other app added is still as it was");

    const saved = JSON.parse(website("saved"));
    console.log(saved);
    must(saved.length === 1, "the instance has it, once");
    must(saved[0].title === "Concert from another app", "by its title");
    must(saved[0].url === "https://example.org/concert", "with the link from its notes");

    // --- going to it on the website, and an event that repeats ---
    website("go");
    website("repeat", new Date(start + 86_400_000).toISOString().slice(0, 10));
    await syncNow();
    screenshot("after-going");
    const all = eventsIn(calendar._id);
    console.log(all);
    must(count(all, "title=Concert from another app") === 1, "going leaves one entry, not two");
    must(!all.includes(inIt.replace(/^Row: \d+ /, "")), "and it is the event's own");
    must(count(all, "title=Choir") === 3, "an event that repeats has an entry for each date");
    await syncNow();
    must(eventsIn(calendar._id) === all, "a second sync changes nothing in the calendar");
    // The zones are worked out by the phone's own engine, which no test on Node says anything of.
    const [, seven] = /title=Choir, eventLocation=[^,]*, dtstart=(\d+)/.exec(all) ?? [];
    const prague = {
      timeZone: "Europe/Prague",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    };
    must(
      new Intl.DateTimeFormat("en-GB", prague).format(new Date(Number(seven))) === "19:00",
      "a repeating event is at its own zone's hour",
    );

    // --- one date deleted in a calendar app stays away ---
    const [, choir] = /_id=(\d+), title=Choir/.exec(all) ?? [];
    phone(`content delete --uri content://com.android.calendar/events/${choir}`);
    await syncNow();
    const without = eventsIn(calendar._id);
    must(count(without, "title=Choir") === 2, "a date deleted on the phone doesn't come back");

    // --- disconnected, gone to meanwhile, and connected again: one entry still ---
    insertEvent({ ...added, title: ["s", "Cinema from another app"], description: ["s", ""] });
    await syncNow();
    const before = eventsIn(calendar._id);
    must(JSON.parse(website("saved")).length === 1, "what is added later is saved as well");
    website("disconnect");
    await tap("Sync now", { scroll: true });
    await see("Connect again", { scroll: true });
    screenshot("connect-again");
    must(eventsIn(calendar._id) === before, "disconnecting removes nothing");
    website("go");
    await tap("Connect again", { scroll: true });
    await see("Connect this phone?", { seconds: 90 });
    await tap("Connect", { scroll: true });
    await see(/^Last synced/, { seconds: 90, scroll: true });
    await syncNow();
    const again = eventsIn(calendar._id);
    console.log(again);
    must(count(again, "title=Cinema from another app") === 1, "gone to meanwhile: one entry");
    must(count(again, "title=") === count(before, "title="), "and nothing else has changed");
    must(JSON.parse(website("saved")).length === 0, "and nothing was saved a second time");

    // --- for the steps below: something another app added, and still there ---
    insertEvent({ ...added, title: ["s", "Theatre from another app"], description: ["s", ""] });
    await syncNow();
    await see("Theatre from another app", { scroll: true });
    screenshot("settings-synced");

    // --- a link shared from another app opens the save form, and saves nothing by itself ---
    const targets = phone(
      "cmd package query-activities --brief -a android.intent.action.SEND -t text/plain",
    );
    must(targets.includes(APP), "the app is in the share menu");
    const savedBefore = website("saved");
    await share("Winter concert https://example.org/winter?a=1&b=2");
    await see("Save to What's on", { seconds: 90 });
    await see("Winter concert", { scroll: true });
    screenshot("shared-link");
    await see("https://example.org/winter?a=1&b=2", { scroll: true });
    close();
    await share("https://example.org/spring");
    await see("Save to What's on", { seconds: 120 });
    await see("https://example.org/spring", { scroll: true });
    screenshot("shared-link-cold");
    must(website("saved") === savedBefore, "sharing alone saves nothing");

    // --- shared while signed out: the form opens once somebody is signed in, and only once ---
    website("sign-out");
    close();
    await share("Autumn concert https://example.org/autumn");
    await see("Sign in to save this", { seconds: 120 });
    screenshot("shared-signed-out");
    const signIn = execFileSync(
      "node",
      [...node, "deploy/node/cli.ts", "sign-in-link", "ada@example.org"],
      { env, encoding: "utf8" },
    );
    await tap("App settings", { seconds: 60 });
    await tap("Change", { scroll: true });
    await tap("the address field", { match: isKind("android.widget.EditText") });
    phone("input keycombination 113 29");
    phone(`input text '${/https?:\/\/\S+/.exec(signIn)?.[0]}'`);
    phone("input keyevent KEYCODE_ENTER");
    await tap("Continue", { seconds: 90 });
    await see("Save to What's on", { seconds: 90 });
    await see("Autumn concert", { scroll: true });
    await see("https://example.org/autumn", { scroll: true });
    screenshot("shared-after-signing-in");
    close();
    await open();
    await sleep(3000);
    // By the page's title, which is there however little of the page is described.
    const pages = (node) => isKind("android.webkit.WebView")(node) && says(/WhenDoWe/)(node);
    const { words } = await see("a page of the instance's", { match: pages, seconds: 90 });
    console.log(words);
    must(!words.some((w) => w.startsWith("Save to")), "it is not opened a second time");
    must(website("saved") === savedBefore, "and nothing was saved");
    await tap("App settings", { seconds: 60 });
  }
  const still = withApi ? "Theatre from another app" : "Concert from another app";

  // --- back, and a restart ---
  phone("input keyevent KEYCODE_BACK");
  await see("the pages", { match: isKind("android.webkit.WebView") });
  close();
  await open();
  await tap("App settings", { seconds: 120 });
  await see(still, { scroll: true });
  must(ours().length === 1, "after a restart it is the same calendar, and no second one");
  night = "yes";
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
  await open();
  await see("Can't open WhenDoWe", { seconds: 120 });
  screenshot("no-answer-dark");
  const jobs = phone("dumpsys jobscheduler").split("\n");
  console.log("background jobs:", jobs.filter((l) => l.includes(APP)).slice(0, 5));
  console.log(
    appLog()
      .split("\n")
      .filter((l) => /background sync/.test(l)),
  );
  console.log("all of it works");
} catch (error) {
  screenshot("failed");
  writeFileSync(path.join(shots, "crash.txt"), crashes());
  writeFileSync(path.join(shots, "app-log.txt"), appLog());
  writeFileSync(path.join(shots, "logcat.txt"), adb("logcat", "-d", "-v", "time"));
  throw error;
} finally {
  server.kill();
}
