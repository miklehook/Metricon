import { getD1 } from "../db";
import { metriconDataCatalog, metriconRelationships } from "./metriconDataCatalog";

export type AgentKnowledgeEntry = {
  id: number;
  topic: string;
  content: string;
  sourceQuestion: string;
  updatedAt: string;
};

const learningPattern = /^(?:пожалуйста[,:]?\s*)?(?:запомни|новое\s+правило|считай\s*,?\s*что|учти\s+на\s+будущее)\s*[:—-]?\s*(.+)$/is;

export function extractExplicitKnowledge(question: string) {
  const match = question.trim().match(learningPattern);
  const content = match?.[1]?.trim();
  return content && content.length >= 4 ? content.slice(0, 2000) : null;
}

export async function saveAgentKnowledge(content: string, sourceQuestion: string) {
  const topic = content.split(/[.!?\n]/)[0].trim().slice(0, 120) || "Пользовательское правило";
  const result = await getD1().prepare(`
    INSERT INTO metricon_agent_knowledge (topic, content, source_question, status, created_at, updated_at)
    VALUES (?, ?, ?, 'active', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
  `).bind(topic, content, sourceQuestion.slice(0, 2500)).run();
  return { id: Number(result.meta.last_row_id || 0), topic, content };
}

export async function listAgentKnowledge(limit = 100) {
  const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 200);
  const result = await getD1().prepare(`
    SELECT id, topic, content, source_question, updated_at
    FROM metricon_agent_knowledge
    WHERE status = 'active'
    ORDER BY updated_at DESC, id DESC
    LIMIT ${safeLimit}
  `).all<Record<string, unknown>>();
  return (result.results || []).map((row): AgentKnowledgeEntry => ({
    id: Number(row.id),
    topic: String(row.topic),
    content: String(row.content),
    sourceQuestion: String(row.source_question),
    updatedAt: String(row.updated_at),
  }));
}

export function agentKnowledgePrompt(entries: AgentKnowledgeEntry[]) {
  if (!entries.length) return "Дополнительных правил от пользователей пока нет.";
  const compactEntries = entries.slice(0, 20).map((entry) => `- ${entry.content.replace(/\s+/g, " ").trim().slice(0, 500)}`);
  return `Дополнительные подтверждённые правила от пользователей:\n${compactEntries.join("\n")}`.slice(0, 4500);
}

export function renderKnowledgeMarkdown(entries: AgentKnowledgeEntry[]) {
  const catalog = metriconDataCatalog.map((entry) =>
    `- **${entry.name}** (\`${entry.key}\`) — ${entry.description}\n  - Google Sheet: https://docs.google.com/spreadsheets/d/${entry.sheetId}/edit\n  - Поля: ${entry.columns.map((column) => `\`${column}\``).join(", ")}`
  ).join("\n");
  const learned = entries.length
    ? entries.map((entry) => `### ${entry.topic}\n\n${entry.content}\n\n_Обновлено: ${entry.updatedAt}_`).join("\n\n")
    : "Пользовательские правила пока не добавлены.";
  return `# База знаний агента Metricon\n\n## Каталог данных\n\n${catalog}\n\n## Связи\n\n${metriconRelationships.map((rule) => `- ${rule}`).join("\n")}\n\n## Пользовательские знания\n\n${learned}\n`;
}
