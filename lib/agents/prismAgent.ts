import { analysisIntents } from "../analysisKnowledge";
import { completeJson } from "./provider";
import type { DashboardAnalysis, RequestRoute, SearchBrief, SqlPlan } from "./types";

function isDashboardAnalysis(value: unknown): value is DashboardAnalysis {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<DashboardAnalysis>;
  return analysisIntents.includes(item.intent as typeof analysisIntents[number])
    && (item.confidence === "high" || item.confidence === "medium" || item.confidence === "low")
    && Array.isArray(item.usedColumns) && Array.isArray(item.limitations) && (item.viewMode === "chart" || item.viewMode === "text")
    && typeof item.title === "string" && typeof item.summary === "string" && Array.isArray(item.metrics) && Array.isArray(item.insights) && Array.isArray(item.followUps)
    && Array.isArray(item.charts) && item.charts.length <= 3
    && item.charts.every((chart) => chart && typeof chart.title === "string" && ["bar", "line", "area", "donut", "scatter", "histogram"].includes(chart.type)
      && Array.isArray(chart.labels) && Array.isArray(chart.datasets) && chart.datasets.length <= 3
      && chart.datasets.every((dataset) => typeof dataset.label === "string" && Array.isArray(dataset.values))
      && Array.isArray(chart.xValues) && typeof chart.reason === "string");
}

function compactRows(rows: Array<Record<string, unknown>>) {
  const columns = Object.keys(rows[0] || {}).slice(0, 12);
  return rows.slice(0, 40).map((row) => Object.fromEntries(columns.map((column) => {
    const value = row[column];
    return [column, typeof value === "string" ? value.slice(0, 180) : value];
  })));
}

const prismRules = `Правила ответа:
1. Используй только факты из результата SQL. Не объясняй причины и причинность, если запрос их не доказывает.
2. Если результат пуст или неполон, снизь confidence и явно добавь ограничение.
3. Диаграмма нужна только по команде NEXUS. Время/динамика — line или area; сравнение категорий — bar; доли малого числа категорий — donut; связь двух чисел — scatter; распределение одного числа — histogram.
4. Не используй donut при множестве категорий и line без временной оси. Для одного числа и табличного списка верни текст.
5. В каждой диаграмме максимум 12 точек и 3 ряда. labels и values одинаковой длины; scatter требует числовые xValues, для остальных xValues=[].
6. Заголовок, summary и инсайты должны прямо отвечать на вопрос. Укажи размер полного результата, если он важен. Не делай прогноз без временного ряда.`;

export async function createPrismAnalysis(input: {
  apiKey: string;
  question: string;
  routePlan: RequestRoute;
  brief: SearchBrief;
  sourceName: string;
  rows: Array<Record<string, unknown>>;
  resultRowCount: number;
  sqlPlan: SqlPlan | null;
  knowledge: string;
}) {
  const compactedRows = compactRows(input.rows);
  const columns = Object.keys(compactedRows[0] || {});
  const chartDirective = input.routePlan.visualization === "chart"
    ? "NEXUS признал вопрос статистической задачей: выбери 1–3 действительно полезные диаграммы."
    : "Диаграмма не нужна: строго верни viewMode=text и charts=[].";
  const systemPrompt = `Ты — PRISM, агент визуализации и инсайтов Metricon. Ты получаешь только бриф NEXUS, проверенный план CIPHER и компактную выборку результата SQL. Выбери представление, сформируй метрики и текстовый вывод. Верни только валидный JSON и не выдумывай факты.

${prismRules}

${input.knowledge}

Структура: {"intent":"overview|trend|comparison|composition|anomaly|drivers|correlation|distribution|forecast|recommendation|data_quality","confidence":"high|medium|low","usedColumns":["string"],"limitations":["string"],"viewMode":"chart|text","title":"string","summary":"string","metrics":[{"label":"string","value":"string","change":"string","direction":"up|down|neutral"}],"charts":[{"title":"string","type":"bar|line|area|donut|scatter|histogram","labels":["string"],"datasets":[{"label":"string","values":[0]}],"xValues":[0],"reason":"string"}],"insights":[{"title":"string","description":"string","priority":"high|medium|low"}],"followUps":["string"]}.

Для scatter xValues обязателен; для остальных xValues=[]. labels и values совпадают по длине. Не более 3 диаграмм, 4 метрик, 4 инсайтов и 3 продолжений. Все тексты на русском.
${chartDirective}`;
  const userPrompt = `Подготовь ответ по результату SQL.
Источник: ${input.sourceName}
Вопрос: ${input.question}
Бриф NEXUS: ${JSON.stringify(input.brief)}
${input.sqlPlan ? `SQL CIPHER: ${input.sqlPlan.sql}\nНазначение SQL: ${input.sqlPlan.explanation}` : ""}
Колонки результата: ${columns.join(", ") || "результат пуст"}
Полный размер результата: ${input.resultRowCount} строк.
Компактная выборка для анализа (${compactedRows.length} строк): ${JSON.stringify(compactedRows)}`;
  const result = await completeJson(input.apiKey, [{ role: "system", content: systemPrompt }, { role: "user", content: userPrompt }], 1200, {
    model: process.env.GROQ_PRISM_MODEL || process.env.GROQ_MODEL || "qwen/qwen3.6-27b",
  });
  if (!isDashboardAnalysis(result)) throw new Error("PRISM вернул неполную структуру ответа");
  return input.routePlan.visualization === "chart" ? result : { ...result, viewMode: "text" as const, charts: [] };
}
