export async function onRequestGet({ env }) {
  try {
    const { results } = await env.DB.prepare(
      `SELECT id, titel, art, datum, einlass, beginn, ort_name, strasse,
              stadt, bundesland, preis, veranstalter, beschreibung
       FROM events
       WHERE status = 'approved' AND datum >= date('now', '-1 day')
       ORDER BY datum ASC, beginn ASC`
    ).all();

    return Response.json(
      { events: results },
      { headers: { 'Cache-Control': 'public, max-age=300' } }
    );
  } catch {
    return Response.json(
      { error: 'Die Termine konnten gerade nicht geladen werden.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
