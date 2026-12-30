// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { StoragePort } from "../../db/port.js";
import type { Answer } from "../../events/poll.js";
import { SHARED_LINK, SIGNED_IN } from "../../events/response.js";
import { decidedEntries } from "../../feeds/feed.js";
import { LOGIN_TOKEN_TTL_MS } from "../../people/login.js";
import { normalizeEmail } from "../../people/person.js";
import type { Plan, QuestionStep } from "../../plans/plan.js";
import {
  claimName,
  joinByShareLink,
  moveGuest,
  questionAsOutsider,
  resolveClaim,
  resolveShareLink,
  SHARE_LINK_TTL_MS,
  type SharedQuestion,
} from "../../plans/share.js";
import {
  findThreadForMember,
  memberName,
  type ThreadAccess,
  ThreadInputError,
  type ThreadMember,
} from "../../plans/thread.js";
import { nameStep, whatComesNext } from "../after-answer.js";
import { answerComing, comingPart } from "../coming.js";
import { type Html, html, PLANS_PATH } from "../layout.js";
import { askedLine, busyAssets, busyAttrs, PLAN_STYLE } from "../plan-editor.js";
import { type AppEnv, page, rejectedPage, type SignedIn, verifyFormCsrf } from "../session.js";
import { clockLine, zonesOf } from "../whose-clock.js";
import { clearThisDevice, keepCopy } from "./app-shell.js";
import { type AuthDeps, invitedOnlyOf, notSent, sendSignInLink, sendUnsaid } from "./auth.js";
import {
  type Answers,
  type Asked,
  answerPart,
  applyAnswers,
  calendarFile,
  deadLink,
  decidedPart,
  EVENT_ICS,
  icsHref,
  linkPage,
  NOT_ASKED,
  noteList,
  questionPreview,
  readAnswers,
  readAsked,
  readToken,
  readTook,
  sendEventReceipt,
  sensitive,
  setAsked,
  timesOf,
  todayIn,
  tookParam,
  type VoteValue,
} from "./respond.js";

// The shared link's page (DESIGN §10 rc25, rc29; slice L1): one link for a question, pasted
// into a group chat.
//
//   GET  /s?t=…          the page — renders, NEVER changes anything (a chat app fetches
//                        every pasted link to draw its card; §13)
//   POST /s              answer: signed in, join and vote; otherwise claim a name and vote,
//                        or vote again as the name this browser claimed
//   POST /s/forget       "Not you?": this browser forgets its claim on this question
//   POST /s/confirm      Confirm with email (rc30): a sign-in link whose page offers this
//                        name's answers to that address
//   POST /s/move         Signed in over a claim (rc30): move this name's answers to the
//                        active account
//
// Keep this link (rc30) is the shared link with the claim's token added (`&c=…`), shown
// once, right after a name is claimed: it opens the question as that name on any device,
// and answering from it makes this browser remember the claim too.
//
// Who it is for (rc29): the people in the chat, answering in two taps — the name and the
// votes are one form. Signed in, the page acts as the active account and shows it in the
// header; a guest's page has no header, since no account is acting.
//
// This browser remembers its claims, one question each, in a cookie sent only to these
// pages (rc29). The server reads the claim for the question being opened and never records
// which claims share a browser. A name from one question is never offered in another.

export const SHARE_PATH = "/s";
export const CLAIM_COOKIE = "wdw_claims";
const MAX_CLAIMS = 8;

export type ShareRouteDeps = Pick<
  AuthDeps,
  | "storage"
  | "now"
  | "secureCookies"
  | "mail"
  | "publicBaseUrl"
  | "noMail"
  | "signUp"
  | "capabilities"
  | "limits"
>;

// --- The claim cookie: pure ---------------------------------------------------------------

export interface Claim {
  readonly threadId: string;
  readonly token: string;
}

const CLAIM_RE = /^([0-9a-f-]{1,64})\.([A-Za-z0-9_-]{1,256})$/;

