import { useState } from 'react'
import { post, useAction, useApi } from '../api.ts'
import { addDays, dateTime, day, kg, kgShort, label, money, parseDecimal, today } from '../format.ts'
import type { Customer, Order, OrderStatus, Product } from '../types.ts'
import { Button, Dialog, Empty, Field, Load, NumberField, Page, Panel, Problem, Stamp, Table, Tabs, Tag, toast, useCan, useUser, type Tone } from '../ui.tsx'

const TONES: Record<OrderStatus, Tone> = { confirmado: 'plain', preparado: 'warn', despachado: 'good', cancelado: 'plain' }

export function Orders() {
  const from = useApi<Order[]>('/orders')
  const [view, setView] = useState<'pendientes' | 'despachado' | 'cancelado'>('pendientes')
  const [creating, setCreating] = useState(false)
  const allowed = useCan()
  return (
    <Page title="Pedidos" lead="Al confirmar un pedido, sus kilos quedan reservados por lote y la caja deja de poder venderlos." actions={allowed('pedidos.crear') && <Button kind="primary" onClick={() => setCreating(true)}>Tomar pedido</Button>}>
      <Load from={from}>{(orders) => {
        const rows = orders.filter((o) => view === 'pendientes' ? o.status === 'confirmado' || o.status === 'preparado' : o.status === view)
        return (
          <Panel title="Pedidos" aside={<Tabs label="Estado" value={view} onChange={setView} options={[['pendientes', 'Por entregar'], ['despachado', 'Despachados'], ['cancelado', 'Cancelados']]} />}>
            {rows.length === 0 ? <Empty>No hay pedidos en este estado.</Empty> : rows.map((o) => <OrderRow key={o.id} order={o} />)}
          </Panel>
        )
      }}</Load>
      {creating && <NewOrder onClose={() => setCreating(false)} />}
    </Page>
  )
}

function OrderRow({ order }: { order: Order }) {
  const allowed = useCan()
  const user = useUser()
  const { run, busy, error } = useAction()
  const pending = order.status === 'confirmado' || order.status === 'preparado'
  const blocked = pending && order.items.some((i) => i.lots.some((l) => l.status !== 'liberado' || l.expired))
  const act = async (action: string, done: string) => { if (await run(() => post(`/orders/${order.id}/${action}`))) toast(`Pedido ${order.id} ${done}`) }
  return (
    <article className="order">
      <div className="order-head">
        <div>
          <h3>{order.customer}</h3>
          <span className="muted">Pedido {order.id}, tomado por {order.seller}. {order.dispatched_at ? `Salió el ${dateTime(order.dispatched_at)}` : `Entrega ${day(order.deliver_on)}`}</span>
        </div>
        <div className="row-actions">
          <strong className="nowrap">{money(order.total_cents)}</strong>
          {order.status !== 'cancelado' && <Tag tone={order.paid_at ? 'good' : 'plain'}>{order.paid_at ? 'Cobrado' : 'Sin cobrar'}</Tag>}
          <Tag tone={TONES[order.status]}>{label(order.status)}</Tag>
          {pending && allowed('pedidos.preparar') && (blocked
            ? <Button kind="primary" disabled={busy} onClick={() => act('reallocate', 'con lotes nuevos')}>Reasignar lotes</Button>
            : order.status === 'confirmado'
              ? <Button kind="primary" disabled={busy} onClick={() => act('prepare', 'preparado')}>Marcar preparado</Button>
              : <Button kind="primary" disabled={busy} onClick={() => act('dispatch', 'despachado')}>Despachar</Button>)}
          {pending && !order.paid_at && allowed('pedidos.crear') && (user.role !== 'vendedor' || order.seller_id === user.id) && (
            <Button disabled={busy} onClick={() => { if (confirm(`¿Cancelar el pedido ${order.id} de ${order.customer}? Los kilos vuelven a estar disponibles.`)) void act('cancel', 'cancelado') }}>Cancelar pedido</Button>
          )}
        </div>
      </div>
      <ul className="order-items">
        {order.items.map((i) => (
          <li key={i.id}><b>{i.name}</b><span className="nowrap">{kg(i.qty_g)}</span>
            {order.status !== 'cancelado' && <span className="stamps">{i.lots.map((l) => <Stamp key={l.code} code={l.code} status={l.status} />)}</span>}
          </li>
        ))}
      </ul>
      {blocked && <p className="problem">Calidad retuvo un lote de este pedido, o venció. Reasigná los lotes para poder entregarlo.</p>}
      {error && <Problem>{error}</Problem>}
    </article>
  )
}

interface DraftLine { key: number; productId: string; weight: string }

