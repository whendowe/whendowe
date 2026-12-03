-- rc62 (DESIGN §10 *The person who added someone sees the address they typed*), slice U4: who
-- typed a person's address, so the adder sees it; null once the person names themselves there
-- or the adder's account goes. Additive (§16). drizzle-kit leaves ON DELETE SET NULL out of
-- ALTER … ADD (as in 0028); added by hand.
ALTER TABLE `event_participation` ADD `added_by` text REFERENCES person(id) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE `plan_thread_member` ADD `added_by` text REFERENCES person(id) ON DELETE SET NULL;
