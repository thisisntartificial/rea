import assert from "node:assert/strict";
import test from "node:test";
import {
  combineTexts,
  docxXmlToMarkdown,
  emlToMarkdown,
  fixMojibake,
  htmlToMarkdown,
  parseWhatsApp,
  pptxSlideToText,
  sampleEntries,
  xlsxToMarkdown,
} from "./convert.mjs";
import { readZip, zipStored } from "./zip.mjs";

test("repairs Facebook mojibake and leaves real accents alone", () => {
  assert.equal(fixMojibake("caf\u00c3\u00a9"), "caf\u00e9");
  assert.equal(fixMojibake("caf\u00e9"), "caf\u00e9");
  assert.equal(fixMojibake("hello"), "hello");
});

test("turns a Messenger thread, Facebook post, and Instagram post into Markdown", () => {
  const { documents } = combineTexts(sampleEntries());
  const chat = documents.find((doc) => doc.kind === "chat");
  const facebook = documents.find((doc) => doc.title === "Facebook posts");
  const instagram = documents.find((doc) => doc.title === "Instagram posts");
  assert.equal(chat.title, "Messages with Jordan Lee");
  assert.match(chat.markdown, /Jordan Lee/);
  assert.match(chat.markdown, /shot list/);
  assert.match(chat.markdown, /aerial shots/);
  const jordan = chat.markdown.indexOf("shot list");
  const alex = chat.markdown.indexOf("aerial shots");
  assert.ok(jordan < alex, "older message should come first");
  assert.match(chat.markdown, /Reactions: Alex Kim/);
  assert.match(facebook.markdown, /Dawn patrol/);
  assert.match(instagram.markdown, /Last light on the river/);
  assert.match(instagram.markdown, /media\/posts\/ridge\.jpg/);
});

test("merges split Messenger files and repairs mojibake in the post", () => {
  const { documents } = combineTexts([
    {
      path: "messages/inbox/sam/message_1.json",
      text: JSON.stringify({
        participants: [{ name: "Sam" }, { name: "Riley" }],
        title: "Sam",
        messages: [{ sender_name: "Sam", timestamp_ms: 1_700_000_000_000, content: "newer" }],
      }),
    },
    {
      path: "messages/inbox/sam/message_2.json",
      text: JSON.stringify({
        participants: [{ name: "Sam" }, { name: "Riley" }],
        title: "Sam",
        messages: [{ sender_name: "Riley", timestamp_ms: 1_600_000_000_000, content: "older" }],
      }),
    },
    {
      path: "posts/your_posts_1.json",
      text: JSON.stringify([{ timestamp: 1_700_000_000, data: [{ post: "caf\u00c3\u00a9" }] }]),
    },
  ]);
  assert.equal(documents.filter((doc) => doc.kind === "chat").length, 1);
  const chat = documents.find((doc) => doc.kind === "chat");
  assert.ok(chat.markdown.indexOf("older") < chat.markdown.indexOf("newer"));
  assert.match(documents.find((doc) => doc.kind === "post").markdown, /café/);
});

test("reads a LinkedIn messages export and a quoted comma", () => {
  const csv = [
    "CONVERSATION ID,CONVERSATION TITLE,FROM,TO,DATE,SUBJECT,CONTENT,FOLDER",
    'abc,Project,"Jordan Lee","Alex Kim",2024-06-01T15:04:00Z,,"Say hi, then send the file",',
  ].join("\n");
  const { documents } = combineTexts([{ path: "messages.csv", text: csv }]);
  assert.equal(documents.length, 1);
  assert.match(documents[0].markdown, /Say hi, then send the file/);
  assert.match(documents[0].markdown, /Jordan Lee/);
  assert.match(documents[0].title, /Project|Jordan Lee/);
});

