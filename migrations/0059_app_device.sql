-- rc74 (DESIGN §10 *An app for the phone*), slice M1a: the phones let in to the calendar part of
-- the app, and what each added. Additive (§16): two new tables. Keys and codes are kept only as
-- hashes. Both go with the phone, and a phone with its person; an entry outlives the saved event
-- it became, holding nothing about it, so that the same one sent again brings nothing back.
CREATE TABLE `app_device` (
	`id` text PRIMARY KEY NOT NULL,
	`person_id` text NOT NULL,
	`name` text NOT NULL,
	`key_hash` text,
	`code_hash` text,
	`challenge` text,
	`code_until` text,
	`created_at` text NOT NULL,
	`used_on` text,
	FOREIGN KEY (`person_id`) REFERENCES `person`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `app_device_key_hash_unique` ON `app_device` (`key_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `app_device_code_hash_unique` ON `app_device` (`code_hash`);--> statement-breakpoint
CREATE INDEX `app_device_person_idx` ON `app_device` (`person_id`);--> statement-breakpoint
CREATE TABLE `app_entry` (
	`device_id` text NOT NULL,
	`entry_id` text NOT NULL,
	`saved_id` text,
	PRIMARY KEY(`device_id`, `entry_id`),
	FOREIGN KEY (`device_id`) REFERENCES `app_device`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`saved_id`) REFERENCES `saved_event`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `app_entry_saved_idx` ON `app_entry` (`saved_id`);