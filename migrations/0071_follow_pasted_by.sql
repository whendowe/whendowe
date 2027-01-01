-- rc82 (DESIGN §10 *Just for you, and what a name says*): who pasted a followed calendar's address, and
-- so is shown it. Additive (§16): one column. Your own follows from before count as pasted by you;
-- who pasted a group's wasn't kept.
ALTER TABLE `calendar_follow` ADD `pasted_by` text REFERENCES `person`(`id`) ON UPDATE no action ON DELETE set null;--> statement-breakpoint
UPDATE `calendar_follow` SET `pasted_by` = `person_id` WHERE `person_id` IS NOT NULL;