/** The cookie's claims, newest first; anything malformed is dropped. */
export function parseClaims(raw: string | undefined): Claim[] {
  if (raw === undefined || raw === "") return [];
  return raw
    .split("~")
    .map((part) => CLAIM_RE.exec(part))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ threadId: m[1] ?? "", token: m[2] ?? "" }))
    .slice(0, MAX_CLAIMS);
}

/** This claim first, replacing any for the same question; the oldest go past MAX_CLAIMS. */
export function withClaim(claims: readonly Claim[], claim: Claim): Claim[] {
  return [claim, ...claims.filter((c) => c.threadId !== claim.threadId)].slice(0, MAX_CLAIMS);
}

export function withoutClaim(claims: readonly Claim[], threadId: string): Claim[] {
  return claims.filter((c) => c.threadId !== threadId);
}

function writeClaims(c: Context<AppEnv>, claims: readonly Claim[], secure: boolean): void {
  const options = { path: SHARE_PATH, secure, httpOnly: true, sameSite: "Lax" } as const;
  if (claims.length === 0) {
    deleteCookie(c, CLAIM_COOKIE, options);
    return;
  }
  setCookie(c, CLAIM_COOKIE, claims.map((x) => `${x.threadId}.${x.token}`).join("~"), {
    ...options,
    maxAge: Math.floor(SHARE_LINK_TTL_MS / 1000),
  });
}

// --- The page ------------------------------------------------------------------------------

/** A name this browser (or the link it opened) holds in this question. */
interface Held {
  readonly access: ThreadAccess;
  /** The claim's token, when it came in the link rather than this browser's cookie. */
  readonly token?: string;
}

/**
 * Who is answering: the active account, the name this browser claimed, or someone new.
 * Signed in, `held` is a claim this browser holds too, offered to move to the account.
 */
type Answering =
  | {
      readonly kind: "account";
      readonly me: SignedIn;
      readonly access: ThreadAccess | null;
      readonly held: Held | null;
    }
  | ({ readonly kind: "claim" } & Held)
  | { readonly kind: "guest" };

interface Shown {
  readonly onTable: readonly Plan[];
  readonly step: QuestionStep;
  readonly gone: number;
  readonly notes: Html | string;
  readonly members: readonly ThreadMember[];
}

/**
 * What the page shows, the same for everyone who opens the link — members included: the
 * plans on the table and the public notes, and never an address (rc25).
 */
async function shown(storage: StoragePort, q: SharedQuestion): Promise<Shown> {
  const seen = await questionAsOutsider(storage, q);
  const names = new Map(seen.members.map((m) => [m.personId, memberName(m)]));
  return {
    onTable: seen.onTable,
    step: seen.step,
    gone: seen.gone,
    notes: noteList(seen.notes, (id) => names.get(id) ?? "someone"),
    members: seen.members,
  };
}

function accessOf(who: Answering): ThreadAccess | null {
  return who.kind === "guest" ? null : who.access;
}

/** Signed in, an answer is the account's own; otherwise a guest's, by the shared link (rc42). */
const arrivalFor = (who: Answering) => (who.kind === "account" ? SIGNED_IN : SHARED_LINK);

