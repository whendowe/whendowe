// SPDX-License-Identifier: AGPL-3.0-or-later
import type { StoragePort } from "../db/port.js";
import { type EventAccess, listAgreedEventsFor } from "../events/event.js";
import {
  type AnsweringShows,
  answeringShows,
  canSee,
  listParticipantsOn,
  namesFor,
  type ParticipantView,
  seesEveryone,
  titleFor,
} from "../events/participation.js";
import {
  type Arrival,
  type Attendance,
  arrivalCounts,
  attendanceSchema,
  setAttendance,
} from "../events/response.js";
import type { ThreadAccess } from "../plans/thread.js";
import { firstOn } from "../recurrence.js";
import { answeringShowsLine, type Html, html, namePicture } from "./layout.js";
import { whenTime } from "./whose-clock.js";

// Once a question is decided, its answers are its events' attendance (DESIGN §10 rc73 *A yes to
// the chosen time is Going*). A vote link and a shared link's claimed name show it under what was
// decided, for that one person: whether they're coming to each event they're on, three buttons
// that save per tap, and who's coming as far as the event lets them see (rc69). The page renders;
// the tap is a POST to the page's own path, with the page's own fields.

const BUTTON: Record<Attendance, string> = {
  going: "Going",
  maybe: "Maybe",
  not_going: "Can't make it",
};
const MINE: Record<Attendance, string> = {
  going: "You're going",
  maybe: "You said maybe",
  not_going: "You can't make it",
};
const TALLY: Record<Attendance, string> = {
  going: "going",
  maybe: "maybe",
  not_going: "can't make it",
};
/** The answer each stands in for, so the buttons and stickers look as the question's did. */
const LOOKS = { going: "yes", maybe: "ifneedbe", not_going: "no" } as const;

/** rc42: why this link can't answer; rc60: an instance that sends no email doesn't mention any. */
const notThisWay = (noMail: boolean) =>
  `Answers here count only ${noMail ? "" : "from a link sent to your own email, or "}signed in, so this link can't change yours.`;

/**
 * The part itself, or "" when nothing decided is still on that this person is on: only events
 * scheduled now have buttons, whatever the lines above say was cancelled or deleted.
 */
export async function comingPart(
  storage: StoragePort,
  access: ThreadAccess,
  page: {
    /** Where the buttons post, and the fields that say who is answering. */
    readonly action: string;
    readonly hidden: Readonly<Record<string, string>>;
    /** How an answer from this page arrives (rc42). */
    readonly arrival: Arrival | null;
    /**
     * Whether the lines above list several events, cancelled and deleted ones too: then each
     * one still on says here which it is, even when it is the only one left.
     */
    readonly several: boolean;
    /** rc73: they are in several zones, so each says its own. */
    readonly zoned: boolean;
    /** rc60: this instance sends no email. */
    readonly noMail: boolean;
  },
): Promise<Html | string> {
  const events = await listAgreedEventsFor(storage, access.thread.id, access.personId);
  if (events.length === 0) return "";
  // rc42: a link that can't answer an event for someone doesn't show their answer to it either.
  const open = events.filter((e) => arrivalCounts(e, page.arrival));
  const refused =
    open.length < events.length ? html`<p class="muted">${notThisWay(page.noMail)}</p>` : "";
  if (open.length === 0) return refused;
  const people = await listParticipantsOn(
    storage,
    open.map((e) => e.event.id),
    access.personId,
  );
  const shows = new Map<string, AnsweringShows>();
  for (const e of open) shows.set(e.event.id, await answeringShows(storage, e));
  const parts = open.map((e) =>
    eventPart(
      e,
      people.filter((p) => p.eventId === e.event.id),
      page,
      shows.get(e.event.id) ?? null,
    ),
  );
  return html`${parts}<p class="muted small">Each tap is saved as you make it.</p>${refused}`;
}

/** Whether you're coming, in words, or that you haven't said. */
export const comingState = (mine: Attendance | null): Html =>
  mine === null
    ? html`Are you coming? <strong class="attn small">Not answered</strong>`
    : html`${MINE[mine]}`;

