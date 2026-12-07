import {
  combineTexts,
  decodeBytes,
  isOfficePath,
  isTextPath,
  officePackageToMarkdown,
  sampleEntries,
  slug,
} from "./convert.mjs";
import { readZip, zipStored } from "./zip.mjs";

const filesInput = document.querySelector("#files");
const pick = document.querySelector("#pick");
const drop = document.querySelector("#drop");
const sample = document.querySelector("#sample");
const paste = document.querySelector("#paste");
const convertPaste = document.querySelector("#convert-paste");
const status = document.querySelector("#status");
const warnings = document.querySelector("#warnings");
const find = document.querySelector("#find");
const list = document.querySelector("#list");
const sheet = document.querySelector("#sheet");
const empty = document.querySelector("#empty");
const docTitle = document.querySelector("#doc-title");
const docSource = document.querySelector("#doc-source");
const preview = document.querySelector("#preview");
const source = document.querySelector("#source");
const copyButton = document.querySelector("#copy");
const downloadButton = document.querySelector("#download");
const downloadAllButton = document.querySelector("#download-all");

let documents = [];
let selected = 0;

const folder = document.querySelector("#folder");

pick.addEventListener("click", () => {
  filesInput.webkitdirectory = false;
  filesInput.click();
});

folder.addEventListener("click", () => {
  filesInput.webkitdirectory = true;
  filesInput.click();
});

filesInput.addEventListener("change", () => {
  const picked = [...filesInput.files];
  filesInput.value = "";
  filesInput.webkitdirectory = false;
  if (picked.length) void ingestFiles(picked);
});

for (const type of ["dragenter", "dragover"]) {
  drop.addEventListener(type, (event) => {
    event.preventDefault();
    drop.classList.add("hot");
  });
}
drop.addEventListener("dragleave", () => drop.classList.remove("hot"));
drop.addEventListener("drop", (event) => {
  event.preventDefault();
  drop.classList.remove("hot");
  if (event.dataTransfer?.files?.length) void ingestFiles(event.dataTransfer.files);
});

sample.addEventListener("click", () => {
  showResult(combineTexts(sampleEntries()), "Sample threads and posts. Drop your own export to replace them.");
});

