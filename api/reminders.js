import { authorized } from './_access.js'
import { pushRoute } from './_remind.js'
import { io } from './_blob.js'
import { push } from './_push.js'
const run = req => authorized(io, req, process.env, site => pushRoute(io, push, req, site.lib))
export { run as GET, run as POST, run as DELETE }
