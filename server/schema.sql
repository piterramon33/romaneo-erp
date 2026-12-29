-- Convenciones
--   Pesos en gramos, importes en centavos, temperaturas en décimas de °C: siempre enteros.
--   Fechas y horas en ISO 8601 UTC; los días de negocio (vencimiento, entrega) en AAAA-MM-DD.

CREATE TABLE users (
  id            INTEGER PRIMARY KEY,
  name          TEXT NOT NULL,
  username      TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('admin','supervisor','cajero','vendedor','deposito','produccion','calidad')),
  sector        TEXT NOT NULL,
  active        INTEGER NOT NULL DEFAULT 1
) STRICT;

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL
) STRICT;

CREATE TABLE suppliers (
  id               INTEGER PRIMARY KEY,
  name             TEXT NOT NULL,
  establishment_no TEXT NOT NULL
) STRICT;

CREATE TABLE customers (
  id        INTEGER PRIMARY KEY,
  name      TEXT NOT NULL,
  tax_id    TEXT NOT NULL,
  address   TEXT NOT NULL,
  phone     TEXT NOT NULL DEFAULT '',
  channel   TEXT NOT NULL CHECK (channel IN ('carniceria','supermercado','gastronomia','distribuidor')),
  seller_id INTEGER REFERENCES users(id)
) STRICT;

CREATE TABLE products (
  id          INTEGER PRIMARY KEY,
  code        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  species     TEXT NOT NULL CHECK (species IN ('vacuno','porcino','aviar')),
  kind        TEXT NOT NULL CHECK (kind IN ('materia_prima','corte','elaborado')),
  storage     TEXT NOT NULL CHECK (storage IN ('refrigerado','congelado')),
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  shelf_days  INTEGER NOT NULL CHECK (shelf_days > 0),
  min_stock_g INTEGER NOT NULL DEFAULT 0 CHECK (min_stock_g >= 0)
) STRICT;

CREATE TABLE rooms (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('refrigerado','congelado','proceso')),
  min_dc      INTEGER NOT NULL,  -- por debajo de esto se avisa
  alert_dc    INTEGER NOT NULL,  -- límite operativo: se avisa
  critical_dc INTEGER NOT NULL,  -- límite crítico: se abre un desvío y se retienen los lotes
  CHECK (min_dc < alert_dc AND alert_dc < critical_dc)
) STRICT;

-- ---------------------------------------------------------------- Lotes y stock

