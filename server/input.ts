import { RuleError } from './db.ts'

/** Lee campos de un JSON que llega de afuera, sin confiar en su forma. */
export class Input {
  private readonly data: Record<string, unknown>

  constructor(data: unknown) {
    if (typeof data !== 'object' || data === null || Array.isArray(data)) {
      throw new RuleError('Los datos enviados no tienen el formato esperado.', 400)
    }
    this.data = data as Record<string, unknown>
  }

  int(field: string, label: string, { min = -1_000_000_000, max = 1_000_000_000_000 } = {}): number {
    const value = this.data[field]
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw new RuleError(`Completá ${label}.`, 400)
    if (value < min || value > max) throw new RuleError(`Revisá ${label}: el valor está fuera de lo permitido.`, 400)
    return value
  }

  id(field: string, label: string): number {
    return this.int(field, label, { min: 1 })
  }

  optionalId(field: string): number | undefined {
    return this.data[field] === undefined || this.data[field] === null ? undefined : this.id(field, field)
  }

  grams(field = 'qtyG', label = 'el peso'): number {
    return this.int(field, label, { min: 1, max: 100_000_000 })
  }

  bool(field: string): boolean {
    const value = this.data[field]
    if (typeof value !== 'boolean') throw new RuleError('Falta una respuesta de sí o no.', 400)
    return value
  }

  text(field: string, label: string, max = 500): string {
    const value = this.optionalText(field, max)
    if (value === '') throw new RuleError(`Completá ${label}.`, 400)
    return value
  }

  optionalText(field: string, max = 500): string {
    const value = this.data[field] ?? ''
    if (typeof value !== 'string') throw new RuleError('Un campo de texto no es válido.', 400)
    if (value.length > max) throw new RuleError(`El texto es demasiado largo (máximo ${max} caracteres).`, 400)
    return value.trim()
  }

  day(field: string, label: string): string {
    const value = this.data[field]
    if (typeof value !== 'string' || !isDay(value)) throw new RuleError(`Completá ${label}.`, 400)
    return value
  }

  oneOf<const T extends string>(field: string, label: string, options: readonly T[]): T {
    const value = this.data[field]
    if (!options.includes(value as T)) throw new RuleError(`Elegí ${label}.`, 400)
    return value as T
  }

  list<T>(field: string, map: (item: Input) => T): T[] {
    const value = this.data[field]
    if (!Array.isArray(value) || value.length > 100) throw new RuleError('La lista enviada no es válida.', 400)
    return value.map((item) => map(new Input(item)))
  }
}

export function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const time = Date.parse(value)
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value)
}
