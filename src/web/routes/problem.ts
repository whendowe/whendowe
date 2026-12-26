// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Context, Hono } from "hono";
import {
  browserOf,
  calendarFacts,
  codeSchema,
  createReport,
  daysAfter,
  deleteReport,
  type Facts,
  factLines,
  findReport,
  MAX_WORDS,
  minuteOf,
  openFacts,
  REPORT_DAYS,
  type Report,
  reportText,
  type Sealed,
  sealFacts,
  wordsSchema,
} from "../../people/problem.js";
import { tabOf } from "../../people/problem-tab.js";
import { type Html, html, PROBLEM_PATH, SHARE_BUTTONS, shareBox } from "../layout.js";
import { NO_PAGE } from "../page-pattern.js";
import { tabForm, tabSection } from "../problem-tab.js";
import {
  type AppEnv,
  page,
  rejectedPage,
  requireSignedIn,
  type SignedIn,
  verifyFormCsrf,
} from "../session.js";
import { type AuthDeps, SIGN_IN_PATH } from "./auth.js";

// Report a problem (DESIGN §10, rc77 B2).
//
//   GET  /problem                 the form, from the account menu (?from= a page's pattern)
//   POST /problem                 without words, the same form from a page that failed, which
//                                 posts its details so that they are in no address; with, send it
//   GET  /problem/:token          the report, for whoever has the link; with .txt, as plain text
//   POST /problem/:token/delete   delete it: only its reporter, signed in

export interface ProblemOptions {
  readonly version: string;
}

/** Every address here may hold a link's token or a report: kept nowhere, passed to nobody. */
function sealedOff(c: Context<AppEnv>): void {
  c.header("Cache-Control", "private, no-store");
  c.header("Referrer-Policy", "no-referrer");
}

function factList(facts: Facts): Html {
  return html`<ul class="lines">${factLines(facts).map(
    ([label, text]) => html`<li><strong>${label}:</strong> ${text}</li>`,
  )}</ul>`;
}

function formPage(
  me: SignedIn | null,
  v: {
    readonly facts: Facts;
    /** The hidden field: the facts sealed or, on an instance with no key, a bare code. */
    readonly field: { readonly name: string; readonly value: string } | null;
    readonly words: string;
    readonly problem: string | null;
  },
): Html {
  return html`<h1>Report a problem</h1>
${v.problem === null ? "" : html`<p class="error" role="alert">${v.problem}</p>`}
<form method="post" action="${PROBLEM_PATH}">
  ${me === null ? "" : html`<input type="hidden" name="csrf" value="${me.csrfToken}" />`}
  ${v.field === null ? "" : html`<input type="hidden" name="${v.field.name}" value="${v.field.value}" />`}
  <p><label>What happened, and what did you expect?<br /><textarea name="words" rows="6" required maxlength="${MAX_WORDS}" style="width:100%">${v.words}</textarea></label></p>
  <h2>What is sent with it</h2>
  ${factList(v.facts)}
  ${tabForm()}
  <p><strong>Not sent:</strong> events’ names, people’s names, addresses, or what you typed elsewhere. A page is named by its kind, never which one. The words you write here are sent as you write them.</p>
  <p>You get a private link to the report. You, anyone you give the link to, and whoever runs this WhenDoWe can read it. It’s sent nowhere else, and it’s deleted after ${REPORT_DAYS} days.${
    me === null
      ? ""
      : " It’s kept with your account, so you can delete it sooner; the report itself doesn’t say who you are."
  }</p>
  <p><button class="primary" type="submit">Send the report</button></p>
</form>`;
}

/** What a report holds, for its link's page and for the instance's operators (rc77 B3). */
export function reportContent(r: Report): Html {
  return html`<h2>What happened</h2>
<blockquote style="white-space:pre-wrap;overflow-wrap:anywhere;margin:0">${r.words}</blockquote>
<h2>What was sent with it</h2>
${factList(r.facts)}
${tabSection(r.facts.tab)}`;
}

function reportPage(url: string, r: Report, deleting: Html | string): Html {
  return html`<h1>A problem report</h1>
<p>Whoever has this link can read the report, and nothing else.</p>
${shareBox("Link to this report", url)}
${reportContent(r)}
<p class="muted">Sent ${minuteOf(r.createdAt)}. It’s deleted on ${minuteOf(r.expiresAt)}. <a href="${url}.txt">As plain text</a></p>
${deleting}
${SHARE_BUTTONS}`;
}

