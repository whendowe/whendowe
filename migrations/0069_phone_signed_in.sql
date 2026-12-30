-- rc74 (DESIGN §10 *An app for the phone*): which sign-in a phone was connected in, so that signing
-- the app out disconnects its calendar too. Additive (§16): one column, NULL for every phone
-- connected before; signing the app out ends those as well.
ALTER TABLE `app_device` ADD `session_id` text;
