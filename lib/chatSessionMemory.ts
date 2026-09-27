import { getD1 } from "../db";
import type { RequestRoute, SqlLogicStep, SqlPlan } from "./agents/types";

export type ChatMessage = { role: "user" | "agent"; text: string };

export type ChatSessionMemory = {
  sessionId: string;
  recentMessages: ChatMessage[];
  lastQuestion: string;
  lastAnswerSummary: string;
  lastSearchBrief: RequestRoute | null;
  lastSourceIds: string[];
  lastRows: Array<Record<string, unknown>>;
  lastResultRowCount: number;
  lastSql: string;
  lastSqlExplanation: string;
  lastSqlLogic: SqlLogicStep[];
};

type StoredSessionRow = {
  session_id: string;
  recent_messages_json: string;
  last_question: string;
  last_answer_summary: string;
  last_search_brief_json: string;
  last_source_ids_json: string;
  last_rows_json: string;
  last_result_row_count: number;
  last_sql: string;
  last_sql_explanation: string;
  last_sql_logic_json: string;
};

const SESSION_ID_PATTERN = /^[a-zA-Z0-9_-]{8,80}$/;

function parseJson<T>(value: string, fallback: T): T {
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function compactRows(rows: Array<Record<string, unknown>>) {
  const columns = Object.keys(rows[0] || {}).slice(0, 20);
  return rows.slice(0, 80).map((row) => Object.fromEntries(columns.map((column) => {
    const value = row[column];
    return [column, typeof value === "string" ? value.slice(0, 180) : value];
  })));
}

function parseSession(row: StoredSessionRow): ChatSessionMemory {
  return {
    sessionId: row.session_id,
    recentMessages: parseJson<ChatMessage[]>(row.recent_messages_json, []).slice(-12),
    lastQuestion: row.last_question || "",
    lastAnswerSummary: row.last_answer_summary || "",
    lastSearchBrief: parseJson<RequestRoute | null>(row.last_search_brief_json, null),
    lastSourceIds: parseJson<string[]>(row.last_source_ids_json, []).slice(0, 6),
    lastRows: parseJson<Array<Record<string, unknown>>>(row.last_rows_json, []),
    lastResultRowCount: Number(row.last_result_row_count) || 0,
    lastSql: row.last_sql || "",
    lastSqlExplanation: row.last_sql_explanation || "",
    lastSqlLogic: parseJson<SqlLogicStep[]>(row.last_sql_logic_json, []).slice(0, 6),
  };
}

export function normalizeSessionId(value: unknown) {
  if (typeof value !== "string") return "";
  const sessionId = value.trim();
  return SESSION_ID_PATTERN.test(sessionId) ? sessionId : "";
}

export async function loadChatSessionMemory(sessionIdValue: unknown) {
  const sessionId = normalizeSessionId(sessionIdValue);
  if (!sessionId) return null;
  const row = await getD1().prepare(`
    SELECT session_id, recent_messages_json, last_question, last_answer_summary,
      last_search_brief_json, last_source_ids_json, last_rows_json, last_result_row_count,
      last_sql, last_sql_explanation, last_sql_logic_json
    FROM metricon_chat_sessions
    WHERE session_id = ? AND updated_at >= datetime('now', '-1 day')
  `).bind(sessionId).first<StoredSessionRow>();
  return row ? parseSession(row) : null;
}

export async function saveChatSessionTurn(input: {
  sessionId: unknown;
  question: string;
  contextQuestion?: string;
  answerSummary: string;
  routePlan?: RequestRoute | null;
  sourceIds?: string[];
  rows?: Array<Record<string, unknown>>;
  resultRowCount?: number;
  sqlPlan?: SqlPlan | null;
  preserveAnalyticalContext?: boolean;
  preserveContextQuestion?: boolean;
}) {
  const sessionId = normalizeSessionId(input.sessionId);
  if (!sessionId) return;

  const current = await loadChatSessionMemory(sessionId);
  const preserve = input.preserveAnalyticalContext === true;
  const recentMessages = [
    ...(current?.recentMessages || []),
    { role: "user" as const, text: input.question.trim().slice(0, 1500) },
    { role: "agent" as const, text: input.answerSummary.trim().slice(0, 2000) },
  ].slice(-12);
  const rows = preserve ? current?.lastRows || [] : compactRows(input.rows || []);
  const routePlan = preserve ? current?.lastSearchBrief || null : input.routePlan || null;
  const sourceIds = preserve ? current?.lastSourceIds || [] : (input.sourceIds || []).slice(0, 6);
  const resultRowCount = preserve ? current?.lastResultRowCount || 0 : input.resultRowCount ?? input.rows?.length ?? 0;
  const sql = preserve ? current?.lastSql || "" : input.sqlPlan?.sql || "";
  const sqlExplanation = preserve ? current?.lastSqlExplanation || "" : input.sqlPlan?.explanation || "";
  const sqlLogic = preserve ? current?.lastSqlLogic || [] : input.sqlPlan?.logicSteps || [];

  const db = getD1();
  await db.batch([
    db.prepare("DELETE FROM metricon_chat_sessions WHERE updated_at < datetime('now', '-1 day')"),
    db.prepare(`
      INSERT INTO metricon_chat_sessions
        (session_id, recent_messages_json, last_question, last_answer_summary,
         last_search_brief_json, last_source_ids_json, last_rows_json, last_result_row_count,
         last_sql, last_sql_explanation, last_sql_logic_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
      ON CONFLICT(session_id) DO UPDATE SET
        recent_messages_json = excluded.recent_messages_json,
        last_question = excluded.last_question,
        last_answer_summary = excluded.last_answer_summary,
        last_search_brief_json = excluded.last_search_brief_json,
        last_source_ids_json = excluded.last_source_ids_json,
        last_rows_json = excluded.last_rows_json,
        last_result_row_count = excluded.last_result_row_count,
        last_sql = excluded.last_sql,
        last_sql_explanation = excluded.last_sql_explanation,
        last_sql_logic_json = excluded.last_sql_logic_json,
        updated_at = CURRENT_TIMESTAMP
    `).bind(
      sessionId,
      JSON.stringify(recentMessages),
      (input.preserveContextQuestion ? current?.lastQuestion || input.question : input.contextQuestion || input.question).trim().slice(0, 1500),
      input.answerSummary.trim().slice(0, 2000),
      routePlan ? JSON.stringify(routePlan) : "",
      JSON.stringify(sourceIds),
      JSON.stringify(rows),
      resultRowCount,
      sql,
      sqlExplanation,
      JSON.stringify(sqlLogic),
    ),
  ]);
}
