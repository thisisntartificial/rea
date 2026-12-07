/**
 * Turns files, official social exports, and pasted text into Markdown documents.
 * This module owns format detection and the Markdown text. The page only
 * displays and downloads what it returns.
 */

const SOURCE_MESSENGER = "Facebook Messenger";
const SOURCE_FACEBOOK_POSTS = "Facebook posts";
const SOURCE_INSTAGRAM_MESSAGES = "Instagram messages";
const SOURCE_INSTAGRAM_POSTS = "Instagram posts";
const SOURCE_LINKEDIN_MESSAGES = "LinkedIn messages";
const SOURCE_LINKEDIN_POSTS = "LinkedIn posts";
const SOURCE_WHATSAPP = "WhatsApp";
const SOURCE_TELEGRAM = "Telegram";
const SOURCE_DISCORD = "Discord";
const SOURCE_SLACK = "Slack";
const SOURCE_SMS = "Text messages";
const SOURCE_X = "X posts";

const CHICAGO = "America/Chicago";

const MONTHS = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

export function fixMojibake(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > 200000) return value;
  let high = false;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code > 255) return value;
    if (code >= 0x80) high = true;
  }
  if (!high) return value;
  const bytes = new Uint8Array(value.length);
  for (let i = 0; i < value.length; i += 1) bytes[i] = value.charCodeAt(i);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return value;
  }
}

export function deepFix(value) {
  if (typeof value === "string") return fixMojibake(value);
  if (Array.isArray(value)) return value.map((item) => deepFix(item));
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, item] of Object.entries(value)) out[key] = deepFix(item);
    return out;
  }
  return value;
}

export function slug(name) {
  const text = String(name || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return text || "untitled";
}

export function chicagoParts(ms) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: CHICAGO,
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
  const parts = {};
  for (const part of fmt.formatToParts(new Date(ms))) {
    if (part.type !== "literal") parts[part.type] = part.value;
  }
  const keyFmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: CHICAGO,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return {
    key: keyFmt.format(new Date(ms)),
    label: `${parts.month} ${parts.day}, ${parts.year}`,
    time: `${parts.hour}:${parts.minute} ${parts.timeZoneName}`,
  };
}

function asMillis(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value < 10_000_000_000 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value === "string" && value.trim()) {
    const numeric = Number(value);
    if (Number.isFinite(numeric) && String(numeric) === value.trim()) return asMillis(numeric);
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function decodeEntities(text) {
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, body) => {
    if (body[0] === "#") {
      const code = body[1] === "x" || body[1] === "X"
        ? Number.parseInt(body.slice(2), 16)
        : Number.parseInt(body.slice(1), 10);
      if (!Number.isInteger(code) || code < 0 || code > 0x10ffff) return match;
      return String.fromCodePoint(code);
    }
    const named = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
    return named[body] ?? match;
  });
}

function htmlToPlain(html) {
  return decodeEntities(
    html
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/p>/gi, "\n")
      .replace(/<[^>]+>/g, ""),
  ).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function htmlToMarkdown(html) {
  let source = String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, "")
    .replace(/<(header|footer|nav|svg|form|iframe|canvas)\b[\s\S]*?<\/\1>/gi, "");
  source = source.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (_, code) => {
    const text = htmlToPlain(code).replace(/```/g, "'''");
    return `\n\n\`\`\`\n${text}\n\`\`\`\n\n`;
  });
  source = source.replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, (table) => `\n\n${tableToMarkdown(table)}\n\n`);
  source = source.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_, level, body) => {
    return `\n\n${"#".repeat(Number(level))} ${htmlToPlain(body)}\n\n`;
  });
  source = source.replace(/<a\b[^>]*href\s*=\s*("([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi, (match, _q, double, single, body) => {
    const href = (double ?? single ?? "").trim();
    const label = htmlToPlain(body) || href;
    if (!/^https?:\/\//i.test(href)) return label;
    return `[${label}](${href})`;
  });
  source = source.replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_, _t, body) => `**${htmlToPlain(body)}**`);
  source = source.replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_, _t, body) => `*${htmlToPlain(body)}*`);
  source = source.replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_, body) => `\n- ${htmlToPlain(body)}`);
  source = source.replace(/<br\s*\/?>/gi, "\n");
  source = source.replace(/<\/(p|div|tr|section|article|blockquote|ul|ol|h[1-6])>/gi, "\n\n");
  source = source.replace(/<[^>]+>/g, "");
  return decodeEntities(source).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

function tableToMarkdown(table) {
  const rows = [];
  for (const rowHtml of table.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi) || []) {
    const cells = [];
    for (const cell of rowHtml.match(/<t[dh]\b[^>]*>[\s\S]*?<\/t[dh]>/gi) || []) {
      cells.push(htmlToPlain(cell).replaceAll("|", "\\|").replace(/\n+/g, " "));
    }
    if (cells.length) rows.push(cells);
  }
  if (!rows.length) return "";
  const width = Math.max(...rows.map((row) => row.length));
  const padded = rows.map((row) => {
    const copy = row.slice();
    while (copy.length < width) copy.push("");
    return `| ${copy.join(" | ")} |`;
  });
  padded.splice(1, 0, `| ${Array(width).fill("---").join(" | ")} |`);
  return padded.join("\n");
}

