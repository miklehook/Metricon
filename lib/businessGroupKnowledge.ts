import indexKnowledge from "../knowledge/business-groups/INDEX.md?raw";
import usersKnowledge from "../knowledge/business-groups/01_USERS.md?raw";
import systemLoginsKnowledge from "../knowledge/business-groups/02_SYSTEM_LOGINS.md?raw";
import completedLevelsKnowledge from "../knowledge/business-groups/03_COMPLETED_LEVELS.md?raw";
import sessionStatusesKnowledge from "../knowledge/business-groups/04_SESSION_STATUSES.md?raw";

export const staticBusinessGroupDocuments = [
  { id: "users", name: "Пользователи", markdownFile: "01_USERS.md", content: usersKnowledge },
  { id: "system_logins", name: "Входы в систему", markdownFile: "02_SYSTEM_LOGINS.md", content: systemLoginsKnowledge },
  { id: "completed_levels", name: "Пройденные уровни", markdownFile: "03_COMPLETED_LEVELS.md", content: completedLevelsKnowledge },
  { id: "session_statuses", name: "Статусы сессии", markdownFile: "04_SESSION_STATUSES.md", content: sessionStatusesKnowledge },
] as const;

export const staticBusinessGroups = staticBusinessGroupDocuments.map(({ id, name, markdownFile }) => ({ id, name, markdownFile }));

export const staticBusinessGroupKnowledge = [
  indexKnowledge,
  ...staticBusinessGroupDocuments.map((document) => document.content),
].join("\n\n---\n\n");
