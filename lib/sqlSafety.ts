const forbiddenSql = /\b(?:INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|REPLACE|TRUNCATE|PRAGMA|ATTACH|DETACH|VACUUM|REINDEX|ANALYZE)\b/i;
const systemObjects = /\b(?:sqlite_master|sqlite_schema|pragma_[a-z_]+)\b/i;

export function validateReadOnlySql(value: string, allowedTable: string | string[]) {
  const sql = value.trim().replace(/;\s*$/, "");
  if (!sql || sql.length > 5000) throw new Error("Агент сформировал некорректный SQL-запрос");
  if (!/^SELECT\b/i.test(sql)) throw new Error("Разрешены только SELECT-запросы");
  if (sql.includes(";") || /--|\/\*/.test(sql)) throw new Error("SQL должен содержать ровно один запрос без комментариев");
  if (forbiddenSql.test(sql) || systemObjects.test(sql)) throw new Error("SQL-запрос содержит запрещённую операцию");

  const tableReferences = Array.from(sql.matchAll(/\b(?:FROM|JOIN)\s+["`]?([a-z_][a-z0-9_]*)["`]?/gi), (match) => match[1]);
  if (!tableReferences.length) throw new Error("SQL-запрос не обращается к таблице источника");
  const allowedTables = new Set(Array.isArray(allowedTable) ? allowedTable : [allowedTable]);
  if (tableReferences.some((table) => !allowedTables.has(table))) {
    throw new Error("SQL-запрос попытался обратиться к таблице вне каталога Metricon");
  }
  return sql;
}
