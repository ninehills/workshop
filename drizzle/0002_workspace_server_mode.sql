DROP VIEW `runs_with_hints`;--> statement-breakpoint
CREATE TABLE `workspaces` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`description` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`archived_at` integer,
	`is_default` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `workspaces_slug_unique` ON `workspaces` (`slug`);--> statement-breakpoint
CREATE INDEX `idx_workspaces_active` ON `workspaces` (`archived_at`,`created_at`);--> statement-breakpoint
INSERT INTO `workspaces` (`id`,`name`,`slug`,`description`,`created_at`,`updated_at`,`archived_at`,`is_default`)
VALUES ('default','Default','default','Migrated default workspace',unixepoch() * 1000,unixepoch() * 1000,NULL,1);--> statement-breakpoint
CREATE TABLE `workspace_write_keys` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`label` text NOT NULL,
	`key_hash` text NOT NULL,
	`key_prefix` text NOT NULL,
	`key_suffix` text NOT NULL,
	`created_at` integer NOT NULL,
	`revoked_at` integer,
	`last_used_at` integer,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `workspace_write_keys_key_hash_unique` ON `workspace_write_keys` (`key_hash`);--> statement-breakpoint
CREATE INDEX `idx_write_keys_hash` ON `workspace_write_keys` (`key_hash`);--> statement-breakpoint
CREATE INDEX `idx_write_keys_workspace` ON `workspace_write_keys` (`workspace_id`,`revoked_at`);--> statement-breakpoint
ALTER TABLE `runs` ADD `workspace_id` text DEFAULT 'default' NOT NULL REFERENCES `workspaces`(`id`);--> statement-breakpoint
ALTER TABLE `live_events` ADD `workspace_id` text DEFAULT 'default' NOT NULL REFERENCES `workspaces`(`id`);--> statement-breakpoint
ALTER TABLE `saved_run_cache` ADD `workspace_id` text DEFAULT 'default' NOT NULL REFERENCES `workspaces`(`id`);--> statement-breakpoint
ALTER TABLE `saved_events` ADD `workspace_id` text DEFAULT 'default' NOT NULL REFERENCES `workspaces`(`id`);--> statement-breakpoint
ALTER TABLE `saved_folders` ADD `workspace_id` text DEFAULT 'default' NOT NULL REFERENCES `workspaces`(`id`);--> statement-breakpoint
ALTER TABLE `sessions` ADD `workspace_id` text DEFAULT 'default' NOT NULL REFERENCES `workspaces`(`id`);--> statement-breakpoint
ALTER TABLE `messages` ADD `workspace_id` text DEFAULT 'default' NOT NULL REFERENCES `workspaces`(`id`);--> statement-breakpoint
ALTER TABLE `annotations` ADD `workspace_id` text DEFAULT 'default' NOT NULL REFERENCES `workspaces`(`id`);--> statement-breakpoint
CREATE INDEX `idx_runs_workspace_updated` ON `runs` (`workspace_id`,`last_updated_at`);--> statement-breakpoint
CREATE INDEX `idx_runs_workspace_event_id` ON `runs` (`workspace_id`,`event_id`);--> statement-breakpoint
CREATE INDEX `idx_live_workspace_trace` ON `live_events` (`workspace_id`,`trace_id`,`timestamp`);--> statement-breakpoint
CREATE INDEX `idx_saved_events_workspace_saved_at` ON `saved_events` (`workspace_id`,"saved_at" desc);--> statement-breakpoint
CREATE INDEX `idx_annotations_workspace_run` ON `annotations` (`workspace_id`,`run_id`);--> statement-breakpoint
CREATE VIEW `runs_with_hints` AS
  SELECT
    r.*,
    (SELECT s.model FROM spans s WHERE s.run_id = r.id AND s.model IS NOT NULL LIMIT 1) AS model,
    (SELECT CASE WHEN COUNT(*) > 0
                  AND COUNT(*) = COUNT(CASE WHEN s.status IN ('OK','ERROR') THEN 1 END)
                 THEN 1 ELSE 0 END
     FROM spans s WHERE s.run_id = r.id AND s.parent_span_id IS NULL) AS finished,
    (SELECT COUNT(*) FROM spans s WHERE s.run_id = r.id) AS span_count,
    (SELECT COUNT(*) FROM live_events e WHERE e.trace_id = r.id AND e.workspace_id = r.workspace_id) AS live_event_count,
    (SELECT COALESCE(SUM(LENGTH(COALESCE(s.input_payload, '')) + LENGTH(COALESCE(s.output_payload, ''))), 0)
     FROM spans s WHERE s.run_id = r.id) AS payload_total_chars
  FROM runs r
;
