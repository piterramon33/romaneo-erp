import { useState } from 'react'
import { post, useAction, useApi } from '../api.ts'
import { dateTime, day, kg, kgShort, label, money, parseDecimal, parseMoney, today } from '../format.ts'
import type { Movement, Product, Room, StockLot } from '../types.ts'
import { Button, Dialog, Empty, Field, Load, NumberField, Page, Panel, Problem, Stamp, Table, Tabs, Tag, toast, useCan } from '../ui.tsx'

export function StockScreen() {
  const [view, setView] = useState<'productos' | 'lotes' | 'movimientos'>('productos')
  const [query, setQuery] = useState('')
  return (
    <Page title="Stock" lead="Lo disponible ya descuenta lo reservado en pedidos, lo retenido por Calidad y lo vencido. Es el mismo número que ven la caja y los vendedores."
      actions={<Tabs label="Vista" value={view} onChange={setView} options={[['productos', 'Por producto'], ['lotes', 'Por lote'], ['movimientos', 'Movimientos']]} />}>
      {view !== 'movimientos' && <p style={{ marginBottom: '.9rem' }}><input className="search" aria-label="Filtrar" placeholder={view === 'productos' ? 'Filtrar por producto o código' : 'Filtrar por lote, producto o cámara'} value={query} onChange={(e) => setQuery(e.target.value)} /></p>}
      {view === 'productos' && <Products query={query.toLowerCase()} />}
      {view === 'lotes' && <Lots query={query.toLowerCase()} />}
      {view === 'movimientos' && <Movements />}
    </Page>
  )
}

function Products({ query }: { query: string }) {
  const from = useApi<Product[]>('/stock/products')
  const [editing, setEditing] = useState<Product | null>(null)
  const canEdit = useCan()('productos.editar')
  return (
    <Panel>
      <Load from={from}>{(all) => (
        <Table>
          <thead><tr><th>Producto</th><th className="num">Precio por kg</th><th className="num">En cámara</th><th className="num">Reservado</th><th className="num">No apto</th><th className="num">Disponible</th><th>Primer vencimiento</th>{canEdit && <th />}</tr></thead>
          <tbody>{all.filter((p) => p.name.toLowerCase().includes(query) || p.code.startsWith(query)).map((p) => (
            <tr key={p.id}>
              <td><strong>{p.name}</strong><small>{p.code}, {label(p.species).toLowerCase()}{p.storage === 'congelado' && ', congelado'}</small></td>
              <td className="num">{money(p.price_cents)}</td>
              <td className="num">{kgShort(p.on_hand_g)}</td>
              <td className="num">{p.reserved_g > 0 ? kgShort(p.reserved_g) : <span className="muted">0</span>}</td>
              <td className="num">{p.blocked_g > 0 ? <Tag tone="bad">{kgShort(p.blocked_g)}</Tag> : <span className="muted">0</span>}</td>
              <td className="num"><strong>{kgShort(p.available_g)}</strong>{p.available_g < p.min_stock_g && <small><Tag tone="warn">Mínimo {kgShort(p.min_stock_g)}</Tag></small>}</td>
              <td>{p.next_expiry ? day(p.next_expiry) : <span className="muted">Sin lotes</span>}</td>
              {canEdit && <td className="num"><Button kind="quiet" onClick={() => setEditing(p)}>Editar</Button></td>}
            </tr>
          ))}</tbody>
        </Table>
      )}</Load>
      {editing && <EditProduct product={editing} onClose={() => setEditing(null)} />}
    </Panel>
  )
}

function EditProduct({ product, onClose }: { product: Product; onClose: () => void }) {
  const [price, setPrice] = useState((product.price_cents / 100).toLocaleString('es-AR'))
  const [min, setMin] = useState(String(product.min_stock_g / 1000).replace('.', ','))
  const { run, busy, error } = useAction()
  const priceCents = parseMoney(price)
  const minStockG = parseDecimal(min, 1000)
  return (
    <Dialog title={product.name} onClose={onClose}>
      <form onSubmit={async (e) => { e.preventDefault(); if (await run(() => post(`/products/${product.id}`, { priceCents, minStockG }))) { toast(`${product.name} actualizado`); onClose() } }}>
        <NumberField label="Precio por kilo" unit="money" value={price} onChange={setPrice} autoFocus />
        <NumberField label="Avisar cuando queden menos de" unit="kg" value={min} onChange={setMin} />
        {error && <Problem>{error}</Problem>}
        <Button type="submit" kind="primary" disabled={busy || priceCents === null || minStockG === null}>Guardar cambios</Button>
      </form>
    </Dialog>
  )
}

