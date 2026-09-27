import { metriconDataCatalog } from "../metriconDataCatalog";
import type { StoredSource } from "../sheetDatabase";
import { staticBusinessGroupKnowledge } from "../businessGroupKnowledge";
import type { TableKnowledgeDraft } from "../tableKnowledge";
import { completeJson } from "./provider";
import type { DashboardAnalysis, NexusHandoff, NexusMemoryContext, RequestRoute, SqlPlan } from "./types";

export function deterministicNexusRoute(question: string) {
  const normalized = question.toLowerCase().replace(/ё/g, "е");
  if (/что\s+(ты|он|агент|metricon)?\s*уме(ешь|ет)|что\s+умеет\s+(агент|metricon)|твои\s+возможности|как\s+ты\s+можешь\s+помочь|кто\s+ты|what\s+can\s+you\s+do/.test(normalized)) return "capabilities" as const;
  if (/какие\s+(?:таблиц[а-я]*|источник[а-я]*)\s+.*доступ|список\s+(?:таблиц[а-я]*|источник[а-я]*)|доступн[а-я]*\s+(?:таблиц[а-я]*|источник[а-я]*)|(?:таблиц[а-я]*|источник[а-я]*)\s+доступн[а-я]*|what\s+tables/.test(normalized)) return "catalog" as const;
  if (/что\s+(?:содерж[а-я]*|наход[а-я]*)\s+в\s+таблиц|какие\s+данн[а-я]*\s+(?:содерж[а-я]*|есть)|опиши\s+(?:таблиц[а-я]*|данн[а-я]*)|какие\s+(?:колонк[а-я]*|поля)|структур[а-я]*\s+таблиц/.test(normalized)) return "schema" as const;
  if (/что\s+(ты\s+)?запомнил|какие\s+знан[а-я]*|покажи\s+.*знан[а-я]*|база\s+знан[а-я]*/.test(normalized)) return "knowledge" as const;
  return null;
}

export function textAnalysis(input: {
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
    intent: "overview", confidence: input.confidence || "high", usedColumns: [], limitations: [], viewMode: "text",
    title: input.title, summary: input.summary, metrics: input.metrics || [], charts: [], insights: input.insights || [], followUps: input.followUps || [],
    responseKind: input.kind, routingExplanation: input.routing,
    sqlLogic: [
      { title: "NEXUS · Классификация", detail: input.routing },
      { title: "CIPHER · Решение", detail: "SQL для этого вопроса не требуется." },
      { title: "NEXUS → PRISM", detail: "NEXUS передаёт готовый текстовый пакет PRISM для отображения в итоговом виджете." },
    ],
  };
}

export function capabilitiesAnalysis(sourceCount: number) {
  return textAnalysis({
    title: "Команда агентов Metricon",
    summary: "NEXUS ведёт диалог и координирует поток: при необходимости передаёт бриф CIPHER, принимает результат SQL и направляет проверенный пакет PRISM. Без SQL NEXUS формирует пакет ответа самостоятельно.",
    kind: "capabilities", routing: "NEXUS распознал справочный вопрос о возможностях системы.",
    metrics: [
      { label: "NEXUS", value: "Диалог", change: "Бриф данных", direction: "neutral" },
      { label: "CIPHER", value: "SQL", change: "Только SELECT", direction: "neutral" },
      { label: "PRISM", value: "Визуализация", change: "График + инсайт", direction: "neutral" },
      { label: "Источников", value: String(sourceCount), change: "Каталог + загрузки", direction: "neutral" },
    ],
    insights: [
      { title: "NEXUS", description: "Отвечает на общие вопросы, знает каталог, формирует бриф и передаёт PRISM результат CIPHER либо собственный no-SQL ответ.", priority: "high" },
      { title: "CIPHER", description: "Выбирает таблицы и поля, строит JOIN и агрегаты, затем проверяет безопасность SQL.", priority: "high" },
      { title: "PRISM", description: "Получает пакет NEXUS, выбирает вид диаграммы или оформляет текстовый ответ в итоговом виджете.", priority: "high" },
    ],
    followUps: ["Какие таблицы тебе доступны?", "Как агенты взаимодействуют?", "Покажи пример SQL-анализа"],
  });
}

