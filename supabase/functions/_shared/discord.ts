export interface DiscordField {
  name: string;
  value: string;
  inline?: boolean;
}

function clip(value: string, max: number): string {
  const text = String(value ?? "").trim();
  return text.length > max ? text.slice(0, max - 1) + "…" : text;
}

/**
 * Destination channels. Posting uses the bot token (DISCORD_BOT_TOKEN) by
 * default; a per-channel webhook still works if one is configured.
 */
export const DISCORD_CHANNELS = {
  "1980s": "1570820635582529720",
  exclusive: "1570822015659802746",
  bode: "1570822049608376360",
  marketing: "1570860955175489690",
  "reservation-email": "1570861070652936304",
  otp: "1570861246763372615",
  recaptcha: "1570861694219976704",
  visits: "1570861803087339607",
  status: "1576899961562341376",
  failures: "1577238272512360488",
  "git-pushes": "1586283538028830840",
  "git-packages": "1586283538028830840",
  "git-issues": "1586285298000863383",
  "git-workflows": "1586285384952975391",
  "db-logs": "1586647342398836756",
  "edge-logs": "1586647392764301402",
} as const;

/** Whoever is on call for website failures. */
export const FAILURE_PING_USER_ID = "1118354685812822077";

export type DiscordChannel = keyof typeof DISCORD_CHANNELS;

const WEBHOOK_ENV: Record<DiscordChannel, string> = {
  "1980s": "DISCORD_WEBHOOK_1980S",
  exclusive: "DISCORD_WEBHOOK_EXCLUSIVE",
  bode: "DISCORD_WEBHOOK_BODE",
  marketing: "DISCORD_WEBHOOK_MARKETING",
  "reservation-email": "DISCORD_WEBHOOK_RESERVATION_EMAIL",
  otp: "DISCORD_WEBHOOK_OTP",
  recaptcha: "DISCORD_WEBHOOK_RECAPTCHA",
  visits: "DISCORD_WEBHOOK_VISITS",
  status: "DISCORD_WEBHOOK_STATUS",
  failures: "DISCORD_WEBHOOK_FAILURES",
  "git-pushes": "DISCORD_WEBHOOK_GIT_PUSHES",
  "git-packages": "DISCORD_WEBHOOK_GIT_PACKAGES",
  "git-issues": "DISCORD_WEBHOOK_GIT_ISSUES",
  "git-workflows": "DISCORD_WEBHOOK_GIT_WORKFLOWS",
  "db-logs": "DISCORD_WEBHOOK_DB_LOGS",
  "edge-logs": "DISCORD_WEBHOOK_EDGE_LOGS",
};

export const BRANCH_CHANNELS: Record<string, DiscordChannel> = {
  exclusive1: "exclusive",
  langnuong1980s: "1980s",
  bodevegetarian: "bode",
};

export const BRANCH_NAMES: Record<string, string> = {
  exclusive1: "Lang Nuong Vietnam BBQ & Exclusive",
  langnuong1980s: "Lang Nuong Vietnam 1980's",
  bodevegetarian: "Bo De Vegetarian",
};

function embedPayload(title: string, fields: DiscordField[], color: number, mention = "") {
  return {
    username: "Lang Nuong Website",
    ...(mention ? { content: mention } : {}),
    allowed_mentions: mention
      ? { parse: [] as string[], users: [FAILURE_PING_USER_ID] }
      : { parse: [] as string[] },
    embeds: [{
      title: clip(title, 256),
      color,
      timestamp: new Date().toISOString(),
      fields: fields
        .filter(field => field && field.name)
        .map(field => ({
          name: clip(field.name, 256),
          value: clip(field.value || "—", 1024),
          inline: Boolean(field.inline),
        }))
        .slice(0, 25),
    }],
  };
}

/**
 * Best-effort Discord log. Never throws, so a Discord outage cannot block the
 * reservation/email action that triggered the log. Silently no-ops when neither
 * DISCORD_BOT_TOKEN nor that channel's webhook is configured.
 */
async function postDiscord(
  channel: DiscordChannel,
  payload: unknown,
): Promise<void> {
  const webhookUrl = Deno.env.get(WEBHOOK_ENV[channel]);
  const botToken = Deno.env.get("DISCORD_BOT_TOKEN");
  const url = webhookUrl || (botToken ? `https://discord.com/api/v10/channels/${DISCORD_CHANNELS[channel]}/messages` : "");
  if (!url) return;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(webhookUrl ? {} : { Authorization: `Bot ${botToken}` }),
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!response.ok) {
      console.error(`Discord log failed (${channel}): ${response.status} ${await response.text()}`);
    }
  } catch (error) {
    console.error(`Discord log failed (${channel}):`, error);
  } finally {
    clearTimeout(timer);
  }
}

export async function sendDiscordLog(
  channel: DiscordChannel,
  title: string,
  fields: DiscordField[],
  color = 0x492200,
): Promise<void> {
  await postDiscord(channel, embedPayload(title, fields, color));
}

/**
 * Anything that broke and needs a person: pings the on-call user in the failures
 * channel. Adds the self-check attempts already made so nobody repeats them.
 */
export async function sendDiscordFailure(
  title: string,
  fields: DiscordField[],
  options: { checked?: string[]; retried?: boolean } = {},
): Promise<void> {
  const checks = options.checked && options.checked.length
    ? options.checked.map(item => `• ${item}`).join("\n")
    : "• No automatic fix applied";
  const retryNote = options.retried
    ? "Retried once automatically before reporting."
    : "No retry was possible.";

  await postDiscord(
    "failures",
    embedPayload(
      title,
      [
        ...fields,
        { name: "Self-check", value: `${retryNote}\n${checks}` },
      ],
      0xdc2626,
      `<@${FAILURE_PING_USER_ID}>`,
    ),
  );
}
