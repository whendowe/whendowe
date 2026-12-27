-- rc79 (DESIGN §10 *Restoring, and a calendar that can't be reached*), slice Q3: since when a
-- connected calendar, or one copy in it, has failed, so that trying again can end after a week.
-- Additive (§16): four columns, NULL wherever nothing is failing.
ALTER TABLE `calendar_connection` ADD `failing_since` text;--> statement-breakpoint
ALTER TABLE `calendar_connection` ADD `failed_at` text;--> statement-breakpoint
ALTER TABLE `projection` ADD `failing_since` text;--> statement-breakpoint
ALTER TABLE `projection` ADD `failing_hash` text;