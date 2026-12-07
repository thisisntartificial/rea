# Anything to Markdown

A local page that turns chats, posts, and documents into `.md` files.

It does not log in to LinkedIn, Messenger, Facebook, or Instagram, and it does not upload the files you drop. Conversion runs in the browser tab. Dropping a PDF loads a PDF reader library from the network; the PDF stays on the device.

## Open it

```bash
node anything-md/serve.mjs
```

Then open `http://127.0.0.1:8765`.

```bash
node --test anything-md/convert.test.mjs
```

## What to drop

- **Messenger and Facebook.** Accounts Center → Your information and permissions → Download your information. Format: JSON. Include Messages and Posts. Drop the zip, then search the other person’s name. Messenger threads are in that download.
- **Instagram.** The same kind of JSON download, including messages and posts.
- **LinkedIn.** Settings → Data privacy → Get a copy of your data, the larger archive that includes messages. Drop the zip or `messages.csv`.
- **WhatsApp.** Export the chat without media and drop the `.txt` file.
- **A post you can already see.** Paste the text, or save the page as HTML and drop that file.
- Word, Excel, PowerPoint, PDF text, CSV, RTF, email, Telegram JSON, Slack and Discord exports, an X archive, and SMS Backup & Restore XML.

Pictures are listed by their path. They are not transcribed. Password-protected files are skipped. Times with a real timestamp are shown in America/Chicago. WhatsApp lines are read as month/day when both numbers could be a month.
