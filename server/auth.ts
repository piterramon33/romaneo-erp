import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import type { Role } from '../shared/permissions.ts'
import { RuleError, type Store } from './db.ts'

export interface User { id: number; name: string; username: string; role: Role; sector: string }

const SESSION_HOURS = 12

export function hashPassword(password: string): string {
  const salt = randomBytes(16)
  return `${salt.toString('hex')}:${scryptSync(password, salt, 32).toString('hex')}`
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':')
  return timingSafeEqual(scryptSync(password, Buffer.from(salt!, 'hex'), 32), Buffer.from(hash!, 'hex'))
}

// La cookie lleva el token; la base solo guarda su hash.
const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex')

// Con usuario inexistente se compara igual, para no revelar qué usuarios existen.
const DUMMY_HASH = hashPassword(randomBytes(8).toString('hex'))

const attempts = new Map<string, { count: number; until: number }>()

export function login(s: Store, username: string, password: string, limitAttempts = true): { token: string; user: User } {
  const key = username.toLowerCase()
  const now = s.now().getTime()
  const seen = attempts.get(key)
  if (limitAttempts && seen && seen.until > now && seen.count >= 8) {
    throw new RuleError('Demasiados intentos. Esperá unos minutos y probá de nuevo.', 403)
  }
  const row = s.get('SELECT * FROM users WHERE username = ? AND active = 1', key)
  if (!verifyPassword(password, row?.password_hash ?? DUMMY_HASH) || !row) {
    if (attempts.size > 1000) attempts.clear()
    attempts.set(key, { count: seen && seen.until > now ? seen.count + 1 : 1, until: now + 5 * 60_000 })
    throw new RuleError('El usuario o la contraseña no coinciden.', 401)
  }
  attempts.delete(key)
  const token = randomBytes(32).toString('base64url')
  s.run('DELETE FROM sessions WHERE expires_at < ?', s.nowIso())
  s.run(
    'INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)',
    tokenHash(token), row.id, new Date(now + SESSION_HOURS * 3600_000).toISOString(),
  )
  return { token, user: { id: row.id, name: row.name, username: row.username, role: row.role, sector: row.sector } }
}

export function sessionUser(s: Store, token: string | undefined): User | undefined {
  if (!token) return undefined
  return s.get<User>(
    `SELECT u.id, u.name, u.username, u.role, u.sector FROM sessions x JOIN users u ON u.id = x.user_id
     WHERE x.token_hash = ? AND x.expires_at > ? AND u.active = 1`, tokenHash(token), s.nowIso(),
  )
}

export function logout(s: Store, token: string | undefined): void {
  if (token) s.run('DELETE FROM sessions WHERE token_hash = ?', tokenHash(token))
}
