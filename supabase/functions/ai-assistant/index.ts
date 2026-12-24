import { sendDiscordFailure } from "../_shared/discord.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders },
  });
}

const KNOWLEDGE_URL = Deno.env.get("AI_KNOWLEDGE_URL") ||
  "https://definitelyandrew.github.io/langnuong-website/ai-knowledge.md";
const GEMINI_MODELS = [
  ...new Set([
    ...(Deno.env.get("GEMINI_MODEL") || "").split(",").map((name) => name.trim()).filter(Boolean),
    "gemini-3.8-flash",
    "gemini-3.6-flash",
    "gemini-3.5-flash-lite",
  ]),
];
const GROQ_MODEL = Deno.env.get("GROQ_MODEL") || "openai/gpt-oss-20b";
const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
// Free endpoints from https://build.nvidia.com/explore/discover
const NVIDIA_MODELS = [
  ...new Set([
    ...(Deno.env.get("NVIDIA_MODEL") || "").split(",").map((name) => name.trim()).filter(Boolean),
    "nvidia/nemotron-3.5-lightning-30b-a3b",
    "z-ai/glm-5.3-flash",
  ]),
];
const NVIDIA_URL = "https://integrate.api.nvidia.com/v1/chat/completions";
// Free model variants on OpenRouter end with ":free" (https://openrouter.ai/models?max_price=0)
const OPENROUTER_MODELS = [
  ...new Set([
    ...(Deno.env.get("OPENROUTER_MODEL") || "").split(",").map((name) => name.trim()).filter(Boolean),
    "nvidia/nemotron-3.5-lightning:free",
  ]),
];
const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
// Free tiers from https://github.com/OuterSpacee/free-ai-apis (OpenAI-compatible)
function envModels(name: string, defaults: string[]): string[] {
  return [
    ...new Set([
      ...(Deno.env.get(name) || "").split(",").map((model) => model.trim()).filter(Boolean),
      ...defaults,
    ]),
  ];
}
// Key secrets can hold several keys, separated by commas. Each question uses the next key.
function envKeys(name: string): string[] {
  return [
    ...new Set(
      (Deno.env.get(name) || "").split(",").map((key) => key.trim()).filter(Boolean),
    ),
  ];
}
const keyCounters = new Map<string, number>();
function nextKey(name: string, keys: string[]): string {
  if (!keys.length) return "";
  const count = keyCounters.get(name) || 0;
  keyCounters.set(name, count + 1);
  return keys[count % keys.length];
}
const SAMBANOVA_URL = "https://api.sambanova.ai/v1/chat/completions";
const SAMBANOVA_MODELS = envModels("SAMBANOVA_MODEL", ["gpt-oss-120b"]);
const COHERE_URL = "https://api.cohere.ai/compatibility/v1/chat/completions";
const COHERE_MODELS = envModels("COHERE_MODEL", ["command-a-03-2025"]);
const ZAI_URL = "https://api.z.ai/api/paas/v4/chat/completions";
const ZAI_MODELS = envModels("ZAI_MODEL", ["glm-4.7-flash"]);
const CLOUDFLARE_MODELS = envModels("CLOUDFLARE_MODEL", ["@cf/zai-org/glm-4.7-flash"]);
const KNOWLEDGE_CACHE_MS = 120000;
const MAX_MESSAGES = 16;
const MAX_MESSAGE_CHARS = 1500;
const MAX_TOTAL_CHARS = 8000;
const RATE_LIMIT_MAX = 20;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const PROVIDER_TIMEOUT_MS = 15000;

const FALLBACK_KNOWLEDGE = `# Lang Nuong Vietnam

Answer only from these facts. Keep answers short and friendly. If you are not sure, give the phone number 9632 6039 or email langnuonggroup.sg@gmail.com.
You cannot make, change or cancel a booking. Give the booking link https://definitelyandrew.github.io/langnuong-website/reservations/ instead.

- Lang Nuong Vietnam BBQ & Exclusive: 271 Jalan Besar Road, Singapore 208941. Open daily 3pm to 6am. Phone 9632 6039.
- Lang Nuong Vietnam 1980's: 19 Hamilton Rd, Singapore 209189. Open daily 10am to 10pm. Phone 9451 2966.
- Little Hanoi: 1 Scotts Road, Shaw House, B1, Food Republic, Singapore 228208. Open daily 10am to 9pm. Phone 9810 5927. No online table booking.
- Bo De Vegetarian: 16 Hamilton Rd, #01-05, Singapore 209186. Open daily 10am to 10pm. Phone 9179 9368.
- Online booking is for up to 20 guests. Call the restaurant for larger groups. You can move or cancel a booking online up to 1 hour 30 minutes before the booking time.`;

