import { callSupabaseRpc } from "../_shared/supabase-rpc.ts";
import { sendDiscordLog } from "../_shared/discord.ts";

// Lets approved staff update the public Statuspage (components and incidents)
// from the staff portal. The Statuspage API key is page-level admin with no
// read-only variant, so it never leaves the server: the portal sends only the
// staff member's Supabase session, and this function checks the same
// portal_allowed_emails allowlist the rest of the portal uses.

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const STATUSPAGE_API = "https://api.statuspage.io/v1";

const COMPONENT_STATUSES = [
  "operational",
  "degraded_performance",
  "partial_outage",
  "major_outage",
  "under_maintenance",
];

const INCIDENT_STATUSES = ["investigating", "identified", "monitoring"];
const IMPACTS = ["none", "minor", "major", "critical", "maintenance"];

interface ComponentRow {
  id: string;
  name: string;
  status: string;
  group_id: string | null;
  position: number | null;
  updated_at?: string | null;
  group?: boolean;
}

interface IncidentRow {
  id: string;
  name: string;
  status: string;
  impact: string | null;
  created_at: string | null;
  shortlink: string | null;
  incident_updates?: Array<{ body: string; created_at: string }>;
  components?: Array<{ id: string; name: string; status: string }>;
}

class StatuspageError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders },
  });
}

async function getUserEmail(request: Request): Promise<string> {
  const auth = request.headers.get("Authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token) throw new Error("Missing authorization");

  const projectUrl = Deno.env.get("SUPABASE_URL");
  const apikey = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  if (!projectUrl) throw new Error("Missing SUPABASE_URL");

  const response = await fetch(`${projectUrl.replace(/\/+$/, "")}/auth/v1/user`, {
    headers: {
      Authorization: `Bearer ${token}`,
      apikey: apikey || token,
    },
  });
  if (!response.ok) throw new Error("Invalid session");
  const user = await response.json();
  const email = typeof user?.email === "string" ? user.email : "";
  if (!email) throw new Error("Invalid session");
  return email;
}

function statuspageConfig(): { key: string; pageId: string } {
  const key = Deno.env.get("STATUSPAGE_API_KEY") || "";
  const pageId = Deno.env.get("STATUSPAGE_PAGE_ID") || "";
  if (!key || !pageId) {
    throw new StatuspageError(
      "Status editing is not set up yet. Add STATUSPAGE_API_KEY and STATUSPAGE_PAGE_ID as Edge Function secrets.",
      503,
    );
  }
  return { key, pageId };
}

async function statuspage<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { key, pageId } = statuspageConfig();
  const response = await fetch(`${STATUSPAGE_API}/pages/${encodeURIComponent(pageId)}${path}`, {
    ...init,
    headers: {
      Authorization: `OAuth ${key}`,
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
  });

  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!response.ok) {
    let message = `Statuspage request failed (${response.status})`;
    if (data && typeof data === "object" && "error" in data) {
      message = String((data as { error: unknown }).error);
    } else if (typeof data === "string" && data.trim()) {
      message = data.trim().slice(0, 300);
    }
    throw new StatuspageError(message, response.status);
  }

  return data as T;
}

/** "major_outage" -> "Major outage", for log fields. */
function statusLabel(value: string): string {
  const text = String(value || "").replace(/_/g, " ").trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : "—";
}

function pickComponentStatuses(value: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!value || typeof value !== "object") return out;
  for (const [id, status] of Object.entries(value as Record<string, unknown>)) {
    const cleanId = String(id || "").trim();
    const cleanStatus = String(status || "").trim();
    if (!cleanId || !COMPONENT_STATUSES.includes(cleanStatus)) continue;
    out[cleanId] = cleanStatus;
  }
  return out;
}

/**
 * Components an incident should hand back to operational when it is resolved.
 * Only components still off operational are returned, and a component is left
 * alone while another open incident still lists it, so resolving one incident
 * cannot clear an outage that a different incident owns.
 */
