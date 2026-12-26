// SPDX-License-Identifier: AGPL-3.0-or-later
import { findEventForParticipant, listHistory } from "../events/event.js";
import {
  canSee,
  canSeeField,
  type EventPart,
  listParticipantChanges,
  listParticipants,
  namesFor,
  SOMEONE,
  titleFor,
} from "../events/participation.js";
import { toldBy } from "../events/tell.js";
import { recentHistory } from "../people/capability.js";
import { findGroupForMember, listMembers } from "../people/group.js";
import type { Shown } from "../people/person.js";
import { eventCopy, minuteOf } from "../people/problem.js";
import { addedText } from "../people/problem-added.js";
import { listPlans } from "../plans/plan.js";
import { findThreadForMember, memberName } from "../plans/thread.js";
import { whenText } from "../plans/weeks.js";
import { changeWords, stamp, withTimes } from "./change-words.js";
import { EVENTS_PATH, PLANS_PATH } from "./layout.js";
import { aboutOf, aboutPath } from "./page-pattern.js";
import type { AuthDeps } from "./routes/auth.js";
import { describeRRule, formatWhen, mayLongHistory, VALUE_WORDS } from "./routes/events.js";

// The event, question or group a report is about (DESIGN §10 *Report a problem*, rc77 B4), in
// words, as its reporter may see it now: read through the same checks as its own page, at their
// own tier, so a report tells its reader nothing the reporter couldn't. The browser only says
// which one; every word of it is read here, when it is shown and again when it is sent.

const MAX_HISTORY = 50;

/** "/events/<id>" from an address on this instance, whole or only its path; null for any other. */
export function typedAbout(typed: string, publicBaseUrl: string): string | null {
  const base = new URL(publicBaseUrl);
  if (!URL.canParse(typed.trim(), publicBaseUrl)) return null;
  const url = new URL(typed.trim(), base);
  return url.origin === base.origin ? aboutPath(url.pathname) : null;
}

export interface About {
  readonly path: string;
  readonly name: "event" | "question" | "group";
  readonly text: string;
}

/** What a report would say of it; null when it isn't there for this person, or can't be read. */
export async function aboutFor(
  deps: AuthDeps,
  personId: string,
  path: string | null,
): Promise<About | null> {
  const asked = path === null ? null : aboutOf(path);
  if (asked === null) return null;
  const { kind, id } = asked;
  try {
    const [name, lines] =
      kind === EVENTS_PATH
        ? (["event", await eventLines(deps, personId, id)] as const)
        : kind === PLANS_PATH
          ? (["question", await questionLines(deps, personId, id)] as const)
          : (["group", await groupLines(deps, personId, id)] as const);
    const text = lines === null ? undefined : addedText(lines.join("\n"));
    return text === undefined ? null : { path: `${kind}/${id}`, name, text };
  } catch {
    // The page that failed may have failed reading this very thing: the rest is still reported.
    return null;
  }
}

/** As the pages write a person: their name, and their address only where it is shown. */
const nameOf = (s: Shown): string => (s.email === null ? s.name : `${s.name} <${s.email}>`);
const COMING = { going: "going", maybe: "maybe", not_going: "can't make it" } as const;