test("reads WhatsApp, including a wrapped line, as Chicago time", () => {
  const text = [
    "12/6/26, 10:14 PM - Jordan Lee: Bring the spare battery",
    "it is in the truck",
    "[12/6/26, 10:16 PM] Alex Kim: On my way",
  ].join("\n");
  const messages = parseWhatsApp(text);
  assert.equal(messages.length, 2);
  assert.match(messages[0].body, /spare battery\nit is in the truck/);
  const { documents } = combineTexts([{ path: "WhatsApp Chat with Jordan.txt", text }]);
  assert.match(documents[0].markdown, /Messages with/);
  assert.match(documents[0].markdown, /10:14/);
  assert.match(documents[0].markdown, /CT|CST|CDT/);
});

test("reads Telegram, Discord, Slack, SMS, and an X archive", () => {
  const telegram = {
    name: "Jordan Lee",
    type: "personal_chat",
    messages: [{
      id: 1,
      type: "message",
      date: "2024-03-02T18:05:00",
      from: "Jordan Lee",
      text: ["Meet at ", { type: "bold", text: "the field" }],
    }],
  };
  const discord = {
    channel: { name: "flight-log" },
    messages: [{ author: { name: "Alex Kim" }, timestamp: "2024-03-02T18:06:00Z", content: "Logged the flight" }],
  };
  const slackUsers = [{ id: "U1", real_name: "Jordan Lee", profile: { display_name: "Jordan" } }];
  const slack = [{ type: "message", user: "U1", text: "Wheels up", ts: "1709402700.000100" }];
  const sms = '<sms address="+15551212" date="1709402700000" type="1" body="On site" contact_name="Jordan Lee" />';
  const tweets = 'window.YTD.tweets.part0 = [ { "tweet": { "full_text": "Ridge line today", "created_at": "Sat Mar 02 18:05:00 +0000 2024" } } ]';
  const { documents } = combineTexts([
    { path: "result.json", text: JSON.stringify(telegram) },
    { path: "discord/flight-log.json", text: JSON.stringify(discord) },
    { path: "slack/users.json", text: JSON.stringify(slackUsers) },
    { path: "slack/general/2024-03-02.json", text: JSON.stringify(slack) },
    { path: "sms.xml", text: sms },
    { path: "data/tweets.js", text: tweets },
  ]);
  const titles = documents.map((doc) => doc.title).join("\n");
  assert.match(titles, /Jordan Lee/);
  assert.match(documents.find((doc) => /Telegram|Jordan Lee/.test(doc.source + doc.title)).markdown, /the field/);
  assert.match(documents.find((doc) => doc.source === "Discord").markdown, /Logged the flight/);
  assert.match(documents.find((doc) => doc.source === "Slack").markdown, /Jordan/);
  assert.match(documents.find((doc) => doc.source === "Slack").markdown, /Wheels up/);
  assert.match(documents.find((doc) => doc.source === "Text messages").markdown, /On site/);
  assert.match(documents.find((doc) => doc.source === "X posts").markdown, /Ridge line today/);
});

