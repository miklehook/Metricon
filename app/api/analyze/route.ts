export const runtime = "edge";

type AnalysisRequest = {
  question?: string;
  sourceName?: string;
  rows?: Array<Record<string, unknown>>;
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

function outputText(payload: Record<string, unknown>) {
  if (typeof payload.output_text === "string") return payload.output_text;
  const output = Array.isArray(payload.output) ? payload.output : [];
  for (const item of output as Array<{ content?: Array<{ type?: string; text?: string }> }>) {
    const text = item.content?.find((content) => content.type === "output_text")?.text;
    if (text) return text;
  }
  return "";
}

export async function POST(request: Request) {
  try {
    const body = await request.json() as AnalysisRequest;
    const rows = body.rows?.slice(0, 250) || [];
    if (!rows.length) return Response.json({ error: "Сначала загрузите данные" }, { status: 400 });
    if (!process.env.OPENAI_API_KEY) return Response.json({ error: "AI‑ключ не настроен" }, { status: 503 });
    const columns = Object.keys(rows[0] || {});
    const prompt = `Ты — продуктовый аналитик. Ответь на вопрос пользователя по таблице и подготовь понятный дашборд на русском языке. Не выдумывай факты. Для метрик используй компактные значения и укажи изменение только если его можно обосновать данными.\nИсточник: ${body.sourceName || "Таблица"}\nВопрос: ${body.question || "Что самое важное в этих данных?"}\nКолонки: ${columns.join(", ")}\nСтроки JSON: ${JSON.stringify(rows)}`;
    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { authorization: `Bearer ${process.env.OPENAI_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: "gpt-5.6-luna",
        input: prompt,
        reasoning: { effort: "low" },
        text: { format: { type: "json_schema", name: "metricon_analysis", strict: true, schema } },
      }),
    });
    const payload = await response.json() as Record<string, unknown>;
    if (!response.ok) {
      const message = (payload.error as { message?: string } | undefined)?.message || "OpenAI не смог выполнить анализ";
      return Response.json({ error: message }, { status: response.status });
    }
    const text = outputText(payload);
    if (!text) throw new Error("Модель вернула пустой ответ");
    return Response.json(JSON.parse(text));
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Не удалось выполнить анализ" }, { status: 500 });
  }
}
