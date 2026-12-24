// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { DISPLAY, useColors } from "../theme";

// The website's plain controls, drawn for the app's own few screens: 44 units tall, an outlined
// button, and one filled button with its hard shadow for what a screen is for.

export function Screen({ children }: { readonly children: ReactNode }) {
  const c = useColors();
  const inset = useSafeAreaInsets();
  return (
    <ScrollView
      style={{ backgroundColor: c.paper }}
      contentContainerStyle={{
        paddingTop: inset.top + 32,
        paddingBottom: inset.bottom + 32,
        paddingLeft: inset.left + 20,
        paddingRight: inset.right + 20,
        gap: 16,
      }}
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </ScrollView>
  );
}

export function Title({ children }: { readonly children: string }) {
  const c = useColors();
  return (
    <Text accessibilityRole="header" style={[styles.title, { color: c.fg }]}>
      {children}
    </Text>
  );
}

export function Heading({ children }: { readonly children: string }) {
  const c = useColors();
  return (
    <Text accessibilityRole="header" style={[styles.heading, { color: c.fg }]}>
      {children}
    </Text>
  );
}

export function Line({
  children,
  tone = "plain",
}: {
  readonly children: ReactNode;
  readonly tone?: "plain" | "muted" | "bad";
}) {
  const c = useColors();
  const color = tone === "bad" ? c.bad : tone === "muted" ? c.muted : c.fg;
  return (
    <Text
      accessibilityLiveRegion={tone === "bad" ? "polite" : "none"}
      style={[styles.line, { color }]}
    >
      {children}
    </Text>
  );
}

export function Button({
  label,
  onPress,
  primary = false,
  disabled = false,
}: {
  readonly label: string;
  readonly onPress: () => void;
  readonly primary?: boolean;
  readonly disabled?: boolean;
}) {
  const c = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        primary
          ? {
              ...styles.primary,
              backgroundColor: c.accent,
              borderColor: c.fillEdge,
              boxShadow: pressed ? "none" : `3px 3px 0 ${c.shadow}`,
              transform: pressed ? [{ translateX: 3 }, { translateY: 3 }] : [],
            }
          : { borderColor: c.edge, backgroundColor: pressed ? c.line : "transparent" },
        disabled && styles.disabled,
      ]}
    >
      <Text style={[styles.label, { color: primary ? c.on : c.fg }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  title: { fontFamily: DISPLAY, fontSize: 32, lineHeight: 37, letterSpacing: -0.96 },
  heading: {
    fontFamily: DISPLAY,
    fontSize: 24,
    lineHeight: 30,
    letterSpacing: -0.48,
    marginTop: 16,
  },
  line: { fontSize: 16, lineHeight: 24 },
  button: {
    alignSelf: "flex-start",
    minHeight: 44,
    paddingHorizontal: 16,
    justifyContent: "center",
    borderWidth: 1.5,
    borderRadius: 999,
  },
  primary: { borderWidth: 2, borderRadius: 12 },
  disabled: { opacity: 0.5 },
  label: { fontSize: 16, fontWeight: "600" },
});

/** One line of a list, as the website rules them. */
export function Row({ children }: { readonly children: ReactNode }) {
  const c = useColors();
  return (
    <View style={{ paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: c.line }}>
      {children}
    </View>
  );
}
