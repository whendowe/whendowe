-- rc77 (DESIGN §10 *Report a problem*), slice B4: what a reporter ticked to add to a report.
-- Additive (§16): one column, NULL on every report with nothing added. It goes with the report.
ALTER TABLE `problem_report` ADD `added` text;