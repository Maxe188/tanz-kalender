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

function isValidDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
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

export async function onRequestPost({ request, env }) {
  let input;
  try {
    input = await request.json();
  } catch {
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
    values[field] = value.trim().slice(0, limit);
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

  if (typeof input.datum !== 'string' || !isValidDate(input.datum)) {
    return jsonResponse({ error: 'Bitte gib ein gültiges Datum im Format JJJJ-MM-TT ein.' }, 400);
  }

  if (!isValidTime(values.einlass) || !isValidTime(values.beginn)) {
    return jsonResponse({ error: 'Bitte gib Uhrzeiten im Format HH:MM ein.' }, 400);
  }

  try {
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
