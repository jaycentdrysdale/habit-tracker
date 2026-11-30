import { config } from '../config.js'
import { HttpError } from '../http.js'
import { createFileStore } from './file.js'
import { createSqlServerStore } from './sqlserver.js'
import type { Store } from './types.js'

let store: Store | null = null

/**
 * SQL Server when SQL_CONNECTION_STRING is set. Without it, local development
 * falls back to a JSON file — but production refuses to start without a
 * real database rather than silently losing data.
 */
export function getStore(): Store {
  if (store) return store
  if (config.sqlConnectionString) {
    store = createSqlServerStore(config.sqlConnectionString)
  } else if (!config.isProduction) {
    console.warn('[streakly] SQL_CONNECTION_STRING not set — using the local development store in .data/dev-db.json')
    store = createFileStore()
  } else {
    throw new HttpError(503, 'The server is not configured with a database yet.')
  }
  return store
}
