import { authorized } from './_access.js'
import { syncRoute } from './_store.js'
import { io } from './_blob.js'
export const POST = req => authorized(io, req, process.env, site => syncRoute(io, req, site.lib), false)
