// SPDX-License-Identifier: AGPL-3.0-or-later

import { type ServerType, serve } from "@hono/node-server";
import { createClient } from "@libsql/client";
import { z } from "zod";
import { type StoragePort, stmt } from "../../src/db/port.js";
import { sqliteStoragePort } from "../../src/db/sqlite.js";
import { createEvent } from "../../src/events/event.js";
import { SIGNED_IN } from "../../src/events/response.js";
import { createGroup, findGroupForMember } from "../../src/people/group.js";
import { issueLoginToken } from "../../src/people/login.js";
import { findOrCreatePerson, setAccountHandle } from "../../src/people/person.js";
import { castVote, createPollThread } from "../../src/plans/plan.js";
import { findThreadForMember } from "../../src/plans/thread.js";
import { issueVoteLinks } from "../../src/plans/vote-link.js";
import { createApp } from "../../src/web/app.js";
import { CONFIRM_PATH } from "../../src/web/routes/auth.js";
import { VOTE_PATH } from "../../src/web/routes/respond.js";
import { loadMigrationSql } from "../conftest.js";
import { closed } from "./closed.js";

// A busy person's account behind the app itself, for what only shows with a lot on the page
// (fits.spec.ts, page-speed.spec.ts): someone who organizes three groups and most of their evenings, and follows a
// dance school's calendar. More than nearly anyone has, so a page that is fine here is fine.

const PEOPLE = 24;
const EVENTS = 150;
const SERIES = 12;
const QUESTIONS = 8;
const FOLLOWED = 400;

const DAY = 24 * 60 * 60 * 1000;
const ZONE = "Europe/Prague";

export interface Busy {
  readonly origin: string;
  /** The session cookie's name and value. */
  readonly cookie: { readonly name: string; readonly value: string };
  /** The pages to open, by what they are. */
  readonly pages: Readonly<Record<string, string>>;
  /** How often the app has waited for storage since this was last asked; overlapping calls once. */
  waits(): number;
  close(): Promise<void>;
}

/** Storage that takes a while to answer, as a database over a network does, and how often. */
function slowed(inner: StoragePort, ms: number) {
  let waits = 0;
  let open = 0;
  const wait = async <T>(work: () => Promise<T>): Promise<T> => {
    if (open === 0) waits += 1;
    open += 1;
    try {
      if (ms > 0) await new Promise((done) => setTimeout(done, ms));
      return await work();
    } finally {
      open -= 1;
    }
  };
  const storage: StoragePort = {
    query: (s) => wait(() => inner.query(s)),
    batch: (all) => wait(() => inner.batch(all)),
  };
  return {
    storage,
    waits: () => {
      const was = waits;
      waits = 0;
      return was;
    },
  };
}

