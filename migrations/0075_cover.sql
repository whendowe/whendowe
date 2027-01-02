-- rc84 (DESIGN §10 *A picture and an emoji*), P1: the picture on top of an event, a question, a group,
-- a followed calendar or a saved event, with its small copy; exactly one of them, one picture each.
-- Additive (§16): a new table. It goes with what it is on, and forgets who uploaded it when they go.
CREATE TABLE `cover` (
	`id` text PRIMARY KEY NOT NULL,
	`event_id` text,
	`thread_id` text,
	`group_id` text,
	`follow_id` text,
	`saved_id` text,
	`uploaded_by` text,
	`type` text NOT NULL,
	`bytes` blob NOT NULL,
	`small_id` text,
	`small_type` text,
	`small` blob,
	`described` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`event_id`) REFERENCES `canonical_event`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`thread_id`) REFERENCES `plan_thread`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`group_id`) REFERENCES `person_group`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`follow_id`) REFERENCES `calendar_follow`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`saved_id`) REFERENCES `saved_event`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`uploaded_by`) REFERENCES `person`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "cover_owner_chk" CHECK(("cover"."event_id" IS NOT NULL) + ("cover"."thread_id" IS NOT NULL) + ("cover"."group_id" IS NOT NULL)
        + ("cover"."follow_id" IS NOT NULL) + ("cover"."saved_id" IS NOT NULL) = 1),
	CONSTRAINT "cover_type_chk" CHECK("cover"."type" IN ('image/jpeg', 'image/png', 'image/webp')),
	CONSTRAINT "cover_small_type_chk" CHECK("cover"."small_type" IN ('image/jpeg', 'image/png', 'image/webp'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cover_small_uq` ON `cover` (`small_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `cover_event_uq` ON `cover` (`event_id`) WHERE "cover"."event_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `cover_thread_uq` ON `cover` (`thread_id`) WHERE "cover"."thread_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `cover_group_uq` ON `cover` (`group_id`) WHERE "cover"."group_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `cover_follow_uq` ON `cover` (`follow_id`) WHERE "cover"."follow_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `cover_saved_uq` ON `cover` (`saved_id`) WHERE "cover"."saved_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `cover_uploaded_ix` ON `cover` (`uploaded_by`);