export function catalogAnalysis(sources: StoredSource[], includeColumns: boolean) {
  if (!sources.length) return textAnalysis({
    title: includeColumns ? "Данные в базе" : "Доступные таблицы",
    summary: "Внутренняя база пока пуста. Импортируйте Google Sheets или Excel, после чего NEXUS покажет их структуру.",
    kind: includeColumns ? "schema" : "catalog", routing: "NEXUS проверил каталог источников.", followUps: ["Что умеет команда агентов?"],
  });
  const catalogCount = sources.filter((source) => source.id.startsWith("catalog:")).length;
  const uploadedCount = sources.length - catalogCount;
  return textAnalysis({
    title: includeColumns ? "Данные в доступных таблицах" : "Доступные таблицы",
    summary: includeColumns
      ? `NEXUS нашёл ${sources.length} источников. Ниже перечислены их объём, поля и типы данных.`
      : `В базе ${catalogCount} из ${metriconDataCatalog.length} таблиц основного каталога${uploadedCount ? ` и ${uploadedCount} загруженных источников` : ""}. CIPHER может объединять их по client_id, session_id и game_launch_id.`,
    kind: includeColumns ? "schema" : "catalog", routing: "NEXUS распознал вопрос о составе внутренней базы.",
    metrics: [
      { label: "Источников", value: String(sources.length), change: "В D1", direction: "neutral" },
      { label: "Всего строк", value: sources.reduce((sum, source) => sum + source.rowCount, 0).toLocaleString("ru-RU"), change: "Во всех таблицах", direction: "neutral" },
    ],
    insights: sources.slice(0, 12).map((source) => ({
      title: source.name,
      description: includeColumns
        ? `${source.description ? `${source.description} · ` : ""}${source.rowCount.toLocaleString("ru-RU")} строк · ${source.columns.map((column) => `${column.originalName} (${column.type === "REAL" ? "число" : "текст"})`).join(", ")}`
        : `${source.entity ? `${source.entity} · ` : ""}${source.rowCount.toLocaleString("ru-RU")} строк · ${source.columns.length} колонок`,
      priority: "medium" as const,
    })),
    followUps: sources.slice(0, 3).map((source) => `Что можно узнать из таблицы «${source.name}»?`),
  });
}

function asRecord(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function stringList(value: unknown) {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean);
  if (typeof value === "string") return value.split(/[,;\n]/).map((item) => item.trim()).filter(Boolean);
  return [];
}

function inferSourceIds(question: string, sources: StoredSource[]) {
  const normalized = question.toLowerCase().replace(/ё/g, "е");
  const requestedSuffixes = new Set<string>();
  if (/заверш|пройден|очк|уров/.test(normalized)) requestedSuffixes.add("completed_games");
  if (/сесси|вход.*систем|систем.*вход/.test(normalized)) requestedSuffixes.add("sessions");
  if (/запуск.*игр|игр.*запуск|длительн.*игр|игр.*длительн/.test(normalized)) requestedSuffixes.add("game_launches");
  if (/лог|хронолог|статус.*сесси|сесси.*статус/.test(normalized)) requestedSuffixes.add("session_status_logs");
  if (/клиент|пользовател|регион|возраст|подпис/.test(normalized)) requestedSuffixes.add("clients");
  const gameSuffix = /светоцикл/.test(normalized) ? "lightcycles" : /диск/.test(normalized) ? "disc_wars" : /меч/.test(normalized) ? "sword_battle" : "";
  if (/недоступ|причин|блокир|бан/.test(normalized)) {
    if (gameSuffix) requestedSuffixes.add(`unavailable_${gameSuffix}`);
    else ["unavailable_lightcycles", "unavailable_disc_wars", "unavailable_sword_battle"].forEach((suffix) => requestedSuffixes.add(suffix));
  } else if (/доступ/.test(normalized)) {
    if (gameSuffix) requestedSuffixes.add(`access_${gameSuffix}`);
    else ["access_lightcycles", "access_disc_wars", "access_sword_battle"].forEach((suffix) => requestedSuffixes.add(suffix));
  }

  const byBusinessRule = sources.filter((source) => Array.from(requestedSuffixes).some((suffix) => source.id === suffix || source.id.endsWith(`:${suffix}`)));
  if (byBusinessRule.length) return byBusinessRule.slice(0, 6).map((source) => source.id);

  const tokens = normalized.split(/[^a-zа-я0-9_]+/).filter((token) => token.length >= 4);
  return sources.map((source) => ({
    source,
    score: tokens.reduce((score, token) => score + (`${source.name} ${source.entity || ""} ${source.description || ""}`.toLowerCase().replace(/ё/g, "е").includes(token) ? 1 : 0), 0),
  })).filter((item) => item.score > 0).sort((left, right) => right.score - left.score).slice(0, 4).map((item) => item.source.id);
}

