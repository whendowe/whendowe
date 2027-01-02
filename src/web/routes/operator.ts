// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Context, Hono } from "hono";
import { takeDownEventCover } from "../../events/cover.js";
import { listCurators, nameCurator, removeCurator } from "../../following/directory.js";
import {
  CAPABILITIES,
  type Capability,
  type CapabilityConfig,
  capabilitySchema,
  EVERYTHING,
  grantCapability,
  isOperator,
  type LoggedGrant,
  listCapabilityChanges,
  listGrants,
  revokeCapability,
} from "../../people/capability.js";
import { findPersonByEmail, normalizeEmail } from "../../people/person.js";
import { removeEveryPicture } from "../../people/picture.js";
import { minuteOf } from "../../people/problem.js";
import { findAdded, findPicture } from "../../people/problem-added.js";
import {
  type ListedReport,
  MAX_LISTED,
  recentReports,
  reportById,
} from "../../people/problem-list.js";
import { isKeptOperator, listKeptOperators } from "../../people/setup.js";
import { type Html, html } from "../layout.js";
import { addedParts, sendPicture } from "../problem-more.js";
import {
  type AppEnv,
  page,
  rejectedPage,
  requireSignedIn,
  type SignedIn,
  verifyFormCsrf,
} from "../session.js";
import type { AuthDeps } from "./auth.js";
import { reportContent } from "./problem.js";

// The operator page (DESIGN §10 rc43): who holds which capability, granted and revoked by
// address. Only the instance's operators see it; for everyone else, and on an instance with
// none, it doesn't exist (404). It shows addresses and capabilities, and (rc77) the problems
// people reported, without who sent them; never anything else.
// rc68 R6: it also removes anyone's pictures by address, to answer a report of an offensive
// one (DESIGN §10 *An account's picture*), without showing them. rc71: it names the directory's
// curators, beside the operators, who curate anyway (DESIGN §10 *Around here*).

export const OPERATOR_PATH = "/operator";

const LABEL: Record<Capability, string> = {
  verify: "Turn verifying on",
  calendar_sync: "Connect Google Calendar",
  long_history: "History older than 90 days",
};
/** The log's lines name a capability, or (rc71) curating the directory. */
const LOGGED: Record<LoggedGrant, string> = { ...LABEL, curate: "Curate the directory" };

/** rc77 B3: the problems people reported. Never who sent one; the form says that it doesn't. */
function reportsSection(reports: readonly ListedReport[]): Html {
  return html`<section id="problems">
<h2>Problem reports</h2>
<p class="muted">What people reported from this instance's pages${reports.length === MAX_LISTED ? `, the latest ${MAX_LISTED}` : ""}. A report doesn't say who sent it. It is deleted after 30 days, or sooner by the person who sent it.</p>
${
  reports.length === 0
    ? html`<p class="muted">None.</p>`
    : html`<ul>${reports.map(
        (r) =>
          html`<li><a href="${OPERATOR_PATH}/problems/${r.id}">${minuteOf(r.at)}</a> · ${r.page ?? "page not known"} · ${r.code === null ? "from the menu" : html`a page that failed, <strong style="white-space:nowrap">${r.code}</strong>`}</li>`,
      )}</ul>`
}
</section>`;
}

