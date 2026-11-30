import { createHash } from 'node:crypto';
import { note } from './operations.js';
import { InputError } from './pricing.js';

function summarize(board) {
  return board.columns.map(crew => ({
    id: crew.id,
    name: crew.name,
    opens: crew.hours.opens,
    closes: crew.hours.closes,
    openings: crew.openings.map(item => [item.start, item.end]),
    timeOff: crew.hours.blocks.map(block => [block.starts, block.ends, block.reason]),
    assignments: crew.assignments.map(job => {
      const issue = crew.issues.find(item => item.id === job.id);
      return {
        id: job.id, version: job.version, title: job.title, start: job.start_minute,
        end: job.end_minute, state: job.job_state, location: job.reference,
        problems: [
          issue?.unavailable,
          issue?.outsideWindow ? 'Outside preferred arrival' : null,
          issue?.readiness,
        ].filter(Boolean),
      };
    }),
  }));
}

function snapshot(board) {
  const crews = summarize(board);
  const text = JSON.stringify(crews);
  return { crews, text, fingerprint: createHash('sha256').update(text).digest('hex') };
}

export function openDayReviews(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS dispatch_day_reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      day TEXT NOT NULL,
      summary TEXT NOT NULL CHECK(json_valid(summary)),
      fingerprint TEXT NOT NULL,
      notes TEXT NOT NULL,
      author TEXT NOT NULL,
      created_at TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS dispatch_review_history ON dispatch_day_reviews(day, id);
  `);
  const list = db.prepare(`SELECT id, day, fingerprint, notes, author, created_at
    FROM dispatch_day_reviews WHERE day = ? ORDER BY id DESC LIMIT 30`);
  const read = db.prepare('SELECT * FROM dispatch_day_reviews WHERE day = ? AND id = ?');

  return {
    summary(board) {
      const current = snapshot(board);
      const reviews = list.all(board.date);
      return { date: board.date, crews: current.crews, reviews, fingerprint: current.fingerprint,
        matchingReview: reviews[0]?.fingerprint === current.fingerprint };
    },
    review(date, id) {
      const row = read.get(date, id);
      return row && { ...row, crews: JSON.parse(row.summary) };
    },
    record(board, fields, actor, at) {
      const current = snapshot(board);
      if (fields.fingerprint !== current.fingerprint) return null;
      const notes = note(fields.notes ?? '', 1200);
      const unresolved = current.crews.flatMap(crew => crew.assignments).some(job => job.problems.length);
      if (unresolved && !notes) throw new InputError('Add a note about the remaining issues before saving the review.');
      return Number(db.prepare(`INSERT INTO dispatch_day_reviews
        (day, summary, fingerprint, notes, author, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
        .run(board.date, current.text, current.fingerprint, notes, actor, at).lastInsertRowid);
    },
  };
}
