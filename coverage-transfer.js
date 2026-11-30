import { InputError } from './pricing.js';
import { clockField } from './properties.js';

export function coverageTransfer(repo, id) {
  const booking = repo.booking(id);
  const quote = repo.quote(booking.quote_id);
  const board = repo.dayBoard(booking.day);
  const current = board.columns.find(crew => crew.id === booking.crew_id);
  const issue = current?.issues.find(item => item.id === booking.id);
  const candidates = booking.job_state !== 'scheduled' ? [] : board.columns.filter(crew =>
    crew.id !== booking.crew_id && crew.openings.some(opening =>
      opening.start <= booking.start_minute && opening.end >= booking.end_minute)).map(crew => {
    const previous = crew.assignments.filter(job => job.job_state !== 'cancelled' &&
      job.end_minute <= booking.start_minute).sort((a, b) => b.end_minute - a.end_minute)[0];
    const next = crew.assignments.find(job => job.job_state !== 'cancelled' && job.start_minute >= booking.end_minute);
    return { id: crew.id, name: crew.name, previous, next };
  });
  return { booking, quote, candidates, issue };
}

export function transferFields(booking, fields) {
  const version = Number(fields.version);
  if (!/^[1-9]\d{0,14}$/.test(fields.crewId ?? '') || !Number.isSafeInteger(version) || version < 1) {
    throw new InputError('Choose a replacement crew and check the current booking.');
  }
  if (Number(fields.crewId) === booking.crew_id) {
    throw new InputError('Choose a different crew.');
  }
  return {
    version,
    slot: { crewId: fields.crewId, date: booking.day,
      start: clockField(booking.start_minute), duration: booking.end_minute - booking.start_minute },
  };
}
