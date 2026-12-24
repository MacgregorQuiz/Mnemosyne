# Mnemosyne

A private reading library. On Vercel, every device that opens the address shares one library, kept in a private Vercel Blob store. There is no sign-in: anyone with the address can read and change it. Each device also keeps its own copy, so it works offline.

## Run it on the ThinkPad

Run this way there is no shared library: each device keeps its own.

1. Install Node 22 or later.
2. In this folder, run `node serve.mjs`.
3. Open http://localhost:4173.

## Put it on the iPhone and iPad from the ThinkPad

An iPhone allows the microphone only on a secure (https) address.

1. Install Tailscale on the ThinkPad, iPhone and iPad, and sign in to the same account.
2. With `node serve.mjs` running, run `tailscale serve --bg 4173` on the ThinkPad.
3. Open the https address it prints in Safari on the phone.
4. Tap Share, then Add to Home Screen. Always open it from that icon: Safari and the icon keep separate libraries.

Keep the same address. The library belongs to the address, so make a backup before you change it.

## Change it

`npm install`, `npm run dev` to work on it, `npm test` for the tests, `npm run build` to rebuild `dist`.

## Where things are

- `src/db.ts` what is stored
- `src/speech.ts`, `src/speech.worker.ts` recording and transcription (Whisper)
- `src/write.tsx`, `src/page-doc.ts` written pages: type, speak at the cursor, edit
- `src/ocr.ts` reading photographed pages (Tesseract)
- `src/kindle.ts` Kindle imports
- `src/smart.ts` tags, related notes, search and the daily nine
- `src/sync.ts`, `api/` the shared library: newest edit wins, both copies of a page kept if edited in two places, one snapshot a day kept 60 days
- `src/reading.tsx`, `src/period.ts` reading history and correcting a sitting
- `src/habit.ts`, `src/habit-ui.tsx` daily goal, reading story, one-document view of a book or a stretch of time
- `src/spoken.ts` spoken layout: new paragraph, quote, end quote, page numbers
- `src/remind.ts`, `public/push.js`, `api/remind.js` reminders, sent every quarter of an hour by the schedule in `vercel.json`
- `src/backup.ts` backup, restore and export

The speech model downloads once from huggingface.co. Book details come from openlibrary.org. Artwork is public domain, from The Metropolitan Museum of Art.
