"use client";

import { useEffect, useRef, useState } from "react";
import { parseCsv, type DataRow } from "../lib/csv";

declare global {
  interface Window {
    XLSX?: {
      read(data: ArrayBuffer): { SheetNames: string[]; Sheets: Record<string, unknown> };
      utils: { sheet_to_json(sheet: unknown, options: Record<string, unknown>): DataRow[] };
    };
  }
}

type ChartSpec = {
  title: string;
  type: "bar" | "line" | "area" | "donut" | "scatter" | "histogram";
  labels: string[];
  datasets: Array<{ label: string; values: number[] }>;
  xValues: number[];
  reason: string;
};

type AnalysisIntent = "overview" | "trend" | "comparison" | "composition" | "anomaly" | "drivers" | "correlation" | "distribution" | "forecast" | "recommendation" | "data_quality";

type Analysis = {
  intent: AnalysisIntent;
  confidence: "high" | "medium" | "low";
  usedColumns: string[];
  limitations: string[];
  viewMode: "chart" | "text";
  title: string;
  summary: string;
  metrics: Array<{ label: string; value: string; change: string; direction: "up" | "down" | "neutral" }>;
  charts: ChartSpec[];
  insights: Array<{ title: string; description: string; priority: "high" | "medium" | "low" }>;
  followUps: string[];
  sqlQuery?: string;
  sqlExplanation?: string;
  sqlLogic?: Array<{ title: string; detail: string }>;
  resultRowCount?: number;
  responseKind?: "general" | "capabilities" | "catalog" | "schema" | "knowledge" | "learning" | "table_registration" | "data";
  routingExplanation?: string;
  agentTrace?: Array<{ id: "nexus" | "cipher" | "prism"; name: "NEXUS" | "CIPHER" | "PRISM"; role: string; status: "completed" | "skipped"; output: string }>;
  needsClarification?: boolean;
  clarificationQuestion?: string;
  prismAttempts?: number;
  prismRecovered?: boolean;
  prismContextMessageCount?: number;
};

type AgentMessage = {
  id: string;
  role: "user" | "agent";
  text: string;
};

type SyncTable = {
  key: string;
  name: string;
  synced: boolean;
  rowCount: number;
  sourceId: string | null;
};

const demoRows: DataRow[] = [
  { Месяц: "Янв", Выручка: 5.1, Заказы: 762, Канал: "Поиск" }, { Месяц: "Фев", Выручка: 6.4, Заказы: 910, Канал: "Поиск" },
  { Месяц: "Мар", Выручка: 5.9, Заказы: 842, Канал: "Партнёры" }, { Месяц: "Апр", Выручка: 8.2, Заказы: 1160, Канал: "Поиск" },
  { Месяц: "Май", Выручка: 7.4, Заказы: 1080, Канал: "Прямой" }, { Месяц: "Июн", Выручка: 10.1, Заказы: 1460, Канал: "Партнёры" },
  { Месяц: "Июл", Выручка: 9.2, Заказы: 1350, Канал: "Прямой" }, { Месяц: "Авг", Выручка: 12.4, Заказы: 1842, Канал: "Поиск" },
];

const demoAnalysis: Analysis = {
  intent: "trend",
  confidence: "high",
  usedColumns: ["Месяц", "Выручка", "Заказы"],
  limitations: [],
  viewMode: "chart",
  title: "Картина бизнеса за 8 месяцев",
  summary: "Выручка растёт быстрее числа заказов — качество продаж улучшается.",
  metrics: [
    { label: "Выручка", value: "₽12,4 млн", change: "+18,2%", direction: "up" },
    { label: "Заказы", value: "1 842", change: "+12,5%", direction: "up" },
    { label: "Средний чек", value: "₽6 731", change: "+5,1%", direction: "up" },
    { label: "Строк в анализе", value: "8", change: "Демо", direction: "neutral" },
  ],
  charts: [{
    title: "Выручка по месяцам, млн ₽",
    type: "line",
    labels: demoRows.map((row) => String(row.Месяц)),
    datasets: [{ label: "Выручка, млн ₽", values: demoRows.map((row) => Number(row.Выручка)) }],
    xValues: [],
    reason: "Линейная диаграмма показывает динамику показателя во времени.",
  }],
  insights: [
    { title: "Рост ускорился в августе", description: "Выручка достигла максимума периода — 12,4 млн ₽. Это на 35% выше июля.", priority: "high" },
    { title: "Заказы растут устойчиво", description: "Объём заказов увеличился более чем вдвое относительно января.", priority: "medium" },
  ],
  followUps: ["Какие месяцы дали наибольший вклад в рост?", "Сравни эффективность каналов", "Где есть аномалии?"],
};

const demoDialogue: AgentMessage[] = [
  { id: "demo-user", role: "user", text: "Какие изменения и точки роста самые важные?" },
  { id: "demo-agent", role: "agent", text: demoAnalysis.summary },
];