convertPaste.addEventListener("click", () => {
  const text = paste.value.trim();
  if (!text) {
    status.textContent = "Paste a post or a chat first.";
    return;
  }
  const path = text.startsWith("<") ? "pasted.html" : (/^[\[{]/.test(text) ? "pasted.json" : "pasted.txt");
  showResult(combineTexts([{ path, text }]));
});

find.addEventListener("input", () => renderList());

copyButton.addEventListener("click", async () => {
  const doc = current();
  if (!doc) return;
  try {
    await navigator.clipboard.writeText(doc.markdown);
    status.textContent = "Copied the Markdown.";
  } catch {
    source.focus();
    status.textContent = "Clipboard permission was denied. The Markdown is in the box on the right.";
  }
});

downloadButton.addEventListener("click", () => {
  const doc = current();
  if (doc) download(doc.filename, doc.markdown);
});

downloadAllButton.addEventListener("click", () => {
  const bytes = zipStored(documents.map((doc) => ({ name: doc.filename, text: doc.markdown })));
  const blob = new Blob([bytes], { type: "application/zip" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "markdown.zip";
  link.click();
  URL.revokeObjectURL(url);
});

function current() {
  return visible()[selected] || null;
}

function visible() {
  const query = find.value.trim().toLowerCase();
  if (!query) return documents;
  return documents.filter((doc) => {
    const people = (doc.people || []).join("\n").toLowerCase();
    return doc.title.toLowerCase().includes(query)
      || people.includes(query)
      || doc.markdown.toLowerCase().includes(query);
  });
}

async function ingestFiles(fileList) {
  status.textContent = "Reading…";
  warnings.replaceChildren();
  const textEntries = [];
  const collectedWarnings = [];
  const extraDocuments = [];
  for (const file of fileList) {
    try {
      const part = await readFile(file);
      textEntries.push(...part.textEntries);
      collectedWarnings.push(...part.warnings);
      extraDocuments.push(...part.documents);
    } catch (error) {
      collectedWarnings.push(`${file.name}: ${error instanceof Error ? error.message : "could not read"}`);
    }
  }
  const combined = combineTexts(textEntries);
  showResult({
    documents: uniquify([...combined.documents, ...extraDocuments]),
    warnings: [...combined.warnings, ...collectedWarnings],
  });
}

async function readFile(file) {
  const name = file.webkitRelativePath || file.name;
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length > 250 * 1024 * 1024) throw new Error("larger than 250 MB");
  if (isZip(bytes, name)) return readArchive(name, bytes);
  if (name.toLowerCase().endsWith(".pdf")) {
    return { textEntries: [], warnings: [], documents: [await pdfDocument(name, bytes)] };
  }
  return {
    textEntries: [{ path: name, text: decodeBytes(bytes) }],
    warnings: [],
    documents: [],
  };
}

function isZip(bytes, name) {
  const zipName = /\.(zip|docx|pptx|xlsx)$/i.test(name);
  const magic = bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
  return zipName || magic;
}

async function readArchive(name, bytes) {
  const { entries, warnings } = await readZip(bytes);
  const office = [];
  const textEntries = [];
  const documents = [];
  let pdfCount = 0;
  for (const entry of entries) {
    if (isOfficePath(entry.path)) {
      office.push({ path: entry.path, text: decodeBytes(entry.data) });
      continue;
    }
    if (entry.path.toLowerCase().endsWith(".pdf")) {
      pdfCount += 1;
      if (pdfCount <= 3 && entry.data.length <= 20 * 1024 * 1024) {
        documents.push(await pdfDocument(entry.path, entry.data));
      } else {
        warnings.push(`${entry.path}: skipped. Drop that PDF on its own if you still need it.`);
      }
      continue;
    }
    if (isTextPath(entry.path) && entry.data.length <= 8 * 1024 * 1024) {
      textEntries.push({ path: `${name}/${entry.path}`, text: decodeBytes(entry.data) });
    }
  }
  if (office.length) {
    const converted = officePackageToMarkdown(office);
    const title = name.replace(/\.(docx|pptx|xlsx|zip)$/i, "") || converted?.title || "Document";
    const body = converted?.markdown?.trim() || "";
    const markdown = body.startsWith("# ") ? `${body}\n` : `# ${title}\n\n${body}\n`;
    return {
      textEntries: [],
      warnings,
      documents: [{
        kind: "file",
        title,
        filename: `${slug(title)}.md`,
        source: "File",
        people: [],
        markdown,
      }],
    };
  }
  return { textEntries, warnings, documents };
}

async function pdfDocument(name, bytes) {
  status.textContent = "Reading the PDF in this tab. Loading the PDF reader library…";
  const pdfjs = await import("https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs";
  const doc = await pdfjs.getDocument({ data: bytes }).promise;
  const pages = Math.min(doc.numPages, 80);
  const chunks = [];
  for (let pageNumber = 1; pageNumber <= pages; pageNumber += 1) {
    const page = await doc.getPage(pageNumber);
    const content = await page.getTextContent();
    const rows = new Map();
    for (const item of content.items) {
      if (!item.str) continue;
      const y = Math.round(item.transform[5]);
      if (!rows.has(y)) rows.set(y, []);
      rows.get(y).push({ x: item.transform[4], str: item.str });
    }
    const lines = [...rows.entries()]
      .sort((a, b) => b[0] - a[0])
      .map(([, parts]) => parts.sort((a, b) => a.x - b.x).map((part) => part.str).join(" ").trim())
      .filter(Boolean);
    chunks.push(lines.join("\n"));
  }
  const title = name.split("/").pop()?.replace(/\.pdf$/i, "") || "PDF";
  const note = doc.numPages > pages ? `\n\nStopped after ${pages} pages.\n` : "\n";
  return {
    kind: "file",
    title,
    filename: `${slug(title)}.md`,
    source: "PDF",
    people: [],
    markdown: `# ${title}\n\n${chunks.filter(Boolean).join("\n\n")}${note}`,
  };
}

function showResult(result, note) {
  documents = result.documents;
  selected = 0;
  find.value = "";
  const chats = documents.filter((doc) => doc.kind === "chat").length;
  const posts = documents.filter((doc) => doc.kind === "post").length;
  const files = documents.length - chats - posts;
  const bits = [];
  if (chats) bits.push(`${chats} chat${chats === 1 ? "" : "s"}`);
  if (posts) bits.push(`${posts} post file${posts === 1 ? "" : "s"}`);
  if (files) bits.push(`${files} document${files === 1 ? "" : "s"}`);
  status.textContent = bits.length
    ? `${note ? `${note} ` : ""}Ready: ${bits.join(", ")}. Search a person to open that thread.`
    : "Nothing in that file could be turned into Markdown.";
  warnings.replaceChildren();
  for (const warning of result.warnings || []) {
    const item = document.createElement("li");
    item.textContent = warning;
    warnings.append(item);
  }
  renderList();
}

function renderList() {
  const docs = visible();
  if (selected >= docs.length) selected = 0;
  list.replaceChildren();
  for (const [index, doc] of docs.entries()) {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("aria-pressed", index === selected ? "true" : "false");
    const title = document.createElement("span");
    title.textContent = doc.title;
    const meta = document.createElement("small");
    meta.textContent = `${labelFor(doc.kind)} · ${doc.filename}`;
    button.append(title, meta);
    button.addEventListener("click", () => {
      selected = index;
      renderList();
    });
    list.append(button);
  }
  const doc = docs[selected];
  downloadAllButton.hidden = documents.length < 2;
  if (!doc) {
    sheet.hidden = true;
    empty.hidden = false;
    empty.querySelector("h2").textContent = documents.length ? "Nothing under that name" : "Messages with someone";
    empty.querySelector("p").textContent = documents.length
      ? "Try another person, or clear the search."
      : "Search after you drop the download. A thread becomes one Markdown file, oldest message first, times in America/Chicago.";
    return;
  }
  empty.hidden = true;
  sheet.hidden = false;
  docTitle.textContent = doc.title;
  docSource.textContent = doc.source;
  fillViews(doc.markdown);
}

function labelFor(kind) {
  if (kind === "chat") return "Chat";
  if (kind === "post") return "Posts";
  return "File";
}

function fillViews(markdown) {
  const shown = markdown.length > 120000
    ? `${markdown.slice(0, 120000)}\n\n… The download has the rest.\n`
    : markdown;
  source.textContent = shown;
  preview.replaceChildren();
  for (const block of shown.split(/\n{2,}/)) {
    const text = block.trim();
    if (!text || text === "---") {
      if (text === "---") preview.append(document.createElement("hr"));
      continue;
    }
    if (text.startsWith("# ")) preview.append(element("h2", text.slice(2)));
    else if (text.startsWith("## ")) preview.append(element("h3", text.slice(3)));
    else {
      const paragraph = document.createElement("p");
      appendInline(paragraph, text);
      preview.append(paragraph);
    }
  }
}

function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function appendInline(parent, text) {
  const pattern = /\*\*([^*]+)\*\*|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > last) parent.append(text.slice(last, match.index));
    if (match[1] != null) {
      const strong = document.createElement("strong");
      strong.textContent = match[1];
      parent.append(strong);
    } else {
      const link = document.createElement("a");
      link.href = match[3];
      link.textContent = match[2];
      link.target = "_blank";
      link.rel = "noreferrer";
      parent.append(link);
    }
    last = match.index + match[0].length;
  }
  if (last < text.length) parent.append(text.slice(last));
}

function uniquify(docs) {
  const used = new Set();
  return docs.map((doc) => {
    let filename = doc.filename || `${slug(doc.title)}.md`;
    let n = 2;
    while (used.has(filename)) {
      filename = (doc.filename || `${slug(doc.title)}.md`).replace(/\.md$/, `-${n}.md`);
      n += 1;
    }
    used.add(filename);
    return { ...doc, filename, people: doc.people || [] };
  });
}

function download(filename, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

renderList();
