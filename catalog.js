import { InputError, SERVICES } from './pricing.js';
import { note } from './operations.js';

export const serviceDurations = Object.freeze([60, 90, 120, 180, 240]);

const templates = {
  standard: { duration: 90, areas: ['Kitchen', 'Bathrooms', 'Common areas'], notes: 'Confirm surfaces and priorities with dispatch.' },
  deep: { duration: 180, areas: ['Kitchen', 'Bathrooms', 'Baseboards', 'Common areas'], notes: 'Allow extra time for detailed work.' },
  moveout: { duration: 240, areas: ['Kitchen', 'Bathrooms', 'Cabinets', 'Floors'], notes: 'Check the empty property before leaving.' },
};

function serviceKey(value) {
  if (!SERVICES.includes(value)) throw new InputError('Choose a known service.');
  return value;
}

export function openCatalog(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS service_preparations (
      service TEXT PRIMARY KEY,
      duration INTEGER NOT NULL CHECK(duration IN (${serviceDurations.join(',')})),
      areas TEXT NOT NULL CHECK(json_valid(areas)),
      notes TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      actor TEXT
    ) STRICT;
    CREATE TABLE IF NOT EXISTS booking_preparations (
      booking_id INTEGER PRIMARY KEY REFERENCES bookings(id),
      service TEXT NOT NULL,
      areas TEXT NOT NULL CHECK(json_valid(areas)),
      notes TEXT NOT NULL
    ) STRICT;
  `);
  const read = db.prepare('SELECT * FROM service_preparations WHERE service = ?');

  function preparation(value) {
    const service = serviceKey(value);
    const row = read.get(service);
    return row ? { ...row, areas: JSON.parse(row.areas) }
      : { service, ...templates[service], areas: [...templates[service].areas] };
  }

  return {
    preparation,
    list: () => SERVICES.map(preparation),
    save(service, fields, actor, now) {
      serviceKey(service);
      const duration = Number(fields.duration);
      if (!serviceDurations.includes(duration)) throw new InputError('Choose a supported duration.');
      const rawAreas = note(fields.areas ?? '', 800);
      const areas = rawAreas.split(/\r?\n/).map(item => item.trim()).filter(Boolean);
      if (areas.length > 20 || areas.some(item => item.length > 80)) {
        throw new InputError('Enter up to twenty work areas, each at most eighty characters.');
      }
      if (new Set(areas.map(item => item.toLowerCase())).size !== areas.length) {
        throw new InputError('Enter each work area only once.');
      }
      const notes = note(fields.notes ?? '');
      db.prepare(`INSERT INTO service_preparations VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(service) DO UPDATE
        SET duration = excluded.duration, areas = excluded.areas, notes = excluded.notes,
        updated_at = excluded.updated_at, actor = excluded.actor`)
        .run(service, duration, JSON.stringify(areas), notes, now, actor ?? null);
    },
    copyToBooking(id, service) {
      if (!SERVICES.includes(service)) return;
      const { areas, notes } = preparation(service);
      db.prepare('INSERT INTO booking_preparations VALUES (?, ?, ?, ?)').run(id, service, JSON.stringify(areas), notes);
    },
    booking(id) {
      const row = db.prepare('SELECT * FROM booking_preparations WHERE booking_id = ?').get(id);
      return row && { ...row, areas: JSON.parse(row.areas) };
    },
  };
}
