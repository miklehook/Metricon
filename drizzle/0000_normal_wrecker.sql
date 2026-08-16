CREATE TABLE `metricon_queries` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`source_id` text NOT NULL,
	`question` text NOT NULL,
	`sql_text` text NOT NULL,
	`result_count` integer DEFAULT 0 NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_metricon_queries_source_created` ON `metricon_queries` (`source_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `metricon_sources` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`sheet_url` text NOT NULL,
	`sheet_id` text NOT NULL,
	`gid` text NOT NULL,
	`table_name` text NOT NULL,
	`columns_json` text NOT NULL,
	`row_count` integer DEFAULT 0 NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_metricon_sources_updated_at` ON `metricon_sources` (`updated_at`);