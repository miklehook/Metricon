import { chartKnowledgeSources, chartSelectionKnowledge } from "../../../lib/chartKnowledge";
import { analysisIntents, analysisResponseKnowledge } from "../../../lib/analysisKnowledge";
import {
  executeSourceQuery,
  getStoredSource,
  logSourceQuery,
  sourceSchemaForPrompt,
} from "../../../lib/sheetDatabase";
import { validateReadOnlySql } from "../../../lib/sqlSafety";

export const runtime = "edge";

type AnalysisRequest = {
  question?: string;
  sourceName?: string;
  sourceId?: string;
  rows?: Array<Record<string, unknown>>;
};

type CompletionPayload = {
  choices?: Array<{ message?: { content?: string } }>;
  message?: string;
  error?: { message?: string };
};

type SqlLogicStep = {
  title: string;
  detail: string;
};

type SqlPlan = {
  sql: string;
  explanation: string;
  logicSteps: SqlLogicStep[];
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
  sqlQuery?: string;
  sqlExplanation?: string;
  sqlLogic?: SqlLogicStep[];
  resultRowCount?: number;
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

async function completeJson(apiKey: string, messages: Array<{ role: "system" | "user"; content: string }>, maxTokens: number) {
  const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      accept: "application/json",
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: process.env.GROQ_MODEL || "qwen/qwen3.6-27b",
      messages,
      response_format: { type: "json_object" },
      reasoning_effort: "none",
      temperature: 0.1,
      max_tokens: maxTokens,
      stream: false,
    }),
  });

  const payload = await readProviderJson(response);
  const content = payload.choices?.[0]?.message?.content;
  if (!content) throw new Error("Groq вернул пустой ответ");
  return JSON.parse(content) as unknown;
}

function isSqlPlan(value: unknown): value is { sql: string; explanation: string; logicSteps?: unknown } {
  if (!value || typeof value !== "object") return false;
  const plan = value as { sql?: unknown; explanation?: unknown; logicSteps?: unknown };
  return typeof plan.sql === "string" && typeof plan.explanation === "string";
}

