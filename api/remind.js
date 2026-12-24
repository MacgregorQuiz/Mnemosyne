import { remind } from './_remind.js'
import { json } from './_store.js'
import { io } from './_blob.js'
import { push } from './_push.js'
/** Called by the schedule in vercel.json. Calling it by hand changes nothing: each day is sent once. */
export const GET = async req => { try { const r = await remind(io, push); console.log('reminders', req.headers.get('user-agent')?.slice(0, 30), r.sent); return json(r) } catch (e) { console.error(e); return json({ error: 'Reminders could not run' }, 503) } }
