// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Context } from "hono";
import { groupDefaultVerified } from "../../events/event.js";
import {
  defaultOwnAnswersOnly,
  type GroupMembership,
  groupCalendarAs,
  groupEmoji,
  groupRetention,
} from "../../people/group.js";
import { accountPictureId, type GroupPicture, groupPicture } from "../../people/picture.js";
import { emojiAssets, emojiField } from "../emoji-field.js";
import {
  GROUPS_PATH,
  type Html,
  html,
  namePicture,
  ownAnswersForm,
  retentionSection,
} from "../layout.js";
import { pictureShrinkAssets } from "../picture-shrink.js";
import type { AppEnv, SignedIn } from "../session.js";
import { type Refused, type Section, settingsFrame } from "../settings-page.js";
import { appearanceSection } from "./account.js";
import { calendarAsChoices, verifyRefusal } from "./events.js";
// A cycle (feeds.ts draws this page for the POSTs it holds), safe: read only inside functions.
import { type FeedRouteDeps, feedSection, sharedLinksSection } from "./feeds.js";

// A group's settings (DESIGN §10 *After the first answer*, rc73): what you set about it for
// yourself, then what its organizers set for everyone. The POSTs, and who may make them, are in
// groups.ts and feeds.ts; each comes back to its section here. A section is drawn for whoever
// could use it, or read it, on the group's own page before rc73.

/** A section of the page, by its anchor. Fixed: where a POST returns to is never read from it. */
export type GroupSection =
  | "picture"
  | "feed"
  | "in-my-calendar"
  | "appear"
  | "own-answers"
  | "emoji"
  | "shared"
  | "verifying"
  | "kept";

/** The settings of a group, at a section when there is one to come back to. */
export function groupSettingsPath(groupId: string, section?: GroupSection): string {
  return `${GROUPS_PATH}/${groupId}/settings${section === undefined ? "" : `#${section}`}`;
}

/** The settings page. `notice` is said in its section, where the form's POST scrolls to. */
export async function groupSettingsPage(
  c: Context<AppEnv>,
  deps: FeedRouteDeps,
  membership: GroupMembership,
  me: SignedIn,
  notice: Refused<GroupSection> | null = null,
  /** rc84: the emoji as it was typed, when it was refused. */
  typedEmoji: string | null = null,
): Promise<string> {
  const { group, role } = membership;
  const organizer = role === "organizer";
  const at = `${GROUPS_PATH}/${group.id}`;
  const csrf = me.csrfToken;
  const mine: readonly Section<GroupSection>[] = [
    ["picture", await pictureSection(deps, membership, me)],
    ["feed", await feedSection(deps, { personId: me.personId, groupId: group.id }, csrf)],
    ["in-my-calendar", await calendarAsSection(deps, membership, me)],
    [
      "appear",
      await appearanceSection(
        deps.storage,
        { kind: "group", id: group.id },
        me,
        `${at}/me`,
        "group",
      ),
    ],
    [
      "own-answers",
      ownAnswersForm({
        action: `${at}/own-answers#own-answers`,
        hidden: { csrf },
        on: await defaultOwnAnswersOnly(deps.storage, group.id, me.personId),
        where: "on new events from this group",
        noMail: deps.noMail === true,
      }),
    ],
  ];
  const everyones: readonly Section<GroupSection>[] = [
    ["emoji", await emojiSection(deps, membership, csrf, typedEmoji)],
    ["shared", await sharedLinksSection(deps, membership, csrf)],
    ["verifying", await verifiedDefault(deps, membership, me)],
    [
      "kept",
      retentionSection({
        days: await groupRetention(deps.storage, group.id),
        subject: "Events made in this group are",
        ends: "they end",
        form: organizer
          ? {
              action: `${at}/retention#kept`,
              csrf,
              note: "A change applies to events made from now on; events already made keep theirs.",
            }
          : null,
      }),
    ],
  ];
  return settingsFrame(c, {
    of: { href: at, name: group.name },
    mine: { note: "Each person in it has their own.", sections: mine },
    everyones: {
      heading: html`The group's`,
      note: organizer
        ? "These are for everyone in it."
        : "These are for everyone in it. Its organizers set them.",
      sections: everyones,
    },
    notice,
  });
}

/**
 * rc68 R5 (§10 *A different picture in a group*): how you are pictured here — your account's
 * picture, one of its own, or none — and the upload for one of its own.
 */