function NewOrder({ onClose }: { onClose: () => void }) {
  const customers = useApi<Customer[]>('/customers')
  const products = useApi<Product[]>('/stock/products')
  const [customerId, setCustomerId] = useState('')
  const [deliverOn, setDeliverOn] = useState(addDays(today(), 1))
  const [lines, setLines] = useState<DraftLine[]>([{ key: 0, productId: '', weight: '' }])
  const { run, busy, error } = useAction()
  const find = (id: string) => products.data?.find((p) => p.id === Number(id))
  const update = (key: number, patch: Partial<DraftLine>) => setLines(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  const parsed = lines.map((l) => ({ product: find(l.productId), qtyG: parseDecimal(l.weight, 1000) }))
  const complete = customerId !== '' && parsed.every((l) => l.product && l.qtyG !== null && l.qtyG > 0)
  const total = parsed.reduce((sum, l) => sum + (l.product && l.qtyG ? Math.round((l.product.price_cents * l.qtyG) / 1000) : 0), 0)
  return (
    <Dialog title="Tomar pedido" onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault()
        const order = await run(() => post<{ id: number }>('/orders', {
          customerId: Number(customerId), deliverOn, lines: parsed.map((l) => ({ productId: l.product!.id, qtyG: l.qtyG! })),
        }))
        if (order) { toast(`Pedido ${order.id} confirmado, stock reservado`); onClose() }
      }}>
        <div className="form-grid">
          <Field label="Cliente">
            <select required value={customerId} onChange={(e) => setCustomerId(e.target.value)}><option value="">Elegí un cliente</option>{customers.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          </Field>
          <Field label="Entrega"><input type="date" required min={today()} value={deliverOn} onChange={(e) => setDeliverOn(e.target.value)} /></Field>
        </div>
        <div className="lines-editor">
          {lines.map((l) => {
            const product = find(l.productId)
            return (
              <div className="line" key={l.key}>
                <Field label="Producto" hint={product ? `${kgShort(product.available_g)} disponibles` : ' '}>
                  <select required value={l.productId} onChange={(e) => update(l.key, { productId: e.target.value })}>
                    <option value="">Elegí un producto</option>
                    {products.data?.map((p) => <option key={p.id} value={p.id} disabled={p.available_g <= 0}>{p.name}, {money(p.price_cents)}</option>)}
                  </select>
                </Field>
                <NumberField label="Kilos" unit="kg" value={l.weight} onChange={(weight) => update(l.key, { weight })} />
                {lines.length > 1 && <Button kind="quiet" style={{ marginTop: '1.55rem' }} onClick={() => setLines(lines.filter((x) => x.key !== l.key))}>Quitar</Button>}
              </div>
            )
          })}
        </div>
        <Button onClick={() => setLines([...lines, { key: Date.now(), productId: '', weight: '' }])}>Agregar producto</Button>
        {error && <Problem>{error}</Problem>}
        <div className="form-actions"><Button type="submit" kind="primary" disabled={busy || !complete}>Confirmar pedido</Button>{total > 0 && <strong>{money(total)}</strong>}</div>
      </form>
    </Dialog>
  )
}

// ---------------------------------------------------------------- Clientes

export function Customers() {
  const from = useApi<Customer[]>('/customers')
  const [creating, setCreating] = useState(false)
  const allowed = useCan()
  return (
    <Page title="Clientes" lead="Quién compra, quién lo atiende y cuánto debe por pedidos ya despachados." actions={allowed('clientes.editar') && <Button kind="primary" onClick={() => setCreating(true)}>Agregar cliente</Button>}>
      <Panel>
        <Load from={from}>{(rows) => (
          <Table>
            <thead><tr><th>Cliente</th><th>Tipo</th><th>Vendedor</th><th>Teléfono</th><th className="num">Pedidos</th><th className="num">Debe</th></tr></thead>
            <tbody>{rows.map((c) => (
              <tr key={c.id}><td><strong>{c.name}</strong><small>{c.address}, CUIT {c.tax_id}</small></td><td>{label(c.channel)}</td><td>{c.seller ?? 'Sin asignar'}</td><td className="nowrap">{c.phone}</td><td className="num">{c.orders}</td><td className="num">{c.debt_cents > 0 ? money(c.debt_cents) : 'Al día'}</td></tr>
            ))}</tbody>
          </Table>
        )}</Load>
      </Panel>
      {creating && <NewCustomer onClose={() => setCreating(false)} />}
    </Page>
  )
}

function NewCustomer({ onClose }: { onClose: () => void }) {
  const [form, setForm] = useState({ name: '', taxId: '', address: '', phone: '', channel: 'carniceria' })
  const { run, busy, error } = useAction()
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value })
  return (
    <Dialog title="Agregar cliente" onClose={onClose}>
      <form onSubmit={async (e) => { e.preventDefault(); if (await run(() => post('/customers', form))) { toast('Cliente agregado'); onClose() } }}>
        <Field label="Nombre"><input required autoFocus value={form.name} onChange={set('name')} /></Field>
        <div className="form-grid">
          <Field label="CUIT"><input required value={form.taxId} onChange={set('taxId')} /></Field>
          <Field label="Tipo"><select value={form.channel} onChange={set('channel')}>{['carniceria', 'supermercado', 'gastronomia', 'distribuidor'].map((c) => <option key={c} value={c}>{label(c)}</option>)}</select></Field>
          <Field label="Dirección"><input required value={form.address} onChange={set('address')} /></Field>
          <Field label="Teléfono"><input value={form.phone} onChange={set('phone')} /></Field>
        </div>
        {error && <Problem>{error}</Problem>}
        <Button type="submit" kind="primary" disabled={busy}>Agregar cliente</Button>
      </form>
    </Dialog>
  )
}