function elementInner(html, classToken) {
  const re = new RegExp(`<div class="[^"]*\\b${classToken}\\b[^"]*">`, "i");
  const found = re.exec(html);
  if (!found) return "";
  let depth = 1;
  const tagRe = /<\/?div\b[^>]*>/gi;
  tagRe.lastIndex = found.index + found[0].length;
  let match = tagRe.exec(html);
  while (match) {
    depth += match[0].startsWith("</") ? -1 : 1;
    if (depth === 0) return html.slice(found.index + found[0].length, match.index);
    match = tagRe.exec(html);
  }
  return html.slice(found.index + found[0].length);
}

export function parseCsv(text) {
  const source = String(text).replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else quoted = false;
      } else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (char !== "\r") cell += char;
  }
  if (cell.length || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((item) => item.some((value) => value.trim() !== ""));
}

function headerNames(row) {
  return row.map((value) => value.trim().toLowerCase());
}

export function parseWhatsApp(text) {
  const lines = String(text).replace(/^\uFEFF/, "").split(/\r?\n/);
  const start = /^(?:\[(\d{1,4}[./-]\d{1,2}[./-]\d{2,4}),?\s+(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?)\]\s+|(\d{1,4}[./-]\d{1,2}[./-]\d{2,4}),?\s+(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?)\s+[-–—]\s+)([\s\S]*)$/i;
  const messages = [];
  let matched = 0;
  for (const line of lines) {
    if (!line.trim()) continue;
    const found = start.exec(line);
    if (!found) {
      if (messages.length) messages[messages.length - 1].body += `\n${line}`;
      continue;
    }
    matched += 1;
    const date = found[1] || found[3];
    const time = found[2] || found[4];
    const rest = found[5];
    const speaker = /^([^:]{1,80}):\s([\s\S]*)$/.exec(rest);
    messages.push({
      at: parseLooseDate(date, time),
      display: `${date}, ${time}`,
      sender: speaker ? speaker[1].trim() : "",
      body: speaker ? speaker[2] : rest.trim(),
      attachments: [],
      system: !speaker,
    });
  }
  if (matched < 2) return null;
  return messages;
}

function parseLooseDate(dateText, timeText) {
  const dateParts = dateText.split(/[./-]/).map((part) => Number(part));
  if (dateParts.length !== 3 || dateParts.some((part) => !Number.isInteger(part))) return null;
  let [first, second, year] = dateParts;
  if (year < 100) year += 2000;
  let month = first;
  let day = second;
  if (first > 12 && second <= 12) {
    day = first;
    month = second;
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const time = /^(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*([AP]M))?$/i.exec(timeText.trim());
  if (!time) return null;
  let hour = Number(time[1]);
  const minute = Number(time[2]);
  const secondOf = Number(time[3] || 0);
  const ampm = time[4]?.toUpperCase();
  if (ampm === "PM" && hour < 12) hour += 12;
  if (ampm === "AM" && hour === 12) hour = 0;
  return chicagoUtcMillis(year, month, day, hour, minute, secondOf);
}

function chicagoOffsetMinutes(ms) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: CHICAGO,
    timeZoneName: "shortOffset",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(ms));
  const name = parts.find((part) => part.type === "timeZoneName")?.value || "GMT-6";
  const match = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(name);
  if (!match) return -360;
  const sign = match[1] === "-" ? -1 : 1;
  return sign * (Number(match[2]) * 60 + Number(match[3] || 0));
}

function chicagoUtcMillis(year, month, day, hour, minute, second) {
  const wall = Date.UTC(year, month - 1, day, hour, minute, second);
  const corrected = wall - chicagoOffsetMinutes(wall) * 60 * 1000;
  return wall - chicagoOffsetMinutes(corrected) * 60 * 1000;
}

function messagePiece(key, source, title, people, messages) {
  return {
    kind: "chat",
    key,
    source,
    title,
    people,
    messages,
  };
}

function postPiece(key, source, title, posts) {
  return { kind: "post", key, source, title, people: [], posts };
}

function filePiece(key, title, markdown) {
  return { kind: "file", key, source: "File", title, people: [], markdown };
}

function mediaLines(message) {
  const lines = [];
  const add = (label, items) => {
    for (const item of items || []) {
      const uri = typeof item === "string" ? item : item?.uri || item?.url;
      if (uri) lines.push(`${label}: ${uri}`);
    }
  };
  add("Photo", message.photos);
  add("Video", message.videos);
  add("Audio", message.audio_files || message.audio);
  add("GIF", message.gifs);
  if (message.sticker?.uri) lines.push(`Sticker: ${message.sticker.uri}`);
  if (message.share?.link || message.share?.share_text) {
    const text = message.share.share_text ? `${message.share.share_text}\n` : "";
    const link = message.share.link ? message.share.link : "";
    lines.push(`${text}${link}`.trim());
  }
  return lines;
}

function chatFromSocial(data, path) {
  if (!data || typeof data !== "object" || !Array.isArray(data.messages)) return null;
  const first = data.messages.find((item) => item && typeof item === "object");
  if (!first || typeof first.sender_name !== "string" || first.timestamp_ms == null) return null;
  const instagram = /instagram/i.test(path);
  const source = instagram ? SOURCE_INSTAGRAM_MESSAGES : SOURCE_MESSENGER;
  const people = (data.participants || []).map((person) => person?.name).filter(Boolean);
  const title = data.title || people.join(", ") || "Conversation";
  const folder = path.replace(/\\/g, "/").replace(/\/message_\d+\.json$/i, "");
  const messages = data.messages.map((message) => {
    const attachments = mediaLines(message);
    const reactions = (message.reactions || [])
      .map((reaction) => `${reaction.actor || "Someone"} ${reaction.reaction || ""}`.trim())
      .filter(Boolean);
    let body = message.is_unsent ? "(unsent message)" : (message.content || "");
    if (!body && attachments.length === 0 && message.call_duration != null) {
      body = "Call";
    }
    if (reactions.length) body = `${body}${body ? "\n" : ""}Reactions: ${reactions.join(", ")}`;
    return {
      at: asMillis(message.timestamp_ms),
      sender: message.sender_name,
      body: body.trim(),
      attachments,
    };
  });
  return messagePiece(`chat:${source}:${folder || slug(title)}`, source, title, people, messages);
}

