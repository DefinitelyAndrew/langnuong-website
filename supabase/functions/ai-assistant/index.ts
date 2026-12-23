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
const DEFAULT_MODEL = Deno.env.get("GEMINI_MODEL") || "gemini-3.8-flash";
const KNOWLEDGE_CACHE_MS = 120000;
const MAX_MESSAGES = 16;
const MAX_MESSAGE_CHARS = 1500;
const MAX_TOTAL_CHARS = 8000;
const RATE_LIMIT_MAX = 20;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;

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
 * leaving an open AI endpoint that anyone can spend the API key on.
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

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);
  if (!isAllowedOrigin(request)) return jsonResponse({ error: "Forbidden" }, 403);

  const apiKey = Deno.env.get("GEMINI_API_KEY") || "";
  if (!apiKey) {
    return jsonResponse({ error: "The AI assistant is not set up yet. Please call 9632 6039." }, 503);
  }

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

  const contents = messages.map((message) => ({
    role: message.role === "assistant" ? "model" : "user",
    parts: [{ text: message.content }],
  }));

  let geminiResponse: Response;
  try {
    geminiResponse = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${
        encodeURIComponent(DEFAULT_MODEL)
      }:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemText }] },
          contents,
          generationConfig: {
            temperature: 0.3,
            maxOutputTokens: 700,
          },
        }),
      },
    );
  } catch (error) {
    console.error("AI request failed:", error);
    await sendDiscordFailure("AI assistant request failed", [
      { name: "Page", value: page || "—" },
      { name: "Error", value: String(error).slice(0, 400) },
    ]);
    return jsonResponse({ error: "The AI assistant is unavailable right now. Please try again later." }, 502);
  }

  if (!geminiResponse.ok) {
    const detail = await geminiResponse.text().catch(() => "");
    console.error(`AI service error ${geminiResponse.status}:`, detail.slice(0, 500));
    if (geminiResponse.status === 429) {
      return jsonResponse({ error: "The AI assistant is busy right now. Please try again in a moment." }, 503);
    }
    await sendDiscordFailure("AI assistant service error", [
      { name: "Page", value: page || "—" },
      { name: "Status", value: String(geminiResponse.status) },
      { name: "Detail", value: detail.slice(0, 400) || "—" },
    ]);
    return jsonResponse({ error: "The AI assistant is unavailable right now. Please try again later." }, 502);
  }

  const data = await geminiResponse.json().catch(() => null);
  const parts = data?.candidates?.[0]?.content?.parts;
  const reply = Array.isArray(parts)
    ? parts.map((part: { text?: unknown }) => (typeof part?.text === "string" ? part.text : "")).join("").trim()
    : "";

  if (!reply) {
    return jsonResponse({
      reply: "Sorry, I could not answer that. Please call 9632 6039 or email langnuonggroup.sg@gmail.com.",
    });
  }

  return jsonResponse({ reply }, 200);
});
