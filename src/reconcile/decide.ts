// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ProjectionRow } from "../db/schema.js";
import type { EventFields, ProviderEvent } from "../providers/base.js";
import type { Action } from "./actions.js";
import { isEcho, parseRing } from "./echo.js";

// The functional core (DESIGN.md §9): one pure decision per reconcile step.
// Effects (provider calls, storage writes) live in the thin interpreter in tick.ts.
// This purity is what lets Hegel exercise decisions cheaply under plain vitest.
// decidePull() is PULL's, MVP-5 (rc53); decidePush() is PUSH's, MVP-4 G2.

/**
 * PULL's decision for one change Google reports on a connection's calendar (§11
 * classify_and_apply). `projection` is this connection's copy of the event the change names by
 * its canonical id, or null when it names none of ours (an event of the person's own). The
 * caller hashes the incoming fields (fieldsHash), since hashing is async and this is pure.
 *
 * In order: one occurrence of a series is not taken in yet; a change to no copy of ours, to a
 * copy already given up, or to an older copy since replaced, is nothing to do; a deletion is
 * the person unsubscribing (rc45) unless the copy is already gone; our own write read back is
 * an echo (any of the three layers); anything else is a real edit.
 */
export function decidePull(
  projection: ProjectionRow | null,
  incoming: ProviderEvent,
  contentHash: string,
): Action {
  if (incoming.recurringEventId !== null) return { kind: "skip_instance" };
  if (projection === null || projection.unsubscribedAt !== null) return { kind: "noop" };
  if (projection.providerEventId !== incoming.id) return { kind: "noop" };
  if (incoming.isDeleted) {
    return projection.state === "deleted" ? { kind: "noop" } : { kind: "unsubscribe" };
  }
  const echo = isEcho(
    { nonce: incoming.metadata.writeNonce ?? null, etag: incoming.etag, contentHash },
    {
      recentWrites: parseRing(projection.recentWriteNonces),
      providerEtag: projection.providerEtag,
      lastPushedHash: projection.lastPushedHash,
    },
  );
  return echo ? { kind: "suppress_echo", incoming } : { kind: "apply_inbound", incoming };
}

/** What a copy should be, worked out from the person's feed (§10 rc40), with its push hash. */
export interface DesiredCopy {
  readonly fields: EventFields;
  readonly hash: string;
}

const HOUR_MS = 60 * 60_000;

/** How long one refused event is tried again before it is left alone (§12, rc79 Q3). */
export const GIVE_UP_EVENT_MS = 24 * HOUR_MS;

/** How long a calendar nothing works with is tried: stopping it asks its person to reconnect. */
export const GIVE_UP_CALENDAR_MS = 3 * 24 * HOUR_MS;

/**
 * Failures further apart than this are not one long failure: nothing was tried in between. An
 * event is tried each hour at the least, a calendar with nothing to send every six.
 */
export const EVENT_GAP_MS = 6 * HOUR_MS;
export const CALENDAR_GAP_MS = 24 * HOUR_MS;

/**
 * A calendar failing this long has failed its own reading too (every six hours), so it is the
 * calendar that fails and not one event.
 */
export const CALENDAR_DOWN_MS = 12 * HOUR_MS;

/** What a copy should be, for telling whether that changed: its push hash, or "" for gone. */
export const wantedHash = (desired: Pick<DesiredCopy, "hash"> | null): string =>
  desired?.hash ?? "";

/** Since when something has been failing, now that it failed again. */
export function failingFrom(
  now: string,
  before: { readonly since: string | null; readonly last: string | null },
  gapMs: number,
): string {
  const { since, last } = before;
  if (since === null || last === null) return now;
  return Date.parse(now) - Date.parse(last) < gapMs ? since : now;
}

/**
 * Whether a copy was tried for a day and refused each time (rc79 Q3): its last try, a day or
 * more after the first. The last try rather than the time now, so an instance that was off, or a
 * calendar that wasn't ticked, doesn't use the day up. Nor does a calendar that was itself down
 * at that try, failing since `calendarSince`: that has its own, longer limit.
 */
export function gaveUp(
  p: Pick<ProjectionRow, "state" | "failingSince" | "updatedAt">,
  calendarSince: string | null,
): boolean {
  if (p.state !== "error" || p.failingSince === null) return false;
  const last = Date.parse(p.updatedAt);
  if (calendarSince !== null && last - Date.parse(calendarSince) >= CALENDAR_DOWN_MS) return false;
  return last - Date.parse(p.failingSince) >= GIVE_UP_EVENT_MS;
}

/**
 * PUSH's decision for one event on one connection (§11): converge the copy to what the feed
 * says it should be. `desired` null means the event shouldn't be in this calendar (cancelled,
 * left, removed); `projection` null means WhenDoWe has never made a copy here.
 *
 * Steady state is `noop` with no write (§6): a synced copy whose hash matches. A copy found
 * deleted in the provider is never put back and never touched again (rc40). An errored copy
 * waits for its `retry_at` (§12), and after a day is left alone until it changes. A copy WhenDoWe
 * removed is made again if the event returns. `calendarSince`: since when nothing has worked with
 * the calendar, null while it works.
 */
export function decidePush(
  desired: DesiredCopy | null,
  projection: ProjectionRow | null,
  now: string,
  calendarSince: string | null = null,
): Action {
  if (projection === null) {
    return desired === null ? { kind: "noop" } : { kind: "create_mirror", fields: desired.fields };
  }
  if (projection.unsubscribedAt !== null) return { kind: "noop" };
  if (gaveUp(projection, calendarSince) && projection.failingHash === wantedHash(desired))
    return { kind: "noop" };
  if (projection.state === "error" && projection.retryAt !== null && projection.retryAt > now) {
    return { kind: "noop" };
  }
  const id = projection.state === "deleted" ? null : projection.providerEventId;
  if (desired === null) {
    return id === null ? { kind: "noop" } : { kind: "delete_mirror", providerEventId: id };
  }
  if (id === null) return { kind: "create_mirror", fields: desired.fields };
  if (projection.state === "synced" && projection.lastPushedHash === desired.hash) {
    return { kind: "noop" };
  }
  return { kind: "push", providerEventId: id, fields: desired.fields };
}

/** The first retry after a failure, and the longest wait between two (§12 capped backoff). */
export const RETRY_FIRST_MS = 60_000;
export const RETRY_CAP_MS = 60 * 60_000;

/**
 * When to try again after a failure: a minute after the first, then twice the last wait, at most
 * an hour. The last wait is read back from the row (when it was to be tried again, less when it
 * failed, both set at the failure), so the backoff needs no attempt counter.
 */
export function backoff(
  now: string,
  last: { readonly failedAt: string | null; readonly retryAt: string | null },
): string {
  const waited =
    last.failedAt !== null && last.retryAt !== null
      ? Date.parse(last.retryAt) - Date.parse(last.failedAt)
      : 0;
  const wait = waited > 0 ? Math.min(waited * 2, RETRY_CAP_MS) : RETRY_FIRST_MS;
  return new Date(Date.parse(now) + wait).toISOString();
}

/** When to try a failed copy again. */
export function nextRetryAt(now: string, previous: ProjectionRow | null): string {
  return backoff(now, {
    failedAt: previous?.updatedAt ?? null,
    retryAt: previous?.state === "error" ? previous.retryAt : null,
  });
}
