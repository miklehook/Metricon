type CompletionPayload = { choices?: Array<{ message?: { content?: string } }>; message?: string; error?: { message?: string } };

async function readProviderJson(response: Response) {
  const raw = await response.text();
  let payload: CompletionPayload;
  try { payload = JSON.parse(raw) as CompletionPayload; }
  catch {
    const detail = raw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 160);
    throw new Error(detail || `Groq вернул некорректный ответ (${response.status || 502})`);
  }
  if (!response.ok) throw new Error(payload.error?.message || payload.message || `Groq вернул ошибку ${response.status}`);
  return payload;
}

export async function completeJson(apiKey: string, messages: Array<{ role: "system" | "user"; content: string }>, maxTokens: number) {
  const requestOptions: RequestInit = {
    method: "POST",
    headers: { accept: "application/json", authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({ model: process.env.GROQ_MODEL || "qwen/qwen3.6-27b", messages, response_format: { type: "json_object" }, reasoning_effort: "none", temperature: 0.1, max_tokens: maxTokens, stream: false }),
  };
  let response = await fetch("https://api.groq.com/openai/v1/chat/completions", requestOptions);
  if (response.status === 429) {
    const rateLimitBody = await response.text();
    const secondsFromBody = Number(rateLimitBody.match(/try again in ([\d.]+)s/i)?.[1] || 0);
    const secondsFromHeader = Number(response.headers.get("retry-after") || 0);
    const waitMs = Math.min(15_000, Math.max(1_000, (secondsFromHeader || secondsFromBody || 2) * 1000 + 500));
    await new Promise((resolve) => setTimeout(resolve, waitMs));
    response = await fetch("https://api.groq.com/openai/v1/chat/completions", requestOptions);
  }
  const payload = await readProviderJson(response);
  const content = payload.choices?.[0]?.message?.content;
  if (!content) throw new Error("Groq вернул пустой ответ");
  return JSON.parse(content) as unknown;
}
