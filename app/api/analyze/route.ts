import { chartKnowledgeSources, chartSelectionKnowledge } from "../../../lib/chartKnowledge";
import { analysisIntents, analysisResponseKnowledge } from "../../../lib/analysisKnowledge";
import {
  agentKnowledgePrompt,
  extractExplicitKnowledge,
  listAgentKnowledge,
  saveAgentKnowledge,
} from "../../../lib/agentKnowledge";
import { metriconDataCatalog, metriconRelationships } from "../../../lib/metriconDataCatalog";
import {
  catalogSchemaForPrompt,
  executeCatalogQuery,
  getStoredSource,
  listCatalogSources,
  listStoredSources,
  logSourceQuery,
  type StoredSource,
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

type RequestRoute = {
  route: "general" | "data";
  visualization: "chart" | "text";
  reason: string;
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
  responseKind?: "general" | "capabilities" | "catalog" | "schema" | "knowledge" | "learning" | "data";
  routingExplanation?: string;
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
  const requestOptions: RequestInit = {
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
  };

  let response = await fetch("https://api.groq.com/openai/v1/chat/completions", requestOptions);
  if (response.status === 429) {
    const rateLimitBody = await response.text();
    const secondsFromBody = Number(rateLimitBody.match(/try again in ([\d.]+)s/i)?.[1] || 0);
    const secondsFromHeader = Number(response.headers.get("retry-after") || 0);
    const waitMs = Math.min(15_000, Math.max(1_000, (secondsFromHeader || secondsFromBody || 2) * 1000 + 500));
    await new Promise((resolve) => setTimeout(resolve, waitMs));
    response = await fetch("https://api.groq.com/openai/v1/chat/completions", requestOptions);
  }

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

function exactJoinMapForPrompt(sources: StoredSource[]) {
  const keys = ["client_id", "session_id", "game_launch_id"];
  const lines = keys.flatMap((key) => {
    const references = sources.flatMap((source) => {
      const column = source.columns.find((item) => item.originalName === key);
      return column ? [`"${source.tableName}"."${column.sqlName}"`] : [];
    });
    return references.length > 1 ? [`- ${key}: ${references.join(" = ")}`] : [];
  });
  return lines.length ? lines.join("\n") : "- Общих бизнес-ключей между выбранными таблицами нет.";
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

function deterministicRoute(question: string) {
  const normalized = question.toLowerCase().replace(/ё/g, "е");
  if (/что\s+(ты|он|агент|metricon)?\s*уме(ешь|ет)|что\s+умеет\s+(агент|metricon)|твои\s+возможности|как\s+ты\s+можешь\s+помочь|кто\s+ты|what\s+can\s+you\s+do/.test(normalized)) return "capabilities" as const;
  if (/какие\s+(?:таблиц[а-я]*|источник[а-я]*)\s+.*доступ|список\s+(?:таблиц[а-я]*|источник[а-я]*)|доступн[а-я]*\s+(?:таблиц[а-я]*|источник[а-я]*)|(?:таблиц[а-я]*|источник[а-я]*)\s+доступн[а-я]*|what\s+tables/.test(normalized)) return "catalog" as const;
  if (/что\s+(?:содерж[а-я]*|наход[а-я]*)\s+в\s+таблиц|какие\s+данн[а-я]*\s+(?:содерж[а-я]*|есть)|опиши\s+(?:таблиц[а-я]*|данн[а-я]*)|какие\s+(?:колонк[а-я]*|поля)|структур[а-я]*\s+таблиц/.test(normalized)) return "schema" as const;
  if (/что\s+(ты\s+)?запомнил|какие\s+знан[а-я]*|покажи\s+.*знан[а-я]*|база\s+знан[а-я]*/.test(normalized)) return "knowledge" as const;
  return null;
}

function textAnalysis(input: {
  title: string;
  summary: string;
  kind: NonNullable<DashboardAnalysis["responseKind"]>;
  routing: string;
  metrics?: DashboardAnalysis["metrics"];
  insights?: DashboardAnalysis["insights"];
  followUps?: string[];
  confidence?: DashboardAnalysis["confidence"];
}): DashboardAnalysis {
  return {
    intent: "overview",
    confidence: input.confidence || "high",
    usedColumns: [],
    limitations: [],
    viewMode: "text",
    title: input.title,
    summary: input.summary,
    metrics: input.metrics || [],
    charts: [],
    insights: input.insights || [],
    followUps: input.followUps || [],
    responseKind: input.kind,
    routingExplanation: input.routing,
    sqlLogic: [
      { title: "Классификация вопроса", detail: input.routing },
      { title: "Режим ответа", detail: "Для этого вопроса SQL и диаграмма не требуются — агент отвечает текстом." },
    ],
  };
}

function capabilitiesAnalysis(sourceCount: number) {
  return textAnalysis({
    title: "Возможности Metricon",
    summary: "Я отвечаю на обычные вопросы, объясняю свои возможности, показываю доступные таблицы и их структуру, а по вопросам к данным формирую безопасный SQL и аналитический ответ.",
    kind: "capabilities",
    routing: "Распознан справочный вопрос о возможностях агента.",
    metrics: [
      { label: "SQL-доступ", value: "SELECT", change: "Только чтение", direction: "neutral" },
      { label: "Источников в базе", value: String(sourceCount), change: "Каталог + загрузки", direction: "neutral" },
      { label: "Формат ответа", value: "Текст / график", change: "По смыслу вопроса", direction: "neutral" },
    ],
    insights: [
      { title: "Общие вопросы", description: "Могу поддержать простой диалог и ответить на вопрос, не относящийся к загруженным данным.", priority: "medium" },
      { title: "Навигация по данным", description: "Перечислю доступные таблицы, количество строк, колонки и типы данных.", priority: "medium" },
      { title: "Аналитика через SQL", description: "Преобразую конкретный вопрос к данным в проверенный SELECT и покажу логику его построения.", priority: "high" },
      { title: "Диаграммы по необходимости", description: "Строю график только для конкретной статистической задачи: динамики, сравнения, структуры, распределения или связи показателей.", priority: "high" },
    ],
    followUps: ["Какие таблицы тебе доступны?", "Какие данные содержатся в таблицах?", "Как ты формируешь SQL?"],
  });
}

function catalogAnalysis(sources: StoredSource[], includeColumns: boolean) {
  if (!sources.length) return textAnalysis({
    title: includeColumns ? "Данные в базе" : "Доступные таблицы",
    summary: "Внутренняя база пока пуста. Импортируйте Google Sheets, после чего я покажу таблицу, её поля и смогу отвечать на вопросы к данным.",
    kind: includeColumns ? "schema" : "catalog",
    routing: includeColumns ? "Распознан вопрос о содержимом таблиц." : "Распознан вопрос о каталоге доступных таблиц.",
    followUps: ["Что ты умеешь?"],
  });

  const catalogCount = sources.filter((source) => source.id.startsWith("catalog:")).length;
  const uploadedCount = sources.length - catalogCount;
  return textAnalysis({
    title: includeColumns ? "Данные в доступных таблицах" : "Доступные таблицы",
    summary: includeColumns
      ? `В базе доступно ${sources.length} ${sources.length === 1 ? "таблица" : "таблицы"}. Ниже перечислены их объём, поля и типы данных.`
      : `Внутренняя база содержит ${catalogCount} из ${metriconDataCatalog.length} таблиц основного каталога${uploadedCount ? ` и ${uploadedCount} загруженных пользователем источников` : ""}: ${sources.map((source) => `«${source.name}»`).join(", ")}. Агент может объединять их по client_id, session_id и game_launch_id.`,
    kind: includeColumns ? "schema" : "catalog",
    routing: includeColumns ? "Распознан вопрос о содержимом таблиц." : "Распознан вопрос о каталоге доступных таблиц.",
    metrics: [
      { label: "Таблиц", value: String(sources.length), change: "В D1", direction: "neutral" },
      { label: "Всего строк", value: sources.reduce((sum, source) => sum + source.rowCount, 0).toLocaleString("ru-RU"), change: "Во всех таблицах", direction: "neutral" },
    ],
    insights: sources.slice(0, 12).map((source) => ({
      title: source.name,
      description: includeColumns
        ? `${source.description ? `${source.description} · ` : ""}${source.rowCount.toLocaleString("ru-RU")} строк · ${source.columns.map((column) => `${column.originalName} (${column.type === "REAL" ? "число" : "текст"})`).join(", ")}`
        : `${source.entity ? `${source.entity} · ` : ""}${source.rowCount.toLocaleString("ru-RU")} строк · ${source.columns.length} колонок · обновлено ${source.updatedAt.slice(0, 10)}`,
      priority: "medium" as const,
    })),
    followUps: sources.slice(0, 3).map((source) => `Что можно узнать из таблицы «${source.name}»?`),
  });
}

function isRequestRoute(value: unknown): value is RequestRoute {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<RequestRoute>;
  return (item.route === "general" || item.route === "data")
    && (item.visualization === "chart" || item.visualization === "text")
    && typeof item.reason === "string";
}

async function createRequestRoute(apiKey: string, question: string, columns: string[], hasData: boolean) {
  const result = await completeJson(apiKey, [{
    role: "system",
    content: `Ты — маршрутизатор Metricon. Верни только JSON {"route":"general|data","visualization":"chart|text","reason":"string"}.

route=data только если для ответа нужны значения из загруженной таблицы. route=general для приветствий, объяснений, советов и простых вопросов, не связанных с таблицей.
visualization=chart разрешена только для конкретного статистического вопроса, где график действительно передаёт несколько значений: динамика по времени, сравнение категорий, структура, распределение, корреляция или аномалии. Для одного числа, списка строк, общего обзора без конкретной метрики, справки и обычного диалога всегда visualization=text.
Данные подключены: ${hasData ? "да" : "нет"}. Доступные поля: ${columns.join(", ") || "нет"}.
reason — одно короткое проверяемое объяснение на русском языке.`,
  }, { role: "user", content: question }], 300);
  if (!isRequestRoute(result)) throw new Error("Агент не смог определить тип вопроса");
  return result;
}

async function generalAnalysis(apiKey: string, question: string, routing: string, knowledge: string) {
  const result = await completeJson(apiKey, [{
    role: "system",
    content: `Ты — Metricon, дружелюбный аналитический ассистент. Ответь на простой общий вопрос кратко и полезно на русском языке. Не используй данные таблиц и не утверждай, что выполнял SQL. Верни только JSON {"title":"string","answer":"string"}.\n\n${knowledge}`,
  }, { role: "user", content: question }], 500) as { title?: unknown; answer?: unknown };
  if (typeof result.title !== "string" || typeof result.answer !== "string") throw new Error("Агент вернул неполный текстовый ответ");
  return textAnalysis({
    title: result.title,
    summary: result.answer,
    kind: "general",
    routing,
    followUps: ["Что ты умеешь?", "Какие таблицы тебе доступны?"],
  });
}

async function createSqlPlan(apiKey: string, question: string, sources: StoredSource[], knowledge: string) {
  const tableNames = sources.map((source) => source.tableName);
  const systemPrompt = `Ты — SQL-агент Metricon для SQLite / Cloudflare D1. Преобразуй вопрос пользователя в один безопасный SELECT-запрос и верни только JSON без markdown.

Доступная схема:
${catalogSchemaForPrompt(sources)}

Бизнес-связи:
${metriconRelationships.map((rule) => `- ${rule}`).join("\n")}

Точная карта физических колонок для JOIN:
${exactJoinMapForPrompt(sources)}

${knowledge}

Правила:
1. Верни объект {"sql":"string","explanation":"string","logicSteps":[{"title":"string","detail":"string"}]}.
2. sql обязан начинаться с SELECT и обращаться только к этим физическим таблицам: ${tableNames.map((name) => `"${name}"`).join(", ")}.
3. JOIN между основной базой и загруженным Excel разрешён только по совпадающим client_id, session_id и game_launch_id согласно точной карте физических колонок. Если общего ключа нет, не выдумывай связь: сравни независимые агрегаты или явно укажи ограничение. WITH и любые операции изменения данных запрещены.
4. Используй только SQL-имена колонок из схемы. Исходные названия нужны для понимания вопроса.
5. Для REAL используй SUM, AVG, MIN, MAX и арифметику без лишнего CAST.
6. Для категорий и дат используй GROUP BY и ORDER BY, когда это нужно вопросу.
7. Добавляй понятные русские алиасы через AS "Название".
8. Не добавляй точку с запятой. Ограничивай детальные выборки LIMIT 250.
9. explanation кратко объясняет, что именно вычисляет запрос, на русском языке.
10. logicSteps содержит 3–6 коротких проверяемых этапов: как распознан вопрос, какие поля выбраны, какая агрегация/группировка/сортировка применена и как запрос ограничен. Не раскрывай скрытые рассуждения — только решения, которые можно проверить по SQL.
11. Не выдумывай отсутствующие поля. Для неоднозначного запроса выбирай минимальное достаточное число таблиц.`;
  const result = await completeJson(apiKey, [
    { role: "system", content: systemPrompt },
    { role: "user", content: `Вопрос: ${question}` },
  ], 800);
  if (!isSqlPlan(result)) throw new Error("Агент вернул неполный SQL-план");
  return {
    sql: validateReadOnlySql(result.sql, tableNames),
    explanation: result.explanation,
    logicSteps: normalizeLogicSteps(result.logicSteps, result.explanation),
  };
}

export async function POST(request: Request) {
  try {
    const body = await request.json() as AnalysisRequest;
    const question = body.question?.trim() || "Что самое важное в этих данных?";
    const learnedContent = extractExplicitKnowledge(question);
    if (learnedContent) {
      const saved = await saveAgentKnowledge(learnedContent, question);
      return Response.json(textAnalysis({
        title: "База знаний обновлена",
        summary: `Запомнил правило: ${saved.content}`,
        kind: "learning",
        routing: "Пользователь явно попросил сохранить новое правило. Оно записано в runtime-базу знаний и будет добавляться к следующим промптам агента.",
        metrics: [{ label: "Запись", value: `#${saved.id}`, change: "Активна", direction: "neutral" }],
        followUps: ["Покажи, какие знания ты запомнил", "Какие таблицы тебе доступны?"],
      }));
    }
    const [sources, catalogSources] = await Promise.all([listStoredSources(50), listCatalogSources()]);
    const knowledge = agentKnowledgePrompt(await listAgentKnowledge());
    const directRoute = deterministicRoute(question);
    if (directRoute === "capabilities") {
      return Response.json(capabilitiesAnalysis(sources.length));
    }
    if (directRoute === "catalog" || directRoute === "schema") {
      return Response.json(catalogAnalysis(sources, directRoute === "schema"));
    }
    if (directRoute === "knowledge") {
      const entries = await listAgentKnowledge();
      return Response.json(textAnalysis({
        title: "База знаний Metricon",
        summary: entries.length ? `Сохранено ${entries.length} пользовательских правил. Они применяются вместе с каталогом и правилами SQL.` : "Пользовательские правила пока не добавлены. Чтобы добавить правило, начните сообщение со слова «Запомни:». ",
        kind: "knowledge",
        routing: "Распознан вопрос о самообновляемой базе знаний.",
        insights: entries.slice(0, 12).map((entry) => ({ title: entry.topic, description: entry.content, priority: "medium" as const })),
        followUps: ["Запомни: активная сессия считается открытой, если ended_at пусто", "Какие таблицы тебе доступны?"],
      }));
    }

    let selectedSource: StoredSource | null = null;
    if (body.sourceId) {
      selectedSource = await getStoredSource(body.sourceId);
      if (!selectedSource) return Response.json({ error: "Источник не найден во внутренней базе" }, { status: 404 });
    }
    const querySources = selectedSource && !selectedSource.id.startsWith("catalog:")
      ? [selectedSource, ...catalogSources]
      : catalogSources.length
        ? catalogSources
        : selectedSource
          ? [selectedSource]
          : [];
    const sourceName = selectedSource && !selectedSource.id.startsWith("catalog:")
      ? `${selectedSource.name} + база Metricon · ${querySources.length} таблиц`
      : querySources.length > 1
        ? `Каталог Metricon · ${querySources.length} таблиц`
        : selectedSource?.name || body.sourceName || "Таблица";

    const sourceColumns = querySources.length
      ? Array.from(new Set(querySources.flatMap((source) => source.columns.map((column) => column.originalName))) )
      : Object.keys(body.rows?.[0] || {});
    const hasData = Boolean(querySources.length || body.rows?.length);
    const apiKey = process.env.GROQ_API_KEY?.trim();
    if (!apiKey) return Response.json({ error: "Groq API key не настроен" }, { status: 503 });

    const routePlan = await createRequestRoute(apiKey, question, sourceColumns, hasData);
    if (routePlan.route === "general") {
      return Response.json(await generalAnalysis(apiKey, question, routePlan.reason, knowledge));
    }

    let rows: Array<Record<string, unknown>>;
    let sqlPlan: SqlPlan | null = null;
    if (querySources.length) {
      sqlPlan = await createSqlPlan(apiKey, question, querySources, knowledge);
      rows = await executeCatalogQuery(querySources, sqlPlan.sql);
      await logSourceQuery({
        sourceId: querySources.length > 1 ? "catalog" : querySources[0].id,
        question,
        sql: sqlPlan.sql,
        resultCount: rows.length,
      });
    } else {
      rows = body.rows?.slice(0, 250) || [];
      if (!rows.length) return Response.json({ error: "Сначала загрузите данные" }, { status: 400 });
    }

    const columns = Object.keys(rows[0] || {});
    const chartDirective = routePlan.visualization === "chart"
      ? "Вопрос признан конкретной статистической задачей: выбери 1–3 действительно полезные диаграммы по правилам базы знаний."
      : "Диаграмма для этого вопроса не нужна: строго верни viewMode=text и charts=[].";
    const systemPrompt = `Ты — агент Metricon и продуктовый аналитик. Используй обе базы знаний ниже как обязательные правила анализа и визуализации. Верни только валидный JSON-объект без markdown и не выдумывай факты.

${analysisResponseKnowledge}

${chartSelectionKnowledge}

${knowledge}

Источники правил: ${chartKnowledgeSources.join("; ")}.

Строгая структура ответа: {"intent":"overview|trend|comparison|composition|anomaly|drivers|correlation|distribution|forecast|recommendation|data_quality","confidence":"high|medium|low","usedColumns":["string"],"limitations":["string"],"viewMode":"chart|text","title":"string","summary":"string","metrics":[{"label":"string","value":"string","change":"string","direction":"up|down|neutral"}],"charts":[{"title":"string","type":"bar|line|area|donut|scatter|histogram","labels":["string"],"datasets":[{"label":"string","values":[0]}],"xValues":[0],"reason":"string"}],"insights":[{"title":"string","description":"string","priority":"high|medium|low"}],"followUps":["string"]}.

Для scatter xValues обязателен и совпадает по длине с values; для остальных типов верни xValues=[]. labels и values каждой серии должны совпадать по длине. Если viewMode=chart, верни 1–3 charts; если содержательной диаграммы нет, выбери viewMode=text и charts=[]. Не более 4 metrics, 4 insights и 3 followUps. Все тексты на русском языке.

${chartDirective}`;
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
    const guardedResult: DashboardAnalysis = routePlan.visualization === "chart"
      ? result
      : { ...result, viewMode: "text", charts: [] };
    return Response.json({
      ...guardedResult,
      sqlQuery: sqlPlan?.sql,
      sqlExplanation: sqlPlan?.explanation,
      sqlLogic: sqlPlan?.logicSteps,
      resultRowCount: rows.length,
      responseKind: "data",
      routingExplanation: routePlan.reason,
    });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Не удалось выполнить анализ" }, { status: 500 });
  }
}
