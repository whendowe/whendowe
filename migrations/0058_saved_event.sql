-- rc61 (DESIGN §10 *Saving an event from a page*), slice V1: an event someone saved from a page,
-- theirs alone, a maybe in What's on. Additive (§16): one new table. It goes with its person, and
-- once it is over. Saving the same page at the same start again updates the row (the index).
CREATE TABLE `saved_event` (
	`id` text PRIMARY KEY NOT NULL,
	`person_id` text NOT NULL,
	`title` text NOT NULL,
	`location` text,
	`description` text,
	`url` text,
	`start_local` text NOT NULL,
	`end_local` text NOT NULL,
	`tzid` text,
	`all_day` integer NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`person_id`) REFERENCES `person`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `saved_event_page_uq` ON `saved_event` (`person_id`,`url`,`start_local`) WHERE "saved_event"."url" IS NOT NULL;