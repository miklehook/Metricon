import { getD1 } from "../db";
import type { DataRow } from "./csv";

export type StoredColumn = {
  originalName: string;
  sqlName: string;
  type: "REAL" | "TEXT";
};

export type StoredSource = {
  id: string;
  catalogKey: string | null;
  entity: string | null;
  description: string | null;
  name: string;
  sheetUrl: string;
  tableName: string;
  columns: StoredColumn[];
  contentHash: string;
  rowCount: number;
  updatedAt: string;
};

const safeTablePattern = /^metricon_sheet_[a-f0-9]{16}$/;

function quoteIdentifier(value: string) {
  if (!/^[a-z_][a-z0-9_]*$/.test(value)) throw new Error("Недопустимое имя SQL-объекта");
  return `"${value}"`;
}

async function shortHash(value: string) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).slice(0, 8).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function inferColumns(rows: DataRow[]) {
  const names = Object.keys(rows[0] || {}).slice(0, 64);
  return names.map((originalName, index): StoredColumn => {
    const values = rows.map((row) => row[originalName]).filter((value) => value !== null && value !== "");
    const numeric = values.filter((value) => typeof value === "number" && Number.isFinite(value)).length;
    return {
      originalName,
      sqlName: `c_${index + 1}`,
      type: values.length > 0 && numeric / values.length >= 0.8 ? "REAL" : "TEXT",
    };
  });
}

function toStoredValue(value: DataRow[string], type: StoredColumn["type"]) {
  if (value === null || value === "") return null;
  if (type === "REAL") {
    const number = typeof value === "number" ? value : Number(value);
    return Number.isFinite(number) ? number : null;
  }
  return String(value);
}

function sqlLiteral(value: DataRow[string], type: StoredColumn["type"]) {
  const stored = toStoredValue(value, type);
  if (stored === null) return "NULL";
  if (typeof stored === "number") return String(stored);
  return `'${stored.split("\u0000").join("").replace(/'/g, "''")}'`;
}

function parseSource(row: Record<string, unknown>): StoredSource {
  return {
    id: String(row.id),
    catalogKey: row.catalog_key ? String(row.catalog_key) : null,
    entity: row.entity ? String(row.entity) : null,
    description: row.description ? String(row.description) : null,
    name: String(row.name),
    sheetUrl: String(row.sheet_url),
    tableName: String(row.table_name),
    columns: JSON.parse(String(row.columns_json)) as StoredColumn[],
    contentHash: row.content_hash ? String(row.content_hash) : "",
    rowCount: Number(row.row_count) || 0,
    updatedAt: String(row.updated_at),
  };
}

function ensureSafeStoredTable(tableName: string) {
  if (!safeTablePattern.test(tableName)) throw new Error("В базе обнаружено некорректное имя таблицы");
  return tableName;
}

export async function importSheetRows(input: {
  sourceId: string;
  catalogKey?: string;
  entity?: string;
  description?: string;
  sourceName: string;
  sheetUrl: string;
  sheetId: string;
  gid: string;
  contentHash?: string;
  rows: DataRow[];
}) {
  const db = getD1();
  const current = await getStoredSource(input.sourceId);
  if (input.contentHash && current?.contentHash === input.contentHash) {
    return { source: current, rows: await getStoredPreview(current, 100), unchanged: true };
  }
  const columns = inferColumns(input.rows);
  if (!columns.length) throw new Error("В таблице не найдены колонки");

  const tableName = `metricon_sheet_${await shortHash(`${input.sourceId}:${Date.now()}`)}`;
  const quotedTable = quoteIdentifier(tableName);
  const columnSql = columns.map((column) => `${quoteIdentifier(column.sqlName)} ${column.type}`).join(", ");
  await db.prepare(`CREATE TABLE ${quotedTable} ("_row_id" INTEGER PRIMARY KEY, ${columnSql})`).run();

  try {
    const columnNames = columns.map((column) => quoteIdentifier(column.sqlName)).join(", ");
    const batchSize = 100;
    const statements: ReturnType<typeof db.prepare>[] = [];
    for (let offset = 0; offset < input.rows.length; offset += batchSize) {
      const chunk = input.rows.slice(offset, offset + batchSize);
      const valuesSql = chunk.map((row) => `(${columns.map((column) => sqlLiteral(row[column.originalName], column.type)).join(", ")})`).join(", ");
      statements.push(db.prepare(`INSERT INTO ${quotedTable} (${columnNames}) VALUES ${valuesSql}`));
      if (statements.length === 10) await db.batch(statements.splice(0));
    }
    if (statements.length) await db.batch(statements);

    const previous = await db.prepare("SELECT table_name FROM metricon_sources WHERE id = ?").bind(input.sourceId).first<{ table_name: string }>();
    await db.prepare(`
      INSERT INTO metricon_sources
        (id, catalog_key, entity, description, name, sheet_url, sheet_id, gid, table_name, columns_json, content_hash, row_count, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
      ON CONFLICT(id) DO UPDATE SET
        catalog_key = excluded.catalog_key,
        entity = excluded.entity,
        description = excluded.description,
        name = excluded.name,
        sheet_url = excluded.sheet_url,
        sheet_id = excluded.sheet_id,
        gid = excluded.gid,
        table_name = excluded.table_name,
        columns_json = excluded.columns_json,
        content_hash = excluded.content_hash,
        row_count = excluded.row_count,
        updated_at = CURRENT_TIMESTAMP
    `).bind(
      input.sourceId,
      input.catalogKey || null,
      input.entity || null,
      input.description || null,
      input.sourceName,
      input.sheetUrl,
      input.sheetId,
      input.gid,
      tableName,
      JSON.stringify(columns),
      input.contentHash || "",
      input.rows.length,
    ).run();

    if (previous?.table_name && previous.table_name !== tableName && safeTablePattern.test(previous.table_name)) {
      await db.prepare(`DROP TABLE IF EXISTS ${quoteIdentifier(previous.table_name)}`).run();
    }
  } catch (error) {
    await db.prepare(`DROP TABLE IF EXISTS ${quotedTable}`).run();
    throw error;
  }

  return {
    source: {
      id: input.sourceId,
      catalogKey: input.catalogKey || null,
      entity: input.entity || null,
      description: input.description || null,
      name: input.sourceName,
      sheetUrl: input.sheetUrl,
      tableName,
      columns,
      contentHash: input.contentHash || "",
      rowCount: input.rows.length,
      updatedAt: new Date().toISOString(),
    } satisfies StoredSource,
    rows: input.rows.slice(0, 100),
    unchanged: false,
  };
}