async function componentsToRestore(incidentId: string): Promise<ComponentRow[]> {
  const [incident, components, incidents] = await Promise.all([
    statuspage<IncidentRow>(`/incidents/${encodeURIComponent(incidentId)}`),
    statuspage<ComponentRow[]>("/components"),
    statuspage<IncidentRow[]>("/incidents"),
  ]);

  const affected = new Set((incident.components || []).map(component => component.id));
  if (!affected.size) return [];

  const ownedByOtherIncident = new Set<string>();
  for (const other of incidents || []) {
    if (other.id === incidentId) continue;
    if (other.status === "resolved" || other.status === "postmortem") continue;
    for (const component of other.components || []) ownedByOtherIncident.add(component.id);
  }

  return (components || []).filter(component =>
    affected.has(component.id) &&
    !ownedByOtherIncident.has(component.id) &&
    component.status !== "operational"
  );
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);

  let staffEmail: string;
  try {
    staffEmail = await getUserEmail(request);
  } catch {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  try {
    const allowed = await callSupabaseRpc<boolean>("portal_email_allowed", { p_email: staffEmail });
    if (!allowed) return jsonResponse({ error: "Not authorized" }, 403);
  } catch (error) {
    console.error("Portal access check failed:", error);
    return jsonResponse({ error: "Could not verify portal access" }, 500);
  }

  // Shop-limited staff keep their own reservations portal; status page changes
  // stay with the main portal.
  try {
    const staffBranch = await callSupabaseRpc<string | null>("portal_email_branch", {
      p_email: staffEmail,
    });
    if (staffBranch && staffBranch !== "main") {
      return jsonResponse({ error: "Not authorized for the main portal" }, 403);
    }
  } catch (error) {
    // Older projects without portal_email_branch keep the previous behaviour.
    console.warn("Branch check unavailable:", error);
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: "Invalid request body" }, 400);
  }

  const action = String(body.action || "list");

  try {
    if (action === "list") {
      const [components, incidents] = await Promise.all([
        statuspage<ComponentRow[]>("/components"),
        statuspage<IncidentRow[]>("/incidents"),
      ]);
      return jsonResponse({
        components: (components || [])
          .filter(component => !component.group)
          .map(component => ({
            id: component.id,
            name: component.name,
            status: component.status,
            position: component.position,
            // Statuspage bumps this when the component status changes, so the
            // portal can show how long it has been off operational.
            updated_at: component.updated_at || null,
          })),
        incidents: (incidents || [])
          .filter(incident => incident.status !== "resolved" && incident.status !== "postmortem")
          .map(incident => ({
            id: incident.id,
            name: incident.name,
            status: incident.status,
            impact: incident.impact,
            created_at: incident.created_at,
            shortlink: incident.shortlink,
            update: incident.incident_updates?.[0]?.body || "",
            components: (incident.components || []).map(component => component.name),
          })),
        statuses: { components: COMPONENT_STATUSES, incidents: INCIDENT_STATUSES, impacts: IMPACTS },
      }, 200);
    }

    if (action === "set-component-status") {
      const componentId = String(body.component_id || "").trim();
      const status = String(body.status || "").trim();
      if (!componentId) return jsonResponse({ error: "A component is required" }, 400);
      if (!COMPONENT_STATUSES.includes(status)) {
        return jsonResponse({ error: "That component status is not valid" }, 400);
      }
      const updated = await statuspage<ComponentRow>(
        `/components/${encodeURIComponent(componentId)}`,
        { method: "PATCH", body: JSON.stringify({ component: { status } }) },
      );
      await sendDiscordLog("status", "Status page component updated", [
        { name: "Component", value: updated.name, inline: true },
        { name: "New status", value: statusLabel(updated.status), inline: true },
        { name: "Changed by", value: staffEmail },
      ], 0x0ea5e9);
      return jsonResponse({
        component: { id: updated.id, name: updated.name, status: updated.status },
      }, 200);
    }

    if (action === "create-incident") {
      const name = String(body.name || "").trim();
      const message = String(body.message || "").trim();
      const status = String(body.status || "investigating").trim();
      const impact = String(body.impact || "minor").trim();
      if (!name) return jsonResponse({ error: "A title is required" }, 400);
      if (!message) return jsonResponse({ error: "A message is required" }, 400);
      if (!INCIDENT_STATUSES.includes(status)) {
        return jsonResponse({ error: "That incident status is not valid" }, 400);
      }
      if (!IMPACTS.includes(impact)) {
        return jsonResponse({ error: "That impact is not valid" }, 400);
      }

      const components = pickComponentStatuses(body.components);
      const componentIds = Object.keys(components);
      const incident: Record<string, unknown> = { name, status, impact_override: impact, body: message };
      if (componentIds.length) {
        incident.component_ids = componentIds;
        incident.components = components;
      }

      const created = await statuspage<IncidentRow>("/incidents", {
        method: "POST",
        body: JSON.stringify({ incident }),
      });
      const affected = (created.components || [])
        .map(component => `${component.name} (${statusLabel(component.status)})`)
        .join(", ") || componentIds.join(", ");
      await sendDiscordLog("status", "Status page incident posted", [
        { name: "Incident", value: created.name },
        { name: "Status", value: statusLabel(status), inline: true },
        { name: "Impact", value: statusLabel(impact), inline: true },
        { name: "Message", value: message },
        { name: "Components", value: affected || "None affected" },
        { name: "Posted by", value: staffEmail },
      ], 0xf59e0b);
      return jsonResponse({
        incident: { id: created.id, name: created.name, status: created.status },
      }, 200);
    }

    if (action === "update-incident") {
      const incidentId = String(body.incident_id || "").trim();
      const status = String(body.status || "").trim();
      const message = String(body.message || "").trim();
      if (!incidentId) return jsonResponse({ error: "An incident is required" }, 400);
      if (!INCIDENT_STATUSES.includes(status) && status !== "resolved") {
        return jsonResponse({ error: "That incident status is not valid" }, 400);
      }
      if (!message && status !== "resolved") {
        return jsonResponse({ error: "Add a message for this update" }, 400);
      }

      const resolved = status === "resolved";

      // Resolving an incident must not leave its components red on the public
      // page, so they go back to operational in the same request. Reading them
      // is best effort: it must never block the resolution itself.
      let restore: ComponentRow[] = [];
      if (resolved) {
        try {
          restore = await componentsToRestore(incidentId);
        } catch (error) {
          console.error("Could not read the incident's components:", error);
        }
      }

      const incident: Record<string, unknown> = { status };
      if (message) incident.body = message;

      const updated = await statuspage<IncidentRow>(`/incidents/${encodeURIComponent(incidentId)}`, {
        method: "PATCH",
        body: JSON.stringify({ incident }),
      });

      const restored: Array<{ id: string; name: string; was: string }> = [];
      const restoreFailed: string[] = [];
      for (const component of restore) {
        try {
          const patched = await statuspage<ComponentRow>(
            `/components/${encodeURIComponent(component.id)}`,
            { method: "PATCH", body: JSON.stringify({ component: { status: "operational" } }) },
          );
          restored.push({ id: patched.id, name: patched.name, was: component.status });
        } catch (error) {
          console.error(`Could not return component ${component.id} to operational:`, error);
          restoreFailed.push(component.name);
        }
      }

      const updateFields = [
        { name: "Incident", value: updated.name },
        { name: "New status", value: statusLabel(status), inline: true },
        ...(message ? [{ name: "Message", value: message }] : []),
        ...(restored.length
          ? [{
            name: "Back to operational",
            value: restored.map(component => `${component.name} (was ${statusLabel(component.was)})`).join(", "),
          }]
          : []),
        ...(restoreFailed.length ? [{ name: "Still not operational", value: restoreFailed.join(", ") }] : []),
        { name: "Updated by", value: staffEmail },
      ];
      await sendDiscordLog(
        "status",
        resolved ? "Status page incident resolved" : "Status page incident updated",
        updateFields,
        resolved ? 0x22c55e : 0x6366f1,
      );
      return jsonResponse({
        incident: { id: updated.id, name: updated.name, status: updated.status },
        componentsRestored: restored.map(component => ({ id: component.id, name: component.name })),
        componentsFailed: restoreFailed,
      }, 200);
    }

    return jsonResponse({ error: "Unknown action" }, 400);
  } catch (error) {
    if (error instanceof StatuspageError) {
      console.error("Statuspage request failed:", error.message);
      return jsonResponse({ error: error.message }, error.status === 503 ? 503 : 502);
    }
    console.error("Status admin failed:", error);
    return jsonResponse({ error: "Could not reach the status page" }, 502);
  }
});
