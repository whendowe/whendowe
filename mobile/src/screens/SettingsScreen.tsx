// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect } from "react";
import { BackHandler, StyleSheet, Text, View } from "react-native";
import { shortAddress } from "../address";
import { VERSION } from "../build";
import { type Fate, whenOf } from "../calendar/entries";
import type { Outcome } from "../calendar/syncer";
import type { Added, PhoneCalendar } from "../calendar/use-calendar";
import type { Connection } from "../kept";
import { useColors } from "../theme";
import { Button, Heading, Line, Row, Screen, Title } from "./ui";

/** Exchanging the page's code for a key; `failed` until it is tried again. */
export type ConnectingState = "no" | "now" | "failed";

export function SettingsScreen({
  origin,
  calendar,
  connection,
  syncedAt,
  connecting,
  onConnect,
  onAddress,
  onClose,
}: {
  readonly origin: string;
  readonly calendar: PhoneCalendar;
  readonly connection: Connection | null;
  readonly syncedAt: string | null;
  readonly connecting: ConnectingState;
  readonly onConnect: () => void;
  readonly onAddress: () => void;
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

  const connected = connection !== null && !connection.ended;
  const account = calendar.state.kind !== "off" && (
    <ConnectionPart
      calendar={calendar}
      connection={connection}
      syncedAt={syncedAt}
      connecting={connecting}
      onConnect={onConnect}
    />
  );
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: c.paper }]}>
      <Screen>
        <Title>App settings</Title>
        <Button label="Back to WhenDoWe" onPress={onClose} />

        <Heading>Address</Heading>
        <Line>{shortAddress(origin)}</Line>
        <Button label="Change" onPress={onAddress} />

        <Heading>Calendar on this phone</Heading>
        {/* First while there is none: until then nothing in the calendar is saved. */}
        {!connected && account}
        <CalendarPart calendar={calendar} connected={connected} />
        {connected && account}

        <Heading>About</Heading>
        <Line tone="muted">{`Version ${VERSION}`}</Line>
      </Screen>
    </View>
  );
}

