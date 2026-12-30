-- rc68 (DESIGN §10 *An account's picture*, A different picture in a group): someone who left a
-- group, where they were shown without their account's picture, stays without it on the events and
-- questions they are still on from then. Additive (§16): one column each, 0 on every row there is.
ALTER TABLE `event_participation` ADD `no_picture` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `plan_thread_member` ADD `no_picture` integer DEFAULT 0 NOT NULL;