function compact(value: number) {
  return new Intl.NumberFormat("ru-RU", { notation: Math.abs(value) >= 10_000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(value);
}

const intentLabels: Record<AnalysisIntent, string> = {
  overview: "Общий обзор", trend: "Динамика", comparison: "Сравнение", composition: "Структура",
  anomaly: "Аномалии", drivers: "Факторы", correlation: "Связи", distribution: "Распределение",
  forecast: "Прогноз", recommendation: "Рекомендации", data_quality: "Качество данных",
};

const confidenceLabels = { high: "Высокая уверенность", medium: "Средняя уверенность", low: "Предварительный вывод" } as const;

const chartColors = ["#59f6ff", "#00b9ff", "#ff9f43", "#7c6cff", "#28efb2", "#ff5f75"];

function ChartCanvas({ chart }: { chart: ChartSpec }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const draw = () => {
      const width = Math.max(canvas.clientWidth, 280);
      const height = 250;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = width * ratio;
      canvas.height = height * ratio;
      const context = canvas.getContext("2d");
      if (!context) return;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);
      context.font = "10px 'Exo 2', Arial";
      context.lineCap = "round";
      context.lineJoin = "round";

      if (chart.type === "donut") {
        const values = chart.datasets[0]?.values || [];
        const slices = values.map((value, index) => ({ value: Math.max(0, value), index })).filter((item) => item.value > 0);
        const total = slices.reduce((sum, item) => sum + item.value, 0) || 1;
        const centerX = width / 2;
        const centerY = 116;
        const radius = Math.min(88, width * 0.24);
        let angle = -Math.PI / 2;
        slices.forEach((slice) => {
          const next = angle + (slice.value / total) * Math.PI * 2;
          context.beginPath();
          context.arc(centerX, centerY, radius, angle, next);
          context.strokeStyle = chartColors[slice.index % chartColors.length];
          context.lineWidth = 34;
          context.stroke();
          angle = next;
        });
        context.fillStyle = "#eaffff";
        context.font = "400 20px 'Russo One', Arial";
        context.textAlign = "center";
        context.fillText(compact(total), centerX, centerY + 4);
        context.fillStyle = "#6f99a6";
        context.font = "10px 'Exo 2', Arial";
        context.fillText("итого", centerX, centerY + 22);
        return;
      }

      const left = 44;
      const right = 16;
      const top = 15;
      const bottom = 38;
      const plotWidth = width - left - right;
      const plotHeight = height - top - bottom;
      const allValues = chart.datasets.flatMap((dataset) => dataset.values).filter(Number.isFinite);
      const minimum = Math.min(0, ...allValues);
      const maximum = Math.max(0, ...allValues);
      const range = maximum - minimum || 1;
      const yFor = (value: number) => top + ((maximum - value) / range) * plotHeight;

      context.strokeStyle = "rgba(80, 224, 239, .15)";
      context.fillStyle = "#6f99a6";
      context.lineWidth = 1;
      context.textAlign = "right";
      for (let step = 0; step <= 4; step += 1) {
        const y = top + (plotHeight / 4) * step;
        const value = maximum - (range / 4) * step;
        context.beginPath(); context.moveTo(left, y); context.lineTo(width - right, y); context.stroke();
        context.fillText(compact(value), left - 7, y + 3);
      }

      if (chart.type === "scatter") {
        const xValues = chart.xValues.length ? chart.xValues : chart.datasets[0]?.values.map((_, index) => index + 1) || [];
        const minX = Math.min(...xValues, 0);
        const maxX = Math.max(...xValues, 1);
        const xRange = maxX - minX || 1;
        chart.datasets.forEach((dataset, datasetIndex) => {
          dataset.values.slice(0, xValues.length).forEach((value, index) => {
            const x = left + ((xValues[index] - minX) / xRange) * plotWidth;
            const y = yFor(value);
            context.beginPath(); context.arc(x, y, 4.5, 0, Math.PI * 2);
            context.fillStyle = chartColors[datasetIndex % chartColors.length]; context.fill();
          });
        });
        context.fillStyle = "#6f99a6";
        context.textAlign = "left"; context.fillText(compact(minX), left, height - 13);
        context.textAlign = "right"; context.fillText(compact(maxX), width - right, height - 13);
        return;
      }

      const count = Math.max(chart.labels.length, 1);
      const labelStep = Math.max(1, Math.ceil(count / 7));
      context.textAlign = "center";
      context.fillStyle = "#6f99a6";
      chart.labels.forEach((label, index) => {
        if (index % labelStep === 0 || index === count - 1) {
          const x = left + ((index + 0.5) / count) * plotWidth;
          context.fillText(String(label).slice(0, 12), x, height - 13);
        }
      });

      if (chart.type === "bar" || chart.type === "histogram") {
        const groupWidth = plotWidth / count;
        const gap = chart.type === "histogram" ? 1 : Math.max(3, groupWidth * 0.12);
        const seriesCount = Math.max(chart.datasets.length, 1);
        const barWidth = Math.max(2, (groupWidth - gap * 2) / seriesCount);
        const zeroY = yFor(0);
        chart.datasets.forEach((dataset, datasetIndex) => {
          dataset.values.slice(0, count).forEach((value, index) => {
            const x = left + index * groupWidth + gap + datasetIndex * barWidth;
            const valueY = yFor(value);
            context.fillStyle = chartColors[datasetIndex % chartColors.length];
            context.shadowColor = chartColors[datasetIndex % chartColors.length];
            context.shadowBlur = 8;
            context.fillRect(x, Math.min(valueY, zeroY), Math.max(1, barWidth - 2), Math.max(1, Math.abs(zeroY - valueY)));
            context.shadowBlur = 0;
          });
        });
        return;
      }

      const xFor = (index: number) => left + (count === 1 ? plotWidth / 2 : (index / (count - 1)) * plotWidth);
      chart.datasets.forEach((dataset, datasetIndex) => {
        const values = dataset.values.slice(0, count);
        if (!values.length) return;
        const color = chartColors[datasetIndex % chartColors.length];
        if (chart.type === "area") {
          context.beginPath();
          context.moveTo(xFor(0), yFor(0));
          values.forEach((value, index) => context.lineTo(xFor(index), yFor(value)));
          context.lineTo(xFor(values.length - 1), yFor(0));
          context.closePath();
          context.globalAlpha = 0.18; context.fillStyle = color; context.fill(); context.globalAlpha = 1;
        }
        context.beginPath();
        values.forEach((value, index) => index === 0 ? context.moveTo(xFor(index), yFor(value)) : context.lineTo(xFor(index), yFor(value)));
        context.strokeStyle = color; context.lineWidth = 2.5; context.shadowColor = color; context.shadowBlur = 10; context.stroke(); context.shadowBlur = 0;
        values.forEach((value, index) => {
          context.beginPath(); context.arc(xFor(index), yFor(value), 3.2, 0, Math.PI * 2);
          context.fillStyle = color; context.fill();
        });
      });
    };

    draw();
    document.fonts?.ready.then(draw);
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [chart]);

  const legend = chart.type === "donut"
    ? chart.labels.map((label, index) => ({ label, value: chart.datasets[0]?.values[index], color: chartColors[index % chartColors.length] }))
    : chart.datasets.map((dataset, index) => ({ label: dataset.label, value: undefined, color: chartColors[index % chartColors.length] }));

  return <div className="chart-canvas-wrap"><canvas ref={canvasRef} role="img" aria-label={chart.title} /><div className="chart-legend">{legend.map((item) => <span key={item.label}><i style={{ background: item.color }} />{item.label}{item.value !== undefined ? ` · ${compact(item.value)}` : ""}</span>)}</div></div>;
}

