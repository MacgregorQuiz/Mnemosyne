import { login } from './_access.js'
import { io } from './_blob.js'
const run = req => login(io, req, process.env)
export { run as GET, run as POST }
