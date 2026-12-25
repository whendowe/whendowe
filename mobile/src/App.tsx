// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { StatusBar, StyleSheet, useColorScheme, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { alone } from "./calendar/syncer";
import { useCalendar } from "./calendar/use-calendar";
import { forgetKey, getKept, keep, onKept } from "./keep";
import { AddressScreen } from "./screens/AddressScreen";
import { Pages } from "./screens/Pages";
import { SettingsScreen } from "./screens/SettingsScreen";
import { savePage } from "./share";
import { useColors } from "./theme";
import { useConnecting } from "./use-connecting";
import { useShared } from "./use-shared";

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
  const kept = useSyncExternalStore(onKept, getKept);
  const [over, setOver] = useState<"settings" | "address" | null>(null);
  const [visit, setVisit] = useState({ url: `${kept.instance ?? ""}/` });
  const calendar = useCalendar(kept);

  const openPage = useCallback((url: string) => {
    setVisit({ url });
    setOver(null);
  }, []);
  // Back to where it was asked for, with the pages at home beneath.
  const connected = useCallback(() => {
    setVisit({ url: `${getKept().instance ?? ""}/` });
    setOver("settings");
  }, []);
  const connecting = useConnecting(kept.instance, openPage, connected);

  // Something shared to the app opens the save form. With no instance yet, it waits for one.
  const { shared, taken } = useShared();
  useEffect(() => {
    if (shared === null || kept.instance === null) return;
    taken();
    openPage(savePage(kept.instance, shared));
  }, [shared, taken, kept.instance, openPage]);

  const choose = (instance: string, page: string) => {
    const show = () => {
      setVisit({ url: instance + page });
      setOver(null);
    };
    if (instance === kept.instance) return show();
    // The key is another instance's. What is in the calendar stays until an account is connected.
    void alone(async () => {
      await forgetKey();
      keep({ instance, connection: null, syncedAt: null });
      show();
    });
  };

  return (
    <View style={[styles.all, { backgroundColor: c.paper }]}>
      <StatusBar barStyle={dark ? "light-content" : "dark-content"} />
      {kept.instance === null || over === "address" ? (
        <AddressScreen
          now={kept.instance}
          onFound={choose}
          onCancel={kept.instance === null ? null : () => setOver(null)}
        />
      ) : (
        <>
          <Pages
            key={kept.instance}
            origin={kept.instance}
            visit={visit}
            takeLink={connecting.takeLink}
            covered={over === "settings"}
            onSettings={() => {
              calendar.refresh();
              setOver("settings");
            }}
            onAddress={() => setOver("address")}
          />
          {over === "settings" && (
            <SettingsScreen
              origin={kept.instance}
              calendar={calendar}
              connection={kept.connection}
              syncedAt={kept.syncedAt}
              connecting={connecting.state}
              onConnect={() => void connecting.connect()}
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