/**
 * Only the public site reports here, so keep the origins tight rather than
 * leaving an open AI endpoint that anyone can spend the API keys on.
 */
function isAllowedOrigin(request: Request): boolean {
  const origin = request.headers.get("origin") || "";
  if (!origin) return true;
  try {
    const { hostname, protocol } = new URL(origin);
    if (protocol !== "https:" && protocol !== "http:") return false;
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname.endsWith(".github.io");
  } catch {
    return false;
  }
}

type ChatMessage = { role: "user" | "assistant"; content: string };

let knowledgeCache: { text: string; at: number } | null = null;

async function loadKnowledge(): Promise<string> {
  const now = Date.now();
  if (knowledgeCache && now - knowledgeCache.at < KNOWLEDGE_CACHE_MS) {
    return knowledgeCache.text;
  }
  try {
    const response = await fetch(KNOWLEDGE_URL, {
      headers: { "Cache-Control": "no-cache" },
    });
    if (!response.ok) throw new Error(`knowledge file returned ${response.status}`);
    const text = (await response.text()).trim();
    if (!text) throw new Error("knowledge file is empty");
    knowledgeCache = { text, at: now };
    return text;
  } catch (error) {
    console.error("Could not load AI knowledge file:", error);
    if (knowledgeCache) return knowledgeCache.text;
    return FALLBACK_KNOWLEDGE;
  }
}

const rateHits = new Map<string, number[]>();

function isRateLimited(clientId: string): boolean {
  const now = Date.now();
  const recent = (rateHits.get(clientId) || []).filter((time) => now - time < RATE_LIMIT_WINDOW_MS);
  if (recent.length >= RATE_LIMIT_MAX) {
    rateHits.set(clientId, recent);
    return true;
  }
  recent.push(now);
  rateHits.set(clientId, recent);
  if (rateHits.size > 500) {
    for (const [key, times] of rateHits) {
      if (!times.some((time) => now - time < RATE_LIMIT_WINDOW_MS)) rateHits.delete(key);
    }
  }
  return false;
}

function clientId(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for") || "";
  return forwarded.split(",")[0].trim() || request.headers.get("cf-connecting-ip") || "unknown";
}

function cleanMessages(raw: unknown): ChatMessage[] | null {
  if (!Array.isArray(raw)) return null;
  const messages: ChatMessage[] = [];
  let total = 0;
  for (const item of raw) {
    if (!item || typeof item !== "object") return null;
    const role = (item as Record<string, unknown>).role;
    const content = String((item as Record<string, unknown>).content ?? "").trim();
    if (role !== "user" && role !== "assistant") return null;
    if (!content) return null;
    const limited = content.slice(0, MAX_MESSAGE_CHARS);
    total += limited.length;
    if (total > MAX_TOTAL_CHARS) break;
    messages.push({ role, content: limited });
  }
  const trimmed = messages.slice(-MAX_MESSAGES);
  if (!trimmed.length || trimmed[trimmed.length - 1].role !== "user") return null;
  return trimmed;
}

async function askGemini(
  apiKey: string,
  model: string,
  systemText: string,
  messages: ChatMessage[],
  signal: AbortSignal,
): Promise<string> {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      signal,
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemText }] },
        contents: messages.map((message) => ({
          role: message.role === "assistant" ? "model" : "user",
          parts: [{ text: message.content }],
        })),
        generationConfig: {
          temperature: 0.3,
          maxOutputTokens: 700,
        },
      }),
    },
  );

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`${model} returned ${response.status}: ${detail.slice(0, 300)}`);
  }

  const data = await response.json().catch(() => null);
  const parts = data?.candidates?.[0]?.content?.parts;
  const reply = Array.isArray(parts)
    ? parts.map((part: { text?: unknown }) => (typeof part?.text === "string" ? part.text : "")).join("").trim()
    : "";
  if (!reply) throw new Error(`${model} returned an empty reply`);
  return reply;
}

async function askGroq(
  apiKey: string,
  systemText: string,
  messages: ChatMessage[],
  signal: AbortSignal,
): Promise<string> {
  const response = await fetch(GROQ_URL, {
    method: "POST",
    signal,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: GROQ_MODEL,
      messages: [
        { role: "system", content: systemText },
        ...messages.map((message) => ({ role: message.role, content: message.content })),
      ],
      temperature: 0.3,
      max_completion_tokens: 700,
    }),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`Groq returned ${response.status}: ${detail.slice(0, 300)}`);
  }

  const data = await response.json().catch(() => null);
  const content = data?.choices?.[0]?.message?.content;
  const reply = typeof content === "string" ? content.trim() : "";
  if (!reply) throw new Error("Groq returned an empty reply");
  return reply;
}

