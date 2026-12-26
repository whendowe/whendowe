-- rc77 (DESIGN §10 *Report a problem*), slice B4: what a reporter ticked to add to a report, and
-- its pictures. Additive (§16): a column that is NULL on every report sent before it, and a new
-- table. Both go with the report. (0062 is slice B3's.)
CREATE TABLE `problem_picture` (
	`id` text PRIMARY KEY NOT NULL,
	`report_id` text NOT NULL,
	`type` text NOT NULL,
	`data` blob NOT NULL,
	FOREIGN KEY (`report_id`) REFERENCES `problem_report`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "problem_picture_type_chk" CHECK("problem_picture"."type" IN ('image/jpeg', 'image/png', 'image/webp'))
);
--> statement-breakpoint
CREATE INDEX `problem_picture_report_ix` ON `problem_picture` (`report_id`);--> statement-breakpoint
ALTER TABLE `problem_report` ADD `added` text;