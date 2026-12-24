// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AppState, Linking } from "react-native";
import { APP_ID, APP_NAME } from "../build";
import type { Kept } from "../kept";
import type { Entry } from "./entries";
import { askPermission, look, makeCalendar, permission, removeCalendar } from "./phone";

// Turning the phone's calendar on and off, and reading it, for the settings screen.

const MAKER = { id: APP_ID, name: APP_NAME };

export type CalendarState =
  | { readonly kind: "off"; readonly why: "gone" | "refused" | "failed" | null }
  /** On, but Android took the permission back. */
  | { readonly kind: "locked" }
  | { readonly kind: "hidden" }
  | { readonly kind: "failed" }
  | { readonly kind: "on"; readonly entries: readonly Entry[] };

export interface PhoneCalendar {
  readonly state: CalendarState;
  readonly busy: boolean;
  readonly readAt: string | null;
  readonly turnOn: () => void;
  readonly turnOff: () => void;
  readonly read: () => void;
  readonly openPermissions: () => void;
}

/** What turning it off would lose, asked about when there is something, or when nobody can tell. */
function warning(state: CalendarState): string | null {
  if (state.kind === "off") return null;
  if (state.kind !== "on")
    return "What was added to it can't be read now. It goes with the calendar.";
  const n = state.entries.length;
  if (n === 0) return null;
  return n === 1
    ? "The event added to it is only on this phone, and goes with the calendar."
    : `The ${n} events added to it are only on this phone, and go with the calendar.`;
}

export function useCalendar(kept: Kept, keep: (change: Partial<Kept>) => void): PhoneCalendar {
  const id = kept.calendar;
  const [state, setState] = useState<CalendarState>(
    id === null ? { kind: "off", why: null } : { kind: "on", entries: [] },
  );
  // One thing at a time: a second tap while Android is asked must not make a second calendar.
  const working = useRef(false);
  const [busy, setBusy] = useState(false);
  const alone = useCallback((work: () => Promise<void>) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    void work().finally(() => {
      working.current = false;
      setBusy(false);
    });
  }, []);

  const readNow = useCallback(
    async (calendar: string): Promise<CalendarState> => {
      try {
        if ((await permission()) !== "granted") return { kind: "locked" };
        const now = new Date();
        const seen = await look(calendar, MAKER, now);
        if (seen.kind === "gone") {
          keep({ calendar: null, readAt: null });
          return { kind: "off", why: "gone" };
        }
        if (seen.kind === "hidden") return { kind: "hidden" };
        keep({ readAt: now.toISOString() });
        return { kind: "on", entries: seen.entries };
      } catch {
        return { kind: "failed" };
      }
    },
    [keep],
  );

  const read = useCallback(() => {
    if (id !== null) alone(async () => setState(await readNow(id)));
  }, [id, alone, readNow]);

  // When the app opens, and each time it is come back to: perhaps from adding an event.
  useEffect(() => {
    read();
    const back = AppState.addEventListener("change", (to) => {
      if (to === "active") read();
    });
    return () => back.remove();
  }, [read]);

  const turnOn = () =>
    alone(async () => {
      try {
        if ((await askPermission()) !== "granted") return setState({ kind: "off", why: "refused" });
        const made = await makeCalendar(MAKER);
        try {
          keep({ calendar: made, readAt: null });
        } catch (error) {
          // Without its id it could never be found again, so it doesn't stay.
          await removeCalendar(made, MAKER);
          throw error;
        }
        setState({ kind: "on", entries: [] });
      } catch {
        setState({ kind: "off", why: "failed" });
      }
    });

  const remove = (calendar: string) =>
    alone(async () => {
      try {
        await removeCalendar(calendar, MAKER);
        keep({ calendar: null, readAt: null });
        setState({ kind: "off", why: null });
      } catch {
        setState((await permission()) === "granted" ? { kind: "failed" } : { kind: "locked" });
      }
    });

  const turnOff = () => {
    if (id === null) return;
    // Read again first: something may have been added since the list was drawn.
    alone(async () => {
      const now = await readNow(id);
      setState(now);
      if (now.kind === "off" || now.kind === "locked") return;
      const lost = warning(now);
      // Once this has let go: removing is a piece of work of its own.
      if (lost === null) setTimeout(() => remove(id), 0);
      else
        Alert.alert("Remove the WhenDoWe calendar?", lost, [
          { text: "Keep it", style: "cancel" },
          { text: "Remove", style: "destructive", onPress: () => remove(id) },
        ]);
    });
  };

  return {
    state,
    busy,
    readAt: kept.readAt,
    turnOn,
    turnOff,
    read,
    openPermissions: () => void Linking.openSettings(),
  };
}
