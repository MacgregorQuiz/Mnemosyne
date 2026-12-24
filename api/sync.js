import { syncRoute } from './_store.js'
import { io } from './_blob.js'
export const POST = req => syncRoute(io, req)
