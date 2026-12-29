import { degrees, RuleError, type Store } from '../db.ts'
import { takeFromRooms } from './stock.ts'

export type IncidentSource = 'temperatura' | 'pcc' | 'poes' | 'recepcion' | 'retiro'

// ---------------------------------------------------------------- Desvíos

/** Abre un desvío y retiene sus lotes. Un lote retenido no se vende, no se usa y no se despacha. */
export function openIncident(
  s: Store,
  input: { source: IncidentSource; refId?: number; roomId?: number; title: string; userId: number | null; lotIds: number[] },
): number {
  return s.tx(() => {
    const id = s.run(
      'INSERT INTO incidents (source, ref_id, room_id, title, opened_at, opened_by) VALUES (?, ?, ?, ?, ?, ?)',
      input.source, input.refId ?? null, input.roomId ?? null, input.title, s.nowIso(), input.userId,
    )
    attachLots(s, id, input.lotIds)
    s.audit(input.userId, 'Apertura de desvío', `${input.title} (${input.lotIds.length} lotes retenidos)`)
    return id
  })
}

function attachLots(s: Store, incidentId: number, lotIds: number[]): void {
  for (const lotId of lotIds) {
    s.run('INSERT OR IGNORE INTO incident_lots (incident_id, lot_id) VALUES (?, ?)', incidentId, lotId)
    refreshLotStatus(s, lotId)
  }
}

/** El estado sale de los desvíos abiertos: cerrar uno no libera un lote que otro sigue reteniendo. */
function refreshLotStatus(s: Store, lotId: number): void {
  const open = s.all<{ source: IncidentSource }>(
    `SELECT i.source FROM incidents i JOIN incident_lots il ON il.incident_id = i.id
     WHERE il.lot_id = ? AND i.closed_at IS NULL`, lotId,
  )
  const status = open.some((i) => i.source === 'retiro') ? 'retirado' : open.length > 0 ? 'retenido' : 'liberado'
  s.run("UPDATE lots SET status = ? WHERE id = ? AND status <> 'decomisado'", status, lotId)
}

export function closeIncident(
  s: Store,
  input: { incidentId: number; userId: number; correctiveAction: string; disposition: 'liberar' | 'decomisar' },
): void {
  s.tx(() => {
    const incident = s.get('SELECT * FROM incidents WHERE id = ?', input.incidentId)
    if (!incident) throw new RuleError('El desvío no existe.', 404)
    if (incident.closed_at) throw new RuleError('Este desvío ya está cerrado.')
    if (incident.source === 'temperatura') {
      const last = lastReading(s, incident.room_id)
      if (last?.level === 'critico') {
        throw new RuleError('La última lectura de la cámara sigue fuera del límite crítico. Registrá una lectura en rango antes de cerrar.')
      }
    }
    s.run(
      'UPDATE incidents SET closed_at = ?, closed_by = ?, corrective_action = ?, disposition = ? WHERE id = ?',
      s.nowIso(), input.userId, input.correctiveAction, input.disposition, input.incidentId,
    )
    const lots = s.all<{ id: number }>(
      `SELECT l.id FROM lots l JOIN incident_lots il ON il.lot_id = l.id
       WHERE il.incident_id = ? AND l.status <> 'decomisado'`, input.incidentId,
    )
    for (const lot of lots) {
      if (input.disposition === 'decomisar') {
        const qty = s.get<{ q: number }>('SELECT COALESCE(SUM(qty_g), 0) AS q FROM stock_movements WHERE lot_id = ?', lot.id)!.q
        if (qty > 0) {
          takeFromRooms(s, lot.id, qty, {
            userId: input.userId, type: 'decomiso', refType: 'desvio', refId: input.incidentId, note: input.correctiveAction,
          })
        }
        s.run("UPDATE lots SET status = 'decomisado' WHERE id = ?", lot.id)
      } else {
        refreshLotStatus(s, lot.id)
      }
    }
    s.audit(input.userId, 'Cierre de desvío', `${incident.title}: ${input.disposition}. ${input.correctiveAction}`)
  })
}

export function incidents(s: Store) {
  const rows = s.all(
    `SELECT i.*, r.name AS room, o.name AS opened_by_name, c.name AS closed_by_name
     FROM incidents i
     LEFT JOIN rooms r ON r.id = i.room_id
     LEFT JOIN users o ON o.id = i.opened_by
     LEFT JOIN users c ON c.id = i.closed_by
     ORDER BY i.closed_at IS NOT NULL, i.opened_at DESC LIMIT 100`,
  )
  const lots = s.all(
    `SELECT il.incident_id, l.id, l.code, l.status, p.name AS product,
            (SELECT COALESCE(SUM(qty_g), 0) FROM stock_movements WHERE lot_id = l.id) AS qty_g
     FROM incident_lots il JOIN lots l ON l.id = il.lot_id JOIN products p ON p.id = l.product_id
     ORDER BY l.code`,
  )
  return rows.map((row) => ({ ...row, lots: lots.filter((l) => l.incident_id === row.id) }))
}

