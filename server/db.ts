import { readFileSync } from 'node:fs'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'

/** Error de una regla de negocio: el mensaje está pensado para mostrarse al usuario. */
export class RuleError extends Error {
  readonly status: 400 | 401 | 403 | 404 | 409
  constructor(message: string, status: 400 | 401 | 403 | 404 | 409 = 409) {
    super(message)
    this.status = status
  }
}

/** Base de datos más reloj. El reloj se puede reemplazar en los tests y en la carga de datos. */
export class Store {
  db: DatabaseSync
  now: () => Date
  private depth = 0

  constructor(path: string, now: () => Date = () => new Date()) {
    this.db = new DatabaseSync(path)
    this.now = now
    this.db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;')
    if (!this.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'users'")) {
      this.db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'))
    }
  }

  all<T = Row>(sql: string, ...params: SQLInputValue[]): T[] {
    return this.db.prepare(sql).all(...params) as T[]
  }

  get<T = Row>(sql: string, ...params: SQLInputValue[]): T | undefined {
    return this.db.prepare(sql).get(...params) as T | undefined
  }

  /** Ejecuta una escritura y devuelve el id insertado. */
  run(sql: string, ...params: SQLInputValue[]): number {
    return Number(this.db.prepare(sql).run(...params).lastInsertRowid)
  }

  /**
   * Todo o nada. IMMEDIATE toma el bloqueo de escritura antes de leer el stock,
   * así dos puestos no pueden vender el mismo kilo. Una llamada anidada usa un
   * SAVEPOINT: si falla, se deshace sola aunque la de afuera siga adelante.
   */
  tx<T>(fn: () => T): T {
    const nested = this.depth > 0
    const point = `nivel_${this.depth}`
    this.db.exec(nested ? `SAVEPOINT ${point}` : 'BEGIN IMMEDIATE')
    this.depth++
    try {
      const result = fn()
      this.db.exec(nested ? `RELEASE ${point}` : 'COMMIT')
      return result
    } catch (error) {
      this.db.exec(nested ? `ROLLBACK TO ${point}; RELEASE ${point}` : 'ROLLBACK')
      throw error
    } finally {
      this.depth--
    }
  }

  /** Pasa a usar otra base ya abierta. */
  switchTo(other: Store): void {
    const old = this.db
    this.db = other.db
    old.close()
  }

  copySessions(from: Store): void {
    for (const row of from.all<{ token_hash: string; user_id: number; expires_at: string }>('SELECT * FROM sessions')) {
      this.run('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)', row.token_hash, row.user_id, row.expires_at)
    }
  }

  /** Cambia cuando otro proceso escribió en la misma base. Las escrituras propias no lo mueven. */
  outsideVersion(): number {
    return this.get<{ data_version: number }>('PRAGMA data_version')!.data_version
  }

  nowIso(): string {
    return this.now().toISOString()
  }

  today(): string {
    return localDay(this.now())
  }

  audit(userId: number | null, action: string, detail: string): void {
    this.run('INSERT INTO audit_log (at, user_id, action, detail) VALUES (?, ?, ?, ?)', this.nowIso(), userId, action, detail)
  }
}

// SQLite devuelve filas sin tipo; cada consulta sabe qué columnas pide.
export type Row = Record<string, any>

// Argentina usa UTC-3 todo el año.
const OFFSET_MS = 3 * 3600_000

export function localDay(date: Date): string {
  return new Date(date.getTime() - OFFSET_MS).toISOString().slice(0, 10)
}

/** Instante UTC en que empieza un día de negocio. */
export function dayStart(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + OFFSET_MS).toISOString()
}

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

export const kg = (g: number) => `${(g / 1000).toLocaleString('es-AR', { maximumFractionDigits: 3 })} kg`
export const degrees = (dc: number) => `${(dc / 10).toLocaleString('es-AR', { minimumFractionDigits: 1 })} °C`
export const lineTotal = (priceCents: number, qtyG: number) => Math.round((priceCents * qtyG) / 1000)
