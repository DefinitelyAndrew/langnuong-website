import { sendDiscordLog } from "../_shared/discord.ts";
import type { DiscordField } from "../_shared/discord.ts";

// Receives GitHub event payloads from the discord-notify GitHub Actions workflow
// and forwards them as Discord embeds.
//
// Auth: the caller must pass the GITHUB_NOTIFY_SECRET value in the
// X-Notify-Secret header. Add the same value as a GitHub Actions secret called
// GITHUB_NOTIFY_SECRET and as a Supabase Edge Function secret with the same name.

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-notify-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders },
  });
}

function clip(value: string, max: number): string {
  const text = String(value ?? "").trim();
  return text.length > max ? text.slice(0, max - 1) + "…" : text;
}

// ── Push ─────────────────────────────────────────────────────────────────────

interface PushCommit {
  id: string;
  message: string;
  author: { name?: string; username?: string; email?: string } | string;
  added: string[];
  removed: string[];
  modified: string[];
}

function handlePush(body: Record<string, unknown>): {
  channel: "git-pushes" | "git-packages";
  title: string;
  fields: DiscordField[];
  color: number;
} | null {
  const commits = (body.commits as PushCommit[] | undefined) ?? [];
  if (!commits.length) return null;

  const ref = String(body.ref ?? "");
  const branch = ref.startsWith("refs/heads/") ? ref.slice(11) : ref;
  const repo = (body.repository as Record<string, unknown> | undefined)?.full_name ?? "";
  const repoUrl = (body.repository as Record<string, unknown> | undefined)?.html_url ?? "";
  const compareUrl = String(body.compare ?? "");

  // Prefer file lists from the GitHub Compare API (injected by the workflow),
  // which are reliable even for large pushes. Fall back to the per-commit lists
  // from the event payload if the compare fields aren't present.
  const compareAdded = body.compare_added as string[] | undefined;
  const compareRemoved = body.compare_removed as string[] | undefined;
  const compareModified = body.compare_modified as string[] | undefined;

  const added = new Set<string>(compareAdded ?? []);
  const removed = new Set<string>(compareRemoved ?? []);
  const modified = new Set<string>(compareModified ?? []);

  if (!compareAdded) {
    // Fallback: accumulate from per-commit file lists in the event payload.
    for (const commit of commits) {
      for (const f of commit.added ?? []) added.add(f);
      for (const f of commit.removed ?? []) removed.add(f);
      for (const f of commit.modified ?? []) {
        if (!added.has(f)) modified.add(f);
      }
      for (const f of commit.removed ?? []) added.delete(f);
    }
  }

  // Build per-file diff fields from the structured file_diffs array injected by the workflow.
  // Each file gets its own Discord embed field showing added lines (+) and removed lines (-) separately.
  interface FileDiff {
    filename: string;
    status: string;
    additions: number;
    deletions: number;
    added_lines: string[];
    removed_lines: string[];
  }

  const fileDiffs = (body.file_diffs as FileDiff[] | undefined) ?? [];

  // Render one file's changes as a diff block: removed lines first, then added lines.
  // Blank content lines (like "+" with nothing after) are filtered out.
  function renderFileDiff(fd: FileDiff): string {
    const removedLines = fd.removed_lines.filter(l => l.trim() !== "").map(l => `- ${l}`);
    const addedLines   = fd.added_lines.filter(l => l.trim() !== "").map(l => `+ ${l}`);
    const lines = [...removedLines, ...addedLines];
    return lines.length > 0 ? lines.join("\n") : "(binary or no text diff)";
  }

  // Split a string into ≤maxLen chunks, breaking on newlines where possible.
  function chunkText(text: string, maxLen = 1000): string[] {
    const chunks: string[] = [];
    let remaining = text;
    while (remaining.length > 0) {
      if (remaining.length <= maxLen) { chunks.push(remaining); break; }
      let cut = remaining.lastIndexOf("\n", maxLen);
      if (cut <= 0) cut = maxLen;
      chunks.push(remaining.slice(0, cut));
      remaining = remaining.slice(cut + 1);
    }
    return chunks;
  }

  // Build the diff fields. Each file is its own field (or multiple if large).
  // Falls back to a plain file-list when file_diffs isn't present.
  const diffFields: DiscordField[] = [];

  if (fileDiffs.length > 0) {
    let fieldCount = 0;
    for (const fd of fileDiffs) {
      if (fieldCount >= 8) {
        // Discord caps an embed at 10 fields total; leave room for header + commit log.
        diffFields.push({ name: "…", value: `and ${fileDiffs.length - fieldCount} more file(s) — [view full diff](${compareUrl})` });
        break;
      }
      const statusIcon = fd.status === "added" ? "🟢" : fd.status === "removed" ? "🔴" : "🟡";
      const header = `${statusIcon} \`${fd.filename}\` (+${fd.additions} -${fd.deletions})`;
      const diffContent = renderFileDiff(fd);
      const chunks = chunkText(diffContent, 900); // leave room for ```diff\n``` wrapper
      chunks.slice(0, 2).forEach((chunk, i) => {
        diffFields.push({
          name: i === 0 ? header : `${header} (cont.)`,
          value: `\`\`\`diff\n${chunk}\n\`\`\``,
        });
        fieldCount++;
      });
    }
  } else {
    // Fallback: plain filename list when no structured diff data is available.
    const fileListLines: string[] = [
      ...[...added].map(f => `+ ${f}`),
      ...[...removed].map(f => `- ${f}`),
      ...[...modified].map(f => `  ${f}`),
    ].sort((a, b) => a.slice(2).localeCompare(b.slice(2)));

    const fileListText = fileListLines.length ? fileListLines.join("\n") : "No file changes recorded";
    diffFields.push({ name: "Changes", value: `\`\`\`diff\n${clip(fileListText, 1000)}\n\`\`\`` });
  }

  // Detect package changes.
  const packageFiles = [...added, ...removed, ...modified].filter(f =>
    f === "package.json" ||
    f === "package-lock.json" ||
    f === "yarn.lock" ||
    f === "pnpm-lock.yaml" ||
    f === "bun.lock" ||
    f === "bun.lockb"
  );
  const isPackageChange = packageFiles.length > 0;

  // Commit list (up to 5).
  const commitLines = commits
    .slice(0, 5)
    .map(c => {
      const short = c.id.slice(0, 7);
      const msg = clip(c.message.split("\n")[0], 72);
      const author = typeof c.author === "object"
        ? (c.author.username ?? c.author.name ?? c.author.email ?? "unknown")
        : String(c.author);
      return `\`${short}\` ${msg} — ${author}`;
    })
    .join("\n");
  const extra = commits.length > 5 ? `\n…and ${commits.length - 5} more` : "";

  const fields: DiscordField[] = [
    { name: "Branch", value: `[\`${branch}\`](${repoUrl}/tree/${encodeURIComponent(branch)})`, inline: true },
    { name: "Commits", value: String(commits.length), inline: true },
    { name: "Compare", value: compareUrl ? `[View diff](${compareUrl})` : "—", inline: true },
    ...diffFields,
    { name: "Commit log", value: commitLines + extra },
  ];

  if (isPackageChange) {
    fields.push({ name: "Package files", value: packageFiles.join(", ") });
  }

  const title = commits.length === 1
    ? `Push to ${repo}: ${clip(commits[0].message.split("\n")[0], 72)}`
    : `${commits.length} commits pushed to ${repo}`;

  return {
    channel: isPackageChange ? "git-packages" : "git-pushes",
    title: clip(title, 256),
    fields,
    color: isPackageChange ? 0xf59e0b : 0x3b82f6,
  };
}

