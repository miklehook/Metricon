import { agentKnowledgePrompt, extractExplicitKnowledge, listAgentKnowledge, saveAgentKnowledge } from "../../../lib/agentKnowledge";
import { createCipherSqlPlan } from "../../../lib/agents/cipherAgent";
import { capabilitiesAnalysis, catalogAnalysis, createNexusBrief, createNexusHandoff, createTableKnowledgeDraft, deterministicNexusRoute, generalAnalysis, textAnalysis } from "../../../lib/agents/nexusAgent";
import { createPrismAnalysis, presentNexusDirectAnswer } from "../../../lib/agents/prismAgent";
import { metriconAgents, type AgentTrace, type SearchBrief, type SqlPlan } from "../../../lib/agents/types";
import { loadChatSessionMemory, saveChatSessionTurn } from "../../../lib/chatSessionMemory";
import { executeCatalogQuery, getStoredSource, listCatalogSources, listStoredSources, logSourceQuery, type StoredSource } from "../../../lib/sheetDatabase";
import { getTableKnowledge, listBusinessGroupOptions, listRuntimeBusinessKnowledge, registerTableKnowledge } from "../../../lib/tableKnowledge";

export const runtime = "edge";

type AnalysisRequest = { question?: string; sourceName?: string; sourceId?: string; sessionId?: string; rows?: Array<Record<string, unknown>>; registerTableDescription?: boolean };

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

async function noSqlSessionResponse(
  sessionId: unknown,
  question: string,
  payload: ReturnType<typeof completeNoSqlFlow> & Record<string, unknown>,
) {
  await saveChatSessionTurn({
    sessionId,
    question,
    answerSummary: payload.summary,
    preserveAnalyticalContext: true,
    preserveContextQuestion: true,
  });
  return Response.json(payload);
}

function selectRelevantSources(sources: StoredSource[], brief: SearchBrief, previousSourceIds: string[] = []) {
  const requestedIds = new Set(brief.candidateSourceIds);
  const exact = sources.filter((source) => requestedIds.has(source.id) || requestedIds.has(source.tableName) || requestedIds.has(source.name));
  if (exact.length) return exact.slice(0, 6);

  const candidateFields = new Set(brief.candidateFields.map((field) => field.toLowerCase()));
  const ranked = sources.map((source) => ({
    source,
    score: source.columns.reduce((sum, column) => sum + (candidateFields.has(column.originalName.toLowerCase()) ? 1 : 0), 0),
  })).filter((item) => item.score > 0).sort((left, right) => right.score - left.score);
  if (ranked.length) return ranked.slice(0, 4).map((item) => item.source);
  const previous = sources.filter((source) => previousSourceIds.includes(source.id));
  if (previous.length) return previous.slice(0, 6);
  return sources.slice(0, 6);
}

