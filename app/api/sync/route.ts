import { parseCsv } from "../../../lib/csv";
import {
  catalogCsvUrl,
  catalogSheetUrl,
  getCatalogEntry,
  metriconDataCatalog,
} from "../../../lib/metriconDataCatalog";
import {
  getStoredSourceByCatalogKey,
  importSheetRows,
} from "../../../lib/sheetDatabase";

export const runtime = "edge";

async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function GET() {
  try {
    const tables = await Promise.all(metriconDataCatalog.map(async (entry) => {
      const source = await getStoredSourceByCatalogKey(entry.key);
      return {
        key: entry.key,
        entity: entry.entity,
        name: entry.name,
        description: entry.description,
        sheetUrl: catalogSheetUrl(entry),
        expectedColumns: entry.columns,
        synced: Boolean(source),
        rowCount: source?.rowCount || 0,
        sourceId: source?.id || null,
        updatedAt: source?.updatedAt || null,
      };
    }));
    return Response.json({
      tables,
      syncedCount: tables.filter((table) => table.synced).length,
      totalCount: tables.length,
      totalRows: tables.reduce((sum, table) => sum + table.rowCount, 0),
    });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Не удалось прочитать статус синхронизации" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json() as { key?: string };
    const entry = getCatalogEntry(body.key || "");
    if (!entry) return Response.json({ error: "Неизвестная таблица каталога" }, { status: 404 });

    const response = await fetch(catalogCsvUrl(entry), {
      headers: { accept: "text/csv,text/plain;q=0.9,*/*;q=0.1" },
      cache: "no-store",
    });
    if (!response.ok) {
      throw new Error(`Google Sheets не отдал таблицу «${entry.name}» (${response.status}). Проверьте доступ по ссылке.`);
    }
    const raw = await response.text();
    if (/^\s*</.test(raw) || /accounts\.google\.com|request access/i.test(raw)) {
      throw new Error(`Таблица «${entry.name}» недоступна без авторизации. Включите режим «Все, у кого есть ссылка — читатель».`);
    }
    const rows = parseCsv(raw);
    if (!rows.length) throw new Error(`В таблице «${entry.name}» не найдены строки данных`);
    const missing = entry.columns.filter((column) => !(column in rows[0]));
    if (missing.length) throw new Error(`Структура «${entry.name}» изменилась: отсутствуют поля ${missing.join(", ")}`);

    const result = await importSheetRows({
      sourceId: `catalog:${entry.key}`,
      catalogKey: entry.key,
      entity: entry.entity,
      description: entry.description,
      sourceName: entry.name,
      sheetUrl: catalogSheetUrl(entry),
      sheetId: entry.sheetId,
      gid: entry.sheetName,
      contentHash: await sha256(raw),
      rows,
    });
    return Response.json({
      key: entry.key,
      name: entry.name,
      source: result.source,
      rows: result.rows,
      unchanged: result.unchanged,
    });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Не удалось синхронизировать Google Sheets" }, { status: 500 });
  }
}