// ---------------------------------------------------------------- Temperaturas

function lastReading(s: Store, roomId: number) {
  return s.get('SELECT * FROM temp_readings WHERE room_id = ? ORDER BY at DESC, id DESC LIMIT 1', roomId)
}

export function recordTemperature(
  s: Store,
  input: { roomId: number; valueDc: number; source: 'sensor' | 'manual'; userId: number | null; note?: string },
): { level: 'normal' | 'alerta' | 'critico'; incidentId: number | null; heldLots: number } {
  return s.tx(() => {
    const room = s.get('SELECT * FROM rooms WHERE id = ?', input.roomId)
    if (!room) throw new RuleError('La cámara no existe.', 404)
    const level =
      input.valueDc > room.critical_dc ? 'critico'
      : input.valueDc > room.alert_dc || input.valueDc < room.min_dc ? 'alerta'
      : 'normal'
    const id = s.run(
      'INSERT INTO temp_readings (room_id, at, value_dc, source, user_id, level, note) VALUES (?, ?, ?, ?, ?, ?, ?)',
      input.roomId, s.nowIso(), input.valueDc, input.source, input.userId, level, input.note ?? '',
    )
    if (level !== 'critico') return { level, incidentId: null, heldLots: 0 }

    const lotIds = s.all<{ lot_id: number }>(
      'SELECT lot_id FROM lot_room_stock WHERE room_id = ? AND qty_g > 0', input.roomId,
    ).map((l) => l.lot_id)
    const open = s.get<{ id: number }>(
      "SELECT id FROM incidents WHERE source = 'temperatura' AND room_id = ? AND closed_at IS NULL", input.roomId,
    )
    if (open) {
      attachLots(s, open.id, lotIds)
      return { level, incidentId: open.id, heldLots: lotIds.length }
    }
    const incidentId = openIncident(s, {
      source: 'temperatura', refId: id, roomId: input.roomId, userId: input.userId, lotIds,
      title: `${room.name} llegó a ${degrees(input.valueDc)} (límite crítico ${degrees(room.critical_dc)})`,
    })
    return { level, incidentId, heldLots: lotIds.length }
  })
}

export function rooms(s: Store) {
  return s.all('SELECT * FROM rooms ORDER BY id').map((room) => ({
    ...room,
    last: lastReading(s, room.id) ?? null,
    stock_g: s.get<{ q: number }>('SELECT COALESCE(SUM(qty_g), 0) AS q FROM stock_movements WHERE room_id = ?', room.id)!.q,
    open_incident: s.get("SELECT id FROM incidents WHERE source = 'temperatura' AND room_id = ? AND closed_at IS NULL", room.id)?.id ?? null,
  }))
}

export function readings(s: Store, roomId: number, hours: number) {
  const since = new Date(s.now().getTime() - hours * 3600_000).toISOString()
  return s.all(
    `SELECT t.id, t.at, t.value_dc, t.source, t.level, t.note, u.name AS user
     FROM temp_readings t LEFT JOIN users u ON u.id = t.user_id
     WHERE t.room_id = ? AND t.at >= ? ORDER BY t.at, t.id`, roomId, since,
  )
}

// ---------------------------------------------------------------- POES

/** Tareas que corresponden a un día, con su último registro y la verificación de Calidad. */
export function poesDay(s: Store, day: string) {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay()
  return s.all(
    `SELECT t.*, r.id AS record_id, r.at AS done_at, r.ok, r.note, u.name AS done_by, r.user_id AS done_by_id,
            c.ok AS check_ok, c.at AS check_at, c.note AS check_note, cu.name AS check_by
     FROM poes_tasks t
     LEFT JOIN poes_records r ON r.id = (SELECT MAX(id) FROM poes_records WHERE task_id = t.id AND day = ?)
     LEFT JOIN users u ON u.id = r.user_id
     LEFT JOIN poes_checks c ON c.record_id = r.id
     LEFT JOIN users cu ON cu.id = c.user_id
     WHERE t.weekday IS NULL OR t.weekday = ?
     ORDER BY t.phase DESC, t.sector, t.id`, day, weekday,
  )
}

