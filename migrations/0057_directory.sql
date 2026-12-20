-- rc71 (DESIGN §10 *Around here*), slice D1: the instance's directory of public calendars — its
-- listings, a member's suggestion or an organizer's code waiting, curators named beside the
-- operators, a person's "Not for this calendar", and the curators' log. Additive (§16): five new
-- tables. Who an organizer or curator was is kept only while their account lasts (set null). No
-- CHECK on kind, added_by, action or actor: zod checks them where they are read.
CREATE TABLE `directory_curator` (
	`person_id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`person_id`) REFERENCES `person`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `directory_hidden` (
	`person_id` text NOT NULL,
	`calendar_id` text NOT NULL,
	PRIMARY KEY(`person_id`, `calendar_id`),
	FOREIGN KEY (`person_id`) REFERENCES `person`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`calendar_id`) REFERENCES `followed_calendar`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `directory_listing` (
	`calendar_id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`area` text,
	`topics` text DEFAULT '[]' NOT NULL,
	`added_by` text NOT NULL,
	`organizer_id` text,
	`listed_at` text NOT NULL,
	FOREIGN KEY (`calendar_id`) REFERENCES `followed_calendar`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`organizer_id`) REFERENCES `person`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `directory_log` (
	`id` text PRIMARY KEY NOT NULL,
	`at` text NOT NULL,
	`action` text NOT NULL,
	`actor` text NOT NULL,
	`actor_id` text,
	`calendar_url` text NOT NULL,
	`name` text NOT NULL,
	FOREIGN KEY (`actor_id`) REFERENCES `person`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `directory_log_at_idx` ON `directory_log` (`at`);--> statement-breakpoint
CREATE TABLE `directory_request` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`calendar_id` text NOT NULL,
	`person_id` text NOT NULL,
	`name` text NOT NULL,
	`area` text,
	`topics` text DEFAULT '[]' NOT NULL,
	`code` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`calendar_id`) REFERENCES `followed_calendar`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`person_id`) REFERENCES `person`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `directory_suggest_uq` ON `directory_request` (`calendar_id`) WHERE "directory_request"."kind" = 'suggest';--> statement-breakpoint
CREATE UNIQUE INDEX `directory_claim_uq` ON `directory_request` (`calendar_id`,`person_id`) WHERE "directory_request"."kind" = 'claim';--> statement-breakpoint
CREATE INDEX `directory_request_person_idx` ON `directory_request` (`person_id`);