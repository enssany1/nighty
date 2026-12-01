export interface HandoverSummary {
  teamName: string; companyName: string; date: string; fromShift: string; toShift: string; handedOverBy: string; handedOverAt: string;
  updates: number; todosDone: number; todosTotal: number; incomingPeople: string[];
  follows: Array<{ text: string; raisedBy: string; daysOpen: number }>; link: string | null;
}
export interface FollowDigest { teamName: string; companyName: string; minDays: number; follows: Array<{ text: string; raisedBy: string; daysOpen: number; nowIn: string }>; link: string | null; }
export interface Rendered { subject: string; text: string; html: string; card: unknown; }

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
const short = (value: string, length = 280) => { const text = value.replace(/\s+/g, " ").trim(); return text.length > length ? `${text.slice(0, length - 1)}…` : text; };
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

function card(title: string, subtitle: string, facts: Array<[string, string]>, items: Array<{ title: string; detail: string }>, link: string | null) {
  // Adaptive Card 1.4, which both Teams Workflows and classic incoming webhooks accept.
  return {
    type: "message",
    attachments: [{
      contentType: "application/vnd.microsoft.card.adaptive",
      content: {
        $schema: "http://adaptivecards.io/schemas/adaptive-card.json", type: "AdaptiveCard", version: "1.4",
        body: [
          { type: "TextBlock", text: title, weight: "Bolder", size: "Medium", wrap: true },
          { type: "TextBlock", text: subtitle, isSubtle: true, spacing: "None", wrap: true },
          { type: "FactSet", facts: facts.map(([factTitle, value]) => ({ title: factTitle, value })) },
          ...items.slice(0, 15).map((item) => ({ type: "Container", separator: true, items: [
            { type: "TextBlock", text: item.title, wrap: true },
            { type: "TextBlock", text: item.detail, isSubtle: true, size: "Small", spacing: "None", wrap: true },
          ] })),
          ...(items.length > 15 ? [{ type: "TextBlock", text: `…and ${items.length - 15} more`, isSubtle: true }] : []),
        ],
        ...(link ? { actions: [{ type: "Action.OpenUrl", title: "Open in Nighty", url: link }] } : {}),
      },
    }],
  };
}

function html(title: string, subtitle: string, facts: Array<[string, string]>, items: Array<{ title: string; detail: string }>, link: string | null, footer: string) {
  return `<!doctype html><html><body style="margin:0;padding:24px;background:#f4f5f1;font-family:Segoe UI,Arial,sans-serif;color:#18231d">
<div style="max-width:620px;margin:0 auto;background:#fffefb;border:1px solid #dfe4de;border-radius:12px;padding:24px">
<h1 style="margin:0 0 4px;font-size:20px">${escapeHtml(title)}</h1><p style="margin:0 0 16px;color:#68736c">${escapeHtml(subtitle)}</p>
<table style="border-collapse:collapse;margin-bottom:16px">${facts.map(([label, value]) => `<tr><td style="padding:3px 16px 3px 0;color:#68736c">${escapeHtml(label)}</td><td style="padding:3px 0;font-weight:600">${escapeHtml(value)}</td></tr>`).join("")}</table>
${items.map((item) => `<div style="border-top:1px solid #dfe4de;padding:10px 0"><div>${escapeHtml(item.title)}</div><div style="color:#68736c;font-size:13px">${escapeHtml(item.detail)}</div></div>`).join("")}
${link ? `<p style="margin:20px 0 0"><a href="${escapeHtml(link)}" style="display:inline-block;background:#1f7443;color:#fff;text-decoration:none;padding:10px 16px;border-radius:8px;font-weight:600">Open in Nighty</a></p>` : ""}
<p style="margin:20px 0 0;color:#68736c;font-size:12px">${escapeHtml(footer)}</p></div></body></html>`;
}

export function renderHandover(summary: HandoverSummary): Rendered {
  const title = `${summary.fromShift} handed over to ${summary.toShift}`;
  const subtitle = `${summary.teamName} · ${summary.date} · ${summary.handedOverAt} by ${summary.handedOverBy}`;
  const facts: Array<[string, string]> = [
    ["Updates", String(summary.updates)],
    ["To-dos", summary.todosTotal ? `${summary.todosDone} of ${summary.todosTotal} done` : "None"],
    ["Open Follows carried", String(summary.follows.length)],
    ["Now on shift", summary.incomingPeople.join(", ") || "Nobody assigned"],
  ];
  const items = summary.follows.map((follow) => ({ title: short(follow.text), detail: `Follow from ${follow.raisedBy} · open ${plural(follow.daysOpen, "day")}` }));
  const text = [title, subtitle, "", ...facts.map(([label, value]) => `${label}: ${value}`), "", ...(items.length ? ["Open Follows:", ...items.map((item) => `- ${item.title} (${item.detail})`)] : []), ...(summary.link ? ["", summary.link] : [])].join("\n");
  return {
    subject: `[${summary.teamName}] ${title}${summary.follows.length ? ` · ${plural(summary.follows.length, "open Follow")}` : ""}`,
    text, card: card(title, subtitle, facts, items, summary.link),
    html: html(title, subtitle, facts, items, summary.link, `Sent by Nighty for ${summary.companyName}. Your team lead chooses who receives these messages.`),
  };
}

export function renderDigest(digest: FollowDigest): Rendered {
  const title = `${plural(digest.follows.length, "Follow")} open for ${digest.minDays}+ days`;
  const subtitle = `${digest.teamName} · daily reminder`;
  const facts: Array<[string, string]> = [["Oldest", plural(Math.max(...digest.follows.map((follow) => follow.daysOpen)), "day")]];
  const items = digest.follows.map((follow) => ({ title: short(follow.text), detail: `From ${follow.raisedBy} · open ${plural(follow.daysOpen, "day")} · now in ${follow.nowIn}` }));
  const text = [title, subtitle, "", ...items.map((item) => `- ${item.title} (${item.detail})`), ...(digest.link ? ["", digest.link] : [])].join("\n");
  return { subject: `[${digest.teamName}] ${title}`, text, card: card(title, subtitle, facts, items, digest.link), html: html(title, subtitle, facts, items, digest.link, `Sent by Nighty for ${digest.companyName}.`) };
}

export function renderTest(teamName: string, companyName: string, sentBy: string): Rendered {
  const title = "Nighty notifications are working";
  const subtitle = `${teamName} · test sent by ${sentBy}`;
  return { subject: `[${teamName}] ${title}`, text: `${title}\n${subtitle}`, card: card(title, subtitle, [], [], null), html: html(title, subtitle, [], [], null, `Sent by Nighty for ${companyName}.`) };
}