async function pictureSection(
  deps: FeedRouteDeps,
  membership: GroupMembership,
  me: SignedIn,
): Promise<Html> {
  const at = `${GROUPS_PATH}/${membership.group.id}/picture`;
  const now = (await groupPicture(deps.storage, me.personId, membership.group.id)) ?? {
    kind: "account",
  };
  const account = await accountPictureId(deps.storage, me.personId);
  const csrf = html`<input type="hidden" name="csrf" value="${me.csrfToken}" />`;
  const choice = (value: GroupPicture["kind"], label: Html) =>
    html`<p><label><input type="radio" name="choice" value="${value}"${now.kind === value ? html` checked` : ""} /> ${label}</label></p>`;
  return html`<h3>Your picture in this group</h3>
<p class="muted">What the people here see beside your name, here and on this group's events and questions. Everywhere else they see your account's.</p>
<form method="post" action="${at}/choice#picture">
  ${csrf}
  ${choice("account", html`${namePicture(account)}Your account's picture${account === null ? html` <span class="muted">(you have none: your initial)</span>` : ""}`)}
  ${now.kind === "own" ? choice("own", html`${namePicture(now.id)}Its own picture`) : ""}
  ${choice("none", html`No picture here`)}
  <p><button type="submit">Save</button></p>
</form>
<form method="post" action="${at}#picture" enctype="multipart/form-data">
  ${csrf}
  <p><label>${now.kind === "own" ? "Another picture for this group" : "A picture of its own"}<br /><input type="file" name="picture" accept="image/jpeg,image/png,image/webp" required data-picture-shrink /></label></p>
  <p><button type="submit">Upload</button></p>
</form>
${pictureShrinkAssets()}`;
}

/**
 * rc69 (DESIGN §10 *In my calendar as*): your default for how this group's events go into your
 * own feed and Google calendar — as they are, a line of yours ("Rehearsal"), or Busy. An event
 * can say otherwise.
 */
async function calendarAsSection(
  deps: FeedRouteDeps,
  membership: GroupMembership,
  me: SignedIn,
): Promise<Html> {
  const now = await groupCalendarAs(deps.storage, membership.group.id, me.personId);
  return html`<h3>This group's events in your calendar</h3>
<p class="muted">How they go into your own calendar feeds and Google Calendar. A line, or Busy, never shows the place or notes; without a line of yours, each event's own line or Busy. Each event can say otherwise. Nobody else's changes.</p>
<form method="post" action="${GROUPS_PATH}/${membership.group.id}/calendar-as#in-my-calendar">
  <input type="hidden" name="csrf" value="${me.csrfToken}" />
  ${calendarAsChoices({ current: now.as, line: now.line, fallback: "Rehearsal", group: null })}
  <p><button type="submit">Save</button></p>
</form>`;
}

/** rc84: the group's emoji, its organizers' to set; anyone else in it reads it, if it has one. */
async function emojiSection(
  deps: FeedRouteDeps,
  membership: GroupMembership,
  csrf: string,
  typed: string | null,
): Promise<Html | string> {
  const now = await groupEmoji(deps.storage, membership);
  if (membership.role !== "organizer")
    return now === null ? "" : html`<p class="muted">The group's emoji: ${now}</p>`;
  return html`<form method="post" action="${GROUPS_PATH}/${membership.group.id}/emoji#emoji">
  <input type="hidden" name="csrf" value="${csrf}" />
  ${emojiField(typed ?? now ?? "", "For its events that have none of their own. Everyone invited to them sees it, in the group or not.")}
  <p><button type="submit">Save</button></p>
</form>${emojiAssets()}`;
}

/** rc42: whether new events start verified — shown to everyone, set by organizers. */
async function verifiedDefault(
  deps: FeedRouteDeps,
  membership: GroupMembership,
  me: SignedIn,
): Promise<Html> {
  const on = await groupDefaultVerified(deps.storage, membership.group.id);
  const said = on
    ? html`New events in this group are verified: answers count only from each person's own email, or signed in.`
    : html`New events in this group aren't verified unless whoever makes one says so.`;
  if (membership.role !== "organizer") return html`<p class="muted">${said}</p>`;
  // rc43/rc60: why this organizer may not turn it on; turning it off is always theirs.
  const refusal = await verifyRefusal(deps, me.personId);
  if (!on && refusal !== null)
    return html`<p><label><input type="checkbox" name="on" disabled /> Verify answers on new events from this group</label><br />
  <span class="muted">${refusal}</span></p>`;
  return html`<form method="post" action="${GROUPS_PATH}/${membership.group.id}/verified#verifying">
  <input type="hidden" name="csrf" value="${me.csrfToken}" />
  <p><label><input type="checkbox" name="on" value="1"${on ? html` checked` : ""} /> Verify answers on new events from this group</label> <button type="submit">Save</button><br />
  <span class="muted">Events already made keep theirs.</span></p>
</form>`;
}