function normalizeSourceIds(value: unknown, question: string, sources: StoredSource[]) {
  const normalizedIds = stringList(value).flatMap((requested) => {
    const source = sources.find((item) => item.id === requested || item.id.endsWith(`:${requested}`) || item.tableName === requested || item.name === requested);
    return source ? [source.id] : [];
  });
  return Array.from(new Set(normalizedIds.length ? normalizedIds : inferSourceIds(question, sources))).slice(0, 6);
}

function normalizeNexusResult(value: unknown, question: string, sources: StoredSource[], fallbackColumns: string[], hasData: boolean, memory?: NexusMemoryContext | null): RequestRoute {
  const root = asRecord(value);
  const nested = root.route || root.searchBrief || root.search_brief ? root : asRecord(root.result || root.response);
  const brief = asRecord(nested.searchBrief || nested.search_brief || nested.brief);
  const normalizedQuestion = question.toLowerCase().replace(/ё/g, "е");
  const looksGeneral = /^(привет|здравств|добрый\s+(день|вечер|утро)|спасибо|кто\s+ты|как\s+дела)\b/.test(normalizedQuestion)
    || /что\s+такое\s+(sql|диаграмм|аналитик)/.test(normalizedQuestion);
  const route = nested.route === "general" || nested.route === "data"
    ? nested.route
    : hasData && !looksGeneral ? "data" : "general";
  const requestedVisualization = nested.visualization === "chart" || nested.visualization === "text" ? nested.visualization : null;
  const visualization = requestedVisualization || (/график|диаграм|динамик|тренд|сравн|распредел|корреляц|аномал/.test(normalizedQuestion) ? "chart" : "text");
  const availableFields = new Set([...fallbackColumns, ...sources.flatMap((source) => source.columns.map((column) => column.originalName))]);
  const candidateFields = stringList(brief.candidateFields || brief.candidate_fields).filter((field) => availableFields.has(field)).slice(0, 20);
  const objective = typeof brief.objective === "string" && brief.objective.trim() ? brief.objective.trim() : question;
  const resolvedQuestion = typeof nested.resolvedQuestion === "string" && nested.resolvedQuestion.trim()
    ? nested.resolvedQuestion.trim()
    : typeof nested.resolved_question === "string" && nested.resolved_question.trim()
      ? nested.resolved_question.trim()
      : memory?.lastQuestion ? `${memory.lastQuestion}. Уточнение пользователя: ${question}` : question;
  const presentationOnlyFollowUp = Boolean(memory?.lastRows.length)
    && /(?:^|\s)(?:а\s+теперь|теперь|это|тот\s+же|предыдущ)/.test(normalizedQuestion)
    && /(кольцев|столбчат|линейн|график|диаграм|текст|таблиц|без\s+график)/.test(normalizedQuestion);
  const modelRequestedReuse = nested.reusePreviousResult === true || nested.reuse_previous_result === true;
  const reusePreviousResult = route === "data" && Boolean(memory?.lastRows.length) && (modelRequestedReuse || presentationOnlyFollowUp);
  const reuseReason = typeof nested.reuseReason === "string" && nested.reuseReason.trim()
    ? nested.reuseReason.trim()
    : typeof nested.reuse_reason === "string" && nested.reuse_reason.trim()
      ? nested.reuse_reason.trim()
      : reusePreviousResult ? "Уточнение можно выполнить по уже полученному результату без нового SQL." : "Для ответа требуется новый поиск по данным.";
  const reason = typeof nested.reason === "string" && nested.reason.trim()
    ? nested.reason.trim()
    : route === "data" ? "Вопрос требует поиска и расчёта по доступным данным." : "Вопрос не требует обращения к таблицам.";

  return {
    route,
    visualization: route === "data" ? visualization : "text",
    reason,
    resolvedQuestion,
    reusePreviousResult,
    reuseReason,
    searchBrief: {
      objective,
      metrics: stringList(brief.metrics).slice(0, 8),
      dimensions: stringList(brief.dimensions).slice(0, 8),
      filters: stringList(brief.filters).slice(0, 8),
      timeContext: typeof brief.timeContext === "string" ? brief.timeContext : typeof brief.time_context === "string" ? brief.time_context : "",
      candidateFields,
      candidateSourceIds: normalizeSourceIds(brief.candidateSourceIds || brief.candidate_source_ids, question, sources),
    },
  };
}

