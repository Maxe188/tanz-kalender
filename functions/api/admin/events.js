import { authJson, verifyAdminSession } from '../../_lib/admin-session.js';

const EVENT_FIELDS = `id, titel, art, datum, einlass, beginn, ort_name, strasse,
  stadt, bundesland, preis, veranstalter, beschreibung, status, created_at`;

function jsonResponse(body, status = 200) {
  return authJson(body, status);
}

async function authorize(request, env) {
  const session = await verifyAdminSession(request, env);
  return session.ok ? null : jsonResponse({ error: session.error }, session.status);
}

export async function onRequestGet({ request, env }) {
  const denied = await authorize(request, env);
  if (denied) return denied;

  try {
    const { results } = await env.DB.prepare(
      `SELECT ${EVENT_FIELDS} FROM events ORDER BY
       CASE status WHEN 'pending' THEN 0 ELSE 1 END, datum ASC, created_at ASC`
    ).all();
    return jsonResponse({ events: results });
  } catch {
    return jsonResponse({ error: 'Die Termine konnten gerade nicht geladen werden.' }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  const denied = await authorize(request, env);
  if (denied) return denied;

  if (request.headers.get('Origin') !== new URL(request.url).origin) {
    return jsonResponse({ error: 'Ungültige Anfrage.' }, 403);
  }
  if (!request.headers.get('Content-Type')?.toLowerCase().startsWith('application/json')) {
    return jsonResponse({ error: 'Bitte sende eine gültige Anfrage.' }, 415);
  }

  let input;
  try {
    input = await request.json();
  } catch {
    return jsonResponse({ error: 'Bitte sende eine gültige Anfrage.' }, 400);
  }

  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      !Number.isSafeInteger(input.id) || input.id < 1 ||
      !['approve', 'delete'].includes(input.action)) {
    return jsonResponse({ error: 'Bitte prüfe deine Auswahl.' }, 400);
  }

  try {
    const result = input.action === 'approve'
      ? await env.DB.prepare(
        `UPDATE events SET status = 'approved' WHERE id = ? AND status = 'pending'`
      ).bind(input.id).run()
      : await env.DB.prepare(`DELETE FROM events WHERE id = ?`).bind(input.id).run();

    if (!result.meta?.changes) {
      return jsonResponse({ error: 'Der Termin wurde nicht gefunden oder bereits bearbeitet.' }, 409);
    }
    return jsonResponse({ message: input.action === 'approve' ? 'Termin freigegeben.' : 'Termin gelöscht.' });
  } catch {
    return jsonResponse({ error: 'Die Änderung konnte gerade nicht gespeichert werden.' }, 500);
  }
}