function postsFromValue(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== "object") return null;
  for (const key of ["posts", "your_posts", "your_posts_v2", "ig_posts"]) {
    if (Array.isArray(data[key])) return data[key];
  }
  return null;
}

function facebookPosts(data, path) {
  const posts = postsFromValue(data);
  if (!posts?.length) return null;
  const sample = posts.find((post) => post && typeof post === "object");
  if (!sample || (sample.timestamp == null && !Array.isArray(sample.data))) return null;
  const rendered = [];
  for (const post of posts) {
    const chunks = [];
    if (Array.isArray(post.data)) {
      for (const row of post.data) {
        if (typeof row?.post === "string") chunks.push(row.post);
      }
    }
    if (!chunks.length && typeof post.title === "string") chunks.push(post.title);
    const attachments = [];
    collectUris(post.attachments, attachments, 0);
    rendered.push({
      at: asMillis(post.timestamp),
      body: chunks.join("\n\n").trim(),
      attachments,
    });
  }
  if (!rendered.some((post) => post.body || post.attachments.length)) return null;
  return postPiece("posts:facebook", SOURCE_FACEBOOK_POSTS, "Facebook posts", rendered);
}

function instagramPosts(data, path) {
  const posts = postsFromValue(data) || (Array.isArray(data) ? data : null);
  if (!posts?.length) return null;
  const looks = posts.some((post) => {
    const media = Array.isArray(post?.media) ? post.media[0] : null;
    return Boolean(media && (media.creation_timestamp != null || typeof media.uri === "string") && !post.data);
  });
  if (!/instagram/i.test(path) && !looks) return null;
  const rendered = [];
  for (const post of posts) {
    const media = Array.isArray(post.media) ? post.media : [post];
    const captions = [];
    const attachments = [];
    let at = asMillis(post.creation_timestamp);
    for (const item of media) {
      if (item?.title) captions.push(item.title);
      if (item?.uri) attachments.push(item.uri);
      at = at ?? asMillis(item?.creation_timestamp);
    }
    if (typeof post.title === "string" && !captions.includes(post.title)) captions.unshift(post.title);
    if (captions.length || attachments.length) {
      rendered.push({ at, body: captions.join("\n\n").trim(), attachments });
    }
  }
  if (!rendered.length) return null;
  return postPiece("posts:instagram", SOURCE_INSTAGRAM_POSTS, "Instagram posts", rendered);
}

function collectUris(node, out, depth) {
  if (!node || depth > 6) return;
  if (typeof node === "string") return;
  if (Array.isArray(node)) {
    for (const item of node) collectUris(item, out, depth + 1);
    return;
  }
  if (typeof node.uri === "string") out.push(node.uri);
  for (const value of Object.values(node)) {
    if (value && typeof value === "object") collectUris(value, out, depth + 1);
  }
}

function telegramPiece(data, path) {
  if (!data || !Array.isArray(data.messages)) return null;
  const first = data.messages.find((item) => item?.type === "message" || typeof item?.text !== "undefined");
  if (!first || !first.date || first.sender_name) return null;
  const title = data.name || "Telegram chat";
  const people = new Set();
  const messages = [];
  for (const message of data.messages) {
    if (message?.from) people.add(message.from);
    const text = telegramText(message?.text);
    const attachments = (message?.media_type || message?.file || message?.photo) ? [message.file || message.photo || message.media_type].filter(Boolean) : [];
    if (!text && !attachments.length) continue;
    messages.push({
      at: asMillis(message.date),
      sender: message.from || message.actor || "",
      body: text,
      attachments: attachments.map(String),
    });
  }
  if (!messages.length) return null;
  return messagePiece(`chat:telegram:${slug(path)}:${slug(title)}`, SOURCE_TELEGRAM, title, [...people], messages);
}

function telegramText(text) {
  if (typeof text === "string") return text;
  if (!Array.isArray(text)) return "";
  return text.map((part) => (typeof part === "string" ? part : part?.text || "")).join("");
}

function discordPiece(data, path) {
  const messages = Array.isArray(data) ? data : data?.messages;
  if (!Array.isArray(messages) || !messages.length || !messages[0]?.author) return null;
  const title = data?.channel?.name || data?.guild?.name || "Discord";
  const people = new Set();
  const rendered = messages.map((message) => {
    const sender = message.author?.name || message.author?.nickname || "Someone";
    people.add(sender);
    const attachments = (message.attachments || []).map((item) => item.url || item.fileName).filter(Boolean);
    return {
      at: asMillis(message.timestamp || message.timestampEdited),
      sender,
      body: message.content || "",
      attachments,
    };
  });
  return messagePiece(`chat:discord:${slug(path)}:${slug(title)}`, SOURCE_DISCORD, title, [...people], rendered);
}

function slackUsers(data) {
  if (!Array.isArray(data)) return null;
  const users = {};
  let found = 0;
  for (const user of data) {
    if (!user?.id) continue;
    const name = user.profile?.display_name || user.real_name || user.name;
    if (!name) continue;
    users[user.id] = name;
    found += 1;
  }
  return found ? users : null;
}