function normalizeLogicSteps(value: unknown, explanation: string): SqlLogicStep[] {
  if (Array.isArray(value)) {
    const steps = value.filter((item): item is SqlLogicStep => Boolean(
      item && typeof item === "object"
      && typeof (item as Partial<SqlLogicStep>).title === "string"
      && typeof (item as Partial<SqlLogicStep>).detail === "string"
    )).slice(0, 6).map((item) => ({
      title: item.title.trim().slice(0, 48),
      detail: item.detail.trim().slice(0, 180),
    })).filter((item) => item.title && item.detail);
    if (steps.length >= 2) return steps;
  }
  return [
    { title: "Интерпретация", detail: explanation.slice(0, 180) },
    { title: "Проверка безопасности", detail: "Разрешён только один SELECT к активной таблице без операций изменения данных." },
    { title: "Ограничение результата", detail: "Результат запроса ограничен 250 строками перед аналитикой и визуализацией." },
  ];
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

async function createSqlPlan(apiKey: string, question: string, schema: string, tableName: string) {
  const systemPrompt = `Ты — SQL-агент Metricon для SQLite / Cloudflare D1. Преобразуй вопрос пользователя в один безопасный SELECT-запрос и верни только JSON без markdown.

Доступная схема:
${schema}

Правила:
1. Верни объект {"sql":"string","explanation":"string","logicSteps":[{"title":"string","detail":"string"}]}.
2. sql обязан начинаться с SELECT и обращаться только к таблице "${tableName}".
3. Запрещены WITH, JOIN, подзапросы к другим таблицам и любые операции изменения данных.
4. Используй только SQL-имена колонок из схемы. Исходные названия нужны для понимания вопроса.
5. Для REAL используй SUM, AVG, MIN, MAX и арифметику без лишнего CAST.
6. Для категорий и дат используй GROUP BY и ORDER BY, когда это нужно вопросу.
7. Добавляй понятные русские алиасы через AS "Название".
8. Не добавляй точку с запятой. Ограничивай детальные выборки LIMIT 250.
9. explanation кратко объясняет, что именно вычисляет запрос, на русском языке.
10. logicSteps содержит 3–6 коротких проверяемых этапов: как распознан вопрос, какие поля выбраны, какая агрегация/группировка/сортировка применена и как запрос ограничен. Не раскрывай скрытые рассуждения — только решения, которые можно проверить по SQL.
11. Не выдумывай отсутствующие поля.`;
  const result = await completeJson(apiKey, [
    { role: "system", content: systemPrompt },
    { role: "user", content: `Вопрос: ${question}` },
  ], 800);
  if (!isSqlPlan(result)) throw new Error("Агент вернул неполный SQL-план");
  return {
    sql: validateReadOnlySql(result.sql, tableName),
    explanation: result.explanation,
    logicSteps: normalizeLogicSteps(result.logicSteps, result.explanation),
  };
}

export async function POST(request: Request) {
  try {
    const body = await request.json() as AnalysisRequest;
    const question = body.question?.trim() || "Что самое важное в этих данных?";
    const apiKey = process.env.GROQ_API_KEY?.trim();
    if (!apiKey) return Response.json({ error: "Groq API key не настроен" }, { status: 503 });

    let rows: Array<Record<string, unknown>>;
    let sourceName = body.sourceName || "Таблица";
    let sourceColumns: string[] = [];
    let sqlPlan: SqlPlan | null = null;

    if (body.sourceId) {
      const source = await getStoredSource(body.sourceId);
      if (!source) return Response.json({ error: "Источник не найден во внутренней базе" }, { status: 404 });
      sourceName = source.name;
      sourceColumns = source.columns.map((column) => column.originalName);
      sqlPlan = await createSqlPlan(apiKey, question, sourceSchemaForPrompt(source), source.tableName);
      rows = await executeSourceQuery(source, sqlPlan.sql);
      await logSourceQuery({
        sourceId: source.id,
        question,
        sql: sqlPlan.sql,
        resultCount: rows.length,
      });
    } else {
      rows = body.rows?.slice(0, 250) || [];
      if (!rows.length) return Response.json({ error: "Сначала загрузите данные" }, { status: 400 });
      sourceColumns = Object.keys(rows[0] || {});
    }

    const columns = Object.keys(rows[0] || {});
    const systemPrompt = `Ты — агент Metricon и продуктовый аналитик. Используй обе базы знаний ниже как обязательные правила анализа и визуализации. Верни только валидный JSON-объект без markdown и не выдумывай факты.

${analysisResponseKnowledge}

${chartSelectionKnowledge}

Источники правил: ${chartKnowledgeSources.join("; ")}.

Строгая структура ответа: {"intent":"overview|trend|comparison|composition|anomaly|drivers|correlation|distribution|forecast|recommendation|data_quality","confidence":"high|medium|low","usedColumns":["string"],"limitations":["string"],"viewMode":"chart|text","title":"string","summary":"string","metrics":[{"label":"string","value":"string","change":"string","direction":"up|down|neutral"}],"charts":[{"title":"string","type":"bar|line|area|donut|scatter|histogram","labels":["string"],"datasets":[{"label":"string","values":[0]}],"xValues":[0],"reason":"string"}],"insights":[{"title":"string","description":"string","priority":"high|medium|low"}],"followUps":["string"]}.

Для scatter xValues обязателен и совпадает по длине с values; для остальных типов верни xValues=[]. labels и values каждой серии должны совпадать по длине. Если viewMode=chart, верни 1–3 charts; если содержательной диаграммы нет, выбери viewMode=text и charts=[]. Не более 4 metrics, 4 insights и 3 followUps. Все тексты на русском языке.`;
    const userPrompt = `Подготовь ответ и дашборд по результату выборки.
Источник: ${sourceName}
Вопрос: ${question}
Исходные поля: ${sourceColumns.join(", ")}
${sqlPlan ? `Выполненный SQL: ${sqlPlan.sql}\nНазначение SQL: ${sqlPlan.explanation}` : ""}
Колонки результата: ${columns.join(", ") || "результат пуст"}
Результат SQL / строки JSON: ${JSON.stringify(rows.slice(0, 250))}`;

    const result = await completeJson(apiKey, [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ], 2200);
    if (!isDashboardAnalysis(result)) throw new Error("Groq вернул неполную структуру дашборда");
    return Response.json({
      ...result,
      sqlQuery: sqlPlan?.sql,
      sqlExplanation: sqlPlan?.explanation,
      sqlLogic: sqlPlan?.logicSteps,
      resultRowCount: rows.length,
    });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Не удалось выполнить анализ" }, { status: 500 });
  }
}
