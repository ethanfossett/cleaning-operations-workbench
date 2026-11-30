import { note } from './operations.js';
import { estimate, InputError, requiredText } from './pricing.js';
import { scheduleDate } from './scheduling.js';

export const requestStatuses = Object.freeze(['open', 'quoted', 'closed']);
export const requestSources = Object.freeze({
  phone: 'Phone', email: 'Email', referral: 'Referral', walk_in: 'Walk-in', other: 'Other',
});
export const requestLabels = Object.freeze({ open: 'Open', quoted: 'Quoted', closed: 'Closed' });

export function intakeFilters(params) {
  const status = params.get('status') ?? 'open';
  if (status !== 'all' && !requestStatuses.includes(status)) throw new InputError('Choose a request status.');
  return { status, query: (params.get('q') ?? '').trim().slice(0, 80) };
}

export function readIntake(fields) {
  const title = requiredText(fields.title, 'Request title');
  const source = fields.source ?? 'other';
  if (!Object.hasOwn(requestSources, source)) throw new InputError('Choose a request source.');
  const preferredDay = fields.preferredDay ? scheduleDate(fields.preferredDay) : null;
  const description = note(fields.description ?? '', 1000);
  // Reuse ordinary quote scope validation. Price is calculated when dispatch issues a draft.
  const scope = estimate(fields).scope;
  return { title, source, preferredDay, description, ...scope };
}

export function openIntake(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS service_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      location_id INTEGER NOT NULL REFERENCES service_locations(id),
      title TEXT NOT NULL,
      source TEXT NOT NULL CHECK(source IN ('phone','email','referral','walk_in','other')),
      preferred_day TEXT,
      description TEXT NOT NULL,
      service TEXT NOT NULL,
      square_feet INTEGER NOT NULL,
      bathrooms INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','quoted','closed')),
      quote_id INTEGER UNIQUE REFERENCES quotes(id),
      version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS service_request_status ON service_requests(status, id);
    CREATE TABLE IF NOT EXISTS service_request_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_id INTEGER NOT NULL REFERENCES service_requests(id),
      action TEXT NOT NULL,
      detail TEXT NOT NULL,
      actor TEXT,
      occurred_at TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS service_request_events ON service_request_history(request_id, id);
  `);
  const requestRows = `SELECT r.*, c.name AS customer_name, l.reference AS location_name
    FROM service_requests r
    JOIN customers c ON c.id = r.customer_id
    JOIN service_locations l ON l.id = r.location_id`;
  const one = db.prepare(requestRows + ' WHERE r.id = ?');
  const list = db.prepare(requestRows + `
    WHERE (? = 'all' OR r.status = ?)
      AND (? = '' OR instr(lower(r.title), lower(?)) > 0 OR instr(lower(c.name), lower(?)) > 0
         OR instr(lower(l.reference), lower(?)) > 0)
    ORDER BY r.preferred_day IS NULL, r.preferred_day, r.id DESC`);
  const customerRows = db.prepare(requestRows + ' WHERE r.customer_id = ? ORDER BY r.id DESC');
  const events = db.prepare('SELECT * FROM service_request_history WHERE request_id = ? ORDER BY id DESC');
  const record = db.prepare(`INSERT INTO service_request_history
    (request_id, action, detail, actor, occurred_at) VALUES (?, ?, ?, ?, ?)`);

  function event(id, action, detail, actor, now) {
    record.run(id, action, detail, actor ?? null, now);
  }

  return {
    get: id => one.get(id),
    list({ status, query }) {
      return list.all(status, status, query, query, query, query);
    },
    customerRows: id => customerRows.all(id),
    history: id => events.all(id),
    add(customerId, locationId, request, actor, now) {
      const id = Number(db.prepare(`INSERT INTO service_requests
        (customer_id, location_id, title, source, preferred_day, description, service, square_feet, bathrooms, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(customerId, locationId, request.title, request.source, request.preferredDay,
          request.description, request.service, request.squareFeet, request.bathrooms, now).lastInsertRowid);
      event(id, 'Request created', requestSources[request.source], actor, now);
      return id;
    },
    update(id, locationId, request, actor, now) {
      db.prepare(`UPDATE service_requests SET location_id = ?, title = ?, source = ?, preferred_day = ?,
        description = ?, service = ?, square_feet = ?, bathrooms = ?, version = version + 1 WHERE id = ?`)
        .run(locationId, request.title, request.source, request.preferredDay, request.description,
          request.service, request.squareFeet, request.bathrooms, id);
      event(id, 'Request edited', 'Scope or intake details updated.', actor, now);
    },
    close(id, reason, actor, now) {
      db.prepare("UPDATE service_requests SET status = 'closed', version = version + 1 WHERE id = ?").run(id);
      event(id, 'Request closed', reason, actor, now);
    },
    reopen(id, actor, now) {
      db.prepare("UPDATE service_requests SET status = 'open', version = version + 1 WHERE id = ?").run(id);
      event(id, 'Request reopened', '', actor, now);
    },
    linkQuote(id, quoteId, actor, now) {
      db.prepare(`UPDATE service_requests SET status = 'quoted', quote_id = ?,
        version = version + 1 WHERE id = ?`).run(quoteId, id);
      event(id, 'Draft quote created', '', actor, now);
    },
  };
}
