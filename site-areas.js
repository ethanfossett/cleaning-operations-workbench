import { note } from './operations.js';
import { InputError, requiredText } from './pricing.js';

export const areaKinds = Object.freeze({
  general: 'General', kitchen: 'Kitchen', bathroom: 'Bathroom', living: 'Living area',
  exterior: 'Exterior', office: 'Office', common: 'Common area',
});

function optionalSize(value) {
  if (value == null || value === '') return null;
  if (!/^\d{1,5}$/.test(String(value)) || Number(value) < 1) {
    throw new InputError('Enter a whole number of square feet or leave it blank.');
  }
  return Number(value);
}

function readArea(fields) {
  const name = requiredText(fields.name, 'Area name');
  const kind = fields.kind ?? 'general';
  if (!Object.hasOwn(areaKinds, kind)) throw new InputError('Choose a work area type.');
  const squareFeet = optionalSize(fields.squareFeet);
  const notes = note(fields.notes ?? '');
  return { name, kind, squareFeet, notes };
}

export function openSiteAreas(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS site_areas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      location_id INTEGER NOT NULL REFERENCES service_locations(id),
      name TEXT NOT NULL COLLATE NOCASE,
      kind TEXT NOT NULL,
      square_feet INTEGER CHECK(square_feet > 0),
      notes TEXT NOT NULL,
      archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)),
      version INTEGER NOT NULL DEFAULT 1
    ) STRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS active_area_names
      ON site_areas(location_id, name) WHERE archived = 0;
    CREATE TABLE IF NOT EXISTS booking_area_snapshots (
      booking_id INTEGER PRIMARY KEY REFERENCES bookings(id),
      areas TEXT NOT NULL CHECK(json_valid(areas))
    ) STRICT;
  `);
  const rows = db.prepare('SELECT * FROM site_areas WHERE location_id = ? ORDER BY archived, name, id');
  const read = db.prepare('SELECT * FROM site_areas WHERE location_id = ? AND id = ?');
  const sameName = db.prepare(`
    SELECT id FROM site_areas WHERE location_id = ? AND name = ? COLLATE NOCASE AND archived = 0 AND id <> ?
  `);

  function requireFreeName(location, name, ignore = 0) {
    if (sameName.get(location, name, ignore)) throw new InputError('An active work area already has that name.');
  }

  return {
    rows: location => rows.all(location),
    find: (location, id) => read.get(location, id),
    add(location, fields) {
      const { name, kind, squareFeet, notes } = readArea(fields);
      requireFreeName(location, name);
      return Number(db.prepare(`INSERT INTO site_areas (location_id, name, kind, square_feet, notes)
        VALUES (?, ?, ?, ?, ?)`).run(location, name, kind, squareFeet, notes).lastInsertRowid);
    },
    edit(area, fields) {
      const { name, kind, squareFeet, notes } = readArea(fields);
      if (!area.archived) requireFreeName(area.location_id, name, area.id);
      db.prepare(`UPDATE site_areas SET name = ?, kind = ?, square_feet = ?, notes = ?,
        version = version + 1 WHERE id = ?`).run(name, kind, squareFeet, notes, area.id);
    },
    archive(area, archived) {
      if (!archived) requireFreeName(area.location_id, area.name, area.id);
      db.prepare('UPDATE site_areas SET archived = ?, version = version + 1 WHERE id = ?')
        .run(Number(archived), area.id);
    },
    copyToBooking(booking, location) {
      if (location == null) return;
      const active = rows.all(location).filter(area => !area.archived).map(area => ({
        name: area.name, kind: area.kind, squareFeet: area.square_feet, notes: area.notes,
      }));
      if (active.length) db.prepare('INSERT INTO booking_area_snapshots VALUES (?, ?)')
        .run(booking, JSON.stringify(active));
    },
    fromBooking(booking) {
      const row = db.prepare('SELECT areas FROM booking_area_snapshots WHERE booking_id = ?').get(booking);
      return row ? JSON.parse(row.areas) : [];
    },
  };
}
