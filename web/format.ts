const zone = 'America/Argentina/Buenos_Aires'
const number = (digits: number, fixed = false) =>
  new Intl.NumberFormat('es-AR', { maximumFractionDigits: digits, minimumFractionDigits: fixed ? digits : 0 })

const kgFormat = number(3)
const kgRound = number(0)
const tempFormat = number(1, true)
const decimal = number(1)
const wholeMoney = number(0)
const exactMoney = number(2, true)
const compact = new Intl.NumberFormat('es-AR', { notation: 'compact', maximumFractionDigits: 1 })

export const kg = (g: number) => `${kgFormat.format(g / 1000)} kg`
/** Para totales grandes, donde los gramos no aportan. */
export const kgShort = (g: number) => `${(Math.abs(g) < 10_000 ? decimal : kgRound).format(g / 1000)} kg`
export const temp = (dc: number) => `${tempFormat.format(dc / 10)} °C`
export const money = (cents: number) => `$ ${(cents % 100 === 0 ? wholeMoney : exactMoney).format(cents / 100)}`
export const moneyShort = (cents: number) => `$ ${compact.format(cents / 100)}`
export const plain = (tenths: number) => decimal.format(tenths / 10)

const timeFormat = new Intl.DateTimeFormat('es-AR', { timeZone: zone, hour: '2-digit', minute: '2-digit', hour12: false })
const stampFormat = new Intl.DateTimeFormat('es-AR', { timeZone: zone, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
const dayFormat = new Intl.DateTimeFormat('es-AR', { timeZone: 'UTC', day: '2-digit', month: '2-digit' })
const longDay = new Intl.DateTimeFormat('es-AR', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' })

export const time = (iso: string) => timeFormat.format(new Date(iso))
export const dateTime = (iso: string) => stampFormat.format(new Date(iso)).replace(',', '')
/** Días de negocio (AAAA-MM-DD), sin corrimiento horario. */
export const day = (value: string) => dayFormat.format(new Date(`${value}T00:00:00Z`))
export const dayLong = (value: string) => longDay.format(new Date(`${value}T00:00:00Z`))
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date())
export const addDays = (value: string, days: number) =>
  new Date(Date.parse(`${value}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

/** Kilos y grados: la coma o el punto marcan el decimal. Devuelve la unidad entera más chica, o null si no se entiende. */
export function parseDecimal(text: string, scale: number): number | null {
  const clean = text.trim().replace(',', '.')
  if (!/^-?\d+(\.\d*)?$/.test(clean)) return null
  return Math.round(Number(clean) * scale)
}

/** Pesos: el punto separa miles y la coma, centavos ("50.000,50"). */
export function parseMoney(text: string): number | null {
  const clean = text.trim().replace(/^\$\s*/, '')
  if (!/^(\d+|\d{1,3}(\.\d{3})+)(,\d{1,2})?$/.test(clean)) return null
  return Math.round(Number(clean.replaceAll('.', '').replace(',', '.')) * 100)
}

export const LABELS: Record<string, string> = {
  liberado: 'Liberado', retenido: 'Retenido', retirado: 'Retirado', decomisado: 'Decomisado',
  confirmado: 'Confirmado', preparado: 'Preparado', despachado: 'Despachado', cancelado: 'Cancelado',
  efectivo: 'Efectivo', debito: 'Débito', credito: 'Crédito', transferencia: 'Transferencia',
  recepcion: 'Recepción', consumo: 'Consumo', produccion: 'Producción', venta: 'Venta', anulacion: 'Anulación',
  despacho: 'Despacho', traslado: 'Traslado', ajuste: 'Ajuste', decomiso: 'Decomiso',
  temperatura: 'Temperatura', pcc: 'Punto crítico', poes: 'POES', retiro: 'Retiro',
  vacuno: 'Vacuno', porcino: 'Porcino', aviar: 'Aviar',
  carniceria: 'Carnicería', supermercado: 'Supermercado', gastronomia: 'Gastronomía', distribuidor: 'Distribuidor',
  normal: 'En rango', alerta: 'Alerta', critico: 'Crítico', sensor: 'Sensor', manual: 'Manual',
}
export const label = (key: string) => LABELS[key] ?? key
