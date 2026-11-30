import { scheduleDate } from './scheduling.js';

export function dayBoard(db, availability, day) {
  const date = scheduleDate(day);
  const crews = db.prepare('SELECT * FROM crews ORDER BY name, id').all();
  const jobs = db.prepare(`
    SELECT b.*, q.title, c.name AS customer, s.reference, z.name AS zone_name,
      p.arrival_from, p.arrival_until, coalesce(a.crew_id, 1) AS crew_id, r.checks, r.booking_version AS reviewed_version
    FROM dispatch_bookings b
    JOIN quotes q ON q.id = b.quote_id
    JOIN customers c ON c.id = q.customer_id
    LEFT JOIN booking_crews a ON a.booking_id = b.id
    LEFT JOIN booking_site_snapshots s ON s.booking_id = b.id
    LEFT JOIN quote_locations ql ON ql.quote_id = q.id
    LEFT JOIN property_profiles p ON p.location_id = ql.location_id
    LEFT JOIN service_zones z ON z.id = p.zone_id
    LEFT JOIN booking_readiness r ON r.id = (SELECT id FROM booking_readiness
      WHERE booking_id = b.id ORDER BY id DESC LIMIT 1)
    WHERE b.day = ? ORDER BY b.start_minute, b.id
  `).all(date);
  const columns = crews.map(crew => {
    const assignments = jobs.filter(job => job.crew_id === crew.id);
    const hours = availability.day(crew.id, date);
    const openings = availability.openings(crew.id, date, assignments);
    const issues = assignments.flatMap(job => {
      if (job.job_state !== 'scheduled') return [];
      const unavailable = availability.reason(crew.id, {
        date, start: job.start_minute, end: job.end_minute,
      });
      const outsideWindow = job.arrival_from != null &&
        (job.start_minute < job.arrival_from || job.start_minute > job.arrival_until);
      const readiness = !job.checks ? null : job.reviewed_version !== job.version
        ? 'Booking changed since its readiness check.'
        : Object.values(JSON.parse(job.checks)).includes('blocked') ? 'Readiness check found a blocker.' : null;
      if (!unavailable && !outsideWindow && !readiness) return [];
      return [{ ...job, crew_name: crew.name, unavailable, outsideWindow, readiness }];
    });
    return { ...crew, assignments, hours, openings, issues };
  });
  return { date, columns, jobs, issues: columns.flatMap(crew => crew.issues) };
}