function compactHandoffRows(rows: Array<Record<string, unknown>>) {
  const columns = Object.keys(rows[0] || {}).slice(0, 12);
  return rows.slice(0, 40).map((row) => Object.fromEntries(columns.map((column) => {
    const value = row[column];
    return [column, typeof value === "string" ? value.slice(0, 180) : value];
  })));
}

function compactConversationHistory(messages: Array<{ role: "user" | "agent"; text: string }>) {
  const characterBudget = 14_000;
  const perMessageBudget = Math.max(40, Math.min(700, Math.floor(characterBudget / Math.max(messages.length, 1))));
  return messages.map((message) => ({
    role: message.role,
    text: message.text.trim().slice(0, perMessageBudget),
  }));
}

export function createNexusHandoff(input: {
  question: string;
  routePlan?: RequestRoute | null;
  sourceNames?: string[];
  rows?: Array<Record<string, unknown>>;
  resultRowCount?: number;
  sqlPlan?: SqlPlan | null;
  directAnswer?: DashboardAnalysis | null;
  routingReason?: string;
  conversationHistory?: Array<{ role: "user" | "agent"; text: string }>;
}): NexusHandoff {
  const compactRows = compactHandoffRows(input.rows || []);
  const direct = input.directAnswer;
  const mode = input.sqlPlan ? "cipher_result" : direct ? "direct_answer" : "provided_rows";
  return {
    mode,
    question: input.question,
    objective: input.routePlan?.searchBrief.objective || direct?.title || input.question,
    routingReason: input.routingReason || input.routePlan?.reason || direct?.routingExplanation || "NEXUS подготовил пакет для PRISM.",
    presentation: input.routePlan?.visualization || "text",
    sourceNames: (input.sourceNames || []).slice(0, 6),
    resultRowCount: input.resultRowCount ?? input.rows?.length ?? 0,
    columns: Object.keys(compactRows[0] || {}),
    rows: compactRows,
    conversationHistory: compactConversationHistory(input.conversationHistory || []),
    brief: input.routePlan?.searchBrief || null,
    cipher: input.sqlPlan || null,
    directAnswer: direct ? {
      intent: direct.intent,
      confidence: direct.confidence,
      usedColumns: direct.usedColumns,
      limitations: direct.limitations,
      title: direct.title,
      summary: direct.summary,
      metrics: direct.metrics,
      insights: direct.insights,
      followUps: direct.followUps,
      responseKind: direct.responseKind,
      routingExplanation: direct.routingExplanation,
      sqlLogic: direct.sqlLogic,
    } : null,
  };
}

