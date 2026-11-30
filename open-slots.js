import { serviceDurations } from './catalog.js';
import { InputError } from './pricing.js';
import { localMinute } from './properties.js';
import { scheduleDate, shiftDay } from './scheduling.js';

export function bookingQuoteId(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{0,14}$/.test(value)) {
    throw new InputError('Choose a valid quote.');
  }
  return Number(value);
}

export function slotQuoteDefaults(quote, preparations) {
  if (quote.status !== 'accepted') throw new InputError('Accept the quote before looking for a booking slot.');
  const hasBooking = quote.bookings.some(job => job.status === 'scheduled' && job.recurring_visit_id == null);
  if (hasBooking) throw new InputError('This quote already has a booking. Open that booking to reschedule it.');
  const accepted = quote.revisions.find(item => item.number === quote.decision.revision);
  const preparation = preparations.find(item => item.service === accepted?.estimate.scope.service);
  return { duration: preparation?.duration ?? 120, earliest: quote.site.arrival_from, latest: quote.site.arrival_until };
}

export function readSlotFilters(params, today) {
  const date = scheduleDate(params.get('day') ?? today);
  const duration = Number(params.get('duration') ?? '120');
  if (!serviceDurations.includes(duration)) throw new InputError('Choose a supported job duration.');
  const from = params.get('from') ?? '';
  const until = params.get('until') ?? '';
  const earliest = from ? localMinute(from, 'earliest start') : 0;
  const latest = until ? localMinute(until, 'latest start') : 1439;
  if (earliest > latest) throw new InputError('Latest start must be at or after earliest start.');
  const span = params.get('span') ?? '1';
  if (!['1', '3', '7'].includes(span)) throw new InputError('Choose one, three, or seven days.');
  const selection = params.get('crew') ?? '';
  if (selection && !/^[1-9]\d{0,14}$/.test(selection)) throw new InputError('Choose a crew.');
  return { date, duration, from, until, earliest, latest, span: Number(span),
    crewId: selection ? Number(selection) : undefined };
}

function startTimes(openings, filter) {
  const starts = [];
  for (const opening of openings) {
    const start = Math.ceil(Math.max(opening.start, filter.earliest) / 30) * 30;
    const end = Math.min(opening.end - filter.duration, filter.latest);
    for (let time = start; time <= end; time += 30) starts.push(time);
  }
  return starts;
}

export function findSlots(filter, dayBoard, crews) {
  if (filter.crewId && !crews.some(crew => crew.id === filter.crewId)) {
    throw new InputError('Choose an existing crew.');
  }
  const days = [];
  for (let offset = 0; offset < filter.span; offset += 1) {
    const day = shiftDay(filter.date, offset);
    if (!/^20\d{2}-/.test(day)) break;
    const candidates = dayBoard(day).columns
      .filter(crew => !filter.crewId || filter.crewId === crew.id)
      .map(crew => ({ id: crew.id, name: crew.name, starts: startTimes(crew.openings, filter) }));
    days.push({ day, crews: candidates, count: candidates.reduce((n, crew) => n + crew.starts.length, 0) });
  }
  return days;
}
