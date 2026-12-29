// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useState, useSyncExternalStore } from "react";
import { StatusBar, StyleSheet, useColorScheme, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { alone } from "./calendar/syncer";
import { useCalendar } from "./calendar/use-calendar";
import { forgetKey, getKept, keep, onKept } from "./keep";
import { calendarNow, isConnected, toMend } from "./kept";
import { AddressScreen } from "./screens/AddressScreen";
import { Pages } from "./screens/Pages";
import { SettingsScreen } from "./screens/SettingsScreen";
import { SignInScreen } from "./screens/SignInScreen";
import { signInNext } from "./sign-in";
import { useColors } from "./theme";
import { useConnecting } from "./use-connecting";
import { useShared } from "./use-shared";
import { useSigningIn } from "./use-signing-in";

// The app (DESIGN §10 *An app for the phone*, rc74): the instance's own pages, and over them the
// screens the website can't have: its address, the phone's calendar, and signing in.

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
  const [over, setOver] = useState<"settings" | "address" | "sign-in" | null>(null);
  const [visit, setVisit] = useState({ url: `${kept.instance ?? ""}/` });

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
  const { connect } = connecting;
  const showSettings = useCallback(() => setOver("settings"), []);
  const calendar = useCalendar(
    kept,
    useCallback(() => void connect(), [connect]),
    showSettings,
  );
  const now = calendarNow(kept, calendar.state.kind);
  const mend = toMend(now);

  const showSignIn = useCallback(() => setOver("sign-in"), []);
  const signingIn = useSigningIn(kept.instance, showSignIn, openPage);

  // Something shared to the app opens the save form, once there is an instance and somebody signed in.
  const { looking, look } = useShared(kept.instance, openPage);

  const choose = (instance: string, page: string) => {
    const show = () => {
      const next = signInNext(instance + page, instance);
      setVisit({ url: instance + (next === null ? page : "/") });
      if (next === null) setOver(null);
      else signingIn.ask(next);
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
            looking={looking}
            onMessage={(message) => {
              if (!signingIn.hear(message)) look(message);
            }}
            script={signingIn.script}
            onSignIn={signingIn.ask}
            covered={over !== null}
            mend={mend}
            onMend={now === "locked" ? calendar.openPermissions : calendar.turnOn}
            onSettings={() => {
              calendar.refresh();
              showSettings();
            }}
            onAddress={() => setOver("address")}
          />
          {over === "sign-in" && (
            <SignInScreen
              origin={kept.instance}
              state={signingIn.state}
              onBrowser={() => void signingIn.openBrowser()}
              onPaste={() => setOver("address")}
              onClose={() => setOver(null)}
            />
          )}
          {over === "settings" && (
            <SettingsScreen
              origin={kept.instance}
              calendar={calendar}
              now={now}
              connected={isConnected(kept)}
              syncedAt={kept.syncedAt}
              reminder={kept.reminder}
              addAs={kept.addAs}
              onChoose={(choice) => {
                keep(choice);
                calendar.refresh();
              }}
              connecting={connecting.state}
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
