import type { DataRow } from "../../../lib/csv";
import { importSheetRows } from "../../../lib/sheetDatabase";
import { ensurePendingTableKnowledge, listBusinessGroupOptions } from "../../../lib/tableKnowledge";

export const runtime = "edge";

const MAX_ROWS = 5000;
const MAX_COLUMNS = 64;
const MAX_CELL_LENGTH = 4000;

function cleanName(value: unknown) {
  const name = String(value || "Загруженный Excel")
    .split("")
    .map((character) => {
      const code = character.charCodeAt(0);
      return code <= 31 || code === 127 ? " " : character;
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return name || "Загруженный Excel";
}

function normalizeCell(value: unknown): DataRow[string] {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return value ? "true" : "false";
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return value.slice(0, MAX_CELL_LENGTH);
  return String(value).slice(0, MAX_CELL_LENGTH);
}

function normalizeRows(value: unknown) {
  if (!Array.isArray(value) || !value.length) throw new Error("Файл не содержит строк с данными");
  const first = value.find((row) => row && typeof row === "object" && !Array.isArray(row)) as Record<string, unknown> | undefined;
  if (!first) throw new Error("Не удалось распознать колонки файла");
  const columns = Object.keys(first).filter(Boolean).slice(0, MAX_COLUMNS);
  if (!columns.length) throw new Error("Не удалось распознать колонки файла");

  return value.slice(0, MAX_ROWS).flatMap((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const input = item as Record<string, unknown>;
    const row = Object.fromEntries(columns.map((column) => [column, normalizeCell(input[column])])) as DataRow;
    return Object.values(row).some((cell) => cell !== null && cell !== "") ? [row] : [];
  });
}

export async function POST(request: Request) {
  try {
    const body = await request.json() as { sourceName?: unknown; rows?: unknown };
    const rows = normalizeRows(body.rows);
    if (!rows.length) throw new Error("Файл не содержит заполненных строк");

    const uploadId = crypto.randomUUID();
    const sourceName = cleanName(body.sourceName);
    const imported = await importSheetRows({
      sourceId: `upload:${uploadId}`,
      catalogKey: "uploaded_excel",
      entity: "Загруженные данные",
      description: "Excel или CSV, загруженный пользователем. Анализируется совместно с основным каталогом Metricon; JOIN разрешён по совпадающим бизнес-ключам.",
      sourceName,
      sheetUrl: `upload://${uploadId}`,
      sheetId: uploadId,
      gid: "0",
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
      combinedWithCatalog: true,
      requiresDescription: tableKnowledge?.status !== "active",
      businessGroups: businessGroups.map((group) => ({ id: group.id, name: group.name })),
    });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Не удалось сохранить файл" }, { status: 400 });
  }
}