async function sharePage(
  c: Context<AppEnv>,
  deps: ShareRouteDeps,
  q: SharedQuestion,
  token: string,
  who: Answering,
  notice: Html | string,
  typed: { readonly name: string; readonly votes: ReadonlyMap<string, VoteValue> } = {
    name: "",
    votes: new Map(),
  },
  /** A plan whose answer was just taken back (rc46), for its Undo. */
  took: ReadonlyMap<string, Answer> = new Map(),
  /** rc65: the view asked for, or none for the list (or what this device remembers). */
  asked: Asked = NOT_ASKED,
): Promise<string> {
  const held = who.kind === "claim" ? who : who.kind === "account" ? who.held : null;
  const claimField =
    held?.token === undefined ? "" : html`<input type="hidden" name="c" value="${held.token}" />`;
  const access = accessOf(who);
  const s = await shown(deps.storage, q);
  const { tzid } = q.thread;
  const today = todayIn(deps.now(), tzid);
  const voter = { members: s.members, personId: access?.personId ?? "", tzid, today };
  const mine = access?.members.find((m) => m.personId === access.personId);
  const lead =
    who.kind === "account"
      ? access === null
        ? html`<p>You're signed in, so you'll answer as yourself and join this question.</p>`
        : html`<p>Answering as <strong>${mine === undefined ? "you" : memberName(mine)}</strong>.</p>`
      : who.kind === "claim"
        ? html`<div class="row"><p>You're <strong>${mine === undefined ? "" : memberName(mine)}</strong>.</p><form method="post" action="${SHARE_PATH}/forget"><input type="hidden" name="t" value="${token}" />${claimField}<button class="link" type="submit">Not you?</button></form></div>`
        : "";
  // rc62: once it's over, what was decided, as a shared link sees it (rc25: DETAILS at most).
  const decided = q.open
    ? []
    : await decidedEntries(deps.storage, { threadId: q.thread.id, personId: null });
  const over = q.open ? null : decidedPart(s.step, decided, icsHref(SHARE_PATH, token), s.gone);
  // rc73: whether they're coming to what was decided — for whoever this browser or link is in
  // the question, never for someone who only opened it.
  const coming =
    q.open || access === null
      ? ""
      : await comingPart(deps.storage, access, {
          action: SHARE_PATH,
          hidden: {
            t: token,
            ...(held?.token === undefined ? {} : { c: held.token }),
            ...(who.kind === "account" ? { csrf: who.me.csrfToken } : {}),
          },
          arrival: arrivalFor(who),
          several: decided.length + s.gone > 1,
          zoned: zonesOf(decided).length > 1,
          noMail: deps.noMail === true,
        });
  const body = !q.open
    ? html`${over ?? html`<p><strong>This is decided.</strong> There's nothing to answer any more.</p>`}${
        coming === "" ? "" : html`${lead}${coming}`
      }`
    : html`${lead}<form class="stack" method="post" action="${SHARE_PATH}">
  <input type="hidden" name="t" value="${token}" />${claimField}
  ${who.kind === "account" ? html`<input type="hidden" name="csrf" value="${who.me.csrfToken}" />` : ""}
  ${
    who.kind === "guest"
      ? html`<p><label>Your name <span class="muted">(everyone asked sees this)</span><br />
  <input name="name" value="${typed.name}" maxlength="40" autocomplete="off" /></label></p>`
      : ""
  }
  ${answerPart(
    voter,
    s.onTable,
    html`<p><label>Anything to add? <span class="muted">(optional — everyone asked sees it)</span><br />
  <textarea name="note" rows="2" maxlength="500" class="wide"></textarea></label></p>`,
    html`<button type="submit">Add the note</button>`,
    typed.votes,
    took,
    {
      asked,
      today,
      href: (to) => viewHref(token, held?.token ?? null, to),
    },
  )}
</form>`;
  // A guest's answer is kept by this browser only; the page offers to keep it for good.
  // rc60: with no email there is no sign-in link to send; the keep link below stays.
  const keep =
    who.kind === "claim" && q.open && deps.noMail !== true
      ? html`<h2>Keep your answer</h2>
<form class="stack" method="post" action="${SHARE_PATH}/confirm">
  <input type="hidden" name="t" value="${token}" />${claimField}
  <p><label>Your email <span class="muted">(nobody else sees this)</span><br />
  <input name="email" type="email" autocomplete="email" required /></label></p>
  <p><button type="submit">Confirm with email</button> <span class="muted">— a sign-in link; using it makes these answers your account's</span></p>
</form>`
      : "";
  // Signed in over a claim (rc30): the account already proves an address, so one POST.
  // First on the page, before answering again as the account.
  const move =
    who.kind === "account" && who.held !== null
      ? html`<h2>${claimedName(who.held.access)}'s answers</h2>
<form class="stack" method="post" action="${SHARE_PATH}/move">
  <input type="hidden" name="t" value="${token}" />${claimField}
  <input type="hidden" name="csrf" value="${who.me.csrfToken}" />
  <p>This browser answered as <strong>${claimedName(who.held.access)}</strong> before you signed in.</p>
  <p><button type="submit">Move ${claimedName(who.held.access)}'s answers to your account</button></p>
