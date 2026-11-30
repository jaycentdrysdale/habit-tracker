// Vercel serverless function: every /api/* request is rewritten here (see vercel.json).
import { handle } from '../server/router.js'

export default handle
