import { InputError } from './pricing.js';

export const searchKinds = Object.freeze({
  customers: 'Customers',
  properties: 'Properties',
  quotes: 'Quotes',
  bookings: 'Bookings',
  requests: 'Requests',
});

export function readSearch(params) {
  const query = (params.get('q') ?? '').trim();
  if (query.length > 80) throw new InputError('Use a search term no longer than eighty characters.');
  const kind = params.get('kind') ?? 'all';
  if (kind !== 'all' && !Object.hasOwn(searchKinds, kind)) throw new InputError('Choose a search category.');
  return { query, kind };
}

const queries = {
  customers: `
    SELECT c.id, c.name AS title, c.reference AS detail
    FROM customers c
    WHERE c.id = ? OR instr(lower(c.name || ' ' || c.reference), lower(?))
    ORDER BY c.name, c.id LIMIT 21`,
  properties: `
    SELECT l.id, l.customer_id, l.reference AS title, c.name AS detail, z.name AS extra
    FROM service_locations l JOIN customers c ON c.id = l.customer_id
    LEFT JOIN property_profiles p ON p.location_id = l.id LEFT JOIN service_zones z ON z.id = p.zone_id
    WHERE l.id = ? OR instr(lower(l.reference || ' ' || coalesce(z.name, '') || ' ' || c.name), lower(?))
    ORDER BY l.reference, l.id LIMIT 21`,
  quotes: `
    SELECT q.id, q.title, c.name AS detail, q.status AS extra
    FROM quotes q JOIN customers c ON c.id = q.customer_id
    WHERE q.id = ? OR instr(lower(q.title || ' ' || c.name), lower(?))
    ORDER BY q.id DESC LIMIT 21`,
  bookings: `
    SELECT b.id, q.title, (c.name || ' · ' || b.day) AS detail, b.job_state AS extra
    FROM dispatch_bookings b JOIN quotes q ON q.id = b.quote_id
    JOIN customers c ON c.id = q.customer_id
    WHERE b.id = ? OR instr(lower(q.title || ' ' || c.name || ' ' || b.day), lower(?))
    ORDER BY b.day DESC, b.id DESC LIMIT 21`,
  requests: `
    SELECT r.id, r.title, c.name AS detail, r.status AS extra
    FROM service_requests r JOIN customers c ON c.id = r.customer_id
    WHERE r.id = ? OR instr(lower(r.title || ' ' || c.name), lower(?))
    ORDER BY r.id DESC LIMIT 21`,
};

function link(kind, row) {
  return kind === 'properties' ? '/customers/' + row.customer_id + '#property-' + row.id
    : '/' + kind + '/' + row.id;
}

export function findRecords(db, { query, kind }) {
  if (!query) return [];
  const id = /^[1-9]\d{0,14}$/.test(query) ? Number(query) : null;
  return Object.entries(searchKinds).filter(([key]) => kind === 'all' || key === kind).map(([key, label]) => {
    const records = db.prepare(queries[key]).all(id, query);
    return { key, label, more: records.length > 20,
      records: records.slice(0, 20).map(row => ({ ...row, href: link(key, row) })) };
  });
}
