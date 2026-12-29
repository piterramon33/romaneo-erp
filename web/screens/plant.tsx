import { useState } from 'react'
import { post, useAction, useApi } from '../api.ts'
import { dateTime, day, kg, kgShort, parseDecimal, temp } from '../format.ts'
import type { Batch, Product, Reception, Room, StockLot, Supplier } from '../types.ts'
import { Button, Dialog, Empty, Field, Load, NumberField, Page, Panel, Problem, Stamp, Table, Tag, toast, useCan } from '../ui.tsx'

// ---------------------------------------------------------------- Recepción

export function Receptions() {
  const from = useApi<Reception[]>('/receptions')
  const [creating, setCreating] = useState(false)
  const allowed = useCan()
  return (
    <Page title="Recepción" lead="Cada ingreso crea un lote. Si llega caliente o en un vehículo en malas condiciones, el lote queda retenido hasta que Calidad decida."
      actions={allowed('recepcion.registrar') && <Button kind="primary" onClick={() => setCreating(true)}>Registrar ingreso</Button>}>
      <Panel title="Últimos ingresos">
        <Load from={from}>{(rows) => rows.length === 0 ? <Empty>Todavía no hay ingresos.</Empty> : (
          <Table>
            <thead><tr><th>Lote</th><th>Producto</th><th>Proveedor</th><th className="num">Kilos</th><th className="num">Temperatura</th><th>Vehículo</th><th>Recibió</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id}>
                <td><Stamp id={r.lot_id} code={r.code} status={r.status} /></td><td>{r.product}<small>{dateTime(r.at)}</small></td><td>{r.supplier}<small>Guía {r.guide_no}</small></td>
                <td className="num">{kg(r.weight_g)}</td><td className="num">{temp(r.temp_dc)}</td><td>{r.vehicle_ok ? 'En condiciones' : <Tag tone="bad">Con problemas</Tag>}</td><td>{r.user}</td>
              </tr>
            ))}</tbody>
          </Table>
        )}</Load>
      </Panel>
      {creating && <NewReception onClose={() => setCreating(false)} />}
    </Page>
  )
}

