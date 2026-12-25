-- rc77 (DESIGN §10 *Report a problem*), slice B2: a problem someone reported — their words and the
-- facts the form showed them — and the hash of its private link. Additive (§16): one new table.
-- A report goes after 30 days, when its reporter deletes it, and with its person.
CREATE TABLE `problem_report` (
	`id` text PRIMARY KEY NOT NULL,
	`person_id` text,
	`token_hash` text NOT NULL,
	`code` text,
	`words` text NOT NULL,
	`facts` text NOT NULL,
	`created_at` text NOT NULL,
	`expires_at` text NOT NULL,
	FOREIGN KEY (`person_id`) REFERENCES `person`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `problem_report_token_hash_unique` ON `problem_report` (`token_hash`);--> statement-breakpoint
CREATE INDEX `problem_report_expires_ix` ON `problem_report` (`expires_at`);--> statement-breakpoint
CREATE INDEX `problem_report_person_ix` ON `problem_report` (`person_id`,`created_at`);