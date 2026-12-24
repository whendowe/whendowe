// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useState } from "react";
import { BackHandler, Image, StyleSheet, TextInput } from "react-native";
import { parseAddress } from "../address";
import { TEST_BUILD } from "../build";
import { findInstance } from "../instance";
import { useColors } from "../theme";
import { Button, Line, Screen, Title } from "./ui";

const WHY = {
  empty: "Type the address first.",
  "not-an-address": "That isn't a web address. It looks like whendowe.example.org.",
  "not-https": "The address has to start with https://.",
  "no-answer": "Nothing answered there. Check the address and your connection.",
  "not-whendowe": "Something answered there, but it isn't a WhenDoWe.",
} as const;

/** Which instance (DESIGN §10 rc74). No address is built in, so none is suggested. */
export function AddressScreen({
  now,
  onFound,
  onCancel,
}: {
  readonly now: string | null;
  readonly onFound: (origin: string, page: string) => void;
  readonly onCancel: (() => void) | null;
}) {
  const c = useColors();
  const [typed, setTyped] = useState(now ?? "");
  const [asking, setAsking] = useState(false);
  const [why, setWhy] = useState<keyof typeof WHY | null>(null);

  useEffect(() => {
    if (onCancel === null) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      onCancel();
      return true;
    });
    return () => back.remove();
  }, [onCancel]);

  const open = async () => {
    const address = parseAddress(typed, TEST_BUILD);
    if (!address.ok) return setWhy(address.why);
    setWhy(null);
    setAsking(true);
    const found = await findInstance(address.origin, TEST_BUILD);
    setAsking(false);
    if (found.ok) onFound(found.origin, address.page);
    else setWhy(found.why);
  };

  return (
    <Screen>
      <Image source={require("../../assets/icon.png")} style={styles.face} accessible={false} />
      <Title>Which WhenDoWe?</Title>
      <Line>
        Type the address you open WhenDoWe at, or paste a link to it. A sign-in link signs you in
        here.
      </Line>
      <TextInput
        accessibilityLabel="Address"
        value={typed}
        onChangeText={setTyped}
        onSubmitEditing={() => void open()}
        placeholder="whendowe.example.org"
        placeholderTextColor={c.muted}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="url"
        inputMode="url"
        returnKeyType="go"
        style={[styles.field, { borderColor: c.line, backgroundColor: c.card, color: c.fg }]}
      />
      {why !== null && <Line tone="bad">{WHY[why]}</Line>}
      <Button
        primary
        label={asking ? "Looking…" : "Open"}
        disabled={asking}
        onPress={() => void open()}
      />
      {onCancel !== null && <Button label="Cancel" onPress={onCancel} />}
    </Screen>
  );
}

const styles = StyleSheet.create({
  face: { width: 64, height: 64, borderRadius: 14 },
  field: { minHeight: 44, paddingHorizontal: 12, borderWidth: 1, borderRadius: 10, fontSize: 16 },
});
