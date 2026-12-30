-- rc69 (DESIGN §10 *Bringing someone*, guests suggest): whether a guest chose the person by name, so
-- that nobody typed their address and the event's editors aren't shown it. Additive (§16): one
-- column, 0 for the suggestions waiting now.
ALTER TABLE `guest_suggestion` ADD `picked` integer DEFAULT 0 NOT NULL;