export async function createTableKnowledgeDraft(input: {
  apiKey: string;
  answer: string;
  source: StoredSource;
  groups: Array<{ id: string; name: string; description: string }>;
}) {
  try {
    const result = await completeJson(input.apiKey, [{
      role: "system",
      content: `Ты — NEXUS, регистратор новых таблиц Metricon. На основании ответа пользователя определи содержание таблицы и её бизнес-группу. Верни только JSON:
{"needsClarification":false,"clarification":"","groupId":"existing_id_or_new_slug","groupName":"string","isNewGroup":false,"groupDescription":"string","tableDescription":"string","grain":"что означает одна строка","businessKeys":["column"]}.

Существующие группы: ${JSON.stringify(input.groups)}.
Таблица: ${input.source.name}. Колонки: ${input.source.columns.map((column) => column.originalName).join(", ")}.

Правила:
- Если таблица относится к существующей группе, используй её точный groupId и isNewGroup=false.
- Новую группу создавай только когда содержание не относится ни к одной существующей бизнес-сущности; тогда isNewGroup=true, укажи понятные groupName и groupDescription.
- Не выдумывай бизнес-смысл, которого нет в ответе пользователя. Если нельзя понять содержание, гранулярность или группу, верни needsClarification=true и один конкретный вопрос в clarification.
- businessKeys содержит только реально существующие колонки.

Системные описания существующих групп:
${staticBusinessGroupKnowledge}`,
    }, { role: "user", content: input.answer }], 650, { model: process.env.GROQ_NEXUS_MODEL || "openai/gpt-oss-20b" }) as Record<string, unknown>;
    if (result.needsClarification === true) {
      return { draft: null, clarification: typeof result.clarification === "string" && result.clarification.trim() ? result.clarification.trim() : "Опишите, что означает одна строка таблицы и к какой бизнес-группе она относится." };
    }
    const availableColumns = new Set(input.source.columns.map((column) => column.originalName));
    const draft: TableKnowledgeDraft = {
      groupId: typeof result.groupId === "string" ? result.groupId.trim() : "",
      groupName: typeof result.groupName === "string" ? result.groupName.trim() : "",
      isNewGroup: result.isNewGroup === true,
      groupDescription: typeof result.groupDescription === "string" ? result.groupDescription.trim() : "",
      tableDescription: typeof result.tableDescription === "string" ? result.tableDescription.trim() : "",
      grain: typeof result.grain === "string" ? result.grain.trim() : "",
      businessKeys: stringList(result.businessKeys).filter((key) => availableColumns.has(key)),
    };
    if (!draft.groupName || !draft.tableDescription || !draft.grain || (!draft.groupId && !draft.isNewGroup)) {
      return { draft: null, clarification: "Укажите бизнес-группу, назначение таблицы и что означает одна её строка." };
    }
    return { draft, clarification: "" };
  } catch {
    return { draft: null, clarification: "Не удалось однозначно зарегистрировать таблицу. Укажите её бизнес-группу, назначение, гранулярность строки и ключевые поля." };
  }
}

