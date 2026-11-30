import { InputError } from './pricing.js';

export const gridSize = 8;

function integer(value, label, minimum, maximum) {
  if (!/^\d+$/.test(String(value)) || Number(value) < minimum || Number(value) > maximum) {
    throw new InputError(label + ' must be between ' + minimum + ' and ' + maximum + '.');
  }
  return Number(value);
}

export function openTerritory(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS property_pins (
      location_id INTEGER PRIMARY KEY REFERENCES service_locations(id),
      column_number INTEGER NOT NULL CHECK(column_number BETWEEN 1 AND ${gridSize}),
      row_number INTEGER NOT NULL CHECK(row_number BETWEEN 1 AND ${gridSize})
    ) STRICT;
    CREATE TABLE IF NOT EXISTS zone_travel_times (
      from_zone INTEGER NOT NULL REFERENCES service_zones(id),
      to_zone INTEGER NOT NULL REFERENCES service_zones(id),
      minutes INTEGER NOT NULL CHECK(minutes BETWEEN 0 AND 360),
      PRIMARY KEY (from_zone, to_zone)
    ) STRICT;
  `);
  const findZone = db.prepare('SELECT id FROM service_zones WHERE id = ?');

  function zone(value) {
    const id = integer(value, 'Zone', 1, Number.MAX_SAFE_INTEGER);
    if (!findZone.get(id)) throw new InputError('Select an existing zone.');
    return id;
  }

  return {
    pins() {
      return db.prepare(`SELECT p.*, l.reference, l.customer_id, z.name AS zone_name, c.name AS customer_name
        FROM property_pins p JOIN service_locations l ON l.id = p.location_id
        JOIN customers c ON c.id = l.customer_id
        LEFT JOIN property_profiles f ON f.location_id = l.id
        LEFT JOIN service_zones z ON z.id = f.zone_id
        ORDER BY p.row_number, p.column_number, l.id`).all();
    },
    savePin(id, fields) {
      if (fields.column === '' && fields.row === '') {
        db.prepare('DELETE FROM property_pins WHERE location_id = ?').run(id);
        return;
      }
      const column = integer(fields.column, 'Map column', 1, gridSize);
      const row = integer(fields.row, 'Map row', 1, gridSize);
      db.prepare(`INSERT INTO property_pins VALUES (?, ?, ?) ON CONFLICT(location_id)
        DO UPDATE SET column_number = excluded.column_number, row_number = excluded.row_number`)
        .run(id, column, row);
    },
    travelTimes() {
      return db.prepare('SELECT * FROM zone_travel_times ORDER BY from_zone, to_zone').all();
    },
    saveTravel(fields) {
      const from = zone(fields.from);
      const to = zone(fields.to);
      if (fields.minutes === '') {
        db.prepare('DELETE FROM zone_travel_times WHERE from_zone = ? AND to_zone = ?').run(from, to);
        return;
      }
      const minutes = integer(fields.minutes, 'Travel minutes', 0, 360);
      db.prepare(`INSERT INTO zone_travel_times VALUES (?, ?, ?) ON CONFLICT(from_zone, to_zone)
        DO UPDATE SET minutes = excluded.minutes`).run(from, to, minutes);
    },
  };
}
