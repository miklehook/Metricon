export type MetriconCatalogEntry = {
  key: string;
  entity: "Пользователи" | "Входы в систему" | "Пройденные уровни" | "Статусы сессии";
  name: string;
  description: string;
  sheetId: string;
  sheetName: string;
  columns: string[];
  primaryKey: string;
};

export const metriconDataCatalog: MetriconCatalogEntry[] = [
  ["clients", "Пользователи", "Клиенты", "Уникальный справочник клиентов, подписка, цифровой логин, модерация, флаги доступа к премиальным играм и накопленные очки.", "1Z-KNvxdlJnLOXD1cxd5bhbniCoLD5VckAhxLu6Uh5lw", "Клиенты", "client_id", ["client_id", "display_name", "registered_at", "region", "age_group", "subscription_tier", "has_digital_login", "moderation_status", "access_lightcycles", "access_disc_wars", "access_sword_battle", "lifetime_points"]],
  ["access_lightcycles", "Пользователи", "Доступ — гонки на светоциклах", "Клиенты с доступом к гонкам на светоциклах, максимальный доступный уровень и сумма очков.", "1H7iKJoZO6KQHrn22mx92DXlSNrQnhd36hIzHL7HEo1Y", "Доступ_Светоциклы", "client_id", ["client_id", "game_name", "max_available_level", "current_total_points", "updated_at"]],
  ["access_disc_wars", "Пользователи", "Доступ — дисковые войны", "Клиенты с доступом к дисковым войнам, максимальный доступный уровень и сумма очков.", "1n2VRWv2zoGZP7KsI0lBJ1bGURCYCj3SHrkMdF1TXA9M", "Доступ_Диски", "client_id", ["client_id", "game_name", "max_available_level", "current_total_points", "updated_at"]],
  ["access_sword_battle", "Пользователи", "Доступ — битва на мечах", "Клиенты с доступом к битве на мечах, максимальный доступный уровень и сумма очков.", "1bFDyjph0Fjt4LfmWHdddX5pWojX45UMxO5M5NBdeZ-8", "Доступ_Мечи", "client_id", ["client_id", "game_name", "max_available_level", "current_total_points", "updated_at"]],
  ["unavailable_lightcycles", "Пользователи", "Недоступность — гонки на светоциклах", "Клиенты без доступа к гонкам на светоциклах и проверяемые причины недоступности.", "1eHobEWuIJSEEfuJ5Qqfqy3vMs_PRjFP15Qoj6uWPbpM", "Недоступ_Светоциклы", "client_id", ["client_id", "game_name", "reason_code", "reason_description", "detected_at", "review_status"]],
  ["unavailable_disc_wars", "Пользователи", "Недоступность — дисковые войны", "Клиенты без доступа к дисковым войнам и проверяемые причины недоступности.", "1H2z0vnzPGENoufeuSRbvY8679n838Hc2y37Pj9CRfrc", "Недоступ_Диски", "client_id", ["client_id", "game_name", "reason_code", "reason_description", "detected_at", "review_status"]],
  ["unavailable_sword_battle", "Пользователи", "Недоступность — битва на мечах", "Клиенты без доступа к битве на мечах и проверяемые причины недоступности.", "1OjcGR0xqK38Ok6KcZfIM-G67HqQH_nqntrFZZry5oNI", "Недоступ_Мечи", "client_id", ["client_id", "game_name", "reason_code", "reason_description", "detected_at", "review_status"]],
  ["sessions", "Входы в систему", "Сессии", "Уникальные входы клиентов, самая продолжительная игра, статус, время, платформа и устройство.", "1rfj-1AXE62KGkCDA02wfaqbOmUYTeLpHCbJQUi1nkFA", "Сессии", "session_id", ["session_id", "client_id", "primary_game", "primary_game_type", "session_status", "started_at", "ended_at", "session_duration_seconds", "platform", "device_type"]],
  ["game_launches", "Входы в систему", "Запуски игр", "Все игры внутри сессий: тип, вид, статус, начало, окончание, длительность, очки и достигнутый уровень.", "1GisUfNPaIn-KTL0fEAJ9YxrxmORl_NJ4a70lPHngIEI", "Запуски_игр", "game_launch_id", ["game_launch_id", "session_id", "client_id", "game_type", "game_name", "game_status", "started_at", "ended_at", "duration_seconds", "points_earned", "level_reached"]],
  ["completed_games", "Пройденные уровни", "Завершённые игры", "Завершённые прохождения с клиентом, сессией, запуском, видом игры, датой, очками и уровнем.", "1Cz9qqlD5s7rTeCjpyKov07UaMyrOs2ViwvL5iGvEHfo", "Завершенные_игры", "completed_game_id", ["completed_game_id", "game_launch_id", "session_id", "client_id", "game_type", "game_name", "completed_at", "points_earned", "level_completed"]],
  ["session_status_logs", "Статусы сессии", "Логи статусов", "Хронология запуска сессии, запуска игры, прохождения уровня и завершения сессии.", "15l8P-B6twS_zzn2SrVzPgeDViylimoriidR1QQh7Igg", "Логи_статусов", "log_id", ["log_id", "session_id", "client_id", "event_type", "session_status", "game_launch_id", "game_name", "level_number", "event_at", "elapsed_seconds", "points_delta"]],
].map(([key, entity, name, description, sheetId, sheetName, primaryKey, columns]) => ({
  key, entity, name, description, sheetId, sheetName, primaryKey, columns,
} as MetriconCatalogEntry));

export const metriconRelationships = [
  "clients.client_id = все остальные таблицы.client_id",
  "sessions.session_id = game_launches.session_id = completed_games.session_id = session_status_logs.session_id",
  "game_launches.game_launch_id = completed_games.game_launch_id = session_status_logs.game_launch_id",
  "Для каждой премиальной игры клиент находится ровно в одной из двух таблиц: доступ или недоступность.",
  "Клиенты без доступа ко всем трём премиальным играм присутствуют во всех трёх таблицах причин недоступности.",
];

export function catalogSheetUrl(entry: MetriconCatalogEntry) {
  return `https://docs.google.com/spreadsheets/d/${entry.sheetId}/edit`;
}

export function catalogCsvUrl(entry: MetriconCatalogEntry) {
  return `https://docs.google.com/spreadsheets/d/${entry.sheetId}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(entry.sheetName)}`;
}

export function getCatalogEntry(key: string) {
  return metriconDataCatalog.find((entry) => entry.key === key) || null;
}
