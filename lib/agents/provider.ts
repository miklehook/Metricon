type CompletionPayload = { choices?: Array<{ message?: { content?: string } }>; message?: string; error?: { message?: string } };
type ProviderOptions = { model?: string };
type RateState = { remainingTokens: number | null; resetAt: number };

const DEFAULT_MODEL = "qwen/qwen3.6-27b";
const MAX_ATTEMPTS = 4;
const modelQueues = new Map<string, Promise<void>>();
const rateStates = new Map<string, RateState>();

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseDurationMs(value: string | null) {
  if (!value) return 0;
  const trimmed = value.trim().toLowerCase();
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed) * 1000;
  let milliseconds = 0;
  for (const match of trimmed.matchAll(/([\d.]+)\s*(ms|h|m|s)/g)) {
    const amount = Number(match[1]);
    const unit = match[2];
    milliseconds += amount * (unit === "h" ? 3_600_000 : unit === "m" ? 60_000 : unit === "s" ? 1000 : 1);
  }
  return Number.isFinite(milliseconds) ? milliseconds : 0;
}

function estimateRequestTokens(messages: Array<{ content: string }>, maxTokens: number) {
  const characters = messages.reduce((sum, message) => sum + message.content.length, 0);
  return Math.ceil(characters / 2.5) + maxTokens + 120;
}

function updateRateState(model: string, response: Response) {
  const remainingHeader = response.headers.get("x-ratelimit-remaining-tokens");
  const resetMs = parseDurationMs(response.headers.get("x-ratelimit-reset-tokens"));
  const remaining = remainingHeader === null ? null : Number(remainingHeader);
  if (remaining !== null && Number.isFinite(remaining)) {
    rateStates.set(model, { remainingTokens: remaining, resetAt: Date.now() + resetMs });
  }
}

function retryDelayMs(response: Response, raw: string, attempt: number) {
  const bodySeconds = Number(raw.match(/try again in ([\d.]+)s/i)?.[1] || 0);
  const headerMs = parseDurationMs(response.headers.get("retry-after"));
  const resetMs = parseDurationMs(response.headers.get("x-ratelimit-reset-tokens"));
  const exponentialMs = Math.min(8000, 750 * (2 ** attempt));
  return Math.min(25_000, Math.max(1000, headerMs, resetMs, bodySeconds * 1000, exponentialMs) + Math.round(Math.random() * 650));
}

async function withModelQueue<T>(model: string, task: () => Promise<T>) {
  const previous = modelQueues.get(model) || Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const tail = previous.then(() => gate);
  modelQueues.set(model, tail);
  await previous;
  try {
    return await task();
  } finally {
    release();
    if (modelQueues.get(model) === tail) modelQueues.delete(model);
  }
}

function parsePayload(raw: string) {
  try {
    return JSON.parse(raw) as CompletionPayload;
  } catch {
    return null;
  }
}

function responseDetail(raw: string, status: number) {
  const detail = raw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 160);
  return detail || `Groq вернул некорректный ответ (${status || 502})`;
}

export async function completeJson(
  apiKey: string,
  messages: Array<{ role: "system" | "user"; content: string }>,
  maxTokens: number,
  options: ProviderOptions = {},
) {
  const model = options.model || process.env.GROQ_MODEL || DEFAULT_MODEL;
  return withModelQueue(model, async () => {
    const estimatedTokens = estimateRequestTokens(messages, maxTokens);
    const knownState = rateStates.get(model);
    if (knownState && knownState.remainingTokens !== null && knownState.remainingTokens < estimatedTokens && knownState.resetAt > Date.now()) {
      await sleep(Math.min(25_000, knownState.resetAt - Date.now() + 350 + Math.round(Math.random() * 350)));
    }

    const requestOptions: RequestInit = {
      method: "POST",
      headers: { accept: "application/json", authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        model,
        messages,
        response_format: { type: "json_object" },
        reasoning_effort: model.startsWith("openai/gpt-oss") ? "low" : "none",
        temperature: 0.1,
        max_tokens: maxTokens,
        stream: false,
      }),
    };

    let lastMessage = "Groq временно недоступен";
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      const response = await fetch("https://api.groq.com/openai/v1/chat/completions", requestOptions);
      const raw = await response.text();
      updateRateState(model, response);
      const payload = parsePayload(raw);

      if (response.ok) {
        if (!payload) throw new Error(responseDetail(raw, response.status));
        const content = payload.choices?.[0]?.message?.content;
        if (!content) throw new Error("Groq вернул пустой ответ");
        try {
          return JSON.parse(content) as unknown;
        } catch {
          throw new Error("Groq вернул ответ, который не соответствует JSON-формату агента");
        }
      }

      lastMessage = payload?.error?.message || payload?.message || responseDetail(raw, response.status);
      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || attempt === MAX_ATTEMPTS - 1) break;
      await sleep(retryDelayMs(response, raw, attempt));
    }

    if (/rate limit/i.test(lastMessage)) {
      throw new Error("Лимит Groq временно исчерпан. Metricon выполнил повторные попытки; повторите запрос через несколько секунд.");
    }
    throw new Error(lastMessage);
  });
}
