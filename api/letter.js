import { letterRoute } from './_letter.js'
import { io } from './_blob.js'
const run = req => letterRoute(io, req, process.env)
export { run as GET, run as POST }