function eventPart(
  access: EventAccess,
  people: readonly ParticipantView[],
  page: {
    readonly action: string;
    readonly hidden: Readonly<Record<string, string>>;
    readonly several: boolean;
    readonly zoned: boolean;
  },
  shows: AnsweringShows,
): Html {
  const { event, participation } = access;
  const mine = participation.attendance;
  const state = comingState(mine);
  const heading = page.several
    ? html`<h2>${titleFor(event, participation)}, ${whenTime(firstOn(event), page.zoned)}</h2><p><strong>${state}</strong></p>`
    : html`<h2>${state}</h2>`;
  return html`<form class="stack coming" method="post" action="${page.action}">
  ${Object.entries(page.hidden).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}" />`)}<input type="hidden" name="event" value="${event.id}" />
  ${heading}
  <div class="seg answer" role="group" aria-label="Are you coming?">${attendanceSchema.options.map(
    (a) =>
      html`<button type="submit" data-answer="${LOOKS[a]}" name="attendance" value="${a}" aria-pressed="${String(mine === a)}">${BUTTON[a]}</button>`,
  )}</div>${answeringShowsLine(shows)}
  ${whoIsComing(access, people)}
</form>`;
}

/**
 * How many are coming, for everyone, and who said what, as rc69 lets this person see: only those
 * who answered, so nobody is named here for merely being on it. On a verified event an answer
 * given there comes with its address (rc42, rc82).
 */
function whoIsComing(access: EventAccess, people: readonly ParticipantView[]): Html {
  const { event, participation } = access;
  const said = attendanceSchema.options.map((a) => ({
    a,
    people: people
      .filter((p) => p.attendance === a)
      .sort(
        (x, y) =>
          Number(y.personId === participation.personId) -
          Number(x.personId === participation.personId),
      ),
  }));
  const counts = said
    .filter((s) => s.people.length > 0)
    .map((s) => `${s.people.length} ${TALLY[s.a]}`);
  const sees = namesFor(access, people);
  const stickers = said.flatMap((s) =>
    s.people
      .filter((p) => sees(p.personId))
      .map((p) => {
        const you = p.personId === participation.personId;
        const address =
          event.verifiedAt === null || p.shown.email === null
            ? ""
            : html` <span class="small">${p.shown.email}</span>`;
        return html`<li class="a-${LOOKS[s.a]}">${namePicture(p.shown.pictureId ?? null)}${you ? "you" : p.shown.name}${address}<span class="vh">: ${TALLY[s.a]}</span></li>`;
      }),
  );
  const namesPeople = canSee(participation.visibility, "participants");
  const hint =
    !namesPeople || seesEveryone(event, participation)
      ? ""
      : html`<p class="muted small">${
          event.peopleShown === "answered"
            ? "You'll see who once you say Going or Maybe."
            : "Only its organizers see who."
        }</p>`;
  return html`<div class="said"><p><strong>${counts.length === 0 ? "Nobody has answered yet" : counts.join(" · ")}</strong></p>${
    namesPeople && stickers.length > 0 ? html`<ul class="said-people">${stickers}</ul>` : ""
  }${hint}</div>`;
}

export type ComingAnswer =
  | {
      readonly kind: "recorded";
      readonly access: EventAccess;
      readonly attendance: Attendance;
    }
  | { readonly kind: "refused"; readonly message: string; readonly status: 400 | 409 };

/**
 * A tap on one of those buttons, or null when the form is for something else. The event must be
 * one this question became and still stands, looked up afresh: a link to a question answers for
 * nothing else its person is on (§13). setAttendance checks how the answer arrived (rc42).
 */
export async function answerComing(
  storage: StoragePort,
  access: ThreadAccess,
  form: Record<string, unknown>,
  input: { readonly arrival: Arrival | null; readonly now: string; readonly noMail: boolean },
): Promise<ComingAnswer | null> {
  if (typeof form.event !== "string") return null;
  const attendance = attendanceSchema.safeParse(form.attendance);
  if (!attendance.success)
    return { kind: "refused", message: "Pick one of the answers.", status: 400 };
  const events = await listAgreedEventsFor(storage, access.thread.id, access.personId);
  const on = events.find((e) => e.event.id === form.event);
  const closed = "This isn't taking answers any more, so nothing was saved.";
  if (on === undefined) return { kind: "refused", message: closed, status: 409 };
  const result = await setAttendance(storage, on, {
    attendance: attendance.data,
    now: input.now,
    arrival: input.arrival,
  });
  if (result.kind === "recorded")
    return { kind: "recorded", access: on, attendance: attendance.data };
  return {
    kind: "refused",
    message: result.kind === "forbidden" ? notThisWay(input.noMail) : closed,
    status: 409,
  };
}
