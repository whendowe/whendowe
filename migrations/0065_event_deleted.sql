-- rc79 (DESIGN §10 *A calendar of your own*), slice E2: when an event was deleted, so that Undo can
-- bring it back for ten minutes. Hidden everywhere meanwhile, then purged by the scheduled pass.
-- Additive (§16): one column, NULL for every event there is, and its partial index.
ALTER TABLE `canonical_event` ADD `deleted_at` text;--> statement-breakpoint
CREATE INDEX `canonical_event_deleted_idx` ON `canonical_event` (`deleted_at`) WHERE "canonical_event"."deleted_at" IS NOT NULL;