-- Migration 0003: normalized customers (with revision), orders, order items, mutation guards, masked audit events, daily order sequences, leased one-way Sheets mirror state, and sharded R2 backup runs.
-- Pure DDL only (separated by `;` + newline + `CREATE `) to stay compatible with existing test migration splitters (`split(/;\s*(?=CREATE |$)/)`).
-- All timestamps use UTC ISO 8601 millisecond format (YYYY-MM-DDTHH:MM:SS.sssZ) unless noted by created_at_precision.
CREATE TABLE IF NOT EXISTS customers (
 id TEXT PRIMARY KEY CHECK(length(id)=36),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),
 normalized_phone TEXT NOT NULL UNIQUE CHECK(length(normalized_phone) BETWEEN 8 AND 20 AND substr(normalized_phone,1,1)='+'),
 display_phone TEXT NOT NULL CHECK(length(trim(display_phone)) BETWEEN 1 AND 30),
 latest_name TEXT NOT NULL CHECK(length(trim(latest_name)) BETWEEN 1 AND 100),
 contact_method TEXT NOT NULL DEFAULT '' CHECK(length(contact_method)<=50),
 social_account TEXT NOT NULL DEFAULT '' CHECK(length(social_account)<=100),
 line_user_id TEXT CHECK(line_user_id IS NULL OR (length(line_user_id)=33 AND substr(line_user_id,1,1)='U' AND NOT (substr(line_user_id,2) GLOB '*[^0-9a-f]*'))),
 tags TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(tags) AND json_type(tags)='array'),
 internal_note TEXT NOT NULL DEFAULT '' CHECK(length(internal_note)<=2000),
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_customers_line_user ON customers(line_user_id) WHERE line_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_customers_updated ON customers(updated_at DESC,id);
CREATE TABLE IF NOT EXISTS order_number_sequences (
 day_key TEXT PRIMARY KEY CHECK(length(day_key)=6 AND NOT (day_key GLOB '*[^0-9]*')),
 last_seq INTEGER NOT NULL DEFAULT 0 CHECK(last_seq>=0),
 updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS orders (
 id TEXT PRIMARY KEY CHECK(length(id)=36),
 order_number TEXT NOT NULL UNIQUE CHECK(length(trim(order_number)) BETWEEN 1 AND 40),
 legacy_order_number TEXT NOT NULL DEFAULT '' CHECK(length(legacy_order_number)<=40),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),
 customer_id TEXT REFERENCES customers(id) ON DELETE RESTRICT,
 parent_order_id TEXT REFERENCES orders(id) ON DELETE RESTRICT,
 order_type TEXT NOT NULL CHECK(order_type IN ('normal','reship','legacy_import')),
 source TEXT NOT NULL CHECK(length(trim(source)) BETWEEN 1 AND 32),
 inventory_authority TEXT NOT NULL DEFAULT 'd1_items' CHECK(inventory_authority IN ('d1_items','legacy_proof','none')),
 lifecycle_state TEXT NOT NULL DEFAULT 'active' CHECK(lifecycle_state IN ('active','archived')),
 archived_at TEXT,
 archived_by TEXT,
 status TEXT NOT NULL DEFAULT '訂單確認中' CHECK(status IN ('訂單確認中','已抄單','已出貨','取消訂單','legacy_status_unknown')),
 payment_method TEXT NOT NULL DEFAULT '' CHECK(length(payment_method)<=50),
 payment_status TEXT NOT NULL DEFAULT '' CHECK(length(payment_status)<=32),
 amount_state TEXT NOT NULL DEFAULT 'exact' CHECK(amount_state IN ('exact','total_only','unknown')),
 subtotal_cents INTEGER CHECK(subtotal_cents IS NULL OR subtotal_cents>=0),
 shipping_cents INTEGER CHECK(shipping_cents IS NULL OR shipping_cents>=0),
 adjustment_cents INTEGER NOT NULL DEFAULT 0,
 total_cents INTEGER CHECK(total_cents IS NULL OR total_cents>=0),
 due_date TEXT CHECK(due_date IS NULL OR (length(due_date)=10 AND due_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(due_date,'+0 days') IS due_date)),
 legacy_due_date_raw TEXT NOT NULL DEFAULT '' CHECK(length(legacy_due_date_raw)<=64),
 delivery_method TEXT NOT NULL DEFAULT '' CHECK(length(delivery_method)<=30),
 delivery_address TEXT NOT NULL DEFAULT '' CHECK(length(delivery_address)<=400),
 delivery_time TEXT NOT NULL DEFAULT '' CHECK(length(delivery_time)<=30),
 store_id TEXT NOT NULL DEFAULT '' CHECK(length(store_id)<=30),
 store_name TEXT NOT NULL DEFAULT '' CHECK(length(store_name)<=100),
 store_address TEXT NOT NULL DEFAULT '' CHECK(length(store_address)<=250),
 customer_name TEXT NOT NULL DEFAULT '' CHECK(order_type='legacy_import' OR length(trim(customer_name)) BETWEEN 1 AND 100),
 customer_phone TEXT NOT NULL DEFAULT '' CHECK(order_type='legacy_import' OR length(trim(customer_phone)) BETWEEN 1 AND 30),
 normalized_phone TEXT CHECK(normalized_phone IS NULL OR (length(normalized_phone) BETWEEN 8 AND 20 AND substr(normalized_phone,1,1)='+')),
 contact_method TEXT NOT NULL DEFAULT '' CHECK(length(contact_method)<=50),
 social_account TEXT NOT NULL DEFAULT '' CHECK(length(social_account)<=100),
 customer_note TEXT NOT NULL DEFAULT '' CHECK(length(customer_note)<=2000),
 admin_note TEXT NOT NULL DEFAULT '' CHECK(length(admin_note)<=4000),
 items_summary TEXT NOT NULL DEFAULT '' CHECK(length(items_summary)<=10000),
 legacy_unparsed INTEGER NOT NULL DEFAULT 0 CHECK(legacy_unparsed IN (0,1)),
 has_shipped INTEGER NOT NULL DEFAULT 0 CHECK(has_shipped IN (0,1)),
 stock_restored INTEGER NOT NULL DEFAULT 0 CHECK(stock_restored IN (0,1)),
 request_fingerprint TEXT CHECK(request_fingerprint IS NULL OR length(request_fingerprint)=64),
 legacy_import_key TEXT,
 legacy_raw_json TEXT CHECK(legacy_raw_json IS NULL OR json_valid(legacy_raw_json)),
 created_at_precision TEXT NOT NULL DEFAULT 'ms' CHECK(created_at_precision IN ('ms','second','date_only','unknown')),
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 CHECK((lifecycle_state='active' AND archived_at IS NULL AND archived_by IS NULL) OR (lifecycle_state='archived' AND archived_at IS NOT NULL)),
 CHECK(order_type!='reship' OR (parent_order_id IS NOT NULL AND amount_state='exact' AND subtotal_cents=0 AND shipping_cents=0 AND adjustment_cents=0 AND total_cents=0 AND payment_method!='貨到付款')),
 CHECK(parent_order_id IS NULL OR parent_order_id!=id),
 CHECK(amount_state!='exact' OR (subtotal_cents IS NOT NULL AND shipping_cents IS NOT NULL AND total_cents IS NOT NULL AND total_cents=subtotal_cents+shipping_cents+adjustment_cents)),
 CHECK(amount_state!='total_only' OR (total_cents IS NOT NULL AND subtotal_cents IS NULL AND shipping_cents IS NULL AND adjustment_cents=0)),
 CHECK(amount_state!='unknown' OR (order_type='legacy_import' AND subtotal_cents IS NULL AND shipping_cents IS NULL AND total_cents IS NULL AND adjustment_cents=0)),
 CHECK(order_type!='legacy_import' OR (lifecycle_state='archived' AND source='legacy_import')),
 CHECK(order_type='legacy_import' OR status!='legacy_status_unknown'),
 CHECK(customer_id IS NULL OR normalized_phone IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_orders_active_due ON orders(due_date IS NULL,due_date,created_at,id) WHERE lifecycle_state='active';
CREATE INDEX IF NOT EXISTS idx_orders_archived_due ON orders(due_date IS NULL,due_date DESC,created_at DESC,id) WHERE lifecycle_state='archived';
CREATE INDEX IF NOT EXISTS idx_orders_missing_due ON orders(lifecycle_state,created_at DESC,id) WHERE due_date IS NULL;
CREATE INDEX IF NOT EXISTS idx_orders_customer_time ON orders(customer_id,created_at DESC,id) WHERE customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_orders_unlinked_phone ON orders(created_at DESC,id) WHERE customer_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_orders_phone_due ON orders(normalized_phone,due_date,created_at DESC) WHERE normalized_phone IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_orders_parent ON orders(parent_order_id) WHERE parent_order_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_legacy_import_key ON orders(legacy_import_key) WHERE legacy_import_key IS NOT NULL;
CREATE TABLE IF NOT EXISTS order_items (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
 product_id TEXT CHECK(product_id IS NULL OR length(product_id) BETWEEN 1 AND 64),
 product_name TEXT NOT NULL CHECK(length(trim(product_name)) BETWEEN 1 AND 150),
 unit_price_cents INTEGER CHECK(unit_price_cents IS NULL OR unit_price_cents>=0),
 quantity INTEGER NOT NULL CHECK(quantity>=1),
 allocated_quantity INTEGER NOT NULL DEFAULT 0 CHECK(allocated_quantity>=0 AND allocated_quantity<=quantity),
 sort_order INTEGER NOT NULL DEFAULT 0 CHECK(sort_order>=0)
);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id,sort_order,id);
CREATE INDEX IF NOT EXISTS idx_order_items_product ON order_items(product_id,order_id) WHERE product_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_order_items_order_product ON order_items(order_id,product_id) WHERE product_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS order_mutations (
 operation_id TEXT PRIMARY KEY CHECK(length(operation_id)=36),
 order_id TEXT REFERENCES orders(id) ON DELETE RESTRICT,
 kind TEXT NOT NULL CHECK(length(trim(kind)) BETWEEN 1 AND 48),
 expected_revision INTEGER CHECK(expected_revision IS NULL OR expected_revision>=1),
 request_fingerprint TEXT NOT NULL CHECK(length(request_fingerprint)=64),
 actor TEXT NOT NULL CHECK(length(trim(actor)) BETWEEN 1 AND 120),
 result_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(result_json)),
 created_at TEXT NOT NULL,
 guard INTEGER NOT NULL CHECK(guard=1)
);
CREATE INDEX IF NOT EXISTS idx_order_mutations_order ON order_mutations(order_id,created_at DESC) WHERE order_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS order_events (
 id TEXT PRIMARY KEY CHECK(length(id)=36),
 order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
 operation_id TEXT REFERENCES order_mutations(operation_id) ON DELETE RESTRICT,
 event_type TEXT NOT NULL CHECK(length(trim(event_type)) BETWEEN 1 AND 64),
 actor TEXT NOT NULL CHECK(length(trim(actor)) BETWEEN 1 AND 120),
 reason TEXT NOT NULL DEFAULT '' CHECK(length(reason)<=300),
 changes_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(changes_json)),
 created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_order_events_order ON order_events(order_id,created_at DESC,id);
