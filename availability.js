import { note } from './operations.js';
import { InputError } from './pricing.js';
import { localMinute } from './properties.js';
import { scheduleDate } from './scheduling.js';

export const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const standard = Object.freeze({ opens: 480, closes: 1080 });

function weekday(value) {
  const index = Number(value);
  if (!/^[0-6]$/.test(String(value))) throw new InputError('Choose a day of the week.');
  return index;
}

function dayIndex(date) {
  return new Date(date + 'T00:00:00Z').getUTCDay();
}

function workingInterval(from, until) {
  const start = localMinute(from, 'start');
  const end = localMinute(until, 'end');
  if (start < standard.opens || end > standard.closes || start >= end) {
    throw new InputError('Choose a time range between 8 AM and 6 PM.');
  }
  return { start, end };
}

function splitWindow(windows, blocked) {
  return windows.flatMap(window => {
    if (blocked.end <= window.start || blocked.start >= window.end) return [window];
    const remaining = [];
    if (window.start < blocked.start) remaining.push({ start: window.start, end: blocked.start });
    if (blocked.end < window.end) remaining.push({ start: blocked.end, end: window.end });
    return remaining;
  });
}

export function openAvailability(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS crew_weekly_hours (
      crew_id INTEGER NOT NULL REFERENCES crews(id),
      weekday INTEGER NOT NULL CHECK(weekday BETWEEN 0 AND 6),
      opens INTEGER NOT NULL CHECK(opens BETWEEN 480 AND 1080),
      closes INTEGER NOT NULL CHECK(closes BETWEEN 480 AND 1080 AND closes >= opens),
      PRIMARY KEY (crew_id, weekday)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS crew_date_hours (
      crew_id INTEGER NOT NULL REFERENCES crews(id),
      day TEXT NOT NULL,
      opens INTEGER NOT NULL CHECK(opens BETWEEN 480 AND 1080),
      closes INTEGER NOT NULL CHECK(closes BETWEEN 480 AND 1080 AND closes >= opens),
      reason TEXT NOT NULL,
      PRIMARY KEY (crew_id, day)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS crew_calendar_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      crew_id INTEGER NOT NULL REFERENCES crews(id),
      day TEXT,
      change TEXT NOT NULL,
      detail TEXT NOT NULL,
      actor TEXT,
      occurred_at TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS crew_calendar_changes ON crew_calendar_history(crew_id, day, id);
    CREATE TABLE IF NOT EXISTS crew_time_off (
      id INTEGER PRIMARY KEY,
      crew_id INTEGER NOT NULL REFERENCES crews(id),
      day TEXT NOT NULL,
      starts INTEGER NOT NULL CHECK(starts BETWEEN 480 AND 1080),
      ends INTEGER NOT NULL CHECK(ends BETWEEN 480 AND 1080 AND ends > starts),
      reason TEXT NOT NULL,
      UNIQUE(crew_id, day, starts, ends)
    ) STRICT;
  `);
  const hours = db.prepare('SELECT opens, closes FROM crew_weekly_hours WHERE crew_id = ? AND weekday = ?');
  const dateHours = db.prepare('SELECT * FROM crew_date_hours WHERE crew_id = ? AND day = ?');
  const timeOff = db.prepare('SELECT * FROM crew_time_off WHERE crew_id = ? AND day = ? ORDER BY starts, id');
  const putHours = db.prepare(`INSERT INTO crew_weekly_hours VALUES (?, ?, ?, ?)
    ON CONFLICT(crew_id, weekday) DO UPDATE SET opens = excluded.opens, closes = excluded.closes`);

  function day(crewId, date) {
    const override = dateHours.get(crewId, date);
    const working = override ?? hours.get(crewId, dayIndex(date)) ?? standard;
    return { ...working, override, blocks: timeOff.all(crewId, date) };
  }

  return {
    day,
    history(crewId, day) {
      return db.prepare(`SELECT * FROM crew_calendar_history WHERE crew_id = ? AND (day = ? OR day IS NULL)
        ORDER BY id DESC LIMIT 30`).all(crewId, day);
    },
    recordChange(crewId, date, change, detail, actor, at) {
      db.prepare(`INSERT INTO crew_calendar_history (crew_id, day, change, detail, actor, occurred_at)
        VALUES (?, ?, ?, ?, ?, ?)`).run(crewId, date, change, detail, actor ?? null, at);
    },
    dateOverride(crewId, fields) {
      const date = scheduleDate(fields.day);
      const reason = note(fields.reason ?? '', 200);
      if (!reason) throw new InputError('Enter a reason for overriding this date.');
      const interval = fields.closed === 'yes' ? { start: standard.opens, end: standard.opens }
        : workingInterval(fields.from, fields.until);
      db.prepare(`INSERT INTO crew_date_hours VALUES (?, ?, ?, ?, ?) ON CONFLICT(crew_id, day)
        DO UPDATE SET opens = excluded.opens, closes = excluded.closes, reason = excluded.reason`)
        .run(crewId, date, interval.start, interval.end, reason);
      return reason;
    },
    removeOverride(crewId, day) {
      const record = dateHours.get(crewId, scheduleDate(day));
      if (!record) throw new InputError('This date already uses the weekly schedule.');
      db.prepare('DELETE FROM crew_date_hours WHERE crew_id = ? AND day = ?').run(crewId, day);
      return record.reason;
    },
    week(crewId) {
      return weekdays.map((label, index) => ({
        label, index, ...(hours.get(crewId, index) ?? standard),
      }));
    },
    saveHours(crewId, fields) {
      const index = weekday(fields.weekday);
      if (fields.closed === 'yes') {
        putHours.run(crewId, index, standard.opens, standard.opens);
      } else {
        const interval = workingInterval(fields.from, fields.until);
        putHours.run(crewId, index, interval.start, interval.end);
      }
      return weekdays[index];
    },
    addTimeOff(crewId, fields) {
      const date = scheduleDate(fields.day);
      const interval = fields.fullDay === 'yes' ? { start: standard.opens, end: standard.closes }
        : workingInterval(fields.from, fields.until);
      const reason = note(fields.reason ?? '', 200);
      if (!reason) throw new InputError('Enter a reason for the time off.');
      const result = db.prepare(`INSERT INTO crew_time_off (crew_id, day, starts, ends, reason)
        VALUES (?, ?, ?, ?, ?) ON CONFLICT(crew_id, day, starts, ends) DO NOTHING`)
        .run(crewId, date, interval.start, interval.end, reason);
      if (!result.changes) throw new InputError('That time-off block already exists.');
      return reason;
    },
    removeTimeOff(crewId, id, date) {
      const block = timeOff.all(crewId, scheduleDate(date)).find(item => item.id === id);
      const result = db.prepare('DELETE FROM crew_time_off WHERE crew_id = ? AND id = ? AND day = ?')
        .run(crewId, id, scheduleDate(date));
      if (!result.changes) throw new InputError('That time-off block is no longer on this calendar.');
      return block.reason;
    },
    reason(crewId, slot) {
      const record = day(crewId, slot.date);
      if (record.opens === record.closes) return 'Crew does not work on this day.';
      if (slot.start < record.opens || slot.end > record.closes) return 'Job falls outside this crew’s working hours.';
      if (record.blocks.some(block => block.starts < slot.end && block.ends > slot.start)) {
        return 'Job overlaps this crew’s time off.';
      }
      return null;
    },
    openings(crewId, date, bookings) {
      const record = day(crewId, date);
      if (record.opens === record.closes) return [];
      const blocks = [
        ...record.blocks.map(block => ({ start: block.starts, end: block.ends })),
        ...bookings.filter(job => job.status === 'scheduled')
          .map(job => ({ start: job.start_minute, end: job.end_minute })),
      ];
      return blocks.reduce(splitWindow, [{ start: record.opens, end: record.closes }]);
    },
  };
}