function NewReception({ onClose }: { onClose: () => void }) {
  const suppliers = useApi<Supplier[]>('/suppliers')
  const products = useApi<Product[]>('/stock/products')
  const rooms = useApi<Room[]>('/rooms')
  const [form, setForm] = useState({ supplierId: '', productId: '', roomId: '', guideNo: '', weight: '', temperature: '', vehicle: '', note: '' })
  const { run, busy, error } = useAction()
  const set = (key: keyof typeof form) => (value: string) => setForm({ ...form, [key]: value })
  const weightG = parseDecimal(form.weight, 1000)
  const tempDc = parseDecimal(form.temperature, 10)
  return (
    <Dialog title="Registrar ingreso" onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault()
        const result = await run(() => post<{ code: string; held: boolean }>('/receptions', {
          supplierId: Number(form.supplierId), productId: Number(form.productId), roomId: Number(form.roomId), guideNo: form.guideNo,
          weightG, tempDc, vehicleOk: form.vehicle === 'ok', note: form.note,
        }))
        if (result) { toast(result.held ? `Lote ${result.code} creado y retenido: avisá a Calidad` : `Lote ${result.code} creado`); onClose() }
      }}>
        <div className="form-grid">
          <Field label="Proveedor"><select required value={form.supplierId} onChange={(e) => set('supplierId')(e.target.value)}><option value="">Elegí un proveedor</option>{suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
          <Field label="Número de guía"><input required value={form.guideNo} onChange={(e) => set('guideNo')(e.target.value)} /></Field>
          <Field label="Producto"><select required value={form.productId} onChange={(e) => set('productId')(e.target.value)}><option value="">Elegí un producto</option>{products.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
          <Field label="Cámara"><select required value={form.roomId} onChange={(e) => set('roomId')(e.target.value)}><option value="">Elegí una cámara</option>{rooms.data?.filter((r) => r.kind !== 'proceso').map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>
          <NumberField label="Kilos en balanza" unit="kg" value={form.weight} onChange={set('weight')} />
          <NumberField label="Temperatura de la pieza" unit="temp" value={form.temperature} onChange={set('temperature')} />
        </div>
        <fieldset style={{ border: 0, padding: 0, margin: '0 0 .6rem' }}>
          <legend className="field-label">¿El vehículo está limpio y con el frío funcionando?</legend>
          <label className="choice"><input type="radio" name="vehicle" required checked={form.vehicle === 'ok'} onChange={() => set('vehicle')('ok')} />Sí</label>
          <label className="choice"><input type="radio" name="vehicle" checked={form.vehicle === 'mal'} onChange={() => set('vehicle')('mal')} />No, el lote queda retenido</label>
        </fieldset>
        <Field label="Observaciones (opcional)"><textarea rows={2} value={form.note} onChange={(e) => set('note')(e.target.value)} /></Field>
        {error && <Problem>{error}</Problem>}
        <Button type="submit" kind="primary" disabled={busy || !weightG || weightG <= 0 || tempDc === null}>Registrar ingreso</Button>
      </form>
    </Dialog>
  )
}

// ---------------------------------------------------------------- Producción

export function Production() {
  const from = useApi<Batch[]>('/batches')
  const [creating, setCreating] = useState(false)
  const allowed = useCan()
  return (
    <Page title="Producción" lead="Una producción consume lotes y crea otros. Ese vínculo es lo que después permite seguir la carne en los dos sentidos."
      actions={allowed('produccion.registrar') && <Button kind="primary" onClick={() => setCreating(true)}>Registrar producción</Button>}>
      <Panel title="Últimas producciones">
        <Load from={from}>{(rows) => rows.length === 0 ? <Empty>Todavía no hay producciones.</Empty> : (
          <Table>
            <thead><tr><th>Producción</th><th>Entró</th><th>Salió</th><th className="num">Rendimiento</th><th>Responsable</th></tr></thead>
            <tbody>{rows.map((b) => (
              <tr key={b.id}>
                <td><strong>{b.note || b.code}</strong><small>{b.code}, {dateTime(b.at)}</small></td>
                <td><div className="stamps">{b.inputs.map((l) => <Stamp key={l.id} id={l.id} code={l.code} />)}</div><small>{kg(b.input_g)}</small></td>
                <td><details><summary>{b.outputs.length === 1 ? b.outputs[0]!.product : `${b.outputs.length} productos`}, {kg(b.output_g)}</summary>
                  <ul className="order-items">{b.outputs.map((l) => <li key={l.id}><Stamp id={l.id} code={l.code} />{l.product}, {kg(l.qty_g)}</li>)}</ul></details></td>
                <td className="num">{((b.output_g / b.input_g) * 100).toLocaleString('es-AR', { maximumFractionDigits: 1 })} %</td><td>{b.user}</td>
              </tr>
            ))}</tbody>
          </Table>
        )}</Load>
      </Panel>
      {creating && <NewBatch onClose={() => setCreating(false)} />}
    </Page>
  )
}

function NewBatch({ onClose }: { onClose: () => void }) {
  const lots = useApi<StockLot[]>('/stock/lots')
  const products = useApi<Product[]>('/stock/products')
  const rooms = useApi<Room[]>('/rooms')
  const [note, setNote] = useState('')
  const [inputs, setInputs] = useState([{ key: 0, lotId: '', weight: '' }])
  const [outputs, setOutputs] = useState([{ key: 0, productId: '', roomId: '', weight: '' }])
  const { run, busy, error } = useAction()

  // Un lote puede estar en varias cámaras: acá se elige el lote y se ofrece el total.
  const usable = new Map<number, StockLot & { free: number }>()
  for (const l of lots.data ?? []) {
    if (l.status !== 'liberado') continue
    const seen = usable.get(l.id)
    usable.set(l.id, { ...l, free: seen ? seen.free + l.qty_g : l.qty_g - l.reserved_g })
  }
  const options = [...usable.values()].filter((l) => l.free > 0)
  const editInput = (key: number, patch: object) => setInputs(inputs.map((i) => (i.key === key ? { ...i, ...patch } : i)))
  const editOutput = (key: number, patch: object) => setOutputs(outputs.map((o) => (o.key === key ? { ...o, ...patch } : o)))
  const sum = (rows: { weight: string }[]) => rows.reduce((total, r) => total + (parseDecimal(r.weight, 1000) ?? 0), 0)
  const inG = sum(inputs), outG = sum(outputs)
  const valid = (weight: string) => (parseDecimal(weight, 1000) ?? 0) > 0
  const complete = inputs.every((i) => i.lotId && valid(i.weight)) && outputs.every((o) => o.productId && o.roomId && valid(o.weight))
  return (
    <Dialog title="Registrar producción" onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault()
        const result = await run(() => post<{ code: string; lots: { code: string }[] }>('/batches', {
          note,
          inputs: inputs.map((i) => ({ lotId: Number(i.lotId), qtyG: parseDecimal(i.weight, 1000) })),
          outputs: outputs.map((o) => ({ productId: Number(o.productId), roomId: Number(o.roomId), qtyG: parseDecimal(o.weight, 1000) })),
        }))
        if (result) { toast(`${result.code} registrada: ${result.lots.map((l) => l.code).join(', ')}`); onClose() }
      }}>
        <Field label="Qué se hizo"><input required autoFocus placeholder="Desposte vacuno" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <h3>Lotes que entran</h3>
        <div className="lines-editor">{inputs.map((i) => (
          <div className="line" key={i.key}>
            <Field label="Lote"><select required value={i.lotId} onChange={(e) => editInput(i.key, { lotId: e.target.value })}><option value="">Elegí un lote</option>
              {options.map((l) => <option key={l.id} value={l.id}>{l.code}, {l.product}, {kgShort(l.free)}, vence {day(l.expires_on)}</option>)}</select></Field>
            <NumberField label="Kilos" unit="kg" value={i.weight} onChange={(weight) => editInput(i.key, { weight })} />
            {inputs.length > 1 && <Button kind="quiet" style={{ marginTop: '1.55rem' }} onClick={() => setInputs(inputs.filter((x) => x.key !== i.key))}>Quitar</Button>}
          </div>
        ))}</div>
        <Button onClick={() => setInputs([...inputs, { key: Date.now(), lotId: '', weight: '' }])}>Agregar lote</Button>
        <h3 style={{ marginTop: '1.2rem' }}>Productos que salen</h3>
        <div className="lines-editor">{outputs.map((o) => (
          <div className="line wide" key={o.key}>
            <Field label="Producto"><select required value={o.productId} onChange={(e) => editOutput(o.key, { productId: e.target.value })}><option value="">Elegí</option>{products.data?.filter((p) => p.kind !== 'materia_prima').map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
            <Field label="Cámara"><select required value={o.roomId} onChange={(e) => editOutput(o.key, { roomId: e.target.value })}><option value="">Elegí</option>{rooms.data?.filter((r) => r.kind !== 'proceso').map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>
            <NumberField label="Kilos" unit="kg" value={o.weight} onChange={(weight) => editOutput(o.key, { weight })} />
            {outputs.length > 1 && <Button kind="quiet" style={{ marginTop: '1.55rem' }} onClick={() => setOutputs(outputs.filter((x) => x.key !== o.key))}>Quitar</Button>}
          </div>
        ))}</div>
        <Button onClick={() => setOutputs([...outputs, { key: Date.now(), productId: '', roomId: '', weight: '' }])}>Agregar producto</Button>
        {inG > 0 && outG > 0 && <p style={{ marginTop: '1rem' }}>Entran {kg(inG)} y salen {kg(outG)}: {outG > inG ? <Tag tone="bad">salen más kilos de los que entran</Tag> : <>rinde {((outG / inG) * 100).toLocaleString('es-AR', { maximumFractionDigits: 1 })} %, con {kg(inG - outG)} de merma.</>}</p>}
        {error && <Problem>{error}</Problem>}
        <div className="form-actions"><Button type="submit" kind="primary" disabled={busy || !complete || outG > inG}>Registrar producción</Button></div>
      </form>
    </Dialog>
  )
}
