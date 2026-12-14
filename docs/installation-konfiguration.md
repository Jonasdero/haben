---
title: "Datenbankrollen, Umgebungsvariablen und Datenablage"
description: >-
  Getrennte Datenbankrollen für App und Migrationen, alle Umgebungsvariablen von Haben und wo Datenbank, Belege, ERiC und Backups liegen.
---

# Konfiguration

## Getrennte Datenbankrollen

`DATABASE_URL` ist die Anmeldung des laufenden Servers, `MIGRATION_DATABASE_URL` der Eigentümerzugang für Migrationen und Rechtevergabe; der Server erhält diese Adresse nicht. So kann die App lesen und schreiben, aber die GoBD-Sperren nicht abschalten und nichts an den Triggern vorbei ins Audit-Log oder in die Siegel schreiben, auch nicht nach einer Lücke im Code. Die Rollenverwaltung bleibt beim Betreiber: Der App-Start legt keine Rolle an und ändert kein Passwort.

Neue Installationen verwenden die beiden Verbindungen aus den Vorlagen. [`createuser`](https://www.postgresql.org/docs/18/app-createuser.html) fragt das Passwort der App-Rolle verdeckt ab; nimm ein eigenes Passwort aus Buchstaben und Ziffern, dasselbe wie in `DATABASE_URL`. Der Datenbanknutzer `haben` bleibt Eigentümer und Betreiberzugang für Backup, Restore und PostgreSQL-Upgrade.

- Ohne `MIGRATION_DATABASE_URL` startet eine bestehende Installation weiter mit dem bisherigen Zugang; **Einstellungen › Prüfung und Betrieb** warnt vor dessen weitergehenden Rechten.
- Mit Trennung startet die App nicht, wenn ihr Zugang zu viele Rechte hat (etwa Superuser, Rollenverwaltung, Eigentümerrechte) oder per Login-Vorgabe `session_replication_role=replica` die Trigger ausschaltet. Korrigiere dann die Rolle; Haben überschreibt sie nicht.

**Bestehende Installation umstellen:**

1. Backup anlegen und die App stoppen.
2. Die Rolle einmal mit dem `createuser`-Befehl aus [Docker Compose](installation.md#docker-compose) bzw. [Quadlets › Starten](installation.md#starten) anlegen.
3. Compose: die bisherige Datenbankadresse in `MIGRATION_DATABASE_URL` übernehmen und `DATABASE_URL` auf den neuen App-Zugang setzen. Quadlets: den bisherigen Wert von `haben-database-url` als neues Secret `haben-migration-database-url` anlegen, `haben-database-url` durch den App-Zugang ersetzen, die vorbereitete Secret-Zeile in `haben-app.container` einkommentieren und `systemctl --user daemon-reload`.
4. Die App starten und unter **Einstellungen › Prüfung und Betrieb** den Stand der Verbindung und **Kette prüfen** kontrollieren. Buchungen und Siegel bleiben erhalten.

**Extern verwaltete Datenbank, etwa CloudNativePG:**

- Der Operator stellt beide Anmeldungen für dieselbe Datenbank bereit, die nur Haben nutzt. Die Eigentümerrolle braucht weder Superuser noch `CREATEROLE`, muss aber Eigentümer der Haben-Objekte sein und Schema- und Datenbankrechte vergeben können; die App-Rolle ist nicht Mitglied in ihr.
- Unsichere Rechte, die die App-Rolle direkt oder geerbt hat, entfernt der Operator vorher, auch Ausführungsrechte auf [Serverdateifunktionen wie `lo_import` und `lo_export`](https://www.postgresql.org/docs/18/lo-funcs.html), Schreibrechte auf `audit_log`, `audit_chain`, `seals`, `seal_formats`, `seal_documents` und `seal_contents` über `PUBLIC` oder eine andere Rolle und Ausführungsrechte auf Triggerfunktionen über eine andere Rolle. Die übrigen Tabellen-, Sequenz- und Funktionsrechte vergibt Haben nach jeder Migration selbst.
- Ein Eigentümer ohne `CREATEDB` reicht zum Migrieren, aber nicht für die eingebauten Restore-Werkzeuge, die Wegwerf-Datenbanken anlegen. Dafür einen berechtigten Zugang bereitstellen oder Sicherung und Wiederherstellung des Operators verwenden.
- Ein Pooler wie PgBouncer muss im Sitzungsmodus laufen (`pool_mode = session`); im Transaktionsmodus scheitern Migration und Server.

## Umgebungsvariablen

Die App prüft ihre Variablen; ein Fehler steht im Log von `haben-app`.

| Variable | Pflicht | Bedeutung | Beispiel |
| --- | --- | --- | --- |
| `DATABASE_URL` | ja | Echte PostgreSQL-Anmeldung der App; ohne zweite Adresse auch für Migrationen | `postgres://haben_app:…@haben-db:5432/haben` |
| `MIGRATION_DATABASE_URL` | nein | Eigentümerverbindung nur für Migrationen und Rechtevergabe, siehe [Getrennte Datenbankrollen](#getrennte-datenbankrollen) | `postgres://haben:…@haben-db:5432/haben` |
| `BETTER_AUTH_SECRET` | ja | Geheimnis für Sitzungen und Verschlüsselung der Authenticator-Schlüssel und Wiederherstellungscodes, mindestens 32 Zeichen | Ausgabe von `openssl rand -base64 32` |
| `BETTER_AUTH_URL` | ja | Öffentliche Adresse, unter der Haben im Browser läuft. Bestimmt die Domain der Passkeys | `https://haben.example.de` |
| `OIDC_ONLY` | nein | Betriebsart: `false` (Vorgabe) ausschließlich lokale Anmeldung, `true` ausschließlich SSO. Andere Werte verhindern den Start | `false` |
| `OIDC_ISSUER` | bei `OIDC_ONLY=true` | Exakter Issuer des Anbieters; im Standardmodus ohne Wirkung | `https://auth.example.de` |
| `OIDC_CLIENT_ID` | bei `OIDC_ONLY=true` | ID des vertraulichen Clients | `haben` |
| `OIDC_CLIENT_SECRET` | bei `OIDC_ONLY=true` | Ursprüngliches Clientsecret, kein Hash | – |
| `OIDC_DISPLAY_NAME` | nein | Anzeigename der SSO-Anmeldung | `Authelia` |
| `OIDC_SCOPES` | nein | Scopes mit Leerzeichen; `openid` ist Pflicht, siehe unten | `openid profile email groups` |
| `OIDC_GROUPS_CLAIM` | nein | Name des Gruppen-Claims in UserInfo oder ID-Token, ein einzelner Name oder eine URL, kein Ausdruck. Vorgabe `groups` | `groups` |
| `OIDC_GROUP_INHABER` | bei `OIDC_ONLY=true` | Gruppe, deren Mitglieder Inhaber sind (exakt, groß-/kleinschreibungssensitiv) | `haben-inhaber` |
| `OIDC_GROUP_STEUERBERATUNG` | bei `OIDC_ONLY=true` | Gruppe für den Lesezugang der Steuerberatung; muss sich von der Inhaber-Gruppe unterscheiden | `haben-steuerberatung` |
| `HABEN_ENCRYPTION_KEY` | ja | Genau 32 Byte, base64-kodiert. Verschlüsselt ELSTER-Zertifikat, Zugangsdaten und die API-Schlüssel für Lexoffice und sevDesk | Ausgabe von `openssl rand -base64 32` |
| `HABEN_SETUP_CODE` | nein | Fester Einrichtungscode für das Anlegen des Kontos (mindestens 8 Zeichen). Ohne ihn erzeugt Haben bei jedem Start einen neuen und schreibt ihn ins Log, solange es kein Konto gibt | `mein-einrichtungscode` |
| `HABEN_CSP` | nein | Standard `report-only`. Prüfe in der Browserkonsole, ob deine Seiten beim normalen Gebrauch Verstöße gegen die Content-Security-Policy melden. Mit `enforce` blockiert der Browser Verstöße. Meldungen bleiben im Browser. | `enforce` |
| `HABEN_TRUSTED_PROXIES` | nein | Proxys, deren `X-Forwarded-For` für die Client-Adresse zählt, als Adressen oder Netze mit Komma; ersetzt die Vorgabe (ein Proxy aus Loopback oder einem privaten Netz). Wann du sie brauchst: [Eigener Reverse Proxy](installation.md#x-forwarded-for) | `203.0.113.10, 2001:db8::/48` |
| `HABEN_ABWEICHUNG_UEBERNEHMEN` | nein | Jahre (mit Komma), deren Abweichung bei der Prüfung beim Update auf das Journal ausdrücklich übernommen wird; ohne sie startet Haben bei einer Abweichung nicht, siehe [Update auf das Journal](installation-backup.md#update-auf-das-journal) | `2026` |
| `ERIC_HOME` | nein | Verzeichnis eines von Hand entpackten ERiC-Pakets; hat Vorrang vor dem heruntergeladenen. Ohne beides werden Prüfen und Senden simuliert | `/opt/eric` |
| `ERIC_DIR` | nein | Ziel für das von Haben heruntergeladene ERiC. Standard `data/eric`; im Image `/var/lib/haben/eric` (Volume) | `/var/lib/haben/eric` |
| `ERIC_AUTO_INSTALL` | nein | `ja`: fehlt ERiC, lädt der Container es beim Start (Zustimmung zu den Nutzungsbedingungen) | `ja` |
| `ERIC_VERSION` | nein | Version, die `ERIC_AUTO_INSTALL` bzw. `install-cli.ts` ohne Versionsangabe lädt. Standard ist die von Haben vorgeschlagene | `45.2.6.0` |
| `ERIC_SHA256` | nein | Erwartete SHA-256 des ERiC-Pakets (64 Hex-Zeichen). Stimmt sie nicht, bricht die Installation ab. Die Prüfsumme eines Downloads steht danach im Log und in `HABEN_ERIC_SHA256` im ERiC-Verzeichnis | `3f5a…` |
| `ERIC_LOG_DIR` | nein | Logverzeichnis für ERiC. Ohne Angabe das temporäre Verzeichnis; im Image `/var/lib/haben/eric-log` | `/var/lib/haben/eric-log` |
| `ERIC_WORKER_COMMAND` | nein | Befehl, der den ERiC-Worker statt der eigenen Laufzeit startet; `worker.ts` kommt als letztes Argument dazu. Mehrere Wörter durch Leerzeichen getrennt, ohne Anführungszeichen. Für ELSTER auf arm64 das Skript aus `deploy/eric-x86_64/einrichten.sh`, siehe [ELSTER auf arm64](installation-anbindungen.md#elster-auf-arm64) | `/opt/haben-x86_64/worker.sh` |
| `ELSTER_HERSTELLER_ID` | nein | Eigene Hersteller-ID, genau fünf Ziffern. Mit ERiC nötig für Prüfen, Test- und Echtübermittlung; ohne ERiC läuft alles simuliert | `12345` |
| `DOCUMENTS_DIR` | nein | Ablage der Belegdateien. Standard `data/belege` (relativ zum Arbeitsverzeichnis); im Image `/var/lib/haben/belege` | `/var/lib/haben/belege` |
| `ANTHROPIC_API_KEY` | nein | Schaltet die KI-Auslesung von Belegen mit Claude ein. Ohne sie lässt sich der Schlüssel in den Einstellungen eintragen; mit ihr (oder `EXTRACTION_BASE_URL`, `EXTRACTION_PROVIDER`) nicht | `sk-ant-…` |
| `EXTRACTION_BASE_URL` | nein | Basis-URL eines KI-Dienstes mit OpenAI-kompatibler Schnittstelle, selbst betrieben (Ollama) oder in der Cloud (OpenRouter, OpenAI, …). Ist sie gesetzt, liest nur dieser Dienst Belege aus, auch wenn `ANTHROPIC_API_KEY` gesetzt ist ([OpenAI-kompatible Schnittstelle](installation-anbindungen.md#ki-auslesung-über-openai-kompatible-schnittstelle)) | `http://host.docker.internal:11434/v1`, `https://openrouter.ai/api/v1` |
| `EXTRACTION_MODEL` | mit `EXTRACTION_BASE_URL` | Name des Vision-Modells beim Dienst, so wie der Dienst ihn schreibt. Fehlt er, startet die App nicht | `qwen2.5vl:7b` |
| `EXTRACTION_API_KEY` | nein | Schlüssel des Dienstes, falls er einen verlangt; geht als `Authorization: Bearer …` mit | `…` |
| `EXTRACTION_PROVIDER` | nein | Anbieter ausdrücklich wählen: `anthropic` oder `openai-compatible`. Ohne Angabe gilt der eigene Dienst, sobald `EXTRACTION_BASE_URL` gesetzt ist | `openai-compatible` |
| `EXTRACTION_TIMEOUT_SECONDS` | nein | Wartezeit auf den eigenen Dienst je Beleg, 5 bis 3600. Standard `300` | `600` |
| `EXTRACTION_MAX_PAGES` | nein | So viele PDF-Seiten gehen höchstens als Bild an den eigenen Dienst, 1 bis 20. Standard `4` | `2` |
| `EXTRACTION_INPUT` | nein | Was bei PDFs an den eigenen Dienst geht: `text-und-bild` (Text der Seiten aus der Textschicht und Seitenbilder), `text` (nur Text, für ein reines Textmodell) oder `bild` (nur Seitenbilder). Standard `text-und-bild`, siehe [KI-Auslesung](belege.md#ki-auslesung) | `text` |
| `EXTRACTION_EXTRA_BODY` | nein | Zusätzliche Felder im Request-Body an den eigenen Dienst, als JSON-Objekt. Für Modelle, die sonst ihr Antwortbudget mit Denken verbrauchen (`reasoning_tokens`), etwa DeepSeek über ein Gateway: `{"reasoning_effort":"none"}`. `model`, `messages`, `stream` und `response_format` setzt Haben selbst und überschreibt sie. Ohne Angabe geht der Body unverändert raus, siehe [KI-Auslesung](belege.md#ki-auslesung) | `{"reasoning_effort":"none"}` |
| `LAYOUTS_MAX_COUNT` | nein | Höchstzahl eigener Belegvorlagen ([Eigene Belegvorlagen](belegvorlagen.md)), damit niemand die Installation überlädt. Ohne Angabe unbegrenzt | `20` |
| `LAYOUTS_MAX_MB` | nein | Speicher für eigene Belegvorlagen in MB, Quelltexte und freigegebene Pakete zusammen. Ohne Angabe unbegrenzt; eine einzelne Vorlage hat höchstens 256 KB | `50` |
| `LAYOUTS_PACKAGES_URL` | nein | Andere Quelle für die Typst-Pakete eigener Belegvorlagen, etwa ein Spiegel ohne Zugang ins Internet; darunter je Paket `<name>-<version>.tar.gz`. Standard `https://packages.typst.org/preview` | `https://spiegel.example/typst/preview` |
| `HABEN_SCHEDULER` | nein | `off` schaltet die stündlichen [Hintergrundjobs](installation-ueberwachung.md) ab, etwa für eine zweite Instanz auf derselben Datenbank; eine Instanz auf der Datenbank muss sie laufen lassen | `off` |
| `HABEN_LOG_LEVEL` | nein | Ab welcher Stufe der Server ins Log schreibt: `debug`, `info`, `warn` oder `error`. Standard `info`. Bei `debug` meldet jeder Hintergrundjob Start, Dauer und Ergebnis, auch einen Lauf ohne Ergebnis. IBANs, Bearer-Tokens und SQL-Parameter stehen auf keiner Stufe im Log | `debug` |
| `HABEN_LOG_FORMAT` | nein | `text` (Standard): eine Meldung je Zeile, bei einem „Interner Fehler“ mit Fehler-ID und Stack darunter. `json`: ein Objekt je Zeile mit `time`, `level`, `component` und `msg`, lesbar für Loki, Graylog, journald und andere; `component` nennt etwa den Hintergrundjob wie in den [Metriken](installation-ueberwachung.md) | `json` |
| `HABEN_METRICS_TOKEN` | nein | Bearer-Token für die [Metriken für Prometheus](installation-ueberwachung.md) unter `/api/metrics`, mindestens 32 Zeichen. Ohne ihn gibt es den Endpunkt nicht | `openssl rand -hex 32` |
| `HABEN_UPDATE_CHECK` | nein | `off` schaltet die Abfrage der neuesten Version für Einstellungen › Prüfung und Betrieb › Version ab, etwa für Instanzen ohne Internet; die Karte zeigt dann nur die installierte Version. Sonst fragt der Server höchstens einmal am Tag bei GitHub (`api.github.com`) nach dem neuesten stabilen Release, nach einem Neustart beim ersten Öffnen der Karte erneut, ohne Cookie, Token oder Angabe zur Instanz | `off` |
| `HABEN_EVATR` | nein | `off` schaltet die [Bestätigung ausländischer USt-IdNrn. beim BZSt](kontakte.md#ust-idnr-beim-bzst-bestätigen) ab, etwa für Instanzen ohne Internet. Sonst fragt der Server `api.evatr.vies.bzst.de` nur zu ausländischen USt-IdNrn. | `off` |
| `HABEN_FIRMEN` | nein | Instanzen der eigenen Firmen für die Zeile „Firma wechseln“ in der Navigation: Name und Adresse je Firma, Format unter [Firma wechseln](installation-instanzen.md#firma-wechseln) | siehe dort |
| `HABEN_FIRMENPORTAL_URL` | nein | Nur mit SSO: Adresse des Firmenportals, in das die Zeile „Zum Firmenportal“ führt, statt „Firma wechseln“ mit der Liste aus `HABEN_FIRMEN` (nicht beides), siehe [Firmenportal](installation-instanzen.md#firmenportal) | – |
| `HABEN_BETREIBER_NAME` | nein | Nur für Instanzen, die du für andere betreibst: Name des Betreibers, höchstens 80 Zeichen. Haben zeigt unten in der Navigation und auf der Anmeldeseite „Betrieben von …“, siehe [Für andere betreiben](installation-instanzen.md#für-andere-betreiben). Ohne die Variable steht die Zeile nicht da | `Muster Hosting` |
| `HABEN_BETREIBER_SUPPORT_URL`, `HABEN_BETREIBER_IMPRESSUM_URL`, `HABEN_BETREIBER_DATENSCHUTZ_URL` | nein | Links des Betreibers zu Support, Impressum und Datenschutzerklärung, neben dem Namen in Navigation und Anmeldeseite. Jede Adresse wirkt für sich und öffnet in einem neuen Tab. Nur `https://`-Adressen ohne Zugangsdaten; andere lassen Haben nicht starten. „Quellcode (AGPL)“ bleibt immer sichtbar. Die Vorlagen für Synology, TrueNAS und Unraid reichen sie nicht durch | `https://muster-hosting.example/impressum` |
| `ENABLE_BANKING_APP_ID` | nein | Application ID der Enable-Banking-Anwendung. Schaltet zusammen mit dem Schlüssel den automatischen Kontoabruf ein. Einfacher: unter Einstellungen › Bank hochladen; das geht dann vor | `0b7c3f1e-…` |
| `ENABLE_BANKING_KEY_FILE` | nein | Pfad zum privaten Schlüssel (PEM) der Anwendung. Bei Compose und Quadlets fest `/run/secrets/enablebanking.pem` | `/run/secrets/enablebanking.pem` |
| `ENABLE_BANKING_KEY` | nein | Alternativ der Schlüssel selbst; Zeilenumbrüche als `\n` erlaubt | `-----BEGIN PRIVATE KEY-----\n…` |
| `FINTS_PRODUKT_ID` | nein | Eigene Registrierungsnummer der Deutschen Kreditwirtschaft für den Kontoabruf über FinTS, bis 25 Buchstaben und Ziffern. Nur für einen eigenen Build nötig: Das offizielle Image bringt eine mit, eine hier gesetzte geht ihr vor ([Eigene Nummer](installation-anbindungen.md#eigene-nummer)) | `<Registrierungsnummer>` |
| `EBAY_DELETION_URL` | nein | Exakte öffentliche HTTPS-Adresse des optionalen [Kontolöschungs-Empfangs](bank-ebay-kontoloeschungen.md), ohne Query, Fragment oder Zugangsdaten. Im Normalbetrieb gemeinsam mit Prüf-Token und eindeutig zugeordneter eBay-Verbindung. | `https://meldungen.example.de/api/eingang/ebay-kontoloeschung` |
| `EBAY_DELETION_TOKEN` | nein | Derselbe Prüf-Token wie im eBay Developer Portal: 32–80 Buchstaben, Ziffern, `_` oder `-`. Geheim halten. | Ausgabe von `openssl rand -hex 32` |
| `EBAY_DELETION_SETUP` | nein | Nur für den Erstaufbau einer neuen Production-App: Mit `true`, URL und Prüf-Token ausschließlich die Challenge beantworten. POST bleibt im Einrichtungsmodus 404. Nach Aktivierung des Keysets und Einrichtung der Verbindung wieder entfernen. Standard `false`. | `true` |
| `EBAY_DELETION_CONNECTION_ID` | nein | Optionale feste Vorgabe für bestehende Installationen: UUID einer eBay-Verbindung derselben Entwickler-App und Umgebung. Ohne Vorgabe ordnet Haben eine einzelne Verbindung automatisch zu; bei mehreren wählst du unter Geld › Verbindungen. | UUID der Verbindung |
| `LEXOFFICE_API_URL` | nein | Andere Basis-URL der Lexware-Office-API. Standard `https://api.lexware.io/v1` | `https://api.lexoffice.io/v1` |
| `SEVDESK_API_URL` | nein | Andere Basis-URL der sevDesk-API, nur zum Testen oder falls sevDesk die Adresse ändert. Standard `https://my.sevdesk.de/api/v1`; Ablauf in [Umzug aus sevDesk](sevdesk.md) | `https://my.sevdesk.de/api/v1` |

**Die Schlüssel getrennt vom Server sichern und bei einer Wiederherstellung beibehalten**, siehe [Backup und Wiederherstellen](installation-backup.md#backup-und-wiederherstellen). `BETTER_AUTH_SECRET` und `HABEN_ENCRYPTION_KEY` ersetzen einander nicht.

Bei Compose setzt `compose.yml` diese Variablen aus `.env` (`DATABASE_URL` und `MIGRATION_DATABASE_URL` wie eingetragen, ohne `DATABASE_URL` den bisherigen Zugang aus `DB_PASSWORD`; `BETTER_AUTH_URL` aus `DOMAIN`, `BETTER_AUTH_SECRET` aus `AUTH_SECRET`, `HABEN_ENCRYPTION_KEY` aus `ENCRYPTION_KEY`). Bei den Quadlets kommen die geheimen Werte aus Podman Secrets, der Rest aus `haben.env`; für den Datenbank-Container setzt das Quadlet `POSTGRES_USER=haben` und `POSTGRES_DB=haben`, das Passwort kommt aus dem Secret `haben-db-password`.

In den App-Container reicht `compose.yml` nur die Variablen durch, die dort unter `app` › `environment` stehen. Alle anderen, etwa `HABEN_TRUSTED_PROXIES` oder `HABEN_LOG_FORMAT`, wirken in `.env` allein nicht; trag sie in der `compose.override.yml` beim Dienst `app` unter `environment` ein. Bei den Quadlets gelten alle Zeilen aus `haben.env`.

## Datenablage

| Was | Wo |
| --- | --- |
| Buchungen, Rechnungen (XML), die PDFs der Dokumente aus der Zeit vor der Ablage im Belegverzeichnis, Voranmeldungen mit ERiC-Protokoll, Audit-Log, verschlüsseltes ELSTER-Zertifikat, verschlüsselte API-Schlüssel für Lexoffice und sevDesk | PostgreSQL, Volume `haben-db` |
| Belegdateien, aus Lexoffice übernommene Dateien und die PDFs der seither erzeugten Rechnungen, Angebote, Auftragsbestätigungen, Lieferscheine, Mahnungen und Lohnabrechnungen | Volume `haben-belege` (`DOCUMENTS_DIR`), abgelegt unter dem SHA-256 der Datei (`ab/abcdef…`) |
| ERiC, von Haben heruntergeladen | Volume `haben-eric` (Compose: `eric`), im Container `/var/lib/haben/eric` (`ERIC_DIR`). Lässt sich jederzeit neu laden, nicht im Backup |
| ERiC-Logs | Volume `haben-eric-log` (Compose: `eric-log`), im Container `/var/lib/haben/eric-log` (`ERIC_LOG_DIR`). Nur zur Fehlersuche, nicht im Backup |
| TLS-Zertifikate von Caddy | Volume `haben-caddy` |
| Backup (restic-Repository), wenn `RESTIC_REPOSITORY` nicht gesetzt ist | Volume `haben-backups` (Compose: `backups`), im Backup-Container `/backups` |

Datenbank und Belege gehören ins Backup, denn sie unterliegen der [Aufbewahrungspflicht](exporte.md#aufbewahrung) nach § 147 AO.
