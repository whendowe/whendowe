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
import { readPage } from "./page.mjs";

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
      id: of("resource-id"),
      x: Math.round((l + r) / 2),
      y: Math.round((t + b) / 2),
      drawn: r > l && b > t,
      box: { l, t, r, b },
    };
  });
}

const says = (what) => (node) =>
  node.drawn && node.words.some((w) => (typeof what === "string" ? w === what : what.test(w)));
const isKind = (kind) => (node) => node.drawn && node.kind === kind;

/**
 * On a slow machine Android's own parts, its home screen among them, are now and then too slow for
 * Android, which asks over everything whether to wait for them. A person would: so does this. Of
 * the app itself it is never waited out.
 */
function waitForOthers(screen) {
  const asked = screen.flatMap((n) => n.words).find((w) => / isn't responding$/.test(w));
  if (asked === undefined) return;
  if (asked.startsWith("WhenDoWe")) {
    screenshot("not-responding");
    throw new Error(asked);
  }
  const wait = screen.find(says("Wait"));
  if (wait === undefined) return;
  console.log(`waited: ${asked}`);
  phone(`input tap ${wait.x} ${wait.y}`);
}

async function see(what, { match = says(what), seconds = 60, scroll = false } = {}) {
  const until = Date.now() + seconds * 1000;
  let last = [];
  let looks = 0;
  while (Date.now() < until) {
    mustLive();
    last = nodes();
    const found = last.find(match);
    if (found !== undefined) return found;
    waitForOthers(last);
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
  throw new Error(`never saw ${what}. On the screen: ${JSON.stringify(words)}`);
}
async function tap(what, options) {
  const { x, y } = await see(what, options);
  phone(`input tap ${x} ${y}`);
  await sleep(500);
}

/** What the address field shows while it is empty (AddressScreen.tsx), read as if it were in it. */
const EXAMPLE = "whendowe.example.org";
const addressField = { match: isKind("android.widget.EditText") };
/**
 * Type an address over what is in the address field, and open it. The emulator's keyboard types
 * faster than a finger and now and then a letter is lost, which in a link's code goes unnoticed
 * until the instance refuses it: so it is typed a few letters at a time, and what is in the field
 * is read back first.
 */
async function typeAddress(address) {
  for (let i = 0; i < 4; i += 1) {
    await tap("the address field", addressField);
    phone("input keycombination 113 29");
    for (const few of address.match(/.{1,8}/g) ?? []) {
      phone(`input text '${few}'`);
      await sleep(200);
    }
    await sleep(1500);
    const [typed] = (await see("the address field", addressField)).words;
    if (typed === address) return phone("input keyevent KEYCODE_ENTER");
    console.log(
      typed === EXAMPLE
        ? "typed nothing: the field is empty"
        : `typed wrong: ${typed.length} letters of ${address.length}`,
    );
  }
  throw new Error("the address couldn't be typed");
}

// --- the pages inside, which are read from the page itself (page.mjs) ---

/** The web view of the app that runs now, as a port of this machine. */
let devtools = { pid: "", port: 0 };
/** The phone's browser, whose pages are read the same way. */
const BROWSER = "com.android.chrome";
let browserPort = 0;
function devtoolsPort(where) {
  if (where === BROWSER) {
    browserPort ||= Number(adb("forward", "tcp:0", "localabstract:chrome_devtools_remote"));
    return browserPort;
  }
  const pid = phone(`pidof ${APP}`).trim();
  if (devtools.pid !== pid)
    devtools = {
      pid,
      port: Number(adb("forward", "tcp:0", `localabstract:webview_devtools_remote_${pid}`)),
    };
  return devtools.port;
}
/**
 * The web view as it is on the screen, and what its page shows. An error while the page loads, or
 * while the app's own screens are over it: then uiautomator doesn't see the web view either.
 */
async function pageNow(where = APP) {
  const seen = nodes();
  let view = seen.find(isKind("android.webkit.WebView"));
  if (where === BROWSER) {
    // Chrome doesn't always describe its page to a screen reader: it is what is under the bar.
    const bar = seen.find(
      (n) => n.drawn && /:id\/(control_container|toolbar_container|toolbar)$/.test(n.id),
    );
    const all = seen[0];
    if (bar !== undefined) view = { box: { ...all.box, t: bar.box.b } };
  }
  if (view === undefined) throw new Error("the web view isn't in sight");
  const page = await readPage(devtoolsPort(where), INSTANCE);
  const { l, t, r, b } = view.box;
  if (Math.abs(page.width - (r - l)) > 4)
    throw new Error(`the page is ${page.width} wide, and its place on the screen ${r - l}`);
  const items = page.items.map((i) => ({ ...i, x: l + i.x, y: t + i.y }));
  return { ...page, items, box: { l, t, r, b } };
}
/**
 * Wait for something on the page by its role and its words, a field by its label and what is in
 * it, and scroll to it with a finger. It has to be where a finger can reach it, and to stay there.
 */
async function onPage(role, name, { value, seconds = 60, where = APP } = {}) {
  const until = Date.now() + seconds * 1000;
  const what = `the ${role} "${name}"${value === undefined ? "" : ` with "${value}" in it`}`;
  let page;
  let wrong;
  let before;
  while (Date.now() < until) {
    mustLive();
    try {
      page = await pageNow(where);
      wrong = undefined;
    } catch (error) {
      wrong = error.message;
      before = undefined;
      await sleep(1000);
      continue;
    }
    const found = page.items.find(
      (i) => i.role === role && i.name === name && (value === undefined || i.value === value),
    );
    if (found?.reachable) {
      if (before?.x === found.x && before?.y === found.y) return found;
      before = found;
      await sleep(300);
      continue;
    }
    before = undefined;
    if (found !== undefined) {
      const x = Math.round((page.box.l + page.box.r) / 2);
      phone(
        `input swipe ${x} ${found.below ? "1300" : "800"} ${x} ${found.below ? "800" : "1300"} 300`,
      );
    }
    await sleep(1000);
  }
  screenshot("not-found");
  writeFileSync(path.join(shots, "not-found.xml"), lastXml);
  writeFileSync(path.join(shots, "not-found.json"), JSON.stringify(page ?? null, null, 2));
  const there = page?.items.map((i) => `${i.role} "${i.name}"${i.value ? ` = "${i.value}"` : ""}`);
  throw new Error(
    `never saw ${what}. Last: ${wrong ?? "the page was read"}. On ${page?.path}: ${there?.join(", ")}`,
  );
}
async function tapOnPage(role, name, options) {
  const { x, y } = await onPage(role, name, options);
  phone(`input tap ${Math.round(x)} ${Math.round(y)}`);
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
/** Every reminder Android keeps: the event's id, minutes before, and how (1 is a notification). */
const reminders = () =>
  phone(
    "content query --uri content://com.android.calendar/reminders --projection event_id:minutes:method",
  )
    .split("\n")
    .filter((line) => line.startsWith("Row:"))
    .map((line) => ({
      event_id: /event_id=(\d+)/.exec(line)?.[1],
      minutes: /minutes=(-?\d+)/.exec(line)?.[1],
      method: /method=(\d+)/.exec(line)?.[1],
    }));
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
/** Open a link in the browser, as tapping it in a mail does. */
const browse = (link) =>
  phone(`am start -W -a android.intent.action.VIEW -d '${link}' -p ${BROWSER}`);
function close() {
  running = false;
  phone(`am force-stop ${APP}`);
}

/**
 * Stop the home screen, which Android starts again by itself. As the emulator boots it is sent a
 * key (android-emulator-runner does, to unlock it), and a home screen still starting may never
 * answer it, though it runs on. Android then holds back every key typed in any app, and asks again
 * and again whether to wait. What is left unanswered goes with the process.
 */
function freshHome() {
  const hung = adb("logcat", "-b", "system", "-d", "-v", "time")
    .split("\n")
    .filter((line) => /ActivityManager.*(ANR in|Reason:)/.test(line));
  console.log(hung.length === 0 ? "nothing hung while booting" : hung.join("\n"));
  const home = phone(
    "cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.HOME",
  )
    .trim()
    .split("\n")
    .at(-1);
  must(/^[\w.]+\/[\w.]+$/.test(home), `the home screen is ${home}`);
  phone(`am force-stop ${home.split("/")[0]}`);
}

/** THROWAWAY: freeze the home screen with a key it hasn't answered, as a slow boot does. */
async function provoke() {
  const launcher = "com.google.android.apps.nexuslauncher";
  console.log(adb("root").trim());
  await sleep(3000);
  adb("wait-for-device");
  phone("input keyevent KEYCODE_HOME");
  await sleep(3000);
  const pid = phone(`pidof ${launcher}`).trim();
  phone(`kill -STOP ${pid}`);
  const from = Date.now();
  phone("input keyevent 82 || true");
  console.log(`provoked: ${launcher} ${pid} is stopped; the key took ${Date.now() - from} ms`);
  await sleep(6000);
  console.log(phone(`grep State /proc/${pid}/status`).trim());
  console.log(adb("unroot").trim());
  await sleep(3000);
  adb("wait-for-device");
}

try {
  await provoke();
  // Before the log is emptied: it says what hung, and why.
  freshHome();
  // Room for all of the run, and none of what the emulator said as it booted.
  adb("logcat", "-G", "16M");
  adb("logcat", "-b", "all", "-c");
  // On such a system image web views can be read over DevTools, whatever the app says. The app says
  // nothing: on anybody's phone its pages can't be.
  must(phone("getprop ro.debuggable").trim() === "1", "the emulator's system is a debuggable one");
  adb("install", "-r", apk);

  // --- the address, and the pages ---
  await open();
  await see("Which WhenDoWe?", { seconds: 120 });
  screenshot("address");
  const [empty] = (await see("the address field", addressField)).words;
  must(empty === EXAMPLE, "the address field is empty, and shows an example");
  await typeAddress("http://10.0.2.2:9");
  await see(/^Nothing answered there/);
  screenshot("address-no-answer");
  // The link that makes the first account, where the instance has the app's part (rc74 M1):
  // pasted as somebody pastes the sign-in link they were sent.
  const setup = withApi
    ? execFileSync("node", [...node, "deploy/node/cli.ts", "setup-link"], { env, encoding: "utf8" })
    : "";
  await typeAddress(/https?:\/\/\S+/.exec(setup)?.[0] ?? INSTANCE);
  await see("App settings", { seconds: 90 });
  // The page's own words, which reach here only through the WebView.
  const page = (await (await fetch(`http://localhost:${PORT}/`)).text()).match(/<h1[^>]*>([^<]+)</);
  if (withApi) {
    await onPage("heading", "Make this instance yours", { seconds: 90 });
    await tapOnPage("field", "Your name");
    await sleep(1000);
    phone("input text Ada");
    // To the next field: the keyboard is over the page now, and may have moved it.
    phone("input keyevent KEYCODE_TAB");
    phone("input text ada@example.org");
    phone("input keyevent KEYCODE_ENTER");
    await sleep(3000);
  } else if (page?.[1] !== undefined) await onPage("heading", page[1].trim(), { seconds: 90 });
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
  // Straight on to connecting it; and left there, nothing is on, half or otherwise.
  await onPage("heading", "Connect this phone?", { seconds: 90 });
  screenshot("connect-page");
  must(ours().length === 0, "no calendar until the page has agreed");
  await tapOnPage("link", "Not now");
  await onPage("heading", "Your events", { seconds: 90 });
  must(!lastXml.includes("so what you add to it"), "nothing asks to be finished");
  await tap("App settings");
  await tap("Turn on the calendar", { scroll: true });
  await onPage("heading", "Connect this phone?", { seconds: 90 });
  await tapOnPage("button", "Connect");
  await see(/^On, and connected to your account/, { seconds: 90 });
  await see(/^Last synced/, { seconds: 90, scroll: true });
  await see("Nothing has been added to it.", { scroll: true });
  screenshot("settings-on");
  await tap("Back to WhenDoWe", { scroll: true });
  await see("App settings");
  // The same look at the screen that found the settings' button.
  must(!lastXml.includes("so what you add to it"), "the pages say nothing is missing");
  await tap("App settings");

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
    // --- what was added is saved ---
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
    // Added while it isn't connected, and said under the pages too, for somebody who hasn't been in
    // the settings since.
    insertEvent({ ...added, title: ["s", "Theatre from another app"], description: ["s", ""] });
    await tap("Back to WhenDoWe", { scroll: true });
    await see(/^This phone's calendar isn't connected any more/);
    screenshot("not-connected");
    await tap("Connect again");
    await onPage("heading", "Connect this phone?", { seconds: 90 });
    await tapOnPage("button", "Connect");
    await see(/^Last synced/, { seconds: 90, scroll: true });
    await syncNow();
    const again = eventsIn(calendar._id);
    console.log(again);
    must(count(again, "title=Cinema from another app") === 1, "gone to meanwhile: one entry");
    must(
      count(again, "title=Theatre from another app") === 1,
      "added while not connected: one too",
    );
    must(count(again, "title=") === count(before, "title=") + 1, "and nothing else has changed");
    must(
      JSON.parse(website("saved"))
        .map((s) => s.title)
        .join() === "Theatre from another app",
      "that one is saved now, and nothing a second time",
    );
    await tap("Back to WhenDoWe", { scroll: true });
    await see("App settings");
    must(!lastXml.includes("so what you add to it"), "the pages no longer ask to connect");
    await tap("App settings");
    await see("Theatre from another app", { scroll: true });
    screenshot("settings-synced");

    // --- a reminder set once, and what is added as yours (rc79 E3) ---
    must(reminders().length === 0, "no reminder until one is chosen");
    await tap("1 hour before", { scroll: true });
    await syncNow();
    const rings = (all, title) =>
      [...all.matchAll(new RegExp(`_id=(\\d+), title=${title}`, "g"))].map(
        ([, id]) =>
          reminders()
            .filter((r) => r.event_id === id)
            .map((r) => `${r.minutes} by ${r.method}`)
            .join() || "none",
      );
    must(rings(again, "Choir").join(" ") === "60 by 1 60 by 1", "Android has it for each date");
    must(rings(again, "Theatre").join() === "none", "and none for a maybe");
    await tap("Yours, in Your events", { scroll: true });
    await sleep(3000);
    screenshot("settings-choices");
    const savedThen = website("saved");
    insertEvent({ ...added, title: ["s", "Dentist from another app"], description: ["s", ""] });
    await syncNow();
    const yours = eventsIn(calendar._id);
    console.log(yours);
    must(count(yours, "title=Dentist from another app") === 1, "added as yours: one entry");
    must(rings(yours, "Dentist").join() === "60 by 1", "the event's own, with the reminder");
    must(website("saved") === savedThen, "and it isn't a maybe");
    await syncNow();
    must(eventsIn(calendar._id) === yours, "it stays that one entry");
    await tap("Never", { scroll: true });
    await syncNow();
    must(reminders().length === 0, "and none again, when that is chosen");

    // --- a link shared from another app opens the save form, and saves nothing by itself ---
    const targets = phone(
      "cmd package query-activities --brief -a android.intent.action.SEND -t text/plain",
    );
    must(targets.includes(APP), "the app is in the share menu");
    const savedBefore = website("saved");
    await share("Winter concert https://example.org/winter?a=1&b=2");
    await onPage("heading", "Save to What's on", { seconds: 90 });
    await onPage("field", "Title", { value: "Winter concert" });
    screenshot("shared-link");
    await onPage("field", "Link", { value: "https://example.org/winter?a=1&b=2" });
    close();
    await share("https://example.org/spring");
    await onPage("heading", "Save to What's on", { seconds: 120 });
    await onPage("field", "Link", { value: "https://example.org/spring" });
    screenshot("shared-link-cold");
    must(website("saved") === savedBefore, "sharing alone saves nothing");

    // --- shared while signed out: the form opens once somebody is signed in, and only once ---
    website("sign-out");
    close();
    await share("Autumn concert https://example.org/autumn");
    await onPage("heading", "Sign in to save this", { seconds: 120 });
    screenshot("shared-signed-out");
    const signIn = execFileSync(
      "node",
      [...node, "deploy/node/cli.ts", "sign-in-link", "ada@example.org"],
      { env, encoding: "utf8" },
    );
    await tap("App settings", { seconds: 60 });
    await tap("Change", { scroll: true });
    await typeAddress(/https?:\/\/\S+/.exec(signIn)?.[0]);
    await tapOnPage("button", "Continue", { seconds: 90 });
    await onPage("heading", "Save to What's on", { seconds: 90 });
    await onPage("field", "Title", { value: "Autumn concert" });
    await onPage("field", "Link", { value: "https://example.org/autumn" });
    screenshot("shared-after-signing-in");
    close();
    await open();
    await onPage("heading", "Your events", { seconds: 90 });
    // It would be opened as soon as this page had loaded, for somebody signed in.
    await sleep(5000);
    await onPage("heading", "Your events");
    must((await pageNow()).path === "/", "it is not opened a second time");
    must(website("saved") === savedBefore, "and nothing was saved");

    // --- signing in through the browser, and back: the app still there, and stopped meanwhile ---
    phone(
      "echo 'chrome --disable-fre --no-first-run --no-default-browser-check' > /data/local/tmp/chrome-command-line",
    );
    phone(`am set-debug-app --persistent ${BROWSER}`);
    // Or the first page is covered by its asking to send notifications.
    phone(`pm grant ${BROWSER} android.permission.POST_NOTIFICATIONS`);
    for (const stopped of [false, true]) {
      website("sign-out");
      close();
      const link = execFileSync(
        "node",
        [...node, "deploy/node/cli.ts", "sign-in-link", "ada@example.org"],
        { env, encoding: "utf8" },
      );
      browse(/https?:\/\/\S+/.exec(link)?.[0]);
      await sleep(5000);
      const asks = nodes().find(says("No thanks"));
      if (asks !== undefined) phone(`input tap ${asks.x} ${asks.y}`);
      await tapOnPage("button", "Continue", { seconds: 120, where: BROWSER });
      await onPage("heading", "Your events", { seconds: 90, where: BROWSER });
      await open();
      await tapOnPage("link", "Sign in", { seconds: 120 });
      await see("Open the browser");
      screenshot("sign-in");
      await tap("Open the browser");
      await onPage("heading", "Sign the app in as ada@example.org?", {
        seconds: 90,
        where: BROWSER,
      });
      screenshot("continue-in-the-app");
      if (stopped) close();
      await tapOnPage("button", "Continue in the app", { where: BROWSER });
      await onPage("heading", "Your events", { seconds: 120 });
      running = true;
      must(
        (await pageNow()).path === "/",
        `signed in by the browser${stopped ? ", from a stop" : ""}`,
      );
      screenshot("signed-in-by-the-browser");
    }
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