export async function createNexusBrief(apiKey: string, question: string, sources: StoredSource[], fallbackColumns: string[], hasData: boolean, runtimeBusinessKnowledge = "", memory?: NexusMemoryContext | null) {
  const sourceCatalog = sources.map((source) => ({
    id: source.id,
    name: source.name,
    entity: source.entity || "",
    rowCount: source.rowCount,
    fields: source.columns.map((column) => column.originalName),
  }));
  let result: unknown = {};
  const memoryContext = memory ? {
    recentMessages: memory.recentMessages.slice(-8),
    lastQuestion: memory.lastQuestion,
    lastAnswerSummary: memory.lastAnswerSummary,
    lastSourceIds: memory.lastSourceIds,
    cachedResultRowCount: memory.lastResultRowCount,
    cachedColumns: Object.keys(memory.lastRows[0] || {}),
    lastSql: memory.lastSql,
  } : null;
  try {
    result = await completeJson(apiKey, [{
      role: "system",
      content: `Ты — NEXUS, диалоговый координатор Metricon. Учитывай контекст текущей сессии, разрешай местоимения и короткие уточнения, затем реши, нужен ли новый поиск по данным. Верни только JSON:
{"route":"general|data","visualization":"chart|text","reason":"string","resolvedQuestion":"самодостаточный вопрос с учётом контекста","reusePreviousResult":false,"reuseReason":"string","searchBrief":{"objective":"string","metrics":["string"],"dimensions":["string"],"filters":["string"],"timeContext":"string","candidateFields":["string"],"candidateSourceIds":["string"]}}.

route=data только если нужны значения из таблиц. route=general для приветствий, объяснений, советов и простых вопросов.
visualization=chart только для конкретной статистической задачи: динамика, сравнение категорий, структура, распределение, корреляция или аномалии. Для одного числа, списка строк и справки используй text.
searchBrief передаёт CIPHER проверяемую постановку: цель, метрики, разрезы, фильтры, период, реально доступные поля и минимальный набор источников.
candidateSourceIds содержит точные id только нужных таблиц из каталога (обычно 1–3, максимум 6). Не добавляй таблицы «на всякий случай».
resolvedQuestion всегда должен быть понятен без истории диалога: замени «это», «там», «так же», «за тот же период» конкретными сущностями предыдущего вопроса.
reusePreviousResult=true только если ответ можно полностью построить из колонок уже сохранённого результата: например, пользователь просит другую диаграмму, текстовое резюме, сортировку или фокус на уже присутствующей категории. В таком случае CIPHER и новый SQL не нужны.
reusePreviousResult=false, если пользователь просит новую метрику, разрез, период, фильтр или детализацию, которых нет в cachedColumns. Тогда сформируй новый бриф и сохрани релевантные прошлые источники в candidateSourceIds.
Выбирай источники по следующему системному описанию бизнес-групп и гранулярности:
${staticBusinessGroupKnowledge}
${runtimeBusinessKnowledge ? `\nПользовательские описания новых таблиц и групп:\n${runtimeBusinessKnowledge}` : ""}

Данные подключены: ${hasData ? "да" : "нет"}.
Каталог источников: ${JSON.stringify(sourceCatalog)}
Поля строк без сохранённой схемы: ${fallbackColumns.join(", ") || "нет"}.`,
    }, { role: "user", content: `Контекст текущей сессии: ${JSON.stringify(memoryContext)}\n\nНовое сообщение пользователя: ${question}` }], 600, { model: process.env.GROQ_NEXUS_MODEL || "openai/gpt-oss-20b" });
  } catch {
    result = {};
  }
  return normalizeNexusResult(result, question, sources, fallbackColumns, hasData, memory);
}

export async function generalAnalysis(apiKey: string, question: string, routing: string, knowledge: string) {
  const result = await completeJson(apiKey, [{
    role: "system",
    content: `Ты — NEXUS, дружелюбный диалоговый агент Metricon. Ответь на простой общий вопрос кратко и полезно на русском языке. Не используй значения таблиц и не утверждай, что запускал CIPHER или SQL. Верни только JSON {"title":"string","answer":"string"}.\n\n${knowledge}`,
  }, { role: "user", content: question }], 400, { model: process.env.GROQ_NEXUS_MODEL || "openai/gpt-oss-20b" }) as { title?: unknown; answer?: unknown };
  if (typeof result.title !== "string" || typeof result.answer !== "string") throw new Error("NEXUS вернул неполный ответ");
  return textAnalysis({ title: result.title, summary: result.answer, kind: "general", routing, followUps: ["Что умеют агенты?", "Какие таблицы доступны?"] });
}
