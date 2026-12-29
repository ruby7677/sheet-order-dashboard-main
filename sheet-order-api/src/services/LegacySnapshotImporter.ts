import { cents, uuid as uuidSchema, type InventoryProof } from './OrderContract';
import { tryNormalizePhoneIdentity } from './PhoneIdentity';
import {
  BLANK_NAME_FALLBACK,
  BLANK_PHONE_FALLBACK,
  MAX_SAMPLE_ROWS,
  STATUS_MAP,
  buildCustomerHeaderMap,
  canonicalItemsHash,
  deterministicUuid,
  extractStoreCode,
  itemsFromProof,
  parseAmountCents,
  parseIsoDate,
  parseLooseItems,
  parseTimestamp,
  persistLegacyImport,
  proofFromReservation,
  truncate,
  type CustomerUpsert,
  type LegacyImportOptions,
  type LegacyImportReport,
  type LegacySnapshotInput,
  type ParsedItem,
  type PreparedOrder,
} from './LegacySnapshotHelpers';

export type { LegacyImportOptions, LegacyImportReport, LegacyJournalEntry, LegacySnapshotInput } from './LegacySnapshotHelpers';

async function loadExistingD1Context(db: D1Database, snapshotPrefix: string) {
  const foreignRow = await db
    .prepare('SELECT legacy_import_key FROM orders WHERE legacy_import_key IS NOT NULL AND legacy_import_key NOT LIKE ? LIMIT 1')
    .bind(`${snapshotPrefix}%`)
    .first<{ legacy_import_key: string }>();
  if (foreignRow) throw new Error('CROSS_SNAPSHOT_IMPORT_BLOCKED');

  const existingKeys = new Set(
    (await db.prepare('SELECT legacy_import_key FROM orders WHERE legacy_import_key LIKE ?').bind(`${snapshotPrefix}%`).all<{ legacy_import_key: string }>()).results
      .map((r) => r.legacy_import_key),
  );
  const existingOrderIds = new Set(
    (await db.prepare('SELECT id FROM orders').all<{ id: string }>()).results.map((r) => r.id.toLowerCase()),
  );
  const inventoryMap = new Map<string, InventoryProof>();
  for (const r of (await db.prepare('SELECT order_id,proof FROM order_inventory').all<{ order_id: string; proof: string }>()).results) {
    try { inventoryMap.set(r.order_id.toLowerCase(), JSON.parse(r.proof) as InventoryProof); } catch { /* ignore */ }
  }
  const reservationMap = new Map<string, { quantities: string; snapshot: string }>();
  for (const r of (await db.prepare("SELECT id,quantities,snapshot FROM stock_reservations WHERE state='confirmed'").all<{ id: string; quantities: string; snapshot: string }>()).results) {
    reservationMap.set(r.id.toLowerCase(), { quantities: r.quantities, snapshot: r.snapshot });
  }
  const opStatusMap = new Map<string, '訂單確認中' | '已抄單' | '已出貨' | '取消訂單'>();
  for (const r of (await db.prepare("SELECT order_id,after_fields FROM order_operations WHERE kind='status' AND phase='completed' ORDER BY created_at ASC").all<{ order_id: string; after_fields: string }>()).results) {
    try {
      const parsed = JSON.parse(r.after_fields) as { fields?: Record<string, string> };
      const st = parsed.fields?.['14'];
      if (st && STATUS_MAP[st]) opStatusMap.set(r.order_id.toLowerCase(), STATUS_MAP[st]);
    } catch { /* ignore */ }
  }
  return { existingKeys, existingOrderIds, inventoryMap, reservationMap, opStatusMap };
}