export async function POST(request: Request) {
  try {
    const body = await request.json() as AnalysisRequest;
    const question = body.question?.trim() || "Что самое важное в этих данных?";
    const sessionMemory = await loadChatSessionMemory(body.sessionId);
    let selectedSource: StoredSource | null = null;
    if (body.sourceId) {
      selectedSource = await getStoredSource(body.sourceId);
      if (!selectedSource) return Response.json({ error: "Источник не найден во внутренней базе" }, { status: 404 });
    }
    const tableKnowledge = selectedSource && !selectedSource.id.startsWith("catalog:") ? await getTableKnowledge(selectedSource.id) : null;
    const apiKey = process.env.GROQ_API_KEY?.trim();
    if (selectedSource && tableKnowledge?.status === "pending") {
      const groups = await listBusinessGroupOptions();
      if (!body.registerTableDescription) {
        return noSqlSessionResponse(body.sessionId, question, { ...completeNoSqlFlow(question, textAnalysis({
          title: "Нужно описание новой таблицы",
          summary: `NEXUS обнаружил новую таблицу «${selectedSource.name}». Опишите, какие данные она содержит, что означает одна строка и к какой бизнес-группе относится: ${groups.map((group) => group.name).join(", ")} — либо укажите название новой бизнес-сущности.`,
          kind: "table_registration",
          routing: "SQL заблокирован до подтверждения бизнес-смысла новой таблицы.",
          insights: [{ title: "Распознанные поля", description: selectedSource.columns.map((column) => column.originalName).join(", "), priority: "medium" }],
          followUps: ["Опишите назначение таблицы, гранулярность строки, ключевые поля и бизнес-группу"],
        }), "NEXUS запросил обязательное описание новой таблицы."), tableDescriptionStatus: "required" });
      }
      if (!apiKey) return Response.json({ error: "Groq API key не настроен" }, { status: 503 });
      const decision = await createTableKnowledgeDraft({ apiKey, answer: question, source: selectedSource, groups });
      if (!decision.draft) {
        return noSqlSessionResponse(body.sessionId, question, { ...completeNoSqlFlow(question, textAnalysis({
          title: "Уточните описание таблицы",
          summary: decision.clarification,
          kind: "table_registration",
          routing: "NEXUS не стал создавать описание по неподтверждённым догадкам.",
          followUps: ["Укажите группу, назначение, значение одной строки и ключевые поля"],
        }), "NEXUS запросил недостающие сведения о таблице."), tableDescriptionStatus: "required" });
      }
      const registered = await registerTableKnowledge(selectedSource, decision.draft);
      return noSqlSessionResponse(body.sessionId, question, { ...completeNoSqlFlow(question, textAnalysis({
        title: "Описание таблицы сохранено",
        summary: registered.isNewGroup
          ? `NEXUS создал новую бизнес-сущность «${registered.groupName}» и Markdown-документ ${registered.markdownFile}. Таблица «${selectedSource.name}» готова к SQL-анализу.`
          : `NEXUS добавил таблицу «${selectedSource.name}» в группу «${registered.groupName}» и актуализировал ${registered.markdownFile}. Таблица готова к SQL-анализу.`,
        kind: "table_registration",
        routing: "Описание подтверждено пользователем и включено в системные знания NEXUS и CIPHER.",
        metrics: [
          { label: "Бизнес-группа", value: registered.groupName, change: registered.isNewGroup ? "Новая" : "Существующая", direction: "neutral" },
          { label: "MD-файл", value: registered.markdownFile, change: "Активен", direction: "neutral" },
        ],
        followUps: ["Теперь задайте аналитический вопрос по этой таблице"],
      }), `Описание зарегистрировано в ${registered.markdownFile}.`), tableDescriptionStatus: "saved" });
    }

    const learnedContent = extractExplicitKnowledge(question);
    if (learnedContent) {
      const saved = await saveAgentKnowledge(learnedContent, question);
      return noSqlSessionResponse(body.sessionId, question, completeNoSqlFlow(question, textAnalysis({
        title: "База знаний обновлена",
        summary: `NEXUS запомнил правило: ${saved.content}`,
        kind: "learning",
        routing: "NEXUS распознал явную команду самообучения.",
        metrics: [{ label: "Запись", value: `#${saved.id}`, change: "Активна", direction: "neutral" }],
        followUps: ["Покажи, какие знания ты запомнил", "Какие таблицы доступны?"],
      }), "Правило сохранено в runtime-базе знаний."));
    }

    const [sources, catalogSources, knowledgeEntries, runtimeBusinessKnowledge] = await Promise.all([
      listStoredSources(50), listCatalogSources(), listAgentKnowledge(20), listRuntimeBusinessKnowledge(),
    ]);
    const knowledge = agentKnowledgePrompt(knowledgeEntries);
    const directRoute = deterministicNexusRoute(question);
    if (directRoute === "capabilities") return noSqlSessionResponse(body.sessionId, question, completeNoSqlFlow(question, capabilitiesAnalysis(sources.length), "Описана команда из трёх агентов."));
    if (directRoute === "catalog" || directRoute === "schema") {
      return noSqlSessionResponse(body.sessionId, question, completeNoSqlFlow(question, catalogAnalysis(sources, directRoute === "schema"), "Каталог D1 прочитан без запуска SQL-аналитики."));
    }
    if (directRoute === "knowledge") {
      return noSqlSessionResponse(body.sessionId, question, completeNoSqlFlow(question, textAnalysis({
        title: "База знаний Metricon",
        summary: knowledgeEntries.length ? `Сохранено ${knowledgeEntries.length} пользовательских правил.` : "Пользовательские правила пока не добавлены. Начните сообщение со слова «Запомни:».",
        kind: "knowledge",
        routing: "NEXUS распознал вопрос о базе знаний.",
        insights: knowledgeEntries.slice(0, 12).map((entry) => ({ title: entry.topic, description: entry.content, priority: "medium" as const })),
        followUps: ["Запомни: активная сессия считается открытой, если ended_at пусто", "Какие таблицы доступны?"],
      }), "Прочитана самообновляемая база знаний."));
    }

    const querySources = selectedSource && !selectedSource.id.startsWith("catalog:")
      ? [selectedSource, ...catalogSources]
      : catalogSources.length ? catalogSources : selectedSource ? [selectedSource] : [];
    const allSourceColumns = querySources.length
      ? Array.from(new Set(querySources.flatMap((source) => source.columns.map((column) => column.originalName))))
      : Object.keys(body.rows?.[0] || {});
    if (!apiKey) return Response.json({ error: "Groq API key не настроен" }, { status: 503 });

    const routePlan = await createNexusBrief(apiKey, question, querySources, allSourceColumns, Boolean(querySources.length || body.rows?.length || sessionMemory?.lastRows.length), runtimeBusinessKnowledge, sessionMemory ? {
      recentMessages: sessionMemory.recentMessages,
      lastQuestion: sessionMemory.lastQuestion,
      lastAnswerSummary: sessionMemory.lastAnswerSummary,
      lastSourceIds: sessionMemory.lastSourceIds,
      lastRows: sessionMemory.lastRows,
      lastResultRowCount: sessionMemory.lastResultRowCount,
      lastSql: sessionMemory.lastSql,
    } : null);
    if (routePlan.route === "general") {
      const result = await generalAnalysis(apiKey, routePlan.resolvedQuestion, routePlan.reason, knowledge);
      const response = completeNoSqlFlow(question, result, `Бриф: ${routePlan.searchBrief.objective || routePlan.reason}`);
      await saveChatSessionTurn({ sessionId: body.sessionId, question, contextQuestion: routePlan.resolvedQuestion, answerSummary: response.summary, preserveAnalyticalContext: true, preserveContextQuestion: true });
      return Response.json(response);
    }

    let rows: Array<Record<string, unknown>>;
    let sqlPlan: SqlPlan | null = null;
    let relevantSources: StoredSource[] = [];
    const reusedPreviousResult = routePlan.reusePreviousResult && Boolean(sessionMemory?.lastRows.length);
    if (reusedPreviousResult && sessionMemory) {
      rows = sessionMemory.lastRows;
      relevantSources = querySources.filter((source) => sessionMemory.lastSourceIds.includes(source.id));
    } else if (querySources.length) {
      relevantSources = selectRelevantSources(querySources, routePlan.searchBrief, sessionMemory?.lastSourceIds);
      sqlPlan = await createCipherSqlPlan(apiKey, routePlan.resolvedQuestion, routePlan.searchBrief, relevantSources, knowledge, runtimeBusinessKnowledge);
      rows = await executeCatalogQuery(relevantSources, sqlPlan.sql);
      await logSourceQuery({ sourceId: relevantSources.length > 1 ? "catalog" : relevantSources[0].id, question: routePlan.resolvedQuestion, sql: sqlPlan.sql, resultCount: rows.length });
    } else {
      rows = body.rows?.slice(0, 250) || [];
      if (!rows.length) return Response.json({ error: "Сначала загрузите данные" }, { status: 400 });
    }

    const sourceName = relevantSources.length > 1
      ? `${selectedSource && !selectedSource.id.startsWith("catalog:") ? `${selectedSource.name} + ` : ""}база Metricon · ${relevantSources.length} таблиц`
      : relevantSources[0]?.name || selectedSource?.name || body.sourceName || "Таблица";
    const handoff = createNexusHandoff({
      question: routePlan.resolvedQuestion,
      routePlan,
      sourceNames: relevantSources.length ? relevantSources.map((source) => source.name) : [sourceName],
      rows,
      resultRowCount: rows.length,
      sqlPlan,
      conversationHistory: [
        ...(sessionMemory?.recentMessages || []),
        { role: "user", text: question },
      ],
    });
    const prismResult = await createPrismAnalysis({ apiKey, handoff, knowledge });
    const previousSqlPlan = reusedPreviousResult && sessionMemory?.lastSql ? {
      sql: sessionMemory.lastSql,
      explanation: sessionMemory.lastSqlExplanation || "Повторно использован результат предыдущего SQL-запроса.",
      logicSteps: sessionMemory.lastSqlLogic,
    } : null;
    const response = {
      ...prismResult,
      sqlQuery: sqlPlan?.sql || previousSqlPlan?.sql,
      sqlExplanation: reusedPreviousResult ? "NEXUS использовал сохранённый результат текущей сессии — новый SQL не выполнялся." : sqlPlan?.explanation,
      sqlLogic: reusedPreviousResult ? [
        { title: "NEXUS · Контекст", detail: "Уточнение связано с предыдущим аналитическим запросом." },
        { title: "Повторное использование", detail: routePlan.reuseReason },
        { title: "NEXUS → PRISM", detail: "Сохранённые строки переданы PRISM без повторного обращения к базе." },
      ] : sqlPlan?.logicSteps,
      resultRowCount: reusedPreviousResult ? sessionMemory?.lastResultRowCount || rows.length : rows.length,
      responseKind: "data",
      routingExplanation: routePlan.reason,
      memoryStatus: reusedPreviousResult ? "reused" : "stored",
      agentTrace: [
        trace("nexus", "completed", reusedPreviousResult
          ? `Связал уточнение с предыдущим вопросом и передал PRISM ${rows.length} сохранённых строк без нового SQL.`
          : sqlPlan
          ? `Сформировал бриф, принял от CIPHER результат из ${rows.length} строк и передал проверенный пакет PRISM. Источники: ${relevantSources.map((source) => source.name).join(", ")}.`
          : `Сформировал бриф и передал PRISM ${rows.length} строк без SQL.`),
        trace("cipher", sqlPlan ? "completed" : "skipped", sqlPlan ? sqlPlan.explanation : reusedPreviousResult ? "Новый SQL не нужен: использован сохранённый результат текущей сессии." : "Использованы строки текущей сессии без SQL."),
        trace("prism", "completed", prismResult.needsClarification
          ? `Данных недостаточно для надёжного вывода. PRISM запросил уточнение${prismResult.prismAttempts ? ` после ${prismResult.prismAttempts} попыток` : " до построения диаграммы"}.`
          : prismResult.prismRecovered
            ? `Первая попытка завершилась ошибкой, повторный запуск успешен. Учтено сообщений диалога: ${prismResult.prismContextMessageCount || 0}. ${prismResult.viewMode === "chart" ? `Выбрано диаграмм: ${prismResult.charts.length}.` : "Подготовлен текстовый ответ."}`
            : prismResult.viewMode === "chart" ? `Учтено сообщений диалога: ${prismResult.prismContextMessageCount || 0}. Выбрано диаграмм: ${prismResult.charts.length}. Сформирован текстовый инсайт.` : `Учтено сообщений диалога: ${prismResult.prismContextMessageCount || 0}. Выбран текстовый ответ без лишней диаграммы.`),
      ],
    };
    await saveChatSessionTurn({
      sessionId: body.sessionId,
      question,
      contextQuestion: routePlan.resolvedQuestion,
      answerSummary: prismResult.summary,
      routePlan,
      sourceIds: relevantSources.map((source) => source.id),
      rows,
      resultRowCount: reusedPreviousResult ? sessionMemory?.lastResultRowCount || rows.length : rows.length,
      sqlPlan: sqlPlan || previousSqlPlan,
      preserveAnalyticalContext: reusedPreviousResult,
    });
    return Response.json(response);
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Не удалось выполнить анализ" }, { status: 500 });
  }
}
