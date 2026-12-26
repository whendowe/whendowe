// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useRef, useState } from "react";
import { Platform } from "react-native";
import { TEST_BUILD } from "./build";
import { alone } from "./calendar/syncer";
import { askToConnect, finishConnecting } from "./calendar/turn-on";
import { codeIn } from "./connect";
import { getKept } from "./keep";
import { isConnected } from "./kept";
import type { ConnectingState } from "./screens/SettingsScreen";

// Connecting, step by step: the app opens the instance's page, the person agrees there, and the
// page answers with the app's own link, which the pages hand here instead of opening.

const BUILD = TEST_BUILD ? "dev" : "release";

function phoneName(): string {
  if (Platform.OS !== "android") return "A phone";
  const { Manufacturer, Model } = Platform.constants;
  // "Google Pixel 9", and not "samsung samsung SM-S901B".
  return Model.toLowerCase().startsWith(Manufacturer.toLowerCase())
    ? Model
    : `${Manufacturer} ${Model}`;
}

export function useConnecting(
  origin: string | null,
  openPage: (url: string) => void,
  onDone: () => void,
) {
  const [state, setState] = useState<ConnectingState>("no");
  const taken = useRef<string | null>(null);

  const connect = useCallback(async () => {
    if (origin === null) return;
    try {
      const page = await askToConnect(origin, phoneName(), BUILD);
      setState("no");
      openPage(page);
    } catch {
      setState("failed");
      onDone();
    }
  }, [origin, openPage, onDone]);

  /** The link a page answers with. Android may tell of it more than once; the code is used once. */
  const takeLink = useCallback(
    (link: string): boolean => {
      const code = codeIn(link, BUILD);
      if (code === null) return false;
      if (origin === null || taken.current === code) return true;
      taken.current = code;
      setState("now");
      // Between two syncs, never during one: that one's key and memory belong together.
      void alone(() => finishConnecting(origin, code))
        .then(
          () => setState("no"),
          // Connected, with only the calendar not made: the settings offer that by itself.
          () => setState(isConnected(getKept()) ? "no" : "failed"),
        )
        .finally(onDone);
      return true;
    },
    [origin, onDone],
  );
  return { state, connect, takeLink };
}