export function registerProblemRoutes(
  app: Hono<AppEnv>,
  deps: AuthDeps,
  options: ProblemOptions,
): void {
  const cipher = deps.feedCipher;

  /** A pattern the routes have, never an address. */
  const isPage = (pattern: string) =>
    !pattern.includes("*") && app.routes.some((r) => r.path === pattern);

  /** The facts of this request alone: what a form carries nothing for. */
  const factsNow = async (c: Context<AppEnv>, code: string | null): Promise<Facts> => {
    const me = c.get("signedIn");
    return {
      page: null,
      at: null,
      code,
      version: options.version,
      browser: browserOf(c.req.header("User-Agent")),
      calendar: me === null ? null : await calendarFacts(deps.storage, me.personId),
    };
  };

  /** The form, its facts sealed as they are shown. */
  const drawForm = async (
    c: Context<AppEnv>,
    sealed: Sealed,
    given: { readonly words: string; readonly problem: string } | null,
  ): Promise<Response> => {
    const { facts } = sealed;
    const field =
      cipher !== undefined
        ? { name: "details", value: await sealFacts(cipher, sealed) }
        : facts.code === null
          ? null
          : { name: "code", value: facts.code };
    const view = { facts, field, words: given?.words ?? "", problem: given?.problem ?? null };
    return c.html(
      page(c, "Report a problem", formPage(c.get("signedIn"), view)),
      given === null ? 200 : 400,
    );
  };

  app.get(PROBLEM_PATH, async (c) => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    sealedOff(c);
    const now = deps.now();
    // Only a pattern the routes have, so no address made up elsewhere gets into a report.
    const from = c.req.query("from");
    const known = from !== undefined && isPage(from) ? from : null;
    const facts = await factsNow(c, null);
    // With no key, nothing but a code can be carried to the POST, so nothing else is shown.
    const shown = cipher === undefined ? facts : { ...facts, page: known, at: now };
    return drawForm(c, { facts: shown, until: daysAfter(now, 1) }, null);
  });

  app.post(PROBLEM_PATH, async (c) => {
    sealedOff(c);
    const me = c.get("signedIn");
    const now = deps.now();
    const form = await c.req.parseBody();
    const typed = typeof form.words === "string" ? form.words : null;
    if (typed !== null && me !== null && !(await verifyFormCsrf(me, form)))
      return rejectedPage(c, form);

    const opened = await openFacts(cipher, form.details, now);
    // Without an account, only from a page that failed: its details, sealed, have a code.
    if (me === null && (opened === null || opened.facts.code === null)) {
      const kept =
        typed === null
          ? ""
          : html`<p>Nothing was sent. What you wrote:</p>${shareBox("What you wrote", typed, 6)}${SHARE_BUTTONS}`;
      return c.html(
        page(
          c,
          "Report a problem",
          html`<h1>Sign in to report a problem</h1>
<p>Without signing in, you can report a problem only from a page that failed, within a day.</p>
${kept}<p><a href="${SIGN_IN_PATH}">Sign in</a></p>`,
        ),
        403,
      );
    }
    const code = cipher === undefined ? codeSchema.safeParse(form.code) : null;
    const plain = async () => ({
      facts: await factsNow(c, code?.success === true ? code.data : null),
      until: daysAfter(now, 1),
    });

    if (typed === null) {
      // From a page that failed, which looked nothing up: the rest is added here, and shown.
      if (opened === null) return drawForm(c, await plain(), null);
      const { browser, calendar } = await factsNow(c, null);
      return drawForm(c, { ...opened, facts: { ...opened.facts, browser, calendar } }, null);
    }

    const sealed = opened ?? (await plain());
    const words = wordsSchema.safeParse(typed);
    if (!words.success) {
      const problem = words.error.issues[0]?.message ?? "Please check the form.";
      return drawForm(c, sealed, { words: typed, problem });
    }
    // rc77 B3: what the form's script showed of this tab, which nothing had until now.
    const tab = tabOf(form.tab, (page) => page === NO_PAGE || isPage(page));
    const report = {
      words: words.data,
      facts: { ...sealed.facts, ...(tab === undefined ? {} : { tab }) },
    };
    const personId = me?.personId ?? null;
    const token = await createReport(deps.storage, { ...report, personId, now });
    if (token !== null) return c.redirect(`${PROBLEM_PATH}/${token}`, 303);
    return c.html(
      page(
        c,
        "Too many reports today",
        html`<h1>Too many reports today</h1>
<p>${me === null ? "People without an account have sent as many reports today as this WhenDoWe takes." : "You’ve sent as many reports today as one person can."} This one wasn’t sent. You can copy it and give it to whoever runs this WhenDoWe, or send it tomorrow.</p>
${shareBox("The report", reportText(report), 12)}
${SHARE_BUTTONS}`,
      ),
      429,
    );
  });

  app.get(`${PROBLEM_PATH}/:token`, async (c) => {
    sealedOff(c);
    const given = c.req.param("token");
    const token = given.replace(/\.txt$/, "");
    const report = await findReport(deps.storage, token, deps.now());
    if (report === null) return c.notFound();
    if (token !== given) return c.text(reportText(report));
    const me = c.get("signedIn");
    const here = `${PROBLEM_PATH}/${token}`;
    const deleting =
      me === null || me.personId !== report.personId
        ? ""
        : html`<form method="post" action="${here}/delete"><input type="hidden" name="csrf" value="${me.csrfToken}" /><button type="submit">Delete this report</button></form>`;
    return c.html(
      page(c, "A problem report", reportPage(`${deps.publicBaseUrl}${here}`, report, deleting)),
    );
  });

  app.post(`${PROBLEM_PATH}/:token/delete`, async (c) => {
    sealedOff(c);
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    if (!(await deleteReport(deps.storage, c.req.param("token"), me.personId))) return c.notFound();
    return c.html(
      page(
        c,
        "Report deleted",
        html`<h1>The report is deleted</h1>
<p>Its link no longer works.</p>
<p><a href="/">Go to the start page</a></p>`,
      ),
    );
  });
}
