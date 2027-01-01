-- rc82 (DESIGN §10 *Just for you, and what a name says*): following a calendar just for yourself.
-- Additive (§16): one column, 0 for every follow there is.
ALTER TABLE `calendar_follow` ADD `private` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- A person's own follow of an address known to be private (Google's) becomes private, and such an
-- address waits for the directory no more. A group's follow stays, as its members use it.
-- Not by LIKE: D1 refuses a pattern longer than 50 bytes.
UPDATE `calendar_follow` SET `private` = 1
WHERE `person_id` IS NOT NULL AND `calendar_id` IN (
  SELECT `id` FROM `followed_calendar`
  WHERE (substr(lower(`url`), 1, 42) = 'https://calendar.google.com/calendar/ical/' AND instr(substr(lower(`url`), 43), '/private-') > 0)
     OR (substr(lower(`url`), 1, 37) = 'https://www.google.com/calendar/ical/' AND instr(substr(lower(`url`), 38), '/private-') > 0));--> statement-breakpoint
DELETE FROM `directory_request` WHERE `calendar_id` IN (
  SELECT `id` FROM `followed_calendar`
  WHERE (substr(lower(`url`), 1, 42) = 'https://calendar.google.com/calendar/ical/' AND instr(substr(lower(`url`), 43), '/private-') > 0)
     OR (substr(lower(`url`), 1, 37) = 'https://www.google.com/calendar/ical/' AND instr(substr(lower(`url`), 38), '/private-') > 0));