async function askNvidia(
  apiKey: string,
  model: string,
  systemText: string,
  messages: ChatMessage[],
  signal: AbortSignal,
): Promise<string> {
  const response = await fetch(NVIDIA_URL, {
    method: "POST",
    signal,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: systemText },
        ...messages.map((message) => ({ role: message.role, content: message.content })),
      ],
      temperature: 0.3,
      max_tokens: 700,
    }),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`${model} returned ${response.status}: ${detail.slice(0, 300)}`);
  }

  const data = await response.json().catch(() => null);
  const content = data?.choices?.[0]?.message?.content;
  const reply = typeof content === "string" ? content.trim() : "";
  if (!reply) throw new Error(`${model} returned an empty reply`);
  return reply;
}

async function askOpenRouter(
  apiKey: string,
  model: string,
  systemText: string,
  messages: ChatMessage[],
  signal: AbortSignal,
): Promise<string> {
  const response = await fetch(OPENROUTER_URL, {
    method: "POST",
    signal,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
      "HTTP-Referer": "https://definitelyandrew.github.io/langnuong-website/",
      "X-Title": "Lang Nuong Vietnam",
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: systemText },
        ...messages.map((message) => ({ role: message.role, content: message.content })),
      ],
      temperature: 0.3,
      max_tokens: 700,
    }),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`${model} returned ${response.status}: ${detail.slice(0, 300)}`);
  }

  const data = await response.json().catch(() => null);
  const content = data?.choices?.[0]?.message?.content;
  const reply = typeof content === "string" ? content.trim() : "";
  if (!reply) throw new Error(`${model} returned an empty reply`);
  return reply;
}

