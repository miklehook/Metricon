CREATE TABLE `metricon_business_groups` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`markdown_file` text NOT NULL,
	`is_system` integer DEFAULT false NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_metricon_business_groups_updated` ON `metricon_business_groups` (`updated_at`);--> statement-breakpoint
CREATE TABLE `metricon_table_knowledge` (
	`source_id` text PRIMARY KEY NOT NULL,
	`group_id` text,
	`group_name` text,
	`table_name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`grain` text DEFAULT '' NOT NULL,
	`business_keys_json` text DEFAULT '[]' NOT NULL,
	`markdown_content` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_metricon_table_knowledge_status` ON `metricon_table_knowledge` (`status`,`updated_at`);--> statement-breakpoint
CREATE INDEX `idx_metricon_table_knowledge_group` ON `metricon_table_knowledge` (`group_id`,`updated_at`);