import { note } from './operations.js';
import { InputError, requiredText } from './pricing.js';

export const handoffKinds = Object.freeze({
  instruction: 'Instruction',
  question: 'Question',
  observation: 'Site observation',
});

export function openHandoffs(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS booking_handoffs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      booking_id INTEGER NOT NULL REFERENCES bookings(id),
      crew_id INTEGER NOT NULL REFERENCES crews(id),
      kind TEXT NOT NULL,
      subject TEXT NOT NULL,
      detail TEXT NOT NULL,
      from_role TEXT NOT NULL CHECK(from_role IN ('dispatcher','cleaner')),
      opened_by TEXT NOT NULL,
      opened_at TEXT NOT NULL,
      closed_by TEXT,
      closed_at TEXT,
      reply TEXT,
      version INTEGER NOT NULL DEFAULT 1
    ) STRICT;
    CREATE INDEX IF NOT EXISTS handoff_booking ON booking_handoffs(booking_id, id);
    CREATE INDEX IF NOT EXISTS handoff_inbox ON booking_handoffs(closed_at, opened_at);
  `);
  const addRow = db.prepare(`INSERT INTO booking_handoffs
    (booking_id, crew_id, kind, subject, detail, from_role, opened_by, opened_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  const closeRow = db.prepare(`UPDATE booking_handoffs
    SET reply = ?, closed_by = ?, closed_at = ?, version = version + 1 WHERE id = ?`);
  const history = db.prepare('SELECT * FROM booking_handoffs WHERE booking_id = ? ORDER BY closed_at IS NOT NULL, id DESC');

  return {
    history: booking => history.all(booking),
    find: (booking, id) => db.prepare('SELECT * FROM booking_handoffs WHERE booking_id = ? AND id = ?').get(booking, id),
    add(booking, account, fields, at) {
      const subject = requiredText(fields.subject, 'Handoff subject');
      const detail = note(fields.detail ?? '', 1200);
      if (!detail) throw new InputError('Enter the handoff details.');
      const kind = fields.kind ?? 'observation';
      if (!Object.hasOwn(handoffKinds, kind)) throw new InputError('Choose a handoff type.');
      return Number(addRow.run(booking.id, booking.crew_id, kind, subject, detail,
        account.role, account.name, at).lastInsertRowid);
    },
    close(item, account, fields, at) {
      const reply = note(fields.reply ?? '', 1200);
      if (!reply) throw new InputError('Enter a response before resolving this handoff.');
      closeRow.run(reply, account.name, at, item.id);
    },
    inbox({ direction, status, query }) {
      return db.prepare(`SELECT h.*, b.day, b.job_state, q.title AS job_title, crew.name AS crew_name,
        coalesce(a.crew_id, 1) AS assigned_crew
        FROM booking_handoffs h JOIN dispatch_bookings b ON b.id = h.booking_id
        JOIN quotes q ON q.id = b.quote_id JOIN crews crew ON crew.id = h.crew_id
        LEFT JOIN booking_crews a ON a.booking_id = b.id
        WHERE (? = 'all' OR h.from_role = ?)
          AND (? = 'all' OR (? = 'open' AND h.closed_at IS NULL) OR (? = 'closed' AND h.closed_at IS NOT NULL))
          AND (? = '' OR instr(lower(h.subject), lower(?)) > 0 OR instr(lower(q.title), lower(?)) > 0)
        ORDER BY h.closed_at IS NOT NULL, h.id DESC LIMIT 100`)
        .all(direction, direction, status, status, status, query, query, query);
    },
  };
}
