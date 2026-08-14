"use client";

import { useMemo, useRef, useState } from "react";
import { parseCsv, type DataRow } from "../lib/csv";

declare global {
  interface Window {
    XLSX?: {
      read(data: ArrayBuffer): { SheetNames: string[]; Sheets: Record<string, unknown> };
      utils: { sheet_to_json(sheet: unknown, options: Record<string, unknown>): DataRow[] };
    };
  }
}

type Analysis = {
  viewMode: "chart" | "text";
  title: string;
  summary: string;
  metrics: Array<{ label: string; value: string; change: string; direction: "up" | "down" | "neutral" }>;
  chart: { title: string; type: "bar" | "line"; labels: string[]; series: number[] };
  insights: Array<{ title: string; description: string; priority: "high" | "medium" | "low" }>;
  followUps: string[];
};

const demoRows: DataRow[] = [
  { Месяц: "Янв", Выручка: 5.1, Заказы: 762, Канал: "Поиск" }, { Месяц: "Фев", Выручка: 6.4, Заказы: 910, Канал: "Поиск" },
  { Месяц: "Мар", Выручка: 5.9, Заказы: 842, Канал: "Партнёры" }, { Месяц: "Апр", Выручка: 8.2, Заказы: 1160, Канал: "Поиск" },
  { Месяц: "Май", Выручка: 7.4, Заказы: 1080, Канал: "Прямой" }, { Месяц: "Июн", Выручка: 10.1, Заказы: 1460, Канал: "Партнёры" },
  { Месяц: "Июл", Выручка: 9.2, Заказы: 1350, Канал: "Прямой" }, { Месяц: "Авг", Выручка: 12.4, Заказы: 1842, Канал: "Поиск" },
];

const demoAnalysis: Analysis = {
  viewMode: "chart",
  title: "Картина бизнеса за 8 месяцев",
  summary: "Выручка растёт быстрее числа заказов — качество продаж улучшается.",
  metrics: [
    { label: "Выручка", value: "₽12,4 млн", change: "+18,2%", direction: "up" },
    { label: "Заказы", value: "1 842", change: "+12,5%", direction: "up" },
    { label: "Средний чек", value: "₽6 731", change: "+5,1%", direction: "up" },
    { label: "Строк в анализе", value: "8", change: "Демо", direction: "neutral" },
  ],
  chart: { title: "Выручка по месяцам, млн ₽", type: "bar", labels: demoRows.map((row) => String(row.Месяц)), series: demoRows.map((row) => Number(row.Выручка)) },
  insights: [
    { title: "Рост ускорился в августе", description: "Выручка достигла максимума периода — 12,4 млн ₽. Это на 35% выше июля.", priority: "high" },
    { title: "Заказы растут устойчиво", description: "Объём заказов увеличился более чем вдвое относительно января.", priority: "medium" },
  ],
  followUps: ["Какие месяцы дали наибольший вклад в рост?", "Сравни эффективность каналов", "Где есть аномалии?"],
};

