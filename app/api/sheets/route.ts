import { parseCsv } from "../../../lib/csv";
import { getLatestStoredSource, getStoredPreview, importSheetRows } from "../../../lib/sheetDatabase";
import { ensurePendingTableKnowledge, listBusinessGroupOptions } from "../../../lib/tableKnowledge";

export const runtime = "edge";

function getSheetInfo(value: string) {
  const url = new URL(value);
  if (url.hostname !== "docs.google.com") throw new Error("Это не ссылка Google Sheets");
  const id = url.pathname.match(/\/spreadsheets\/d\/([^/]+)/)?.[1];
  if (!id) throw new Error("Не удалось определить ID таблицы");
  const gid = url.searchParams.get("gid") || url.hash.match(/gid=(\d+)/)?.[1] || "0";
  return {
    id,
    gid,
    exportUrl: `https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=${gid}`,
  };
}

function sourceNameFromResponse(response: Response, sheetId: string) {
  const disposition = response.headers.get("content-disposition") || "";
  const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  const plain = disposition.match(/filename="?([^";]+)"?/i)?.[1];
  const fileName = encoded ? decodeURIComponent(encoded) : plain;
  return fileName?.replace(/\.csv$/i, "").trim() || `Google Sheets · ${sheetId.slice(0, 8)}`;
}

export async function GET() {
  try {
    const source = await getLatestStoredSource();
    if (!source) return Response.json({ source: null, rows: [] });
    const rows = await getStoredPreview(source);
    return Response.json({
      source: {
        id: source.id,
        name: source.name,
        rowCount: source.rowCount,
        columns: source.columns.map((column) => column.originalName),
        updatedAt: source.updatedAt,
      },
      rows,
    });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Не удалось прочитать базу данных" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const { url } = await request.json() as { url?: string };
    if (!url) return Response.json({ error: "Добавьте ссылку на таблицу" }, { status: 400 });
    const sheet = getSheetInfo(url);
    const response = await fetch(sheet.exportUrl, { headers: { accept: "text/csv" } });
    if (!response.ok) throw new Error("Откройте доступ к таблице по ссылке и попробуйте снова");
    const rows = parseCsv(await response.text()).slice(0, 5000);
    if (!rows.length) throw new Error("В таблице нет строк для импорта");

    const imported = await importSheetRows({
      sourceId: `${sheet.id}:${sheet.gid}`,
      sourceName: sourceNameFromResponse(response, sheet.id),
      sheetUrl: url,
      sheetId: sheet.id,
      gid: sheet.gid,
      rows,
    });
    const [tableKnowledge, businessGroups] = await Promise.all([
      ensurePendingTableKnowledge(imported.source),
      listBusinessGroupOptions(),
    ]);

    return Response.json({
      rows: imported.rows,
      sourceId: imported.source.id,
      sourceName: imported.source.name,
      rowCount: imported.source.rowCount,
      columns: imported.source.columns.map((column) => column.originalName),
      stored: true,
      requiresDescription: tableKnowledge?.status !== "active",
      businessGroups: businessGroups.map((group) => ({ id: group.id, name: group.name })),
    });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Не удалось импортировать таблицу" }, { status: 400 });
  }
}