CREATE TABLE lots (
  id         INTEGER PRIMARY KEY,
  code       TEXT NOT NULL UNIQUE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  origin     TEXT NOT NULL CHECK (origin IN ('recepcion','produccion')),
  status     TEXT NOT NULL CHECK (status IN ('liberado','retenido','retirado','decomisado')),
  expires_on TEXT NOT NULL,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX lots_product ON lots(product_id, status, expires_on);

-- Libro de movimientos. El stock nunca se guarda: siempre es la suma de este libro.
CREATE TABLE stock_movements (
  id       INTEGER PRIMARY KEY,
  at       TEXT NOT NULL,
  user_id  INTEGER NOT NULL REFERENCES users(id),
  lot_id   INTEGER NOT NULL REFERENCES lots(id),
  room_id  INTEGER NOT NULL REFERENCES rooms(id),
  type     TEXT NOT NULL CHECK (type IN ('recepcion','consumo','produccion','venta','anulacion','despacho','traslado','ajuste','decomiso')),
  qty_g    INTEGER NOT NULL CHECK (qty_g <> 0),
  ref_type TEXT,
  ref_id   INTEGER,
  note     TEXT NOT NULL DEFAULT ''
) STRICT;
CREATE INDEX movements_lot ON stock_movements(lot_id, room_id);
CREATE INDEX movements_at ON stock_movements(at);

CREATE VIEW lot_room_stock AS
  SELECT lot_id, room_id, SUM(qty_g) AS qty_g
  FROM stock_movements GROUP BY lot_id, room_id HAVING SUM(qty_g) <> 0;

CREATE TABLE receptions (
  id          INTEGER PRIMARY KEY,
  lot_id      INTEGER NOT NULL UNIQUE REFERENCES lots(id),
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  guide_no    TEXT NOT NULL,
  temp_dc     INTEGER NOT NULL,
  vehicle_ok  INTEGER NOT NULL,
  weight_g    INTEGER NOT NULL CHECK (weight_g > 0),
  note        TEXT NOT NULL DEFAULT '',
  user_id     INTEGER NOT NULL REFERENCES users(id),
  at          TEXT NOT NULL
) STRICT;

CREATE TABLE batches (
  id       INTEGER PRIMARY KEY,
  code     TEXT NOT NULL UNIQUE,
  input_g  INTEGER NOT NULL CHECK (input_g > 0),
  output_g INTEGER NOT NULL CHECK (output_g > 0),
  note     TEXT NOT NULL DEFAULT '',
  user_id  INTEGER NOT NULL REFERENCES users(id),
  at       TEXT NOT NULL
) STRICT;

CREATE TABLE batch_inputs (
  batch_id INTEGER NOT NULL REFERENCES batches(id),
  lot_id   INTEGER NOT NULL REFERENCES lots(id),
  qty_g    INTEGER NOT NULL CHECK (qty_g > 0),
  PRIMARY KEY (batch_id, lot_id)
) STRICT;
CREATE INDEX batch_inputs_lot ON batch_inputs(lot_id);

CREATE TABLE batch_outputs (
  batch_id INTEGER NOT NULL REFERENCES batches(id),
  lot_id   INTEGER NOT NULL UNIQUE REFERENCES lots(id),
  qty_g    INTEGER NOT NULL CHECK (qty_g > 0),
  PRIMARY KEY (batch_id, lot_id)
) STRICT;

-- ---------------------------------------------------------------- Caja

CREATE TABLE shifts (
  id             INTEGER PRIMARY KEY,
  user_id        INTEGER NOT NULL REFERENCES users(id),
  register       TEXT NOT NULL,
  opened_at      TEXT NOT NULL,
  opening_cents  INTEGER NOT NULL CHECK (opening_cents >= 0),
  closed_at      TEXT,
  expected_cents INTEGER,
  counted_cents  INTEGER,
  note           TEXT NOT NULL DEFAULT ''
) STRICT;
CREATE UNIQUE INDEX one_open_shift_per_user ON shifts(user_id) WHERE closed_at IS NULL;
CREATE UNIQUE INDEX one_open_shift_per_register ON shifts(register) WHERE closed_at IS NULL;

CREATE TABLE sales (
  id          INTEGER PRIMARY KEY,
  client_ref  TEXT NOT NULL UNIQUE,  -- evita cobrar dos veces si se reintenta el envío
  shift_id    INTEGER NOT NULL REFERENCES shifts(id),
  user_id     INTEGER NOT NULL REFERENCES users(id),
  at          TEXT NOT NULL,
  method      TEXT NOT NULL CHECK (method IN ('efectivo','debito','credito','transferencia')),
  total_cents INTEGER NOT NULL CHECK (total_cents > 0),
  voided_at   TEXT,
  voided_by   INTEGER REFERENCES users(id),
  void_reason TEXT
) STRICT;
CREATE INDEX sales_at ON sales(at);
CREATE INDEX sales_shift ON sales(shift_id);

CREATE TABLE sale_items (
  id          INTEGER PRIMARY KEY,
  sale_id     INTEGER NOT NULL REFERENCES sales(id),
  product_id  INTEGER NOT NULL REFERENCES products(id),
  qty_g       INTEGER NOT NULL CHECK (qty_g > 0),
  price_cents INTEGER NOT NULL,
  total_cents INTEGER NOT NULL
) STRICT;
CREATE INDEX sale_items_sale ON sale_items(sale_id);

CREATE TABLE sale_item_lots (
  sale_item_id INTEGER NOT NULL REFERENCES sale_items(id),
  lot_id       INTEGER NOT NULL REFERENCES lots(id),
  room_id      INTEGER NOT NULL REFERENCES rooms(id),
  qty_g        INTEGER NOT NULL CHECK (qty_g > 0)
) STRICT;
CREATE INDEX sale_item_lots_item ON sale_item_lots(sale_item_id);
CREATE INDEX sale_item_lots_lot ON sale_item_lots(lot_id);

-- ---------------------------------------------------------------- Pedidos

CREATE TABLE orders (
  id           INTEGER PRIMARY KEY,
  customer_id  INTEGER NOT NULL REFERENCES customers(id),
  seller_id    INTEGER NOT NULL REFERENCES users(id),
  at           TEXT NOT NULL,
  deliver_on   TEXT NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('confirmado','preparado','despachado','cancelado')),
  total_cents  INTEGER NOT NULL,
  note         TEXT NOT NULL DEFAULT '',
  dispatched_at TEXT
) STRICT;
CREATE INDEX orders_status ON orders(status);

