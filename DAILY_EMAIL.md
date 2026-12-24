# Shared access and daily email

**Start with delivery off.** Rediscover → Daily email previews passages on this device. A local installation needs no account, credentials or mail service. Previewing never marks a note reviewed or submits notebook text to the mail provider. Exclude, Snooze and Restore are real note changes and follow normal sync.

## What comes back

The existing daily review offers up to nine cards. It skips pages and now avoids using a selected entry again in a connection. The email offers up to three passages, including written pages. Its source filters and schedule are temporary until the owner saves them.

- [Readwise’s review controls](https://docs.readwise.io/highlights/docs/faqs/reviewing-highlights) informed the feedback, rating and repeat rules. A reader can exclude indefinitely or snooze for 30 days without archiving. Restore under Exclusions. Text, exclusion and snooze use independent clocks on the device and server. Equal choice timestamps favor hiding. Quotes and thoughts saved from a page inherit its choices. Entries linked to an excluded or snoozed page are also withheld.
- [Day One’s On This Day](https://dayoneapp.com/guides/tips-and-tutorials/on-this-day-view/) informed the source choices and anniversary preference. Matching month and day in the chosen zone take priority, including multiple same-kind anniversaries. February 29 matches only in leap years. The selector favors less recently reviewed entries and favourites, reserves room for an unrated entry when possible, mixes kinds and sources, and shuffles ties daily.
- A due thought marked Forgotten gets priority after anniversaries, subject to all rest periods. Important increases the preference among otherwise comparable entries. The preview and email use the same selector and reflection function. A link or shared word between two selected passages can prompt a comparison with citations to both originals. Without such evidence the email offers a general question. No tags, review grades, model output or embeddings enter the message.
- Filed quotes, pages and thoughts qualify after seven calendar days. The selector skips deleted, archived, inbox, empty, pending or failed transcript entries, orphaned book entries, future reviews, recently reviewed notes and recent email picks. In a small library, the 30-day rest may leave many quiet days. Empty emails are skipped.
- Each passage is a contiguous slice of saved plain text, up to 420 Unicode code points, with longer entries labelled as excerpts. Context includes title, book, author, chapter and location when available. The date uses the stored creation time, sometimes the import date. Original links open the entry in the app. The renderer adds no generated commentary, recordings, photos, editor markup, tracking pixels or remote images.

## Privacy boundary

This is a single-owner notebook. Treat its address as public, never as a secret. The server requires a verified session for sync, recordings, photos, reminder subscriptions and owner settings. The public application header alone cannot grant access.

Sign in only on a trusted device. The app retains a readable offline IndexedDB copy after session expiry and sign-out. Protect the device, browser profile and exported backups separately. There is no end-to-end encryption or per-person isolation. Do not activate email for encrypted or multi-user data, or for any library whose owner has not approved sending excerpts, context and notebook links to the provider and mailbox.

The login page posts directly to the canonical HTTPS origin. The server verifies a high-entropy access key, creates a random seven-day session and stores only the session token digest as a private Blob filename, with an expiry and a binding to the installation and key. The [host-only cookie](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) uses Secure, HttpOnly and SameSite=Strict. Sign out revokes this session. Rotating the access key invalidates sessions on the updated deployment. Secure or retire old deployments too.

## Phased migration

Every deployment and service change below requires separate authorization. Keep the same canonical address so installed devices retain their data.

1. **Inventory and back up first.** Open each browser profile and installed app separately. Finish recordings, verify sync and save a backup on each device. Confirm that remote-only media downloaded before relying on the archive. Back up the private store independently. Record the existing library ID privately. Never clear website data, uninstall the PWA or reset sync markers to recover access.
2. **Release the client and server together, mail off.** Set the four shared variables below for production first, then make one normal deployment on the existing origin. Without them every notebook API, including sync and push reminders, stays closed. This order avoids a period with the new client on an older server. Use one private Blob store exclusively for this library. Do not share it with previews or a replacement library. Use a separate isolated environment for testing. The server will not automatically create a missing library or repopulate a deleted store. For a new installation provision an empty private `library.json` with the approved unique UUID in `lib`, `seq` equal to zero and `items` equal to an empty object. Never overwrite an existing library.
3. **Recover each device.** An installed older client keeps its pending edits and shows a sync failure until it updates. Open it online and reload, twice if needed, until Settings offers Sign in again. Sign in with the library access key, then verify Up to date and confirm locally pending edits arrived. The service worker excludes API navigations. An authentication redirect, 401, 403 or HTML login response preserves edits. Check now retries. If the device is local-only with data, back it up and verify the displayed destination before explicitly choosing Connect and combine. An empty device connects by itself. A device already paired to a different ID stays blocked. Reconnect the original library at the same address, or use a separate fresh profile and explicitly restore a verified backup there. Never treat a mismatch as permission to upload.
4. **Protect the whole deployment, after every device has updated.** Configure an established access gateway covering the production domain, static app, functions, deployment URLs and aliases. Check all other deployments still connected to the store. Verify the plan actually protects production. Do not assume default coverage. Restrict login attempts at the gateway. Exclude credentials, request bodies and cookies from logging. Confirm that signed-out requests cannot read or write sync, media, push subscriptions or mail settings. Verify cron authorization separately with mail off. An edge login must allow the intended owner to reach the sign-in and stop pages.
5. **Check reminders.** The push scheduler accepts the same hosts and cron bearer secret as the email job. Older unbound subscriptions are ignored until the signed-in device refreshes or re-enables its reminder. Verify the schedule under protection without submitting a live notification.

If a new client ever meets the old server, for example during a rollback, email choices, ratings and Important marks stay on the device. Settings says how many notes are waiting. The new server announces that it merges these choices, and only then does the client send and confirm them. Choices that an earlier test build marked as delivered are sent once more. Until each device has synced with the new server, its exclusions cannot affect email.

### Server configuration

Use server-only settings. Keep real addresses, URLs, identifiers and credentials out of client variables, Git, screenshots and reports. Use independent, randomly generated header-safe secrets. Never prefix these names with `VITE_`.

| Shared variable | Value |
| --- | --- |
| `LIBRARY_ORIGIN` | Canonical HTTPS origin, lowercase host, no trailing slash or path |
| `LIBRARY_ID` | Exact UUID from the existing private library |
| `LIBRARY_ACCESS_KEY` | Random single-owner access key of 32–256 printable non-space ASCII characters |
| `CRON_SECRET` | Independent random secret of at least 32 characters for both scheduled jobs |

## Optional email activation

Keep `LETTER_ENABLED` unset through migration. A configuration flag cannot prove external protection. Only attest to protection after signed-out and signed-in checks on all routes and domains. Verify domain ownership with Resend, restrict the sending key, disable click and open tracking, confirm retention is acceptable and privately verify the one owner mailbox. Use only the production deployment's environment.

| Mail variable | Value |
| --- | --- |
| `LIBRARY_PROTECTED` | Exactly `true` after gateway coverage and cron checks |
| `LETTER_LIBRARY`, `LETTER_ORIGIN` | Independent pins that must exactly match the shared library ID and origin |
| `LETTER_TO`, `LETTER_FROM` | One approved bare recipient address and a verified bare sender address |
| `LETTER_OWNER_KEY` | Independent random schedule management key, at least 32 characters |
| `RESEND_API_KEY` | Restricted provider key |
| `LETTER_ENABLED` | Exactly `true` only after authorization and verification |

The handler also requires `VERCEL_ENV` to be `production`. Set every variable for Production only and connect the Blob store to Production only. A preview without them refuses all notebook, reminder and mail calls before touching storage. Verify that the [quarter-hour cron](https://vercel.com/docs/cron-jobs/manage-cron-jobs) reaches both jobs with the bearer secret, and that unsigned invocations fail. With mail still off, a scheduled `/api/letter` call must return 200 with `enabled` false. A 403 means the host or secret did not match, so neither email nor reminders would run. Vercel calls scheduled jobs on the generated hostname of the live deployment. The two jobs accept that exact hostname from the server's own `VERCEL_URL`, in production only and with the bearer secret, as well as the canonical origin. This needs system environment variables exposed to the project. Every other route accepts only the canonical origin, and links always use it. If the job still returns 403, leave delivery disabled. Do not weaken host checks.

Without a verified domain, `LETTER_FROM` can be `onboarding@resend.dev`. Resend then delivers only to the address of the Resend account itself, so `LETTER_TO` must be that address. Any other recipient is refused, and three refusals pause delivery.

After an authorized release and successful sync, unlock Delivery with the owner key. A locked preview samples all sources. The unlocked preview uses the selected sources and recent history. Choose a time, named time zone and sources, then explicitly consent and enable. Future entries in those sources can qualify. New books require selection. The server never returns a mailbox to the browser. Keep the owner key private. It stays only in the open screen’s memory.

Delivery reads the latest synced server snapshot. A pending offline edit or exclusion cannot affect that copy until synced. Pause before private edits. Pause preserves preferences. Resume requires consent. Unsubscribe removes the subscription and stop token. The footer opens a confirmation view without starting notebook sync. The random fragment token can only stop delivery. Visiting the link alone changes nothing. An in-flight provider request cannot be recalled.

## Reliability and checks

- Both schedulers check every 15 minutes with a 90-minute late window, including after midnight. A late slot uses its scheduled local date. A conditional private Blob write claims a day before the [provider request](https://resend.com/docs/api-reference/emails/send-email). The function checks settings and library versions once more and supplies a [per-library, per-day idempotency key](https://resend.com/docs/dashboard/emails/idempotency-keys). The same date cannot be claimed again after a clock change, overlap, settings edit, pause or unsubscribe.
- Unlock Delivery to see the last private outcome and available HTTP status. Accepted means provider acceptance only. Empty and changed send nothing. Definite rejections release the picks for a future date, and three repeated rejections pause delivery. Timeouts, ambiguous responses and interrupted claims are unknown. They retain the 30-day rest to avoid repeats. There is no same-day automatic retry.
- Private `letter.json` holds the schedule, deployment binding, stop token, generic outcome and recent date/ID claims. Claims are filtered to 30 days on writes and can remain stored while inactive. The file is outside sync and backups. Unsubscribe before changing the deployment binding or mailbox. Emergency shutdown can disable the flag and redeploy. That alone preserves stored preferences. Protect older deployments against rollback.
- On Node 22 run `npm test` and `npm run build`. Server handlers and shared runtime code are plain JavaScript. Tests use synthetic data and injected transports. No credentials or provider calls are needed. Verify real Blob conditional tags, deployment packaging, cron and gateway coverage separately after authorization. Only a separately authorized live test can verify actual inbox delivery.
