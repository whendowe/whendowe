-- rc82 A2 (DESIGN §10 *Just for you, and what a name says*; §16 second exception): account_made
-- also counts new addresses named, and loses its kind CHECK, so a later kind needs no rebuild.
-- A rebuild, allowed only for a table of transient rows: these live a day, nothing refers to
-- them, and every row is copied.
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_account_made` (
	`id` text PRIMARY KEY NOT NULL,
	`person_id` text NOT NULL,
	`kind` text NOT NULL,
	`n` integer NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`person_id`) REFERENCES `person`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_account_made`("id", "person_id", "kind", "n", "created_at") SELECT "id", "person_id", "kind", "n", "created_at" FROM `account_made`;--> statement-breakpoint
DROP TABLE `account_made`;--> statement-breakpoint
ALTER TABLE `__new_account_made` RENAME TO `account_made`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `account_made_person_idx` ON `account_made` (`person_id`,`kind`,`created_at`);