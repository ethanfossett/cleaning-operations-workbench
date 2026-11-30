import { InputError } from './pricing.js';
import { scheduleDate, shiftDay } from './scheduling.js';

const minuteTotal = (items, start, end) => items.reduce((sum, item) => sum + item[end] - item[start], 0);

export function coverageRange(date) {
  const selected = scheduleDate(date);
  const weekday = new Date(selected + 'T00:00:00Z').getUTCDay();
  const offset = -((weekday + 6) % 7);
  return Array.from({ length: 7 }, (_, index) => shiftDay(selected, offset + index))
    .filter(day => /^20\d{2}-/.test(day));
}

function loadForDay(crew, date) {
  const assignedJobs = crew.assignments.filter(job => job.job_state !== 'cancelled');
  const scheduled = minuteTotal(assignedJobs, 'start_minute', 'end_minute');
  const free = minuteTotal(crew.openings, 'start', 'end');
  const blockedAssignments = crew.issues.filter(job => job.unavailable).length;
  const preferredWindowMisses = crew.issues.filter(job => job.outsideWindow).length;
  return {
    date, scheduled, free, blockedAssignments, preferredWindowMisses,
    assignedJobs: assignedJobs.length, off: crew.hours.opens === crew.hours.closes,
  };
}

function total(days) {
  return days.reduce((sum, day) => ({
    scheduled: sum.scheduled + day.scheduled,
    free: sum.free + day.free,
    blockedAssignments: sum.blockedAssignments + day.blockedAssignments,
    preferredWindowMisses: sum.preferredWindowMisses + day.preferredWindowMisses,
    assignedJobs: sum.assignedJobs + day.assignedJobs,
  }), { scheduled: 0, free: 0, blockedAssignments: 0, preferredWindowMisses: 0, assignedJobs: 0 });
}

export function weeklyCoverage(selected, boards, crewId) {
  const week = coverageRange(selected);
  const report = new Map();
  for (const date of week) {
    const board = boards(date);
    for (const crew of board.columns) {
      if (crewId && crew.id !== crewId) continue;
      if (!report.has(crew.id)) report.set(crew.id, { id: crew.id, name: crew.name, days: [] });
      report.get(crew.id).days.push(loadForDay(crew, date));
    }
  }
  if (crewId && !report.has(crewId)) throw new InputError('Choose an existing crew.');
  const crews = Array.from(report.values(), crew => ({ ...crew, totals: total(crew.days) }));
  return { start: week[0], end: week.at(-1), selected, crews, totals: total(crews.map(crew => crew.totals)) };
}

function csvCell(value) {
  const text = String(value);
  // Spreadsheet programs can interpret cell prefixes as formulas.
  const safe = typeof value === 'string' && /^[=+@\-\t\r]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function coverageCsv(report) {
  const rows = [[
    'Crew', 'Date', 'Assigned jobs', 'Assigned minutes', 'Open minutes', 'Crew conflicts', 'Preference misses',
  ]];
  for (const crew of report.crews) {
    for (const day of crew.days) {
      rows.push([crew.name, day.date, day.assignedJobs, day.scheduled, day.free,
        day.blockedAssignments, day.preferredWindowMisses]);
    }
  }
  return rows.map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
