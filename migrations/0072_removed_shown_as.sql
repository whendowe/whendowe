-- rc82 (DESIGN §10 *Just for you, and what a name says*), slice A1: on a removal, the name of someone
-- still shown as they were typed, for the event's history. Additive (§16): one column, null for
-- removals from before. It goes with the event, and when that person's account does.
ALTER TABLE `event_participant_change` ADD `shown_as` text;