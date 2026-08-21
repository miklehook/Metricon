import { getD1 } from "../db";
import { staticBusinessGroupDocuments, staticBusinessGroups } from "./businessGroupKnowledge";
import type { StoredSource } from "./sheetDatabase";

export type TableKnowledgeDraft = {
  groupId: string;
  groupName: string;
  isNewGroup: boolean;
  groupDescription: string;
  tableDescription: string;
  grain: string;
  businessKeys: string[];
};

export type TableKnowledgeRecord = {
  sourceId: string;
  groupId: string | null;
  groupName: string | null;
  tableName: string;
  description: string;
  grain: string;
  businessKeys: string[];
  markdownContent: string;
  status: "pending" | "active";
};

function parseRecord(row: Record<string, unknown>): TableKnowledgeRecord {
  return {
    sourceId: String(row.source_id),
    groupId: row.group_id ? String(row.group_id) : null,
    groupName: row.group_name ? String(row.group_name) : null,
    tableName: String(row.table_name),
    description: String(row.description || ""),
    grain: String(row.grain || ""),
    businessKeys: JSON.parse(String(row.business_keys_json || "[]")) as string[],
    markdownContent: String(row.markdown_content || ""),
    status: row.status === "active" ? "active" : "pending",
  };
}

function groupSlug(value: string) {
  const transliteration: Record<string, string> = {
    а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y",
    к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f",
    х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sch", ы: "y", э: "e", ю: "yu", я: "ya",
  };
  const slug = value.toLowerCase().split("").map((character) => transliteration[character] || character).join("")
    .replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 64);
  return slug || "new_business_group";
}

export async function ensurePendingTableKnowledge(source: StoredSource) {
  if (source.id.startsWith("catalog:")) return null;
  await getD1().prepare(`
    INSERT INTO metricon_table_knowledge (source_id, table_name, status, created_at, updated_at)
    VALUES (?, ?, 'pending', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    ON CONFLICT(source_id) DO UPDATE SET table_name = excluded.table_name, updated_at = CURRENT_TIMESTAMP
  `).bind(source.id, source.name).run();
  return getTableKnowledge(source.id);
}

export async function getTableKnowledge(sourceId: string) {
  const row = await getD1().prepare(`
    SELECT source_id, group_id, group_name, table_name, description, grain, business_keys_json, markdown_content, status
    FROM metricon_table_knowledge
    WHERE source_id = ?
  `).bind(sourceId).first<Record<string, unknown>>();
  return row ? parseRecord(row) : null;
}

export async function listBusinessGroupOptions() {
  const result = await getD1().prepare(`
    SELECT id, name, description, markdown_file
    FROM metricon_business_groups
    ORDER BY name
  `).all<Record<string, unknown>>();
  const runtime = (result.results || []).map((row) => ({
    id: String(row.id),
    name: String(row.name),
    description: String(row.description || ""),
    markdownFile: String(row.markdown_file),
    isSystem: false,
  }));
  return [
    ...staticBusinessGroups.map((group) => ({ ...group, description: "Системная бизнес-группа Metricon", isSystem: true })),
    ...runtime.filter((group) => !staticBusinessGroups.some((system) => system.id === group.id)),
  ];
}

