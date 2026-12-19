-- rc70 (DESIGN §10 *Who reads your answer*), slice T1: who else may read someone's answer to an
-- event — a person, a group, or everyone on it — and a reader's "Not for me" on a told event.
-- Additive (§16): two new tables. Each row goes with its event, with whose answer it is, and with
-- its reader. No CHECK on reader_kind: zod checks it where it is read.
CREATE TABLE `answer_reader` (
	`id` text PRIMARY KEY NOT NULL,
	`canonical_event_id` text NOT NULL,
	`person_id` text NOT NULL,
	`reader_kind` text NOT NULL,
	`reader_person_id` text,
	`reader_group_id` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`canonical_event_id`) REFERENCES `canonical_event`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`person_id`) REFERENCES `person`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`reader_person_id`) REFERENCES `person`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`reader_group_id`) REFERENCES `person_group`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `answer_reader_person_uq` ON `answer_reader` (`canonical_event_id`,`person_id`,`reader_person_id`) WHERE "answer_reader"."reader_kind" = 'person';--> statement-breakpoint
CREATE UNIQUE INDEX `answer_reader_group_uq` ON `answer_reader` (`canonical_event_id`,`person_id`,`reader_group_id`) WHERE "answer_reader"."reader_kind" = 'group';--> statement-breakpoint
CREATE UNIQUE INDEX `answer_reader_event_uq` ON `answer_reader` (`canonical_event_id`,`person_id`) WHERE "answer_reader"."reader_kind" = 'event';--> statement-breakpoint
CREATE INDEX `answer_reader_reader_idx` ON `answer_reader` (`reader_person_id`);--> statement-breakpoint
CREATE TABLE `told_hidden` (
	`person_id` text NOT NULL,
	`canonical_event_id` text NOT NULL,
	PRIMARY KEY(`person_id`, `canonical_event_id`),
	FOREIGN KEY (`person_id`) REFERENCES `person`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`canonical_event_id`) REFERENCES `canonical_event`(`id`) ON UPDATE no action ON DELETE cascade
);
