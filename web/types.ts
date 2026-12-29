// Forma de lo que devuelve la API, tal como lo consumen las pantallas.
import type { Role } from '../shared/permissions.ts'

export type LotStatus = 'liberado' | 'retenido' | 'retirado' | 'decomisado'
export type Method = 'efectivo' | 'debito' | 'credito' | 'transferencia'
export type Level = 'normal' | 'alerta' | 'critico'
export type OrderStatus = 'confirmado' | 'preparado' | 'despachado' | 'cancelado'

export interface User { id: number; name: string; username: string; role: Role; sector: string }
export interface StaffUser extends User { active: number }

export interface Product {
  id: number; code: string; name: string; species: string; kind: 'materia_prima' | 'corte' | 'elaborado'; storage: string
  price_cents: number; shelf_days: number; min_stock_g: number
  on_hand_g: number; reserved_g: number; available_g: number; blocked_g: number; next_expiry: string | null
}
export interface StockLot {
  id: number; code: string; status: LotStatus; origin: string; expires_on: string; product: string; storage: string
  room_id: number; room: string; qty_g: number; reserved_g: number
}
export interface Movement {
  id: number; at: string; type: string; qty_g: number; note: string; ref_type: string | null; ref_id: number | null
  lot_id: number; code: string; product: string; room: string; user: string
}

export interface Reading { id: number; at: string; value_dc: number; source: string; level: Level; note: string; user: string | null }
export interface Room {
  id: number; name: string; kind: string; min_dc: number; alert_dc: number; critical_dc: number
  last: Reading | null; stock_g: number; open_incident: number | null
}

export interface Shift {
  id: number; register: string; opened_at: string; opening_cents: number; tickets: number
  expected_now_cents: number; by_method: { method: Method; cents: number }[]
}
export interface Sale {
  id: number; at: string; method: Method; total_cents: number; voided_at: string | null; void_reason: string | null
  cashier: string; products: string; shift_closed: number
}
export interface SaleDetail extends Sale {
  items: { id: number; name: string; qty_g: number; price_cents: number; total_cents: number; lots: { code: string; qty_g: number }[] }[]
}

export interface Order {
  id: number; customer: string; seller: string; seller_id: number; at: string; deliver_on: string; status: OrderStatus
  total_cents: number; note: string; paid_at: string | null; dispatched_at: string | null
  items: { id: number; name: string; qty_g: number; price_cents: number; total_cents: number; lots: { code: string; qty_g: number; status: LotStatus; expired: number }[] }[]
}
export interface Customer {
  id: number; name: string; tax_id: string; address: string; phone: string; channel: string; seller: string | null; orders: number; debt_cents: number
}

export interface Supplier { id: number; name: string; establishment_no: string }
export interface Reception {
  id: number; lot_id: number; code: string; status: LotStatus; product: string; supplier: string; guide_no: string
  temp_dc: number; vehicle_ok: number; weight_g: number; note: string; user: string; at: string
}
export interface BatchLot { id: number; code: string; product: string; qty_g: number }
export interface Batch {
  id: number; code: string; input_g: number; output_g: number; note: string; user: string; at: string; inputs: BatchLot[]; outputs: BatchLot[]
}

export interface TraceLot {
  id: number; code: string; status: LotStatus; origin: string; created_at: string; expires_on: string; product: string; stock_g: number; supplier: string | null
}
export interface Trace {
  lot: TraceLot & { species: string }
  ancestors: TraceLot[]
  descendants: TraceLot[]
  links: { from_lot: number; to_lot: number; batch: string }[]
  receptions: { code: string; product: string; supplier: string; establishment_no: string; guide_no: string; temp_dc: number; weight_g: number; at: string; vehicle_ok: number; user: string }[]
  orders: { id: number; status: OrderStatus; dispatched_at: string | null; deliver_on: string; customer: string; phone: string; address: string; code: string; product: string; qty_g: number }[]
  sales: { id: number; at: string; code: string; product: string; qty_g: number }[]
  incidents: { id: number; title: string; opened_at: string; closed_at: string | null; corrective_action: string | null; disposition: string | null }[]
  checks: { id: number; value: number; ok: number; at: string; code: string; step: string; unit: string; user: string }[]
  movements: { id: number; at: string; type: string; qty_g: number; note: string; room: string; user: string }[]
}

export interface PoesTask {
  id: number; sector: string; name: string; phase: 'preoperacional' | 'operacional'; procedure: string; chemical: string
  record_id: number | null; done_at: string | null; ok: number | null; note: string | null; done_by: string | null; done_by_id: number | null
  check_ok: number | null; check_at: string | null; check_note: string | null; check_by: string | null
}
export interface Pcc {
  id: number; code: string; step: string; hazard: string; measure: string; comparison: 'max' | 'min'; limit_value: number
  unit: string; monitoring: string; corrective: string
}
export interface PccRecord {
  id: number; pcc_id: number; pcc_code: string; step: string; unit: string; value: number; ok: number; at: string; user: string
  lot: string | null; lot_id: number | null; note: string; corrects_id: number | null; corrected_by: number | null
}
export interface Incident {
  id: number; source: string; room: string | null; title: string; opened_at: string; opened_by_name: string | null
  closed_at: string | null; closed_by_name: string | null; corrective_action: string | null; disposition: 'liberar' | 'decomisar' | null
  lots: { id: number; code: string; status: LotStatus; product: string; qty_g: number }[]
}

export interface Dashboard {
  today: string
  days: { day: string; counter_cents: number; orders_cents: number; tickets: number }[]
  incidents: { id: number; source: string; title: string; opened_at: string }[]
  held_g: number
  rooms: Room[]
  poes: { total: number; done: number; verified: number; failed: number }
  low_stock: { id: number; name: string; available_g: number; min_stock_g: number }[]
  expiring: { id: number; code: string; expires_on: string; product: string; qty_g: number }[]
  orders: { id: number; deliver_on: string; status: OrderStatus; total_cents: number; customer: string }[]
}
export interface AuditEntry { id: number; at: string; action: string; detail: string; user: string | null }