export async function registerTableKnowledge(source: StoredSource, draft: TableKnowledgeDraft) {
  const groups = await listBusinessGroupOptions();
  const requestedGroup = draft.groupId === "new" ? draft.groupName : draft.groupId || draft.groupName;
  const requestedId = groupSlug(requestedGroup);
  const existing = groups.find((group) => group.id === draft.groupId || group.id === requestedId || group.name.toLowerCase() === draft.groupName.toLowerCase());
  const groupId = existing?.id || requestedId;
  const groupName = existing?.name || draft.groupName.trim();
  const markdownFile = existing?.markdownFile || `${groupId.toUpperCase()}.md`;
  const isNewGroup = !existing;

  if (isNewGroup && !staticBusinessGroups.some((group) => group.id === groupId)) {
    await getD1().prepare(`
      INSERT INTO metricon_business_groups (id, name, description, markdown_file, is_system, created_at, updated_at)
      VALUES (?, ?, ?, ?, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description, updated_at = CURRENT_TIMESTAMP
    `).bind(groupId, groupName, draft.groupDescription, markdownFile).run();
  }

  const keys = Array.from(new Set(draft.businessKeys.map((key) => key.trim()).filter(Boolean))).slice(0, 12);
  const markdown = `## \`${source.name}\`\n\n- Источник: \`${source.id}\`.\n- Гранулярность: ${draft.grain}.\n- Бизнес-ключи: ${keys.length ? keys.map((key) => `\`${key}\``).join(", ") : "не указаны"}.\n- Содержание: ${draft.tableDescription}\n- Колонки: ${source.columns.map((column) => `\`${column.originalName}\``).join(", ")}.`;
  await getD1().batch([
    getD1().prepare(`
      INSERT INTO metricon_table_knowledge
        (source_id, group_id, group_name, table_name, description, grain, business_keys_json, markdown_content, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
      ON CONFLICT(source_id) DO UPDATE SET
        group_id = excluded.group_id,
        group_name = excluded.group_name,
        table_name = excluded.table_name,
        description = excluded.description,
        grain = excluded.grain,
        business_keys_json = excluded.business_keys_json,
        markdown_content = excluded.markdown_content,
        status = 'active',
        updated_at = CURRENT_TIMESTAMP
    `).bind(source.id, groupId, groupName, source.name, draft.tableDescription, draft.grain, JSON.stringify(keys), markdown),
    getD1().prepare(`
      UPDATE metricon_sources
      SET entity = ?, description = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).bind(groupName, draft.tableDescription, source.id),
  ]);
  return { groupId, groupName, markdownFile, markdown, isNewGroup };
}

export async function listRuntimeBusinessKnowledge() {
  const result = await getD1().prepare(`
    SELECT group_id, group_name, markdown_content
    FROM metricon_table_knowledge
    WHERE status = 'active'
    ORDER BY group_name, updated_at, source_id
  `).all<Record<string, unknown>>();
  const grouped = new Map<string, { name: string; sections: string[] }>();
  for (const row of result.results || []) {
    const id = String(row.group_id || "unclassified");
    const current = grouped.get(id) || { name: String(row.group_name || "Без группы"), sections: [] };
    current.sections.push(String(row.markdown_content));
    grouped.set(id, current);
  }
  return Array.from(grouped.entries()).map(([id, group]) => `# Runtime-дополнение: ${group.name} (${id})\n\n${group.sections.join("\n\n")}`).join("\n\n---\n\n");
}

export async function listRuntimeBusinessDocuments() {
  const groups = await listBusinessGroupOptions();
  const runtimeMarkdown = await listRuntimeBusinessKnowledge();
  return { groups, runtimeMarkdown };
}

export async function getBusinessGroupDocument(groupId: string) {
  const groups = await listBusinessGroupOptions();
  const group = groups.find((item) => item.id === groupId);
  if (!group) return null;
  const staticDocument = staticBusinessGroupDocuments.find((item) => item.id === groupId);
  const rows = await getD1().prepare(`
    SELECT markdown_content
    FROM metricon_table_knowledge
    WHERE status = 'active' AND group_id = ?
    ORDER BY updated_at, source_id
  `).bind(groupId).all<Record<string, unknown>>();
  const additions = (rows.results || []).map((row) => String(row.markdown_content));
  const heading = staticDocument?.content || `# Бизнес-группа: ${group.name}\n\n${group.description}`;
  return {
    id: group.id,
    name: group.name,
    markdownFile: group.markdownFile,
    content: [heading, additions.length ? "## Пользовательские таблицы" : "", ...additions].filter(Boolean).join("\n\n"),
  };
}
