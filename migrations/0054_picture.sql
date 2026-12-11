-- rc68 (DESIGN §10 *An account's picture*), slice R2: a photo per account, and one per group
-- that has its own; "No picture here" as a flag on the membership. Additive (§16): a new table
-- and a column with a default. A group's picture goes with the membership (the composite
-- foreign key); every picture goes with the person.
CREATE TABLE `picture` (
	`id` text PRIMARY KEY NOT NULL,
	`person_id` text NOT NULL,
	`group_id` text,
	`type` text NOT NULL,
	`bytes` blob NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`person_id`) REFERENCES `person`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`group_id`,`person_id`) REFERENCES `group_member`(`group_id`,`person_id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "picture_type_chk" CHECK("picture"."type" IN ('image/jpeg', 'image/png', 'image/webp'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `picture_account_uq` ON `picture` (`person_id`) WHERE "picture"."group_id" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `picture_group_uq` ON `picture` (`person_id`,`group_id`) WHERE "picture"."group_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE `group_member` ADD `no_picture` integer DEFAULT 0 NOT NULL;