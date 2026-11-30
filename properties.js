import { note } from './operations.js';
import { InputError, requiredText } from './pricing.js';

export function migrateProperties(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS customer_contacts (
      customer_id INTEGER PRIMARY KEY REFERENCES customers(id),
      email TEXT NOT NULL,
      phone TEXT NOT NULL,
      preference TEXT NOT NULL CHECK(preference IN ('none','email','phone'))
    ) STRICT;
    CREATE TABLE IF NOT EXISTS service_zones (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL COLLATE NOCASE UNIQUE,
      description TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS property_profiles (
      location_id INTEGER PRIMARY KEY REFERENCES service_locations(id),
      zone_id INTEGER REFERENCES service_zones(id),
      arrival_from INTEGER,
      arrival_until INTEGER,
      CHECK ((arrival_from IS NULL AND arrival_until IS NULL) OR
        (arrival_from IS NOT NULL AND arrival_until IS NOT NULL AND
          arrival_from >= 0 AND arrival_until < 1440 AND arrival_from < arrival_until))
    ) STRICT;
    CREATE TABLE IF NOT EXISTS property_changes (
      id INTEGER PRIMARY KEY,
      location_id INTEGER NOT NULL REFERENCES service_locations(id),
      detail TEXT NOT NULL,
      actor TEXT,
      occurred_at TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS property_change_history ON property_changes(location_id, id);
  `);
}

export function localMinute(text, label) {
  if (typeof text !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(text)) {
    throw new InputError('Enter a valid time for ' + label + '.');
  }
  return Number(text.slice(0, 2)) * 60 + Number(text.slice(3));
}

export function clockField(minute) {
  if (minute == null) return '';
  return String(Math.floor(minute / 60)).padStart(2, '0') + ':' + String(minute % 60).padStart(2, '0');
}

export function openProperties(db, clock) {
  const zone = db.prepare('SELECT * FROM service_zones WHERE id = ?');
  const listZones = db.prepare('SELECT * FROM service_zones ORDER BY name, id');

  function contact(id) {
    return db.prepare('SELECT email, phone, preference FROM customer_contacts WHERE customer_id = ?').get(id);
  }

  function saveContact(id, fields) {
    const email = note(fields.email ?? '', 160);
    const phone = note(fields.phone ?? '', 32);
    const preference = fields.preference ?? 'none';
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new InputError('Enter a valid email address or leave it blank.');
    }
    if (phone && (!/^[+0-9(). -]+$/.test(phone) || phone.replace(/\D/g, '').length < 7)) {
      throw new InputError('Enter a valid phone number or leave it blank.');
    }
    if (!['none', 'email', 'phone'].includes(preference) ||
        (preference === 'email' && !email) || (preference === 'phone' && !phone)) {
      throw new InputError('The preferred contact method requires a matching email or phone number.');
    }
    db.prepare(`INSERT INTO customer_contacts VALUES (?, ?, ?, ?) ON CONFLICT(customer_id)
      DO UPDATE SET email = excluded.email, phone = excluded.phone, preference = excluded.preference`)
      .run(id, email, phone, preference);
  }

  function saveProfile(id, fields, actor) {
    const rawZone = fields.zoneId ?? '';
    const zoneId = rawZone === '' ? null : Number(rawZone);
    if (zoneId !== null && (!/^[1-9]\d*$/.test(String(rawZone)) ||
        !Number.isSafeInteger(zoneId) || !zone.get(zoneId))) {
      throw new InputError('Choose an existing service zone.');
    }
    const from = fields.arrivalFrom || '';
    const until = fields.arrivalUntil || '';
    const arrivalFrom = from || until ? localMinute(from, 'earliest arrival') : null;
    const arrivalUntil = from || until ? localMinute(until, 'latest arrival') : null;
    if (arrivalFrom !== null && arrivalFrom >= arrivalUntil) {
      throw new InputError('Latest arrival must be later than earliest arrival.');
    }
    const previous = db.prepare('SELECT * FROM property_profiles WHERE location_id = ?').get(id);
    if ((previous?.zone_id ?? null) === zoneId &&
        (previous?.arrival_from ?? null) === arrivalFrom &&
        (previous?.arrival_until ?? null) === arrivalUntil) return;
    db.prepare(`INSERT INTO property_profiles VALUES (?, ?, ?, ?) ON CONFLICT(location_id)
      DO UPDATE SET zone_id = excluded.zone_id, arrival_from = excluded.arrival_from,
      arrival_until = excluded.arrival_until`).run(id, zoneId, arrivalFrom, arrivalUntil);
    const before = previous?.zone_id == null ? 'No zone' : zone.get(previous.zone_id).name;
    const after = zoneId == null ? 'No zone' : zone.get(zoneId).name;
    const window = (start, end) => start == null ? 'Any arrival time' : clockField(start) + '–' + clockField(end);
    const detail = before + ' / ' + window(previous?.arrival_from, previous?.arrival_until)
      + ' → ' + after + ' / ' + window(arrivalFrom, arrivalUntil);
    db.prepare('INSERT INTO property_changes (location_id, detail, actor, occurred_at) VALUES (?, ?, ?, ?)')
      .run(id, detail, actor ?? null, clock().toISOString());
  }

  return {
    contact,
    saveContact,
    saveProfile,
    zones: () => listZones.all(),
    addZone(fields) {
      const name = requiredText(fields.name, 'Zone name');
      const description = note(fields.description ?? '');
      const result = db.prepare(`INSERT INTO service_zones (name, description) VALUES (?, ?)
        ON CONFLICT(name) DO NOTHING`).run(name, description);
      if (!result.changes) throw new InputError('That zone name is already in use.');
      return Number(result.lastInsertRowid);
    },
    history(id) {
      return db.prepare('SELECT detail, actor, occurred_at FROM property_changes WHERE location_id = ? ORDER BY id DESC')
        .all(id);
    },
  };
}
