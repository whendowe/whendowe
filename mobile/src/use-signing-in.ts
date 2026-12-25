// SPDX-License-Identifier: AGPL-3.0-or-later
import { CryptoDigestAlgorithm, digest, getRandomBytes } from "expo-crypto";
import { useCallback, useEffect, useRef, useState } from "react";
import { Linking } from "react-native";
import { TEST_BUILD } from "./build";
import { forgetPending, readPending, writePending } from "./keep";
import {
  parsePending,
  type Said,
  saidIn,
  sessionScript,
  signInCodeIn,
  startSigningIn,
} from "./sign-in";

// Signing in, step by step: the app's own screen, the phone's browser, and back by the app's link,
// whether the app was still running or not. The pages then ask for the session themselves.

const BUILD = TEST_BUILD ? "dev" : "release";

export type SigningInState = "no" | "now" | Exclude<Said, "done"> | "no-browser";

export function useSigningIn(
  origin: string | null,
  /** Show the app's sign-in screen. */
  showScreen: () => void,
  /** Signed in: open this page. */
  onDone: (url: string) => void,
) {
  const [state, setState] = useState<SigningInState>("no");
  /** What the pages are to run, once for each. */
  const [script, setScript] = useState<{ readonly text: string } | null>(null);
  const next = useRef("/");

  /** A page asked to sign in: `to` is where it wants to be after. */
  const ask = useCallback(
    (to: string) => {
      next.current = to;
      setState("no");
      showScreen();
    },
    [showScreen],
  );

  const openBrowser = useCallback(async () => {
    if (origin === null) return;
    setState("no");
    try {
      const { pending, page } = await startSigningIn({
        origin,
        next: next.current,
        build: BUILD,
        now: Date.now(),
        randomBytes: getRandomBytes,
        sha256: async (text) =>
          new Uint8Array(
            await digest(CryptoDigestAlgorithm.SHA256, new TextEncoder().encode(text)),
          ),
      });
      await writePending(JSON.stringify(pending));
      await Linking.openURL(page);
    } catch {
      setState("no-browser");
    }
  }, [origin]);

  useEffect(() => {
    if (origin === null) return;
    const take = async (link: string | null | undefined) => {
      const code = link == null ? null : signInCodeIn(link, BUILD);
      if (code === null) return;
      const pending = parsePending(await readPending(), origin, Date.now());
      // None: the same link told of again, or one this app never asked for.
      if (pending === null) return;
      await forgetPending();
      next.current = pending.next;
      setState("now");
      showScreen();
      setScript({ text: sessionScript(origin, code, pending.verifier) });
    };
    const refused = () => setState("failed");
    Linking.getInitialURL().then(take).catch(refused);
    const link = Linking.addEventListener("url", ({ url }) => void take(url).catch(refused));
    return () => link.remove();
  }, [origin, showScreen]);

  /** A page's message: true when it was the answer about the session. */
  const hear = useCallback(
    (message: string): boolean => {
      const said = saidIn(message);
      if (said === null) return false;
      // Only while it was asked for.
      if (script === null) return true;
      setScript(null);
      if (said !== "done") setState(said);
      else {
        setState("no");
        onDone(`${origin ?? ""}${next.current}`);
      }
      return true;
    },
    [origin, onDone, script],
  );

  return { state, script, ask, openBrowser, hear };
}
