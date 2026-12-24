// SPDX-License-Identifier: AGPL-3.0-or-later
import { z } from "zod";

// What the plan needs of the instance's side, field for field as src/app-api/contract.ts has it
// (rc74 M1). That file isn't on this branch yet: when it is, these types come from it and this
// file goes.

/** One of your events, as GET /api/app/events gives it: contract.ts AppEvent. */
export interface AppEvent {
  readonly id: string;
  readonly status: "scheduled" | "cancelled";
  readonly title: string;
  readonly location: string | null;
  readonly description: string | null;
  readonly url: string | null;
  readonly allDay: boolean;
  readonly startLocal: string;
  readonly endLocal: string;
  readonly tzid: string | null;
  readonly startUtc: string | null;
  readonly endUtc: string | null;
  readonly rrule: string | null;
  readonly removed: readonly string[];
}

/** The whole answer: contract.ts EventsResponse. */
export interface EventsResponse {
  readonly events: readonly AppEvent[];
  readonly saved: readonly { readonly entryId: string }[];
}

/** An event added on the phone, as POST /api/app/saved takes it: contract.ts AddedEvent. */
export const addedEventSchema = z.object({
  title: z.string(),
  location: z.string().nullable(),
  description: z.string().nullable(),
  url: z.string().nullable(),
  allDay: z.boolean(),
  startLocal: z.string(),
  endLocal: z.string(),
  tzid: z.string().nullable(),
});
export type AddedEvent = z.infer<typeof addedEventSchema>;

export type SavedResult =
  | { readonly entryId: string; readonly result: "saved" | "gone" }
  | {
      readonly entryId: string;
      readonly result: "refused";
      readonly why: "over" | "invalid" | "full";
    };

export const MAX_ENTRIES = 50;
export const LIMITS = { title: 200, location: 500, description: 2000, url: 2000 } as const;