function operatorPage(
  c: Context<AppEnv>,
  me: SignedIn,
  config: CapabilityConfig,
  grants: Awaited<ReturnType<typeof listGrants>>,
  changes: Awaited<ReturnType<typeof listCapabilityChanges>>,
  kept: readonly string[],
  curators: Awaited<ReturnType<typeof listCurators>>,
  notice: Html | string,
  google: boolean,
  reports: readonly ListedReport[],
): string {
  const csrf = html`<input type="hidden" name="csrf" value="${me.csrfToken}" />`;
  return page(
    c,
    "Operator",
    html`<h1>Operator page</h1>
<p class="muted">Only this instance's operators see this page. It shows who may use which capability and the problems people reported, and nothing else. ${
      config.default === "all"
        ? "This instance gives every account every capability, so grants here change nothing until it is set to give them only to granted accounts."
        : "This instance gives capabilities only to the accounts granted here."
    }</p>
${google ? "" : html`<p class="muted">Google credentials are not configured on this instance, so nobody can connect Google Calendar or sign in with Google.</p>`}
${notice}
<h2>Operators</h2>
<ul>${[...config.operators.map((e) => html`<li>${e} <span class="muted">· named in the instance's configuration</span></li>`), ...kept.filter((e) => !config.operators.includes(e)).map((e) => html`<li>${e}</li>`)]}</ul>
<h2>Grant</h2>
<form method="post" action="${OPERATOR_PATH}/grant">${csrf}
  <p><label>Email address<br /><input name="email" type="email" required /></label></p>
  <p><label>Capability<br /><select name="capability">${CAPABILITIES.map((cap) => html`<option value="${cap}">${LABEL[cap]}</option>`)}</select></label></p>
  <p><button type="submit">Grant</button></p>
</form>
<h2>Granted</h2>
${
  grants.length === 0
    ? html`<p class="muted">Nobody yet.</p>`
    : html`<ul>${grants.map(
        (g) =>
          html`<li>${g.email}: ${g.capabilities.map(
            (cap) =>
              html`${LABEL[cap]} <form method="post" action="${OPERATOR_PATH}/revoke" style="display:inline">${csrf}<input type="hidden" name="person" value="${g.personId}" /><input type="hidden" name="capability" value="${cap}" /><button type="submit">Revoke</button></form> `,
          )}</li>`,
      )}</ul>`
}
<h2>Curators</h2>
<p class="muted">Who approves calendars for the instance's directory, and removes them: the operators, and whom they name here. A curator has no capability by it, and sees nothing else of anyone's.</p>
${
  curators.length === 0
    ? html`<p class="muted">Nobody named yet.</p>`
    : html`<ul>${curators.map(
        (x) =>
          html`<li>${x.email} <form method="post" action="${OPERATOR_PATH}/curators/remove" style="display:inline">${csrf}<input type="hidden" name="person" value="${x.personId}" /><button type="submit">Remove</button></form></li>`,
      )}</ul>`
}
<form method="post" action="${OPERATOR_PATH}/curators">${csrf}
  <p><label>Email address<br /><input name="email" type="email" required /></label></p>
  <p><button type="submit">Name a curator</button></p>
</form>
<h2>Pictures</h2>
<p class="muted">To answer a report of an offensive picture: this removes every picture the account has, its own and any it chose for a group, and wherever its name is shown its initial comes back. This page never shows the pictures.</p>
<form method="post" action="${OPERATOR_PATH}/pictures">${csrf}
  <p><label>Email address<br /><input name="email" type="email" required /></label></p>
  <p><button type="submit">Remove their pictures</button></p>
</form>
<form method="post" action="${OPERATOR_PATH}/covers">${csrf}
  <p><label>The address of an event's page, to remove the picture on top of it<br /><input name="page" required style="width:100%" /></label></p>
  <p><button type="submit">Remove that picture</button></p>
</form>
${reportsSection(reports)}
<h2>Log</h2>
${
  changes.length === 0
    ? html`<p class="muted">Nothing yet.</p>`
    : html`<ul>${changes.map(
        (x) =>
          html`<li><span class="muted">${x.at.slice(0, 16).replace("T", " ")}</span> · ${x.actorEmail ?? "a former operator"} ${x.action} ${LOGGED[x.capability]} ${x.action === "granted" ? "to" : "from"} ${x.email ?? "a deleted account"}</li>`,
      )}</ul>`
}`,
  );
}

export interface OperatorOptions {
  /** Whether the instance has Google credentials; without, the page says so (rc62). */
  readonly google: boolean;
}

export function registerOperatorRoutes(
  app: Hono<AppEnv>,
  deps: AuthDeps,
  options: OperatorOptions,
): void {
  const config = deps.capabilities ?? EVERYTHING;
  /** The signed-in operator, or a response: sign in, or 404 for anyone else. */
  const operator = async (c: Context<AppEnv>): Promise<SignedIn | Response> => {
    const me = requireSignedIn(c);
    if (me instanceof Response) return me;
    // rc60: an operator named in the configuration, or one the instance keeps (the setup link).
    return isOperator(config, me.email) || (await isKeptOperator(deps.storage, me.personId))
      ? me
      : await c.notFound();
  };
  const render = async (
    c: Context<AppEnv>,
    me: SignedIn,
    notice: Html | string,
    status: 200 | 400 = 200,
  ) =>
    c.html(
      operatorPage(
        c,
        me,
        config,
        await listGrants(deps.storage),
        await listCapabilityChanges(deps.storage),
        await listKeptOperators(deps.storage),
        await listCurators(deps.storage),
        notice,
        options.google,
        await recentReports(deps.storage, deps.now()),
      ),
      status,
    );

  app.get(OPERATOR_PATH, async (c) => {
    const me = await operator(c);
    if (me instanceof Response) return me;
    c.header("Cache-Control", "no-store");
    return render(c, me, "");
  });

  app.get(`${OPERATOR_PATH}/problems/:id`, async (c) => {
    const me = await operator(c);
    if (me instanceof Response) return me;
    c.header("Cache-Control", "private, no-store");
    c.header("Referrer-Policy", "no-referrer");
    const id = c.req.param("id");
    const report = await reportById(deps.storage, id, deps.now());
    if (report === null) return c.notFound();
    const { added, pictures } = await findAdded(deps.storage, { id }, deps.now());
    const at = `${OPERATOR_PATH}/problems/${id}/pictures`;
    return c.html(
      page(
        c,
        "A problem report",
        html`<h1>A problem report</h1>
${reportContent(report, addedParts(added, pictures, at))}
<p class="muted">Sent ${minuteOf(report.createdAt)}. It’s deleted on ${minuteOf(report.expiresAt)}.</p>
<p><a href="${OPERATOR_PATH}">Operator page</a></p>`,
      ),
    );
  });

  app.get(`${OPERATOR_PATH}/problems/:id/pictures/:picture`, async (c) => {
    const me = await operator(c);
    if (me instanceof Response) return me;
    const { id, picture } = c.req.param();
    return sendPicture(c, await findPicture(deps.storage, { id }, picture, deps.now()));
  });

  app.post(`${OPERATOR_PATH}/grant`, async (c) => {
    const me = await operator(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const capability = capabilitySchema.safeParse(form.capability);
    let email: string;
    try {
      email = normalizeEmail(typeof form.email === "string" ? form.email : "");
    } catch {
      return render(c, me, html`<p class="error">That isn't an email address.</p>`, 400);
    }
    if (!capability.success)
      return render(c, me, html`<p class="error">Choose a capability.</p>`, 400);
    await grantCapability(deps.storage, {
      email,
      capability: capability.data,
      actorId: me.personId,
      now: deps.now(),
    });
    return c.redirect(OPERATOR_PATH, 303);
  });

  app.post(`${OPERATOR_PATH}/revoke`, async (c) => {
    const me = await operator(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const capability = capabilitySchema.safeParse(form.capability);
    if (!capability.success || typeof form.person !== "string")
      return render(c, me, html`<p class="error">Choose what to revoke.</p>`, 400);
    await revokeCapability(deps.storage, {
      personId: form.person,
      capability: capability.data,
      actorId: me.personId,
      now: deps.now(),
    });
    return c.redirect(OPERATOR_PATH, 303);
  });

  // rc71: curators of the directory, named and removed by address, logged as a grant is.
  app.post(`${OPERATOR_PATH}/curators`, async (c) => {
    const me = await operator(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    let email: string;
    try {
      email = normalizeEmail(typeof form.email === "string" ? form.email : "");
    } catch {
      return render(c, me, html`<p class="error">That isn't an email address.</p>`, 400);
    }
    await nameCurator(deps.storage, { email, actorId: me.personId, now: deps.now() });
    return c.redirect(OPERATOR_PATH, 303);
  });

  app.post(`${OPERATOR_PATH}/curators/remove`, async (c) => {
    const me = await operator(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    if (typeof form.person !== "string")
      return render(c, me, html`<p class="error">Choose whom to remove.</p>`, 400);
    await removeCurator(deps.storage, {
      personId: form.person,
      actorId: me.personId,
      now: deps.now(),
    });
    return c.redirect(OPERATOR_PATH, 303);
  });

  // rc84: the picture on top of an event, by the address of the page it is on.
  app.post(`${OPERATOR_PATH}/covers`, async (c) => {
    const me = await operator(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    const page = typeof form.page === "string" ? form.page : "";
    const id = /\/events\/([0-9a-f-]{36})(?![0-9a-f-])/.exec(page)?.[1];
    if (id === undefined)
      return render(
        c,
        me,
        html`<p class="error">That isn't the address of an event's page.</p>`,
        400,
      );
    const removed = await takeDownEventCover(deps.storage, id);
    return render(
      c,
      me,
      html`<p class="notice">${
        removed
          ? "Removed the picture on top of that page. Its address no longer answers, though a browser that showed it may keep a copy for up to a week."
          : "There is no picture on top of that page."
      }</p>`,
    );
  });

  app.post(`${OPERATOR_PATH}/pictures`, async (c) => {
    const me = await operator(c);
    if (me instanceof Response) return me;
    const form = await c.req.parseBody();
    if (!(await verifyFormCsrf(me, form))) return rejectedPage(c, form);
    let email: string;
    try {
      email = normalizeEmail(typeof form.email === "string" ? form.email : "");
    } catch {
      return render(c, me, html`<p class="error">That isn't an email address.</p>`, 400);
    }
    const person = await findPersonByEmail(deps.storage, email);
    if (person === null)
      return render(c, me, html`<p class="notice">No account has the address ${email}.</p>`);
    const removed = await removeEveryPicture(deps.storage, person.id);
    return render(
      c,
      me,
      html`<p class="notice">${
        removed === 0
          ? html`${email} has no picture.`
          : html`Removed ${email}'s ${removed === 1 ? "picture" : `${removed} pictures`}. Their addresses no longer answer, though a browser that showed one may keep a copy for up to a week.`
      }</p>`,
    );
  });
}
