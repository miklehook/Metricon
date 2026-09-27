import { analysisIntents } from "../analysisKnowledge";
import { completeJson } from "./provider";
import type { DashboardAnalysis, NexusHandoff } from "./types";
import { runWithValidationRetry } from "./retry";

type PrismClarification = {
  needsClarification: true;
  clarificationQuestion: string;
  reason: string;
};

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

function isPrismClarification(value: unknown): value is PrismClarification {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<PrismClarification>;
  return item.needsClarification === true
    && typeof item.clarificationQuestion === "string"
    && item.clarificationQuestion.trim().length >= 5
    && typeof item.reason === "string";
}

function isPrismResponse(value: unknown): value is DashboardAnalysis | PrismClarification {
  return isDashboardAnalysis(value) || isPrismClarification(value);
}

function clarificationAnalysis(question: string, reason: string, attempts: number, contextMessageCount = 0): DashboardAnalysis {
  return {
    intent: "overview",
    confidence: "low",
    usedColumns: [],
    limitations: [reason],
    viewMode: "text",
    title: "Нужно уточнение",
    summary: question,
    metrics: [],
    charts: [],
    insights: [{ title: "Почему нужен дополнительный контекст", description: reason, priority: "medium" }],
    followUps: [question],
    responseKind: "data",
    routingExplanation: "PRISM не стал строить неподтверждённый вывод и запросил недостающую информацию.",
    needsClarification: true,
    clarificationQuestion: question,
    prismAttempts: attempts,
    prismRecovered: false,
    prismContextMessageCount: contextMessageCount,
  };
}

function hasNumericValue(rows: Array<Record<string, unknown>>) {
  return rows.some((row) => Object.values(row).some((value) => typeof value === "number" && Number.isFinite(value)));
}

const prismRules = `Правила ответа:
1. Используй только факты из пакета NEXUS. Не объясняй причины и причинность, если переданные данные их не доказывают.
2. Если результат пуст или неполон, снизь confidence и явно добавь ограничение.
3. Диаграмма нужна только по команде NEXUS. Время/динамика — line или area; сравнение категорий — bar; доли малого числа категорий — donut; связь двух чисел — scatter; распределение одного числа — histogram.
4. Не используй donut при множестве категорий и line без временной оси. Для одного числа и табличного списка верни текст.
5. В каждой диаграмме максимум 12 точек и 3 ряда. labels и values одинаковой длины; scatter требует числовые xValues, для остальных xValues=[].
6. Заголовок, summary и инсайты должны прямо отвечать на вопрос. Укажи размер полного результата, если он важен. Не делай прогноз без временного ряда.
7. Если данных недостаточно для достоверного ответа, не выдумывай показатели. Верни только {"needsClarification":true,"clarificationQuestion":"один конкретный вопрос пользователю","reason":"какой информации не хватает"}. Уточнение должно называть недостающую метрику, период, разрез или поле.`;

export function presentNexusDirectAnswer(handoff: NexusHandoff): DashboardAnalysis {
  if (handoff.mode !== "direct_answer" || !handoff.directAnswer) throw new Error("NEXUS не передал PRISM текстовый пакет");
  return {
    ...handoff.directAnswer,
    viewMode: "text",
    charts: [],
    routingExplanation: handoff.routingReason,
    resultRowCount: handoff.resultRowCount,
    sqlLogic: handoff.directAnswer.sqlLogic || [
      { title: "NEXUS · Ответ", detail: "NEXUS подготовил фактический текстовый результат без обращения к SQL." },
      { title: "NEXUS → PRISM", detail: "PRISM получил пакет и подготовил итоговый текстовый виджет." },
    ],
  };
}