// ── Issues ────────────────────────────────────────────────────────────────────

const ISSUE_COLORS: Record<string, number> = {
  opened: 0x22c55e,
  closed: 0xef4444,
  reopened: 0xf59e0b,
  deleted: 0xdc2626,
  transferred: 0x8b5cf6,
  pinned: 0x06b6d4,
  unpinned: 0x64748b,
  edited: 0x3b82f6,
  assigned: 0x10b981,
  unassigned: 0x64748b,
  labeled: 0xa78bfa,
  unlabeled: 0x64748b,
  milestoned: 0xf97316,
  demilestoned: 0x64748b,
  locked: 0xef4444,
  unlocked: 0x22c55e,
  typed: 0x3b82f6,
  untyped: 0x64748b,
  field_added: 0x22c55e,
  field_removed: 0xef4444,
};

function handleIssue(body: Record<string, unknown>): {
  title: string;
  fields: DiscordField[];
  color: number;
} | null {
  const action = String(body.action ?? "");
  const issue = body.issue as Record<string, unknown> | undefined;
  if (!issue) return null;

  const issueNumber = String(issue.number ?? "");
  const issueTitle = String(issue.title ?? "");
  const issueUrl = String(issue.html_url ?? "");
  const repo = (body.repository as Record<string, unknown> | undefined)?.full_name ?? "";
  const sender = (body.sender as Record<string, unknown> | undefined)?.login ?? "unknown";
  const labels = ((issue.labels as Array<Record<string, unknown>>) ?? [])
    .map(l => String(l.name ?? ""))
    .filter(Boolean)
    .join(", ") || "None";

  const fields: DiscordField[] = [
    { name: "Issue", value: `[#${issueNumber}: ${clip(issueTitle, 60)}](${issueUrl})` },
    { name: "Action", value: action, inline: true },
    { name: "By", value: sender, inline: true },
    { name: "Repo", value: String(repo), inline: true },
    { name: "Labels", value: labels, inline: true },
  ];

  // For labeled/unlabeled, show which label changed.
  if ((action === "labeled" || action === "unlabeled") && body.label) {
    const lbl = (body.label as Record<string, unknown>).name ?? "";
    fields.push({ name: action === "labeled" ? "Label added" : "Label removed", value: String(lbl), inline: true });
  }

  // For assigned/unassigned, show who.
  if ((action === "assigned" || action === "unassigned") && body.assignee) {
    const assignee = (body.assignee as Record<string, unknown>).login ?? "";
    fields.push({ name: action === "assigned" ? "Assigned to" : "Unassigned from", value: String(assignee), inline: true });
  }

  return {
    title: clip(`Issue ${action}: #${issueNumber} ${issueTitle} (${repo})`, 256),
    fields,
    color: ISSUE_COLORS[action] ?? 0x64748b,
  };
}

