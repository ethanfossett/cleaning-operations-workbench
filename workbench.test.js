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
    assert.equal((await send(target + '/reschedule', dispatch, {
      version: 1, crewId: 2, date: day, start: '09:00', duration: 120,
    })).status, 303);
    assert.match(await (await send(board, dispatch)).text(), /No bookings need attention/);
    assert.doesNotMatch(await (await send('/cleaner?day=' + day, cleaner)).text(), /Move-out cleaning/);
    const crewPage = await (await send('/cleaner?day=' + day, backup)).text();
    assert.match(crewPage, /Move-out cleaning[\s\S]*Work areas and preparation/);
    assert.equal((await send('/catalog', dispatch, {
      service: 'moveout', duration: 180, areas: 'Sample new work area', notes: '',
    })).status, 303);
    assert.doesNotMatch(await (await send(target, dispatch)).text(), /Sample new work area/);

    const filePage = target + '/files';
    const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aU1sAAAAASUVORK5CYII=', 'base64');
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
