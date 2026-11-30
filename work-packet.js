import { InputError } from './pricing.js';
import { scheduleDate } from './scheduling.js';

export const packetModes = Object.freeze(['crew', 'dispatch']);

export function packetFilters(params, today) {
  const day = scheduleDate(params.get('day') ?? today);
  const crew = params.get('crew') ?? '';
  if (crew && !/^[1-9]\d*$/.test(crew)) throw new InputError('Choose a crew.');
  const mode = params.get('mode') ?? 'crew';
  if (!packetModes.includes(mode)) throw new InputError('Choose a work packet format.');
  return { day, crewId: crew ? Number(crew) : undefined, mode };
}

export function workPacket(repo, filters) {
  const { day, crewId, mode } = filters;
  const board = repo.dayBoard(day);
  const crewList = crewId ? board.columns.filter(crew => crew.id === crewId) : board.columns;
  if (crewId && !crewList.length) throw new InputError('Choose an existing crew.');
  const crews = crewList.map(crew => {
    const jobs = crew.assignments.filter(job => job.job_state !== 'cancelled').map(assignment => {
      const site = repo.bookingSite(assignment.id);
      const preparation = repo.bookingPreparation(assignment.id);
      const areas = repo.bookingAreas(assignment.id);
      const issue = crew.issues.find(job => job.id === assignment.id);
      const data = { ...assignment, preparation, areas, issue };
      if (mode === 'crew') {
        return { ...data, access: site?.access_notes, instructions: site?.service_notes };
      }
      return { ...data, instructions: site?.service_notes };
    });
    return { id: crew.id, name: crew.name, hours: crew.hours, openings: crew.openings, jobs };
  });
  return { ...filters, crews, total: crews.reduce((total, crew) => total + crew.jobs.length, 0) };
}
