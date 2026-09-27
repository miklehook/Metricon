export type SqlLogicStep = { title: string; detail: string };
export type SqlPlan = { sql: string; explanation: string; logicSteps: SqlLogicStep[] };
export type SearchBrief = {
  objective: string;
  metrics: string[];
  dimensions: string[];
  filters: string[];
  timeContext: string;
  candidateFields: string[];
  candidateSourceIds: string[];
};
export type RequestRoute = {
  route: "general" | "data";
  visualization: "chart" | "text";
  reason: string;
  resolvedQuestion: string;
  reusePreviousResult: boolean;
  reuseReason: string;
  searchBrief: SearchBrief;
};
export type NexusMemoryContext = {
  recentMessages: Array<{ role: "user" | "agent"; text: string }>;
  lastQuestion: string;
  lastAnswerSummary: string;
  lastSourceIds: string[];
  lastRows: Array<Record<string, unknown>>;
  lastResultRowCount: number;
  lastSql: string;
};
export type AgentTrace = {
  id: "nexus" | "cipher" | "prism";
  name: "NEXUS" | "CIPHER" | "PRISM";
  role: string;
  status: "completed" | "skipped";
  output: string;
};
export type DashboardAnalysis = {
  intent: "overview" | "trend" | "comparison" | "composition" | "anomaly" | "drivers" | "correlation" | "distribution" | "forecast" | "recommendation" | "data_quality";
  confidence: "high" | "medium" | "low";
  usedColumns: string[];
  limitations: string[];
  viewMode: "chart" | "text";
  title: string;
  summary: string;
  metrics: Array<{ label: string; value: string; change: string; direction: "up" | "down" | "neutral" }>;
  charts: Array<{ title: string; type: "bar" | "line" | "area" | "donut" | "scatter" | "histogram"; labels: string[]; datasets: Array<{ label: string; values: number[] }>; xValues: number[]; reason: string }>;
  insights: Array<{ title: string; description: string; priority: "high" | "medium" | "low" }>;
  followUps: string[];
  sqlQuery?: string;
  sqlExplanation?: string;
  sqlLogic?: SqlLogicStep[];
  resultRowCount?: number;
  responseKind?: "general" | "capabilities" | "catalog" | "schema" | "knowledge" | "learning" | "table_registration" | "data";
  routingExplanation?: string;
  agentTrace?: AgentTrace[];
  needsClarification?: boolean;
  clarificationQuestion?: string;
  prismAttempts?: number;
  prismRecovered?: boolean;
  prismContextMessageCount?: number;
};
export type NexusHandoff = {
  mode: "cipher_result" | "direct_answer" | "provided_rows";
  question: string;
  objective: string;
  routingReason: string;
  presentation: "chart" | "text";
  sourceNames: string[];
  resultRowCount: number;
  columns: string[];
  rows: Array<Record<string, unknown>>;
  conversationHistory: Array<{ role: "user" | "agent"; text: string }>;
  brief: SearchBrief | null;
  cipher: SqlPlan | null;
  directAnswer: Pick<DashboardAnalysis, "intent" | "confidence" | "usedColumns" | "limitations" | "title" | "summary" | "metrics" | "insights" | "followUps" | "responseKind" | "routingExplanation" | "sqlLogic"> | null;
};
export const metriconAgents = {
  nexus: { id: "nexus", name: "NEXUS", role: "Диалог, координация и передача результатов" },
  cipher: { id: "cipher", name: "CIPHER", role: "Логика SQL и безопасный SELECT" },
  prism: { id: "prism", name: "PRISM", role: "Диаграммы, метрики и текстовые инсайты" },
} as const;
