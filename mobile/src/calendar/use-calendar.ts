// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AppState, Linking } from "react-native";
import { getKept, keep, readMemory, writeMemory } from "../keep";
import { isConnected, type Kept } from "../kept";
import type { PhoneEntry } from "../sync/convert";
import { afterAsked, waiting } from "../sync/memory";
import { addedIn, type Fate } from "./entries";
import { setBackgroundSync } from "./optional";
import { askPermission, look, permission, removeCalendar } from "./phone";
import { alone, MAKER, type Outcome, syncOnce } from "./syncer";
import { makeIfNone } from "./turn-on";

// Turning the phone's calendar on and off, syncing it, and what is in it, for the settings.

export type Added = readonly { readonly entry: PhoneEntry; readonly fate: Fate }[];

export type CalendarState =
  | { readonly kind: "off"; readonly why: "gone" | "refused" | "failed" | null }
  /** On, but Android took the permission back. */
  | { readonly kind: "locked" }
  | { readonly kind: "hidden" }
  | { readonly kind: "failed" }
  | { readonly kind: "on"; readonly added: Added; readonly waiting: number };

export interface PhoneCalendar {
  readonly state: CalendarState;
  readonly busy: boolean;
  readonly outcome: Outcome | null;
  /** Make it work, whatever is missing: the permission, an account, or the calendar itself. */
  readonly turnOn: () => void;
  readonly turnOff: () => void;
  readonly refresh: () => void;
  readonly answerWaiting: (send: "yes" | "no") => void;
  readonly openPermissions: () => void;
}

/** What turning it off would lose, asked about when there is something, or when nobody can tell. */
function warning(state: CalendarState): string | null {
  if (state.kind === "off") return null;
  if (state.kind !== "on")
    return "What was added to it can't be read now. It goes with the calendar.";
  if (state.added.length === 0) return null;
  const n = state.added.filter((a) => a.fate !== "saved").length;
  if (n === 0) return "What was added to it goes from this phone, and stays saved in WhenDoWe.";
  return n === 1
    ? "One event added to it is only on this phone, and goes with the calendar."
    : `${n} events added to it are only on this phone, and go with the calendar.`;
}

async function see(): Promise<CalendarState> {
  const { calendar } = getKept();
  if (calendar === null) return { kind: "off", why: null };
  try {
    if ((await permission()) !== "granted") return { kind: "locked" };
    const seen = await look(calendar, MAKER, new Date());
    if (seen.kind === "gone") {
      keep({ calendar: null, syncedAt: null });
      return { kind: "off", why: "gone" };
    }
    if (seen.kind === "hidden") return { kind: "hidden" };
    const memory = readMemory(calendar);
    return {
      kind: "on",
      added: addedIn(seen.entries, memory),
      waiting: memory === null ? 0 : waiting(memory),
    };
  } catch {
    return { kind: "failed" };
  }
}

export function useCalendar(
  kept: Kept,
  /** Open the instance's page that connects an account. The calendar is made once it has agreed. */
  onConnect: () => void,
  /** Android said no: show the settings, which say so. */
  onRefused: () => void,
): PhoneCalendar {
  const [state, setState] = useState<CalendarState>(
    kept.calendar === null ? { kind: "off", why: null } : { kind: "on", added: [], waiting: 0 },
  );
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [busy, setBusy] = useState(false);
  // A second tap while Android is asked must not make a second calendar.
  const working = useRef(false);
  const once = useCallback((work: () => Promise<void>) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    void alone(work)
      .catch(() => setState({ kind: "failed" }))
      .finally(() => {
        working.current = false;
        setBusy(false);
      });
  }, []);

  // Asked for while something else is going on, such as connecting, it follows that.
  const wanted = useRef(false);
  const refresh = useCallback(() => {
    if (working.current) {
      wanted.current = true;
      return;
    }
    once(async () => {
      do {
        wanted.current = false;
        if (getKept().calendar === null) return;
        setOutcome(await syncOnce());
        setState(await see());
      } while (wanted.current);
    });
  }, [once]);

  // Pressed while something else is going on, such as the first sync, it follows that.
  const turning = useRef<"no" | "wanted" | "now">("no");
  const turnOn = useCallback(() => {
    if (turning.current === "now") return;
    if (working.current) {
      turning.current = "wanted";
      return;
    }
    turning.current = "now";
    once(async () => {
      try {
        if ((await askPermission()) !== "granted") {
          setState(getKept().calendar === null ? { kind: "off", why: "refused" } : await see());
          return onRefused();
        }
        if (isConnected(getKept())) {
          await makeIfNone();
          setOutcome(await syncOnce());
        }
        setState(await see());
        // Never connected, or the sync has just found out that it no longer is.
        if (!isConnected(getKept())) onConnect();
      } catch {
        setState(getKept().calendar === null ? { kind: "off", why: "failed" } : { kind: "failed" });
      } finally {
        turning.current = "no";
      }
    });
  }, [once, onConnect, onRefused]);
  useEffect(() => {
    if (busy) return;
    if (turning.current === "wanted") turnOn();
    else if (wanted.current) refresh();
  }, [busy, turnOn, refresh]);

  // When the app opens, each time it is come back to (perhaps from adding an event), and as soon
  // as there is a calendar or a connection to sync.
  const { calendar, connection } = kept;
  const connected = calendar !== null && isConnected(kept);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new calendar or connection is what calls for a sync.
  useEffect(() => {
    refresh();
    const back = AppState.addEventListener("change", (to) => {
      if (to === "active") refresh();
    });
    return () => back.remove();
  }, [refresh, calendar, connection?.id]);
  useEffect(() => void setBackgroundSync(connected), [connected]);

  const remove = (id: string) =>
    once(async () => {
      try {
        await removeCalendar(id, MAKER);
        keep({ calendar: null, syncedAt: null });
        setState({ kind: "off", why: null });
      } catch {
        setState((await permission()) === "granted" ? { kind: "failed" } : { kind: "locked" });
      }
    });

  const turnOff = () => {
    const id = kept.calendar;
    if (id === null) return;
    // Read again first: something may have been added since the list was drawn.
    once(async () => {
      const now = await see();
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

  const answerWaiting = (send: "yes" | "no") =>
    once(async () => {
      const id = getKept().calendar;
      const memory = id === null ? null : readMemory(id);
      if (id === null || memory === null) return;
      writeMemory(id, afterAsked(memory, send));
      setOutcome(await syncOnce());
      setState(await see());
    });

  return {
    state,
    busy,
    outcome,
    turnOn,
    turnOff,
    refresh,
    answerWaiting,
    openPermissions: () => void Linking.openSettings(),
  };
}
