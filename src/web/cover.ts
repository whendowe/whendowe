// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";
import type { StoragePort } from "../db/port.js";
import type { Cover } from "../events/cover.js";
import { DESCRIBED_MAX } from "../events/cover.js";
import type { CanonicalEvent } from "../events/event.js";
import { pictureUrl } from "../people/picture.js";
import { type Html, html } from "./layout.js";
import { pictureShrinkAssets } from "./picture-shrink.js";

// The top of an event's page (DESIGN §10 *A picture and an emoji*, rc84 P1): its picture in a band
// as wide as Facebook's, which is a link to all of it; with an emoji and no picture, a lower band
// with the emoji large in its calendar's colour; with neither, nothing. And the form that puts a
// picture there. Only for whoever sees the event's name: the caller checks, and for anyone else
// neither asks for it nor says so.

export interface Top {
  readonly cover: Cover | null;
  /** The colour its calendar has for this person, when it is from one they follow. */
  readonly colour: string | null;
}

/** What is on top of the event for this person: one read. */
export async function topOf(storage: StoragePort, eventId: string, personId: string): Promise<Top> {
  const [row] = await storage.query({
    sql: `SELECT c.id, c.small_id, c.described,
            (SELECT f.colour FROM calendar_follow f LEFT JOIN group_member m
                ON m.group_id = f.group_id AND m.person_id = ?
              WHERE (f.person_id = ? OR m.person_id IS NOT NULL)
                AND e.owner_id = ? AND substr(e.followed_from, 1, length(f.calendar_id) + 1) = f.calendar_id || '/'
              ORDER BY f.person_id IS NULL, f.created_at LIMIT 1) AS colour
          FROM canonical_event e LEFT JOIN cover c ON c.event_id = e.id WHERE e.id = ?`,
    params: [personId, personId, personId, eventId],
  });
  const r = z
    .object({
      id: z.string().nullable(),
      small_id: z.string().nullable(),
      described: z.string().nullable(),
      colour: z.string().nullable(),
    })
    .parse(row);
  return {
    cover: r.id === null ? null : { id: r.id, smallId: r.small_id, described: r.described },
    colour: r.colour,
  };
}

const STYLE = html`<style>
  /* On a phone from side to side; where there is room, a picture as wide as the one column. */
  .top-cover, .top-emoji { display: block; box-sizing: border-box; margin: 0 -1.25rem 16px; max-width: 34rem; }
  .top-cover img { display: block; width: 100%; aspect-ratio: 1.91; object-fit: cover; background: var(--tile); }
  .top-emoji { display: flex; align-items: center; height: 104px; padding: 0 1.5rem;
    background: color-mix(in srgb, var(--fc, var(--fg)) 22%, var(--paper)); }
  .top-emoji span { font-size: 60px; line-height: 1; transform: rotate(-6deg);
    /* A sticker, as the drawings have it: an edge of card, and a hard shadow. */
    filter: drop-shadow(0 2px 0 var(--card)) drop-shadow(0 -2px 0 var(--card)) drop-shadow(2px 0 0 var(--card))
      drop-shadow(-2px 0 0 var(--card)) drop-shadow(3px 3px 0 var(--shadow)); }
  @media (width >= 34rem) {
    .top-cover, .top-emoji { margin: 0 0 16px; }
    .top-cover img, .top-emoji { border-radius: 12px; }
  }
  .cover-form { margin: 16px 0; }
  .cover-form summary { min-height: 44px; display: flex; align-items: center; cursor: pointer; text-decoration: underline; }
  .cover-form input:not([type=file]):not([type=hidden]) { width: 100%; }
</style>`;

/** The band, above the event's name; nothing when it has neither. */
export function topBand({ cover, colour }: Top, emoji: string | null): Html | "" {
  if (cover !== null)
    return html`${STYLE}<a class="top-cover" href="${pictureUrl(cover.id)}"><img src="${pictureUrl(cover.id)}" alt="${cover.described ?? ""}" /><span class="wd-sr">See all of the picture</span></a>`;
  if (emoji === null) return "";
  return html`${STYLE}<div class="top-emoji${colour === null ? "" : ` wd-${colour}`}" aria-hidden="true"><span>${emoji}</span></div>`;
}

/** Where its form posts, and Remove. */
export const coverPath = (event: Pick<CanonicalEvent, "id">) => `/events/${event.id}/picture`;

/**
 * Add, change or remove the picture, folded; open with why when one was refused. Posts a file, so
 * it works without scripts; with them the page makes the two sizes, and takes a pasted picture.
 */
export function coverForm(input: {
  readonly event: Pick<CanonicalEvent, "id">;
  readonly cover: Cover | null;
  readonly csrf: string;
  /** Why what was sent was refused, and what it was said to show. */
  readonly refused?: { readonly why: string; readonly described: string } | null;
}): Html {
  const { event, cover, csrf, refused = null } = input;
  const field = html`<input type="hidden" name="csrf" value="${csrf}" />`;
  return html`${STYLE}<details class="cover-form" id="picture"${refused === null ? "" : html` open`}><summary>${cover === null ? "Add a picture" : "Change the picture"}</summary>
${refused === null ? "" : html`<p class="error">${refused.why}</p>`}
<form method="post" action="${coverPath(event)}#picture" enctype="multipart/form-data">${field}
  <p><label>A picture for the top of this page<br /><input type="file" name="picture" accept="image/jpeg,image/png,image/webp"${cover === null ? " required" : ""} data-picture-cover /></label><input type="file" name="small" hidden aria-hidden="true" tabindex="-1" /></p>
  <p class="muted" data-picture-said aria-live="polite">A JPEG, PNG or WebP picture, at most 512 KB.</p>
  <p><label>What it shows <span class="muted">(optional, for whoever can't see it)</span><br /><input name="described" maxlength="${String(DESCRIBED_MAX)}" value="${refused?.described ?? cover?.described ?? ""}" /></label></p>
  <p class="muted">Whoever sees this event's name sees it. Where it was taken, and anything else the file says about it, is removed before it is kept.</p>
  <p><button type="submit">Save picture</button></p>
</form>
${cover === null ? "" : html`<form method="post" action="${coverPath(event)}/remove">${field}<button type="submit">Remove the picture</button></form>`}
${pictureShrinkAssets()}</details>`;
}