export async function getStoredSource(sourceId: string) {
  const row = await getD1().prepare(`
    SELECT id, catalog_key, entity, description, name, sheet_url, table_name, columns_json, content_hash, row_count, updated_at
    FROM metricon_sources
    WHERE id = ?
  `).bind(sourceId).first<Record<string, unknown>>();
  return row ? parseSource(row) : null;
}

export async function getLatestStoredSource() {
  const row = await getD1().prepare(`
    SELECT id, catalog_key, entity, description, name, sheet_url, table_name, columns_json, content_hash, row_count, updated_at
    FROM metricon_sources
    ORDER BY updated_at DESC
    LIMIT 1
  `).first<Record<string, unknown>>();
  return row ? parseSource(row) : null;
}

export async function listStoredSources(limit = 20) {
  const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 50);
  const result = await getD1().prepare(`
    SELECT id, catalog_key, entity, description, name, sheet_url, table_name, columns_json, content_hash, row_count, updated_at
    FROM metricon_sources
    ORDER BY updated_at DESC
    LIMIT ${safeLimit}
  `).all<Record<string, unknown>>();
  return (result.results || []).map(parseSource);
}

export async function listCatalogSources() {
  const result = await getD1().prepare(`
    SELECT id, catalog_key, entity, description, name, sheet_url, table_name, columns_json, content_hash, row_count, updated_at
    FROM metricon_sources
    WHERE id LIKE 'catalog:%'
    ORDER BY catalog_key
  `).all<Record<string, unknown>>();
  return (result.results || []).map(parseSource);
}

export async function getStoredSourceByCatalogKey(catalogKey: string) {
  const row = await getD1().prepare(`
    SELECT id, catalog_key, entity, description, name, sheet_url, table_name, columns_json, content_hash, row_count, updated_at
    FROM metricon_sources
    WHERE catalog_key = ?
    LIMIT 1
  `).bind(catalogKey).first<Record<string, unknown>>();
  return row ? parseSource(row) : null;
}

export async function getStoredPreview(source: StoredSource, limit = 100) {
  const tableName = ensureSafeStoredTable(source.tableName);
  const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 100);
  const result = await getD1().prepare(`
    SELECT * FROM ${quoteIdentifier(tableName)}
    ORDER BY "_row_id"
    LIMIT ${safeLimit}
  `).all<Record<string, unknown>>();

  return (result.results || []).map((row) => Object.fromEntries(
    source.columns.map((column) => [column.originalName, row[column.sqlName] ?? null])
  )) as DataRow[];
}

export function sourceSchemaForPrompt(source: StoredSource) {
  const lines = source.columns.map((column) =>
    `- ${JSON.stringify(column.originalName)} => ${quoteIdentifier(column.sqlName)} ${column.type}`
  );
  return `Таблица: ${quoteIdentifier(source.tableName)}
Колонки (исходное название => SQL-колонка и тип):
${lines.join("\n")}
Количество строк: ${source.rowCount}`;
}

export function catalogSchemaForPrompt(sources: StoredSource[]) {
  return sources.map((source) => `${sourceSchemaForPrompt(source)}\nКаталог: ${source.catalogKey || "ручной источник"}\nСущность: ${source.entity || "не указана"}\nОписание: ${source.description || "нет"}`).join("\n\n");
}

export async function executeSourceQuery(source: StoredSource, sql: string) {
  ensureSafeStoredTable(source.tableName);
  const result = await getD1().prepare(`SELECT * FROM (${sql}) AS metricon_result LIMIT 250`).all<Record<string, unknown>>();
  return result.results || [];
}

export async function executeCatalogQuery(sources: StoredSource[], sql: string) {
  sources.forEach((source) => ensureSafeStoredTable(source.tableName));
  const result = await getD1().prepare(`SELECT * FROM (${sql}) AS metricon_result LIMIT 250`).all<Record<string, unknown>>();
  return result.results || [];
}

export async function logSourceQuery(input: {
  sourceId: string;
  question: string;
  sql: string;
  resultCount: number;
}) {
  await getD1().prepare(`
    INSERT INTO metricon_queries (source_id, question, sql_text, result_count)
    VALUES (?, ?, ?, ?)
  `).bind(input.sourceId, input.question, input.sql, input.resultCount).run();
}