function slackMessages(data, path) {
  if (!Array.isArray(data) || !data.length) return null;
  const sample = data.find((item) => item && (item.ts || item.text));
  if (!sample?.ts || sample.sender_name || sample.author) return null;
  const channel = path.split("/").filter(Boolean).slice(-2, -1)[0] || "Slack";
  const messages = [];
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    if (item.text == null && item.user == null) continue;
    const system = Boolean(item.subtype && item.subtype !== "file_share");
    messages.push({
      at: slackMillis(item.ts),
      sender: system ? "" : (item.user || ""),
      body: item.text || "",
      attachments: (item.files || []).map((file) => file.permalink || file.name).filter(Boolean),
      system,
      slackUser: item.user || "",
    });
  }
  if (!messages.length) return null;
  return messagePiece(`chat:slack:${slug(channel)}`, SOURCE_SLACK, channel, [], messages);
}

function slackMillis(ts) {
  const numeric = Number(ts);
  if (!Number.isFinite(numeric)) return null;
  return numeric < 10_000_000_000 ? Math.round(numeric * 1000) : Math.round(numeric);
}

function twitterPosts(data) {
  const list = Array.isArray(data) ? data : null;
  if (!list?.length || !list[0]?.tweet) return null;
  const posts = list.map((item) => ({
    at: asMillis(item.tweet.created_at),
    body: item.tweet.full_text || item.tweet.text || "",
    attachments: (item.tweet.entities?.media || []).map((media) => media.media_url_https || media.media_url).filter(Boolean),
  })).filter((post) => post.body || post.attachments.length);
  if (!posts.length) return null;
  return postPiece("posts:x", SOURCE_X, "X posts", posts);
}

