export const runtime = "edge";

type AnalysisRequest = {
  question?: string;
  sourceName?: string;
  rows?: Array<Record<string, unknown>>;
};

type TokenPayload = { access_token?: string; expires_at?: number; message?: string };
type CompletionPayload = {
  choices?: Array<{ message?: { content?: string } }>;
  message?: string;
  error?: { message?: string };
};

const schema = {
  type: "object",
  additionalProperties: false,
  required: ["title", "summary", "metrics", "chart", "insights", "followUps"],
  properties: {
    title: { type: "string" },
    summary: { type: "string" },
    metrics: { type: "array", maxItems: 4, items: { type: "object", additionalProperties: false, required: ["label", "value", "change", "direction"], properties: { label: { type: "string" }, value: { type: "string" }, change: { type: "string" }, direction: { type: "string", enum: ["up", "down", "neutral"] } } } },
    chart: { type: "object", additionalProperties: false, required: ["title", "type", "labels", "series"], properties: { title: { type: "string" }, type: { type: "string", enum: ["bar", "line"] }, labels: { type: "array", maxItems: 12, items: { type: "string" } }, series: { type: "array", maxItems: 12, items: { type: "number" } } } },
    insights: { type: "array", maxItems: 4, items: { type: "object", additionalProperties: false, required: ["title", "description", "priority"], properties: { title: { type: "string" }, description: { type: "string" }, priority: { type: "string", enum: ["high", "medium", "low"] } } } },
    followUps: { type: "array", maxItems: 3, items: { type: "string" } },
  },
};

let tokenCache: { value: string; expiresAt: number } | null = null;

function providerError(payload: CompletionPayload | TokenPayload, fallback: string) {
  if ("error" in payload && payload.error?.message) return payload.error.message;
  return payload.message || fallback;
}

async function getAccessToken(forceRefresh = false) {
  if (!forceRefresh && tokenCache && tokenCache.expiresAt > Date.now() + 60_000) {
    return tokenCache.value;
  }

  const credentials = process.env.GIGACHAT_CREDENTIALS?.replace(/^Basic\s+/i, "").trim();
  if (!credentials) throw new Error("Ключ авторизации GigaChat не настроен");

  const response = await fetch("https://ngw.devices.sberbank.ru:9443/api/v2/oauth", {
    method: "POST",
    headers: {
      accept: "application/json",
      authorization: `Basic ${credentials}`,
      "content-type": "application/x-www-form-urlencoded",
      RqUID: crypto.randomUUID(),
    },
    body: new URLSearchParams({ scope: process.env.GIGACHAT_SCOPE || "GIGACHAT_API_PERS" }),
  });
  const payload = await response.json() as TokenPayload;
  if (!response.ok || !payload.access_token) {
    throw new Error(providerError(payload, "GigaChat не выдал токен доступа"));
  }

  const rawExpiry = payload.expires_at || Date.now() + 29 * 60_000;
  const expiresAt = rawExpiry < 10_000_000_000 ? rawExpiry * 1000 : rawExpiry;
  tokenCache = { value: payload.access_token, expiresAt };
  return tokenCache.value;
}

async function requestAnalysis(prompt: string, forceRefresh = false) {
  const accessToken = await getAccessToken(forceRefresh);
  return fetch("https://api.giga.chat/v1/chat/completions", {
    method: "POST",
    headers: {
      accept: "application/json",
      authorization: `Bearer ${accessToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: process.env.GIGACHAT_MODEL || "GigaChat-2-Max",
      messages: [{ role: "user", content: prompt }],
      response_format: { type: "json_schema", schema, strict: true },
    }),
  });
}

export async function POST(request: Request) {
  try {
    const body = await request.json() as AnalysisRequest;
    const rows = body.rows?.slice(0, 250) || [];
    if (!rows.length) return Response.json({ error: "Сначала загрузите данные" }, { status: 400 });
    if (!process.env.GIGACHAT_CREDENTIALS) return Response.json({ error: "Ключ авторизации GigaChat не настроен" }, { status: 503 });

    const columns = Object.keys(rows[0] || {});
    const prompt = `Ты — продуктовый аналитик. Ответь на вопрос пользователя по таблице и подготовь понятный дашборд на русском языке. Не выдумывай факты. Для метрик используй компактные значения и укажи изменение только если его можно обосновать данными.\nИсточник: ${body.sourceName || "Таблица"}\nВопрос: ${body.question || "Что самое важное в этих данных?"}\nКолонки: ${columns.join(", ")}\nСтроки JSON: ${JSON.stringify(rows)}`;

    let response = await requestAnalysis(prompt);
    if (response.status === 401) response = await requestAnalysis(prompt, true);

    const payload = await response.json() as CompletionPayload;
    if (!response.ok) {
      return Response.json({ error: providerError(payload, "GigaChat не смог выполнить анализ") }, { status: response.status });
    }

    const text = payload.choices?.[0]?.message?.content;
    if (!text) throw new Error("GigaChat вернул пустой ответ");
    return Response.json(JSON.parse(text));
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Не удалось выполнить анализ" }, { status: 500 });
  }
}
