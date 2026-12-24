# Mnemosyne

A private reading library. Local devices work offline. Shared mode serves one library from private Vercel Blob and requires a server-verified library session. Sign in on trusted devices only. Signing out stops server access and leaves the offline copy readable.

**Upgrading a shared library?** Older deployments let anyone with the address read and change the library. Treat that address as public. Before switching on protection, back up every device, keep the original address and follow the [phased migration](DAILY_EMAIL.md#phased-migration). Never clear site data to fix sign-in.

**Daily email starts off.** Open Rediscover → Daily email for an on-device preview. See [Daily email](DAILY_EMAIL.md) for privacy limits, optional single-owner setup and dry-run checks.

## Find and revisit ideas

- Library searches notes, pages, titles, authors, locations and tags offline. Choose a suggested spelling or use a prefix. The separate Add a book form still looks up titles on Open Library.
- To add private semantic results, open **Search by meaning** in Library or Connect, then **Download and enable**. [Local search and review](DISCOVERY.md) explains the download, permissions, offline use and limitations.
- In Rediscover choose **Remembered** or **Forgotten** to schedule another review. **Important** toggles priority. You can still choose an interval manually.
- In Connect follow an entry to explore its neighbours, inspect the original, or save a link. Monthly insights opens the entries behind each theme and book count.

## Run it on the ThinkPad

Run this way there is no shared library: each device keeps its own.

1. Use Node 22.12 or newer in the Node 22 line.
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

`npm ci --ignore-scripts`, `npm run dev` to work on it, `npm test` for the tests, `npm run build` to rebuild `dist`.

## Where things are

- `src/db.ts` what is stored
- `src/speech.ts`, `src/speech.worker.ts` recording and transcription (Whisper)
- `src/write.tsx`, `src/page-doc.ts` written pages: type, speak at the cursor, edit
- `src/ocr.ts` reading photographed pages (Tesseract)
- `src/kindle.ts` Kindle imports
- `src/smart.ts`, `src/review.ts`, `src/spacing.ts` tags and scheduled daily review
- `src/find.ts`, `src/use-search.ts`, `src/meaning.tsx` word and semantic search
- `src/insights.ts`, `src/connections.tsx` map and monthly insights
- `src/sync.ts`, `api/` the shared library: newest edit wins, both copies of a page kept if edited in two places, one snapshot a day kept 60 days
- `api/_access.js`, `api/login.js` library sessions and sign-in recovery
- `src/letter.js`, `src/letter-ui.tsx`, `api/_letter.js` email choices, preview and delivery
- `src/reading.tsx`, `src/period.ts` reading history and correcting a sitting
- `src/habit.ts`, `src/habit-ui.tsx` daily goal, reading story, one-document view of a book or a stretch of time
- `src/spoken.ts` spoken layout: new paragraph, quote, end quote, page numbers
- `src/remind.ts`, `public/push.js`, `api/remind.js` reminders, sent every quarter of an hour by the schedule in `vercel.json`
- `src/backup.ts` backup, restore and export

The speech model downloads once from huggingface.co. Book details come from openlibrary.org. Artwork is public domain, from The Metropolitan Museum of Art.
