import { agentKnowledgePrompt, extractExplicitKnowledge, listAgentKnowledge, saveAgentKnowledge } from "../../../lib/agentKnowledge";
import { createCipherSqlPlan } from "../../../lib/agents/cipherAgent";
import { capabilitiesAnalysis, catalogAnalysis, createNexusBrief, createNexusHandoff, deterministicNexusRoute, generalAnalysis, textAnalysis } from "../../../lib/agents/nexusAgent";
import { createPrismAnalysis, presentNexusDirectAnswer } from "../../../lib/agents/prismAgent";
import { metriconAgents, type AgentTrace, type SearchBrief, type SqlPlan } from "../../../lib/agents/types";
import { executeCatalogQuery, getStoredSource, listCatalogSources, listStoredSources, logSourceQuery, type StoredSource } from "../../../lib/sheetDatabase";

export const runtime = "edge";

type AnalysisRequest = { question?: string; sourceName?: string; sourceId?: string; rows?: Array<Record<string, unknown>> };

function trace(id: keyof typeof metriconAgents, status: AgentTrace["status"], output: string): AgentTrace {
  return { ...metriconAgents[id], status, output };
}

function completeNoSqlFlow(question: string, result: ReturnType<typeof textAnalysis>, output: string) {
  const handoff = createNexusHandoff({ question, directAnswer: result, routingReason: output });
  const prismResult = presentNexusDirectAnswer(handoff);
  return {
    ...prismResult,
    agentTrace: [
      trace("nexus", "completed", `${output} Сформирован текстовый пакет для PRISM.`),
      trace("cipher", "skipped", "NEXUS определил, что SQL для этого вопроса не требуется."),
      trace("prism", "completed", "Получен no-SQL пакет NEXUS. Подготовлен итоговый текстовый виджет."),
    ],
  };
}

function selectRelevantSources(sources: StoredSource[], brief: SearchBrief) {
  const requestedIds = new Set(brief.candidateSourceIds);
  const exact = sources.filter((source) => requestedIds.has(source.id) || requestedIds.has(source.tableName) || requestedIds.has(source.name));
  if (exact.length) return exact.slice(0, 6);

  const candidateFields = new Set(brief.candidateFields.map((field) => field.toLowerCase()));
  const ranked = sources.map((source) => ({
    source,
    score: source.columns.reduce((sum, column) => sum + (candidateFields.has(column.originalName.toLowerCase()) ? 1 : 0), 0),
  })).filter((item) => item.score > 0).sort((left, right) => right.score - left.score);
  if (ranked.length) return ranked.slice(0, 4).map((item) => item.source);
  return sources.slice(0, 6);
}