CREATE TABLE order_items (
  id          INTEGER PRIMARY KEY,
  order_id    INTEGER NOT NULL REFERENCES orders(id),
  product_id  INTEGER NOT NULL REFERENCES products(id),
  qty_g       INTEGER NOT NULL CHECK (qty_g > 0),
  price_cents INTEGER NOT NULL,
  total_cents INTEGER NOT NULL
) STRICT;
CREATE INDEX order_items_order ON order_items(order_id);

-- Reserva de lotes. Cuenta como reservado mientras el pedido está confirmado o preparado.
CREATE TABLE order_item_lots (
  order_item_id INTEGER NOT NULL REFERENCES order_items(id),
  lot_id        INTEGER NOT NULL REFERENCES lots(id),
  qty_g         INTEGER NOT NULL CHECK (qty_g > 0)
) STRICT;
CREATE INDEX order_item_lots_item ON order_item_lots(order_item_id);
CREATE INDEX order_item_lots_lot ON order_item_lots(lot_id);

CREATE VIEW lot_reserved AS
  SELECT oil.lot_id, SUM(oil.qty_g) AS qty_g
  FROM order_item_lots oil
  JOIN order_items oi ON oi.id = oil.order_item_id
  JOIN orders o ON o.id = oi.order_id
  WHERE o.status IN ('confirmado','preparado')
  GROUP BY oil.lot_id;

CREATE TABLE payments (
  id           INTEGER PRIMARY KEY,
  order_id     INTEGER NOT NULL UNIQUE REFERENCES orders(id),
  shift_id     INTEGER NOT NULL REFERENCES shifts(id),
  user_id      INTEGER NOT NULL REFERENCES users(id),
  at           TEXT NOT NULL,
  method       TEXT NOT NULL CHECK (method IN ('efectivo','debito','credito','transferencia')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0)
) STRICT;

-- ---------------------------------------------------------------- Inocuidad

CREATE TABLE temp_readings (
  id       INTEGER PRIMARY KEY,
  room_id  INTEGER NOT NULL REFERENCES rooms(id),
  at       TEXT NOT NULL,
  value_dc INTEGER NOT NULL,
  source   TEXT NOT NULL CHECK (source IN ('sensor','manual')),
  user_id  INTEGER REFERENCES users(id),
  level    TEXT NOT NULL CHECK (level IN ('normal','alerta','critico')),
  note     TEXT NOT NULL DEFAULT ''
) STRICT;
CREATE INDEX temp_room_at ON temp_readings(room_id, at);

CREATE TABLE incidents (
  id                INTEGER PRIMARY KEY,
  source            TEXT NOT NULL CHECK (source IN ('temperatura','pcc','poes','recepcion','retiro')),
  ref_id            INTEGER,
  room_id           INTEGER REFERENCES rooms(id),
  title             TEXT NOT NULL,
  opened_at         TEXT NOT NULL,
  opened_by         INTEGER REFERENCES users(id),
  closed_at         TEXT,
  closed_by         INTEGER REFERENCES users(id),
  corrective_action TEXT,
  disposition       TEXT CHECK (disposition IN ('liberar','decomisar'))
) STRICT;

CREATE TABLE incident_lots (
  incident_id INTEGER NOT NULL REFERENCES incidents(id),
  lot_id      INTEGER NOT NULL REFERENCES lots(id),
  PRIMARY KEY (incident_id, lot_id)
) STRICT;

CREATE TABLE poes_tasks (
  id        INTEGER PRIMARY KEY,
  sector    TEXT NOT NULL,
  name      TEXT NOT NULL,
  phase     TEXT NOT NULL CHECK (phase IN ('preoperacional','operacional')),
  weekday   INTEGER,             -- NULL: todos los días; 0-6: solo ese día (0 = domingo)
  procedure TEXT NOT NULL,
  chemical  TEXT NOT NULL
) STRICT;

