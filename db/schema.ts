import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const metriconSources = sqliteTable("metricon_sources", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  sheetUrl: text("sheet_url").notNull(),
  sheetId: text("sheet_id").notNull(),
  gid: text("gid").notNull(),
  tableName: text("table_name").notNull(),
  columnsJson: text("columns_json").notNull(),
  rowCount: integer("row_count").notNull().default(0),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  index("idx_metricon_sources_updated_at").on(table.updatedAt),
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
