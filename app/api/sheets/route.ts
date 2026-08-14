import { parseCsv } from "../../../lib/csv";

export const runtime = "edge";

function getExportUrl(value: string) {
  const url = new URL(value);
  if (!url.hostname.endsWith("google.com")) throw new Error("Это не ссылка Google Sheets");
  const id = url.pathname.match(/\/spreadsheets\/d\/([^/]+)/)?.[1];
  if (!id) throw new Error("Не удалось определить ID таблицы");
  const gid = url.searchParams.get("gid") || url.hash.match(/gid=(\d+)/)?.[1] || "0";
  return `https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=${gid}`;
}

export async function POST(request: Request) {
  try {
    const { url } = await request.json() as { url?: string };
    if (!url) return Response.json({ error: "Добавьте ссылку на таблицу" }, { status: 400 });
    const response = await fetch(getExportUrl(url), { headers: { accept: "text/csv" } });
    if (!response.ok) throw new Error("Откройте доступ к таблице по ссылке и попробуйте снова");
    const rows = parseCsv(await response.text()).slice(0, 5000);
    if (!rows.length) throw new Error("В таблице нет строк для анализа");
    return Response.json({ rows, sourceName: "Google Sheets" });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Не удалось загрузить таблицу" }, { status: 400 });
  }
}
