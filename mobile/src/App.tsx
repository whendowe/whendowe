// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useState } from "react";
import { StatusBar, StyleSheet, useColorScheme, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { useCalendar } from "./calendar/use-calendar";
import { readKept, writeKept } from "./keep";
import type { Kept } from "./kept";
import { AddressScreen } from "./screens/AddressScreen";
import { Pages } from "./screens/Pages";
import { SettingsScreen } from "./screens/SettingsScreen";
import { useColors } from "./theme";

// The app (DESIGN §10 *An app for the phone*, rc74): the instance's own pages, and over them the
// two screens the website can't have, its address and the phone's calendar.

export function App() {
  return (
    <SafeAreaProvider>
      <Screens />
    </SafeAreaProvider>
  );
}

function Screens() {
  const c = useColors();
  const dark = useColorScheme() === "dark";
  const [kept, setKept] = useState(readKept);
  const [over, setOver] = useState<"settings" | "address" | null>(null);
  const keep = useCallback((change: Partial<Kept>) => {
    // The file first: what couldn't be written is not then shown as kept.
    writeKept({ ...readKept(), ...change });
    setKept((was) => ({ ...was, ...change }));
  }, []);
  const calendar = useCalendar(kept, keep);

  return (
    <View style={[styles.all, { backgroundColor: c.paper }]}>
      <StatusBar barStyle={dark ? "light-content" : "dark-content"} />
      {kept.instance === null || over === "address" ? (
        <AddressScreen
          now={kept.instance}
          onFound={(instance) => {
            keep({ instance });
            setOver(null);
          }}
          onCancel={kept.instance === null ? null : () => setOver(null)}
        />
      ) : (
        <>
          <Pages
            key={kept.instance}
            origin={kept.instance}
            covered={over === "settings"}
            onSettings={() => {
              calendar.read();
              setOver("settings");
            }}
            onAddress={() => setOver("address")}
          />
          {over === "settings" && (
            <SettingsScreen
              origin={kept.instance}
              calendar={calendar}
              onAddress={() => setOver("address")}
              onClose={() => setOver(null)}
            />
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({ all: { flex: 1 } });