function localAnalysis(rows: DataRow[], name: string): Analysis {
  const columns = Object.keys(rows[0] || {});
  const numeric = columns.filter((column) => rows.filter((row) => typeof row[column] === "number").length >= Math.max(2, rows.length * 0.5));
  const categorical = columns.find((column) => !numeric.includes(column)) || columns[0];
  const measure = numeric[0];
  const values = measure ? rows.map((row) => Number(row[measure])).filter(Number.isFinite) : [];
  const total = values.reduce((sum, value) => sum + value, 0);
  const average = values.length ? total / values.length : 0;
  const chartRows = rows.slice(0, 12);
  return {
    intent: "overview",
    confidence: rows.length >= 10 ? "high" : "medium",
    usedColumns: [categorical, ...numeric.slice(0, 3)].filter(Boolean),
    limitations: numeric.length ? [] : ["В таблице не найдены числовые показатели для содержательной визуализации."],
    viewMode: numeric.length ? "chart" : "text",
    title: `Обзор данных · ${name}`,
    summary: `Загружено ${rows.length} строк и ${columns.length} колонок. Задайте вопрос — AI найдёт закономерности и подготовит выводы.`,
    metrics: [
      { label: "Строк", value: compact(rows.length), change: "Загружено", direction: "neutral" },
      { label: "Колонок", value: String(columns.length), change: `${numeric.length} числовых`, direction: "neutral" },
      { label: measure ? `Сумма · ${measure}` : "Заполненность", value: measure ? compact(total) : "100%", change: "По выборке", direction: "up" },
      { label: measure ? `Среднее · ${measure}` : "Источник", value: measure ? compact(average) : name, change: "Авторасчёт", direction: "neutral" },
    ],
    charts: numeric.length ? [{
      title: measure ? `${measure} по ${categorical}` : "Распределение строк",
      type: "bar",
      labels: chartRows.map((row, index) => String(row[categorical] ?? index + 1).slice(0, 14)),
      datasets: [{ label: measure || "Строки", values: measure ? chartRows.map((row) => Number(row[measure]) || 0) : chartRows.map((_, index) => index + 1) }],
      xValues: [],
      reason: "Столбцы подходят для первичного сравнения категорий.",
    }] : [],
    insights: [{ title: "Данные готовы к анализу", description: `Metricon распознал ${numeric.length} числовых показателя. Уточните бизнес‑вопрос в поле выше.`, priority: "medium" }],
    followUps: ["Что изменилось сильнее всего?", "Найди аномалии и риски", "Сделай краткое резюме для руководителя"],
  };
}

