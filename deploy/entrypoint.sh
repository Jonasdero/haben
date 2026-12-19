#!/bin/sh
set -eu
cd /app/apps/web
# haben-entrypoint migrate: nur die Migrationen, als eigener Dienst vor der App. Nur er bekommt die Eigentümerverbindung,
# auch als Datei (MIGRATION_DATABASE_URL_FILE); die App startet danach mit HABEN_MIGRATION=extern.
if [ "${1:-}" = migrate ]; then
  exec bun src/server/db/migrate.ts
fi
# Im App-Container bliebe die Datei für den Server lesbar und höbe die getrennten Datenbankrollen auf; der Pfad ist der
# aus compose.override.example.yml, falls jemand das Secret ohne die Variable mit einhängt
if [ -n "${MIGRATION_DATABASE_URL_FILE:-}" ] || [ -e /run/secrets/migration-database-url ]; then
  echo "MIGRATION_DATABASE_URL_FILE und das Secret migration-database-url gehören in einen eigenen Dienst mit" \
    "haben-entrypoint migrate, nicht in die App (docs/installation-konfiguration.md, „Secrets als Dateien“)." >&2
  exit 1
fi
# Mit HABEN_MIGRATION=extern prüft migrate.ts nur Anmeldung und Stand, statt zu migrieren
bun src/server/db/migrate.ts
# Die Eigentümerverbindung gehört nur zum Migrationsschritt, nicht in den Server oder seine Kindprozesse.
# Leer überschreibt auch Buns .env-Nachladen; unset würde die private Adresse erneut einlesen.
export MIGRATION_DATABASE_URL=
# Prüfung beim Update auf das Journal als einzige Quelle (#1116); bei einer Abweichung startet Haben nicht
bun src/server/modules/umstellung/cli.ts
# Passt STORAGE_ENCRYPTION_KEY nicht zu den Belegdateien (verschlüsselt, unverschlüsselt, anderer Schlüssel), startet Haben nicht
bun src/server/modules/betrieb/belegspeicher-start-cli.ts
# ERIC_AUTO_INSTALL=ja: ERiC beim Start von download.elster.de laden, falls es fehlt (Zustimmung zu den Nutzungsbedingungen)
if [ -z "${ERIC_HOME:-}" ] && [ "${ERIC_AUTO_INSTALL:-}" = "ja" ]; then
  bun /app/packages/elster/src/install-cli.ts --lizenz-akzeptiert --nur-wenn-fehlt \
    || echo "ERiC konnte nicht geladen werden; Prüfen und Senden laufen simuliert." >&2
fi
exec bun .output/server/index.mjs
