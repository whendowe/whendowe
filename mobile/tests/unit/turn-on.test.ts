// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { askToConnect, finishConnecting, makeIfNone } from "../../src/calendar/turn-on";
import { getKept, keep, onKept, readConnecting, readKey } from "../../src/keep";
import { calendarNow, NOTHING_KEPT } from "../../src/kept";

// Turning the calendar on, through the app's own files and protected storage, on a phone whose
// native parts are these.

const phone = vi.hoisted(() => ({
  files: new Map<string, string>(),
  secrets: new Map<string, string>(),
  calendars: [] as string[],
  granted: true,
  full: false,
}));
vi.mock("expo-constants", () => ({ default: { expoConfig: { name: "WhenDoWe Test" } } }));
vi.mock("expo-file-system", () => ({
  Paths: { document: "" },
  File: class {
    constructor(
      readonly dir: string,
      readonly name: string,
    ) {}
    get exists() {
      return phone.files.has(this.name);
    }
    textSync = () => phone.files.get(this.name);
    create = () => {
      if (phone.full) throw new Error("no space left");
    };
    writeSync = (text: string) => phone.files.set(this.name, text);
    moveSync = (to: { name: string }) => phone.files.set(to.name, phone.files.get(this.name) ?? "");
  },
}));
vi.mock("expo-secure-store", () => ({
  getItemAsync: async (name: string) => phone.secrets.get(name) ?? null,
  setItemAsync: async (name: string, text: string) => void phone.secrets.set(name, text),
  deleteItemAsync: async (name: string) => void phone.secrets.delete(name),
}));
vi.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  digest: async (_: string, bytes: Uint8Array) => createHash("sha256").update(bytes).digest(),
  getRandomBytes: (n: number) => new Uint8Array(n).fill(7),
  randomUUID: () => "a-uuid",
}));
vi.mock("expo-calendar", () => ({
  CalendarAccessLevel: { OWNER: "owner" },
  EntityTypes: { EVENT: "event" },
  requestCalendarPermissions: async () => ({ granted: phone.granted, canAskAgain: true }),
  getCalendarPermissions: async () => ({ granted: phone.granted, canAskAgain: true }),
  createCalendar: async () => {
    phone.calendars.push("7");
    return { id: "7" };
  },
  ExpoCalendar: {
    get: async (id: string) => ({
      name: "org.whendowe.app",
      source: { isLocalAccount: true, name: "WhenDoWe Test" },
      delete: async () => {
        phone.calendars = phone.calendars.filter((c) => c !== id);
      },
    }),
  },
  ExpoCalendarEvent: {},
}));

const HOME = "https://a.example";
const CODE = "c".repeat(43);
const KEY = "k".repeat(43);
const ACCOUNT = "a".repeat(43);
const answering = (status: number, body: unknown) => {
  const get = vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", get);
  return get;
};
const now = () => calendarNow(getKept(), "off");

beforeEach(() => {
  phone.secrets.clear();
  phone.calendars = [];
  phone.granted = true;
  phone.full = false;
  keep({ ...NOTHING_KEPT, instance: HOME });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test("asking makes no calendar: somebody who leaves the page has turned nothing on", async () => {
  const page = await askToConnect(HOME, "Pixel 9", "dev");
  expect(page).toMatch(/^https:\/\/a\.example\/app\/connect\?challenge=/);
  expect(phone.calendars).toEqual([]);
  expect(now()).toBe("off");
});

test("once the page has agreed, the calendar is there and connected in one step", async () => {
  await askToConnect(HOME, "Pixel 9", "dev");
  // Nothing of the asking is kept but in protected storage, so an app that was stopped meanwhile
  // goes on as one that wasn't.
  const secret: unknown = JSON.parse((await readConnecting()) ?? "null");
  const get = answering(200, { key: KEY, account: ACCOUNT });
  const seen: string[] = [];
  const stop = onKept(() => seen.push(now()));
  await finishConnecting(HOME, CODE);
  stop();
  expect(seen).toEqual(["on"]);
  expect(getKept()).toMatchObject({
    calendar: "7",
    connection: { account: `${HOME} ${ACCOUNT}`, ended: false },
  });
  expect(await readKey()).toBe(KEY);
  expect(secret).toMatchObject({ verifier: expect.stringMatching(/^[\w-]{43}$/) });
  expect(JSON.parse(String(get.mock.calls[0]?.[1]?.body))).toMatchObject({ code: CODE });
  expect(await readConnecting()).toBeNull();
});

test("connecting again keeps the calendar there is", async () => {
  const old = { account: `${HOME} ${ACCOUNT}`, id: "old", ended: true };
  keep({ calendar: "3", connection: old, syncedAt: "2026-12-24T12:00:00.000Z" });
  expect(now()).toBe("ended");
  await askToConnect(HOME, "Pixel 9", "dev");
  answering(200, { key: KEY, account: ACCOUNT });
  await finishConnecting(HOME, CODE);
  expect(phone.calendars).toEqual([]);
  expect(getKept()).toMatchObject({ calendar: "3", connection: { id: "a-uuid", ended: false } });
  expect(now()).toBe("on");
});

test("a refused code, or one nobody here asked for in the last hour, connects nothing", async () => {
  const get = answering(400, { error: "code" });
  await expect(finishConnecting(HOME, CODE)).rejects.toThrow();
  expect(get).not.toHaveBeenCalled();

  await askToConnect(HOME, "Pixel 9", "dev");
  await expect(finishConnecting(HOME, CODE)).rejects.toThrow("400");

  await askToConnect(HOME, "Pixel 9", "dev");
  vi.useFakeTimers({ now: Date.now() + 60 * 60 * 1000 });
  await expect(finishConnecting(HOME, CODE)).rejects.toThrow();
  expect(get).toHaveBeenCalledTimes(1);
  expect(phone.calendars).toEqual([]);
  expect(getKept().connection).toBeNull();
});

test("another instance chosen meanwhile doesn't get this one's key", async () => {
  await askToConnect(HOME, "Pixel 9", "dev");
  const get = answering(200, { key: KEY, account: ACCOUNT });
  keep({ instance: "https://b.example" });
  await expect(finishConnecting(HOME, CODE)).rejects.toThrow();
  expect(get).not.toHaveBeenCalled();
  expect(getKept().connection).toBeNull();
});

test("the calendar refused after the page agreed: connected, and only it is left to make", async () => {
  await askToConnect(HOME, "Pixel 9", "dev");
  answering(200, { key: KEY, account: ACCOUNT });
  phone.granted = false;
  await expect(finishConnecting(HOME, CODE)).rejects.toThrow("Android");
  expect(now()).toBe("off");
  expect(getKept().connection).toMatchObject({ ended: false });
  phone.granted = true;
  await makeIfNone();
  expect(now()).toBe("on");
  expect(phone.calendars).toEqual(["7"]);
});

test("a calendar whose id can't be kept doesn't stay", async () => {
  phone.full = true;
  await expect(makeIfNone()).rejects.toThrow("space");
  expect(phone.calendars).toEqual([]);
  expect(getKept().calendar).toBeNull();
});
