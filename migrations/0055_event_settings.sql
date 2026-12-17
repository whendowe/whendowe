-- rc69 (DESIGN §10 *Who sees what of an event*), slice V1: an event's two settings (who sees
-- who's coming, bringing someone) and its line instead of Busy; per person the line or Busy at
-- BUSY, and how an event goes into their own calendar, per event and per group; and the
-- suggestions that wait for an editor. Additive (§16): new columns with defaults or nullable,
-- and a new table. No CHECKs on the new text columns: zod checks them where they are read.
CREATE TABLE `guest_suggestion` (
	`id` text PRIMARY KEY NOT NULL,
	`canonical_event_id` text NOT NULL,
	`email` text NOT NULL,
	`name` text,
	`suggested_by` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`canonical_event_id`) REFERENCES `canonical_event`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`suggested_by`) REFERENCES `person`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `guest_suggestion_uq` ON `guest_suggestion` (`canonical_event_id`,`email`);--> statement-breakpoint
ALTER TABLE `canonical_event` ADD `people_shown` text DEFAULT 'everyone' NOT NULL;--> statement-breakpoint
ALTER TABLE `canonical_event` ADD `bringing` text DEFAULT 'anyone' NOT NULL;--> statement-breakpoint
ALTER TABLE `canonical_event` ADD `busy_line` text;--> statement-breakpoint
ALTER TABLE `event_participation` ADD `shows_line` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `event_participation` ADD `calendar_as` text;--> statement-breakpoint
ALTER TABLE `event_participation` ADD `own_line` text;--> statement-breakpoint
ALTER TABLE `group_member` ADD `calendar_as` text;--> statement-breakpoint
ALTER TABLE `group_member` ADD `own_line` text;