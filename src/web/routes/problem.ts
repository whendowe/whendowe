// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Context, Hono } from "hono";
import { DEFAULT_PICTURES_PER_ACCOUNT } from "../../people/picture.js";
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
import {
  changeAdded,
  dropPicture,
  findAdded,
  findPicture,
  keepPictures,
  MAX_PICTURES,
  sectionsOf,
} from "../../people/problem-added.js";
import { type Html, html, PROBLEM_PATH, SHARE_BUTTONS, shareBox } from "../layout.js";
import { moreFor, moreLimit, readMore, textBox } from "../problem-more.js";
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
//   POST /problem/:token/add      B4: add more to it, and
//   POST /problem/:token/take-out take something out again: only its reporter, signed in
//   GET  /problem/:token/pictures/:id   one of its pictures, for whoever has the link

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
    /** Add more, if it helps (B4); empty for someone without an account. */
    readonly more: Html | string;
  },
): Html {
  return html`<h1>Report a problem</h1>
${v.problem === null ? "" : html`<p class="error" role="alert">${v.problem}</p>`}
<form method="post" action="${PROBLEM_PATH}"${me === null ? "" : html` enctype="multipart/form-data"`}>
  ${me === null ? "" : html`<input type="hidden" name="csrf" value="${me.csrfToken}" />`}
  ${v.field === null ? "" : html`<input type="hidden" name="${v.field.name}" value="${v.field.value}" />`}
  <p><label>What happened, and what did you expect?<br /><textarea name="words" rows="6" required maxlength="${MAX_WORDS}" style="width:100%">${v.words}</textarea></label></p>
  <h2>What is sent with it</h2>
  ${factList(v.facts)}
  <p><strong>Not sent${me === null ? "" : " unless you add it below"}:</strong> events’ names, people’s names, addresses, or what you typed elsewhere. A page is named by its kind, never which one. The words you write here are sent as you write them.</p>
  ${v.more}
  <p>You get a private link to the report. You, anyone you give the link to, and whoever runs this WhenDoWe can read it. It’s sent nowhere else, and it’s deleted after ${REPORT_DAYS} days.${
    me === null
      ? ""
      : " It’s kept with your account, so you can delete it sooner; the report itself doesn’t say who you are, unless what you write or add does."
  }</p>
  <p><button class="primary" type="submit">Send the report</button></p>
</form>`;
}

/** What was added to a report (B4), as its page shows it. */
interface AddedView {
  readonly note: Html | string;
  readonly sections: Html | string;
  /** For its reporter: add more, or take out and delete. */
  readonly changing: Html | string;
}

function reportPage(url: string, r: Report, added: AddedView): Html {
  return html`<h1>A problem report</h1>
<p>Whoever has this link can read the report, and nothing else.</p>${added.note}
${shareBox("Link to this report", url)}
<h2>What happened</h2>
<blockquote style="white-space:pre-wrap;overflow-wrap:anywhere;margin:0">${r.words}</blockquote>
<h2>What was sent with it</h2>
${factList(r.facts)}
${added.sections}
<p class="muted">Sent ${minuteOf(r.createdAt)}. It’s deleted on ${minuteOf(r.expiresAt)}. <a href="${url}.txt">As plain text</a></p>
${added.changing}
${SHARE_BUTTONS}`;
}