function loadSheetJs() {
  if (window.XLSX) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-sheetjs]');
    if (existing) { existing.addEventListener("load", () => resolve(), { once: true }); return; }
    const script = document.createElement("script");
    script.dataset.sheetjs = "true";
    script.src = "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js";
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Не удалось загрузить модуль Excel"));
    document.head.appendChild(script);
  });
}

async function readApiResponse(response: Response) {
  const raw = await response.text();
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(`Сервис временно недоступен (код ${response.status || 500})`);
  }
}

export default function DataPilot() {
  const fileInput = useRef<HTMLInputElement>(null);
  const dialogueStream = useRef<HTMLDivElement>(null);
  const dialogueEnd = useRef<HTMLDivElement>(null);
  const [rows, setRows] = useState<DataRow[]>(demoRows);
  const [sourceName, setSourceName] = useState("Демо-продажи");
  const [analysis, setAnalysis] = useState<Analysis>(demoAnalysis);
  const [question, setQuestion] = useState("Какие изменения и точки роста самые важные?");
  const [sourceId, setSourceId] = useState<string | null>(null);
  const [pendingTableDescription, setPendingTableDescription] = useState(false);
  const [sourceRowCount, setSourceRowCount] = useState(demoRows.length);
  const [modal, setModal] = useState<"source" | "sheets" | null>(null);
  const [sheetUrl, setSheetUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<"overview" | "data">("overview");
  const [displayMode, setDisplayMode] = useState<"chart" | "text">(demoAnalysis.viewMode);
  const [dialogue, setDialogue] = useState<AgentMessage[]>(demoDialogue);
  const [sqlCopied, setSqlCopied] = useState(false);
  const [syncTables, setSyncTables] = useState<SyncTable[]>([]);
  const [syncing, setSyncing] = useState(true);
  const [syncMessage, setSyncMessage] = useState("Проверяю Google Sheets…");
  const sessionId = useRef("");
  const columns = Object.keys(rows[0] || {}).slice(0, 8);
  const catalogSyncedCount = syncTables.filter((table) => table.synced).length;
  const catalogRowCount = syncTables.reduce((sum, table) => sum + table.rowCount, 0);
  const sqlReady = Boolean(sourceId || catalogSyncedCount);

  useEffect(() => {
    const storageKey = "metricon-chat-session-id";
    const existing = window.sessionStorage.getItem(storageKey);
    const next = existing || (crypto.randomUUID?.() || `metricon_${Date.now()}_${Math.random().toString(36).slice(2)}`);
    window.sessionStorage.setItem(storageKey, next);
    sessionId.current = next;
  }, []);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const viewport = dialogueStream.current;
      if (viewport) viewport.scrollTo({ top: viewport.scrollHeight, behavior: "smooth" });
      dialogueEnd.current?.scrollIntoView({ block: "nearest" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [dialogue, loading]);

  useEffect(() => {
    let active = true;
    const syncCatalog = async () => {
      let failed = 0;
      let firstFailure = "";
      try {
        const statusResponse = await fetch("/api/sync", { cache: "no-store" });
        const status = await readApiResponse(statusResponse);
        if (!statusResponse.ok) throw new Error(status.error || "Не удалось прочитать каталог");
        if (!active) return;
        setSyncTables(status.tables || []);

        let completed = 0;
        const queue: SyncTable[] = status.tables || [];
        for (let offset = 0; offset < queue.length; offset += 2) {
          const batch = queue.slice(offset, offset + 2);
          const results = await Promise.allSettled(batch.map(async (table) => {
            const response = await fetch("/api/sync", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ key: table.key }),
            });
            const result = await readApiResponse(response);
            if (!response.ok) throw new Error(result.error || `Не удалось обновить «${table.name}»`);
            return result;
          }));
          for (const result of results) {
            completed += 1;
            if (result.status === "fulfilled") {
              const synced = result.value;
              setSyncTables((current) => current.map((table) => table.key === synced.key
                ? { ...table, synced: true, rowCount: synced.source.rowCount, sourceId: synced.source.id }
                : table));
              if (synced.key === "clients" && synced.rows?.length) {
                const preview = localAnalysis(synced.rows, synced.name);
                setRows(synced.rows);
                setSourceName("Каталог игровых данных");
                setSourceId(synced.source.id);
                setSourceRowCount(synced.source.rowCount);
                setAnalysis(preview);
                setDisplayMode(preview.viewMode);
              }
            } else {
              failed += 1;
              if (!firstFailure) firstFailure = result.reason instanceof Error ? result.reason.message : "Неизвестная ошибка синхронизации";
            }
          }
          if (!active) return;
          setSyncMessage(`Синхронизировано ${completed} из ${queue.length}`);
        }
        if (!active) return;
        if (failed) {
          setError(`${failed} из ${queue.length} таблиц не обновлены. ${firstFailure}`);
          setDialogue([{ id: "catalog-partial", role: "agent", text: `Синхронизация завершена частично: обновлено ${queue.length - failed} из ${queue.length} таблиц.` }]);
        } else {
          setDialogue([{ id: "catalog-synced", role: "agent", text: "Каталог игровых данных синхронизирован с Google Sheets. Я могу объединять таблицы и показывать сформированный SQL." }]);
        }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "Не удалось синхронизировать каталог");
      } finally {
        if (active) { setSyncing(false); setSyncMessage(failed ? "Синхронизация частичная" : "Каталог обновлён"); }
      }
    };
    syncCatalog();
    return () => { active = false; };
  }, []);

  const acceptRows = (nextRows: DataRow[], name: string, database?: {
    id: string;
    rowCount: number;
    requiresDescription?: boolean;
    businessGroups?: Array<{ id: string; name: string }>;
  }) => {
    if (!nextRows.length) throw new Error("Файл не содержит строк с данными");
    const limited = nextRows.slice(0, 5000);
    const preview = localAnalysis(limited, name);
    setRows(limited); setSourceName(name); setAnalysis(preview); setDisplayMode(preview.viewMode);
    setSourceId(database?.id || null); setSourceRowCount(database?.rowCount || limited.length);
    setPendingTableDescription(Boolean(database?.requiresDescription));
    setDialogue([{ id: `source-${Date.now()}`, role: "agent", text: database
      ? database.requiresDescription
        ? `NEXUS обнаружил новую таблицу «${name}». Перед анализом опишите, что в ней содержится, что означает одна строка, ключевые поля и бизнес-группу: ${database.businessGroups?.map((group) => group.name).join(", ") || "укажите существующую или новую группу"}.`
        : `Источник «${name}» загружен в SQL-базу. Я буду анализировать его вместе с 11 таблицами каталога Metricon и смогу объединять данные по общим ключам.`
      : `Источник «${name}» готов к анализу. Для генерации исполняемого SQL подключите Google Sheets.` }]);
    if (database?.requiresDescription) setQuestion("");
    setSqlCopied(false);
    setModal(null); setTab("overview"); setError("");
  };

  const handleFile = async (file?: File) => {
    if (!file) return;
    setLoading(true); setError("");
    try {
      let parsedRows: DataRow[];
      if (file.name.toLowerCase().endsWith(".csv")) parsedRows = parseCsv(await file.text());
      else {
        await loadSheetJs();
        if (!window.XLSX) throw new Error("Модуль Excel недоступен");
        const workbook = window.XLSX.read(await file.arrayBuffer());
        const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
        parsedRows = window.XLSX.utils.sheet_to_json(firstSheet, { defval: null, raw: true });
      }
      const limitedRows = parsedRows.slice(0, 5000);
      if (!limitedRows.length) throw new Error("Файл не содержит строк с данными");
      const response = await fetch("/api/upload", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sourceName: file.name, rows: limitedRows }),
      });
      const result = await readApiResponse(response);
      if (!response.ok) throw new Error(result.error || "Не удалось сохранить файл в SQL-базе");
      acceptRows(limitedRows, result.sourceName, {
        id: result.sourceId,
        rowCount: result.rowCount,
        requiresDescription: result.requiresDescription,
        businessGroups: result.businessGroups,
      });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Не удалось прочитать файл"); }
    finally { setLoading(false); if (fileInput.current) fileInput.current.value = ""; }
  };

  const importSheet = async () => {
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/sheets", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url: sheetUrl }) });
      const result = await readApiResponse(response);
      if (!response.ok) throw new Error(result.error || "Не удалось загрузить таблицу");
      acceptRows(result.rows, result.sourceName, {
        id: result.sourceId,
        rowCount: result.rowCount,
        requiresDescription: result.requiresDescription,
        businessGroups: result.businessGroups,
      });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Не удалось загрузить таблицу"); }
    finally { setLoading(false); }
  };

  const runAnalysis = async (suggested?: string) => {
    const prompt = suggested || question;
    if (!prompt.trim()) return;
    const messageId = Date.now();
    setQuestion(prompt); setLoading(true); setError("");
    setSqlCopied(false);
    setDialogue((current) => [...current.slice(-7), { id: `user-${messageId}`, role: "user", text: prompt }]);
    try {
      const payload = sourceId ? { question: prompt, sessionId: sessionId.current, sourceId, registerTableDescription: pendingTableDescription } : { question: prompt, sessionId: sessionId.current, sourceName, rows };
      const response = await fetch("/api/analyze", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
      const result = await readApiResponse(response);
      if (!response.ok) throw new Error(result.error || "AI‑анализ недоступен");
      setAnalysis(result);
      if (result.tableDescriptionStatus === "saved") setPendingTableDescription(false);
      else if (result.tableDescriptionStatus === "required") setPendingTableDescription(true);
      setDisplayMode(result.viewMode === "chart" && result.charts?.length ? "chart" : "text");
      setDialogue((current) => [...current.slice(-7), { id: `agent-${messageId}`, role: "agent", text: result.summary }]);
      setTab("overview");
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Не удалось выполнить анализ";
      setError(message);
      setDialogue((current) => [...current.slice(-7), { id: `agent-error-${messageId}`, role: "agent", text: `Не удалось выполнить запрос: ${message}` }]);
    }
    finally { setLoading(false); }
  };

  const visibleSqlLogic = loading && sqlReady ? [
    { title: "Интерпретация вопроса", detail: "Определяю метрики, категории, период и ожидаемый вид ответа." },
    { title: "Сопоставление схемы", detail: "Связываю понятия с таблицами и колонками каталога." },
    { title: "Формирование SELECT", detail: "Выбираю JOIN, агрегацию, группировку, сортировку и ограничение результата." },
    { title: "Проверка безопасности", detail: "Проверяю доступ только к таблицам Metricon и отсутствие операций изменения данных." },
  ] : analysis.sqlLogic?.length ? analysis.sqlLogic : [{
    title: sqlReady ? "Ожидание вопроса" : "SQL-режим не подключён",
    detail: sqlReady
      ? "Введите вопрос в диалоге — здесь появятся проверяемые этапы построения запроса."
      : "Дождитесь автоматической синхронизации Google Sheets, чтобы агент мог формировать и выполнять SQL.",
  }];
  const sqlNotRequired = Boolean(analysis.responseKind && analysis.responseKind !== "data");
  const visibleSql = loading && sqlReady
    ? "-- Metricon формирует и проверяет новый SELECT-запрос…"
    : analysis.sqlQuery || (sqlNotRequired
      ? `-- SQL не требуется\n-- ${analysis.routingExplanation || "Агент отвечает в текстовом режиме"}`
      : "-- SQL появится здесь после вопроса к источнику Google Sheets");
  const agentModeLabel = loading
    ? "NEXUS → CIPHER? → NEXUS → PRISM"
    : sqlNotRequired
      ? "NEXUS → PRISM"
      : sqlReady ? "SQL подключён" : syncing ? "Синхронизация…" : "Нужен Google Sheets";
  const agentTrace = analysis.agentTrace || [
    { id: "nexus" as const, name: "NEXUS" as const, role: "Диалог, координация и передача", status: "completed" as const, output: "Готов принять вопрос, проверить каталог и передать PRISM единый пакет результата." },
    { id: "cipher" as const, name: "CIPHER" as const, role: "Логика и SQL", status: "skipped" as const, output: "Ожидает бриф NEXUS." },
    { id: "prism" as const, name: "PRISM" as const, role: "Диаграммы и инсайты", status: "skipped" as const, output: "Ожидает пакет NEXUS — с SQL-результатом или без него." },
  ];

  const copySql = async () => {
    if (!analysis.sqlQuery || loading) return;
    await navigator.clipboard.writeText(analysis.sqlQuery);
    setSqlCopied(true);
  };

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-wordmark" aria-label="Metricon">METRICON</span></div>
        <nav className="nav-list" aria-label="Основная навигация">
          <button className={`nav-item ${tab === "overview" ? "active" : ""}`} onClick={() => setTab("overview")}><span>⌁</span> Обзор</button>
          <button className={`nav-item ${tab === "data" ? "active" : ""}`} onClick={() => setTab("data")}><span>▦</span> Данные</button>
          <button className="nav-item" onClick={() => setModal("source")}><span>＋</span> Источник</button>
        </nav>
        <div className="source-mini"><small>КАТАЛОГ GOOGLE SHEETS</small><strong>{sourceName}</strong><span>{catalogSyncedCount}/{syncTables.length || 11} таблиц · {(catalogRowCount || sourceRowCount).toLocaleString("ru-RU")} строк</span><em className={syncing ? "syncing" : ""}>{syncMessage}</em></div>
        <div className="sidebar-foot"><span className="status-dot" /> D1 + MULTI-TABLE SQL · QWEN</div>
      </aside>

      <section className="workspace">
        <header className="topbar">
          <div><p className="eyebrow">METRICON // DATA GRID</p><h1>{tab === "overview" ? "Ваши данные — в фокусе" : "Просмотр данных"}</h1></div>
          <button className="primary-button" onClick={() => setModal("source")}>+ Добавить данные</button>
        </header>

        {tab === "overview" ? <>
          <section className="hero-card compact-hero">
            <div><p className="hero-kicker">СПРОСИТЕ ДАННЫЕ</p><h2>От таблицы<br />к ясному решению</h2><p>Задайте вопрос — Metricon сам выберет диаграмму или текстовый ответ.</p></div>
            <div className="prompt-card">
              <label htmlFor="question">{pendingTableDescription ? "Опишите новую таблицу" : "Что вы хотите узнать?"}</label>
              <textarea id="question" value={question} onChange={(event) => setQuestion(event.target.value)} placeholder={pendingTableDescription ? "Что означает одна строка, какие данные и ключи содержит таблица, к какой бизнес-группе относится?" : "Например: почему снизилась прибыль в июле?"} />
              <div><span>{(catalogRowCount || sourceRowCount).toLocaleString("ru-RU")} строк · {catalogSyncedCount || 1} таблиц</span><button onClick={() => runAnalysis()} disabled={loading}>{loading ? (pendingTableDescription ? "Сохраняю описание…" : sqlReady ? "Строю SQL…" : "Анализирую…") : pendingTableDescription ? "Сохранить описание →" : "Получить вывод →"}</button></div>
            </div>
          </section>

          {error && <div className="error-banner"><b>Не получилось:</b> {error}<button onClick={() => setError("")}>×</button></div>}

          <section className="agent-lab" aria-label="Команда агентов Metricon">
            <header className="agent-lab-head"><div><p className="eyebrow">MULTI-AGENT GRID</p><h2>Команда агентов Metricon</h2></div><span className={sqlReady || sqlNotRequired ? "lab-status connected" : "lab-status"}><i />{agentModeLabel}</span></header>
            <div className="agent-network" aria-label="Этапы обработки запроса">
              {agentTrace.map((agent, index) => <article className={`${agent.status} ${loading ? "processing" : ""}`} key={agent.id}><span>{String(index + 1).padStart(2, "0")}</span><div><small>{agent.role}</small><h3>{agent.name}</h3><p>{loading ? (index === 0 ? "Формирую бриф…" : index === 1 ? "Готовлю SQL…" : "Выбираю представление…") : agent.output}</p></div></article>)}
            </div>
            <div className="agent-lab-grid">
              <article className="agent-panel dialogue-panel">
                <div className="agent-panel-head"><span>01</span><div><small>NEXUS · LIVE COORDINATION</small><h3>Диалог, бриф и передача результата</h3></div></div>
                <div className="dialogue-stream" aria-live="polite" ref={dialogueStream}>
                  {dialogue.map((message) => <div className={`dialogue-message ${message.role}`} key={message.id}><b>{message.role === "user" ? "ВЫ" : "NEXUS"}</b><p>{message.text}</p></div>)}
                  {loading && <div className="dialogue-message agent processing"><b>NEXUS</b><p><span />Готовлю пакет для PRISM, при необходимости подключаю CIPHER…</p></div>}
                  <div ref={dialogueEnd} aria-hidden="true" />
                </div>
                <form className="dialogue-compose" onSubmit={(event) => { event.preventDefault(); runAnalysis(); }}>
                  <input aria-label="Сообщение SQL-агенту" value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="Спросите данные…" />
                  <button type="submit" disabled={loading || !question.trim()} aria-label="Отправить вопрос">→</button>
                </form>
              </article>

              <article className="agent-panel logic-panel">
                <div className="agent-panel-head"><span>02</span><div><small>CIPHER · QUERY PLAN</small><h3>Логика формирования SQL</h3></div></div>
                <ol className="logic-steps">
                  {visibleSqlLogic.map((step, index) => <li className={loading && sqlReady ? "active" : ""} key={`${step.title}-${index}`}><span>{String(index + 1).padStart(2, "0")}</span><div><b>{step.title}</b><p>{step.detail}</p></div></li>)}
                </ol>
              </article>

              <article className="agent-panel query-panel">
                <div className="agent-panel-head"><span>03</span><div><small>CIPHER · EXECUTABLE SQL</small><h3>Проверенный SQL-запрос</h3></div><button className="copy-sql" type="button" onClick={copySql} disabled={!analysis.sqlQuery || loading}>{sqlCopied ? "Скопировано" : "Копировать"}</button></div>
                <pre><code>{visibleSql}</code></pre>
                <footer><span>{analysis.sqlQuery ? "SELECT · ПРОВЕРЕН" : sqlNotRequired ? "SQL НЕ ТРЕБУЕТСЯ" : "ОЖИДАНИЕ"}</span><small>{analysis.sqlQuery ? `${analysis.resultRowCount ?? 0} строк в результате` : sqlNotRequired ? "Пакет NEXUS → PRISM" : "Запрос ещё не выполнялся"}</small></footer>
                {analysis.sqlExplanation && <p className="query-explanation">{analysis.sqlExplanation}</p>}
              </article>
            </div>
          </section>

          <article className={`answer-widget ${displayMode}`}>
            <header className="answer-widget-head">
              <div><p className="eyebrow">PRISM OUTPUT · {intentLabels[analysis.intent]} · {sourceName.toUpperCase()}</p><h2>{displayMode === "chart" ? (analysis.charts.length > 1 ? `${analysis.charts.length} диаграммы по запросу` : analysis.charts[0]?.title || analysis.title) : analysis.title}</h2></div>
              <div className="answer-controls"><span className={`confidence-pill ${analysis.confidence}`}>{confidenceLabels[analysis.confidence]}</span></div>
            </header>

            {displayMode === "chart" ? <div className="answer-layout">
              <div className="answer-chart-column">
                <div className={`charts-collection ${analysis.charts.length === 1 ? "single" : ""}`}>
                  {analysis.charts.map((chart, index) => <section className="chart-panel" key={`${chart.title}-${index}`}><div className="chart-panel-head"><div><small>{chart.type.toUpperCase()}</small><h3>{chart.title}</h3></div><span>{index + 1}/{analysis.charts.length}</span></div><ChartCanvas chart={chart} /><p className="chart-reason">{chart.reason}</p></section>)}
                </div>
              </div>
              <aside className="answer-side" aria-label="Текстовый ответ Metricon">
                <p className="eyebrow">ОТВЕТ METRICON</p>
                <p className="answer-summary">{analysis.summary}</p>
                <div className="text-insights">{analysis.insights.slice(0, 4).map((insight) => <section key={insight.title}><i className={insight.priority} /><div><h3>{insight.title}</h3><p>{insight.description}</p></div></section>)}</div>
                <div className="metric-line">{analysis.metrics.slice(0, 4).map((metric) => <span key={metric.label}><small>{metric.label}</small><b>{metric.value}</b></span>)}</div>
              </aside>
            </div> : <div className="text-answer">
              <p className="text-lead">{analysis.summary}</p>
              <div className="text-insights">{analysis.insights.slice(0, 12).map((insight) => <section key={insight.title}><i className={insight.priority} /><div><h3>{insight.title}</h3><p>{insight.description}</p></div></section>)}</div>
              <div className="metric-line">{analysis.metrics.slice(0, 4).map((metric) => <span key={metric.label}><small>{metric.label}</small><b>{metric.value}</b></span>)}</div>
            </div>}
            <footer className="analysis-audit"><span><b>Использованы поля:</b> {analysis.usedColumns.join(", ") || "не определены"}</span>{analysis.limitations.length > 0 && <div><b>Ограничения:</b><ul>{analysis.limitations.map((item) => <li key={item}>{item}</li>)}</ul></div>}</footer>
          </article>

          <section className="followups"><span>Продолжить анализ:</span>{analysis.followUps.map((item) => <button key={item} onClick={() => runAnalysis(item)}>{item}</button>)}</section>
        </> : <section className="data-view">
          <div className="data-view-head"><div><p className="eyebrow">{sourceName.toUpperCase()}</p><h2>Первые {Math.min(rows.length, 100)} строк</h2></div><button className="secondary-button" onClick={() => setModal("source")}>Заменить источник</button></div>
          <div className="table-wrap"><table><thead><tr>{columns.map((column) => <th key={column}>{column}</th>)}</tr></thead><tbody>{rows.slice(0, 100).map((row, index) => <tr key={index}>{columns.map((column) => <td key={column}>{String(row[column] ?? "—")}</td>)}</tr>)}</tbody></table></div>
        </section>}
      </section>

      <input ref={fileInput} hidden type="file" accept=".xlsx,.xls,.csv" onChange={(event) => handleFile(event.target.files?.[0])} />
      {modal && <dialog open className="modal-backdrop" aria-label="Добавить данные"><section className="modal">
        <button className="modal-close" onClick={() => setModal(null)}>×</button>
        {modal === "source" ? <><p className="eyebrow">НОВЫЙ ИСТОЧНИК</p><h2>Откуда взять данные?</h2><p className="modal-copy">Google Sheets, Excel и CSV сохраняются во внутренней SQL-базе и анализируются совместно с каталогом Metricon.</p><div className="modal-options">
          <button onClick={() => fileInput.current?.click()}><b>XLS</b><span><strong>Excel или CSV</strong><small>.xlsx, .xls, .csv · до 5 000 строк</small></span><i>→</i></button>
          <button onClick={() => { setModal("sheets"); setError(""); }}><b>GS</b><span><strong>Google Sheets → SQL</strong><small>Импорт во внутреннюю базу · до 5 000 строк</small></span><i>→</i></button>
        </div></> : <><p className="eyebrow">GOOGLE SHEETS</p><h2>Добавьте ссылку</h2><p className="modal-copy">Включите доступ «Все, у кого есть ссылка» — редактирование не требуется.</p><label className="url-field"><span>Ссылка на таблицу</span><input value={sheetUrl} onChange={(event) => setSheetUrl(event.target.value)} placeholder="https://docs.google.com/spreadsheets/d/…" /></label><button className="modal-submit" onClick={importSheet} disabled={loading || !sheetUrl}>{loading ? "Загружаю…" : "Импортировать таблицу"}</button><button className="text-button" onClick={() => setModal("source")}>← Назад к источникам</button></>}
        {error && <p className="modal-error">{error}</p>}
      </section></dialog>}
    </main>
  );
}
