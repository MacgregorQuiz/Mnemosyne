import { remind } from './_remind.js'
import { json } from './_store.js'
import { io } from './_blob.js'
import { push } from './_push.js'
/** Called by the schedule in vercel.json. Calling it by hand changes nothing: each day is sent once. */
export const GET = async () => { try { return json(await remind(io, push)) } catch (e) { console.error(e); return json({ error: 'Reminders could not run' }, 503) } }
