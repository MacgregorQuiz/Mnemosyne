import { mediaRoute } from './_store.js'
import { io } from './_blob.js'
export const GET = req => mediaRoute(io, req)
export const PUT = req => mediaRoute(io, req)