async function eventLines(
  deps: AuthDeps,
  personId: string,
  id: string,
): Promise<readonly string[] | null> {
  const access = await findEventForParticipant(deps.storage, id, personId);
  if (access === null || access.participation.visibility === "HIDDEN") return null;
  const { event, participation: me } = access;
  const see = (part: EventPart) => canSee(me.visibility, part);
  // Who is named is the event page's rule (rc69, rc70), in what is stored and in the history.
  const people = see("participants") ? await listParticipants(deps.storage, id, personId) : [];
  const told = see("participants") ? await toldBy(deps.storage, id, personId) : new Set<string>();
  const named = see("participants") ? namesFor(access, people, told) : () => true;
  const name = (who: string | null, shown: Shown | null) =>
    nameOf(shown === null || (who !== null && !named(who)) ? SOMEONE : shown);

  const edits = withTimes(event, await listHistory(deps.storage, access)).flatMap((h) => {
    const change = Object.fromEntries(
      Object.entries(h.change).filter(([field]) => canSeeField(me.visibility, field)),
    );
    if (Object.keys(change).length === 0) return [];
    const words = changeWords(change, h.after, VALUE_WORDS).join(", ");
    const by = h.actorId.startsWith("calendar:") ? "its calendar" : name(h.actorId, h.actor);
    const proposer = h.proposedBy === null ? null : name(h.proposedById, h.proposedBy);
    const did =
      h.revision === 1
        ? "created it"
        : proposer !== null
          ? `accepted ${proposer}'s change: ${words}`
          : `${words}${h.source === "inbound_sync" ? " (in Google)" : ""}`;
    return [{ at: h.at, line: `${by} ${did}` }];
  });
  const moves = see("participants") ? await listParticipantChanges(deps.storage, access) : [];
  const history = [
    ...edits,
    ...moves.map((h) => {
      const whom = name(h.personId, h.person);
      const line =
        h.actorId === h.personId
          ? `${whom} ${h.action === "added" ? "joined" : "left"}`
          : `${name(h.actorId, h.actor)} ${h.action} ${whom}`;
      return { at: h.at, line };
    }),
  ].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  const { shown } = recentHistory(history, deps.now(), await mayLongHistory(deps, personId));
  const copy = await eventCopy(deps.storage, id, personId);
  const seen = people.filter((p) => named(p.personId));
  const answer = me.attendance === null ? "no answer yet" : COMING[me.attendance];

  return [
    `Event: ${titleFor(event, me)}`,
    `Id: ${event.id}`,
    `Status: ${event.status}`,
    `When: ${formatWhen(event)}`,
    ...(event.rrule === null ? [] : [`Repeats: ${describeRRule(event.rrule)}`]),
    ...(see("location") && event.location !== null ? [`Place: ${event.location}`] : []),
    ...(event.verifiedAt === null ? [] : ["Answers are verified"]),
    `The reporter: may ${me.editTier}, sees ${me.visibility}, ${answer}`,
    ...(seen.length === 0 ? [] : ["Taking part:"]),
    ...seen.map((p) =>
      [
        `- ${nameOf(p.shown)}`,
        ...(p.editTier === "edit" ? ["can edit"] : []),
        // Who is coming is on the event's page while it is on.
        ...(p.attendance === null || event.status !== "scheduled" ? [] : [COMING[p.attendance]]),
      ].join(", "),
    ),
    ...(people.length > seen.length ? [`- and ${people.length - seen.length} more`] : []),
    ...(see("description") && event.description !== null
      ? ["Notes on it:", event.description]
      : []),
    ...(copy === null
      ? ["In the reporter's Google calendar: no copy"]
      : [
          `In the reporter's Google calendar: ${copy.state}, ${minuteOf(copy.at)}`,
          ...(copy.failure === null ? [] : [`The sync's last failure with it: ${copy.failure}`]),
          ...(copy.retryAt === null ? [] : [`Tried again: ${minuteOf(copy.retryAt)}`]),
        ]),
    "History, newest first:",
    ...shown.slice(0, MAX_HISTORY).map((h) => `- ${stamp(h.at, event.tzid)}: ${h.line}`),
  ];
}

const ANSWER = { yes: "yes", ifneedbe: "if need be", no: "no" } as const;

async function questionLines(
  deps: AuthDeps,
  personId: string,
  id: string,
): Promise<readonly string[] | null> {
  const access = await findThreadForMember(deps.storage, id, personId);
  if (access === null) return null;
  const { thread, members } = access;
  const names = new Map(members.map((m) => [m.personId, memberName(m)]));
  const who = (person: string) => names.get(person) ?? "someone who has left";
  // Not the reporter's own draft: nobody else on the question sees it, and it isn't asked yet.
  const options = (await listPlans(deps.storage, access)).filter((p) => p.status !== "draft");
  return [
    `Question: ${thread.name}`,
    `Id: ${thread.id}`,
    `Made: ${minuteOf(thread.createdAt)}`,
    `Time zone: ${thread.tzid}`,
    ...(thread.verifiedAt === null ? [] : ["Answers are verified"]),
    `People: ${members.map((m) => `${memberName(m)}${m.personId === thread.organizerId ? " (organizer)" : ""}`).join(", ")}`,
    ...options.flatMap((p) => [
      `Option ${p.letter ?? "?"}: ${p.name}, ${p.status}`,
      ...p.events.map((e) => `- ${e.title}, ${whenText(e)}`),
      `- answers: ${p.votes.map((v) => `${who(v.personId)} ${ANSWER[v.answer]}`).join(", ") || "none yet"}`,
      ...(p.sentAt === null ? [] : [`- sent ${minuteOf(p.sentAt)} by ${who(p.authorId)}`]),
      ...(p.decidedAt === null ? [] : [`- decided ${minuteOf(p.decidedAt)}`]),
    ]),
  ];
}

async function groupLines(
  deps: AuthDeps,
  personId: string,
  id: string,
): Promise<readonly string[] | null> {
  const membership = await findGroupForMember(deps.storage, id, personId);
  if (membership === null) return null;
  const { group, role } = membership;
  return [
    `Group: ${group.name}`,
    `Id: ${group.id}`,
    `Made: ${minuteOf(group.createdAt)}`,
    `The reporter is its ${role}`,
    "Members:",
    ...(await listMembers(deps.storage, membership)).map((m) => `- ${nameOf(m.shown)}, ${m.role}`),
  ];
}