export function registerProblemRoutes(
  app: Hono<AppEnv>,
  deps: AuthDeps,
  options: ProblemOptions,
): void {
  const cipher = deps.feedCipher;
  /** B4: pictures in one account's reports, all together: as many as it may keep otherwise. */
  const limit = deps.picturesPerAccount ?? DEFAULT_PICTURES_PER_ACCOUNT;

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
    /** What was ticked, and what the report may be about (B4). */
    form: Record<string, unknown>,
  ): Promise<Response> => {
    const { facts } = sealed;
    const more = await moreFor(deps, c.get("signedIn")?.personId ?? null, form);
    const field =
      cipher !== undefined
        ? { name: "details", value: await sealFacts(cipher, sealed) }
        : facts.code === null
          ? null
          : { name: "code", value: facts.code };
    const view = { facts, field, words: given?.words ?? "", problem: given?.problem ?? null, more };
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
    const known = app.routes.find((r) => r.path === from && !r.path.includes("*"))?.path ?? null;
    const facts = await factsNow(c, null);
    // With no key, nothing but a code can be carried to the POST, so nothing else is shown.
    const shown = cipher === undefined ? facts : { ...facts, page: known, at: now };
    return drawForm(c, { facts: shown, until: daysAfter(now, 1) }, null, {
      about: c.req.query("about"),
    });
  });

  app.post(PROBLEM_PATH, moreLimit(), async (c) => {
    sealedOff(c);
    const me = c.get("signedIn");
    const now = deps.now();
    const form = await c.req.parseBody({ all: true });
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
      if (opened === null) return drawForm(c, await plain(), null, { about: form.about });
      const { browser, calendar } = await factsNow(c, null);
      const facts = { ...opened.facts, browser, calendar };
      return drawForm(c, { ...opened, facts }, null, { about: form.about });
    }

    const sealed = opened ?? (await plain());
    const words = wordsSchema.safeParse(typed);
    if (!words.success) {
      const problem = words.error.issues[0]?.message ?? "Please check the form.";
      return drawForm(c, sealed, { words: typed, problem }, form);
    }
    const personId = me?.personId ?? null;
    // B4: only with an account, which can take it out again.
    const more =
      personId === null
        ? { ok: true as const, added: {}, pictures: [] }
        : await readMore(deps, personId, form);
    if (!more.ok) return drawForm(c, sealed, { words: typed, problem: more.problem }, form);
    const report = { words: words.data, facts: sealed.facts, added: more.added };
    const token = await createReport(deps.storage, { ...report, personId, now });
    if (token !== null && personId !== null && more.pictures.length > 0) {
      if (!(await keepPictures(deps.storage, token, personId, more.pictures, { now, limit })))
        return c.redirect(`${PROBLEM_PATH}/${token}?pictures=full`, 303);
    }
    if (token !== null) return c.redirect(`${PROBLEM_PATH}/${token}`, 303);
    return c.html(
      page(
        c,
        "Too many reports today",
        html`<h1>Too many reports today</h1>
<p>${me === null ? "People without an account have sent as many reports today as this WhenDoWe takes." : "You’ve sent as many reports today as one person can."} This one wasn’t sent. You can copy it and give it to whoever runs this WhenDoWe, or send it tomorrow.</p>
${shareBox("The report", reportText({ ...report, added: sectionsOf(more.added) }), 12)}
${SHARE_BUTTONS}`,
      ),
      429,
    );
  });

  /** The report a link opens, as its reader sees it: only its own reporter can change it. */
  const drawReport = async (
    c: Context<AppEnv>,
    token: string,
    report: Report,
    again: { readonly form: Record<string, unknown>; readonly problem: string } | null = null,
  ): Promise<Response> => {
    const me = c.get("signedIn");
    const here = `${PROBLEM_PATH}/${token}`;
    const url = `${deps.publicBaseUrl}${here}`;
    const mine = me !== null && me.personId === report.personId ? me : null;
    const { added, pictures } = await findAdded(deps.storage, token, deps.now());
    const sections = sectionsOf(added);
    const act = (path: string, label: string, fields: Html | string = "") =>
      mine === null
        ? ""
        : html`<form method="post" action="${here}/${path}"><input type="hidden" name="csrf" value="${mine.csrfToken}" />${fields}<button type="submit">${label}</button></form>`;
    const what = (name: string) => html`<input type="hidden" name="what" value="${name}" />`;
    const has = { added, pictures: pictures.length };
    const more =
      mine === null || (sections.length === 3 && pictures.length >= MAX_PICTURES)
        ? ""
        : html`<details style="margin:0 0 16px"${again === null ? "" : html` open`}><summary>Add more to this report</summary>
${again === null ? "" : html`<p class="error" role="alert">${again.problem}</p>`}
<form method="post" action="${here}/add" enctype="multipart/form-data"><input type="hidden" name="csrf" value="${mine.csrfToken}" />
${await moreFor(deps, mine.personId, again?.form ?? {}, { asks: true, has })}
<p><button class="primary" type="submit">Add to the report</button></p></form></details>`;
    const view = {
      note:
        added.page === undefined && added.about === undefined
          ? pictures.length === 0
            ? ""
            : html`
<p><strong>This has pictures, which may show names of events and people.</strong></p>`
          : html`
<p><strong>This has names of events and people in it.</strong></p>`,
      sections: html`${sections.map(
        (s) => html`<h2>${s.title}</h2>
${textBox(s.text)}${act("take-out", "Take it out", what(s.kind))}`,
      )}${pictures.length === 0 ? "" : html`<h2>Pictures</h2>`}${pictures.map(
        (
          id,
          i,
        ) => html`<p><img src="${here}/pictures/${id}" alt="Picture ${i + 1} of the report" style="max-width:100%;border:1px solid var(--line);border-radius:10px" /></p>
${act("take-out", "Take it out", what(id))}`,
      )}`,
      changing: html`${more}${act("delete", "Delete this report")}`,
    };
    const full = c.req.method === "GET" && c.req.query("pictures") === "full";
    const said =
      full && mine !== null
        ? html`<p class="error" role="alert">The pictures weren’t added: your reports already keep as many as this WhenDoWe allows. Take some out, or delete a report.</p>`
        : "";
    return c.html(
      page(c, "A problem report", html`${said}${reportPage(url, report, view)}`),
      again === null ? 200 : 400,
    );
  };

  app.get(`${PROBLEM_PATH}/:token`, async (c) => {
    sealedOff(c);
    const given = c.req.param("token");
    const token = given.replace(/\.txt$/, "");
    const report = await findReport(deps.storage, token, deps.now());
    if (report === null) return c.notFound();
    if (token === given) return drawReport(c, token, report);
    const { added, pictures } = await findAdded(deps.storage, token, deps.now());
    const links = pictures.map(
      (id) => `${deps.publicBaseUrl}${PROBLEM_PATH}/${token}/pictures/${id}`,
    );
    const all = sectionsOf(added).map((s) => ({ title: s.title, text: s.text }));
    if (links.length > 0) all.push({ title: "Pictures", text: links.join("\n") });
    return c.text(reportText({ ...report, added: all }));
  });

  // B4. A picture and nothing else, whatever it is made to look like: no script or style runs in
  // it, no page can frame it, and it is asked for by the report's link each time, so it is gone
  // when the report is, or when it is taken out.
  app.get(`${PROBLEM_PATH}/:token/pictures/:id`, async (c) => {
    sealedOff(c);
    c.header("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'; sandbox");
    c.header("Cross-Origin-Resource-Policy", "same-origin");
    c.header("X-Content-Type-Options", "nosniff");
    const { token, id } = c.req.param();
    const picture = await findPicture(deps.storage, token, id, deps.now());
    if (picture === null) return c.body(null, 404);
    return c.body(new Uint8Array(picture.bytes), 200, { "Content-Type": picture.type });
  });

  /** The reporter's own report and a form with its proof, or the answer when it is neither. */
  const ownReport = async (c: Context<AppEnv>, token: string) => {
    sealedOff(c);
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody({ all: true });
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const report = await findReport(deps.storage, token, deps.now());
    if (report === null || report.personId !== me.personId) return c.notFound();
    return { me, form, report };
  };

  app.post(`${PROBLEM_PATH}/:token/add`, moreLimit(), async (c) => {
    const token = c.req.param("token");
    const own = await ownReport(c, token);
    if (own instanceof Response) return own;
    const { me, form, report } = own;
    const now = deps.now();
    const { pictures } = await findAdded(deps.storage, token, now);
    const more = await readMore(deps, me.personId, form, MAX_PICTURES - pictures.length);
    if (!more.ok) return drawReport(c, token, report, { form, problem: more.problem });
    // The words first: too many pictures costs none of them.
    await changeAdded(deps.storage, token, me.personId, more.added, now);
    if (more.pictures.length > 0) {
      const kept = await keepPictures(deps.storage, token, me.personId, more.pictures, {
        now,
        limit,
      });
      if (!kept) return c.redirect(`${PROBLEM_PATH}/${token}?pictures=full`, 303);
    }
    return c.redirect(`${PROBLEM_PATH}/${token}`, 303);
  });

  app.post(`${PROBLEM_PATH}/:token/take-out`, async (c) => {
    const token = c.req.param("token");
    const own = await ownReport(c, token);
    if (own instanceof Response) return own;
    const { what } = own.form;
    if (what === "page" || what === "about" || what === "where")
      await changeAdded(deps.storage, token, own.me.personId, { [what]: null }, deps.now());
    else if (typeof what === "string")
      await dropPicture(deps.storage, token, own.me.personId, what);
    return c.redirect(`${PROBLEM_PATH}/${token}`, 303);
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
