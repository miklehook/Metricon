import { chartKnowledgeSources, chartSelectionKnowledge } from "../../../lib/chartKnowledge";
import { analysisIntents, analysisResponseKnowledge } from "../../../lib/analysisKnowledge";

export const runtime = "edge";

type AnalysisRequest = {
  question?: string;
  sourceName?: string;
  rows?: Array<Record<string, unknown>>;
};

type CompletionPayload = {
  choices?: Array<{ message?: { content?: string } }>;
  message?: string;
  error?: { message?: string };
};

type DashboardAnalysis = {
  intent: typeof analysisIntents[number];
  confidence: "high" | "medium" | "low";
  usedColumns: string[];
  limitations: string[];
  viewMode: "chart" | "text";
  title: string;
  summary: string;
  metrics: Array<{ label: string; value: string; change: string; direction: "up" | "down" | "neutral" }>;
  charts: Array<{
    title: string;
    type: "bar" | "line" | "area" | "donut" | "scatter" | "histogram";
    labels: string[];
    datasets: Array<{ label: string; values: number[] }>;
    xValues: number[];
    reason: string;
  }>;
  insights: Array<{ title: string; description: string; priority: "high" | "medium" | "low" }>;
  followUps: string[];
};

function providerError(payload: CompletionPayload, fallback: string) {
  return payload.error?.message || payload.message || fallback;
}

async function readProviderJson(response: Response) {
  const raw = await response.text();
  let payload: CompletionPayload;
  try {
    payload = JSON.parse(raw) as CompletionPayload;
  } catch {
    const detail = raw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 160);
    throw new Error(detail || `Groq вернул некорректный ответ (${response.status || 502})`);
  }
  if (!response.ok) throw new Error(providerError(payload, `Groq вернул ошибку ${response.status}`));
  return payload;
}

function isDashboardAnalysis(value: unknown): value is DashboardAnalysis {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<DashboardAnalysis>;
  return analysisIntents.includes(item.intent as typeof analysisIntents[number])
    && (item.confidence === "high" || item.confidence === "medium" || item.confidence === "low")
    && Array.isArray(item.usedColumns) && Array.isArray(item.limitations)
    && (item.viewMode === "chart" || item.viewMode === "text")
    && typeof item.title === "string" && typeof item.summary === "string"
    && Array.isArray(item.metrics) && Array.isArray(item.insights) && Array.isArray(item.followUps)
    && Array.isArray(item.charts) && item.charts.length <= 3
    && item.charts.every((chart) => chart && typeof chart.title === "string"
      && ["bar", "line", "area", "donut", "scatter", "histogram"].includes(chart.type)
      && Array.isArray(chart.labels) && Array.isArray(chart.datasets) && chart.datasets.length <= 3
      && chart.datasets.every((dataset) => typeof dataset.label === "string" && Array.isArray(dataset.values))
      && Array.isArray(chart.xValues) && typeof chart.reason === "string");
}

export async function POST(request: Request) {
  try {
    const body = await request.json() as AnalysisRequest;
    const rows = body.rows?.slice(0, 250) || [];
    if (!rows.length) return Response.json({ error: "Сначала загрузите данные" }, { status: 400 });

    const apiKey = process.env.GROQ_API_KEY?.trim();
    if (!apiKey) return Response.json({ error: "Groq API key не настроен" }, { status: 503 });

    const columns = Object.keys(rows[0] || {});
    const systemPrompt = `Ты — агент Metricon и продуктовый аналитик. Используй обе базы знаний ниже как обязательные правила анализа и визуализации. Верни только валидный JSON-объект без markdown и не выдумывай факты.

${analysisResponseKnowledge}

${chartSelectionKnowledge}

Источники правил: ${chartKnowledgeSources.join("; ")}.

Строгая структура ответа: {"intent":"overview|trend|comparison|composition|anomaly|drivers|correlation|distribution|forecast|recommendation|data_quality","confidence":"high|medium|low","usedColumns":["string"],"limitations":["string"],"viewMode":"chart|text","title":"string","summary":"string","metrics":[{"label":"string","value":"string","change":"string","direction":"up|down|neutral"}],"charts":[{"title":"string","type":"bar|line|area|donut|scatter|histogram","labels":["string"],"datasets":[{"label":"string","values":[0]}],"xValues":[0],"reason":"string"}],"insights":[{"title":"string","description":"string","priority":"high|medium|low"}],"followUps":["string"]}.

Для scatter xValues обязателен и совпадает по длине с values; для остальных типов верни xValues=[]. labels и values каждой серии должны совпадать по длине. Если viewMode=chart, верни 1–3 charts; если содержательной диаграммы нет, выбери viewMode=text и charts=[]. Не более 4 metrics, 4 insights и 3 followUps. Все тексты на русском языке.`;
    const userPrompt = `Проанализируй таблицу и подготовь дашборд.\nИсточник: ${body.sourceName || "Таблица"}\nВопрос: ${body.question || "Что самое важное в этих данных?"}\nКолонки: ${columns.join(", ")}\nСтроки JSON: ${JSON.stringify(rows)}`;

    const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        accept: "application/json",
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: process.env.GROQ_MODEL || "qwen/qwen3.6-27b",
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        response_format: { type: "json_object" },
        reasoning_effort: "none",
        temperature: 0.2,
        max_tokens: 2200,
        stream: false,
      }),
    });

    const payload = await readProviderJson(response);
    const content = payload.choices?.[0]?.message?.content;
    if (!content) throw new Error("Groq вернул пустой ответ");
    const analysis = JSON.parse(content) as unknown;
    if (!isDashboardAnalysis(analysis)) throw new Error("Groq вернул неполную структуру дашборда");
    return Response.json(analysis);
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Не удалось выполнить анализ" }, { status: 500 });
  }
}
