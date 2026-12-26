-- rc77 (DESIGN §10 *Report a problem*), slice B4: a report's pictures, at most three, with their
-- metadata removed. Additive (§16): one new table, whose rows go with their report.
CREATE TABLE `problem_picture` (
	`id` text PRIMARY KEY NOT NULL,
	`report_id` text NOT NULL,
	`type` text NOT NULL,
	`data` blob NOT NULL,
	FOREIGN KEY (`report_id`) REFERENCES `problem_report`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "problem_picture_type_chk" CHECK("problem_picture"."type" IN ('image/jpeg', 'image/png', 'image/webp'))
);
--> statement-breakpoint
CREATE INDEX `problem_picture_report_ix` ON `problem_picture` (`report_id`);