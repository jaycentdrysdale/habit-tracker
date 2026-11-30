import { randomBytes, scrypt, timingSafeEqual, createHash, type ScryptOptions } from 'node:crypto'

// scrypt (built into Node, memory-hard). Stored as: scrypt$N$r$p$salt$hash
const N = 16384
const R = 8
const P = 1
const KEYLEN = 64

function derive(password: string, salt: Buffer, opts: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password.normalize('NFKC'), salt, KEYLEN, { ...opts, maxmem: 64 * 1024 * 1024 }, (err, key) =>
      err ? reject(err) : resolve(key),
    ),
  )
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const key = await derive(password, salt, { N, r: R, p: P })
  return ['scrypt', N, R, P, salt.toString('base64url'), key.toString('base64url')].join('$')
}

export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  if (!stored) {
    // Spend the same time as a real check so response time doesn't reveal unknown emails.
    await derive(password, randomBytes(16), { N, r: R, p: P })
    return false
  }
  const [scheme, n, r, p, salt, hash] = stored.split('$')
  if (scheme !== 'scrypt' || !salt || !hash) return false
  const expected = Buffer.from(hash, 'base64url')
  const actual = await derive(password, Buffer.from(salt, 'base64url'), { N: +n, r: +r, p: +p })
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

/** Random URL-safe token (for session cookies and reset links). */
export const newToken = () => randomBytes(32).toString('base64url')

/** Only hashes of tokens are stored in the database. */
export const hashToken = (token: string) => createHash('sha256').update(token).digest()
