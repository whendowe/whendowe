// SPDX-License-Identifier: AGPL-3.0-or-later
import { clearSharedPayloads, getSharedPayloads } from "expo-sharing";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Linking } from "react-native";
import { type Shared, sharedIn } from "./share";
import { seenIn, step, type Waiting, waitFor } from "./share-waiting";

// What was shared to the app, once. expo-sharing's own hook isn't used: it also fetches what a
// shared link leads to, and the app asks nothing of an address somebody shared.

function read(): Shared | null {
  const text = getSharedPayloads().find((p) => p.shareType === "text" || p.shareType === "url");
  // Read once: coming back to the app later is not sharing it again.
  clearSharedPayloads();
  return text === undefined ? null : sharedIn(text.value);
}

/**
 * Opens the save form for what is shared, now or once somebody is signed in. `looking` is given to
 * the pages while something waits, and they tell `look` what they show.
 */
export function useShared(
  origin: string | null,
  openPage: (url: string) => void,
): { readonly looking: object | null; readonly look: (message: string) => void } {
  // The one that counts; the state only makes the pages look again when something new waits.
  const waiting = useRef<Waiting | null>(null);
  const [looking, setLooking] = useState<object | null>(null);
  useEffect(() => {
    const take = () => {
      const shared = read();
      if (shared === null) return;
      waiting.current = waitFor(shared, Date.now());
      setLooking({});
    };
    take();
    // It comes with the app being opened, or, when it is in front already, with a link of its own.
    const state = AppState.addEventListener("change", (to) => {
      if (to === "active") take();
    });
    const link = Linking.addEventListener("url", take);
    return () => {
      state.remove();
      link.remove();
    };
  }, []);
  const look = useCallback(
    (message: string) => {
      const seen = seenIn(message);
      if (seen === null || waiting.current === null || origin === null) return;
      const next = step(waiting.current, seen, origin, Date.now());
      waiting.current = next.waiting;
      if (next.waiting === null) setLooking(null);
      if (next.open !== null) openPage(next.open);
    },
    [origin, openPage],
  );
  return { looking, look };
}
