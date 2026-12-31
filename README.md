# Romaneo

An ERP for a meat processing plant with about 40 people on staff. It covers the counter, the sales team, stock by lot, production, traceability, cold rooms, sanitation (POES) and HACCP, and treats them as one system instead of separate modules.

**Live demo: https://romaneo.pedromramon.com** (pick a role on the first screen; data is shared between visitors and starts over every two hours)

*Romaneo* is the weigh-in sheet used in Argentine slaughterhouses, where every carcass is listed with its number and weight. The interface is in Spanish because the people using it would be.

![A sale at the till, traced back to its suppliers, then a recall that blocks every lot made from the same carcass](docs/recorrido.gif)

## Run it

You need Node 24 or later. There is no database to install and nothing to configure.

```bash
npm install
npm run demo
```

Open http://localhost:3000 and pick a role. The first start loads two weeks of demo data. `npm run seed` resets it (stop the server first).

## A five-minute tour

1. Enter as **Caja**, open the till and sell something: type `101`, Enter, `1,35`, Enter. The ticket records which lot each cut came from.
2. Enter as **Ventas** and take an order. Those kilos are reserved immediately, and any open till shows less stock without reloading.
3. Enter as **Depósito** and record a reading of `8` °C in Cámara 2 (Temperaturas). Every lot in that room is held, disappears from the till, and blocks the orders that had it reserved.
4. Enter as **Calidad**. Record a normal reading, then resolve the incident in Desvíos by releasing or destroying the lots.
5. Still as **Calidad**, open any lot in Trazabilidad. You get the supplier it came from, everything made with it, and every customer and ticket that received it. *Retirar del mercado* blocks the whole chain.

| | |
|---|---|
| ![Dashboard](docs/tablero.jpg) | ![Till](docs/caja.jpg) |
| ![Cold rooms](docs/temperaturas.jpg) | ![Recall](docs/retiro.jpg) |

## What is inside

| Section | What it does |
|---|---|
| Caja | Shifts with cash count, sales by weight, order payments, voids by a supervisor |
| Pedidos, Clientes | Orders that reserve stock by lot, preparation, dispatch, customer debt |
| Stock | On hand, reserved, blocked and available by product, lot and room; transfers and adjustments |
| Recepción, Producción | Each delivery creates a lot; each batch consumes lots and creates others, with its yield |
| Trazabilidad | Forward and backward tracing, printable report, recall |
| Temperaturas | Readings against operating and critical limits, by room |
| POES | Daily sanitation checklist with the procedure, done by one person and verified by another |
| HACCP, Desvíos | Critical control points, incidents, corrective actions, lot release or destruction |
| Personal, Auditoría | Seven roles, 40 demo users, and a log of who did what |

## Decisions worth explaining

**Stock is a ledger, not a number.** Every change is a row in `stock_movements` and balances are always the sum. An available figure is on hand minus reservations, held lots and expired lots, and the till, the sales team and production all read the same one.

**A lot's status is derived from its open incidents.** A lot can be held by a cold room failure and a cooking check at the same time. Closing one does not release it while the other is open.

**A sale and its stock movement are one transaction.** Writes take SQLite's write lock before reading stock, so two tills cannot sell the same kilo. Retrying a ticket after a dropped connection returns the original sale instead of charging again.

**Safety records cannot be rewritten.** Database triggers reject updates and deletes on readings, checks, movements and the audit log. Mistakes are corrected with a new record that points to the old one.

**Weights, money and temperatures are integers** (grams, cents, tenths of a degree), so totals never drift.

**The demo data is simulated through the real rules.** The seeder runs two weeks of receptions, batches, orders, sales and incidents by calling the same functions as the API, with the clock moved back. If a rule is wrong, the demo breaks.

## Stack

TypeScript throughout. The server is [Hono](https://hono.dev) on Node, running `.ts` files directly, with the SQLite that ships with Node. The client is React with Vite, plain CSS and hand-written SVG charts. Changes reach open screens through server-sent events. Five runtime dependencies in total.

```
shared/          roles and permissions, used by both sides
server/domain/   business rules: stock, sales, plant, quality
server/app.ts    HTTP routes, one permission per route
server/seed.ts   two simulated weeks
web/screens/     one file per section
tests/           rules and API
```

```bash
npm test           # business rules and API
npm run typecheck
npm run dev:api    # API on :3000, restarts on change
npm run dev:web    # client on :5173 with hot reload
```

Settings are environment variables: `PORT`, `HOST` (`0.0.0.0` to reach it from other machines), `DB_FILE`, `COOKIE_SECURE=1` behind HTTPS, and `SENSORS=off` to stop the simulated sensors.

`DEMO=1` turns on the public demo mode: data starts over every two hours, accounts cannot be changed, and several copies of the app can share the same data (kept in `DEMO_DIR`, by default `~/.romaneo-demo`). Hosts that only accept a `.js` entry file can start `server.js`.

## Limits

This is a portfolio project. The company, people, customers and prices are invented. Temperature and process limits are illustrative and do not replace a plant's own HACCP plan or its regulator's requirements. The scale and temperature sensors are simulated, there is no electronic invoicing, and the demo passwords are public, so only put it on the internet with `DEMO=1`.

MIT licensed.
