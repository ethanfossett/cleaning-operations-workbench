import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { app } from './server.js';
import { sampleAccounts } from './staff.js';

test('dispatch sees a callout, moves the job, and manages its private image', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workbench-'));
  const db = join(dir, 'workbench.sqlite');
  const server = app(db, { demo: true, staffFile: db, accounts: sampleAccounts }).listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + server.address().port;
    const target = '/bookings/1';
    const day = '2030-05-06';
    const send = (path, cookie, fields) => fetch(base + path, {
      redirect: 'manual',
      headers: { ...(cookie ? { Cookie: cookie } : {}), ...(fields ? { Origin: base } : {}) },
      ...(fields ? { method: 'POST', body: fields instanceof FormData ? fields : new URLSearchParams(fields) } : {}),
    });
    async function login(index) {
      const response = await send('/login', '', sampleAccounts[index]);
      assert.equal(response.status, 303);
      return response.headers.get('set-cookie').split(';')[0];
    }
    const dispatch = await login(0);
    const cleaner = await login(1);
    const backup = await login(2);
    const calendar = '/crews/1/calendar';
    const form = { day, action: 'time-off', from: '09:00', until: '11:00', reason: 'Sample late start' };
    assert.equal((await send(calendar, dispatch, form)).status, 303);
    const board = '/dispatch?view=issues&day=' + day;
    assert.match(await (await send(board, dispatch)).text(), /Move-out cleaning[\s\S]*Crew’s time off|Move-out cleaning[\s\S]*crew’s time off/);
    assert.equal((await send(board, cleaner)).status, 403);
    const coverage = await send(target + '/coverage', dispatch);
    assert.match(await coverage.text(), /Assign to Demo crew B/);
    assert.equal((await send(target + '/coverage', dispatch, { version: 1, crewId: 2 })).status, 303);
    assert.equal((await send(target + '/coverage', dispatch, { version: 1, crewId: 1 })).status, 409);
    assert.match(await (await send(board, dispatch)).text(), /No bookings need attention/);
    assert.doesNotMatch(await (await send('/cleaner?day=' + day, cleaner)).text(), /Move-out cleaning/);
    const crewPage = await (await send('/cleaner?day=' + day, backup)).text();
    assert.match(crewPage, /Move-out cleaning[\s\S]*Work areas and preparation/);
    assert.equal((await send('/catalog', dispatch, {
      service: 'moveout', duration: 180, areas: 'Sample new work area', notes: '',
    })).status, 303);
    assert.doesNotMatch(await (await send(target, dispatch)).text(), /Sample new work area/);

    assert.equal((await send('/cleaner/assignments/1', cleaner)).status, 404);
    assert.match(await (await send('/cleaner/assignments/1', backup)).text(), /Assignment activity/);
    const handoff = target + '/handoffs';
    assert.equal((await send(handoff, backup, { action: 'add', bookingVersion: 2,
      kind: 'question', subject: 'Sample supply question', detail: 'Which supplies should we bring?' })).status, 303);
    assert.equal((await send(handoff, cleaner)).status, 404);
    assert.match(await (await send('/handoffs?direction=cleaner', dispatch)).text(), /Sample supply question/);
    assert.equal((await send(handoff, dispatch, { action: 'close', id: 1, version: 1,
      reply: 'Bring the sample kit.' })).status, 303);
    assert.match(await (await send(handoff, backup)).text(), /Bring the sample kit/);

    assert.match(await (await send('/coverage?day=' + day, dispatch)).text(), /Weekly crew coverage/);
    assert.match(await (await send('/work-packet?day=' + day, dispatch)).text(), /Move-out cleaning/);
    assert.match(await (await send('/find?q=Move-out', dispatch)).text(), /\/bookings\/1/);
    assert.match(await (await send('/customers/1/activity?kind=bookings', dispatch)).text(), /Job rescheduled/);
    assert.match(await (await send('/open-slots?day=' + day + '&crew=1&duration=120&from=08:00&until=09:00', dispatch)).text(),
      /No start times fit these filters/);

    const review = '/dispatch/review?day=' + day;
    const initial = await (await send(review, dispatch)).text();
    const fingerprint = initial.match(/name="fingerprint" value="([a-f0-9]+)"/)[1];
    const readiness = target + '/readiness';
    assert.equal((await send(readiness, dispatch, { version: 2, access: 'blocked',
      scope: 'ready', kit: 'ready', contact: 'ready', notes: 'Demo access is not confirmed.' })).status, 303);
    assert.match(await (await send(board, dispatch)).text(), /Readiness check found a blocker/);
    assert.equal((await send('/dispatch/review', dispatch, { day, fingerprint, notes: 'Old view' })).status, 409);
    const updated = await (await send(review, dispatch)).text();
    const freshFingerprint = updated.match(/name="fingerprint" value="([a-f0-9]+)"/)[1];
    assert.equal((await send('/dispatch/review', dispatch, { day, fingerprint: freshFingerprint })).status, 400);
    const saved = await send('/dispatch/review', dispatch, { day, fingerprint: freshFingerprint,
      notes: 'Demo call first to confirm access.' });
    assert.equal(saved.status, 303);
    assert.match(await (await send(saved.headers.get('location'), dispatch)).text(), /Demo call first to confirm access/);

    const filePage = target + '/files';
    const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAQklEQVR4nGNQrEjAih5+eIkVkaqeYdSCUQuGgAXUMgiX+lELRi0YChZQyyBc6kctGLVgKFhALYNwqR+1YNSCIWABAH8EZmoSA+IoAAAAAElFTkSuQmCC', 'base64');
    function data(bytes = image) {
      const fields = new FormData();
      fields.set('label', 'Sample illustration');
      fields.set('image', new Blob([bytes], { type: 'image/png' }), 'sample.png');
      return fields;
    }
    assert.equal((await send(filePage, dispatch, data(Buffer.from('not an image')))).status, 400);
    assert.equal((await send(filePage, dispatch, data(Buffer.alloc(524289)))).status, 400);
    assert.equal((await send(filePage, dispatch, data())).status, 303);
    const page = await send(filePage, dispatch);
    assert.match(page.headers.get('content-security-policy'), /img-src 'self'/);
    const filePath = (await page.text()).match(/src="(\/bookings\/1\/files\/\d+)"/)[1];
    const preview = await send(filePath, dispatch);
    assert.equal(preview.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await preview.arrayBuffer()), image);
    assert.equal((await send(filePath, cleaner)).status, 403);
    assert.equal((await send(filePath)).headers.get('location'), '/login');
    assert.equal((await send(filePath + '/remove', dispatch, {})).status, 303);
    assert.equal((await send(filePath, dispatch)).status, 404);
    assert.match(await (await send(filePage, dispatch)).text(), /Removed by demo-dispatcher/);
  } finally {
    if (server.listening) await new Promise(resolve => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
});
