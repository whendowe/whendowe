// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect } from "react";
import { BackHandler, StyleSheet, Text, View } from "react-native";
import { shortAddress } from "../address";
import { VERSION } from "../build";
import { type Fate, whenOf } from "../calendar/entries";
import type { Outcome } from "../calendar/syncer";
import type { Added, PhoneCalendar } from "../calendar/use-calendar";
import { type CalendarNow, type Kept, toMend } from "../kept";
import type { Reminder } from "../sync/remind";
import { useColors } from "../theme";
import { Button, Choice, Heading, Line, Row, Screen, Title } from "./ui";

/** Exchanging the page's code for a key; `failed` until it is tried again. */
export type ConnectingState = "no" | "now" | "failed";

const REMINDERS: readonly (readonly [Reminder, string])[] = [
  ["never", "Never"],
  ["ten", "10 minutes before"],
  ["hour", "1 hour before"],
  ["day", "1 day before"],
];
const ADD_AS: readonly (readonly [Kept["addAs"], string])[] = [
  ["maybe", "A maybe, saved to What's on"],
  ["yours", "Yours, in Your events"],
];

export function SettingsScreen({
  origin,
  calendar,
  now,
  connected,
  syncedAt,
  reminder,
  addAs,
  connecting,
  onChoose,
  onAddress,
  onClose,
}: {
  readonly origin: string;
  readonly calendar: PhoneCalendar;
  readonly now: CalendarNow;
  /** An account is, whether or not there is a calendar. */
  readonly connected: boolean;
  readonly syncedAt: string | null;
  readonly reminder: Reminder;
  readonly addAs: Kept["addAs"];
  readonly connecting: ConnectingState;
  readonly onChoose: (choice: Partial<Pick<Kept, "reminder" | "addAs">>) => void;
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
        {now === "off" ? (
          <OffPart calendar={calendar} connected={connected} connecting={connecting} />
        ) : (
          <TherePart
            calendar={calendar}
            now={now}
            connected={connected}
            syncedAt={syncedAt}
            connecting={connecting}
          />
        )}

        {now === "on" && (
          <>
            <Heading>Remind me before my events</Heading>
            <Choice
              label="Remind me before my events"
              options={REMINDERS}
              chosen={reminder}
              onChoose={(value) => onChoose({ reminder: value })}
            />
            <Line tone="muted">
              Your phone's calendar app rings, also without a connection. All-day events ring at six
              the evening before. What you answered maybe or can't make it to doesn't ring.
            </Line>

            <Heading>What is added to the calendar</Heading>
            <Choice
              label="What is added to the calendar"
              options={ADD_AS}
              chosen={addAs}
              onChoose={(value) => onChoose({ addAs: value })}
            />
            <Line tone="muted">
              For what is added from now on. Once it is in Your events, change or delete it there:
              the phone's calendar only shows it.
            </Line>
          </>
        )}

        <Heading>About</Heading>
        <Line tone="muted">{`Version ${VERSION}`}</Line>
      </Screen>
    </View>
  );
}

function OffPart({
  calendar,
  connected,
  connecting,
}: {
  readonly calendar: PhoneCalendar;
  readonly connected: boolean;
  readonly connecting: ConnectingState;
}) {
  const why = calendar.state.kind === "off" ? calendar.state.why : null;
  return (
    <>
      <Line>
        Off. Turning it on adds a calendar named WhenDoWe to this phone and connects it to your
        account. Your events show in it, and what other apps add to it is saved. Android will ask to
        let the app use your calendars: it only ever reads and changes its own.
      </Line>
      {why === "gone" && <Line tone="bad">The WhenDoWe calendar is no longer on this phone.</Line>}
      {why === "refused" && (
        <>
          <Line tone="bad">
            Android didn't let the app use calendars. The rest of it works without.
          </Line>
          <Button label="Open Android's settings" onPress={calendar.openPermissions} />
        </>
      )}
      {why === "failed" && <Line tone="bad">The calendar couldn't be made. Try again.</Line>}
      {connecting === "failed" && <NotConnected />}
      <Button
        primary
        label={connecting === "now" ? "Connecting…" : "Turn on the calendar"}
        disabled={calendar.busy || connecting === "now"}
        onPress={calendar.turnOn}
      />
      {connected && (
        <Line tone="muted">
          Your account page still lists this phone. Disconnect it there if you won't turn the
          calendar on again.
        </Line>
      )}
    </>
  );
}

const NotConnected = () => <Line tone="bad">That didn't connect. Try again.</Line>;

const SAYS: Partial<Record<Outcome, string>> = {
  partly: "Not everything could be synced. The rest is tried again next time.",
  failed: "It couldn't sync just now. Nothing is lost: it tries again when you open the app.",
};

/** The calendar is on this phone: whether it works, first of all, and then what is in it. */
function TherePart({
  calendar,
  now,
  connected,
  syncedAt,
  connecting,
}: {
  readonly calendar: PhoneCalendar;
  readonly now: Exclude<CalendarNow, "off">;
  readonly connected: boolean;
  readonly syncedAt: string | null;
  readonly connecting: ConnectingState;
}) {
  const { state, busy, outcome } = calendar;
  const mend = toMend(now);
  const n = state.kind === "on" ? state.waiting : 0;
  const said = outcome === null ? undefined : SAYS[outcome];
  return (
    <>
      {now === "on" && (
        <Line>
          On, and connected to your account. Choose the WhenDoWe calendar when another app adds an
          event.
        </Line>
      )}
      {mend !== null && (
        <>
          <Line tone="bad">{mend.why}</Line>
          {now === "ended" && <Line>Nothing in it was removed.</Line>}
          {connecting === "failed" && now !== "locked" && <NotConnected />}
          <Button
            primary
            label={connecting === "now" ? "Connecting…" : mend.press}
            disabled={connecting === "now"}
            onPress={now === "locked" ? calendar.openPermissions : calendar.turnOn}
          />
        </>
      )}
      {(now === "hidden" || now === "failed") && (
        <>
          <Line tone="bad">
            {now === "hidden"
              ? "The WhenDoWe calendar is hidden in your calendar app, so it can't be read or synced. Show it there again."
              : "The calendar couldn't be read just now."}
          </Line>
          <Button primary label="Try again" disabled={busy} onPress={calendar.refresh} />
        </>
      )}
      {state.kind === "on" && <AddedList added={state.added} connected={connected} />}
      {now === "on" && (
        <>
          {n > 0 && (
            <>
              <Line>
                {n === 1
                  ? "One event was added before this account was connected. Save it to this account?"
                  : `${n} events were added before this account was connected. Save them to this account?`}
              </Line>
              <Button
                primary
                label="Save to this account"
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
          <Button
            label={busy ? "Syncing…" : "Sync now"}
            disabled={busy}
            onPress={calendar.refresh}
          />
        </>
      )}
      {/* Without Android's permission it can't be removed either. */}
      {now !== "locked" && (
        <Button
          label={now === "on" ? "Turn off the calendar" : "Remove the calendar"}
          disabled={busy}
          onPress={calendar.turnOff}
        />
      )}
    </>
  );
}

const FATES: Record<Fate, string> = {
  saved: "Saved to What's on",
  waiting: "Not saved yet",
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
              ? "Not saved: connect the calendar first"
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
