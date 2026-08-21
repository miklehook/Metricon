import { metriconRelationships } from "../metriconDataCatalog";
import { catalogSchemaForPrompt, type StoredSource } from "../sheetDatabase";
import { validateReadOnlySql } from "../sqlSafety";
import { staticBusinessGroupKnowledge } from "../businessGroupKnowledge";
import { completeJson } from "./provider";
import type { SearchBrief, SqlLogicStep, SqlPlan } from "./types";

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

function isSqlPlan(value: unknown): value is { sql: string; explanation: string; logicSteps?: unknown } {
  if (!value || typeof value !== "object") return false;
  const plan = value as { sql?: unknown; explanation?: unknown };
  return typeof plan.sql === "string" && typeof plan.explanation === "string";
}

function normalizeLogicSteps(value: unknown, explanation: string): SqlLogicStep[] {
  if (Array.isArray(value)) {
    const steps = value.filter((item): item is SqlLogicStep => Boolean(
      item && typeof item === "object" && typeof (item as Partial<SqlLogicStep>).title === "string" && typeof (item as Partial<SqlLogicStep>).detail === "string"
    )).slice(0, 6).map((item) => ({ title: item.title.trim().slice(0, 48), detail: item.detail.trim().slice(0, 180) }));
    if (steps.length >= 2) return steps;
  }
  return [
    { title: "CIPHER · Интерпретация", detail: explanation.slice(0, 180) },
    { title: "Проверка безопасности", detail: "Разрешён только один SELECT к разрешённым физическим таблицам." },
    { title: "Ограничение результата", detail: "Результат ограничен 250 строками перед передачей PRISM." },
  ];
}

export async function createCipherSqlPlan(apiKey: string, question: string, brief: SearchBrief, sources: StoredSource[], knowledge: string, runtimeBusinessKnowledge = ""): Promise<SqlPlan> {
  const tableNames = sources.map((source) => source.tableName);
  const systemPrompt = `Ты — CIPHER, специализированный SQL-агент Metricon для SQLite / Cloudflare D1. Получи бриф NEXUS, сформируй один безопасный SELECT и верни только JSON без markdown.

Бриф NEXUS:
${JSON.stringify(brief)}

Доступная схема:
${catalogSchemaForPrompt(sources)}

Бизнес-связи:
${metriconRelationships.map((rule) => `- ${rule}`).join("\n")}

Системное описание бизнес-групп, гранулярности и правил выбора:
${staticBusinessGroupKnowledge}
${runtimeBusinessKnowledge ? `\nПользовательские описания новых таблиц и групп:\n${runtimeBusinessKnowledge}` : ""}

Точная карта физических колонок для JOIN:
${exactJoinMapForPrompt(sources)}

${knowledge}

Правила:
1. Верни {"sql":"string","explanation":"string","logicSteps":[{"title":"string","detail":"string"}]}.
2. SQL начинается с SELECT и использует только: ${tableNames.map((name) => `"${name}"`).join(", ")}.
3. JOIN разрешён только по совпадающим client_id, session_id и game_launch_id из точной карты. Если общего ключа нет, не выдумывай связь.
4. Используй только физические SQL-колонки из схемы; WITH и изменения данных запрещены.
5. Для чисел используй SUM, AVG, MIN, MAX; для категорий и дат — GROUP BY и ORDER BY по смыслу.
6. Добавляй понятные русские алиасы. Детальные выборки ограничивай LIMIT 250. Не добавляй точку с запятой.
7. logicSteps — 3–6 коротких проверяемых решений, видимых в SQL, без скрытых рассуждений.`;
  const result = await completeJson(apiKey, [
    { role: "system", content: systemPrompt },
    { role: "user", content: `Исходный вопрос: ${question}` },
  ], 700, { model: process.env.GROQ_CIPHER_MODEL || process.env.GROQ_MODEL || "qwen/qwen3.6-27b" });
  if (!isSqlPlan(result)) throw new Error("CIPHER вернул неполный SQL-план");
  return { sql: validateReadOnlySql(result.sql, tableNames), explanation: result.explanation, logicSteps: normalizeLogicSteps(result.logicSteps, result.explanation) };
}
