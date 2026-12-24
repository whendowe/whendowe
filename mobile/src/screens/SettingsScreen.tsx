// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect } from "react";
import { BackHandler, StyleSheet, Text, View } from "react-native";
import { shortAddress } from "../address";
import { VERSION } from "../build";
import { type Entry, whenOf } from "../calendar/entries";
import type { PhoneCalendar } from "../calendar/use-calendar";
import { useColors } from "../theme";
import { Button, Heading, Line, Row, Screen, Title } from "./ui";

export function SettingsScreen({
  origin,
  calendar,
  onAddress,
  onClose,
}: {
  readonly origin: string;
  readonly calendar: PhoneCalendar;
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

  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: c.paper }]}>
      <Screen>
        <Title>App settings</Title>
        <Button label="Back to WhenDoWe" onPress={onClose} />

        <Heading>Address</Heading>
        <Line>{shortAddress(origin)}</Line>
        <Button label="Change" onPress={onAddress} />

        <Heading>Calendar on this phone</Heading>
        <CalendarPart calendar={calendar} />

        <Heading>About</Heading>
        <Line tone="muted">{`Version ${VERSION}`}</Line>
      </Screen>
    </View>
  );
}

function CalendarPart({ calendar }: { readonly calendar: PhoneCalendar }) {
  const { state, busy, readAt } = calendar;
  if (state.kind === "off")
    return (
      <>
        <Line>
          Adds a calendar named WhenDoWe to this phone, so that other apps can add events to it.
          Android will ask to let the app use your calendars: it only ever reads and changes its
          own.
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
      <Line>
        On. Choose the WhenDoWe calendar when another app adds an event, and it shows here. Nothing
        is sent to WhenDoWe yet.
      </Line>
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
          The WhenDoWe calendar is hidden in your calendar app, so nothing in it can be read. Show
          it there again.
        </Line>
      )}
      {state.kind === "failed" && <Line tone="bad">The calendar couldn't be read. Try again.</Line>}
      {state.kind === "on" && <Added entries={state.entries} />}
      <Line tone="muted">
        {readAt === null ? "Not read yet." : `Last read ${new Date(readAt).toLocaleString()}.`}
      </Line>
      <Button label="Read it again" disabled={busy} onPress={calendar.read} />
      <Button label="Turn off the calendar" disabled={busy} onPress={calendar.turnOff} />
    </>
  );
}

/** What other apps, or a calendar app, put there: as much as they gave. */
function Added({ entries }: { readonly entries: readonly Entry[] }) {
  const c = useColors();
  if (entries.length === 0) return <Line tone="muted">Nothing has been added to it.</Line>;
  return (
    <View>
      {entries.map((e) => (
        <Row key={e.id}>
          <Text style={[styles.title, { color: c.fg }]}>{e.title}</Text>
          <Text style={[styles.detail, { color: c.fg }]}>{whenOf(e)}</Text>
          {e.place !== "" && <Text style={[styles.detail, { color: c.fg }]}>{e.place}</Text>}
          {e.notes !== "" && (
            <Text numberOfLines={4} style={[styles.detail, { color: c.muted }]}>
              {e.notes}
            </Text>
          )}
        </Row>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 16, lineHeight: 24, fontWeight: "600" },
  detail: { fontSize: 14, lineHeight: 21 },
});