export async function createPrismAnalysis(input: {
  apiKey: string;
  handoff: NexusHandoff;
  knowledge: string;
}) {
  const { rows, ...handoffContext } = input.handoff;
  const contextMessageCount = input.handoff.conversationHistory.length;
  if (!rows.length) {
    return clarificationAnalysis(
      "Уточните, по какому показателю и периоду нужно выполнить анализ — текущий результат не содержит строк.",
      "CIPHER или источник не вернул ни одной строки для выбранных условий.",
      0,
      contextMessageCount,
    );
  }
  if (input.handoff.presentation === "chart" && !hasNumericValue(rows)) {
    return clarificationAnalysis(
      "Какой числовой показатель нужно отобразить на диаграмме? В текущем результате есть только категориальные значения.",
      "Для диаграммы PRISM не получил ни одного числового значения.",
      0,
      contextMessageCount,
    );
  }
  const chartDirective = input.handoff.presentation === "chart"
    ? "NEXUS признал вопрос статистической задачей: выбери 1–3 действительно полезные диаграммы."
    : "Диаграмма не нужна: строго верни viewMode=text и charts=[].";
  const systemPrompt = `Ты — PRISM, агент визуализации и инсайтов Metricon. Ты получаешь единый пакет NEXUS. Он содержит результат CIPHER либо строки, переданные без SQL. Выбери представление, сформируй метрики и текстовый вывод. Верни только валидный JSON и не выдумывай факты.

${prismRules}

${input.knowledge}

История диалога в conversationHistory дана в хронологическом порядке и является обязательным контекстом. Учитывай все предыдущие вопросы и ответы при трактовке местоимений, сравнений, выбранных периодов, фильтров и формата ответа. Текущий question имеет приоритет. Не принимай прошлые предположения агента за факты, если они не подтверждены текущими строками данных.

Структура: {"intent":"overview|trend|comparison|composition|anomaly|drivers|correlation|distribution|forecast|recommendation|data_quality","confidence":"high|medium|low","usedColumns":["string"],"limitations":["string"],"viewMode":"chart|text","title":"string","summary":"string","metrics":[{"label":"string","value":"string","change":"string","direction":"up|down|neutral"}],"charts":[{"title":"string","type":"bar|line|area|donut|scatter|histogram","labels":["string"],"datasets":[{"label":"string","values":[0]}],"xValues":[0],"reason":"string"}],"insights":[{"title":"string","description":"string","priority":"high|medium|low"}],"followUps":["string"]}.

Для scatter xValues обязателен; для остальных xValues=[]. labels и values совпадают по длине. Не более 3 диаграмм, 4 метрик, 4 инсайтов и 3 продолжений. Все тексты на русском.
${chartDirective}`;
  const userPrompt = `Подготовь итоговый ответ по пакету NEXUS.
Контекст передачи: ${JSON.stringify(handoffContext)}
Компактная выборка (${rows.length} строк): ${JSON.stringify(rows)}`;
  const execution = await runWithValidationRetry<DashboardAnalysis | PrismClarification>(
    (attempt) => completeJson(input.apiKey, [
      { role: "system", content: systemPrompt },
      { role: "user", content: `${userPrompt}${attempt > 1 ? "\n\nЭто повторная попытка после ошибки структуры или вызова. Проверь полноту JSON и при нехватке фактов верни запрос уточнения." : ""}` },
    ], 1200, { model: process.env.GROQ_PRISM_MODEL || process.env.GROQ_MODEL || "qwen/qwen3.8-27b" }),
    isPrismResponse,
    2,
  );
  if (!execution.value) {
    return clarificationAnalysis(
      "Уточните ключевой показатель, период и желаемый разрез анализа — PRISM не смог надёжно подготовить ответ.",
      "PRISM дважды получил ошибку или некорректную структуру и остановился без выдумывания результата.",
      execution.attempts,
      contextMessageCount,
    );
  }
  if (isPrismClarification(execution.value)) {
    return clarificationAnalysis(execution.value.clarificationQuestion, execution.value.reason, execution.attempts, contextMessageCount);
  }
  const result = input.handoff.presentation === "chart" ? execution.value : { ...execution.value, viewMode: "text" as const, charts: [] };
  return { ...result, prismAttempts: execution.attempts, prismRecovered: execution.attempts > 1, prismContextMessageCount: contextMessageCount };
}