</form>`
      : "";
  // The plan pages' look (rc19), so a link page and a plan page answer alike.
  // Busy times (rc41) are the signed-in account's own, so only it sees them; never a guest.
  const busy = who.kind === "account" && q.open ? q.thread.tzid : null;
  const content = html`${PLAN_STYLE}<div class="pl"${busyAttrs(busy)}>${notice}<h1>${q.thread.name}</h1>
${over === null ? askedLine(s.step) : ""}
${q.open && access !== null ? whatComesNext({ onTable: s.onTable, personId: access.personId, organizerId: q.thread.organizerId, members: s.members, consensus: false }) : ""}
${clockLine(q.open ? timesOf(s.onTable, q.thread.tzid) : decided)}
${move}${body}
${keep}
${s.notes === "" ? "" : html`<h2>Notes</h2>${s.notes}`}
${q.open ? html`<p class="muted">Anyone with this link can answer${who.kind === "account" ? "" : ", no account needed"}.</p>` : ""}</div>${busy === null ? "" : busyAssets()}`;
  // Signed in, the page acts as the account: its header says which (§13 rc18).
  return who.kind === "account"
    ? page(c, q.thread.name, content)
    : linkPage(
        q.thread.name,
        content,
        questionPreview(q.thread.name, q.open ? s.onTable : [], today),
      );
}

/** rc73: a tap or a note before the name is kept, and this page asks for the name. */
async function namePage(
  deps: ShareRouteDeps,
  q: SharedQuestion,
  form: Record<string, unknown>,
  input: {
    readonly token: string;
    readonly answers: Answers;
    readonly name: string;
    readonly problem: string | null;
  },
): Promise<string> {
  const { token, answers } = input;
  const s = await shown(deps.storage, q);
  const asked = readAsked(form);
  const view = new URLSearchParams();
  setAsked(view, asked);
  return linkPage(
    "Your name",
    html`${PLAN_STYLE}<div class="pl"><h1>${q.thread.name}</h1>
