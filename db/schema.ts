import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const metriconSources = sqliteTable("metricon_sources", {
  id: text("id").primaryKey(),
  catalogKey: text("catalog_key"),
  entity: text("entity"),
  description: text("description"),
  name: text("name").notNull(),
  sheetUrl: text("sheet_url").notNull(),
  sheetId: text("sheet_id").notNull(),
  gid: text("gid").notNull(),
  tableName: text("table_name").notNull(),
  columnsJson: text("columns_json").notNull(),
  contentHash: text("content_hash").notNull().default(""),
  rowCount: integer("row_count").notNull().default(0),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("idx_metricon_sources_updated_at").on(table.updatedAt),
  index("idx_metricon_sources_catalog_key").on(table.catalogKey),
]);

export const metriconQueries = sqliteTable("metricon_queries", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  sourceId: text("source_id").notNull(),
  question: text("question").notNull(),
  sqlText: text("sql_text").notNull(),
  resultCount: integer("result_count").notNull().default(0),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("idx_metricon_queries_source_created").on(table.sourceId, table.createdAt),
]);

export const metriconAgentKnowledge = sqliteTable("metricon_agent_knowledge", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  topic: text("topic").notNull(),
  content: text("content").notNull(),
  sourceQuestion: text("source_question").notNull(),
  status: text("status").notNull().default("active"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("idx_metricon_knowledge_status_updated").on(table.status, table.updatedAt),
]);

export const metriconBusinessGroups = sqliteTable("metricon_business_groups", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  markdownFile: text("markdown_file").notNull(),
  isSystem: integer("is_system", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("idx_metricon_business_groups_updated").on(table.updatedAt),
]);

export const metriconTableKnowledge = sqliteTable("metricon_table_knowledge", {
  sourceId: text("source_id").primaryKey(),
  groupId: text("group_id"),
  groupName: text("group_name"),
  tableName: text("table_name").notNull(),
  description: text("description").notNull().default(""),
  grain: text("grain").notNull().default(""),
  businessKeysJson: text("business_keys_json").notNull().default("[]"),
  markdownContent: text("markdown_content").notNull().default(""),
  status: text("status").notNull().default("pending"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("idx_metricon_table_knowledge_status").on(table.status, table.updatedAt),
  index("idx_metricon_table_knowledge_group").on(table.groupId, table.updatedAt),
]);

export const metriconChatSessions = sqliteTable("metricon_chat_sessions", {
  sessionId: text("session_id").primaryKey(),
  recentMessagesJson: text("recent_messages_json").notNull().default("[]"),
  lastQuestion: text("last_question").notNull().default(""),
  lastAnswerSummary: text("last_answer_summary").notNull().default(""),
  lastSearchBriefJson: text("last_search_brief_json").notNull().default(""),
  lastSourceIdsJson: text("last_source_ids_json").notNull().default("[]"),
  lastRowsJson: text("last_rows_json").notNull().default("[]"),
  lastResultRowCount: integer("last_result_row_count").notNull().default(0),
  lastSql: text("last_sql").notNull().default(""),
  lastSqlExplanation: text("last_sql_explanation").notNull().default(""),
  lastSqlLogicJson: text("last_sql_logic_json").notNull().default("[]"),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("idx_metricon_chat_sessions_updated_at").on(table.updatedAt),
]);
