import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openRepository, NotFound } from './repository.js';

test('customer contact and property routing updates are validated and attributed', () => {
  const repo = openRepository(':memory:', { now: () => new Date('2030-05-06T12:00:00Z') });
  try {
    const customer = repo.addCustomer({ name: 'Sample Resident', reference: 'Sample apartment' });
    const other = repo.addCustomer({ name: 'Other Resident', reference: 'Sample office' });
    assert.equal(repo.customerContact(customer), undefined);
    assert.throws(() => repo.updateContact(customer, { preference: 'email' }), /requires/);
    repo.updateContact(customer, { email: 'resident@example.test', preference: 'email' });
    assert.equal(repo.customerContact(customer).email, 'resident@example.test');
    const zone = repo.addZone({ name: 'Sample East' });
    assert.throws(() => repo.addZone({ name: 'sample east' }), /already in use/);
    assert.throws(() => repo.addLocation(customer, { reference: 'Second site', zoneId: '999' }), /existing service zone/);
    assert.equal(repo.locations(customer).length, 1);
    const site = repo.addLocation(customer, { reference: 'Second site', zoneId: zone,
      arrivalFrom: '09:30', arrivalUntil: '11:00' }, 'sample-dispatcher');
    assert.equal(repo.locations(customer)[1].arrival_from, 570);
    assert.equal(repo.locations(customer)[1].zone_name, 'Sample East');
    assert.equal(repo.locationHistory(customer, site)[0].actor, 'sample-dispatcher');
    assert.throws(() => repo.locationHistory(other, site), NotFound);
    assert.throws(() => repo.editLocation(customer, site, { reference: 'Bad change',
      arrivalFrom: '11:00', arrivalUntil: '09:00' }), /later/);
    assert.equal(repo.locations(customer)[1].reference, 'Second site');
    repo.editLocation(customer, site, { reference: 'Renamed site' });
    assert.equal(repo.locations(customer)[1].zone_id, zone);
  } finally {
    repo.close();
  }
});