CREATE TABLE poes_records (
  id       INTEGER PRIMARY KEY,
  task_id  INTEGER NOT NULL REFERENCES poes_tasks(id),
  day      TEXT NOT NULL,
  at       TEXT NOT NULL,
  user_id  INTEGER NOT NULL REFERENCES users(id),
  ok       INTEGER NOT NULL,
  note     TEXT NOT NULL DEFAULT ''
) STRICT;
CREATE INDEX poes_records_day ON poes_records(day, task_id);

CREATE TABLE poes_checks (
  id        INTEGER PRIMARY KEY,
  record_id INTEGER NOT NULL UNIQUE REFERENCES poes_records(id),
  user_id   INTEGER NOT NULL REFERENCES users(id),
  at        TEXT NOT NULL,
  ok        INTEGER NOT NULL,
  note      TEXT NOT NULL DEFAULT ''
) STRICT;

CREATE TABLE pccs (
  id          INTEGER PRIMARY KEY,
  code        TEXT NOT NULL UNIQUE,
  step        TEXT NOT NULL,
  hazard      TEXT NOT NULL,
  measure     TEXT NOT NULL,
  comparison  TEXT NOT NULL CHECK (comparison IN ('max','min')),
  limit_value INTEGER NOT NULL,  -- en décimas de la unidad
  unit        TEXT NOT NULL,
  monitoring  TEXT NOT NULL,
  corrective  TEXT NOT NULL
) STRICT;

CREATE TABLE pcc_records (
  id          INTEGER PRIMARY KEY,
  pcc_id      INTEGER NOT NULL REFERENCES pccs(id),
  lot_id      INTEGER REFERENCES lots(id),
  value       INTEGER NOT NULL,
  ok          INTEGER NOT NULL,
  at          TEXT NOT NULL,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  corrects_id INTEGER UNIQUE REFERENCES pcc_records(id),
  note        TEXT NOT NULL DEFAULT ''
) STRICT;
CREATE INDEX pcc_records_at ON pcc_records(at);

CREATE TABLE audit_log (
  id      INTEGER PRIMARY KEY,
  at      TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id),
  action  TEXT NOT NULL,
  detail  TEXT NOT NULL
) STRICT;

-- ---------------------------------------------------------------- Registros inalterables
-- Lo que ya se registró no se edita ni se borra: se corrige con un registro nuevo.

CREATE TRIGGER movements_no_update BEFORE UPDATE ON stock_movements BEGIN SELECT RAISE(ABORT, 'registro inalterable'); END;
CREATE TRIGGER movements_no_delete BEFORE DELETE ON stock_movements BEGIN SELECT RAISE(ABORT, 'registro inalterable'); END;
CREATE TRIGGER temps_no_update BEFORE UPDATE ON temp_readings BEGIN SELECT RAISE(ABORT, 'registro inalterable'); END;
CREATE TRIGGER temps_no_delete BEFORE DELETE ON temp_readings BEGIN SELECT RAISE(ABORT, 'registro inalterable'); END;
CREATE TRIGGER poes_no_update BEFORE UPDATE ON poes_records BEGIN SELECT RAISE(ABORT, 'registro inalterable'); END;
CREATE TRIGGER poes_no_delete BEFORE DELETE ON poes_records BEGIN SELECT RAISE(ABORT, 'registro inalterable'); END;
CREATE TRIGGER checks_no_update BEFORE UPDATE ON poes_checks BEGIN SELECT RAISE(ABORT, 'registro inalterable'); END;
CREATE TRIGGER checks_no_delete BEFORE DELETE ON poes_checks BEGIN SELECT RAISE(ABORT, 'registro inalterable'); END;
CREATE TRIGGER pcc_no_update BEFORE UPDATE ON pcc_records BEGIN SELECT RAISE(ABORT, 'registro inalterable'); END;
CREATE TRIGGER pcc_no_delete BEFORE DELETE ON pcc_records BEGIN SELECT RAISE(ABORT, 'registro inalterable'); END;
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'registro inalterable'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'registro inalterable'); END;
