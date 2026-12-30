-- rc80 (DESIGN §10 *What one account can make*): what an account made in the last day, counted: who,
-- what kind, how many and when, never which. Additive (§16): one new table and its index. Its rows
-- go after a day, and with the account.
CREATE TABLE `account_made` (
	`id` text PRIMARY KEY NOT NULL,
	`person_id` text NOT NULL,
	`kind` text NOT NULL,
	`n` integer NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`person_id`) REFERENCES `person`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "account_made_kind_chk" CHECK("account_made"."kind" IN ('events', 'questions', 'groups'))
);
--> statement-breakpoint
CREATE INDEX `account_made_person_idx` ON `account_made` (`person_id`,`kind`,`created_at`);