${nameStep({
  action: SHARE_PATH,
  hidden: [
    ["t", token],
    ...[...answers.votes].map(([id, a]) => [`plan_${id}`, a ?? "none"] as const),
    ["note", answers.note],
    ...view,
  ],
  answers: answers.votes,
  onTable: s.onTable,
  tzid: q.thread.tzid,
  name: input.name,
  problem: input.problem,
  back: viewHref(token, null, asked),
})}</div>`,
  );
}

/** Who answers on this browser: the active account first, then this question's claim. */
async function answering(
  c: Context<AppEnv>,
  deps: ShareRouteDeps,
  q: SharedQuestion,
  link?: unknown,
): Promise<Answering> {
  const held = await holding(c, deps, q, link);
  const me = c.get("signedIn");
  if (me !== null)
    return {
      kind: "account",
      me,
      access: await findThreadForMember(deps.storage, q.thread.id, me.personId),
      held,
    };
  return held === null ? { kind: "guest" } : { kind: "claim", ...held };
}

/** This question's claim: the link's first (Keep this link, rc30), then this browser's. */
async function holding(
  c: Context<AppEnv>,
  deps: ShareRouteDeps,
  q: SharedQuestion,
  link: unknown,
): Promise<Held | null> {
  const linked = readToken(link) ?? "";
  const viaLink = await resolveClaim(deps.storage, linked, q.thread.id);
  if (viaLink !== null) return { access: viaLink, token: linked };
  const claim = parseClaims(getCookie(c, CLAIM_COOKIE)).find((x) => x.threadId === q.thread.id);
  const access =
    claim === undefined ? null : await resolveClaim(deps.storage, claim.token, q.thread.id);
  return access === null ? null : { access };
}

/** This browser remembers the claim, newest first (rc29). */
function remember(c: Context<AppEnv>, deps: ShareRouteDeps, claim: Claim): void {
  writeClaims(c, withClaim(parseClaims(getCookie(c, CLAIM_COOKIE)), claim), deps.secureCookies);
}

/** Keep this link (rc30): the shared link with the claim, from the configured origin. */
function keepLink(deps: ShareRouteDeps, token: string, claim: string): string {
  const link = new URL(SHARE_PATH, deps.publicBaseUrl);
  link.searchParams.set("t", token);
  link.searchParams.set("c", claim);
  return link.toString();
}

function claimedName(access: ThreadAccess): string {
  const me = access.members.find((m) => m.personId === access.personId);
  return me === undefined ? "you" : memberName(me);
}

const saved = (token: string, took: string | null, asked: Asked) => {
  const back = new URL(SHARE_PATH, "http://placeholder");
  back.searchParams.set("t", token);
  // A take-back (rc46) comes back with its Undo instead of a thank-you.
  if (took === null) back.searchParams.set("saved", "1");
  else back.searchParams.set("took", took);
  // rc65: and in the view it was tapped in.
  setAsked(back.searchParams, asked);
  return `${back.pathname}${back.search}`;
};

/** rc65: this page in a view; a claim the link carried (rc30) goes along, or the page forgets it. */
function viewHref(token: string, claim: string | null, asked: Asked): string {
  const to = new URL(SHARE_PATH, "http://placeholder");
  to.searchParams.set("t", token);
  if (claim !== null) to.searchParams.set("c", claim);
  setAsked(to.searchParams, asked);
  return `${to.pathname}${to.search}`;
}

export function registerShareRoutes(app: Hono<AppEnv>, deps: ShareRouteDeps): void {
  app.get(SHARE_PATH, async (c) => {
    sensitive(c);
    const token = readToken(c.req.query("t"));
    const q = token === null ? null : await resolveShareLink(deps.storage, token, deps.now());
    if (token === null || q === null) return c.html(deadLink(), 404);
    // rc66 P2: kept on the phone it was opened on, for reading offline (DESIGN §10).
    keepCopy(c);
    const notice =
      c.req.query("saved") === "1"
        ? html`<!--wd:said--><p class="notice"><strong>Thanks — your answer is saved.</strong> Open this link again to change it.</p><!--/wd:said-->`
        : "";
    const who = await answering(c, deps, q, c.req.query("c"));
    return c.html(
      await sharePage(
        c,
        deps,
        q,
        token,
        who,
        notice,
        undefined,
        readTook(c.req.query("took")),
        readAsked(c.req.query()),
      ),
    );
  });

  // rc62: the decided events as a file; a GET that changes nothing, its token never logged.
  app.get(`${SHARE_PATH}${EVENT_ICS}`, async (c) => {
    sensitive(c);
    const token = readToken(c.req.query("t"));
    const now = deps.now();
    const q = token === null ? null : await resolveShareLink(deps.storage, token, now);
    return calendarFile(c, {
      name: q?.thread.name ?? "",
      publicBaseUrl: deps.publicBaseUrl,
      entries:
        q === null || q.open
          ? []
          : await decidedEntries(deps.storage, { threadId: q.thread.id, personId: null }),
      now,
    });
  });

  app.post(SHARE_PATH, async (c) => {
    sensitive(c);
    const form = await c.req.parseBody();
    const token = readToken(form.t);
    const now = deps.now();
    // Resolved again on the POST, and every join re-checks it in the statement that writes.
    const q = token === null ? null : await resolveShareLink(deps.storage, token, now);
    if (token === null || q === null) return c.html(deadLink(), 404);
    const who = await answering(c, deps, q, form.c);
    if (who.kind === "account" && !(await verifyFormCsrf(who.me, form)))
      return rejectedPage(c, form);
    const answers = readAnswers(form);
    const name = typeof form.name === "string" ? form.name : "";
    const again = async (message: string, status: 400 | 404 | 409 | 429) =>
      c.html(
        await sharePage(
          c,
          deps,
          q,
          token,
          who,
          html`<p class="error">${message}</p>`,
          { name, votes: answers?.votes ?? new Map() },
          new Map(),
          readAsked(form),
        ),
        status,
      );
    // rc73: an answer to what was decided, from whoever this browser or link is here.
    const known = accessOf(who);
    if (typeof form.event === "string") {
      if (known === null)
        return again("This link doesn't know who you are here, so nothing was saved.", 409);
      const arrival = arrivalFor(who);
      const coming = await answerComing(deps.storage, known, form, {
        arrival,
        now,
        noMail: deps.noMail === true,
      });
      if (coming?.kind === "refused") return again(coming.message, coming.status);
      if (coming !== null) {
        if (who.kind === "claim" && who.token !== undefined)
          remember(c, deps, { threadId: q.thread.id, token: who.token });
        await sendEventReceipt(deps, coming.access, {
          answered: [coming.attendance],
          arrival,
          now,
        });
        return c.redirect(`${SHARE_PATH}?t=${encodeURIComponent(token)}`, 303);
      }
    }
    if (!q.open) return again("This was decided meanwhile.", 409);
    if (answers === null) return again("Tap an answer, or write a note first.", 400);

    let access: ThreadAccess;
    let claimedNow: string | null = null;
    if (who.kind === "claim") {
      access = who.access;
      if (who.token !== undefined) remember(c, deps, { threadId: q.thread.id, token: who.token });
    } else if (who.kind === "account") {
      const joined = await joinByShareLink(deps.storage, q, who.me.personId, now);
      if (joined.kind === "gone") return again("This was decided meanwhile.", 409);
      access = joined.access;
    } else {
      const askName = async (problem: string | null, status: 400 | 409) =>
        c.html(await namePage(deps, q, form, { token, answers, name, problem }), status);
      if (name.trim() === "")
        // Nothing to keep: a tap that only takes back, from someone who has given nothing.
        return answers.note.trim() === "" && [...answers.votes.values()].every((a) => a === null)
          ? again("Tap an answer, or write a note first.", 400)
          : askName(null, 400);
      let claimed: Awaited<ReturnType<typeof claimName>>;
      try {
        claimed = await claimName(deps.storage, q, { name, now });
      } catch (err) {
        if (err instanceof ThreadInputError) return askName(err.message, 400);
        throw err;
      }
      if (claimed.kind === "taken")
        return askName("Someone here already goes by that name — pick another.", 409);
      if (claimed.kind === "busy")
        return again("A lot of people joined today. Please try again tomorrow.", 429);
      if (claimed.kind === "gone") return again("This was decided meanwhile.", 409);
      access = claimed.access;
      claimedNow = claimed.token;
      remember(c, deps, { threadId: q.thread.id, token: claimed.token });
    }
    const { refused, recorded } = await applyAnswers(
      deps.storage,
      access,
      answers satisfies Answers,
      now,
      arrivalFor(who),
      deps.limits,
    );
    if (refused !== null) {
      // Joined or claimed even so: the page now answers as that person.
      const as: Answering = who.kind === "guest" ? { kind: "claim", access } : who;
      return c.html(
        await sharePage(
          c,
          deps,
          q,
          token,
          as.kind === "account" ? { ...as, access } : as,
          html`<p class="error">${refused.message}</p>`,
        ),
        refused.status,
      );
    }
    if (claimedNow === null)
      return c.redirect(saved(token, tookParam(recorded), readAsked(form)), 303);
    // Just claimed: the one time the claim link is shown (rc30), so this page isn't a redirect.
    return c.html(
      await sharePage(
        c,
        deps,
        q,
        token,
        { kind: "claim", access },
        html`<div class="notice stack"><p><strong>Thanks — your answer is saved.</strong> This browser remembers you're ${claimedName(access)}.</p>