export async function POST(request: Request) {
  try {
    const body = await request.json() as AnalysisRequest;
    const question = body.question?.trim() || "Что самое важное в этих данных?";
    const learnedContent = extractExplicitKnowledge(question);
    if (learnedContent) {
      const saved = await saveAgentKnowledge(learnedContent, question);
      return Response.json(completeNoSqlFlow(question, textAnalysis({
        title: "База знаний обновлена",
        summary: `NEXUS запомнил правило: ${saved.content}`,
        kind: "learning",
        routing: "NEXUS распознал явную команду самообучения.",
        metrics: [{ label: "Запись", value: `#${saved.id}`, change: "Активна", direction: "neutral" }],
        followUps: ["Покажи, какие знания ты запомнил", "Какие таблицы доступны?"],
      }), "Правило сохранено в runtime-базе знаний."));
    }

    const [sources, catalogSources, knowledgeEntries] = await Promise.all([listStoredSources(50), listCatalogSources(), listAgentKnowledge(20)]);
    const knowledge = agentKnowledgePrompt(knowledgeEntries);
    const directRoute = deterministicNexusRoute(question);
    if (directRoute === "capabilities") return Response.json(completeNoSqlFlow(question, capabilitiesAnalysis(sources.length), "Описана команда из трёх агентов."));
    if (directRoute === "catalog" || directRoute === "schema") {
      return Response.json(completeNoSqlFlow(question, catalogAnalysis(sources, directRoute === "schema"), "Каталог D1 прочитан без запуска SQL-аналитики."));
    }
    if (directRoute === "knowledge") {
      return Response.json(completeNoSqlFlow(question, textAnalysis({
        title: "База знаний Metricon",
        summary: knowledgeEntries.length ? `Сохранено ${knowledgeEntries.length} пользовательских правил.` : "Пользовательские правила пока не добавлены. Начните сообщение со слова «Запомни:».",
        kind: "knowledge",
        routing: "NEXUS распознал вопрос о базе знаний.",
        insights: knowledgeEntries.slice(0, 12).map((entry) => ({ title: entry.topic, description: entry.content, priority: "medium" as const })),
        followUps: ["Запомни: активная сессия считается открытой, если ended_at пусто", "Какие таблицы доступны?"],
      }), "Прочитана самообновляемая база знаний."));
    }

    let selectedSource: StoredSource | null = null;
    if (body.sourceId) {
      selectedSource = await getStoredSource(body.sourceId);
      if (!selectedSource) return Response.json({ error: "Источник не найден во внутренней базе" }, { status: 404 });
    }
    const querySources = selectedSource && !selectedSource.id.startsWith("catalog:")
      ? [selectedSource, ...catalogSources]
      : catalogSources.length ? catalogSources : selectedSource ? [selectedSource] : [];
    const allSourceColumns = querySources.length
      ? Array.from(new Set(querySources.flatMap((source) => source.columns.map((column) => column.originalName))))
      : Object.keys(body.rows?.[0] || {});
    const apiKey = process.env.GROQ_API_KEY?.trim();
    if (!apiKey) return Response.json({ error: "Groq API key не настроен" }, { status: 503 });

    const routePlan = await createNexusBrief(apiKey, question, querySources, allSourceColumns, Boolean(querySources.length || body.rows?.length));
    if (routePlan.route === "general") {
      const result = await generalAnalysis(apiKey, question, routePlan.reason, knowledge);
      return Response.json(completeNoSqlFlow(question, result, `Бриф: ${routePlan.searchBrief.objective || routePlan.reason}`));
    }

    let rows: Array<Record<string, unknown>>;
    let sqlPlan: SqlPlan | null = null;
    let relevantSources: StoredSource[] = [];
    if (querySources.length) {
      relevantSources = selectRelevantSources(querySources, routePlan.searchBrief);
      sqlPlan = await createCipherSqlPlan(apiKey, question, routePlan.searchBrief, relevantSources, knowledge);
      rows = await executeCatalogQuery(relevantSources, sqlPlan.sql);
      await logSourceQuery({ sourceId: relevantSources.length > 1 ? "catalog" : relevantSources[0].id, question, sql: sqlPlan.sql, resultCount: rows.length });
    } else {
      rows = body.rows?.slice(0, 250) || [];
      if (!rows.length) return Response.json({ error: "Сначала загрузите данные" }, { status: 400 });
    }

    const sourceName = relevantSources.length > 1
      ? `${selectedSource && !selectedSource.id.startsWith("catalog:") ? `${selectedSource.name} + ` : ""}база Metricon · ${relevantSources.length} таблиц`
      : relevantSources[0]?.name || selectedSource?.name || body.sourceName || "Таблица";
    const handoff = createNexusHandoff({
      question,
      routePlan,
      sourceNames: relevantSources.length ? relevantSources.map((source) => source.name) : [sourceName],
      rows,
      resultRowCount: rows.length,
      sqlPlan,
    });
    const prismResult = await createPrismAnalysis({ apiKey, handoff, knowledge });
    return Response.json({
      ...prismResult,
      sqlQuery: sqlPlan?.sql,
      sqlExplanation: sqlPlan?.explanation,
      sqlLogic: sqlPlan?.logicSteps,
      resultRowCount: rows.length,
      responseKind: "data",
      routingExplanation: routePlan.reason,
      agentTrace: [
        trace("nexus", "completed", sqlPlan
          ? `Сформировал бриф, принял от CIPHER результат из ${rows.length} строк и передал проверенный пакет PRISM. Источники: ${relevantSources.map((source) => source.name).join(", ")}.`
          : `Сформировал бриф и передал PRISM ${rows.length} строк без SQL.`),
        trace("cipher", sqlPlan ? "completed" : "skipped", sqlPlan ? sqlPlan.explanation : "Использованы строки текущей сессии без SQL."),
        trace("prism", "completed", prismResult.viewMode === "chart" ? `Выбрано диаграмм: ${prismResult.charts.length}. Сформирован текстовый инсайт.` : "Выбран текстовый ответ без лишней диаграммы."),
      ],
    });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Не удалось выполнить анализ" }, { status: 500 });
  }
}