CREATE INDEX IF NOT EXISTS idx_order_events_recent ON order_events(created_at DESC,id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_order_events_op_order_type ON order_events(operation_id,order_id,event_type) WHERE operation_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS sheet_sync_state (
 id INTEGER PRIMARY KEY CHECK(id=1),
 desired_version INTEGER NOT NULL DEFAULT 0 CHECK(desired_version>=0),
 synced_version INTEGER NOT NULL DEFAULT 0 CHECK(synced_version>=0),
 lease_token TEXT,
 lease_until TEXT,
 last_row_count INTEGER NOT NULL DEFAULT 0 CHECK(last_row_count>=0),
 last_synced_at TEXT,
 last_forced_full_sync_at TEXT,
 last_attempt_at TEXT,
 next_retry_at TEXT,
 consecutive_failures INTEGER NOT NULL DEFAULT 0 CHECK(consecutive_failures>=0),
 last_error TEXT NOT NULL DEFAULT '' CHECK(length(last_error)<=500)
);
CREATE TABLE IF NOT EXISTS backup_runs (
 id TEXT PRIMARY KEY CHECK(length(id)=36),
 backup_key TEXT NOT NULL UNIQUE CHECK(length(trim(backup_key)) BETWEEN 1 AND 255),
 manifest_key TEXT NOT NULL DEFAULT '' CHECK(length(manifest_key)<=255),
 scope TEXT NOT NULL CHECK(scope IN ('weekly_full','manual_full','pre_migration')),
 status TEXT NOT NULL CHECK(status IN ('running','completed','failed')),
 shard_count INTEGER NOT NULL DEFAULT 0 CHECK(shard_count>=0),
 row_counts_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(row_counts_json)),
 snapshot_revision_before TEXT NOT NULL DEFAULT '' CHECK(length(snapshot_revision_before)<=128),
 snapshot_revision_after TEXT NOT NULL DEFAULT '' CHECK(length(snapshot_revision_after)<=128),
 size_bytes INTEGER NOT NULL DEFAULT 0 CHECK(size_bytes>=0),
 sha256 TEXT NOT NULL DEFAULT '' CHECK(sha256='' OR length(sha256)=64),
 error_message TEXT NOT NULL DEFAULT '' CHECK(length(error_message)<=500),
 created_at TEXT NOT NULL,
 finished_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_backup_runs_created ON backup_runs(created_at DESC,id);