<p><label>To change it from anywhere else, keep this link — it's yours, so don't share it:<br />
<input readonly value="${keepLink(deps, token, claimedNow)}" class="wide" /></label></p></div>`,
        undefined,
        new Map(),
        readAsked(form),
      ),
    );
  });

  // Confirm with email (rc30): only for a name this browser (or its link) holds. The link
  // is a sign-in link with the same limits; its page names this guest and asks, and nothing
  // moves before that.
  app.post(`${SHARE_PATH}/confirm`, async (c) => {
    sensitive(c);
    const form = await c.req.parseBody();
    const token = readToken(form.t);
    const q = token === null ? null : await resolveShareLink(deps.storage, token, deps.now());
    if (token === null || q === null) return c.html(deadLink(), 404);
    const who = await answering(c, deps, q, form.c);
    if (who.kind !== "claim")
      return c.redirect(`${SHARE_PATH}?t=${encodeURIComponent(token)}`, 303);
    let email: string;
    try {
      email = normalizeEmail(typeof form.email === "string" ? form.email : "");
    } catch {
      return c.html(
        await sharePage(
          c,
          deps,
          q,
          token,
          who,
          html`<p class="error">That doesn't look like an email address.</p>`,
        ),
        400,
      );
    }
    // rc80: any address may confirm, but one that had its links by the sign-in page is one
    // someone here named, so that isn't said here either.
    if (invitedOnlyOf(deps) !== undefined && deps.noMail !== true) {
      sendUnsaid(c, deps, email, { guestId: who.access.personId });
      return c.html(
        linkPage(
          "Check your email",
          html`<h1>Check your email</h1>
<p>A sign-in link is on its way to <strong>${email}</strong>. It signs you in, and the page it opens makes ${claimedName(who.access)}'s answers yours. It works once and expires in ${LOGIN_TOKEN_TTL_MS / 60_000} minutes.</p>
<p class="muted">If none comes, check the address, or try again in an hour.</p>`,
        ),
      );
    }
    const sent = await sendSignInLink(deps, email, { guestId: who.access.personId });
    if (sent !== "sent") return notSent(c, sent);
    return c.html(
      linkPage(
        "Check your email",
        html`<h1>Check your email</h1>
<p>We sent a sign-in link to <strong>${email}</strong>. It signs you in, and the page it opens makes ${claimedName(who.access)}'s answers yours. It works once and expires in ${LOGIN_TOKEN_TTL_MS / 60_000} minutes.</p>`,
      ),
    );
  });

  // Signed in over a claim (rc30): moves the name's answers to the active account, and this
  // browser forgets the claim, which went with the guest.
  app.post(`${SHARE_PATH}/move`, async (c) => {
    sensitive(c);
    const form = await c.req.parseBody();
    const token = readToken(form.t);
    const q = token === null ? null : await resolveShareLink(deps.storage, token, deps.now());
    if (token === null || q === null) return c.html(deadLink(), 404);
    const who = await answering(c, deps, q, form.c);
    const back = `${SHARE_PATH}?t=${encodeURIComponent(token)}`;
    if (who.kind !== "account") return c.redirect(back, 303);
    if (!(await verifyFormCsrf(who.me, form))) return rejectedPage(c, form);
    if (who.held === null) return c.redirect(back, 303);
    const moved = await moveGuest(deps.storage, {
      guestId: who.held.access.personId,
      personId: who.me.personId,
    });
    writeClaims(
      c,
      withoutClaim(parseClaims(getCookie(c, CLAIM_COOKIE)), q.thread.id),
      deps.secureCookies,
    );
    return c.redirect(moved.kind === "moved" ? `${PLANS_PATH}/${q.thread.id}` : back, 303);
  });

  // "Not you?" (rc29): forgets this question's claim on this browser. Writes no storage.
  app.post(`${SHARE_PATH}/forget`, async (c) => {
    sensitive(c);
    const form = await c.req.parseBody();
    const token = readToken(form.t);
    const q = token === null ? null : await resolveShareLink(deps.storage, token, deps.now());
    const claims = parseClaims(getCookie(c, CLAIM_COOKIE));
    if (q !== null) writeClaims(c, withoutClaim(claims, q.thread.id), deps.secureCookies);
    // rc66: "Not you?" leaves nothing of the answers given here on this device.
    clearThisDevice(c);
    if (token === null || q === null) return c.html(deadLink(), 404);
    const back = new URL(SHARE_PATH, "http://placeholder");
    back.searchParams.set("t", token);
    return c.redirect(`${back.pathname}${back.search}`, 303);
  });
}