function CalendarPart({
  calendar,
  connected,
}: {
  readonly calendar: PhoneCalendar;
  readonly connected: boolean;
}) {
  const { state, busy } = calendar;
  if (state.kind === "off")
    return (
      <>
        <Line>
          Adds a calendar named WhenDoWe to this phone. Your events show in it, and what other apps
          add to it is saved to What's on. Android will ask to let the app use your calendars: it
          only ever reads and changes its own.
        </Line>
        {state.why === "gone" && (
          <Line tone="bad">The WhenDoWe calendar is no longer on this phone.</Line>
        )}
        {state.why === "failed" && (
          <Line tone="bad">The calendar couldn't be made. Try again.</Line>
        )}
        {state.why === "refused" ? (
          <>
            <Line tone="bad">
              Android didn't let the app use calendars. The rest of it works without.
            </Line>
            <Button label="Open Android's settings" onPress={calendar.openPermissions} />
          </>
        ) : null}
        <Button primary label="Turn on the calendar" disabled={busy} onPress={calendar.turnOn} />
      </>
    );
  return (
    <>
      <Line>On. Choose the WhenDoWe calendar when another app adds an event.</Line>
      {state.kind === "locked" && (
        <>
          <Line tone="bad">
            Android no longer lets the app use calendars, so it can't read its own.
          </Line>
          <Button label="Open Android's settings" onPress={calendar.openPermissions} />
        </>
      )}
      {state.kind === "hidden" && (
        <Line tone="bad">
          The WhenDoWe calendar is hidden in your calendar app, so it can't be read or synced. Show
          it there again.
        </Line>
      )}
      {state.kind === "failed" && <Line tone="bad">The calendar couldn't be read. Try again.</Line>}
      {state.kind === "on" && <AddedList added={state.added} connected={connected} />}
      <Button label="Turn off the calendar" disabled={busy} onPress={calendar.turnOff} />
    </>
  );
}

const SAYS: Partial<Record<Outcome, string>> = {
  partly: "Not everything could be synced. The rest is tried again next time.",
  failed: "It couldn't sync just now. Nothing is lost: it tries again when you open the app.",
};

function ConnectionPart({
  calendar,
  connection,
  syncedAt,
  connecting,
  onConnect,
}: {
  readonly calendar: PhoneCalendar;
  readonly connection: Connection | null;
  readonly syncedAt: string | null;
  readonly connecting: ConnectingState;
  readonly onConnect: () => void;
}) {
  const { state, busy, outcome } = calendar;
  const failed = connecting === "failed" && <Line tone="bad">That didn't connect. Try again.</Line>;
  if (connection === null || connection.ended)
    return (
      <>
        {connection === null ? (
          <Line>
            One more step: connect the calendar to your account. Until then your events don't show
            in it, and what you add to it stays on this phone.
          </Line>
        ) : (
          <Line tone="bad">
            WhenDoWe no longer knows this phone, so the calendar isn't synced. Nothing in it was
            removed.
          </Line>
        )}
        {failed}
        <Button
          primary
          label={
            connecting === "now" ? "Connecting…" : connection === null ? "Connect" : "Connect again"
          }
          disabled={connecting === "now"}
          onPress={onConnect}
        />
      </>
    );
  const n = state.kind === "on" ? state.waiting : 0;
  const said = outcome === null ? undefined : SAYS[outcome];
  return (
    <>
      <Heading>Your account</Heading>
      <Line>Connected. Disconnect it on your account page.</Line>
      {n > 0 && (
        <>
          <Line>
            {n === 1
              ? "One event was added before this account was connected. Save it to this account's What's on?"
              : `${n} events were added before this account was connected. Save them to this account's What's on?`}
          </Line>
          <Button
            primary
            label="Save to What's on"
            disabled={busy}
            onPress={() => calendar.answerWaiting("yes")}
          />
          <Button
            label="Keep on this phone"
            disabled={busy}
            onPress={() => calendar.answerWaiting("no")}
          />
        </>
      )}
      {said !== undefined && <Line tone="bad">{said}</Line>}
      <Line tone="muted">
        {syncedAt === null
          ? "Not synced yet."
          : `Last synced ${new Date(syncedAt).toLocaleString()}.`}
      </Line>
      <Button label={busy ? "Syncing…" : "Sync now"} disabled={busy} onPress={calendar.refresh} />
    </>
  );
}

const FATES: Record<Fate, string> = {
  saved: "Saved to What's on",
  waiting: "Not saved to What's on yet",
  asking: "Not saved: see below",
  kept: "Only on this phone",
  untitled: "Not saved: it has no title",
  over: "Not saved: it is over",
  full: "Not saved: this phone has added as many as it may",
  invalid: "Not saved: WhenDoWe couldn't use it",
};

/** What other apps, or a calendar app, put there: as much as they gave. */
function AddedList({ added, connected }: { readonly added: Added; readonly connected: boolean }) {
  const c = useColors();
  if (added.length === 0) return <Line tone="muted">Nothing has been added to it.</Line>;
  return (
    <View>
      {added.map(({ entry: e, fate }) => (
        <Row key={e.id}>
          <Text style={[styles.title, { color: c.fg }]}>{e.title.trim() || "Untitled"}</Text>
          <Text style={[styles.detail, { color: c.fg }]}>{whenOf(e)}</Text>
          {e.place.trim() !== "" && (
            <Text style={[styles.detail, { color: c.fg }]}>{e.place.trim()}</Text>
          )}
          {e.notes.trim() !== "" && (
            <Text numberOfLines={4} style={[styles.detail, { color: c.muted }]}>
              {e.notes.trim()}
            </Text>
          )}
          <Text style={[styles.detail, { color: c.muted }]}>
            {fate === "waiting" && !connected
              ? "Not saved to What's on: connect the calendar first"
              : FATES[fate]}
          </Text>
        </Row>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 16, lineHeight: 24, fontWeight: "600" },
  detail: { fontSize: 14, lineHeight: 21 },
});
