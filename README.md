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
angezeigt. Zur Veröffentlichung werden sie in der Admin-Seite freigegeben.

## Sicherheit und Verwaltung

Unter **Workers & Pages → Projekt → Settings → Variables and Secrets** diese
Secrets für jede Pages-Umgebung hinterlegen:

- `ADMIN_PASSWORD`: starkes, zufällig generiertes Admin-Passwort mit mindestens
  16 Zeichen (empfohlen: 32 oder mehr zufällige Zeichen).
- `ADMIN_SESSION_SECRET`: mindestens 32 zufällige Bytes als unabhängiger Schlüssel
  zum Signieren der Sitzungen.
- `SUBMISSION_RATE_LIMIT_SECRET`: mindestens 32 zufällige Zeichen als unabhängiger
  Schlüssel zum HMAC-Hashen der IP-Adressen für Formular- und Login-Limits.

Die drei Werte müssen verschieden sein und dürfen nicht im Repository gespeichert
werden. Ohne gültig konfigurierte Secrets bleibt der Admin-Zugang geschlossen.
Fehlerhafte Login-Versuche werden pro IP-HMAC auf fünf Versuche in 15 Minuten
begrenzt; Klartext-IP-Adressen werden nicht gespeichert. Eine erfolgreiche
Anmeldung setzt ein signiertes, 12 Stunden gültiges `__Host-`-Cookie (`HttpOnly`,
`Secure`, `SameSite=Strict`, `Path=/`). Admin-API-Aufrufe prüfen dieses Cookie serverseitig;
Mutation-Requests müssen same-origin sein.

Das ist eine einfache Anmeldung für einen einzelnen Betreiber oder einen kleinen
vertrauenswürdigen Kreis. Es gibt keine getrennten Konten, Nutzerverwaltung oder
Zwei-Faktor-Authentifizierung. Wer mehrere getrennte Identitäten oder MFA braucht,
benötigt einen Identitätsanbieter oder eine eigene Kontenverwaltung.

Die D1-Erweiterungen für die Meldungs- und Loginbegrenzung auf eine bestehende
Datenbank anwenden; das Schema ist idempotent:

```sh
npx wrangler d1 execute waldorf-tanzkalender --remote --file=schema.sql
```

Admin-Seite: `/admin/`. Offene Termine lassen sich freigeben oder ablehnen und
löschen; freigegebene Termine können ebenfalls gelöscht werden. Die öffentliche
Seite bietet eine Monatskalenderansicht und eine Suche, die mit Region- und
Veranstaltungsfiltern kombiniert werden kann. Einreichungen sind auf 16 KiB
begrenzt; Titel und weitere Felder werden serverseitig validiert. Termine müssen
innerhalb der nächsten zwei Jahre liegen. Admin- und API-Antworten werden nicht
vom Service Worker zwischengespeichert.

## Tests

```sh
npm test
```

Das Repository enthält keine Zugangsdaten oder Secrets.