function looseJson(text) {
  const start = String(text).search(/[[{]/);
  if (start < 0) throw new Error("no JSON value");
  return JSON.parse(String(text).slice(start).replace(/;\s*$/, ""));
}

export function parseFacebookHtml(html) {
  if (!/uiBoxWhite|_2ph-|_2lek/.test(html)) return null;
  const blocks = html.split(/<div class="[^"]*uiBoxWhite[^"]*">/i).slice(1);
  const messages = [];
  for (const block of blocks) {
    const sender = htmlToPlain(elementInner(block, "_2lek"));
    const body = htmlToPlain(elementInner(block, "_2let"));
    const display = htmlToPlain(elementInner(block, "_2lem"));
    if (!sender && !body) continue;
    messages.push({
      at: null,
      display,
      sender,
      body,
      attachments: [],
    });
  }
  if (messages.length < 1) return null;
  const people = [...new Set(messages.map((message) => message.sender).filter(Boolean))];
  const title = people.length === 1 ? people[0] : "Messenger conversation";
  return messagePiece(`chat:messenger:html:${slug(title)}`, SOURCE_MESSENGER, title, people, messages);
}

function smsPiece(xml) {
  if (!/<sms\b/i.test(xml)) return null;
  const messages = [];
  const people = new Set();
  for (const tag of xml.match(/<sms\b[^>]*\/?>/gi) || []) {
    const attr = (name) => {
      const found = new RegExp(`${name}="([^"]*)"`, "i").exec(tag);
      return found ? decodeEntities(found[1]) : "";
    };
    const name = attr("contact_name") || attr("address");
    if (name) people.add(name);
    const type = attr("type");
    messages.push({
      at: asMillis(Number(attr("date"))),
      sender: type === "2" ? "Me" : name || "Them",
      body: attr("body"),
      attachments: [],
    });
  }
  if (!messages.length) return null;
  const title = people.size === 1 ? `Messages with ${[...people][0]}` : "Text messages";
  return messagePiece(`chat:sms:${slug([...people].sort().join("-"))}`, SOURCE_SMS, title, [...people], messages);
}

function rtfToText(rtf) {
  return rtf
    .replace(/\\par[d]?/g, "\n")
    .replace(/\\'([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)))
    .replace(/\\u(-?\d+)\??/g, (_, num) => {
      let code = Number(num);
      if (code < 0) code += 65536;
      return String.fromCharCode(code);
    })
    .replace(/\\[a-z]+-?\d* ?/gi, "")
    .replace(/[{}]/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

function decodeTransfer(body, encoding) {
  const enc = encoding.toLowerCase();
  if (enc.includes("base64")) {
    try {
      const binary = atob(body.replace(/\s+/g, ""));
      const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
      return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    } catch {
      return body;
    }
  }
  if (enc.includes("quoted-printable")) {
    const cleaned = body.replace(/=\r?\n/g, "");
    const bytes = [];
    for (let i = 0; i < cleaned.length; i += 1) {
      if (cleaned[i] === "=" && /[0-9A-F]{2}/i.test(cleaned.slice(i + 1, i + 3))) {
        bytes.push(Number.parseInt(cleaned.slice(i + 1, i + 3), 16));
        i += 2;
      } else bytes.push(cleaned.charCodeAt(i) & 0xff);
    }
    return new TextDecoder("utf-8", { fatal: false }).decode(Uint8Array.from(bytes));
  }
  return body;
}

function decodeRfc2047(value) {
  return value.replace(/=\?([^?]+)\?([bq])\?([^?]+)\?=/gi, (_, _charset, method, data) => {
    if (method.toLowerCase() === "b") return decodeTransfer(data, "base64");
    return decodeTransfer(data.replaceAll("_", " "), "quoted-printable");
  });
}

export function emlToMarkdown(text) {
  const normalized = String(text).replace(/^\uFEFF/, "");
  const splitAt = normalized.search(/\r?\n\r?\n/);
  const rawHeader = splitAt < 0 ? normalized : normalized.slice(0, splitAt);
  const rawBody = splitAt < 0 ? "" : normalized.slice(splitAt).replace(/^\r?\n\r?\n/, "");
  const unfolded = rawHeader.replace(/\r?\n[ \t]+/g, " ");
  const headers = {};
  for (const line of unfolded.split(/\r?\n/)) {
    const index = line.indexOf(":");
    if (index > 0) headers[line.slice(0, index).toLowerCase()] = line.slice(index + 1).trim();
  }
  const subject = decodeRfc2047(headers.subject || "Email");
  const contentType = headers["content-type"] || "text/plain";
  const boundary = /boundary="?([^";]+)"?/i.exec(contentType)?.[1];
  let body = rawBody;
  if (boundary) {
    const parts = rawBody.split(new RegExp(`--${boundary.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
    const decoded = [];
    for (const part of parts) {
      if (!part.trim() || part.trim() === "--") continue;
      const partSplit = part.search(/\r?\n\r?\n/);
      const partHeader = partSplit < 0 ? part : part.slice(0, partSplit);
      const partBody = partSplit < 0 ? "" : part.slice(partSplit).replace(/^\r?\n\r?\n/, "");
      const partType = /content-type:\s*([^\r\n;]+)/i.exec(partHeader)?.[1] || "";
      const partEnc = /content-transfer-encoding:\s*([^\r\n]+)/i.exec(partHeader)?.[1] || "";
      decoded.push({ type: partType.toLowerCase(), text: decodeTransfer(partBody, partEnc) });
    }
    const plain = decoded.find((part) => part.type.includes("text/plain"));
    const html = decoded.find((part) => part.type.includes("text/html"));
    body = plain?.text || (html ? htmlToMarkdown(html.text) : decoded[0]?.text || "");
  } else {
    body = decodeTransfer(rawBody, headers["content-transfer-encoding"] || "");
    if (contentType.includes("html")) body = htmlToMarkdown(body);
  }
  return `# ${subject}\n\nFrom: ${decodeRfc2047(headers.from || "")}\nDate: ${headers.date || ""}\n\n${body.trim()}`;
}

function csvRecords(text) {
  const rows = parseCsv(text);
  if (rows.length < 2) return { headers: [], records: [] };
  const headers = headerNames(rows[0]);
  const records = rows.slice(1).map((row) => {
    const record = {};
    headers.forEach((header, index) => {
      record[header] = row[index] ?? "";
    });
    return record;
  });
  return { headers, records };
}

function linkedinMessages(text) {
  const { headers, records } = csvRecords(text);
  if (!headers.includes("conversation id") || !headers.includes("content")) return null;
  const groups = new Map();
  for (const record of records) {
    const id = record["conversation id"] || record["conversation title"] || "linkedin";
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(record);
  }
  return [...groups.entries()].map(([id, items]) => {
    const people = new Set();
    const messages = items.map((item) => {
      if (item.from) people.add(item.from);
      if (item.to) item.to.split(/[;,]/).map((name) => name.trim()).filter(Boolean).forEach((name) => people.add(name));
      return {
        at: asMillis(item.date),
        sender: item.from || "",
        body: [item.subject, item.content].filter(Boolean).join("\n\n"),
        attachments: [],
      };
    });
    const title = items.find((item) => item["conversation title"])?.["conversation title"]
      || [...people].slice(0, 3).join(", ")
      || "LinkedIn conversation";
    return messagePiece(`chat:linkedin:${slug(id)}`, SOURCE_LINKEDIN_MESSAGES, title, [...people], messages);
  });
}

function linkedinPosts(text) {
  const { headers, records } = csvRecords(text);
  const commentary = headers.find((header) => header.includes("commentary") || header === "sharecommentary");
  if (!commentary) return null;
  const posts = records.map((record) => ({
    at: asMillis(record.date),
    body: record[commentary] || "",
    attachments: [record.sharelink, record.sharedurl, record.mediaurl, record["share link"], record["shared url"]].filter(Boolean),
  })).filter((post) => post.body || post.attachments.length);
  if (!posts.length) return null;
  return [postPiece("posts:linkedin", SOURCE_LINKEDIN_POSTS, "LinkedIn posts", posts)];
}

function genericCsv(text, path) {
  const rows = parseCsv(text);
  if (!rows.length) return null;
  const width = Math.max(...rows.map((row) => row.length));
  const limited = rows.slice(0, 5000);
  const lines = limited.map((row) => {
    const copy = row.map((value) => value.replaceAll("|", "\\|").replace(/\n+/g, " "));
    while (copy.length < width) copy.push("");
    return `| ${copy.join(" | ")} |`;
  });
  lines.splice(1, 0, `| ${Array(width).fill("---").join(" | ")} |`);
  const name = path.split("/").pop() || "table";
  return filePiece(`file:${path}`, name, `# ${name}\n\n${lines.join("\n")}`);
}

export function docxXmlToMarkdown(xml) {
  const withoutNotes = xml.replace(/<w:commentRangeStart[\s\S]*?<\/w:comment>/g, "");
  const blocks = withoutNotes.split(/<\/w:p>/);
  const lines = [];
  for (const block of blocks) {
    const style = /<w:pStyle\b[^>]*w:val="([^"]+)"/i.exec(block)?.[1] || "";
    const texts = [...block.matchAll(/<w:t\b[^>]*>([^<]*)<\/w:t>/g)].map((match) => decodeEntities(match[1]));
    const text = texts.join("").trim();
    if (!text) continue;
    const level = /^Heading([1-6])$/i.exec(style)?.[1] || (/^Title$/i.test(style) ? "1" : "");
    lines.push(level ? `${"#".repeat(Number(level))} ${text}` : text);
  }
  return lines.join("\n\n").trim();
}

export function pptxSlideToText(xml) {
  return [...xml.matchAll(/<a:t\b[^>]*>([^<]*)<\/a:t>/g)]
    .map((match) => decodeEntities(match[1]).trim())
    .filter(Boolean)
    .join("\n");
}

export function xlsxToMarkdown(sharedXml, sheets) {
  const strings = [];
  if (sharedXml) {
    for (const item of sharedXml.match(/<si\b[\s\S]*?<\/si>/g) || []) {
      strings.push(decodeEntities(
        [...item.matchAll(/<t\b[^>]*>([^<]*)<\/t>/g)].map((match) => match[1]).join(""),
      ));
    }
  }
  const sections = [];
  const ordered = [...sheets].sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
  for (const sheet of ordered) {
    const rows = [];
    for (const row of sheet.text.match(/<row\b[\s\S]*?<\/row>/g) || []) {
      const cells = [];
      for (const cell of row.match(/<c\b[\s\S]*?<\/c>/g) || []) {
        const ref = /\br="([A-Z]+)\d+"/i.exec(cell)?.[1] || "";
        const column = ref ? columnIndex(ref) : cells.length;
        const type = /\bt="([^"]+)"/.exec(cell)?.[1] || "";
        const value = /<v>([^<]*)<\/v>/.exec(cell)?.[1] ?? "";
        let text = value;
        if (type === "s") text = strings[Number(value)] ?? "";
        if (type === "inlineStr") {
          text = decodeEntities([...cell.matchAll(/<t\b[^>]*>([^<]*)<\/t>/g)].map((match) => match[1]).join(""));
        }
        cells[column] = text;
      }
      if (cells.some((value) => value != null && value !== "")) rows.push(cells);
      if (rows.length >= 5000) break;
    }
    if (!rows.length) continue;
    const width = Math.min(40, Math.max(...rows.map((row) => row.length)));
    const lines = rows.map((row) => {
      const copy = [];
      for (let index = 0; index < width; index += 1) {
        copy.push(String(row[index] ?? "").replaceAll("|", "\\|").replace(/\n+/g, " "));
      }
      return `| ${copy.join(" | ")} |`;
    });
    lines.splice(1, 0, `| ${Array(width).fill("---").join(" | ")} |`);
    sections.push(`## ${sheet.path.split("/").pop()}\n\n${lines.join("\n")}`);
  }
  return sections.join("\n\n").trim();
}

function columnIndex(letters) {
  let index = 0;
  for (const char of letters.toUpperCase()) index = index * 26 + (char.charCodeAt(0) - 64);
  return index - 1;
}

function plainDocument(path, text) {
  const name = path.split("/").pop() || "notes";
  const title = name === "pasted.txt" ? "Pasted text" : name;
  const body = String(text).replace(/^\uFEFF/, "").trim();
  if (!body) return null;
  const markdown = /^#\s/m.test(body) ? body : `# ${title}\n\n${body}`;
  return filePiece(`file:${path}`, title, markdown);
}

function parseJsonText(path, text) {
  let data;
  try {
    data = looseJson(text);
  } catch {
    return { pieces: [], warnings: [`${path}: could not read JSON`] };
  }
  const social = /message_\d+\.json$/i.test(path) || /instagram|facebook|messenger/i.test(path);
  if (social) data = deepFix(data);
  const pieces = [];
  const users = slackUsers(data);
  if (users && /users\.json$/i.test(path)) return { pieces: [], warnings: [], slackUsers: users };
  const chat = chatFromSocial(data, path) || telegramPiece(data, path) || discordPiece(data, path);
  if (chat) pieces.push(chat);
  const slack = slackMessages(data, path);
  if (slack) pieces.push(slack);
  const ig = instagramPosts(data, path);
  if (ig) pieces.push(ig);
  else {
    const fb = facebookPosts(data, path);
    if (fb) pieces.push(deepFixPiece(fb));
  }
  const tweets = twitterPosts(data);
  if (tweets) pieces.push(tweets);
  if (!pieces.length && !users) {
    const pretty = JSON.stringify(data, null, 2);
    if (pretty.length > 200000) {
      return { pieces: [], warnings: [`${path}: JSON was not a known chat or post export`] };
    }
    pieces.push(filePiece(`file:${path}`, path.split("/").pop() || "data.json", `# ${path.split("/").pop()}\n\n\`\`\`json\n${pretty}\n\`\`\``));
  }
  return { pieces, warnings: [] };
}

function deepFixPiece(piece) {
  return {
    ...piece,
    posts: piece.posts?.map((post) => ({
      ...post,
      body: fixMojibake(post.body),
      attachments: post.attachments.map((item) => fixMojibake(item)),
    })),
  };
}

export function parseEntry(path, text) {
  const lower = path.replaceAll("\\", "/").toLowerCase();
  const base = lower.split("/").pop() || lower;
  if (base.endsWith(".json") || base.includes("tweets")) {
    if (base.endsWith(".js") && !/tweet/i.test(text) && !/window\.ytd/i.test(text)) {
      return { pieces: [plainDocument(path, text)].filter(Boolean), warnings: [] };
    }
    return parseJsonText(path, text);
  }
  if (base.endsWith(".csv")) {
    return {
      pieces: linkedinMessages(text) || linkedinPosts(text) || [genericCsv(text, path)].filter(Boolean),
      warnings: [],
    };
  }
  if (base.endsWith(".html") || base.endsWith(".htm")) {
    const messenger = parseFacebookHtml(text);
    if (messenger) return { pieces: [messenger], warnings: [] };
    const markdown = htmlToMarkdown(text);
    return {
      pieces: [filePiece(`file:${path}`, base, markdown ? `# ${base}\n\n${markdown}` : `# ${base}\n\n`)],
      warnings: markdown ? ["Saved webpages keep the surrounding page as well as the post."] : [],
    };
  }
  if (base.endsWith(".eml") || base.endsWith(".emlx")) {
    return { pieces: [filePiece(`file:${path}`, base, emlToMarkdown(text))], warnings: [] };
  }
  if (base.endsWith(".rtf")) {
    const body = rtfToText(text);
    return { pieces: [filePiece(`file:${path}`, base, `# ${base}\n\n${body}`)], warnings: [] };
  }
  if (base.endsWith(".xml")) {
    const sms = smsPiece(text);
    if (sms) return { pieces: [sms], warnings: [] };
    return { pieces: [plainDocument(path, text)].filter(Boolean), warnings: [] };
  }
  if (base.endsWith(".txt") || base.endsWith(".md") || base.endsWith(".log") || !base.includes(".")) {
    const whatsapp = parseWhatsApp(text);
    if (whatsapp) {
      const people = [...new Set(whatsapp.map((message) => message.sender).filter(Boolean))];
      const title = people.length === 1 ? people[0] : (people.slice(0, 3).join(", ") || base);
      return {
        pieces: [messagePiece(`chat:whatsapp:${slug(path)}:${slug(title)}`, SOURCE_WHATSAPP, title, people, whatsapp)],
        warnings: ["WhatsApp dates are read as month/day when both numbers are 12 or less. The clock time is treated as America/Chicago."],
      };
    }
    return { pieces: [plainDocument(path, text)].filter(Boolean), warnings: [] };
  }
  return { pieces: [], warnings: [] };
}

export function officePackageToMarkdown(files) {
  const paths = files.map((file) => file.path.replaceAll("\\", "/"));
  const doc = files.find((file) => file.path.replaceAll("\\", "/").toLowerCase().endsWith("word/document.xml"));
  if (doc) return { title: "Document", markdown: docxXmlToMarkdown(doc.text) };
  const slides = files
    .filter((file) => /ppt\/slides\/slide\d+\.xml$/i.test(file.path.replaceAll("\\", "/")))
    .sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
  if (slides.length) {
    const body = slides.map((slide, index) => {
      const text = pptxSlideToText(slide.text);
      return text ? `## Slide ${index + 1}\n\n${text}` : "";
    }).filter(Boolean).join("\n\n");
    return { title: "Presentation", markdown: `# Presentation\n\n${body}`.trim() };
  }
  const shared = files.find((file) => file.path.replaceAll("\\", "/").toLowerCase().endsWith("xl/sharedstrings.xml"));
  const sheets = files
    .filter((file) => /xl\/worksheets\/sheet\d+\.xml$/i.test(file.path.replaceAll("\\", "/")))
    .map((file) => ({ path: file.path, text: file.text }));
  if (sheets.length) {
    const body = xlsxToMarkdown(shared?.text || "", sheets);
    return { title: "Spreadsheet", markdown: `# Spreadsheet\n\n${body}`.trim() };
  }
  if (paths.some((path) => path.toLowerCase().includes("word/") || path.toLowerCase().includes("ppt/") || path.toLowerCase().includes("xl/"))) {
    return { title: "Office file", markdown: "" };
  }
  return null;
}

function applySlackNames(piece, users) {
  if (piece.source !== SOURCE_SLACK || !users) return piece;
  const people = new Set(piece.people);
  const messages = piece.messages.map((message) => {
    const name = users[message.slackUser] || message.sender;
    if (name) people.add(name);
    return { ...message, sender: message.system ? "" : name };
  });
  return { ...piece, people: [...people], messages };
}

function dedupeMessages(messages) {
  const seen = new Set();
  const out = [];
  for (const message of messages) {
    const id = `${message.at ?? message.display}|${message.sender}|${message.body}|${(message.attachments || []).join("|")}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(message);
  }
  return out;
}

function renderChat(piece) {
  const messages = dedupeMessages(piece.messages).sort((a, b) => {
    if (a.at == null && b.at == null) return 0;
    if (a.at == null) return 1;
    if (b.at == null) return -1;
    return a.at - b.at;
  });
  const people = piece.people.filter(Boolean);
  const heading = piece.title.startsWith("Messages with")
    ? piece.title
    : ((piece.people || []).length > 2 ? piece.title : `Messages with ${piece.title}`);
  const lines = [
    `# ${heading}`,
    "",
    `Source: ${piece.source}`,
  ];
  if (people.length) lines.push(`People: ${people.join(", ")}`);
  lines.push("Times shown in America/Chicago when the export included a timestamp.", "");
  let current = "";
  for (const message of messages) {
    const when = message.at != null ? chicagoParts(message.at) : null;
    const day = when?.label || message.display?.split(",").slice(0, -1).join(",").trim() || "Undated";
    if (day !== current) {
      lines.push(`## ${day}`, "");
      current = day;
    }
    const clock = when?.time || message.display || "";
    const who = message.sender || (message.system ? "System" : "Message");
    lines.push(`**${who}**${clock ? ` · ${clock}` : ""}`, "");
    if (message.body) lines.push(message.body, "");
    for (const attachment of message.attachments || []) lines.push(attachment, "");
  }
  const filename = `${slug(heading)}.md`;
  return {
    kind: "chat",
    title: heading,
    filename,
    source: piece.source,
    people,
    markdown: lines.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n",
  };
}

function renderPosts(piece) {
  const posts = dedupeMessages(piece.posts.map((post) => ({ ...post, sender: "" }))).sort((a, b) => {
    if (a.at == null && b.at == null) return 0;
    if (a.at == null) return 1;
    if (b.at == null) return -1;
    return a.at - b.at;
  });
  const lines = [`# ${piece.title}`, "", `Source: ${piece.source}`, ""];
  for (const post of posts) {
    const when = post.at != null ? chicagoParts(post.at) : null;
    lines.push(`## ${when ? `${when.label} · ${when.time}` : "Undated"}`, "");
    if (post.body) lines.push(post.body, "");
    for (const attachment of post.attachments || []) lines.push(attachment, "");
    lines.push("---", "");
  }
  return {
    kind: "post",
    title: piece.title,
    filename: `${slug(piece.title)}.md`,
    source: piece.source,
    people: [],
    markdown: lines.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n",
  };
}

export function renderPieces(pieces, directories = {}) {
  const merged = new Map();
  const order = [];
  for (const original of pieces) {
    const piece = applySlackNames(original, directories.slackUsers);
    if (!merged.has(piece.key)) {
      merged.set(piece.key, {
        ...piece,
        people: [...(piece.people || [])],
        messages: [...(piece.messages || [])],
        posts: [...(piece.posts || [])],
      });
      order.push(piece.key);
      continue;
    }
    const dest = merged.get(piece.key);
    dest.messages.push(...(piece.messages || []));
    dest.posts.push(...(piece.posts || []));
    for (const person of piece.people || []) {
      if (!dest.people.includes(person)) dest.people.push(person);
    }
  }
  const documents = [];
  const used = new Set();
  for (const key of order) {
    const piece = merged.get(key);
    let document;
    if (piece.kind === "chat") document = renderChat(piece);
    else if (piece.kind === "post") document = renderPosts(piece);
    else {
      document = {
        kind: "file",
        title: piece.title,
        filename: `${slug(piece.title)}.md`,
        source: piece.source,
        people: [],
        markdown: piece.markdown?.trim() ? `${piece.markdown.trim()}\n` : `# ${piece.title}\n\n(No text found.)\n`,
      };
    }
    let filename = document.filename;
    let n = 2;
    while (used.has(filename)) {
      filename = document.filename.replace(/\.md$/, `-${n}.md`);
      n += 1;
    }
    used.add(filename);
    documents.push({ ...document, filename });
  }
  return documents;
}

export function combineTexts(entries) {
  const pieces = [];
  const warnings = [];
  const slackUsers = {};
  for (const entry of entries) {
    try {
      const result = parseEntry(entry.path, entry.text);
      pieces.push(...(result.pieces || []));
      warnings.push(...(result.warnings || []));
      Object.assign(slackUsers, result.slackUsers || {});
    } catch (error) {
      warnings.push(`${entry.path}: ${error instanceof Error ? error.message : "could not convert"}`);
    }
  }
  return { documents: renderPieces(pieces, { slackUsers }), warnings: uniqueWarnings(warnings) };
}

function uniqueWarnings(warnings) {
  return [...new Set(warnings.filter(Boolean))];
}

const TEXT_EXTENSIONS = new Set([
  "json", "js", "csv", "txt", "md", "html", "htm", "xml", "rtf", "eml", "emlx", "log",
]);

export function isTextPath(path) {
  const base = path.split("/").pop()?.toLowerCase() || "";
  if (base === "messages.csv" || base === "shares.csv") return true;
  const ext = base.includes(".") ? base.split(".").pop() : "";
  return TEXT_EXTENSIONS.has(ext);
}

export function isOfficePath(path) {
  const lower = path.toLowerCase();
  return lower.endsWith("word/document.xml")
    || /ppt\/slides\/slide\d+\.xml$/.test(lower)
    || lower.endsWith("xl/sharedstrings.xml")
    || /xl\/worksheets\/sheet\d+\.xml$/.test(lower);
}

export function sampleEntries() {
  return [
    {
      path: "facebook/messages/inbox/jordan_lee_99/message_1.json",
      text: JSON.stringify({
        participants: [{ name: "Jordan Lee" }, { name: "Alex Kim" }],
        title: "Jordan Lee",
        thread_path: "inbox/jordan_lee_99",
        messages: [
          {
            sender_name: "Alex Kim",
            timestamp_ms: 1765072800000,
            content: "Are we still on for the aerial shots Thursday?",
          },
          {
            sender_name: "Jordan Lee",
            timestamp_ms: 1765069200000,
            content: "Send me the shot list when you have it.",
            reactions: [{ reaction: "❤️", actor: "Alex Kim" }],
          },
        ],
      }),
    },
    {
      path: "facebook/posts/your_posts_1.json",
      text: JSON.stringify([
        {
          timestamp: 1765065600,
          data: [{ post: "Dawn patrol over the ridge. Wind was kind today." }],
          title: "Alex Kim posted something.",
        },
      ]),
    },
    {
      path: "instagram/your_instagram_activity/content/posts_1.json",
      text: JSON.stringify([
        {
          media: [{
            uri: "media/posts/ridge.jpg",
            creation_timestamp: 1765051200,
            title: "Last light on the river.",
          }],
        },
      ]),
    },
  ];
}

export function decodeBytes(bytes) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("latin1").decode(bytes);
  }
}
