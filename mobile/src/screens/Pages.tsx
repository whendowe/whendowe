// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  BackHandler,
  KeyboardAvoidingView,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView, type WebViewNavigation } from "react-native-webview";
import { placeOf, shortAddress, wayTo } from "../address";
import { isConnectPage } from "../connect";
import { LOOK } from "../share-waiting";
import { asksForGoogleCalendar, signInNext } from "../sign-in";
import { useColors } from "../theme";
import { Button, Line, Screen, Title } from "./ui";

/** Android's word for a certificate that can't be trusted (WebViewClient.ERROR_FAILED_SSL_HANDSHAKE). */
const BAD_CERTIFICATE = -11;

function openOutside(link: string): void {
  Linking.openURL(link).catch(() => Alert.alert("Nothing on this phone opens that link."));
}

/** Google lets nobody in on a page inside an app, and the browser may not be signed in. */
function explainGoogleCalendar(origin: string): void {
  Alert.alert(
    "Connect Google Calendar in the browser",
    "Google doesn't allow this inside an app. Your account page opens in the browser: sign in there with the same account, and press Connect Google Calendar.",
    [
      { text: "Not now", style: "cancel" },
      { text: "Open the browser", onPress: () => openOutside(`${origin}/account`) },
    ],
  );
}

/** The instance's own pages (DESIGN §10 rc74), and below them which instance it is and the settings. */
export function Pages({
  origin,
  visit,
  covered,
  takeLink,
  looking,
  onMessage,
  script,
  onSignIn,
  onConnect,
  onSettings,
  onAddress,
}: {
  readonly origin: string;
  /** The page to open: a new object opens it, again if need be. */
  readonly visit: { readonly url: string };
  /** The app's own link, which a page answers with: true when it was one, and was taken. */
  readonly takeLink: (link: string) => boolean;
  /** While it is something, each page that loads, and the one there now, is looked at (LOOK). */
  readonly looking: object | null;
  /** What a page said: to LOOK, or to `script`. */
  readonly onMessage: (message: string) => void;
  /** To run in a page of the instance's, once: in the one there is, or the next to load. */
  readonly script: { readonly text: string } | null;
  /** A page led to signing in, and to this path after it. */
  readonly onSignIn: (next: string) => void;
  /** A screen of the app's is over the pages, which stay as they were beneath. */
  readonly covered: boolean;
  /** Connects the phone's calendar, while it is on and no account is; else null. */
  readonly onConnect: (() => void) | null;
  readonly onSettings: () => void;
  readonly onAddress: () => void;
}) {
  const c = useColors();
  const inset = useSafeAreaInsets();
  const web = useRef<WebView<object>>(null);
  const [canGoBack, setCanGoBack] = useState(false);
  // A new key is a new WebView, for when Android has stopped the one there was to save memory.
  const [run, setRun] = useState(0);

  useEffect(() => {
    if (looking !== null) web.current?.injectJavaScript(LOOK);
  }, [looking]);

  /** The address the web view was last given, and the one it is at. */
  const [given, setGiven] = useState(visit.url);
  const at = useRef<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const asked = useRef(visit);
  useEffect(() => {
    if (asked.current === visit) return;
    asked.current = visit;
    const way = wayTo(visit.url, { at: at.current, given });
    if (way === "tell") setGiven(visit.url);
    else if (way === "reload") web.current?.reload();
    else web.current?.injectJavaScript(`location.assign(${JSON.stringify(visit.url)}); true;`);
  }, [visit, given]);

  // A page still loading is waited for: what it runs could be cut off, and the code in it used up.
  const loaded = useRef(false);
  const ran = useRef<object | null>(null);
  const runScript = useCallback(() => {
    if (script === null || ran.current === script || !loaded.current) return;
    ran.current = script;
    web.current?.injectJavaScript(script.text);
  }, [script]);
  useEffect(runScript, [runScript]);

  useEffect(() => {
    if (covered || !canGoBack) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      web.current?.goBack();
      return true;
    });
    return () => back.remove();
  }, [covered, canGoBack]);

  const mayLoad = useCallback(
    ({ url }: { readonly url: string }) => {
      if (takeLink(url)) return false;
      const next = signInNext(url, origin);
      if (next !== null) {
        onSignIn(next);
        return false;
      }
      const place = placeOf(url, origin);
      if (place === "outside") {
        if (asksForGoogleCalendar(url)) explainGoogleCalendar(origin);
        else openOutside(url);
      }
      return place === "here";
    },
    [origin, takeLink, onSignIn],
  );

  // Android asks `mayLoad` before a page loads, but not always: not when the app is slow to
  // answer. So a page that isn't the instance's is also stopped as it starts.
  const stopped = useRef<string | null>(null);
  const moved = (page: WebViewNavigation) => {
    setCanGoBack(page.canGoBack);
    at.current = page.url;
    setConnecting(isConnectPage(page.url, origin));
    if (takeLink(page.url)) return;
    const next = signInNext(page.url, origin);
    if (next === null && placeOf(page.url, origin) !== "outside") {
      stopped.current = null;
      return;
    }
    // Android tells of one page several times over; it is opened outside once.
    if (stopped.current === page.url) return;
    stopped.current = page.url;
    web.current?.stopLoading();
    if (page.canGoBack) web.current?.goBack();
    if (next !== null) onSignIn(next);
    else if (asksForGoogleCalendar(page.url)) explainGoogleCalendar(origin);
    else openOutside(page.url);
  };

  return (
    <KeyboardAvoidingView
      behavior="padding"
      style={[styles.all, { backgroundColor: c.paper, paddingTop: inset.top }]}
      importantForAccessibility={covered ? "no-hide-descendants" : "auto"}
    >
      <WebView<object>
        key={run}
        ref={web}
        source={{ uri: given }}
        style={{ backgroundColor: c.paper }}
        // Every link is judged by mayLoad: this list compares only how an address begins.
        originWhitelist={["*"]}
        onShouldStartLoadWithRequest={mayLoad}
        onNavigationStateChange={moved}
        // Where Android wasn't stopped in time, it says it can't open the app's link: the same link.
        onError={({ nativeEvent }) => void takeLink(nativeEvent.url)}
        // All a page can say to the app: what LOOK read off it, and how signing in went.
        onMessage={({ nativeEvent }) => onMessage(nativeEvent.data)}
        onLoadStart={() => {
          loaded.current = false;
        }}
        onLoadEnd={() => {
          loaded.current = true;
          runScript();
          if (looking !== null) web.current?.injectJavaScript(LOOK);
        }}
        // A link meant for a new tab opens like any other, rather than in a window nobody sees.
        setSupportMultipleWindows={false}
        thirdPartyCookiesEnabled={false}
        setBuiltInZoomControls={false}
        onRenderProcessGone={() => {
          at.current = null;
          setRun((n) => n + 1);
        }}
        startInLoadingState
        renderLoading={() => (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: c.paper }]} />
        )}
        renderError={(_domain, code) => (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: c.paper }]}>
            <Screen>
              <Title>
                {code === BAD_CERTIFICATE ? "This connection isn't safe" : "Can't open WhenDoWe"}
              </Title>
              <Line>
                {code === BAD_CERTIFICATE
                  ? `${shortAddress(origin)} answered, but couldn't prove that it is who it says.`
                  : `${shortAddress(origin)} didn't answer. You may be offline, or its address may have changed.`}
              </Line>
              <Button primary label="Try again" onPress={() => web.current?.reload()} />
              <Button label="Change the address" onPress={onAddress} />
            </Screen>
          </View>
        )}
      />
      {onConnect !== null && !connecting && (
        <View
          style={[
            styles.unconnected,
            {
              borderTopColor: c.line,
              backgroundColor: c.card,
              paddingLeft: inset.left + 20,
              paddingRight: inset.right + 20,
            },
          ]}
        >
          <Text style={[styles.why, { color: c.fg }]}>
            This phone's calendar isn't connected, so what you add to it isn't saved.
          </Text>
          <Button label="Connect" onPress={onConnect} />
        </View>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="App settings"
        onPress={onSettings}
        style={({ pressed }) => [
          styles.foot,
          {
            borderTopColor: c.line,
            backgroundColor: pressed ? c.line : c.paper,
            paddingLeft: inset.left + 20,
            paddingRight: inset.right + 20,
            paddingBottom: inset.bottom,
            minHeight: 44 + inset.bottom,
          },
        ]}
      >
        <Text numberOfLines={1} style={[styles.where, { color: c.muted }]}>
          {shortAddress(origin)}
        </Text>
        <Text style={[styles.settings, { color: c.fg }]}>App settings</Text>
      </Pressable>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  all: { flex: 1 },
  foot: { flexDirection: "row", alignItems: "center", gap: 12, borderTopWidth: 1 },
  unconnected: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderTopWidth: 1,
    paddingVertical: 8,
  },
  why: { flex: 1, fontSize: 14, lineHeight: 20 },
  where: { flex: 1, fontSize: 14 },
  settings: { fontSize: 14, fontWeight: "600" },
});
