import { scheduled } from './_access.js'
import { remind } from './_remind.js'
import { json } from './_store.js'
import { io } from './_blob.js'
import { push } from './_push.js'
export const GET = async req => {
  if (!scheduled(req, process.env)) return json({}, 403)
  try { return json(await remind(io, push, Date.now(), process.env.LIBRARY_ID)) }
  catch { return json({ error: 'Reminders could not run' }, 503) }
}
