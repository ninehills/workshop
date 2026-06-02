DROP VIEW IF EXISTS `runs_with_hints`;--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `workspaces` (
  `id` text PRIMARY KEY NOT NULL,
  `name` text NOT NULL,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS `idx_workspaces_created_at` ON `workspaces` (`created_at`);--> statement-breakpoint

INSERT OR IGNORE INTO `workspaces` (`id`, `name`, `created_at`, `updated_at`)
VALUES ('ws_default', 'Default', strftime('%s','now') * 1000, strftime('%s','now') * 1000);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `workspace_write_keys` (
  `id` text PRIMARY KEY NOT NULL,
  `workspace_id` text NOT NULL,
  `label` text NOT NULL,
  `key_hash` text NOT NULL,
  `key_prefix` text NOT NULL,
  `key_suffix` text NOT NULL,
  `revoked_at` integer,
  `created_at` integer NOT NULL,
  `last_used_at` integer,
  FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action
);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS `idx_write_keys_hash` ON `workspace_write_keys` (`key_hash`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_write_keys_workspace` ON `workspace_write_keys` (`workspace_id`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_write_keys_active` ON `workspace_write_keys` (`workspace_id`, `revoked_at`);--> statement-breakpoint

ALTER TABLE `runs` ADD COLUMN `workspace_id` text NOT NULL DEFAULT 'ws_default';--> statement-breakpoint
ALTER TABLE `live_events` ADD COLUMN `workspace_id` text NOT NULL DEFAULT 'ws_default';--> statement-breakpoint
ALTER TABLE `saved_run_cache` ADD COLUMN `workspace_id` text NOT NULL DEFAULT 'ws_default';--> statement-breakpoint
ALTER TABLE `saved_events` ADD COLUMN `workspace_id` text NOT NULL DEFAULT 'ws_default';--> statement-breakpoint
ALTER TABLE `annotations` ADD COLUMN `workspace_id` text NOT NULL DEFAULT 'ws_default';--> statement-breakpoint

CREATE INDEX IF NOT EXISTS `idx_runs_workspace_last_updated` ON `runs` (`workspace_id`, `last_updated_at`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_runs_workspace_event_id` ON `runs` (`workspace_id`, `event_id`) WHERE `event_id` IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_live_events_workspace_trace` ON `live_events` (`workspace_id`, `trace_id`, `timestamp`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_saved_events_workspace_saved_at` ON `saved_events` (`workspace_id`, `saved_at` DESC);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_annotations_workspace_run` ON `annotations` (`workspace_id`, `run_id`);--> statement-breakpoint

CREATE TABLE `__new_saved_folders` (
  `workspace_id` text NOT NULL DEFAULT 'ws_default',
  `name` text NOT NULL,
  `color` text NOT NULL,
  `created_at` integer NOT NULL,
  PRIMARY KEY (`workspace_id`, `name`),
  FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action
);--> statement-breakpoint

INSERT OR IGNORE INTO `__new_saved_folders` (`workspace_id`, `name`, `color`, `created_at`)
SELECT 'ws_default', `name`, `color`, `created_at` FROM `saved_folders`;--> statement-breakpoint

DROP TABLE `saved_folders`;--> statement-breakpoint
ALTER TABLE `__new_saved_folders` RENAME TO `saved_folders`;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_saved_folders_workspace` ON `saved_folders` (`workspace_id`, `name`);--> statement-breakpoint

CREATE VIEW `runs_with_hints` AS 
  SELECT
    r.*,
    (SELECT s.model FROM spans s WHERE s.run_id = r.id AND s.model IS NOT NULL LIMIT 1) AS model,
    (SELECT CASE WHEN COUNT(*) > 0
                  AND COUNT(*) = COUNT(CASE WHEN s.status IN ('OK','ERROR') THEN 1 END)
                 THEN 1 ELSE 0 END
     FROM spans s WHERE s.run_id = r.id AND s.parent_span_id IS NULL) AS finished,
    (SELECT COUNT(*) FROM spans s WHERE s.run_id = r.id) AS span_count,
    (SELECT COUNT(*) FROM live_events e WHERE e.workspace_id = r.workspace_id AND e.trace_id = r.id) AS live_event_count,
    (SELECT COALESCE(SUM(LENGTH(COALESCE(s.input_payload, '')) + LENGTH(COALESCE(s.output_payload, ''))), 0)
     FROM spans s WHERE s.run_id = r.id) AS payload_total_chars
  FROM runs r
;
