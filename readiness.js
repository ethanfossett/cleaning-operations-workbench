import { note } from './operations.js';
import { InputError } from './pricing.js';

export const readinessChecks = Object.freeze({
  access: 'Site access confirmed',
  scope: 'Scope and work areas reviewed',
  kit: 'Crew supplies and equipment ready',
  contact: 'Customer arrival window checked',
});

const statuses = ['ready', 'blocked', 'not_needed'];

export function openReadiness(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS booking_readiness (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      booking_id INTEGER NOT NULL REFERENCES bookings(id),
      booking_version INTEGER NOT NULL,
      checks TEXT NOT NULL CHECK(json_valid(checks)),
      notes TEXT NOT NULL,
      reviewed_by TEXT NOT NULL,
      reviewed_at TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS booking_readiness_by_job ON booking_readiness(booking_id, id);
  `);
  const insert = db.prepare(`INSERT INTO booking_readiness
    (booking_id, booking_version, checks, notes, reviewed_by, reviewed_at) VALUES (?, ?, ?, ?, ?, ?)`);
  const history = db.prepare('SELECT * FROM booking_readiness WHERE booking_id = ? ORDER BY id DESC LIMIT 30');

  return {
    history(booking) {
      return history.all(booking).map(row => ({ ...row, checks: JSON.parse(row.checks) }));
    },
    add(booking, fields, actor, now) {
      const checks = {};
      for (const [key, label] of Object.entries(readinessChecks)) {
        if (!statuses.includes(fields[key])) throw new InputError('Choose a result for “' + label + '”.');
        checks[key] = fields[key];
      }
      const notes = note(fields.notes ?? '', 1200);
      if (Object.values(checks).includes('blocked') && !notes) {
        throw new InputError('Add a note about what is blocked.');
      }
      insert.run(booking.id, booking.version, JSON.stringify(checks), notes, actor, now);
    },
  };
}
