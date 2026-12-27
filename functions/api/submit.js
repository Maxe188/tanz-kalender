const FIELD_LIMITS = {
  titel: 160,
  einlass: 5,
  beginn: 5,
  ort_name: 160,
  strasse: 200,
  stadt: 100,
  bundesland: 100,
  preis: 100,
  veranstalter: 160,
  beschreibung: 2000
};

const REQUIRED_FIELDS = ['titel', 'art', 'datum', 'ort_name', 'stadt', 'bundesland'];
const EVENT_TYPES = new Set(['ball', 'tanzabend', 'sonstiges']);
const BUNDESLAENDER = new Set([
  'Baden-Württemberg', 'Bayern', 'Berlin', 'Brandenburg', 'Bremen', 'Hamburg',
  'Hessen', 'Mecklenburg-Vorpommern', 'Niedersachsen', 'Nordrhein-Westfalen',
  'Rheinland-Pfalz', 'Saarland', 'Sachsen', 'Sachsen-Anhalt',
  'Schleswig-Holstein', 'Thüringen'
].map((state) => state.toLocaleLowerCase('de-DE')));
const MAX_SUBMISSIONS_PER_HOUR = 3;
const SUBMISSION_WINDOW_SECONDS = 60 * 60;
const MAX_REQUEST_BYTES = 16 * 1024;
const INVALID_BODY = Symbol('invalid-body');

class RequestTooLargeError extends Error {}

function isValidDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) return false;
  const today = new Date().toISOString().slice(0, 10);
  const lastAllowedDate = new Date(`${today}T00:00:00Z`);
  lastAllowedDate.setUTCFullYear(lastAllowedDate.getUTCFullYear() + 2);
  return value >= today && value <= lastAllowedDate.toISOString().slice(0, 10);
}

function isValidTime(value) {
  return value === '' || /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function jsonResponse(body, status) {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' }
  });
}

async function readJsonRequest(request) {
  const contentLength = request.headers.get('Content-Length');
  if (contentLength !== null &&
      (!/^\d+$/.test(contentLength) || Number(contentLength) > MAX_REQUEST_BYTES)) {
    throw new RequestTooLargeError();
  }

  const reader = request.body?.getReader();
  if (!reader) return INVALID_BODY;

  const chunks = [];
  let totalBytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > MAX_REQUEST_BYTES) {
      await reader.cancel();
      throw new RequestTooLargeError();
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

async function hashClientAddress(address, secret) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const digest = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(address));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function allowSubmission(env, request) {
  if (!env.SUBMISSION_RATE_LIMIT_SECRET || env.SUBMISSION_RATE_LIMIT_SECRET.length < 32) {
    return { ok: false, status: 503, error: 'Das Formular ist gerade nicht verfügbar.' };
  }

  const address = request.headers.get('CF-Connecting-IP') || 'unknown';
  const clientHash = await hashClientAddress(address, env.SUBMISSION_RATE_LIMIT_SECRET);
  const now = Math.floor(Date.now() / 1000);
  const resetBefore = now - SUBMISSION_WINDOW_SECONDS;

  await env.DB.prepare(
    `DELETE FROM submission_limits WHERE window_start < ?`
  ).bind(now - 24 * 60 * 60).run();

  const result = await env.DB.prepare(
    `INSERT INTO submission_limits (client_hash, window_start, submissions)
     VALUES (?, ?, 1)
     ON CONFLICT(client_hash) DO UPDATE SET
       submissions = CASE WHEN window_start <= ? THEN 1 ELSE submissions + 1 END,
       window_start = CASE WHEN window_start <= ? THEN excluded.window_start ELSE window_start END
     WHERE window_start <= ? OR submissions < ?
     RETURNING submissions`
  ).bind(
    clientHash,
    now,
    resetBefore,
    resetBefore,
    resetBefore,
    MAX_SUBMISSIONS_PER_HOUR
  ).first();

  return result
    ? { ok: true }
    : { ok: false, status: 429, error: 'Zu viele Meldungen in kurzer Zeit. Bitte versuche es später erneut.' };
}

