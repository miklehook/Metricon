export const runtime = "edge";

type AnalysisRequest = {
  question?: string;
  sourceName?: string;
  rows?: Array<Record<string, unknown>>;
};

type CompletionPayload = {
  choices?: Array<{ message?: { content?: string } }>;
  message?: string;
  error?: { message?: string };
};

type DashboardAnalysis = {
  title: string;
  summary: string;
  metrics: Array<{ label: string; value: string; change: string; direction: "up" | "down" | "neutral" }>;
  chart: { title: string; type: "bar" | "line"; labels: string[]; series: number[] };
  insights: Array<{ title: string; description: string; priority: "high" | "medium" | "low" }>;
  followUps: string[];
};

function providerError(payload: CompletionPayload, fallback: string) {
  return payload.error?.message || payload.message || fallback;
}

async function readProviderJson(response: Response) {
  const raw = await response.text();
  let payload: CompletionPayload;
  try {
    payload = JSON.parse(raw) as CompletionPayload;
  } catch {
    const detail = raw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 160);
    throw new Error(detail || `DeepSeek вернул некорректный ответ (${response.status || 502})`);
  }
  if (!response.ok) throw new Error(providerError(payload, `DeepSeek вернул ошибку ${response.status}`));
  return payload;
}

function isDashboardAnalysis(value: unknown): value is DashboardAnalysis {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<DashboardAnalysis>;
  return typeof item.title === "string" && typeof item.summary === "string"
    && Array.isArray(item.metrics) && Array.isArray(item.insights) && Array.isArray(item.followUps)
    && Boolean(item.chart) && Array.isArray(item.chart?.labels) && Array.isArray(item.chart?.series);
}

export async function POST(request: Request) {
  try {
    const body = await request.json() as AnalysisRequest;
    const rows = body.rows?.slice(0, 250) || [];
    if (!rows.length) return Response.json({ error: "Сначала загрузите данные" }, { status: 400 });

    const apiKey = process.env.DEEPSEEK_API_KEY?.trim();
    if (!apiKey) return Response.json({ error: "DeepSeek API key не настроен" }, { status: 503 });

    const columns = Object.keys(rows[0] || {});
    const systemPrompt = `Ты — продуктовый аналитик. Верни только валидный JSON-объект без markdown. Не выдумывай факты. Ответ должен строго иметь такую структуру: {"title":"string","summary":"string","metrics":[{"label":"string","value":"string","change":"string","direction":"up|down|neutral"}],"chart":{"title":"string","type":"bar|line","labels":["string"],"series":[0]},"insights":[{"title":"string","description":"string","priority":"high|medium|low"}],"followUps":["string"]}. Ограничения: не более 4 metrics, 12 точек chart, 4 insights и 3 followUps; labels и series одинаковой длины. Все тексты на русском языке.`;
    const userPrompt = `Проанализируй таблицу и подготовь дашборд.\nИсточник: ${body.sourceName || "Таблица"}\nВопрос: ${body.question || "Что самое важное в этих данных?"}\nКолонки: ${columns.join(", ")}\nСтроки JSON: ${JSON.stringify(rows)}`;

    const response = await fetch("https://api.deepseek.com/chat/completions", {
      method: "POST",
      headers: {
        accept: "application/json",
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: process.env.DEEPSEEK_MODEL || "deepseek-v4-flash",
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        response_format: { type: "json_object" },
        thinking: { type: "disabled" },
        temperature: 0.2,
        max_tokens: 2200,
        stream: false,
      }),
    });

    const payload = await readProviderJson(response);
    const content = payload.choices?.[0]?.message?.content;
    if (!content) throw new Error("DeepSeek вернул пустой ответ");
    const analysis = JSON.parse(content) as unknown;
    if (!isDashboardAnalysis(analysis)) throw new Error("DeepSeek вернул неполную структуру дашборда");
    return Response.json(analysis);
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Не удалось выполнить анализ" }, { status: 500 });
  }
}
