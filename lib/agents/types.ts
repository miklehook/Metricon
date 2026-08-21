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
  searchBrief: SearchBrief;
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
  responseKind?: "general" | "capabilities" | "catalog" | "schema" | "knowledge" | "learning" | "data";
  routingExplanation?: string;
  agentTrace?: AgentTrace[];
};
export const metriconAgents = {
  nexus: { id: "nexus", name: "NEXUS", role: "Диалог, каталог данных и поисковый бриф" },
  cipher: { id: "cipher", name: "CIPHER", role: "Логика SQL и безопасный SELECT" },
  prism: { id: "prism", name: "PRISM", role: "Диаграммы, метрики и текстовые инсайты" },
} as const;