export function recordPoes(s: Store, input: { taskId: number; userId: number; ok: boolean; note: string }): number {
  if (!input.ok && input.note.trim() === '') throw new RuleError('Contá qué falló para poder registrar un no conforme.', 400)
  return s.tx(() => {
    const day = s.today()
    const task = poesDay(s, day).find((t) => t.id === input.taskId)
    if (!task) throw new RuleError('Esa tarea no corresponde al día de hoy.', 404)
    if (task.record_id && task.ok && task.check_ok !== 0) throw new RuleError('Esta tarea ya está registrada hoy.')
    const id = s.run(
      'INSERT INTO poes_records (task_id, day, at, user_id, ok, note) VALUES (?, ?, ?, ?, ?, ?)',
      input.taskId, day, s.nowIso(), input.userId, input.ok ? 1 : 0, input.note,
    )
    s.audit(input.userId, 'Registro POES', `${task.sector}, ${task.name}: ${input.ok ? 'conforme' : `no conforme. ${input.note}`}`)
    return id
  })
}

export function verifyPoes(s: Store, input: { recordId: number; userId: number; ok: boolean; note: string }): void {
  if (!input.ok && input.note.trim() === '') throw new RuleError('Contá qué observaste para rechazar la limpieza.', 400)
  s.tx(() => {
    const record = s.get(
      'SELECT r.*, t.name, t.sector FROM poes_records r JOIN poes_tasks t ON t.id = r.task_id WHERE r.id = ?', input.recordId,
    )
    if (!record) throw new RuleError('El registro no existe.', 404)
    if (record.user_id === input.userId) throw new RuleError('Quien hizo la limpieza no puede verificarla.', 403)
    if (!record.ok) throw new RuleError('Este registro es no conforme: hay que repetir la tarea antes de verificarla.')
    if (s.get('SELECT 1 FROM poes_checks WHERE record_id = ?', input.recordId)) throw new RuleError('Este registro ya fue verificado.')
    s.run(
      'INSERT INTO poes_checks (record_id, user_id, at, ok, note) VALUES (?, ?, ?, ?, ?)',
      input.recordId, input.userId, s.nowIso(), input.ok ? 1 : 0, input.note,
    )
    if (!input.ok) {
      openIncident(s, {
        source: 'poes', refId: input.recordId, userId: input.userId, lotIds: [],
        title: `Limpieza rechazada en ${record.sector}: ${record.name}`,
      })
    }
  })
}

// ---------------------------------------------------------------- HACCP

export function pccs(s: Store) {
  return s.all('SELECT * FROM pccs ORDER BY code')
}

export function recordPcc(
  s: Store,
  input: { pccId: number; lotId: number | null; value: number; userId: number; note: string; correctsId?: number },
): { id: number; ok: boolean; incidentId: number | null } {
  return s.tx(() => {
    const pcc = s.get('SELECT * FROM pccs WHERE id = ?', input.pccId)
    if (!pcc) throw new RuleError('El punto crítico no existe.', 404)
    const lot = input.lotId === null ? null : s.get('SELECT id, code FROM lots WHERE id = ?', input.lotId)
    if (lot === undefined) throw new RuleError('El lote no existe.', 404)
    if (input.correctsId !== undefined) {
      const original = s.get('SELECT pcc_id FROM pcc_records WHERE id = ?', input.correctsId)
      if (!original || original.pcc_id !== input.pccId) throw new RuleError('El registro que querés corregir no existe.', 404)
      if (input.note.trim() === '') throw new RuleError('Explicá el motivo de la corrección.', 400)
      if (s.get('SELECT 1 FROM pcc_records WHERE corrects_id = ?', input.correctsId)) throw new RuleError('Ese registro ya fue corregido.')
    }
    const ok = pcc.comparison === 'max' ? input.value <= pcc.limit_value : input.value >= pcc.limit_value
    const id = s.run(
      'INSERT INTO pcc_records (pcc_id, lot_id, value, ok, at, user_id, corrects_id, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      input.pccId, input.lotId, input.value, ok ? 1 : 0, s.nowIso(), input.userId, input.correctsId ?? null, input.note,
    )
    let incidentId: number | null = null
    if (!ok) {
      incidentId = openIncident(s, {
        source: 'pcc', refId: id, userId: input.userId, lotIds: lot ? [lot.id] : [],
        title: `${pcc.code} ${pcc.step}: ${(input.value / 10).toLocaleString('es-AR')} ${pcc.unit}${lot ? ` en el lote ${lot.code}` : ''}`,
      })
    }
    return { id, ok, incidentId }
  })
}

export function pccRecords(s: Store) {
  return s.all(
    `SELECT r.*, p.code AS pcc_code, p.step, p.unit, l.code AS lot, u.name AS user,
            (SELECT id FROM pcc_records x WHERE x.corrects_id = r.id) AS corrected_by
     FROM pcc_records r JOIN pccs p ON p.id = r.pcc_id JOIN users u ON u.id = r.user_id
     LEFT JOIN lots l ON l.id = r.lot_id
     ORDER BY r.at DESC, r.id DESC LIMIT 60`,
  )
}
