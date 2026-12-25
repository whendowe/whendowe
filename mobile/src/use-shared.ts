// SPDX-License-Identifier: AGPL-3.0-or-later
import { clearSharedPayloads, getSharedPayloads } from "expo-sharing";
import { useCallback, useEffect, useState } from "react";
import { AppState, Linking } from "react-native";
import { type Shared, sharedIn } from "./share";

// What was shared to the app, once. expo-sharing's own hook isn't used: it also fetches what a
// shared link leads to, and the app asks nothing of an address somebody shared.

function read(): Shared | null {
  const text = getSharedPayloads().find((p) => p.shareType === "text" || p.shareType === "url");
  // Read once: coming back to the app later is not sharing it again.
  clearSharedPayloads();
  return text === undefined ? null : sharedIn(text.value);
}

export function useShared(): { readonly shared: Shared | null; readonly taken: () => void } {
  const [shared, setShared] = useState<Shared | null>(null);
  useEffect(() => {
    const look = () => {
      const now = read();
      if (now !== null) setShared(now);
    };
    look();
    // It comes with the app being opened, or, when it is in front already, with a link of its own.
    const state = AppState.addEventListener("change", (to) => {
      if (to === "active") look();
    });
    const link = Linking.addEventListener("url", look);
    return () => {
      state.remove();
      link.remove();
    };
  }, []);
  return { shared, taken: useCallback(() => setShared(null), []) };
}
