import { sendDiscordLog } from "../_shared/discord.ts";
import type { DiscordField } from "../_shared/discord.ts";

// Polls the Supabase Logs API for database and edge function log entries
// and forwards new ones to the matching Discord channels.
//
// Triggered by pg_cron every 5 minutes (see supabase-logs-cron.sql).
//
// Required Edge Function secrets:
//   SUPABASE_URL             – your project URL (already injected by Supabase)
//   SUPABASE_SERVICE_ROLE_KEY – service role key (already injected by Supabase)
//   SUPABASE_PROJECT_REF     – your project ref (e.g. egggnxmzxbqdsqqlnvig)

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function clip(value: string, max: number): string {
  const text = String(value ?? "").trim();
  return text.length > max ? text.slice(0, max - 1) + "…" : text;
}

// ── Supabase Logs API ─────────────────────────────────────────────────────────

type LogCollection = "postgres" | "edge_logs";

interface LogEntry {
  id: string;
  timestamp: number; // microseconds since epoch
  event_message: string;
  metadata?: unknown;
}

interface LogsResponse {
  result: LogEntry[];
}

async function fetchLogs(
  collection: LogCollection,
  projectRef: string,
  serviceRoleKey: string,
  isoFrom: string,
  isoTo: string,
): Promise<LogEntry[]> {
  // The Logs API accepts SQL-like queries via the Management API.
  // We query the last window and filter to errors/warnings to keep noise low.
  const queries: Record<LogCollection, string> = {
    postgres: `
      SELECT id, timestamp, event_message, metadata
      FROM postgres_logs
      WHERE timestamp >= '${isoFrom}'
        AND timestamp <  '${isoTo}'
        AND (
          metadata ->> 'error_severity' IN ('ERROR','FATAL','PANIC','WARNING')
          OR event_message ILIKE '%error%'
          OR event_message ILIKE '%fatal%'
        )
      ORDER BY timestamp DESC
      LIMIT 25
    `.trim(),
    edge_logs: `
      SELECT id, timestamp, event_message, metadata
      FROM edge_logs
      WHERE timestamp >= '${isoFrom}'
        AND timestamp <  '${isoTo}'
        AND (
          metadata ->> 'level' IN ('error', 'warning')
          OR event_message ILIKE '%error%'
          OR event_message ILIKE '%uncaught%'
          OR event_message ILIKE '%failed%'
        )
      ORDER BY timestamp DESC
      LIMIT 25
    `.trim(),
  };

  const url = `https://api.supabase.com/v1/projects/${projectRef}/analytics/endpoints/logs.all`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${serviceRoleKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ sql: queries[collection] }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Logs API (${collection}) ${res.status}: ${text}`);
  }

  const data = await res.json() as LogsResponse;
  return data.result ?? [];
}

// ── Formatters ────────────────────────────────────────────────────────────────

function formatDbLog(entry: LogEntry): { title: string; fields: DiscordField[]; color: number } {
  const meta = entry.metadata as Record<string, unknown> | undefined;
  const severity = String(meta?.error_severity ?? "LOG");
  const query = String(meta?.query ?? "");
  const detail = String(meta?.detail ?? "");
  const hint = String(meta?.hint ?? "");
  const context = String(meta?.where ?? "");
  const duration = meta?.duration_ms != null ? `${meta.duration_ms}ms` : null;

  const color = severity === "FATAL" || severity === "PANIC" ? 0xdc2626
    : severity === "ERROR" ? 0xef4444
    : 0xf59e0b; // WARNING

  const ts = new Date(entry.timestamp / 1000).toISOString();

  const fields: DiscordField[] = [
    { name: "Severity", value: severity, inline: true },
    { name: "Time", value: ts, inline: true },
  ];
  if (duration) fields.push({ name: "Duration", value: duration, inline: true });
  if (entry.event_message) fields.push({ name: "Message", value: clip(entry.event_message, 1024) });
  if (query) fields.push({ name: "Query", value: `\`\`\`sql\n${clip(query, 900)}\n\`\`\`` });
  if (detail) fields.push({ name: "Detail", value: clip(detail, 512) });
  if (hint) fields.push({ name: "Hint", value: clip(hint, 512) });
  if (context) fields.push({ name: "Context", value: clip(context, 512) });

  return {
    title: clip(`DB ${severity}: ${entry.event_message}`, 256),
    fields,
    color,
  };
}

function formatEdgeLog(entry: LogEntry): { title: string; fields: DiscordField[]; color: number } {
  const meta = entry.metadata as Record<string, unknown> | undefined;
  const level = String(meta?.level ?? "error");
  const functionId = String(meta?.function_id ?? "");
  const executionId = String(meta?.execution_id ?? "").slice(0, 8);
  const statusCode = meta?.response?.status_code != null
    ? String((meta.response as Record<string, unknown>).status_code)
    : null;
  const deploymentId = String(meta?.deployment_id ?? "").slice(0, 8);

  const color = level === "error" ? 0xef4444 : 0xf59e0b;
  const ts = new Date(entry.timestamp / 1000).toISOString();

  const fields: DiscordField[] = [
    { name: "Level", value: level, inline: true },
    { name: "Time", value: ts, inline: true },
  ];
  if (functionId) fields.push({ name: "Function", value: functionId, inline: true });
  if (statusCode) fields.push({ name: "Status", value: statusCode, inline: true });
  if (executionId) fields.push({ name: "Execution ID", value: executionId, inline: true });
  if (deploymentId) fields.push({ name: "Deployment", value: deploymentId, inline: true });
  if (entry.event_message) fields.push({ name: "Message", value: clip(entry.event_message, 1024) });

  return {
    title: clip(`Edge ${level}: ${entry.event_message}`, 256),
    fields,
    color,
  };
}

// ── Entry point ───────────────────────────────────────────────────────────────

Deno.serve(async (request) => {
  if (request.method !== "POST" && request.method !== "GET") {
    return json({ error: "Method not allowed" }, 405);
  }

  const projectRef = Deno.env.get("SUPABASE_PROJECT_REF");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  if (!projectRef || !serviceRoleKey) {
    return json({ error: "Missing SUPABASE_PROJECT_REF or SUPABASE_SERVICE_ROLE_KEY" }, 500);
  }

  // Poll the last 5 minutes of logs (matches the pg_cron interval).
  const now = new Date();
  const fiveMinutesAgo = new Date(now.getTime() - 5 * 60 * 1000);
  const isoTo = now.toISOString();
  const isoFrom = fiveMinutesAgo.toISOString();

  const results = { db: 0, edge: 0, errors: [] as string[] };

  // ── Database logs ──
  try {
    const dbEntries = await fetchLogs("postgres", projectRef, serviceRoleKey, isoFrom, isoTo);
    for (const entry of dbEntries) {
      const { title, fields, color } = formatDbLog(entry);
      await sendDiscordLog("db-logs", title, fields, color);
      results.db++;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    results.errors.push(`db: ${msg}`);
    console.error("supabase-logs db fetch failed:", err);
  }

  // ── Edge Function logs ──
  try {
    const edgeEntries = await fetchLogs("edge_logs", projectRef, serviceRoleKey, isoFrom, isoTo);
    for (const entry of edgeEntries) {
      const { title, fields, color } = formatEdgeLog(entry);
      await sendDiscordLog("edge-logs", title, fields, color);
      results.edge++;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    results.errors.push(`edge: ${msg}`);
    console.error("supabase-logs edge fetch failed:", err);
  }

  return json({ ok: true, ...results });
});
