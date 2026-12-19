# Waldorf Tanzkalender
Statische Seite in public/, Cloudflare Pages Functions in functions/api/, D1-Datenbank.
Kein Framework, kein Build-Schritt. Texte und Oberfläche auf Deutsch.
Design: dunkelrot-schwarz, (Glasflächen), kompakte Karten, mobil zuerst, (PWA).

## Testen
- Lokal: npx wrangler pages dev (Datenbank lokal, schema.sql und seed.sql)

## Regeln
- Niemals wrangler-Befehle mit --remote ausführen und niemals direkt auf main pushen.
- Für jede Änderung einen eigenen Branch anlegen.
- API-Vertrag nicht ändern ohne Rückfrage: GET /api/events, POST /api/submit.
- Keine Geheimnisse (Tokens, Schlüssel) ins Repository schreiben.
