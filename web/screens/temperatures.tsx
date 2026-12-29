import { useState } from 'react'
import { post, useAction, useApi } from '../api.ts'
import { TemperatureChart } from '../charts.tsx'
import { dateTime, kgShort, label, parseDecimal, temp } from '../format.ts'
import type { Level, Reading, Room } from '../types.ts'
import { Button, Dialog, Empty, Field, Load, NumberField, Page, Panel, Problem, Table, Tabs, Tag, toast, useCan, useRoute, type Tone } from '../ui.tsx'

const TONES: Record<Level, Tone> = { normal: 'good', alerta: 'warn', critico: 'bad' }

export function Temperatures() {
  const rooms = useApi<Room[]>('/rooms')
  const [, param] = useRoute()
  const [recording, setRecording] = useState(false)
  const allowed = useCan()
  return (
    <Page title="Temperaturas" lead="Pasar el límite crítico abre un desvío y retiene toda la mercadería de esa cámara, sin esperar a que alguien se dé cuenta."
      actions={allowed('temperaturas.registrar') && <Button kind="primary" onClick={() => setRecording(true)}>Registrar lectura</Button>}>
      <Load from={rooms}>{(all) => {
        const room = all.find((r) => r.id === Number(param)) ?? all[0]!
        return (
          <>
            <div className="plant-state">
              {all.map((r) => (
                <a key={r.id} href={`#/temperaturas/${r.id}`} aria-current={r.id === room.id ? 'true' : undefined}
                  style={r.id === room.id ? { background: 'var(--ink-wash)' } : undefined}
                  className={`room-cell is-${r.last?.level ?? 'normal'}${r.open_incident ? ' has-incident' : ''}`}>
                  <span>{r.name}</span><strong>{r.last ? temp(r.last.value_dc) : 'Sin lectura'}</strong>
                  <small>{r.open_incident ? 'Desvío abierto' : r.kind === 'proceso' ? 'Sala de trabajo' : `Guarda ${kgShort(r.stock_g)}`}</small>
                </a>
              ))}
            </div>
            <RoomDetail key={room.id} room={room} />
            {recording && <RecordReading rooms={all} initial={room.id} onClose={() => setRecording(false)} />}
          </>
        )
      }}</Load>
    </Page>
  )
}

function RoomDetail({ room }: { room: Room }) {
  const [hours, setHours] = useState<'24' | '168'>('24')
  const from = useApi<Reading[]>(`/rooms/${room.id}/readings?hours=${hours}`)
  return (
    <>
      {room.open_incident && <p className="warning">Esta cámara tiene un desvío abierto y su mercadería está retenida. <a href="#/desvios">Ver el desvío</a></p>}
      <Panel title={room.name} aside={<Tabs label="Período" value={hours} onChange={setHours} options={[['24', '24 horas'], ['168', '7 días']]} />}>
        <Load from={from}>{(readings) => readings.length === 0 ? <Empty>No hay lecturas en este período.</Empty> : (
          <>
            <TemperatureChart room={room} readings={readings} hours={Number(hours)} />
            <div className="chart-table">
              <details>
                <summary>Ver las lecturas</summary>
                <Table>
                  <thead><tr><th>Cuándo</th><th className="num">Temperatura</th><th>Resultado</th><th>Origen</th><th>Observación</th></tr></thead>
                  <tbody>{readings.toReversed().slice(0, 60).map((r) => <tr key={r.id}><td>{dateTime(r.at)}</td><td className="num">{temp(r.value_dc)}</td><td><Tag tone={TONES[r.level]}>{label(r.level)}</Tag></td><td>{r.user ?? 'Sensor'}</td><td>{r.note}</td></tr>)}</tbody>
                </Table>
              </details>
            </div>
          </>
        )}</Load>
      </Panel>
    </>
  )
}

function RecordReading({ rooms, initial, onClose }: { rooms: Room[]; initial: number; onClose: () => void }) {
  const [roomId, setRoomId] = useState(String(initial))
  const [value, setValue] = useState('')
  const [note, setNote] = useState('')
  const { run, busy, error } = useAction()
  const valueDc = parseDecimal(value, 10)
  const room = rooms.find((r) => r.id === Number(roomId))!
  const critical = valueDc !== null && valueDc > room.critical_dc
  return (
    <Dialog title="Registrar lectura" onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault()
        const result = await run(() => post<{ level: Level; heldLots: number }>(`/rooms/${roomId}/readings`, { valueDc, note }))
        if (!result) return
        toast(result.level === 'critico' ? `Desvío abierto: ${result.heldLots} lotes retenidos` : `Lectura registrada: ${label(result.level).toLowerCase()}`)
        onClose()
      }}>
        <Field label="Cámara" hint={`Aviso sobre ${temp(room.alert_dc)}, límite crítico ${temp(room.critical_dc)}`}><select value={roomId} onChange={(e) => setRoomId(e.target.value)}>{rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>
        <NumberField label="Temperatura en el termómetro" unit="temp" value={value} onChange={setValue} autoFocus />
        {critical && <p className="warning">Supera el límite crítico. Al registrar se abre un desvío y se retienen los {kgShort(room.stock_g)} de esta cámara.</p>}
        <Field label="Observación (opcional)"><textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        {error && <Problem>{error}</Problem>}
        <Button type="submit" kind={critical ? 'danger' : 'primary'} disabled={busy || valueDc === null}>Registrar lectura</Button>
      </form>
    </Dialog>
  )
}