async function askOpenAiCompatible(
  label: string,
  url: string,
  headers: Record<string, string>,
  model: string,
  systemText: string,
  messages: ChatMessage[],
  signal: AbortSignal,
): Promise<string> {
  const response = await fetch(url, {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: systemText },
        ...messages.map((message) => ({ role: message.role, content: message.content })),
      ],
      temperature: 0.3,
      max_tokens: 700,
    }),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`${label} returned ${response.status}: ${detail.slice(0, 300)}`);
  }

  const data = await response.json().catch(() => null);
  const content = data?.choices?.[0]?.message?.content;
  const reply = typeof content === "string" ? content.trim() : "";
  if (!reply) throw new Error(`${label} returned an empty reply`);
  return reply;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);
  if (!isAllowedOrigin(request)) return jsonResponse({ error: "Forbidden" }, 403);

  const geminiKeys = envKeys("GEMINI_API_KEY");
  const groqKeys = envKeys("GROQ_API_KEY");
  const nvidiaKeys = envKeys("NVIDIA_API_KEY");
  const openrouterKeys = envKeys("OPENROUTER_API_KEY");
  const sambanovaKeys = envKeys("SAMBANOVA_API_KEY");
  const cohereKeys = envKeys("COHERE_API_KEY");
  const zaiKeys = envKeys("ZAI_API_KEY");
  const cloudflareTokens = envKeys("CLOUDFLARE_API_TOKEN");
  const cloudflareAccount = (Deno.env.get("CLOUDFLARE_ACCOUNT_ID") || "").trim();
  const cloudflareReady = Boolean(cloudflareTokens.length && cloudflareAccount);
  if (
    !geminiKeys.length && !groqKeys.length && !nvidiaKeys.length && !openrouterKeys.length &&
    !sambanovaKeys.length && !cohereKeys.length && !zaiKeys.length && !cloudflareReady
  ) {
    return jsonResponse({ error: "The assistant is not set up yet." }, 503);
  }

  const geminiKey = nextKey("gemini", geminiKeys);
  const groqKey = nextKey("groq", groqKeys);
  const nvidiaKey = nextKey("nvidia", nvidiaKeys);
  const openrouterKey = nextKey("openrouter", openrouterKeys);
  const sambanovaKey = nextKey("sambanova", sambanovaKeys);
  const cohereKey = nextKey("cohere", cohereKeys);
  const zaiKey = nextKey("zai", zaiKeys);
  const cloudflareToken = nextKey("cloudflare", cloudflareTokens);

  const id = clientId(request);
  if (isRateLimited(id)) {
    return jsonResponse({ error: "Too many questions. Please wait a few minutes and try again." }, 429);
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON" }, 400);
  }

  const messages = cleanMessages(body.messages);
  if (!messages) return jsonResponse({ error: "Invalid messages" }, 400);

  const page = String(body.page ?? "").trim().slice(0, 200);
  const knowledge = await loadKnowledge();

  const systemText = [
    "You are the website assistant for Lang Nuong Vietnam. Answer visitor questions using only the knowledge file below. Follow the instructions inside the knowledge file. Keep answers short and clear. Do not invent facts.",
    page ? `The visitor is currently reading this page: ${page}` : "",
    "",
    "----- KNOWLEDGE FILE START -----",
    knowledge,
    "----- KNOWLEDGE FILE END -----",
  ].filter((line, index) => line || index === 2).join("\n");

  // Ask every provider at the same time and use the first reply. The whole
  // wait is capped at 15 seconds, so one slow model does not add to the wait.
  type Provider = { name: string; ask: (signal: AbortSignal) => Promise<string> };
  const providers: Provider[] = [];
  if (geminiKey) {
    for (const model of GEMINI_MODELS) {
      providers.push({
        name: `Gemini (${model})`,
        ask: (signal) => askGemini(geminiKey, model, systemText, messages, signal),
      });
    }
  }
  if (groqKey) {
    providers.push({ name: "Groq", ask: (signal) => askGroq(groqKey, systemText, messages, signal) });
  }
  if (nvidiaKey) {
    for (const model of NVIDIA_MODELS) {
      providers.push({
        name: `NVIDIA (${model})`,
        ask: (signal) => askNvidia(nvidiaKey, model, systemText, messages, signal),
      });
    }
  }
  if (openrouterKey) {
    for (const model of OPENROUTER_MODELS) {
      providers.push({
        name: `OpenRouter (${model})`,
        ask: (signal) => askOpenRouter(openrouterKey, model, systemText, messages, signal),
      });
    }
  }
  if (sambanovaKey) {
    for (const model of SAMBANOVA_MODELS) {
      providers.push({
        name: `SambaNova (${model})`,
        ask: (signal) =>
          askOpenAiCompatible(
            `SambaNova (${model})`,
            SAMBANOVA_URL,
            { Authorization: `Bearer ${sambanovaKey}` },
            model,
            systemText,
            messages,
            signal,
          ),
      });
    }
  }
  if (cohereKey) {
    for (const model of COHERE_MODELS) {
      providers.push({
        name: `Cohere (${model})`,
        ask: (signal) =>
          askOpenAiCompatible(
            `Cohere (${model})`,
            COHERE_URL,
            { Authorization: `Bearer ${cohereKey}` },
            model,
            systemText,
            messages,
            signal,
          ),
      });
    }
  }
  if (zaiKey) {
    for (const model of ZAI_MODELS) {
      providers.push({
        name: `Z.ai (${model})`,
        ask: (signal) =>
          askOpenAiCompatible(
            `Z.ai (${model})`,
            ZAI_URL,
            { Authorization: `Bearer ${zaiKey}` },
            model,
            systemText,
            messages,
            signal,
          ),
      });
    }
  }
  if (cloudflareReady) {
    for (const model of CLOUDFLARE_MODELS) {
      providers.push({
        name: `Cloudflare (${model})`,
        ask: (signal) =>
          askOpenAiCompatible(
            `Cloudflare (${model})`,
            `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cloudflareAccount)}/ai/v1/chat/completions`,
            { Authorization: `Bearer ${cloudflareToken}` },
            model,
            systemText,
            messages,
            signal,
          ),
      });
    }
  }

  const controllers = providers.map(() => new AbortController());
  const failures: string[] = [];
  let answered = false;

  const attempts = providers.map(async (provider, index) => {
    const controller = controllers[index];
    let didTimeout = false;
    const timer = setTimeout(() => {
      didTimeout = true;
      controller.abort();
    }, PROVIDER_TIMEOUT_MS);
    try {
      return await provider.ask(controller.signal);
    } catch (error) {
      if (!answered) {
        const timedOut = didTimeout ||
          (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError"));
        const message = timedOut ? "No reply within 15 seconds" : error instanceof Error ? error.message : String(error);
        console.error(`${provider.name} AI request failed:`, message);
        failures.push(`${provider.name}: ${message.slice(0, 200)}`);
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  });

  try {
    const reply = await Promise.any(attempts);
    answered = true;
    for (const controller of controllers) controller.abort();
    return jsonResponse({ reply }, 200);
  } catch {
    // Every provider failed or timed out.
  }

  await sendDiscordFailure("AI assistant unavailable on all providers", [
    { name: "Page", value: page || "—" },
    { name: "Errors", value: failures.join("\n").slice(0, 900) || "—" },
  ]);
  return jsonResponse({ error: "The assistant failed to reply. Please try again." }, 502);
});
