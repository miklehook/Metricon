import { metriconDataCatalog } from "../metriconDataCatalog";
import type { StoredSource } from "../sheetDatabase";
import { completeJson } from "./provider";
import type { DashboardAnalysis, RequestRoute, SearchBrief } from "./types";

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
      { title: "Режим ответа", detail: "Для этого вопроса CIPHER и PRISM не требуются — NEXUS отвечает текстом." },
    ],
  };
}

export function capabilitiesAnalysis(sourceCount: number) {
  return textAnalysis({
    title: "Команда агентов Metricon",
    summary: "NEXUS ведёт диалог и готовит поисковый бриф, CIPHER преобразует его в безопасный SQL, а PRISM выбирает диаграмму и формирует итоговый инсайт.",
    kind: "capabilities", routing: "NEXUS распознал справочный вопрос о возможностях системы.",
    metrics: [
      { label: "NEXUS", value: "Диалог", change: "Бриф данных", direction: "neutral" },
      { label: "CIPHER", value: "SQL", change: "Только SELECT", direction: "neutral" },
      { label: "PRISM", value: "Визуализация", change: "График + инсайт", direction: "neutral" },
      { label: "Источников", value: String(sourceCount), change: "Каталог + загрузки", direction: "neutral" },
    ],
    insights: [
      { title: "NEXUS", description: "Отвечает на общие вопросы, знает каталог и превращает вопрос пользователя в структурированный бриф поиска.", priority: "high" },
      { title: "CIPHER", description: "Выбирает таблицы и поля, строит JOIN и агрегаты, затем проверяет безопасность SQL.", priority: "high" },
      { title: "PRISM", description: "Получает только результат SQL, выбирает вид диаграммы и пишет текстовый вывод.", priority: "high" },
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

function isStringArray(value: unknown): value is string[] { return Array.isArray(value) && value.every((item) => typeof item === "string"); }
function isSearchBrief(value: unknown): value is SearchBrief {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<SearchBrief>;
  return typeof item.objective === "string" && isStringArray(item.metrics) && isStringArray(item.dimensions)
    && isStringArray(item.filters) && typeof item.timeContext === "string" && isStringArray(item.candidateFields)
    && isStringArray(item.candidateSourceIds);
}
function isRequestRoute(value: unknown): value is RequestRoute {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<RequestRoute>;
  return (item.route === "general" || item.route === "data") && (item.visualization === "chart" || item.visualization === "text")
    && typeof item.reason === "string" && isSearchBrief(item.searchBrief);
}

export async function createNexusBrief(apiKey: string, question: string, sources: StoredSource[], fallbackColumns: string[], hasData: boolean) {
  const sourceCatalog = sources.map((source) => ({
    id: source.id,
    name: source.name,
    entity: source.entity || "",
    rowCount: source.rowCount,
    fields: source.columns.map((column) => column.originalName),
  }));
  const result = await completeJson(apiKey, [{
    role: "system",
    content: `Ты — NEXUS, диалоговый координатор Metricon. Определи, нужен ли поиск по данным, и подготовь точный бриф для SQL-агента CIPHER. Верни только JSON:
{"route":"general|data","visualization":"chart|text","reason":"string","searchBrief":{"objective":"string","metrics":["string"],"dimensions":["string"],"filters":["string"],"timeContext":"string","candidateFields":["string"],"candidateSourceIds":["string"]}}.

route=data только если нужны значения из таблиц. route=general для приветствий, объяснений, советов и простых вопросов.
visualization=chart только для конкретной статистической задачи: динамика, сравнение категорий, структура, распределение, корреляция или аномалии. Для одного числа, списка строк и справки используй text.
searchBrief передаёт CIPHER проверяемую постановку: цель, метрики, разрезы, фильтры, период, реально доступные поля и минимальный набор источников.
candidateSourceIds содержит точные id только нужных таблиц из каталога (обычно 1–3, максимум 6). Не добавляй таблицы «на всякий случай».
Данные подключены: ${hasData ? "да" : "нет"}.
Каталог источников: ${JSON.stringify(sourceCatalog)}
Поля строк без сохранённой схемы: ${fallbackColumns.join(", ") || "нет"}.`,
  }, { role: "user", content: question }], 450, { model: process.env.GROQ_NEXUS_MODEL || "openai/gpt-oss-20b" });
  if (!isRequestRoute(result)) throw new Error("NEXUS не смог сформировать поисковый бриф");
  return result;
}

export async function generalAnalysis(apiKey: string, question: string, routing: string, knowledge: string) {
  const result = await completeJson(apiKey, [{
    role: "system",
    content: `Ты — NEXUS, дружелюбный диалоговый агент Metricon. Ответь на простой общий вопрос кратко и полезно на русском языке. Не используй значения таблиц и не утверждай, что запускал CIPHER или SQL. Верни только JSON {"title":"string","answer":"string"}.\n\n${knowledge}`,
  }, { role: "user", content: question }], 400, { model: process.env.GROQ_NEXUS_MODEL || "openai/gpt-oss-20b" }) as { title?: unknown; answer?: unknown };
  if (typeof result.title !== "string" || typeof result.answer !== "string") throw new Error("NEXUS вернул неполный ответ");
  return textAnalysis({ title: result.title, summary: result.answer, kind: "general", routing, followUps: ["Что умеют агенты?", "Какие таблицы доступны?"] });
}
