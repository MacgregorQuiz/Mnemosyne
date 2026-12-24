import { authorized } from './_access.js'
import { mediaRoute } from './_store.js'
import { io } from './_blob.js'
export const GET = req => authorized(io, req, process.env, site => mediaRoute(io, req, site.lib))
export const PUT = req => authorized(io, req, process.env, site => mediaRoute(io, req, site.lib))
