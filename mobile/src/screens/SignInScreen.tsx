// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect } from "react";
import { BackHandler, StyleSheet, View } from "react-native";
import { shortAddress } from "../address";
import { useColors } from "../theme";
import type { SigningInState } from "../use-signing-in";
import { Button, Line, Screen, Title } from "./ui";

const WHY: Partial<Record<SigningInState, string>> = {
  full: "Four accounts are signed in here already, which is the most. Sign out of one first.",
  refused: "That didn't sign you in: it took too long, or was used already. Try again.",
  failed: "That didn't sign you in. Check your connection and try again.",
  "no-browser": "The browser couldn't be opened. You can paste a sign-in link instead.",
};

/** In place of the website's own page for signing in, whose ways don't work inside an app. */
export function SignInScreen({
  origin,
  state,
  onBrowser,
  onPaste,
  onClose,
}: {
  readonly origin: string;
  readonly state: SigningInState;
  readonly onBrowser: () => void;
  readonly onPaste: () => void;
  readonly onClose: () => void;
}) {
  const c = useColors();
  useEffect(() => {
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      onClose();
      return true;
    });
    return () => back.remove();
  }, [onClose]);
  const why = WHY[state];
  const now = state === "now";
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: c.paper }]}>
      <Screen>
        <Title>{now ? "Signing you in…" : "Sign in"}</Title>
        {!now && (
          <Line>
            {`Your browser opens ${shortAddress(origin)}. Sign in there if you aren't already, then tap Continue in the app to come back here signed in.`}
          </Line>
        )}
        {why !== undefined && <Line tone="bad">{why}</Line>}
        {!now && <Button primary label="Open the browser" onPress={onBrowser} />}
        {!now && <Button label="Paste a sign-in link" onPress={onPaste} />}
        <Button label="Not now" onPress={onClose} />
      </Screen>
    </View>
  );
}
