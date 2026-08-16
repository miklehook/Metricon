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