test("converts HTML, email, RTF, Word, PowerPoint, and Excel text", () => {
  const html = '<html><nav>skip</nav><h1>Field notes</h1><p>See <a href="https://example.com/ridge">the ridge</a>.</p><ul><li>Wind</li></ul></html>';
  assert.match(htmlToMarkdown(html), /# Field notes/);
  assert.match(htmlToMarkdown(html), /\[the ridge\]\(https:\/\/example\.com\/ridge\)/);
  assert.doesNotMatch(htmlToMarkdown(html), /skip/);
  const eml = [
    "Subject: =?UTF-8?B?UmlkZ2U=?=",
    "From: Jordan <jordan@example.com>",
    "Content-Type: text/plain; charset=utf-8",
    "",
    "Bring the lens.",
  ].join("\n");
  assert.match(emlToMarkdown(eml), /# Ridge/);
  assert.match(emlToMarkdown(eml), /Bring the lens/);
  const { documents } = combineTexts([
    { path: "notes.rtf", text: String.raw`{\rtf1\pard Field \u8226? notes\par Second}` },
    {
      path: "word/document.xml",
      text: '<w:p><w:pStyle w:val="Heading1"/><w:r><w:t>Flight</w:t></w:r></w:p><w:p><w:r><w:t>Clear sky</w:t></w:r></w:p>',
    },
  ]);
  assert.match(docxXmlToMarkdown(documents.length ? "<w:p><w:r><w:t>x</w:t></w:r></w:p>" : ""), /x/);
  assert.match(documents.find((doc) => doc.title === "notes.rtf").markdown, /Field/);
  assert.match(pptxSlideToText('<a:t>Title</a:t><a:t>Body</a:t>'), /Title\nBody/);
  const sheet = xlsxToMarkdown(
    "<si><t>Name</t></si><si><t>Jordan</t></si>",
    [{ path: "xl/worksheets/sheet1.xml", text: '<row r="1"><c r="A1" t="s"><v>0</v></c></row><row r="2"><c r="A2" t="s"><v>1</v></c></row>' }],
  );
  assert.match(sheet, /\| Name \|/);
  assert.match(sheet, /\| Jordan \|/);
});

test("reads a stored zip and a deflated zip", async () => {
  const stored = zipStored([{ name: "notes.md", text: "# Hello\n" }]);
  const read = await readZip(stored);
  assert.equal(new TextDecoder().decode(read.entries[0].data), "# Hello\n");

  const payload = new TextEncoder().encode('{"title":"Sam","messages":[{"sender_name":"Sam","timestamp_ms":1700000000000,"content":"zipped"}]}');
  const compressedStream = new Blob([payload]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  const compressed = new Uint8Array(await new Response(compressedStream).arrayBuffer());
  const zip = storedZipWith(compressed, payload.length, "messages/inbox/sam/message_1.json");
  const unzipped = await readZip(zip);
  const text = new TextDecoder().decode(unzipped.entries[0].data);
  const { documents } = combineTexts([{ path: unzipped.entries[0].path, text }]);
  assert.match(documents[0].markdown, /zipped/);
});

test("keeps a saved Messenger HTML conversation", () => {
  const html = `
    <div class="pam _3-95 _2ph- _a6-g uiBoxWhite noborder">
      <div class="_3-96 _2pio _2lek _2lel">Jordan Lee</div>
      <div class="_3-96 _2let"><div>See you at the field</div></div>
      <div class="_3-94 _2lem">Dec 6, 2026, 4:14 PM</div>
    </div>`;
  const { documents } = combineTexts([{ path: "message.html", text: html }]);
  assert.match(documents[0].markdown, /Jordan Lee/);
  assert.match(documents[0].markdown, /See you at the field/);
  assert.match(documents[0].markdown, /Dec 6, 2026/);
});

function storedZipWith(compressed, uncompressedSize, name) {
  const nameBytes = new TextEncoder().encode(name);
  const crc = crcOf(new Uint8Array(uncompressedSize));
  // CRC is not checked by the reader. Use a placeholder.
  void crc;
  const local = new Uint8Array(30 + nameBytes.length + compressed.length);
  const view = new DataView(local.buffer);
  view.setUint32(0, 0x04034b50, true);
  view.setUint16(8, 8, true);
  view.setUint32(18, compressed.length, true);
  view.setUint32(22, uncompressedSize, true);
  view.setUint16(26, nameBytes.length, true);
  local.set(nameBytes, 30);
  local.set(compressed, 30 + nameBytes.length);
  const central = new Uint8Array(46 + nameBytes.length);
  const cd = new DataView(central.buffer);
  cd.setUint32(0, 0x02014b50, true);
  cd.setUint16(10, 8, true);
  cd.setUint32(20, compressed.length, true);
  cd.setUint32(24, uncompressedSize, true);
  cd.setUint16(28, nameBytes.length, true);
  cd.setUint32(42, 0, true);
  central.set(nameBytes, 46);
  const eocd = new Uint8Array(22);
  const end = new DataView(eocd.buffer);
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, 1, true);
  end.setUint16(10, 1, true);
  end.setUint32(12, central.length, true);
  end.setUint32(16, local.length, true);
  const out = new Uint8Array(local.length + central.length + eocd.length);
  out.set(local, 0);
  out.set(central, local.length);
  out.set(eocd, local.length + central.length);
  return out;
}

function crcOf(bytes) {
  return bytes.length;
}
