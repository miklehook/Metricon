export type DataRow = Record<string, string | number | null>;

export function parseCsv(input: string): DataRow[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;

  for (let i = 0; i < input.length; i += 1) {
    const char = input[i];
    const next = input[i + 1];
    if (char === '"' && quoted && next === '"') { cell += '"'; i += 1; }
    else if (char === '"') quoted = !quoted;
    else if (char === "," && !quoted) { row.push(cell.trim()); cell = ""; }
    else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && next === "\n") i += 1;
      row.push(cell.trim()); cell = "";
      if (row.some(Boolean)) rows.push(row);
      row = [];
    } else cell += char;
  }
  if (cell.length || row.length) { row.push(cell.trim()); rows.push(row); }
  if (rows.length < 2) return [];

  const headers = rows[0].map((header, index) => header || `Колонка ${index + 1}`);
  return rows.slice(1).map((values) => Object.fromEntries(headers.map((header, index) => {
    const value = values[index] ?? "";
    const normalized = value.replace(/\s/g, "").replace(",", ".");
    return [header, normalized !== "" && Number.isFinite(Number(normalized)) ? Number(normalized) : value];
  })));
}