// ── Workflow job ──────────────────────────────────────────────────────────────

const JOB_COLORS: Record<string, number> = {
  queued: 0x64748b,
  waiting: 0xf59e0b,
  in_progress: 0x3b82f6,
  completed: 0x22c55e,
};

function handleWorkflowJob(body: Record<string, unknown>): {
  title: string;
  fields: DiscordField[];
  color: number;
} | null {
  const action = String(body.action ?? "");
  const job = body.workflow_job as Record<string, unknown> | undefined;
  if (!job) return null;

  const jobName = String(job.name ?? "");
  const workflowName = String(job.workflow_name ?? "");
  const status = String(job.status ?? action);
  const conclusion = String(job.conclusion ?? "");
  const jobUrl = String(job.html_url ?? "");
  const repo = (body.repository as Record<string, unknown> | undefined)?.full_name ?? "";
  const branch = String(job.head_branch ?? "");
  const sha = String(job.head_sha ?? "").slice(0, 7);
  const runner = String(job.runner_name ?? "—");

  const steps = ((job.steps as Array<Record<string, unknown>>) ?? [])
    .filter(s => s.conclusion && s.conclusion !== "skipped")
    .map(s => {
      const icon = s.conclusion === "success" ? "✅" : s.conclusion === "failure" ? "❌" : "⚠️";
      return `${icon} ${clip(String(s.name ?? ""), 50)}`;
    })
    .join("\n");

  const fields: DiscordField[] = [
    { name: "Job", value: jobUrl ? `[${clip(jobName, 60)}](${jobUrl})` : clip(jobName, 60) },
    { name: "Workflow", value: clip(workflowName, 60), inline: true },
    { name: "Status", value: conclusion || status, inline: true },
    { name: "Branch", value: branch || "—", inline: true },
    { name: "Commit", value: sha || "—", inline: true },
    { name: "Runner", value: runner, inline: true },
    { name: "Repo", value: String(repo), inline: true },
  ];

  if (steps) fields.push({ name: "Steps", value: clip(steps, 1024) });

  const display = conclusion
    ? `${status} (${conclusion})`
    : status;

  return {
    title: clip(`Workflow job ${display}: ${jobName} (${repo})`, 256),
    fields,
    color: conclusion === "failure" || conclusion === "cancelled"
      ? 0xef4444
      : JOB_COLORS[action] ?? 0x64748b,
  };
}

// ── Entry point ───────────────────────────────────────────────────────────────

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);

  // Auth check.
  const expectedSecret = Deno.env.get("NOTIFY_SECRET");
  if (expectedSecret) {
    const provided = request.headers.get("x-notify-secret") ?? "";
    if (provided !== expectedSecret) return json({ error: "Unauthorized" }, 401);
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }

  const event = String(body.event ?? "");

  try {
    if (event === "push") {
      const result = handlePush(body);
      if (!result) return json({ ok: true, skipped: true });
      await sendDiscordLog(result.channel, result.title, result.fields, result.color);
      return json({ ok: true });
    }

    if (event === "issues") {
      const result = handleIssue(body);
      if (!result) return json({ ok: true, skipped: true });
      await sendDiscordLog("git-issues", result.title, result.fields, result.color);
      return json({ ok: true });
    }

    if (event === "workflow_job") {
      const result = handleWorkflowJob(body);
      if (!result) return json({ ok: true, skipped: true });
      await sendDiscordLog("git-workflows", result.title, result.fields, result.color);
      return json({ ok: true });
    }

    return json({ error: `Unknown event: ${event}` }, 400);
  } catch (error) {
    console.error("github-notify failed:", error);
    return json({ error: "Internal error" }, 500);
  }
});