export async function onRequestPost({ request, env }) {
  if (!request.headers.get('Content-Type')?.toLowerCase().startsWith('application/json')) {
    return jsonResponse({ error: 'Bitte sende ein gültiges Formular.' }, 415);
  }

  let input;
  try {
    input = await readJsonRequest(request);
  } catch (error) {
    if (error instanceof RequestTooLargeError) {
      return jsonResponse({ error: 'Das Formular ist zu groß.' }, 413);
    }
    return jsonResponse({ error: 'Bitte sende ein gültiges Formular.' }, 400);
  }

  if (input === INVALID_BODY) {
    return jsonResponse({ error: 'Bitte sende ein gültiges Formular.' }, 400);
  }

  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return jsonResponse({ error: 'Bitte sende ein gültiges Formular.' }, 400);
  }

  if (typeof input.website === 'string' && input.website.trim()) {
    return jsonResponse({ message: 'Danke für deine Meldung!' }, 200);
  }

  const values = {};
  for (const [field, limit] of Object.entries(FIELD_LIMITS)) {
    const value = input[field] ?? '';
    if (typeof value !== 'string') {
      return jsonResponse({ error: 'Bitte prüfe deine Eingaben.' }, 400);
    }
    const trimmed = value.trim();
    const invalidControlCharacters = field === 'beschreibung'
      ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/
      : /[\u0000-\u001f\u007f-\u009f]/;
    if (trimmed.length > limit || invalidControlCharacters.test(trimmed)) {
      return jsonResponse({ error: 'Bitte prüfe deine Eingaben.' }, 400);
    }
    values[field] = trimmed;
  }

  for (const field of REQUIRED_FIELDS) {
    const value = field === 'art' || field === 'datum'
      ? input[field]
      : values[field];
    if (typeof value !== 'string' || !value.trim()) {
      return jsonResponse({ error: 'Bitte fülle alle Pflichtfelder aus.' }, 400);
    }
  }

  if (!EVENT_TYPES.has(input.art)) {
    return jsonResponse({ error: 'Bitte wähle eine gültige Art der Veranstaltung.' }, 400);
  }

  if (typeof values.bundesland !== 'string' ||
      !BUNDESLAENDER.has(values.bundesland.toLocaleLowerCase('de-DE'))) {
    return jsonResponse({ error: 'Bitte wähle ein gültiges Bundesland aus.' }, 400);
  }

  if (typeof input.datum !== 'string' || !isValidDate(input.datum)) {
    return jsonResponse({ error: 'Bitte gib ein gültiges Datum innerhalb der nächsten zwei Jahre ein.' }, 400);
  }

  if (!isValidTime(values.einlass) || !isValidTime(values.beginn)) {
    return jsonResponse({ error: 'Bitte gib Uhrzeiten im Format HH:MM ein.' }, 400);
  }

  try {
    const limit = await allowSubmission(env, request);
    if (!limit.ok) {
      return jsonResponse({ error: limit.error }, limit.status);
    }

    await env.DB.prepare(
      `INSERT INTO events (
        titel, art, datum, einlass, beginn, ort_name, strasse, stadt,
        bundesland, preis, veranstalter, beschreibung, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`
    ).bind(
      values.titel,
      input.art,
      input.datum,
      values.einlass || null,
      values.beginn || null,
      values.ort_name,
      values.strasse || null,
      values.stadt,
      values.bundesland,
      values.preis || null,
      values.veranstalter || null,
      values.beschreibung || null
    ).run();

    return jsonResponse({ message: 'Danke! Deine Meldung wird vor der Veröffentlichung geprüft.' }, 201);
  } catch {
    return jsonResponse({ error: 'Deine Meldung konnte gerade nicht gespeichert werden. Bitte versuche es später erneut.' }, 500);
  }
}
