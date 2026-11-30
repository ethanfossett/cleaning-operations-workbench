import { InputError, requiredText } from './pricing.js';
import { note } from './operations.js';

export const maxJobFileBytes = 512 * 1024;
const maxFilesPerJob = 6;
const imageTypes = new Map([
  ['image/png', { extension: 'png', header: Buffer.from('89504e470d0a1a0a', 'hex') }],
  ['image/jpeg', { extension: 'jpg', header: Buffer.from('ffd8ff', 'hex') }],
]);

export async function readJobFileUpload(request) {
  const contentType = request.headers['content-type'] ?? '';
  if (!/^multipart\/form-data;/i.test(contentType)) {
    throw new InputError('Use the job file upload form.');
  }
  const limit = maxJobFileBytes + 16384;
  if (Number(request.headers['content-length']) > limit) {
    request.resume();
    throw new InputError('Choose an image no larger than 512 KB.');
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) {
      request.resume();
      throw new InputError('Choose an image no larger than 512 KB.');
    }
    chunks.push(chunk);
  }
  let fields;
  try {
    fields = await new Response(Buffer.concat(chunks), {
      headers: { 'Content-Type': contentType },
    }).formData();
  } catch {
    throw new InputError('The upload could not be read. Choose an image and try again.');
  }
  const image = fields.get('image');
  if (!(image instanceof File) || image.size === 0 || image.size > maxJobFileBytes) {
    throw new InputError('Choose an image no larger than 512 KB.');
  }
  return {
    label: fields.get('label'),
    notes: fields.get('notes') ?? '',
    type: image.type,
    bytes: Buffer.from(await image.arrayBuffer()),
  };
}

export function openJobFiles(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS booking_files (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      booking_id INTEGER NOT NULL REFERENCES bookings(id),
      label TEXT NOT NULL,
      notes TEXT NOT NULL,
      media_type TEXT NOT NULL CHECK(media_type IN ('image/png', 'image/jpeg')),
      image BLOB NOT NULL CHECK(length(image) BETWEEN 1 AND ${maxJobFileBytes}),
      uploaded_by TEXT NOT NULL,
      uploaded_at TEXT NOT NULL,
      removed_by TEXT,
      removed_at TEXT
    ) STRICT;
    CREATE INDEX IF NOT EXISTS booking_files_by_job ON booking_files(booking_id, id);
  `);
  const metadata = `SELECT id, label, notes, media_type, length(image) AS byte_size,
    uploaded_by, uploaded_at, removed_by, removed_at FROM booking_files WHERE booking_id = ? ORDER BY id DESC`;
  return {
    list: booking => db.prepare(metadata).all(booking),
    get(booking, id) {
      const row = db.prepare(`SELECT id, media_type, image FROM booking_files
        WHERE booking_id = ? AND id = ? AND removed_at IS NULL`).get(booking, id);
      return row && { ...row, extension: imageTypes.get(row.media_type).extension };
    },
    add(booking, fields, actor, date) {
      const label = requiredText(fields.label, 'File label');
      const notes = note(fields.notes);
      const header = imageTypes.get(fields.type)?.header;
      if (!header || !Buffer.isBuffer(fields.bytes) || fields.bytes.length <= header.length
          || fields.bytes.length > maxJobFileBytes || !fields.bytes.subarray(0, header.length).equals(header)) {
        throw new InputError('Choose a PNG or JPEG image no larger than 512 KB.');
      }
      const active = db.prepare('SELECT count(*) AS count FROM booking_files WHERE booking_id = ? AND removed_at IS NULL')
        .get(booking).count;
      if (active >= maxFilesPerJob) throw new InputError('Each booking can have up to six active files.');
      const result = db.prepare(`INSERT INTO booking_files
        (booking_id, label, notes, media_type, image, uploaded_by, uploaded_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(booking, label, notes, fields.type, fields.bytes, actor, date);
      return Number(result.lastInsertRowid);
    },
    remove(booking, id, actor, date) {
      // Keep the historical label and author while releasing most of the blob's pages.
      return db.prepare(`UPDATE booking_files SET removed_by = ?, removed_at = ?, image = X'00'
        WHERE booking_id = ? AND id = ? AND removed_at IS NULL`).run(actor, date, booking, id).changes > 0;
    },
  };
}
