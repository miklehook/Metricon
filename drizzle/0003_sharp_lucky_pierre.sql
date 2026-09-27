CREATE TABLE `metricon_chat_sessions` (
	`session_id` text PRIMARY KEY NOT NULL,
	`recent_messages_json` text DEFAULT '[]' NOT NULL,
	`last_question` text DEFAULT '' NOT NULL,
	`last_answer_summary` text DEFAULT '' NOT NULL,
	`last_search_brief_json` text DEFAULT '' NOT NULL,
	`last_source_ids_json` text DEFAULT '[]' NOT NULL,
	`last_rows_json` text DEFAULT '[]' NOT NULL,
	`last_result_row_count` integer DEFAULT 0 NOT NULL,
	`last_sql` text DEFAULT '' NOT NULL,
	`last_sql_explanation` text DEFAULT '' NOT NULL,
	`last_sql_logic_json` text DEFAULT '[]' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_metricon_chat_sessions_updated_at` ON `metricon_chat_sessions` (`updated_at`);