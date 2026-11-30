import { InputError } from './pricing.js';

export const activityKinds = Object.freeze({
  requests: 'Service requests',
  quotes: 'Quote revisions',
  bookings: 'Booking activity',
  invoices: 'Invoices',
});

const sources = {
  requests: `SELECT h.occurred_at AS at, r.id AS entity_id, h.id AS event_id,
      h.action AS label, r.title, h.actor
    FROM service_request_history h JOIN service_requests r ON r.id = h.request_id
    WHERE r.customer_id = ?`,
  quotes: `SELECT r.created_at AS at, q.id AS entity_id, r.number AS event_id,
      ('Revision ' || r.number || ' issued') AS label, q.title, NULL AS actor
    FROM revisions r JOIN quotes q ON q.id = r.quote_id WHERE q.customer_id = ?`,
  bookings: `SELECT e.occurred_at AS at, b.id AS entity_id, e.id AS event_id, e.kind AS label,
      q.title, NULL AS actor
    FROM booking_events e JOIN bookings b ON b.id = e.booking_id
    JOIN quotes q ON q.id = b.quote_id WHERE q.customer_id = ?`,
  invoices: `SELECT i.created_at AS at, i.id AS entity_id, i.id AS event_id,
      ('Issued ' || i.number) AS label, i.title, i.created_by AS actor
    FROM invoices i WHERE i.customer_id = ?`,
};

export function activityFilter(params) {
  const kind = params.get('kind') ?? 'all';
  if (kind !== 'all' && !Object.hasOwn(activityKinds, kind)) throw new InputError('Choose an activity category.');
  const rawPage = params.get('page') ?? '1';
  if (!/^[1-9]\d{0,3}$/.test(rawPage)) throw new InputError('Choose a valid activity page.');
  return { kind, page: Number(rawPage) };
}

const pageSize = 30;

export function findCustomerActivity(db, id, { kind, page }) {
  const tables = Object.entries(sources).filter(([key]) => kind === 'all' || key === kind);
  const union = tables.map(([key, source]) => `SELECT entries.*, '${key}' AS kind FROM (${source}) entries`)
    .join(' UNION ALL ');
  const rows = db.prepare(`SELECT * FROM (${union}) ORDER BY at DESC, kind, entity_id DESC, event_id DESC
    LIMIT ? OFFSET ?`).all(...tables.map(() => id), pageSize + 1, (page - 1) * pageSize);
  return { rows: rows.slice(0, pageSize), more: rows.length > pageSize };
}