async function seed(storage: StoragePort, now: string) {
  const day = (n: number) => new Date(Date.parse(now) + n * DAY).toISOString().slice(0, 10);
  const people: string[] = [];
  for (let i = 0; i < PEOPLE; i += 1) {
    const { id } = await findOrCreatePerson(storage, `person-${i}@example.org`, { now });
    await setAccountHandle(storage, id, `Person ${i}`);
    people.push(id);
  }
  const [me = "", ...others] = people;
  const groups: string[] = [];
  for (let g = 0; g < 3; g += 1) {
    const { id } = await createGroup(storage, { name: `Group ${g}`, creatorId: me, now });
    groups.push(id);
    await storage.batch(
      others
        .filter((_, i) => i % 3 !== g)
        .map((p) =>
          stmt(
            "INSERT INTO group_member (group_id, person_id, role, joined_at) VALUES (?, ?, 'member', ?)",
            id,
            p,
            now,
          ),
        ),
    );
  }
  const memberships = await Promise.all(groups.map((g) => findGroupForMember(storage, g, me)));
  const events: string[] = [];
  for (let i = 0; i < EVENTS; i += 1) {
    const start = day(Math.floor((i * 300) / EVENTS) - 20);
    const { id } = await createEvent(storage, {
      creatorId: me,
      group: i % 2 === 0 ? (memberships[i % 3] ?? null) : null,
      fields: {
        title: `Evening number ${i}`,
        description: "Bring something to share.",
        location: "The usual place, Brno",
        allDay: false,
        startLocal: `${start}T19:00`,
        endLocal: `${start}T22:00`,
        tzid: ZONE,
        ...(i < SERIES ? { rrule: "FREQ=WEEKLY" } : {}),
      },
      people:
        i % 2 === 0
          ? []
          : others
              .slice(0, 8)
              .map((personId) => ({ personId, editTier: "view", visibility: "FULL" })),
      now,
    });
    events.push(id);
  }
  const questions: string[] = [];
  for (let q = 0; q < QUESTIONS; q += 1) {
    const asked = others.slice(0, 12);
    const { threadId, planIds } = await createPollThread(storage, {
      creatorId: me,
      group: null,
      fields: {
        title: `Dinner ${q}`,
        location: null,
        description: null,
        allDay: false,
        tzid: ZONE,
      },
      candidates: [0, 1, 2, 3, 4].map((o) => ({
        startLocal: `${day(10 + q + o)}T19:00`,
        endLocal: `${day(10 + q + o)}T22:00`,
      })),
      people: asked,
      now,
    });
    questions.push(threadId);
    for (const [i, person] of asked.slice(0, 8).entries()) {
      const access = await findThreadForMember(storage, threadId, person);
      if (access === null) throw new Error("asked");
      for (const [o, planId] of planIds.entries())
        await castVote(storage, access, {
          planId,
          answer: (i + o) % 3 === 0 ? "no" : "yes",
          now,
          arrival: SIGNED_IN,
        });
    }
  }
  const calendar = "0190a000-0000-7000-8000-00000000ca01";
  await storage.batch([
    stmt(
      "INSERT INTO followed_calendar (id, url, name, fetched_at, created_at) VALUES (?, 'https://dance.example/cal.ics', 'Dance school', ?, ?)",
      calendar,
      now,
      now,
    ),
    stmt(
      "INSERT INTO calendar_follow (id, calendar_id, person_id, group_id, name, colour, created_at) VALUES ('follow', ?, ?, NULL, NULL, 'f1', ?)",
      calendar,
      me,
      now,
    ),
    ...Array.from({ length: FOLLOWED }, (_, i) =>
      stmt(
        `INSERT INTO followed_event (calendar_id, uid, title, location, description, url, start_local, end_local, tzid, all_day, status)
         VALUES (?, ?, ?, 'The hall', 'Everyone is welcome.', NULL, ?, ?, ?, 0, 'confirmed')`,
        calendar,
        `social-${i}`,
        `Social ${i}`,
        `${day(Math.floor(i / 4))}T${String(12 + (i % 4) * 2)}:00:00`,
        `${day(Math.floor(i / 4))}T${String(13 + (i % 4) * 2)}:00:00`,
        ZONE,
      ),
    ),
  ]);
  const asked = await findThreadForMember(storage, questions[0] ?? "", me);
  if (asked === null) throw new Error("question");
  const links = await issueVoteLinks(storage, asked, { now });
  if (links.kind !== "issued") throw new Error(links.kind);
  const vote = links.links.at(-1)?.token ?? "";
  return { me, groups, events, questions, vote };
}

/** `storageMs`: how long each storage call waits for its answer. */
export async function busyAccount(storageMs = 0): Promise<Busy> {
  const client = createClient({ url: ":memory:" });
  for (const sql of await loadMigrationSql()) await client.executeMultiple(sql);
  const storage = sqliteStoragePort(client);
  const now = () => new Date().toISOString();
  const s = await seed(storage, now());

  const slow = slowed(storage, storageMs);
  const app = createApp({
    auth: {
      storage: slow.storage,
      mail: { send: () => Promise.resolve() },
      publicBaseUrl: "http://localhost",
      secureCookies: false,
      now,
    },
  });
  const issued = await issueLoginToken(storage, "person-0@example.org", { now: now() });
  if (!issued.ok) throw new Error("no link");
  const signedIn = await app.request(CONFIRM_PATH, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ t: issued.token }).toString(),
  });
  const [name = "", value = ""] =
    signedIn.headers
      .getSetCookie()
      .map((c) => c.split(";")[0]?.split("=") ?? [])
      .find(([n]) => n === "wdw_session") ?? [];
  if (value === "") throw new Error("not signed in");

  const server = await new Promise<ServerType>((started) => {
    const made = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, () => started(made));
  });
  const { port } = z.object({ port: z.number() }).parse(server.address());
  return {
    origin: `http://localhost:${port}`,
    cookie: { name, value },
    pages: {
      home: "/",
      calendar: "/?view=calendar",
      hours: `/?view=calendar&hours=${now().slice(0, 10)}`,
      "what's on": "/whats-on",
      event: `/events/${s.events[31] ?? ""}`,
      question: `/plans/${s.questions[0] ?? ""}`,
      group: `/groups/${s.groups[0] ?? ""}`,
      "new event": "/events/new",
      "a guest's question": `${VOTE_PATH}?t=${encodeURIComponent(s.vote)}`,
    },
    waits: slow.waits,
    close: () => closed(server),
  };
}
