import { pushRoute } from './_remind.js'
import { io } from './_blob.js'
import { push } from './_push.js'
const run = req => pushRoute(io, push, req)
export { run as GET, run as POST, run as DELETE }
