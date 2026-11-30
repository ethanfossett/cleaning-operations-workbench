import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openRepository } from './repository.js';

test('intake converts once and preserves property-specific scope at booking', () => {
  const repo = openRepository(':memory:');
  try {
    const customer = repo.addCustomer({ name: 'Sample Office', reference: 'Sample property' });
    const site = repo.locations(customer)[0].id;
    const area = repo.addLocationArea(customer, site, { name: 'Sample kitchen', kind: 'kitchen', squareFeet: '150' });
    const fields = { locationId: site, title: 'Office walkthrough', source: 'phone', service: 'deep',
      squareFeet: '1200', bathrooms: '2', preferredDay: '2030-06-01' };
    const request = repo.addServiceRequest(customer, fields, 'sample-dispatcher');
    repo.closeServiceRequest(request, 1, 'Sample scope unavailable');
    assert.throws(() => repo.quoteServiceRequest(request, 1), /has changed/);
    repo.reopenServiceRequest(request, 2);
    const quote = repo.quoteServiceRequest(request, 3);
    assert.equal(repo.quoteServiceRequest(request, 3), quote);
    assert.equal(repo.customerQuotes(customer).length, 1);
    assert.equal(repo.serviceRequest(request).status, 'quoted');
    assert.equal(repo.requestHistory(request).length, 4);
    repo.decide(quote, 1, 'accepted');
    const job = repo.scheduleQuote(quote, { date: '2030-06-01', start: '09:00', duration: '120' });
    repo.changeLocationArea(customer, site, area, 1, 'archive', {});
    assert.equal(repo.bookingAreas(job)[0].name, 'Sample kitchen');
    assert.throws(() => repo.changeLocationArea(customer, site, area, 1, 'restore', {}), /has changed/);
  } finally {
    repo.close();
  }
});
