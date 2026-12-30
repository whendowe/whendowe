// SPDX-License-Identifier: AGPL-3.0-or-later

// HTTPS mail port (DESIGN.md §6): raw SMTP is unavailable from Workers, so mail is
// an HTTPS transactional API behind this seam. Provider: Cloudflare Email Service
// (rc9), sending from the notify. subdomain, always behind the cap in capped.ts.
export interface MailMessage {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly html?: string;
  /**
   * Caused by someone with no session: a sign-in link. Counted against the cap's
   * anonymous share as well as the whole (DESIGN §13 rc21).
   */
  readonly anonymous?: boolean;
  /**
   * What caused it (DESIGN §10 rc24): the address's own request (a sign-in link, the
   * deletion email), which no opt-out stops; or someone else, perhaps through a group,
   * which an opt-out may stop and which carries the opt-out link. Required, so no send
   * can leave it out.
   */
  readonly cause: MailCause;
}

/**
 * A mail's text from its lines: each item stays one line, whatever a title, a place or a name in
 * it holds. People write those, so a line break or another control character in one becomes a
 * space (`oneLine`); only the code that writes a mail starts a new line. Every mail's text is made
 * here, and its subject passes `oneLine` where every send does (privacy/suppression.ts).
 */
export const mailText = (lines: readonly string[]): string => lines.map(oneLine).join("\n");

/**
 * The text on one line: a control character or a line separator becomes a space, together with
 * the spaces around it. Spaces with none among them stay as they are.
 */
export const oneLine = (text: string): string =>
  text.replace(/[\s\p{Cc}]+/gu, (run) => (/[\p{Cc}\p{Zl}\p{Zp}]/u.test(run) ? " " : run));

export type MailCause =
  | {
      readonly kind: "self";
      /**
       * Whose share it counts against (DESIGN §13 rc37), when a signed-in person's own request
       * sends it: the deletion email. Left out, only the instance's cap bounds it.
       */
      readonly senderId?: string;
    }
  | {
      readonly kind: "from";
      readonly senderId: string;
      readonly groupId: string | null;
      /** "dm invited you to “Thursday Table”": the footer's "You got this because …". */
      readonly why: string;
      /**
       * The event or thread it is about (rc51), so that one an opt-out drops is recorded in
       * a verified event or thread of two. Left out for mail about no event or thread.
       */
      readonly about?: MailAbout;
    };

/** What an email someone else caused is about, and what it is (DESIGN §10 rc51). */
export interface MailAbout {
  readonly kind: "event" | "thread";
  readonly id: string;
  readonly what: UnsentWhat;
}

/** The emails a verified plan of two records when they don't go out (rc51). */
export type UnsentWhat = "answer_link" | "vote_link" | "request" | "result";

export interface MailPort {
  send(message: MailMessage): Promise<void>;
}

/**
 * The adapter for an instance that sends no email (MAIL_PROVIDER=disabled, DESIGN §10 rc60
 * *Running without email*): every send is dropped, silently. There was nothing to send, so
 * nothing is queued, retried, counted against the cap or reported as failed; the routes offer a
 * link to copy instead of mail (AuthDeps.noMail), so nothing a person asked for is dropped.
 *
 * It never prints, on purpose: the obvious alternative, falling back to the console adapter,
 * would put sign-in tokens into the logs, where anyone who can read them could sign in as
 * anyone (§13: never log tokens). Development opts in to the console explicitly.
 */
export const disabledMailPort: MailPort = {
  send: () => Promise.resolve(),
};
