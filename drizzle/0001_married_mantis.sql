CREATE TABLE `metricon_agent_knowledge` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`topic` text NOT NULL,
	`content` text NOT NULL,
	`source_question` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_metricon_knowledge_status_updated` ON `metricon_agent_knowledge` (`status`,`updated_at`);--> statement-breakpoint
ALTER TABLE `metricon_sources` ADD `catalog_key` text;--> statement-breakpoint
ALTER TABLE `metricon_sources` ADD `entity` text;--> statement-breakpoint
ALTER TABLE `metricon_sources` ADD `description` text;--> statement-breakpoint
ALTER TABLE `metricon_sources` ADD `content_hash` text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE INDEX `idx_metricon_sources_catalog_key` ON `metricon_sources` (`catalog_key`);