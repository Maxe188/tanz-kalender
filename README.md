# Waldorf Tanzkalender

Eine kleine, deutschsprachige Übersicht für Tanzveranstaltungen und Bälle an
Waldorfschulen. Der Name ist ein Platzhalter und kann in
`public/index.html` im `<title>` und in der Überschrift geändert werden.

## Technik

- Statisches Frontend ohne Framework oder Build-Schritt in `public/`
- Cloudflare Pages Functions unter `functions/api/`
- Cloudflare D1 (SQLite) mit Schema in `schema.sql` und Beispieldaten in `seed.sql`

## Einrichten

1. Mit Wrangler eine D1-Datenbank mit dem in der Konfiguration angegebenen Namen
   `waldorf-tanzkalender` anlegen und die ausgegebene ID in `wrangler.toml` als
   `database_id` eintragen:

   ```sh
   npx wrangler d1 create waldorf-tanzkalender
   ```

2. Schema und Beispieldaten einspielen:

   ```sh
   npx wrangler d1 execute waldorf-tanzkalender --file=schema.sql
   npx wrangler d1 execute waldorf-tanzkalender --file=seed.sql
   ```

3. Das Projekt als Cloudflare-Pages-Projekt verbinden. Als Build-Ausgabeverzeichnis
   ist `./public` konfiguriert; ein Build-Befehl ist nicht erforderlich.

Gemeldete Termine erhalten zunächst den Status `pending` und werden nicht öffentlich
angezeigt. Zur Veröffentlichung muss der Status nach einer Prüfung in D1 auf
`approved` gesetzt werden. Das Repository enthält keine Zugangsdaten oder Secrets.
