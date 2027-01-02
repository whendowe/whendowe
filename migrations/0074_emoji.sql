-- rc84 (DESIGN §10 *A picture and an emoji*): one emoji on each thing that can have one. Additive (§16).
ALTER TABLE `calendar_follow` ADD `emoji` text;--> statement-breakpoint
ALTER TABLE `canonical_event` ADD `emoji` text;--> statement-breakpoint
ALTER TABLE `person_group` ADD `emoji` text;--> statement-breakpoint
ALTER TABLE `plan_thread` ADD `emoji` text;--> statement-breakpoint
ALTER TABLE `saved_event` ADD `emoji` text;