function Lots({ query }: { query: string }) {
  const from = useApi<StockLot[]>('/stock/lots')
  const [action, setAction] = useState<{ kind: 'mover' | 'ajustar'; lot: StockLot } | null>(null)
  const allowed = useCan()
  const now = today()
  return (
    <Panel>
      <Load from={from}>{(all) => {
        const rows = all.filter((l) => `${l.code} ${l.product} ${l.room}`.toLowerCase().includes(query))
        return rows.length === 0 ? <Empty>Ningún lote coincide con el filtro.</Empty> : (
          <Table>
            <thead><tr><th>Lote</th><th>Producto</th><th>Cámara</th><th className="num">Kilos</th><th className="num">Reservado</th><th>Vence</th><th /></tr></thead>
            <tbody>{rows.map((l) => (
              <tr key={`${l.id}-${l.room_id}`}>
                <td><Stamp id={l.id} code={l.code} status={l.status} /></td><td>{l.product}</td><td>{l.room}</td>
                <td className="num">{kg(l.qty_g)}</td><td className="num">{l.reserved_g > 0 ? kg(l.reserved_g) : <span className="muted">0</span>}</td>
                <td>{l.expires_on < now ? <Tag tone="bad">Venció el {day(l.expires_on)}</Tag> : day(l.expires_on)}</td>
                <td className="num">
                  {allowed('stock.mover') && <Button kind="quiet" onClick={() => setAction({ kind: 'mover', lot: l })}>Mover</Button>}
                  {allowed('stock.ajustar') && <Button kind="quiet" onClick={() => setAction({ kind: 'ajustar', lot: l })}>Ajustar</Button>}
                </td>
              </tr>
            ))}</tbody>
          </Table>
        )
      }}</Load>
      {action?.kind === 'mover' && <MoveLot lot={action.lot} onClose={() => setAction(null)} />}
      {action?.kind === 'ajustar' && <AdjustLot lot={action.lot} onClose={() => setAction(null)} />}
    </Panel>
  )
}

function MoveLot({ lot, onClose }: { lot: StockLot; onClose: () => void }) {
  const rooms = useApi<Room[]>('/rooms')
  const [to, setTo] = useState('')
  const [weight, setWeight] = useState(String(lot.qty_g / 1000).replace('.', ','))
  const { run, busy, error } = useAction()
  const qtyG = parseDecimal(weight, 1000)
  const options = rooms.data?.filter((r) => r.id !== lot.room_id && r.kind !== 'proceso' && (lot.storage !== 'congelado' || r.kind === 'congelado')) ?? []
  return (
    <Dialog title={`Mover ${lot.code}`} onClose={onClose}>
      <p className="muted">{lot.product}. Hay {kg(lot.qty_g)} en {lot.room}.</p>
      <form style={{ marginTop: '1rem' }} onSubmit={async (e) => { e.preventDefault(); if (await run(() => post('/stock/transfer', { lotId: lot.id, fromRoomId: lot.room_id, toRoomId: Number(to), qtyG }))) { toast(`${lot.code} movido`); onClose() } }}>
        <Field label="Cámara de destino" hint={rooms.data && options.length === 0 ? 'No hay otra cámara apta para este producto.' : undefined}>
          <select required value={to} onChange={(e) => setTo(e.target.value)}><option value="">Elegí una cámara</option>{options.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
        </Field>
        <NumberField label="Kilos a mover" unit="kg" value={weight} onChange={setWeight} />
        {error && <Problem>{error}</Problem>}
        <Button type="submit" kind="primary" disabled={busy || to === '' || !qtyG || qtyG <= 0}>Mover</Button>
      </form>
    </Dialog>
  )
}

function AdjustLot({ lot, onClose }: { lot: StockLot; onClose: () => void }) {
  const [counted, setCounted] = useState('')
  const [reason, setReason] = useState('')
  const { run, busy, error } = useAction()
  const countedG = parseDecimal(counted, 1000)
  const difference = countedG === null ? null : countedG - lot.qty_g
  return (
    <Dialog title={`Ajustar ${lot.code}`} onClose={onClose}>
      <p className="muted">{lot.product} en {lot.room}. El sistema dice {kg(lot.qty_g)}. El ajuste queda registrado con tu nombre.</p>
      <form style={{ marginTop: '1rem' }} onSubmit={async (e) => { e.preventDefault(); if (await run(() => post('/stock/adjust', { lotId: lot.id, roomId: lot.room_id, countedG, reason }))) { toast(`${lot.code} ajustado`); onClose() } }}>
        <NumberField label="Kilos contados" unit="kg" value={counted} onChange={setCounted} autoFocus />
        {difference !== null && difference !== 0 && <p style={{ marginBottom: '.7rem' }}>Diferencia: <strong>{difference > 0 ? '+' : '-'}{kg(Math.abs(difference))}</strong></p>}
        <Field label="Motivo"><textarea rows={2} required value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        {error && <Problem>{error}</Problem>}
        <Button type="submit" kind="primary" disabled={busy || countedG === null || countedG < 0 || reason.trim() === ''}>Registrar ajuste</Button>
      </form>
    </Dialog>
  )
}

function Movements() {
  const from = useApi<Movement[]>('/stock/movements')
  return (
    <Panel title="Últimos 100 movimientos" aside="Este libro no se edita: un error se corrige con un ajuste">
      <Load from={from}>{(rows) => (
        <Table>
          <thead><tr><th>Cuándo</th><th>Movimiento</th><th>Lote</th><th>Producto</th><th>Cámara</th><th className="num">Kilos</th><th>Quién</th></tr></thead>
          <tbody>{rows.map((m) => (
            <tr key={m.id}><td className="nowrap">{dateTime(m.at)}</td><td>{label(m.type)}{m.ref_type === 'venta' && ` del ticket ${m.ref_id}`}{m.ref_type === 'pedido' && ` del pedido ${m.ref_id}`}{m.note && <small>{m.note}</small>}</td><td><Stamp id={m.lot_id} code={m.code} /></td><td>{m.product}</td><td>{m.room}</td><td className="num">{m.qty_g > 0 ? '+' : '-'}{kg(Math.abs(m.qty_g))}</td><td>{m.user}</td></tr>
          ))}</tbody>
        </Table>
      )}</Load>
    </Panel>
  )
}
