import { get, put } from '@vercel/blob';
import seedEntries from '../guestbook.json' with { type: 'json' };

const BLOB_PATH = 'guestbook.json';
const MAX_ENTRIES = 500;
async function readSeedEntries() {
  return Array.isArray(seedEntries) ? seedEntries : [];
}

async function readEntries() {
  const blob = await get(BLOB_PATH, { access: 'private', useCache: false });
  if (!blob || blob.statusCode !== 200) {
    return { entries: await readSeedEntries(), etag: null };
  }
  const storedEntries = await new Response(blob.stream).json();
  if (!Array.isArray(storedEntries)) throw new Error('Format guestbook.json tidak valid.');
  const knownEntries = new Set(storedEntries.map(entry => `${entry.name}\u0000${entry.date}\u0000${entry.message}`));
  const missingSeeds = (await readSeedEntries()).filter(entry => !knownEntries.has(`${entry.name}\u0000${entry.date}\u0000${entry.message}`));
  return { entries: [...storedEntries, ...missingSeeds].slice(-MAX_ENTRIES), etag: blob.etag, needsSeedMerge: missingSeeds.length > 0 };
}

async function writeEntries(entries, etag) {
  const options = {
    access: 'private',
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: 'application/json; charset=utf-8',
    cacheControlMaxAge: 60
  };
  if (etag) options.ifMatch = etag;
  await put(BLOB_PATH, `${JSON.stringify(entries, null, 2)}\n`, options);
}

function sendJson(response, status, body) {
  response.status(status).setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  response.status(status).json(body);
}

export default async function handler(request, response) {
  if (request.method !== 'GET' && request.method !== 'POST') {
    response.setHeader('Allow', 'GET, POST');
    return sendJson(response, 405, { error: 'Metode tidak didukung.' });
  }

  try {
    const current = await readEntries();
    if (request.method === 'GET') {
      if (current.needsSeedMerge) await writeEntries(current.entries, current.etag);
      return sendJson(response, 200, { entries: current.entries });
    }

    let body = request.body;
    if (typeof body === 'string') {
      try { body = JSON.parse(body); } catch { body = null; }
    }
    const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 60) : '';
    const message = typeof body?.message === 'string' ? body.message.trim().slice(0, 400) : '';
    if (!name || !message) {
      return sendJson(response, 400, { error: 'Nama dan doa atau ucapan wajib diisi.' });
    }

    const entries = [...current.entries, {
      name,
      message,
      date: new Date().toISOString().slice(0, 10)
    }].slice(-MAX_ENTRIES);
    await writeEntries(entries, current.etag);
    return sendJson(response, 201, { entries });
  } catch (error) {
    console.error('Guestbook storage error:', error);
    return sendJson(response, 503, {
      error: 'Penyimpanan ucapan belum tersedia. Coba kembali sebentar lagi.'
    });
  }
}
