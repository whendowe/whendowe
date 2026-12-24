-- rc74 (DESIGN §10 *An app for the phone*), slice M1c: Continue in the app — a one-time code, kept
-- as a hash, that signs the app in. Additive (§16): one new table. Apart from app_device, so that
-- a code for a session and one for a calendar key can never be taken for each other. One waits
-- per account; it goes when used, a day after it ran out, and with its person.
CREATE TABLE `app_sign_in` (
	`person_id` text PRIMARY KEY NOT NULL,
	`code_hash` text NOT NULL,
	`challenge` text NOT NULL,
	`code_until` text NOT NULL,
	FOREIGN KEY (`person_id`) REFERENCES `person`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `app_sign_in_code_hash_unique` ON `app_sign_in` (`code_hash`);