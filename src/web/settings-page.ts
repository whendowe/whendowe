// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Context } from "hono";
import { type Html, html } from "./layout.js";
import { type AppEnv, page } from "./session.js";

// The frame of a settings page (DESIGN §10 *After the first answer*, rc73), one for an event's and
// a group's: yours first, then everyone's, and why a form was refused said in its section.

/** A section by its anchor, and what is in it: "" when this person has none, and it isn't drawn. */
export type Section<Id extends string> = readonly [Id, Html | string];

/** Why a form was refused, and the section it is in, where the form's POST scrolls to. */
export interface Refused<Id extends string> {
  readonly at: Id;
  readonly text: string;
}

export function settingsFrame<Id extends string>(
  c: Context<AppEnv>,
  v: {
    /** The page these are the settings of. */
    readonly of: { readonly href: string; readonly name: string };
    readonly mine: { readonly note: string; readonly sections: readonly Section<Id>[] };
    readonly everyones: {
      readonly heading: Html;
      readonly note: string;
      readonly sections: readonly Section<Id>[];
    };
    /** What follows the last section. */
    readonly last?: Html;
    readonly notice: Refused<Id> | null;
  },
): string {
  const { notice } = v;
  const said = notice === null ? "" : html`<p class="error">${notice.text}</p>`;
  // Someone may be told why a form not shown to them was refused: then it is said at the top.
  const placed = [...v.mine.sections, ...v.everyones.sections].some(
    ([id, body]) => id === notice?.at && body !== "",
  );
  const draw = (sections: readonly Section<Id>[]) =>
    sections.map(([id, body]) =>
      body === ""
        ? ""
        : html`<section id="${id}">${id === notice?.at ? said : ""}${body}</section>
`,
    );
  return page(
    c,
    `Settings · ${v.of.name}`,
    html`<p><a href="${v.of.href}">← ${v.of.name}</a></p>
<h1>Settings</h1>
${placed ? "" : said}
<h2>Yours</h2>
<p class="muted">${v.mine.note}</p>
${draw(v.mine.sections)}
<h2>${v.everyones.heading}</h2>
<p class="muted">${v.everyones.note}</p>
${draw(v.everyones.sections)}${v.last ?? ""}`,
  );
}
