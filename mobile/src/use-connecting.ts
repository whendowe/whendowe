// SPDX-License-Identifier: AGPL-3.0-or-later
import { CryptoDigestAlgorithm, digest, getRandomBytes, randomUUID } from "expo-crypto";
import { useCallback, useRef, useState } from "react";
import { Platform } from "react-native";
import { TEST_BUILD } from "./build";
import { alone } from "./calendar/syncer";
import { type Connecting, codeIn, startConnecting } from "./connect";
import { keep, writeKey } from "./keep";
import type { ConnectingState } from "./screens/SettingsScreen";
import { askKey } from "./sync/api";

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
  const pending = useRef<(Connecting & { readonly origin: string }) | null>(null);

  const connect = useCallback(async () => {
    if (origin === null) return;
    const started = await startConnecting({
      origin,
      phone: phoneName(),
      build: BUILD,
      randomBytes: getRandomBytes,
      sha256: async (text) =>
        new Uint8Array(await digest(CryptoDigestAlgorithm.SHA256, new TextEncoder().encode(text))),
    });
    pending.current = { ...started, origin };
    setState("no");
    openPage(started.page);
  }, [origin, openPage]);

  /** The link a page answers with. Android may tell of it more than once; the code is used once. */
  const takeLink = useCallback(
    (link: string): boolean => {
      const code = codeIn(link, BUILD);
      if (code === null) return false;
      const asked = pending.current;
      if (asked === null || asked.origin !== origin) return true;
      pending.current = null;
      setState("now");
      // Between two syncs, never during one: that one's key and memory belong together.
      void alone(async () => {
        const { key, account } = await askKey(asked.origin, code, asked.verifier);
        await writeKey(key);
        keep({
          connection: { account: `${asked.origin} ${account}`, id: randomUUID(), ended: false },
        });
      })
        .then(
          () => setState("no"),
          () => setState("failed"),
        )
        .finally(onDone);
      return true;
    },
    [origin, onDone],
  );
  return { state, connect, takeLink };
}
