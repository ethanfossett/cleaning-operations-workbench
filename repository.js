import { findCustomerActivity } from './customer-activity.js';
import { openDayReviews } from './day-review.js';
import { findRecords } from './record-search.js';
import { openReadiness } from './readiness.js';
import { openHandoffs } from './handoffs.js';
import { openSiteAreas } from './site-areas.js';
import { openIntake, readIntake } from './intake.js';
import { openJobFiles } from './job-files.js';
import { openCatalog } from './catalog.js';
import { openTerritory } from './territory.js';
import { dayBoard } from './dispatch.js';
import { openAvailability } from './availability.js';
import { migrateProperties, openProperties } from './properties.js';
import { openPlanning } from './planning.js';
import { CLOSEOUT_CHECKS, migrateCloseouts } from './closeouts.js';
import { recurringSlots } from './recurrence.js';
import { customerFields, migrateOperations, note } from './operations.js';
import { DatabaseSync } from 'node:sqlite';
import {
  defaultRateProfile, estimate, InputError, MAX_RATE_CENTS, requiredText, validateRateProfile,
} from './pricing.js';

import { expirationFor, formatEastern, isExpired } from './expiration.js';
import {
  billableEstimate, invoiceNumber, migrateInvoices, migratePayments, PAYMENT_METHODS, paymentFields,
} from './invoices.js';
import { bookingSlot, scheduleDate } from './scheduling.js';

export class NotFound extends Error {}
export const INVOICE_STATUSES = Object.freeze(['all', 'unpaid', 'paid']);
export class Conflict extends Error {}