function compact(value: number) {
  return new Intl.NumberFormat("ru-RU", { notation: Math.abs(value) >= 10_000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(value);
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
    viewMode: "chart",
    title: `Обзор данных · ${name}`,
    summary: `Загружено ${rows.length} строк и ${columns.length} колонок. Задайте вопрос — AI найдёт закономерности и подготовит выводы.`,
    metrics: [
      { label: "Строк", value: compact(rows.length), change: "Загружено", direction: "neutral" },
      { label: "Колонок", value: String(columns.length), change: `${numeric.length} числовых`, direction: "neutral" },
      { label: measure ? `Сумма · ${measure}` : "Заполненность", value: measure ? compact(total) : "100%", change: "По выборке", direction: "up" },
      { label: measure ? `Среднее · ${measure}` : "Источник", value: measure ? compact(average) : name, change: "Авторасчёт", direction: "neutral" },
    ],
    chart: {
      title: measure ? `${measure} по ${categorical}` : "Распределение строк",
      type: "bar",
      labels: chartRows.map((row, index) => String(row[categorical] ?? index + 1).slice(0, 14)),
      series: measure ? chartRows.map((row) => Number(row[measure]) || 0) : chartRows.map((_, index) => index + 1),
    },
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
  const [rows, setRows] = useState<DataRow[]>(demoRows);
  const [sourceName, setSourceName] = useState("Демо-продажи");
  const [analysis, setAnalysis] = useState<Analysis>(demoAnalysis);
  const [question, setQuestion] = useState("Какие изменения и точки роста самые важные?");
  const [modal, setModal] = useState<"source" | "sheets" | null>(null);
  const [sheetUrl, setSheetUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<"overview" | "data">("overview");
  const [displayMode, setDisplayMode] = useState<"chart" | "text">(demoAnalysis.viewMode);
  const maxValue = useMemo(() => Math.max(...analysis.chart.series.map((value) => Math.abs(value)), 1), [analysis]);
  const columns = Object.keys(rows[0] || {}).slice(0, 8);

  const acceptRows = (nextRows: DataRow[], name: string) => {
    if (!nextRows.length) throw new Error("Файл не содержит строк с данными");
    const limited = nextRows.slice(0, 5000);
    setRows(limited); setSourceName(name); setAnalysis(localAnalysis(limited, name)); setDisplayMode("chart");
    setModal(null); setTab("overview"); setError("");
  };

  const handleFile = async (file?: File) => {
    if (!file) return;
    setLoading(true); setError("");
    try {
      if (file.name.toLowerCase().endsWith(".csv")) acceptRows(parseCsv(await file.text()), file.name);
      else {
        await loadSheetJs();
        if (!window.XLSX) throw new Error("Модуль Excel недоступен");
        const workbook = window.XLSX.read(await file.arrayBuffer());
        const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
        acceptRows(window.XLSX.utils.sheet_to_json(firstSheet, { defval: null, raw: true }), file.name);
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Не удалось прочитать файл"); }
    finally { setLoading(false); if (fileInput.current) fileInput.current.value = ""; }
  };

  const importSheet = async () => {
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/sheets", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url: sheetUrl }) });
      const result = await readApiResponse(response);
      if (!response.ok) throw new Error(result.error || "Не удалось загрузить таблицу");
      acceptRows(result.rows, result.sourceName);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Не удалось загрузить таблицу"); }
    finally { setLoading(false); }
  };

  const runAnalysis = async (suggested?: string) => {
    const prompt = suggested || question;
    if (!prompt.trim()) return;
    setQuestion(prompt); setLoading(true); setError("");
    try {
      const response = await fetch("/api/analyze", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question: prompt, sourceName, rows }) });
      const result = await readApiResponse(response);
      if (!response.ok) throw new Error(result.error || "AI‑анализ недоступен");
      setAnalysis(result);
      setDisplayMode(result.viewMode === "text" ? "text" : "chart");
      setTab("overview");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Не удалось выполнить анализ"); }
    finally { setLoading(false); }
  };

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark">M</span><span>Metricon</span></div>
        <nav className="nav-list" aria-label="Основная навигация">
          <button className={`nav-item ${tab === "overview" ? "active" : ""}`} onClick={() => setTab("overview")}><span>⌁</span> Обзор</button>
          <button className={`nav-item ${tab === "data" ? "active" : ""}`} onClick={() => setTab("data")}><span>▦</span> Данные</button>
          <button className="nav-item" onClick={() => setModal("source")}><span>＋</span> Источник</button>
        </nav>
        <div className="source-mini"><small>ТЕКУЩИЙ ИСТОЧНИК</small><strong>{sourceName}</strong><span>{rows.length.toLocaleString("ru-RU")} строк</span></div>
        <div className="sidebar-foot"><span className="status-dot" /> Groq · Qwen</div>
      </aside>

      <section className="workspace">
        <header className="topbar">
          <div><p className="eyebrow">AI DATA WORKSPACE</p><h1>{tab === "overview" ? "Ваши данные — в фокусе" : "Просмотр данных"}</h1></div>
          <button className="primary-button" onClick={() => setModal("source")}>+ Добавить данные</button>
        </header>

        {tab === "overview" ? <>
          <section className="hero-card compact-hero">
            <div><p className="hero-kicker">СПРОСИТЕ ДАННЫЕ</p><h2>От таблицы<br />к ясному решению</h2><p>Задайте вопрос — Metricon сам выберет диаграмму или текстовый ответ.</p></div>
            <div className="prompt-card">
              <label htmlFor="question">Что вы хотите узнать?</label>
              <textarea id="question" value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="Например: почему снизилась прибыль в июле?" />
              <div><span>{rows.length.toLocaleString("ru-RU")} строк в контексте</span><button onClick={() => runAnalysis()} disabled={loading}>{loading ? "Анализирую…" : "Получить вывод →"}</button></div>
            </div>
          </section>

          {error && <div className="error-banner"><b>Не получилось:</b> {error}<button onClick={() => setError("")}>×</button></div>}

          <article className={`answer-widget ${displayMode}`}>
            <header className="answer-widget-head">
              <div><p className="eyebrow">✦ AI-ОТВЕТ · {sourceName.toUpperCase()}</p><h2>{displayMode === "chart" ? analysis.chart.title : analysis.title}</h2></div>
              <div className="answer-modes" role="group" aria-label="Формат ответа">
                <button className={displayMode === "chart" ? "active" : ""} onClick={() => setDisplayMode("chart")} aria-pressed={displayMode === "chart"}>Диаграмма</button>
                <button className={displayMode === "text" ? "active" : ""} onClick={() => setDisplayMode("text")} aria-pressed={displayMode === "text"}>Текст</button>
              </div>
            </header>

            {displayMode === "chart" ? <>
              <div className={`widget-bars ${analysis.chart.type === "line" ? "line-bars" : ""}`} aria-label={analysis.chart.title}>
                {analysis.chart.series.map((value, index) => <div className="bar-slot" key={`${analysis.chart.labels[index]}-${index}`}><div className="bar-value">{compact(value)}</div><div className="bar" style={{ height: `${Math.max(7, Math.abs(value) / maxValue * 84)}%` }} /><span>{analysis.chart.labels[index]}</span></div>)}
              </div>
              <p className="widget-caption">{analysis.summary}</p>
            </> : <div className="text-answer">
              <p className="text-lead">{analysis.summary}</p>
              <div className="text-insights">{analysis.insights.slice(0, 4).map((insight) => <section key={insight.title}><i className={insight.priority} /><div><h3>{insight.title}</h3><p>{insight.description}</p></div></section>)}</div>
              <div className="metric-line">{analysis.metrics.slice(0, 4).map((metric) => <span key={metric.label}><small>{metric.label}</small><b>{metric.value}</b></span>)}</div>
            </div>}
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
        {modal === "source" ? <><p className="eyebrow">НОВЫЙ ИСТОЧНИК</p><h2>Откуда взять данные?</h2><p className="modal-copy">Данные обрабатываются только для построения вашего дашборда.</p><div className="modal-options">
          <button onClick={() => fileInput.current?.click()}><b>XLS</b><span><strong>Excel или CSV</strong><small>.xlsx, .xls, .csv · до 5 000 строк</small></span><i>→</i></button>
          <button onClick={() => { setModal("sheets"); setError(""); }}><b>GS</b><span><strong>Google Sheets</strong><small>Публичная таблица или доступ по ссылке</small></span><i>→</i></button>
        </div></> : <><p className="eyebrow">GOOGLE SHEETS</p><h2>Добавьте ссылку</h2><p className="modal-copy">Включите доступ «Все, у кого есть ссылка» — редактирование не требуется.</p><label className="url-field"><span>Ссылка на таблицу</span><input value={sheetUrl} onChange={(event) => setSheetUrl(event.target.value)} placeholder="https://docs.google.com/spreadsheets/d/…" /></label><button className="modal-submit" onClick={importSheet} disabled={loading || !sheetUrl}>{loading ? "Загружаю…" : "Импортировать таблицу"}</button><button className="text-button" onClick={() => setModal("source")}>← Назад к источникам</button></>}
        {error && <p className="modal-error">{error}</p>}
      </section></dialog>}
    </main>
  );
}
