import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openRepository } from './repository.js';

test('crew hours and time off affect open time, existing jobs and scheduling', () => {
  const repo = openRepository(':memory:');
  const day = '2030-05-06';
  const slot = { date: day, start: '09:00', duration: '60', crewId: '1' };
  try {
    repo.addCrew({ name: 'Sample backup crew' });
    const customer = repo.addCustomer({ name: 'Sample customer', reference: 'Demo site' });
    function quote(title) {
      const id = repo.addQuote(customer, { title, service: 'standard', squareFeet: 1000, bathrooms: 1 });
      repo.decide(id, 1, 'accepted');
      return id;
    }
    const accepted = quote('Sample cleaning');
    const id = repo.scheduleQuote(accepted, slot);
    repo.saveCrewHours(1, { weekday: '1', from: '09:00', until: '15:00' });
    assert.deepEqual(repo.crewCalendar(1, day).openings, [{ start: 600, end: 900 }]);
    repo.changeCrewCalendar(1, { action: 'date-hours', day, from: '11:00', until: '14:00',
      reason: 'Sample seasonal hours' }, 'sample-dispatcher');
    assert.deepEqual(repo.crewCalendar(1, day).openings, [{ start: 660, end: 840 }]);
    assert.equal(repo.crewCalendar(1, day).history[0].actor, 'sample-dispatcher');
    repo.changeCrewCalendar(1, { action: 'remove-date-hours', day }, 'sample-dispatcher');
    repo.addCrewTimeOff(1, { day, from: '08:30', until: '10:30', reason: 'Sample absence' });
    const calendar = repo.crewCalendar(1, day);
    assert.match(calendar.jobs[0].risk, /time off/);
    assert.deepEqual(calendar.openings, [{ start: 630, end: 900 }]);
    const another = quote('Another cleaning');
    assert.throws(() => repo.scheduleQuote(another, { ...slot, start: '08:00' }), /working hours/);
    assert.throws(() => repo.scheduleQuote(another, { ...slot, start: '10:00' }), /time off/);
    repo.changeBooking(id, 1, { ...slot, crewId: '2' }, false, 'sample-dispatcher');
    assert.equal(repo.booking(id).crew_id, 2);
    assert.equal(repo.crewCalendar(2, day).jobs[0].risk, null);
    repo.removeCrewTimeOff(1, calendar.day.blocks[0].id, day);
    const fields = { ...slot, cadence: 'weekly' };
    repo.addCrewTimeOff(1, { day, fullDay: 'yes', reason: 'Sample day off' });
    assert.equal(repo.previewPlan(another, fields).visits[0].conflict, true);
    repo.confirmPlan(another, fields);
    assert.equal(repo.previewPlan(another, fields).visits.filter(visit => visit.visit?.booking_id).length, 3);
  } finally {
    repo.close();
  }
});
