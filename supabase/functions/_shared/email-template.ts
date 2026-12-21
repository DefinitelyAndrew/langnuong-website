// Shared branded HTML for every email the site sends: table-based layout with
// inline styles so it survives Gmail, Outlook and Apple Mail without a stylesheet.

export interface EmailDetail {
  label: string;
  value: string;
}

export interface EmailAction {
  label: string;
  url: string;
  /** Secondary actions render as an outlined button. */
  secondary?: boolean;
}

export interface BrandedEmailOptions {
  heading: string;
  preheader?: string;
  eyebrow?: string;
  intro?: string;
  paragraphs?: string[];
  details?: EmailDetail[];
  actions?: EmailAction[];
  code?: string;
  /** Plain-text note. It is escaped before it is rendered. */
  note?: string;
  /** Trusted HTML for notes that need bold text or a line break. */
  noteHtml?: string;
  headerImage?: string;
  footerNote?: string;
}

const SITE_URL = "https://definitelyandrew.github.io/langnuong-website";
const BRAND_RED = "#4b1715";
const TEXT = "#2b1d10";
const MUTED = "#7a6a55";

function esc(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  } as Record<string, string>)[character]);
}

function paragraphs(items: string[] | undefined): string {
  return (items || [])
    .filter(Boolean)
    .map(text =>
      `<p style="margin:0 0 14px;font:400 15px/1.65 Arial,Helvetica,sans-serif;color:${TEXT};">${esc(text)}</p>`
    )
    .join("");
}

function detailRows(items: EmailDetail[] | undefined): string {
  if (!items || !items.length) return "";
  const rows = items.map((item, index) =>
    `<tr>` +
    `<td style="padding:12px 18px;border-bottom:1px solid #efe7d9;background:${index % 2 ? "#ffffff" : "#faf6ef"};` +
    `font:600 11px/1.4 Arial,Helvetica,sans-serif;color:${MUTED};text-transform:uppercase;letter-spacing:.08em;width:38%;">` +
    `${esc(item.label)}</td>` +
    `<td style="padding:12px 18px;border-bottom:1px solid #efe7d9;background:${index % 2 ? "#ffffff" : "#faf6ef"};` +
    `font:400 15px/1.5 Arial,Helvetica,sans-serif;color:${TEXT};">${esc(item.value)}</td>` +
    `</tr>`
  ).join("");

  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 22px;border:1px solid #efe7d9;border-radius:10px;border-collapse:separate;border-spacing:0;overflow:hidden;">${rows}</table>`;
}

function noteBox(html: string): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px;background:#fdf7e8;border-radius:12px;">` +
    `<tr>` +
    `<td width="26" valign="top" style="padding:16px 0 16px 18px;font:700 36px/1 Arial,Helvetica,sans-serif;color:#c9422f;">!</td>` +
    `<td valign="top" style="padding:16px 20px 16px 8px;font:400 15px/1.55 Arial,Helvetica,sans-serif;color:#1b1b1b;">${html}</td>` +
    `</tr></table>`;
}

function buttons(items: EmailAction[] | undefined): string {
  if (!items || !items.length) return "";
  const cells = items.map(action => {
    const style = action.secondary
      ? `display:inline-block;padding:12px 20px;border:1px solid ${BRAND_RED};border-radius:8px;` +
        `font:600 14px/1.2 Arial,Helvetica,sans-serif;color:${BRAND_RED};text-decoration:none;`
      : `display:inline-block;padding:13px 22px;border-radius:8px;background:${BRAND_RED};` +
        `font:600 14px/1.2 Arial,Helvetica,sans-serif;color:#ffffff;text-decoration:none;`;
    return `<td style="padding:0 8px 10px 0;">` +
      `<a href="${esc(action.url)}" style="${style}">${esc(action.label)}</a></td>`;
  }).join("");

  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:4px 0 18px;"><tr>${cells}</tr></table>`;
}

/**
 * Builds the shared email shell. Lists are boxed, the details table is striped,
 * and actions are real buttons so every message looks like it came from the
 * restaurant rather than from a script.
 */
export function brandedEmail(options: BrandedEmailOptions): string {
  const preheader = options.preheader || options.intro || options.heading;
  const image = options.headerImage
    ? `<img src="${esc(options.headerImage)}" width="600" alt="" style="display:block;width:100%;max-width:600px;height:auto;" />`
    : "";
  // The code block renders first inside the card, above the heading and intro, so
  // the code is the first thing visible in the message (Gmail and other clients
  // also surface a "copy code" chip when the digits sit near the top of the body).
  const code = options.code
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 22px;">` +
      `<tr><td align="center" style="padding:22px 16px;border:2px dashed #d8c9a8;border-radius:12px;background:#fdf9f0;">` +
      `<div style="font:600 11px/1.4 Arial,Helvetica,sans-serif;color:${MUTED};text-transform:uppercase;letter-spacing:.14em;margin-bottom:8px;">Your one-time code</div>` +
      `<div style="font:700 34px/1.1 'Courier New',Courier,monospace;color:${BRAND_RED};letter-spacing:.22em;">${esc(options.code)}</div>` +
      `</td></tr></table>`
    : "";
  const noteHtml = options.noteHtml || (options.note ? esc(options.note) : "");
  const note = noteHtml ? noteBox(noteHtml) : "";
  const eyebrow = options.eyebrow
    ? `<div style="font:600 11px/1.4 Arial,Helvetica,sans-serif;color:${MUTED};text-transform:uppercase;letter-spacing:.16em;margin-bottom:10px;">${esc(options.eyebrow)}</div>`
    : "";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${esc(options.heading)}</title>
</head>
<body style="margin:0;padding:0;background:#f2ead9;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f2ead9;padding:28px 12px;">
  <tr>
    <td align="center">
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 12px 34px rgba(43,29,16,.12);">
        ${image ? `<tr><td style="padding:0;line-height:0;">${image}</td></tr>` : ""}
        <tr>
          <td style="padding:30px 28px 8px;">
            ${code}
            ${eyebrow}
            <h1 style="margin:0 0 14px;font:700 25px/1.25 Georgia,'Times New Roman',serif;color:${BRAND_RED};">${esc(options.heading)}</h1>
            ${options.intro ? `<p style="margin:0 0 20px;font:400 15px/1.65 Arial,Helvetica,sans-serif;color:${TEXT};">${esc(options.intro)}</p>` : ""}
            ${paragraphs(options.paragraphs)}
            ${detailRows(options.details)}
            ${buttons(options.actions)}
            ${note}
          </td>
        </tr>
        <tr>
          <td style="padding:8px 28px 28px;">
            <div style="border-top:1px solid #efe7d9;padding-top:16px;font:400 12px/1.7 Arial,Helvetica,sans-serif;color:${MUTED};">
              ${options.footerNote ? `<p style="margin:0 0 10px;">${esc(options.footerNote)}</p>` : ""}
              <p style="margin:0 0 6px;">
                <a href="${SITE_URL}" style="color:${BRAND_RED};text-decoration:underline;">langnuonggroup.com</a>
                &nbsp;&middot;&nbsp; 271 Jalan Besar Road, Singapore 208941
              </p>
              <p style="margin:0;">You received this email because of a booking or sign-in request on our website.</p>
            </div>
          </td>
        </tr>
        <tr>
          <td style="background:${BRAND_RED};padding:14px 28px;font:400 11px/1.5 Arial,Helvetica,sans-serif;color:#e7c9c4;text-align:center;">
            &copy; Lang Nuong Vietnam &middot; All rights reserved
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}