export async function importLegacySnapshot(
  db: D1Database,
  snapshot: LegacySnapshotInput,
  options: LegacyImportOptions = {},
): Promise<LegacyImportReport> {
  if (!/^[A-Za-z0-9_-]{4,64}$/.test(snapshot.snapshot_id)) {
    throw new Error('INVALID_SNAPSHOT_ID');
  }
  const dryRun = options.dryRun === true;
  const importedAt = options.importedAt ?? new Date().toISOString();
  const actor = options.actor ?? 'migration';
  const snapshotPrefix = `${snapshot.snapshot_id}:`;
  const { existingKeys, existingOrderIds, inventoryMap, reservationMap, opStatusMap } = await loadExistingD1Context(db, snapshotPrefix);

  const report: LegacyImportReport = {
    snapshot_id: snapshot.snapshot_id,
    dry_run: dryRun,
    blocked: false,
    pii_redacted: true,
    orders_sheet: { imported: 0, skipped_already_imported: 0, skipped_blank_or_deleted: 0, exact_amount: 0, total_only_amount: 0, legacy_unparsed_items: 0 },
    customers_sheet: { imported_legacy_orders: 0, skipped_overlaps_orders: 0, skipped_already_imported: 0, skipped_blank: 0, contact_only_customers: 0, journal_restored: 0, status_unknown: 0, blank_time_sentinel: 0, blank_items_no_lines: 0 },
    customers_upserted: 0,
    unlinked_invalid_phone_orders: 0,
    quarantined_orders: [],
    suspected_duplicates: [],
    active_item_quantities_by_product: {},
  };

  const preparedOrders: PreparedOrder[] = [];
  const customersMap = new Map<string, CustomerUpsert>();
  const step1UuidSet = new Set<string>();
  const step1SeenUuids = new Map<string, number>();
  const step1Fingerprints = new Map<string, number[]>();

  const trackCustomer = (entry: CustomerUpsert) => {
    const prev = customersMap.get(entry.normalized_phone);
    if (!prev) { customersMap.set(entry.normalized_phone, entry); return; }
    if (entry.observed_at !== null && (prev.observed_at === null || entry.observed_at >= prev.observed_at)) {
      prev.latest_name = entry.latest_name !== BLANK_NAME_FALLBACK ? entry.latest_name : prev.latest_name;
      prev.display_phone = entry.display_phone !== BLANK_PHONE_FALLBACK ? entry.display_phone : prev.display_phone;
      if (entry.contact_method) prev.contact_method = entry.contact_method;
      if (entry.social_account) prev.social_account = entry.social_account;
      prev.observed_at = entry.observed_at;
    }
  };

  // Step 1: Parse orders sheet (A:R)
  for (let i = 1; i < snapshot.orders_rows.length; i++) {
    const rowNumber = i + 1;
    const rawRow = snapshot.orders_rows[i] ?? [];
    const cells = Array.from({ length: 18 }, (_, c) => String(rawRow[c] ?? ''));
    if (cells.every((c) => !c.trim()) || cells[17]!.trim() !== '') {
      report.orders_sheet.skipped_blank_or_deleted++;
      continue;
    }

    const importKey = `${snapshotPrefix}orders:${rowNumber}`;
    const rawUuid = cells[16]!.trim().toLowerCase();
    const id = uuidSchema.safeParse(rawUuid).success ? rawUuid : await deterministicUuid(importKey);
    if (step1SeenUuids.has(id)) {
      report.quarantined_orders.push({ sheet: 'orders', row: rowNumber, reason: 'duplicate_order_uuid' });
      continue;
    }
    step1SeenUuids.set(id, rowNumber);
    step1UuidSet.add(id);

    const amountCents = parseAmountCents(cells[9]!);
    if (amountCents === null) {
      report.quarantined_orders.push({ sheet: 'orders', row: rowNumber, reason: 'unparseable_or_empty_amount' });
      continue;
    }

    const ts = parseTimestamp(cells[0]!);
    const phoneTrim = cells[2]!.trim();
    const normalizedPhone = tryNormalizePhoneIdentity(phoneTrim);
    const rawItems = cells[8]!.trim();
    const looseItems = parseLooseItems(rawItems);
    if (normalizedPhone && ts.valid) {
      const itemsHash = await canonicalItemsHash(looseItems.items);
      if (itemsHash) {
        const fpKey = `${normalizedPhone}|${ts.iso.slice(0, 10)}|${itemsHash}`;
        step1Fingerprints.set(fpKey, [...(step1Fingerprints.get(fpKey) ?? []), rowNumber]);
      }
    }

    if (existingKeys.has(importKey) || existingOrderIds.has(id)) {
      report.orders_sheet.skipped_already_imported++;
      continue;
    }

    const rawMeta: Record<string, unknown> = {};
    const nameRaw = cells[1]!.trim();
    const nameTr = truncate(nameRaw || BLANK_NAME_FALLBACK, 100);
    if (!nameRaw || nameTr.truncated) rawMeta.raw_name = nameRaw;
    const phoneTr = truncate(phoneTrim || BLANK_PHONE_FALLBACK, 30);
    if (!phoneTrim || phoneTr.truncated) rawMeta.raw_phone = phoneTrim;
    const statusRaw = cells[14]!.trim();
    const mappedStatus = STATUS_MAP[statusRaw] ?? '訂單確認中';
    if (statusRaw !== mappedStatus) rawMeta.raw_status = statusRaw;
    const dueRaw = cells[5]!.trim();
    const dueIso = parseIsoDate(dueRaw);
    const noteRaw = cells[7]!.trim();
    const noteTr = truncate(noteRaw, 4000);
    if (noteRaw) rawMeta.legacy_note_source = 'sheet_col_h';
    if (noteTr.truncated) rawMeta.raw_note = noteRaw;
    const deliveryMethod = truncate(cells[3]!.trim(), 30).value;
    const deliveryAddress = truncate(cells[4]!.trim(), 400).value;
    const itemsSummaryTr = truncate(rawItems, 10000);
    if (itemsSummaryTr.truncated) rawMeta.raw_items_truncated = true;

    let amountState: 'exact' | 'total_only' = 'total_only';
    let inventoryAuthority: 'd1_items' | 'none' = 'none';
    let subtotalCents: number | null = null;
    let shippingCents: number | null = null;
    let stockRestored: 0 | 1 = 0;
    let parsedItems: ParsedItem[] = [];
    let legacyUnparsed: 0 | 1 = 0;

    const invProof = inventoryMap.get(id);
    const resRow = reservationMap.get(id);
    const candidateProof = invProof ?? (resRow ? proofFromReservation(resRow) : null);
    if (candidateProof && Object.keys(candidateProof.prices).length > 0) {
      try {
        const itemsFromP = itemsFromProof(candidateProof, true);
        const sub = itemsFromP.reduce((s, x) => s + (x.unit_price_cents ?? 0) * x.quantity, 0);
        const ship = invProof ? cents(candidateProof.shipping) : amountCents - sub;
        if (ship >= 0 && sub + ship === amountCents && itemsFromP.length > 0) {
          amountState = 'exact';
          inventoryAuthority = 'd1_items';
          subtotalCents = sub;
          shippingCents = ship;
          stockRestored = candidateProof.restored ? 1 : 0;
          parsedItems = itemsFromP;
        }
      } catch { /* fall back to total_only */ }
    }
    if (amountState === 'total_only') {
      if (looseItems.ok && looseItems.items.length > 0) {
        parsedItems = looseItems.items.map((x) => ({
          product_id: null, product_name: truncate(x.product, 150).value, unit_price_cents: null, quantity: x.quantity, allocated_quantity: 0,
        }));
      } else if (rawItems) {
        legacyUnparsed = 1;
      }
    }

    if (mappedStatus !== '已出貨' && mappedStatus !== '取消訂單') {
      for (const item of parsedItems) {
        const key = item.product_id ?? item.product_name;
        report.active_item_quantities_by_product[key] = (report.active_item_quantities_by_product[key] ?? 0) + item.quantity;
      }
    }
    if (normalizedPhone) {
      trackCustomer({
        normalized_phone: normalizedPhone, display_phone: phoneTr.value, latest_name: nameTr.value,
        contact_method: truncate(cells[10]!.trim(), 50).value, social_account: truncate(cells[11]!.trim(), 100).value,
        observed_at: ts.valid ? ts.iso : null,
      });
    } else {
      report.unlinked_invalid_phone_orders++;
    }

    preparedOrders.push({
      id, order_number: `LEG-O-${rowNumber}`, legacy_order_number: truncate(cells[13]!.trim(), 40).value,
      order_type: 'normal', source: 'sheet_import', inventory_authority: inventoryAuthority,
      lifecycle_state: 'active', archived_at: null, archived_by: null, status: mappedStatus,
      payment_method: truncate(cells[12]!.trim(), 50).value, payment_status: truncate(cells[15]!.trim(), 32).value,
      amount_state: amountState, subtotal_cents: subtotalCents, shipping_cents: shippingCents, adjustment_cents: 0, total_cents: amountCents,
      due_date: dueIso, legacy_due_date_raw: dueIso ? '' : truncate(dueRaw, 64).value,
      delivery_method: deliveryMethod, delivery_address: deliveryAddress, delivery_time: truncate(cells[6]!.trim(), 30).value,
      store_id: extractStoreCode(deliveryMethod, deliveryAddress), store_name: '', store_address: '',
      customer_name: nameTr.value, customer_phone: phoneTr.value, normalized_phone: normalizedPhone,
      contact_method: truncate(cells[10]!.trim(), 50).value, social_account: truncate(cells[11]!.trim(), 100).value,
      customer_note: '', admin_note: noteTr.value, items_summary: itemsSummaryTr.value,
      legacy_unparsed: legacyUnparsed, has_shipped: mappedStatus === '已出貨' ? 1 : 0, stock_restored: stockRestored,
      legacy_import_key: importKey, legacy_raw_json: Object.keys(rawMeta).length ? JSON.stringify(rawMeta) : null,
      created_at_precision: ts.precision, created_at: ts.iso, items: parsedItems,
    });
    report.orders_sheet.imported++;
    if (amountState === 'exact') report.orders_sheet.exact_amount++; else report.orders_sheet.total_only_amount++;
    if (legacyUnparsed === 1) report.orders_sheet.legacy_unparsed_items++;
  }

  // Step 2: Parse customers sheet (fallback col I index 8 for UUID)
  const cMap = buildCustomerHeaderMap(snapshot.customers_rows[0] ?? []);
  if (cMap.name === undefined || cMap.phone === undefined || cMap.orderTime === undefined || cMap.items === undefined) {
    report.quarantined_orders.push({ sheet: 'customers', row: 1, reason: 'missing_required_customer_headers' });
  } else {
    const journals = snapshot.journals_by_uuid ?? {};
    const uuidCol = cMap.orderUuid ?? 8;

    for (let i = 1; i < snapshot.customers_rows.length; i++) {
      const rowNumber = i + 1;
      const rawRow = snapshot.customers_rows[i] ?? [];
      if (rawRow.every((c) => !String(c ?? '').trim())) { report.customers_sheet.skipped_blank++; continue; }

      const nameRaw = String(rawRow[cMap.name] ?? '').trim();
      const phoneRaw = String(rawRow[cMap.phone] ?? '').trim();
      const timeRaw = String(rawRow[cMap.orderTime] ?? '').trim();
      const itemsRaw = String(rawRow[cMap.items] ?? '').trim();
      const uuidRaw = String(rawRow[uuidCol] ?? '').trim().toLowerCase();
      const deliveryMethod = cMap.deliveryMethod !== undefined ? truncate(String(rawRow[cMap.deliveryMethod] ?? '').trim(), 30).value : '';
      const deliveryAddress = cMap.address !== undefined ? truncate(String(rawRow[cMap.address] ?? '').trim(), 400).value : '';
      const contactMethod = cMap.contactMethod !== undefined ? truncate(String(rawRow[cMap.contactMethod] ?? '').trim(), 50).value : '';
      const socialAccount = cMap.socialAccount !== undefined ? truncate(String(rawRow[cMap.socialAccount] ?? '').trim(), 100).value : '';
      const nameTr = truncate(nameRaw || BLANK_NAME_FALLBACK, 100);
      const phoneTr = truncate(phoneRaw || BLANK_PHONE_FALLBACK, 30);
      const normalizedPhone = tryNormalizePhoneIdentity(phoneRaw);
      const hasValidUuid = uuidSchema.safeParse(uuidRaw).success;

      if (hasValidUuid && step1UuidSet.has(uuidRaw)) { report.customers_sheet.skipped_overlaps_orders++; continue; }
      if (!timeRaw && !itemsRaw) {
        if (normalizedPhone) {
          trackCustomer({ normalized_phone: normalizedPhone, display_phone: phoneTr.value, latest_name: nameTr.value, contact_method: contactMethod, social_account: socialAccount, observed_at: null });
          report.customers_sheet.contact_only_customers++;
        }
        continue;
      }

      const ts = parseTimestamp(timeRaw);
      const looseItems = parseLooseItems(itemsRaw);
      if (!hasValidUuid && normalizedPhone && ts.valid) {
        const itemsHash = await canonicalItemsHash(looseItems.items);
        if (itemsHash) {
          const matchedOrders = step1Fingerprints.get(`${normalizedPhone}|${ts.iso.slice(0, 10)}|${itemsHash}`);
          if (matchedOrders) {
            if (report.suspected_duplicates.length < MAX_SAMPLE_ROWS) report.suspected_duplicates.push({ customer_row: rowNumber, order_rows: matchedOrders });
            continue;
          }
        }
      }

      const importKey = `${snapshotPrefix}customers:${rowNumber}`;
      const id = hasValidUuid ? uuidRaw : await deterministicUuid(importKey);
      if (existingKeys.has(importKey) || existingOrderIds.has(id)) { report.customers_sheet.skipped_already_imported++; continue; }

      const journal = hasValidUuid ? journals[uuidRaw] : undefined;
      const invProof = hasValidUuid ? inventoryMap.get(uuidRaw) : undefined;
      const resRow = hasValidUuid ? reservationMap.get(uuidRaw) : undefined;
      const opStatus = hasValidUuid ? opStatusMap.get(uuidRaw) : undefined;

      let status: PreparedOrder['status'] = 'legacy_status_unknown';
      let amountState: PreparedOrder['amount_state'] = 'unknown';
      let subtotalCents: number | null = null, shippingCents: number | null = null, totalCents: number | null = null;
      let parsedItems: ParsedItem[] = [], legacyUnparsed: 0 | 1 = 0;
      let createdAt = ts.iso, createdPrecision = ts.precision, dueDate: string | null = null;
      let paymentMethod = '', paymentStatus = '';
      const restoredFromJournal = Boolean(journal || invProof || resRow || opStatus);

      if (restoredFromJournal) {
        if (opStatus) status = opStatus;
        else if (invProof?.has_shipped) status = '已出貨';
        else if (invProof?.restored) status = '取消訂單';
        else if (journal?.formatted?.status && STATUS_MAP[journal.formatted.status]) status = STATUS_MAP[journal.formatted.status]!;
        if (journal?.created_at) {
          const jTs = parseTimestamp(journal.created_at);
          if (jTs.valid) { createdAt = jTs.iso; createdPrecision = jTs.precision; }
        }
        dueDate = parseIsoDate(journal?.data?.preferredDate ?? journal?.formatted?.preferred_date ?? '');
        paymentMethod = truncate((journal?.data?.paymentMethod ?? '').trim(), 50).value;
        paymentStatus = truncate((journal?.formatted?.payment_status ?? '').trim(), 32).value;

        const proof = invProof ?? (resRow ? proofFromReservation(resRow) : null);
        const jTotalRaw = journal?.data?.totalAmount ?? journal?.formatted?.total_amount;
        const jTotalCents = jTotalRaw !== undefined ? parseAmountCents(String(jTotalRaw)) : null;
        if (proof && Object.keys(proof.prices).length > 0) {
          try {
            const pItems = itemsFromProof(proof, false);
            const sub = pItems.reduce((s, x) => s + (x.unit_price_cents ?? 0) * x.quantity, 0);
            const ship = invProof ? cents(proof.shipping) : (jTotalCents !== null ? jTotalCents - sub : cents(journal?.data?.shipping ?? 0));
            if (pItems.length > 0 && ship >= 0 && (jTotalCents === null || sub + ship === jTotalCents)) {
              amountState = 'exact'; subtotalCents = sub; shippingCents = ship; totalCents = sub + ship; parsedItems = pItems;
            }
          } catch { /* fall through */ }
        }
        if (amountState === 'unknown' && jTotalCents !== null) { amountState = 'total_only'; totalCents = jTotalCents; }
      }

      if (parsedItems.length === 0) {
        if (!itemsRaw) report.customers_sheet.blank_items_no_lines++;
        else if (looseItems.ok && looseItems.items.length > 0) {
          parsedItems = looseItems.items.map((x) => ({
            product_id: null, product_name: truncate(x.product, 150).value, unit_price_cents: null, quantity: x.quantity, allocated_quantity: 0,
          }));
        } else legacyUnparsed = 1;
      }

      const rawMeta: Record<string, unknown> = {};
      if (!timeRaw) { rawMeta.order_time_blank = true; report.customers_sheet.blank_time_sentinel++; }
      if (!nameRaw || nameTr.truncated) rawMeta.raw_name = nameRaw;
      if (!phoneRaw || phoneTr.truncated) rawMeta.raw_phone = phoneRaw;

      if (normalizedPhone) {
        trackCustomer({ normalized_phone: normalizedPhone, display_phone: phoneTr.value, latest_name: nameTr.value, contact_method: contactMethod, social_account: socialAccount, observed_at: createdPrecision !== 'unknown' ? createdAt : null });
      } else report.unlinked_invalid_phone_orders++;

      preparedOrders.push({
        id, order_number: `LEG-C-${rowNumber}`, legacy_order_number: '', order_type: 'legacy_import', source: 'legacy_import',
        inventory_authority: 'none', lifecycle_state: 'archived', archived_at: importedAt, archived_by: actor, status,
        payment_method: paymentMethod, payment_status: paymentStatus, amount_state: amountState,
        subtotal_cents: subtotalCents, shipping_cents: shippingCents, adjustment_cents: 0, total_cents: totalCents,
        due_date: dueDate, legacy_due_date_raw: '', delivery_method: deliveryMethod, delivery_address: deliveryAddress,
        delivery_time: truncate((journal?.data?.deliveryTime ?? journal?.formatted?.preferred_time ?? '').trim(), 30).value,
        store_id: extractStoreCode(deliveryMethod, deliveryAddress), store_name: '', store_address: '',
        customer_name: nameTr.value, customer_phone: phoneTr.value, normalized_phone: normalizedPhone,
        contact_method: contactMethod, social_account: socialAccount, customer_note: '', admin_note: '',
        items_summary: truncate(itemsRaw, 10000).value, legacy_unparsed: legacyUnparsed,
        has_shipped: status === '已出貨' ? 1 : 0, stock_restored: invProof?.restored ? 1 : 0,
        legacy_import_key: importKey, legacy_raw_json: Object.keys(rawMeta).length ? JSON.stringify(rawMeta) : null,
        created_at_precision: createdPrecision, created_at: createdAt, items: parsedItems,
      });
      report.customers_sheet.imported_legacy_orders++;
      if (restoredFromJournal) report.customers_sheet.journal_restored++;
      if (status === 'legacy_status_unknown') report.customers_sheet.status_unknown++;
    }
  }

  report.customers_upserted = customersMap.size;
  if (report.quarantined_orders.length > 0) { report.blocked = true; return report; }
  if (!dryRun) await persistLegacyImport(db, Array.from(customersMap.values()), preparedOrders, snapshot.snapshot_id, actor, importedAt);
  return report;
}