// `now` is the clock for every timestamp the repository records and for deciding expiration.
// Tests pass a controllable clock; the app uses the real time.
export function openRepository(file, { now = () => new Date() } = {}) {
  const clock = () => {
    const time = now();
    if (!(time instanceof Date) || Number.isNaN(time.getTime())) throw new TypeError('The clock must return a valid Date.');
    return time;
  };
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      reference TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS quotes (
      id INTEGER PRIMARY KEY,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','accepted','declined')),
      current_revision INTEGER NOT NULL DEFAULT 1
    ) STRICT;
    CREATE TABLE IF NOT EXISTS revisions (
      quote_id INTEGER NOT NULL REFERENCES quotes(id),
      number INTEGER NOT NULL,
      estimate TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (quote_id, number)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS decisions (
      quote_id INTEGER PRIMARY KEY REFERENCES quotes(id),
      revision INTEGER NOT NULL,
      outcome TEXT NOT NULL CHECK(outcome IN ('accepted','declined')),
      created_at TEXT NOT NULL,
      FOREIGN KEY (quote_id, revision) REFERENCES revisions(quote_id, number)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS bookings (
      id INTEGER PRIMARY KEY,
      quote_id INTEGER NOT NULL REFERENCES decisions(quote_id),
      day TEXT NOT NULL,
      start_minute INTEGER NOT NULL,
      end_minute INTEGER NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'scheduled' CHECK(status IN ('scheduled','cancelled')),
      CHECK(start_minute < end_minute)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS booking_calendar ON bookings(day, status, start_minute);
    CREATE INDEX IF NOT EXISTS quotes_customer ON quotes(customer_id);

    -- Versioned rate profiles. Amounts are whole cents with the same bounds as pricing.js.
    -- Rows are write-once: a version, once stored, can never be changed or removed.
    CREATE TABLE IF NOT EXISTS rate_profiles (
      id INTEGER PRIMARY KEY,
      version TEXT NOT NULL UNIQUE CHECK(length(version) BETWEEN 1 AND 40 AND trim(version) <> ''),
      bathroom_cents INTEGER NOT NULL CHECK(bathroom_cents BETWEEN 0 AND ${MAX_RATE_CENTS}),
      created_at TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS rate_profile_services (
      profile_id INTEGER NOT NULL REFERENCES rate_profiles(id),
      service TEXT NOT NULL CHECK(length(service) BETWEEN 1 AND 40),
      square_foot_cents INTEGER NOT NULL CHECK(square_foot_cents BETWEEN 0 AND ${MAX_RATE_CENTS}),
      minimum_cents INTEGER NOT NULL CHECK(minimum_cents BETWEEN 0 AND ${MAX_RATE_CENTS}),
      PRIMARY KEY (profile_id, service)
    ) STRICT;
    CREATE TRIGGER IF NOT EXISTS rate_profiles_no_update BEFORE UPDATE ON rate_profiles
      BEGIN SELECT RAISE(ABORT, 'Rate profiles are immutable.'); END;
    CREATE TRIGGER IF NOT EXISTS rate_profiles_no_delete BEFORE DELETE ON rate_profiles
      BEGIN SELECT RAISE(ABORT, 'Rate profiles are immutable.'); END;
    CREATE TRIGGER IF NOT EXISTS rate_profile_services_no_update BEFORE UPDATE ON rate_profile_services
      BEGIN SELECT RAISE(ABORT, 'Rate profiles are immutable.'); END;
    CREATE TRIGGER IF NOT EXISTS rate_profile_services_no_delete BEFORE DELETE ON rate_profile_services
      BEGIN SELECT RAISE(ABORT, 'Rate profiles are immutable.'); END;

    -- Which profile is active, kept apart from the profiles themselves. Append-only: the newest
    -- row is the active profile, so activating never edits pricing data and keeps a full history.
    CREATE TABLE IF NOT EXISTS rate_profile_activations (
      id INTEGER PRIMARY KEY,
      profile_id INTEGER NOT NULL REFERENCES rate_profiles(id),
      activated_at TEXT NOT NULL
    ) STRICT;
    CREATE TRIGGER IF NOT EXISTS rate_profile_activations_no_update BEFORE UPDATE ON rate_profile_activations
      BEGIN SELECT RAISE(ABORT, 'Rate profile activations are append-only.'); END;
    CREATE TRIGGER IF NOT EXISTS rate_profile_activations_no_delete BEFORE DELETE ON rate_profile_activations
      BEGIN SELECT RAISE(ABORT, 'Rate profile activations are append-only.'); END;

    -- When each revision stops being acceptable, saved with the revision in the same transaction.
    -- Revisions saved before this table existed have no row and never expire. Write-once.
    CREATE TABLE IF NOT EXISTS revision_expirations (
      quote_id INTEGER NOT NULL,
      number INTEGER NOT NULL,
      expires_at TEXT NOT NULL,
      PRIMARY KEY (quote_id, number),
      FOREIGN KEY (quote_id, number) REFERENCES revisions(quote_id, number)
    ) STRICT;
    CREATE TRIGGER IF NOT EXISTS revision_expirations_no_update BEFORE UPDATE ON revision_expirations
      BEGIN SELECT RAISE(ABORT, 'Revision expirations are immutable.'); END;
    CREATE TRIGGER IF NOT EXISTS revision_expirations_no_delete BEFORE DELETE ON revision_expirations
      BEGIN SELECT RAISE(ABORT, 'Revision expirations are immutable.'); END;
  `);

  migrateOperations(db);
  migrateProperties(db);
  const properties = openProperties(db, clock);
  const availability = openAvailability(db);
  const territory = openTerritory(db);
  const catalog = openCatalog(db);
  const jobFiles = openJobFiles(db);
  const intake = openIntake(db);
  const siteAreas = openSiteAreas(db);
  const handoffs = openHandoffs(db);
  const readiness = openReadiness(db);
  const dayReviews = openDayReviews(db);

  db.exec(`
    CREATE TABLE IF NOT EXISTS recurring_plans (
      id INTEGER PRIMARY KEY,
      quote_id INTEGER NOT NULL UNIQUE REFERENCES decisions(quote_id),
      crew_id INTEGER NOT NULL REFERENCES crews(id),
      cadence TEXT NOT NULL,
      first_day TEXT NOT NULL,
      start_time TEXT NOT NULL,
      duration INTEGER NOT NULL,
      paused INTEGER NOT NULL DEFAULT 0 CHECK(paused IN (0, 1))
    ) STRICT;
    CREATE TABLE IF NOT EXISTS recurring_visits (
      id INTEGER PRIMARY KEY,
      plan_id INTEGER NOT NULL REFERENCES recurring_plans(id),
      day TEXT NOT NULL,
      UNIQUE(plan_id, day)
    ) STRICT;
  `);
  transaction(() => {
    if (!db.prepare('PRAGMA table_info(bookings)').all().some(column => column.name === 'recurring_visit_id')) {
      db.exec('ALTER TABLE bookings ADD COLUMN recurring_visit_id INTEGER REFERENCES recurring_visits(id)');
    }
    db.exec(`
      DROP INDEX IF EXISTS one_active_booking;
      CREATE UNIQUE INDEX IF NOT EXISTS one_standalone_booking
        ON bookings(quote_id) WHERE status = 'scheduled' AND recurring_visit_id IS NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS one_booking_per_visit
        ON bookings(recurring_visit_id) WHERE recurring_visit_id IS NOT NULL;
    `);
  });
  migrateInvoices(db);
  migratePayments(db);
  migrateCloseouts(db);
  const planning = openPlanning(db);

  function transaction(action) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function insertProfile({ version, bathroomCents, services }) {
    const id = Number(db.prepare('INSERT INTO rate_profiles (version, bathroom_cents, created_at) VALUES (?, ?, ?)')
      .run(version, bathroomCents, clock().toISOString()).lastInsertRowid);
    const insert = db.prepare(`INSERT INTO rate_profile_services
      (profile_id, service, square_foot_cents, minimum_cents) VALUES (?, ?, ?, ?)`);
    for (const [service, rates] of Object.entries(services)) {
      insert.run(id, service, rates.squareFootCents, rates.minimumCents);
    }
    return id;
  }

  function recordActivation(profileId) {
    db.prepare('INSERT INTO rate_profile_activations (profile_id, activated_at) VALUES (?, ?)')
      .run(profileId, clock().toISOString());
  }

  // Stores the built-in default profile if its version is missing, and activates it if nothing has
  // ever been activated. Safe to repeat: existing rows are left untouched, and BEGIN IMMEDIATE
  // serializes concurrent first opens. A later activation is never reset on reopen.
  function initializeRateProfiles() {
    transaction(() => {
      const existing = db.prepare('SELECT id FROM rate_profiles WHERE version = ?').get(defaultRateProfile.version);
      const id = existing ? existing.id : insertProfile(defaultRateProfile);
      if (!db.prepare('SELECT 1 FROM rate_profile_activations LIMIT 1').get()) recordActivation(id);
    });
  }
  try {
    initializeRateProfiles();
  } catch (error) {
    db.close();
    throw error;
  }

  // Converts a rate_profiles row to the shape estimate() accepts, plus createdAt.
  function loadProfile(row) {
    const services = db.prepare(`SELECT * FROM rate_profile_services
      WHERE profile_id = ? ORDER BY rowid`).all(row.id);
    return {
      version: row.version,
      createdAt: row.created_at,
      bathroomCents: row.bathroom_cents,
      services: Object.fromEntries(services.map(item => [item.service, {
        squareFootCents: item.square_foot_cents, minimumCents: item.minimum_cents,
      }])),
    };
  }

  // Returns stored profiles, oldest first.
  function rateProfiles() {
    return db.prepare('SELECT * FROM rate_profiles ORDER BY id').all().map(loadProfile);
  }

  function findRateProfile(version) {
    const row = db.prepare('SELECT * FROM rate_profiles WHERE version = ?').get(version);
    if (!row) throw new NotFound('Rate profile not found.');
    return loadProfile(row);
  }

  function activeRow() {
    return db.prepare(`SELECT p.*, a.activated_at FROM rate_profile_activations a
      JOIN rate_profiles p ON p.id = a.profile_id ORDER BY a.id DESC LIMIT 1`).get();
  }

  function activeRateProfile() {
    const row = activeRow();
    return { ...loadProfile(row), activatedAt: row.activated_at };
  }

  function sameRates(stored, profile) {
    const names = Object.keys(stored.services);
    return stored.bathroomCents === profile.bathroomCents
      && names.length === Object.keys(profile.services).length
      && names.every(name => Object.hasOwn(profile.services, name)
        && stored.services[name].squareFootCents === profile.services[name].squareFootCents
        && stored.services[name].minimumCents === profile.services[name].minimumCents);
  }

  function expectedVersion(value) {
    if (typeof value !== 'string' || !value) {
      throw new InputError('The currently active version is required to activate a profile.');
    }
    return value;
  }

  // Must run inside a transaction. Re-activating the active profile is an idempotent no-op;
  // otherwise the caller's expected active version must still be current.
  function activateVersion(version, expectedActive) {
    const target = db.prepare('SELECT id FROM rate_profiles WHERE version = ?').get(version);
    if (!target) throw new NotFound('Rate profile not found.');
    const current = activeRow();
    if (current?.id === target.id) return;
    if (current?.version !== expectedActive) {
      throw new Conflict('The active rate profile has changed. Reload it before continuing.');
    }
    recordActivation(target.id);
  }

  function customer(id) {
    const record = db.prepare('SELECT c.*, d.access_notes, d.service_notes FROM customers c LEFT JOIN customer_details d ON d.customer_id = c.id WHERE c.id = ?').get(id);
    if (!record) throw new NotFound('Customer not found.');
    return record;
  }

  function locations(id) {
    return db.prepare(`SELECT l.*, p.zone_id, p.arrival_from, p.arrival_until, z.name AS zone_name, pin.column_number, pin.row_number
      FROM service_locations l LEFT JOIN property_profiles p ON p.location_id = l.id
      LEFT JOIN service_zones z ON z.id = p.zone_id
      LEFT JOIN property_pins pin ON pin.location_id = l.id
      WHERE l.customer_id = ? ORDER BY l.is_default DESC, l.id`).all(id);
  }

  function addLocation(id, fields, isDefault = 0) {
    const reference = requiredText(fields.reference, 'Site reference');
    return Number(db.prepare(`INSERT INTO service_locations
      (customer_id, reference, access_notes, service_notes, is_default) VALUES (?, ?, ?, ?, ?)`)
      .run(id, reference, note(fields.access ?? ''), note(fields.notes ?? ''), isDefault).lastInsertRowid);
  }

  function quoteSite(id, customerId) {
    return db.prepare(`SELECT l.*, p.arrival_from, p.arrival_until FROM quote_locations q
      JOIN service_locations l ON l.id = q.location_id
      LEFT JOIN property_profiles p ON p.location_id = l.id
      WHERE q.quote_id = ?`).get(id) ?? locations(customerId)[0] ?? customer(customerId);
  }

  function quote(id) {
    const record = db.prepare('SELECT * FROM quotes WHERE id = ?').get(id);
    if (!record) throw new NotFound('Quote not found.');
    // Expiration is derived, not a status: `expired` is computed from the stored timestamp and the clock.
    const time = clock();
    const revisions = db.prepare(`SELECT r.*, e.expires_at FROM revisions r
      LEFT JOIN revision_expirations e ON e.quote_id = r.quote_id AND e.number = r.number
      WHERE r.quote_id = ? ORDER BY r.number DESC`)
      .all(id).map(row => ({ ...row, estimate: JSON.parse(row.estimate), expired: isExpired(row.expires_at, time) }));
    const decision = db.prepare('SELECT * FROM decisions WHERE quote_id = ?').get(id);
    const bookings = db.prepare('SELECT * FROM dispatch_bookings WHERE quote_id = ? ORDER BY id DESC').all(id);
    return { ...record, revisions, decision, bookings, site: quoteSite(id, record.customer_id) };
  }

  function recordRevision(id, revision, snapshot) {
    const issuedAt = clock();
    db.prepare('INSERT INTO revisions VALUES (?, ?, ?, ?)')
      .run(id, revision, JSON.stringify(snapshot), issuedAt.toISOString());
    db.prepare('INSERT INTO revision_expirations VALUES (?, ?, ?)').run(id, revision, expirationFor(issuedAt));
  }

  function createDraft(customerId, fields) {
    const title = requiredText(fields.title, 'Job title');
    const snapshot = estimate(fields, activeRateProfile());
    customer(customerId);
    const id = Number(db.prepare('INSERT INTO quotes (customer_id, title) VALUES (?, ?)').run(customerId, title)
      .lastInsertRowid);
    const sites = locations(customerId);
    const site = fields.locationId == null ? sites[0] : sites.find(item => String(item.id) === String(fields.locationId));
    if (fields.locationId != null && !site) throw new InputError('Choose a location belonging to this customer.');
    if (site) db.prepare('INSERT INTO quote_locations VALUES (?, ?)').run(id, site.id);
    recordRevision(id, 1, snapshot);
    return id;
  }

  function serviceRequest(id) {
    const record = intake.get(id);
    if (!record) throw new NotFound('Service request not found.');
    return record;
  }

  function ownedLocation(customerId, rawId) {
    const match = locations(customerId).find(site => String(site.id) === String(rawId));
    if (!match) throw new InputError('Choose a location belonging to this customer.');
    return match.id;
  }

  function assertRequestVersion(record, expected, status) {
    if (record.version !== expected || record.status !== status) {
      throw new Conflict('This request has changed. Open the current request before making changes.');
    }
  }

  function currentDraft(id, expected) {
    const record = quote(id);
    if (record.status !== 'draft' || record.current_revision !== expected) {
      throw new Conflict('The quote has changed. Reload it before continuing.');
    }
    return record;
  }

  function booking(id) {
    const record = db.prepare(`SELECT b.*, coalesce(c.id, 1) AS crew_id, c.name AS crew_name
      FROM dispatch_bookings b LEFT JOIN booking_crews a ON a.booking_id = b.id
      JOIN crews c ON c.id = coalesce(a.crew_id, 1) WHERE b.id = ?`).get(id);
    if (!record) throw new NotFound('Booking not found.');
    return record;
  }

  function crew(value) {
    if (!/^[1-9]\d*$/.test(String(value))) throw new InputError('Choose a crew.');
    const row = db.prepare('SELECT * FROM crews WHERE id = ?').get(Number(value));
    if (!row) throw new InputError('Choose an existing crew.');
    return row;
  }

  function overlappingJob(slot, crewId, ignoreId = 0) {
    return db.prepare(`
      SELECT b.id FROM bookings b LEFT JOIN booking_crews a ON a.booking_id = b.id
      WHERE b.day = ? AND b.status = 'scheduled' AND coalesce(a.crew_id, 1) = ?
      AND b.start_minute < ? AND b.end_minute > ? AND b.id <> ?
    `).get(slot.date, crewId, slot.end, slot.start, ignoreId);
  }

  function requireAvailable(slot, crewId, ignoreId = 0) {
    const reason = availability.reason(crewId, slot);
    if (reason) throw new Conflict(reason);
    if (overlappingJob(slot, crewId, ignoreId)) {
      throw new Conflict('That time overlaps another scheduled job for this crew.');
    }
  }

  function event(id, kind, detail = '') {
    db.prepare('INSERT INTO booking_events (booking_id, kind, detail, occurred_at) VALUES (?, ?, ?, ?)')
      .run(id, kind, detail, now().toISOString());
  }

  function insertBooking(record, slot, assigned, startTime, visitId = null) {
    const id = record.id;
    const bookingId = Number(db.prepare(`
      INSERT INTO bookings (quote_id, day, start_minute, end_minute, recurring_visit_id) VALUES (?, ?, ?, ?, ?)
    `).run(id, slot.date, slot.start, slot.end, visitId).lastInsertRowid);
    db.prepare('INSERT INTO booking_crews VALUES (?, ?)').run(bookingId, assigned.id);
    const site = record.site;
    db.prepare('INSERT INTO booking_site_snapshots VALUES (?, ?, ?, ?)')
      .run(bookingId, site.reference, site.access_notes ?? '', site.service_notes ?? '');
    const scope = record.revisions.find(revision => revision.number === record.decision.revision)?.estimate.scope;
    catalog.copyToBooking(bookingId, scope?.service);
    siteAreas.copyToBooking(bookingId, site.id);
    event(bookingId, 'booked', slot.date + ' · ' + startTime + ' · ' + assigned.name);
    return bookingId;
  }

  function planForQuote(id) {
    return db.prepare('SELECT * FROM recurring_plans WHERE quote_id = ?').get(id);
  }

  function planFields(plan) {
    return { date: plan.first_day, start: plan.start_time, cadence: plan.cadence,
      duration: plan.duration, crewId: plan.crew_id };
  }

  function previewPlan(id, fields) {
    const record = quote(id);
    if (record.status !== 'accepted') throw new Conflict('Accept the quote before creating a plan.');
    const plan = planForQuote(id);
    const values = plan ? planFields(plan) : fields;
    const assigned = crew(values.crewId ?? 1);
    const slots = recurringSlots(values);
    const visits = slots.map(slot => {
      const visit = plan && db.prepare(`SELECT v.id, b.id AS booking_id, b.job_state
        FROM recurring_visits v LEFT JOIN dispatch_bookings b ON b.recurring_visit_id = v.id
        WHERE v.plan_id = ? AND v.day = ?`).get(plan.id, slot.date);
      return { ...slot, visit, conflict: !visit?.booking_id &&
        Boolean(availability.reason(assigned.id, slot) || overlappingJob(slot, assigned.id)) };
    });
    return { record, plan, values, assigned, visits };
  }

  // Every invoice read goes through this query, so an invoice shows the same details and payment
  // status in the register, customer history, booking page, and invoice page. An invoice is paid
  // once it has its single, full payment.
  const INVOICE_ROWS = `SELECT i.*, c.name AS current_customer_name,
      CASE WHEN p.id IS NULL THEN 'unpaid' ELSE 'paid' END AS status,
      p.amount_cents AS paid_cents, p.paid_on, p.method AS payment_method,
      p.recorded_by AS payment_recorded_by, p.recorded_at AS payment_recorded_at
    FROM invoices i JOIN customers c ON c.id = i.customer_id
    LEFT JOIN invoice_payments p ON p.invoice_id = i.id`;

  function invoice(id) {
    const record = db.prepare(INVOICE_ROWS + ' WHERE i.id = ?').get(id);
    if (!record) throw new NotFound('Invoice not found.');
    const lines = db.prepare('SELECT label, cents FROM invoice_lines WHERE invoice_id = ? ORDER BY position').all(id);
    return { ...record, lines };
  }

  // The invoice register. `query` matches part of an invoice number or customer name (as billed or
  // as now named), ignoring case; "INV-1" and "1" also find INV-000001. `status` is all, unpaid, or paid.
  function invoices({ query = '', status = 'all' } = {}) {
    if (!INVOICE_STATUSES.includes(status)) throw new InputError('Choose all, unpaid, or paid invoices.');
    const text = typeof query === 'string' ? query.trim().slice(0, 80).toLowerCase() : '';
    const number = /^(?:inv-?)?0*(\d{1,9})$/.exec(text)?.[1];
    return db.prepare(`SELECT * FROM (${INVOICE_ROWS})
      WHERE (? = '' OR instr(lower(number), ?) > 0 OR instr(lower(customer_name), ?) > 0
        OR instr(lower(current_customer_name), ?) > 0 OR id = ?)
      AND (? = 'all' OR status = ?) ORDER BY id DESC`)
      .all(text, text, text, text, number == null ? null : Number(number), status, status);
  }

  const jobStates = { scheduled: 'still scheduled', in_progress: 'still in progress', cancelled: 'cancelled' };

  // Bills a completed job at the price the customer accepted. Everything is checked and written in
  // one BEGIN IMMEDIATE transaction, and invoices.booking_id is UNIQUE, so a booking can never get a
  // second invoice. Repeating the request returns the existing invoice instead of creating another.
  function createInvoice(bookingId, actor) {
    return transaction(() => {
      const record = booking(bookingId);
      const existing = db.prepare('SELECT id FROM invoices WHERE booking_id = ?').get(bookingId);
      if (existing) return { id: existing.id, created: false };
      if (record.job_state !== 'completed') {
        throw new Conflict('Only completed jobs can be invoiced. This job is '
          + (jobStates[record.job_state] ?? 'not completed') + '.');
      }
      const decision = db.prepare('SELECT * FROM decisions WHERE quote_id = ?').get(record.quote_id);
      if (decision?.outcome !== 'accepted') throw new Conflict('This job has no accepted quote to invoice from.');
      const revision = db.prepare('SELECT estimate FROM revisions WHERE quote_id = ? AND number = ?')
        .get(record.quote_id, decision.revision);
      const billed = revision && billableEstimate(revision.estimate);
      if (!billed) {
        throw new Conflict('The accepted quote’s saved price is incomplete, so this job cannot be invoiced.');
      }
      const job = db.prepare('SELECT * FROM quotes WHERE id = ?').get(record.quote_id);
      const client = customer(job.customer_id);
      // The location saved with the booking. Older bookings without one use the quote's location now.
      const site = db.prepare('SELECT reference FROM booking_site_snapshots WHERE booking_id = ?').get(bookingId)
        ?? quoteSite(job.id, job.customer_id);
      const id = db.prepare('SELECT coalesce(max(id), 0) + 1 AS next FROM invoices').get().next;
      db.prepare(`INSERT INTO invoices (id, number, booking_id, quote_id, revision, customer_id, customer_name,
        site_reference, title, service_day, service, square_feet, bathrooms, rate_version, total_cents,
        created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, invoiceNumber(id), bookingId, job.id, decision.revision, client.id, client.name,
          site.reference, job.title, record.day, billed.scope.service, billed.scope.squareFeet,
          billed.scope.bathrooms, billed.rateVersion, billed.totalCents, clock().toISOString(), actor ?? null);
      const line = db.prepare('INSERT INTO invoice_lines VALUES (?, ?, ?, ?)');
      billed.lines.forEach((item, index) => line.run(id, index + 1, item.label, item.cents));
      return { id, created: true };
    });
  }

  // Records the full payment of an unpaid invoice. The paid check and the insert share one
  // BEGIN IMMEDIATE transaction and invoice_payments.invoice_id is UNIQUE, so an invoice is paid at
  // most once, however many pages or dispatchers submit. Repeating the exact same payment (for
  // example a double click) changes nothing; any other payment on a paid invoice is a conflict.
  function recordPayment(invoiceId, fields, recordedBy) {
    return transaction(() => {
      const record = invoice(invoiceId);
      if (record.status === 'paid') {
        if (record.paid_on === fields.paidOn?.trim?.() && record.payment_method === fields.method
          && record.payment_recorded_by === recordedBy) return { created: false };
        throw new Conflict(`${record.number} is already paid: ${PAYMENT_METHODS[record.payment_method]} on `
          + `${record.paid_on}, recorded by ${record.payment_recorded_by}. No second payment was recorded.`);
      }
      if (typeof recordedBy !== 'string' || !recordedBy.trim()) {
        throw new InputError('A signed-in dispatcher must record the payment.');
      }
      const { paidOn, method } = paymentFields(fields, clock());
      db.prepare(`INSERT INTO invoice_payments (invoice_id, amount_cents, paid_on, method, recorded_by, recorded_at)
        VALUES (?, ?, ?, ?, ?, ?)`).run(invoiceId, record.total_cents, paidOn, method, recordedBy, clock().toISOString());
      return { created: true };
    });
  }

  function latestCloseout(id) {
    return db.prepare('SELECT * FROM job_closeouts WHERE booking_id = ? ORDER BY id DESC LIMIT 1').get(id);
  }

  function checkCloseoutVersion(record, expected) {
    if (record.job_state !== 'in_progress' || record.version !== expected) {
      throw new Conflict('The job has changed. Reload it before continuing.');
    }
  }

  function submitCloseout(id, expected, account, fields) {
    const comments = note(fields.notes ?? '');
    if (!Object.keys(CLOSEOUT_CHECKS).every(key => fields[key] === 'yes')) {
      throw new InputError('Confirm all checklist items before submitting the closeout.');
    }
    transaction(() => {
      const record = booking(id);
      if (record.crew_id !== account.crew_id) throw new NotFound('Assignment not found.');
      checkCloseoutVersion(record, expected);
      const previous = latestCloseout(id);
      if (previous && previous.decision !== 'returned') {
        throw new Conflict('A closeout is already awaiting review.');
      }
      db.prepare('INSERT INTO job_closeouts (booking_id, submitted_by, submitted_at, notes) VALUES (?, ?, ?, ?)')
        .run(id, account.name, clock().toISOString(), comments);
      db.prepare('UPDATE bookings SET version = version + 1 WHERE id = ?').run(id);
    });
  }

  function reviewCloseout(id, expected, submissionId, decision, detail, actor) {
    if (!['approved', 'returned'].includes(decision)) throw new InputError('Choose a review decision.');
    const comments = note(detail ?? '');
    if (decision === 'returned' && !comments) throw new InputError('Enter a reason for sending this back.');
    transaction(() => {
      const record = booking(id);
      checkCloseoutVersion(record, expected);
      const submission = latestCloseout(id);
      if (!submission || submission.id !== submissionId || submission.decision) {
        throw new Conflict('This submission is no longer awaiting review.');
      }
      db.prepare('UPDATE job_closeouts SET decision = ?, reviewed_by = ?, reviewed_at = ?, review_notes = ? WHERE id = ?')
        .run(decision, actor, clock().toISOString(), comments, submissionId);
      db.prepare('UPDATE bookings SET version = version + 1 WHERE id = ?').run(id);
      if (decision === 'approved') event(id, 'completed', comments || 'Cleaner closeout approved.');
    });
  }

  function attentionJobs() {
    return db.prepare(`
      SELECT b.id, b.day, q.title,
        CASE WHEN b.job_state = 'completed' THEN 'Invoice needed'
             WHEN c.decision = 'returned' THEN 'Sent back to crew'
             ELSE 'Closeout awaiting review' END AS reason
      FROM dispatch_bookings b JOIN quotes q ON q.id = b.quote_id
      LEFT JOIN job_closeouts c ON c.id = (SELECT id FROM job_closeouts
        WHERE booking_id = b.id ORDER BY id DESC LIMIT 1)
      LEFT JOIN invoices i ON i.booking_id = b.id
      WHERE (b.job_state = 'completed' AND i.id IS NULL)
         OR (b.job_state = 'in_progress' AND c.id IS NOT NULL)
      ORDER BY b.day, b.start_minute, b.id
    `).all();
  }

  return {
    planning,
    submitCloseout,
    reviewCloseout,
    attentionJobs,
    closeoutHistory(id) {
      return db.prepare('SELECT * FROM job_closeouts WHERE booking_id = ? ORDER BY id DESC').all(id);
    },
    invoice,
    invoices,
    recordPayment,
    invoiceCount: () => db.prepare('SELECT count(*) AS count FROM invoices').get().count,
    customerInvoices(customerId) {
      return db.prepare(INVOICE_ROWS + ' WHERE i.customer_id = ? ORDER BY i.id DESC').all(customerId);
    },
    createInvoice,
    invoiceForBooking(bookingId) {
      return db.prepare(INVOICE_ROWS + ' WHERE i.booking_id = ?').get(bookingId);
    },
    planForQuote,
    previewPlan,
    pausePlan(id, paused) {
      const result = db.prepare('UPDATE recurring_plans SET paused = ? WHERE quote_id = ?').run(Number(paused), id);
      if (!result.changes) throw new NotFound('Recurring plan not found.');
    },
    confirmPlan(id, fields) {
      return transaction(() => {
        const preview = previewPlan(id, fields);
        const { record, plan, values, assigned, visits } = preview;
        if (plan && ['date', 'start', 'cadence', 'duration', 'crewId'].some(key =>
          String(fields[key]) !== String(values[key]))) {
          throw new Conflict('The plan already exists with different settings. Open it before confirming visits.');
        }
        if (plan?.paused) throw new Conflict('Resume this plan before confirming visits.');
        const planId = plan?.id ?? Number(db.prepare(`INSERT INTO recurring_plans
          (quote_id, crew_id, cadence, first_day, start_time, duration) VALUES (?, ?, ?, ?, ?, ?)`)
          .run(id, assigned.id, values.cadence, values.date, values.start, Number(values.duration)).lastInsertRowid);
        for (const slot of visits) {
          const visitId = slot.visit?.id ?? Number(db.prepare('INSERT INTO recurring_visits (plan_id, day) VALUES (?, ?)')
            .run(planId, slot.date).lastInsertRowid);
          if (!slot.visit?.booking_id && !slot.conflict) insertBooking(record, slot, assigned, values.start, visitId);
        }
      });
    },
    readiness(id) {
      const record = booking(id);
      const history = readiness.history(id);
      const contact = properties.contact(quote(record.quote_id).customer_id);
      return { booking: record, history, contact, site: db.prepare(
        'SELECT * FROM booking_site_snapshots WHERE booking_id = ?').get(id) };
    },
    saveReadiness(id, version, fields, actor) {
      return transaction(() => {
        const record = booking(id);
        if (record.job_state !== 'scheduled' || record.version !== version) {
          throw new Conflict('This booking has changed. Refresh it before recording a readiness check.');
        }
        readiness.add(record, fields, actor, clock().toISOString());
      });
    },
    handoffInbox: handoffs.inbox,
    handoffBoard(id, account) {
      const record = booking(id);
      if (account.role === 'cleaner' && (account.crew_id !== record.crew_id || record.job_state === 'cancelled')) {
        throw new NotFound('Assignment not found.');
      }
      const rows = handoffs.history(id);
      return { booking: record, title: quote(record.quote_id).title,
        items: account.role === 'cleaner' ? rows.filter(item => item.crew_id === account.crew_id) : rows };
    },
    changeHandoff(id, fields, account) {
      return transaction(() => {
        const record = booking(id);
        if (account.role === 'cleaner' && (record.crew_id !== account.crew_id || record.job_state === 'cancelled')) {
          throw new NotFound('Assignment not found.');
        }
        if (fields.action === 'add') {
          if (['completed', 'cancelled'].includes(record.job_state)) throw new Conflict('The job is closed.');
          if (record.version !== Number(fields.bookingVersion)) throw new Conflict('The assignment has changed. Reload the page.');
          return handoffs.add(record, account, fields, clock().toISOString());
        }
        if (fields.action !== 'close') throw new InputError('Choose a handoff action.');
        const item = handoffs.find(id, Number(fields.id));
        if (!item || (account.role === 'cleaner' && item.crew_id !== account.crew_id)) {
          throw new NotFound('Handoff not found.');
        }
        if (item.version !== Number(fields.version) || item.closed_at) {
          throw new Conflict('This handoff was already resolved. Reload the page.');
        }
        if (account.role === 'cleaner' && item.from_role === 'cleaner') {
          throw new Conflict('Dispatch needs to resolve this handoff.');
        }
        handoffs.close(item, account, fields, clock().toISOString());
      });
    },
    jobFiles(id) {
      booking(id);
      return jobFiles.list(id);
    },
    getJobFile(id, fileId) {
      const file = jobFiles.get(id, fileId);
      if (!file) throw new NotFound('Job file not found.');
      return file;
    },
    addJobFile(id, fields, actor) {
      return transaction(() => {
        booking(id);
        return jobFiles.add(id, fields, actor, clock().toISOString());
      });
    },
    removeJobFile(id, fileId, actor) {
      return transaction(() => {
        if (!jobFiles.remove(id, fileId, actor, clock().toISOString())) throw new NotFound('Job file not found.');
      });
    },
    servicePreparations: catalog.list,
    bookingPreparation: catalog.booking,
    saveServicePreparation(service, fields, actor) {
      return transaction(() => catalog.save(service, fields, actor, clock().toISOString()));
    },
    customerActivity(id, filter) {
      return { customer: customer(id), ...findCustomerActivity(db, id, filter) };
    },
    cleanerAssignment(id, account) {
      const record = booking(id);
      if (account.role !== 'cleaner' || account.crew_id !== record.crew_id || record.job_state === 'cancelled') {
        throw new NotFound('Assignment not found.');
      }
      const site = db.prepare('SELECT reference, access_notes, service_notes FROM booking_site_snapshots WHERE booking_id = ?')
        .get(id);
      const events = db.prepare('SELECT kind, occurred_at FROM booking_events WHERE booking_id = ? ORDER BY id DESC')
        .all(id);
      return {
        id, day: record.day, start: record.start_minute, end: record.end_minute,
        title: quote(record.quote_id).title, crew: record.crew_name, state: record.job_state,
        site, events, preparation: catalog.booking(id), areas: siteAreas.fromBooking(id),
        handoffs: handoffs.history(id).filter(item => item.crew_id === account.crew_id && !item.closed_at).length,
        acknowledgment: db.prepare(`SELECT acknowledged_at FROM crew_acknowledgments
          WHERE booking_id = ? AND booking_version = ? AND crew_id = ?`).get(id, record.version, record.crew_id),
      };
    },
    searchRecords(filters) {
      return findRecords(db, filters);
    },
    reviewSummary(day) {
      return dayReviews.summary(dayBoard(db, availability, day));
    },
    dispatchReview(day, id) {
      const review = dayReviews.review(scheduleDate(day), id);
      if (!review) throw new NotFound('Dispatch review not found.');
      return review;
    },
    recordDispatchReview(day, fields, actor) {
      return transaction(() => {
        const id = dayReviews.record(dayBoard(db, availability, day), fields, actor, clock().toISOString());
        if (id == null) throw new Conflict('The dispatch day changed while you reviewed it. Check the updated day and try again.');
        return id;
      });
    },
    dayBoard(day) {
      return dayBoard(db, availability, day);
    },
    crewCalendar(id, day) {
      const assigned = crew(id);
      const date = scheduleDate(day);
      const jobs = this.schedule(date).filter(job => job.crew_id === assigned.id);
      return {
        crew: assigned, date, week: availability.week(assigned.id),
        day: availability.day(assigned.id, date),
        history: availability.history(assigned.id, date),
        openings: availability.openings(assigned.id, date, jobs),
        jobs: jobs.map(job => ({
          ...job,
          risk: job.job_state === 'scheduled' ? availability.reason(assigned.id, {
            date, start: job.start_minute, end: job.end_minute,
          }) : null,
        })),
      };
    },
    changeCrewCalendar(id, fields, actor) {
      const date = scheduleDate(fields.day);
      return transaction(() => {
        const { id: crewId } = crew(id);
        let label;
        let detail;
        let changeDate = date;
        switch (fields.action) {
          case 'hours':
            label = 'Weekly hours updated';
            detail = availability.saveHours(crewId, fields);
            changeDate = null;
            break;
          case 'time-off':
            label = 'Time off added';
            detail = availability.addTimeOff(crewId, fields);
            break;
          case 'remove-time-off':
            label = 'Time off removed';
            detail = availability.removeTimeOff(crewId, Number(fields.block), date);
            break;
          case 'date-hours':
            label = 'Date override saved';
            detail = availability.dateOverride(crewId, fields);
            break;
          case 'remove-date-hours':
            label = 'Date override removed';
            detail = availability.removeOverride(crewId, date);
            break;
          default:
            throw new InputError('Choose a calendar action.');
        }
        availability.recordChange(crewId, changeDate, label, detail, actor, clock().toISOString());
      });
    },
    saveCrewHours(id, fields) {
      return transaction(() => availability.saveHours(crew(id).id, fields));
    },
    addCrewTimeOff(id, fields) {
      return transaction(() => availability.addTimeOff(crew(id).id, fields));
    },
    removeCrewTimeOff(id, block, day) {
      return transaction(() => availability.removeTimeOff(crew(id).id, block, day));
    },
    crews() {
      return db.prepare('SELECT * FROM crews ORDER BY id').all();
    },
    addCrew(fields) {
      const name = requiredText(fields.name, 'Crew name');
      return transaction(() => {
        if (db.prepare('SELECT id FROM crews WHERE name = ?').get(name)) {
          throw new Conflict('A crew with that name already exists.');
        }
        db.prepare('INSERT INTO crews (name) VALUES (?)').run(name);
      });
    },
    booking,
    acknowledgment(record) {
      return db.prepare(`SELECT acknowledged_at FROM crew_acknowledgments
        WHERE booking_id = ? AND booking_version = ? AND crew_id = ?`)
        .get(record.id, record.version, record.crew_id);
    },
    cleanerJobs(crewId, day) {
      crew(crewId);
      return db.prepare(`
        SELECT b.id, b.version, b.start_minute, b.end_minute, q.title, s.reference, s.access_notes, s.service_notes, a.acknowledged_at, b.job_state,
          c.id AS closeout_id, c.decision, c.review_notes
        FROM dispatch_bookings b JOIN booking_crews bc ON bc.booking_id = b.id
        JOIN quotes q ON q.id = b.quote_id
        LEFT JOIN booking_site_snapshots s ON s.booking_id = b.id
        LEFT JOIN crew_acknowledgments a ON a.booking_id = b.id
          AND a.booking_version = b.version AND a.crew_id = bc.crew_id
        LEFT JOIN job_closeouts c ON c.id = (SELECT id FROM job_closeouts
          WHERE booking_id = b.id ORDER BY id DESC LIMIT 1)
        WHERE b.day = ? AND bc.crew_id = ? AND b.job_state IN ('scheduled', 'in_progress', 'completed')
        ORDER BY b.start_minute, b.id`).all(scheduleDate(day), crewId)
          .map(job => ({ ...job, preparation: catalog.booking(job.id), areas: siteAreas.fromBooking(job.id) }));
    },
    acknowledgeJob(crewId, id, expected) {
      transaction(() => {
        crew(crewId);
        const record = booking(id);
        if (record.crew_id !== crewId || record.version !== expected || record.job_state !== 'scheduled') {
          throw new Conflict('This assignment changed. Reload your crew schedule.');
        }
        db.prepare(`INSERT INTO crew_acknowledgments VALUES (?, ?, ?, ?)
          ON CONFLICT(booking_id, booking_version) DO NOTHING`)
          .run(id, expected, crewId, clock().toISOString());
      });
    },
    zones: properties.zones,
    mapPins: territory.pins,
    travelTimes: territory.travelTimes,
    saveTravelTime(fields) {
      return transaction(() => territory.saveTravel(fields));
    },
    setLocationPin(customerId, id, fields) {
      return transaction(() => {
        if (!locations(customerId).some(site => site.id === id)) throw new NotFound('Service location not found.');
        territory.savePin(id, fields);
      });
    },
    addZone(fields) {
      return transaction(() => properties.addZone(fields));
    },
    customerContact(id) {
      customer(id);
      return properties.contact(id);
    },
    updateContact(id, fields) {
      return transaction(() => {
        customer(id);
        properties.saveContact(id, fields);
      });
    },
    locations,
    serviceLocation(customerId, id) {
      const site = locations(customerId).find(item => item.id === id);
      if (!site) throw new NotFound('Service location not found.');
      return site;
    },
    locationAreas(customerId, id) {
      return siteAreas.rows(ownedLocation(customerId, id));
    },
    addLocationArea(customerId, id, fields) {
      return transaction(() => siteAreas.add(ownedLocation(customerId, id), fields));
    },
    changeLocationArea(customerId, id, areaId, expected, action, fields) {
      return transaction(() => {
        const area = siteAreas.find(ownedLocation(customerId, id), areaId);
        if (!area) throw new NotFound('Work area not found.');
        if (area.version !== expected) throw new Conflict('This work area has changed. Reload the page.');
        if (action === 'edit') siteAreas.edit(area, fields);
        else if (action === 'archive') siteAreas.archive(area, true);
        else if (action === 'restore') siteAreas.archive(area, false);
        else throw new InputError('Choose a work area action.');
      });
    },
    bookingAreas: siteAreas.fromBooking,
    locationHistory(id, locationId) {
      if (!locations(id).some(item => item.id === locationId)) throw new NotFound('Service location not found.');
      return properties.history(locationId);
    },
    addLocation(id, fields, actor) {
      return transaction(() => {
        customer(id);
        const locationId = addLocation(id, fields);
        properties.saveProfile(locationId, fields, actor);
        return locationId;
      });
    },
    editLocation(id, locationId, fields, actor) {
      const reference = requiredText(fields.reference, 'Site reference');
      const access = note(fields.access ?? '');
      const notes = note(fields.notes ?? '');
      transaction(() => {
        const location = locations(id).find(item => item.id === locationId);
        if (!location) throw new NotFound('Service location not found.');
        db.prepare('UPDATE service_locations SET reference = ?, access_notes = ?, service_notes = ? WHERE id = ?')
          .run(reference, access, notes, locationId);
        if (['zoneId', 'arrivalFrom', 'arrivalUntil'].some(key => Object.hasOwn(fields, key))) {
          properties.saveProfile(locationId, fields, actor);
        }
        if (location.is_default) {
          db.prepare('UPDATE customers SET reference = ? WHERE id = ?').run(reference, id);
          db.prepare(`INSERT INTO customer_details VALUES (?, ?, ?) ON CONFLICT(customer_id)
            DO UPDATE SET access_notes = excluded.access_notes, service_notes = excluded.service_notes`)
            .run(id, access, notes);
        }
      });
    },
    bookingSite(id) {
      return db.prepare('SELECT * FROM booking_site_snapshots WHERE booking_id = ?').get(id);
    },
    interruptJob(id, expected, reason) {
      const detail = note(reason);
      if (!detail) throw new InputError('Enter a reason for stopping the job.');
      transaction(() => {
        const record = booking(id);
        if (record.job_state !== 'in_progress' || record.version !== expected) {
          throw new Conflict('The job has changed. Reload it before continuing.');
        }
        db.prepare("UPDATE bookings SET status = 'cancelled', version = version + 1 WHERE id = ?").run(id);
        event(id, 'cancelled', 'Stopped before completion: ' + detail);
      });
    },
    history(id) {
      return db.prepare('SELECT * FROM booking_events WHERE booking_id = ? ORDER BY id DESC').all(id);
    },
    advanceJob(id, expected, action, detail) {
      const comments = action === 'complete' ? note(detail) : '';
      transaction(() => {
        const record = booking(id);
        const required = action === 'start' ? 'scheduled' : 'in_progress';
        if (record.job_state !== required || record.version !== expected) {
          throw new Conflict('The job has changed. Reload it before continuing.');
        }
        if (action === 'complete' && latestCloseout(id)) {
          throw new Conflict('Review the submitted closeout to complete this job.');
        }
        db.prepare('UPDATE bookings SET version = version + 1 WHERE id = ?').run(id);
        event(id, action === 'start' ? 'started' : 'completed', comments);
      });
    },
    updateCustomer(id, fields) {
      const details = customerFields(fields);
      transaction(() => {
        customer(id);
        db.prepare('UPDATE customers SET name = ?, reference = ? WHERE id = ?')
          .run(details.name, details.reference, id);
        db.prepare(`INSERT INTO customer_details VALUES (?, ?, ?)
          ON CONFLICT(customer_id) DO UPDATE SET access_notes = excluded.access_notes,
            service_notes = excluded.service_notes`).run(id, details.access, details.notes);
        db.prepare(`UPDATE service_locations SET reference = ?, access_notes = ?, service_notes = ?
          WHERE customer_id = ? AND is_default = 1`).run(details.reference, details.access, details.notes, id);
      });
    },
    customerBookings(id) {
      return db.prepare(`SELECT b.*, q.title, i.id AS invoice_id, i.number AS invoice_number, i.status AS invoice_status
        FROM dispatch_bookings b JOIN quotes q ON b.quote_id = q.id LEFT JOIN (${INVOICE_ROWS}) i ON i.booking_id = b.id
        WHERE q.customer_id = ? ORDER BY day DESC, start_minute DESC`).all(id);
    },
    listQuotes({ draftsOnly = false } = {}) {
      return db.prepare(`SELECT q.id, q.title, q.status, c.name, e.expires_at
        FROM quotes q JOIN customers c ON c.id = q.customer_id
        LEFT JOIN revision_expirations e ON e.quote_id = q.id AND e.number = q.current_revision
        WHERE (? = 0 OR q.status = 'draft') ORDER BY q.id DESC`).all(Number(draftsOnly));
    },
    overdueJobs(day) {
      return db.prepare(`SELECT b.*, q.title, c.name FROM dispatch_bookings b
        JOIN quotes q ON q.id = b.quote_id JOIN customers c ON c.id = q.customer_id
        WHERE b.day < ? AND b.job_state IN ('scheduled', 'in_progress')
        ORDER BY b.day DESC, b.start_minute`).all(day);
    },
    schedule(date) {
      return db.prepare(`
        SELECT b.*, q.title, c.name, crew.id AS crew_id, crew.name AS crew_name
        FROM dispatch_bookings b
        JOIN quotes q ON q.id = b.quote_id JOIN customers c ON c.id = q.customer_id
        LEFT JOIN booking_crews a ON a.booking_id = b.id
        JOIN crews crew ON crew.id = coalesce(a.crew_id, 1)
        WHERE b.day = ? ORDER BY b.start_minute, b.id
      `).all(scheduleDate(date));
    },
    scheduleQuote(id, fields) {
      const slot = bookingSlot(fields);
      return transaction(() => {
        const record = quote(id);
        if (record.status !== 'accepted') throw new Conflict('Accept the quote before booking.');
        const assigned = crew(fields.crewId ?? 1);
        const existing = record.bookings.find(item => item.status === 'scheduled' && item.recurring_visit_id == null);
        if (existing) {
          if (existing.job_state === 'scheduled' && existing.day === slot.date && existing.start_minute === slot.start
            && existing.end_minute === slot.end && booking(existing.id).crew_id === assigned.id) return existing.id;
          throw new Conflict('This quote already has an active booking.');
        }
        requireAvailable(slot, assigned.id);
        return insertBooking(record, slot, assigned, fields.start);
      });
    },
    changeBooking(id, expected, fields, cancel, actor) {
      const slot = cancel ? null : bookingSlot(fields);
      return transaction(() => {
        const record = booking(id);
        if (record.version !== expected || record.job_state !== 'scheduled') {
          throw new Conflict('The booking has changed. Reload it before continuing.');
        }
        let detail = record.day;
        if (cancel) {
          db.prepare("UPDATE bookings SET status = 'cancelled', version = version + 1 WHERE id = ?").run(id);
        } else {
          const assigned = crew(fields.crewId ?? record.crew_id);
          requireAvailable(slot, assigned.id, id);
          db.prepare(`INSERT INTO booking_crews VALUES (?, ?)
            ON CONFLICT(booking_id) DO UPDATE SET crew_id = excluded.crew_id`).run(id, assigned.id);
          detail = record.day + ' · ' + record.crew_name + ' → ' + slot.date + ' · ' + fields.start + ' · ' + assigned.name;
          db.prepare(`
            UPDATE bookings SET day = ?, start_minute = ?, end_minute = ?, version = version + 1 WHERE id = ?
          `).run(slot.date, slot.start, slot.end, id);
        }
        event(id, cancel ? 'cancelled' : 'rescheduled', actor ? detail + ' · By ' + actor : detail);
      });
    },
    close: () => db.close(),
    rateProfiles,
    findRateProfile,
    activeRateProfile,
    // Publishes a new immutable profile, optionally activating it in the same transaction. Repeating
    // an identical publish is a no-op; reusing a version with different rates is a conflict.
    publishRateProfile(input, { activate = false, expectedActive } = {}) {
      const profile = validateRateProfile(input);
      if (activate) expectedVersion(expectedActive);
      return transaction(() => {
        const existing = db.prepare('SELECT * FROM rate_profiles WHERE version = ?').get(profile.version);
        if (!existing) insertProfile(profile);
        else if (!sameRates(loadProfile(existing), profile)) {
          throw new Conflict('Version ' + profile.version + ' is already published with different rates.');
        }
        if (activate) activateVersion(profile.version, expectedActive);
        return profile.version;
      });
    },
    activateRateProfile(version, expectedActive) {
      if (typeof version !== 'string' || !version) throw new InputError('Choose a published version.');
      expectedVersion(expectedActive);
      transaction(() => activateVersion(version, expectedActive));
    },
    customer,
    quote,
    customers(query = '') {
      return db.prepare(`
        SELECT c.*, COUNT(q.id) AS quote_count
        FROM customers c LEFT JOIN quotes q ON q.customer_id = c.id
        WHERE instr(lower(c.name || ' ' || c.reference), lower(?)) > 0
        GROUP BY c.id ORDER BY c.name, c.id
      `).all(query);
    },
    customerQuotes(id) {
      return db.prepare('SELECT * FROM quotes WHERE customer_id = ? ORDER BY id DESC').all(id);
    },
    addCustomer(fields) {
      const name = requiredText(fields.name, 'Name');
      const reference = requiredText(fields.reference, 'Site reference');
      return transaction(() => {
        const id = Number(db.prepare('INSERT INTO customers (name, reference) VALUES (?, ?)')
          .run(name, reference).lastInsertRowid);
        addLocation(id, { reference }, 1);
        return id;
      });
    },
    // New quotes and revisions are priced with the active profile. Reading it, pricing, and saving
    // happen in one BEGIN IMMEDIATE transaction, so an activation cannot land in between.
    // Scope errors are still reported before a missing customer or a stale revision.
    addQuote(customerId, fields) {
      requiredText(fields.title, 'Job title');
      return transaction(() => createDraft(customerId, fields));
    },
    serviceRequest,
    serviceRequests: intake.list,
    customerRequests: intake.customerRows,
    requestHistory: intake.history,
    addServiceRequest(customerId, fields, actor) {
      const details = readIntake(fields);
      return transaction(() => {
        const locationId = ownedLocation(customerId, fields.locationId);
        return intake.add(customerId, locationId, details, actor, clock().toISOString());
      });
    },
    updateServiceRequest(id, expected, fields, actor) {
      return transaction(() => {
        const record = serviceRequest(id);
        assertRequestVersion(record, expected, 'open');
        const details = readIntake(fields);
        intake.update(id, ownedLocation(record.customer_id, fields.locationId), details, actor, clock().toISOString());
      });
    },
    closeServiceRequest(id, expected, reason, actor) {
      const detail = note(reason ?? '');
      if (!detail) throw new InputError('Enter a reason for closing this request.');
      return transaction(() => {
        assertRequestVersion(serviceRequest(id), expected, 'open');
        intake.close(id, detail, actor, clock().toISOString());
      });
    },
    reopenServiceRequest(id, expected, actor) {
      return transaction(() => {
        assertRequestVersion(serviceRequest(id), expected, 'closed');
        intake.reopen(id, actor, clock().toISOString());
      });
    },
    quoteServiceRequest(id, expected, actor) {
      return transaction(() => {
        const record = serviceRequest(id);
        if (record.quote_id != null) return record.quote_id;
        assertRequestVersion(record, expected, 'open');
        const quoteId = createDraft(record.customer_id, {
          title: record.title, locationId: record.location_id, service: record.service,
          squareFeet: record.square_feet, bathrooms: record.bathrooms,
        });
        intake.linkQuote(id, quoteId, actor, clock().toISOString());
        return quoteId;
      });
    },
    revise(id, expected, fields) {
      return transaction(() => {
        const snapshot = estimate(fields, activeRateProfile());
        const next = currentDraft(id, expected).current_revision + 1;
        recordRevision(id, next, snapshot);
        db.prepare('UPDATE quotes SET current_revision = ? WHERE id = ?').run(next, id);
      });
    },
    decide(id, expected, outcome) {
      if (outcome !== 'accepted' && outcome !== 'declined') throw new InputError('Invalid outcome.');
      return transaction(() => {
        const existing = quote(id);
        if (existing.decision?.revision === expected && existing.decision.outcome === outcome) return;
        currentDraft(id, expected);
        // Checked after the idempotency and stale-revision checks, so those behave exactly as before.
        const revision = existing.revisions.find(item => item.number === expected);
        if (outcome === 'accepted' && revision.expired) {
          throw new Conflict(`Revision ${expected} expired after ${formatEastern(revision.expires_at)} and can no `
            + 'longer be accepted. Decline it, or revise the quote to issue a fresh one at the current rates.');
        }
        db.prepare('INSERT INTO decisions VALUES (?, ?, ?, ?)')
          .run(id, expected, outcome, clock().toISOString());
        db.prepare('UPDATE quotes SET status = ? WHERE id = ?').run(outcome, id);
      });
    },
  };
}
