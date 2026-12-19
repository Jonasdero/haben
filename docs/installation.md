---
title: "Installation mit Docker Compose oder Podman"
description: >-
  Haben selbst hosten: Installation mit Docker Compose oder Podman Quadlets, Image, eigener
  Reverse Proxy und öffentlicher Betrieb.
---

# Installation

Was du nach der Installation in der Oberfläche einrichtest, steht in [Erste Schritte](einrichtung.md). Keinen eigenen Server oder keine eigene IT? Dann hosten wir es für dich bei [Haben Cloud](gehostet.md#haben-cloud), oder ein IT-Dienstleister aus dem [Partnerprogramm](gehostet.md#partnerprogramm) richtet es dir ein.

## Überblick

Haben läuft als vier Container in einem eigenen Netz:

| Container (Compose / Quadlet) | Image | Aufgabe |
| --- | --- | --- |
| `db` / `haben-db` | `tristanteu/haben-db:latest` | Datenbank (`postgres:19`, hebt ältere Bestände beim Start selbst an, siehe [PostgreSQL-Update](installation-backup.md#postgresql-update)), Volume `db` bzw. `haben-db` |
| `app` / `haben-app` | `tristanteu/haben:latest` | Die App auf Port 3000, Belegdateien im Volume `belege` bzw. `haben-belege`, ERiC im Volume `eric` bzw. `haben-eric`, ERiC-Logs im Volume `eric-log` bzw. `haben-eric-log` |
| `backup` / `haben-backup` | `tristanteu/haben-backup:latest` | Tägliches Backup von Datenbank und Belegen mit restic, Repository im Volume `backups` bzw. `haben-backups` oder auf einem zweiten System, siehe [Backup und Wiederherstellen](installation-backup.md#backup-und-wiederherstellen) |
| `caddy` / `haben-caddy` | `caddy:2` | TLS und Reverse Proxy auf Port 80/443, Zertifikate im Volume `caddy` bzw. `haben-caddy`. Läuft bei dir schon ein Reverse Proxy, entfällt er, siehe [Eigener Reverse Proxy](#eigener-reverse-proxy) |

### Welcher Weg passt?

| Du hast | Nimm |
| --- | --- |
| Einen eigenen Linux-Server oder VPS | **[Podman Quadlets](#podman-quadlets)** (empfohlen) |
| Ein NAS oder ein Panel | Die Vorlage für [Synology](synology.md), [TrueNAS SCALE](truenas.md), [Unraid](unraid.md), [Coolify](coolify.md) oder die Anleitung für [Plesk](plesk.md) |
| Mehrere Instanzen auf einem Server | [Docker Compose](#docker-compose) mit dem [Werkzeug für Instanzen](installation-instanzen.md#mit-dem-werkzeug) |
| Einen Kubernetes-Cluster | Das Helm-Chart für [Kubernetes](kubernetes.md) |
| Docker schon im Einsatz, oder nur zum Ausprobieren | [Docker Compose](#docker-compose) |

Beide Wege sind für den Betrieb gedacht. Auf einem eigenen Server empfehlen wir die Quadlets:

- **Rootless:** Die Container gehören einem normalen Nutzer, nicht einem Dienst mit root-Rechten wie bei Docker. Zugangsdaten liegen als Podman Secrets, nicht in einer `.env`.
- **Firewall:** Rootless Podman hält sich an die Firewall des Servers, Docker mit root-Rechten nicht (siehe [Docker Compose](#docker-compose)).

Compose und Quadlets holen die Dateien per `curl`; das Repository brauchst du nur für das Werkzeug für mehrere Instanzen. Die `compose.yml` im Wurzelverzeichnis des Repositorys ist die [Entwicklungsumgebung](entwicklung.md#mit-docker-compose), nicht für den Betrieb.

<a id="getrennte-datenbankrollen"></a><a id="umgebungsvariablen"></a><a id="datenablage"></a><a id="backup-und-wiederherstellen"></a><a id="repository-auf-einem-zweiten-system"></a><a id="wiederherstellen"></a><a id="updates"></a><a id="postgresql-update"></a><a id="eric-einbinden"></a><a id="elster-auf-arm64"></a><a id="ki-auslesung-anthropic"></a><a id="ki-auslesung-über-openai-kompatible-schnittstelle"></a><a id="kontoabruf-enable-banking"></a><a id="single-sign-on-mit-openid-connect"></a><a id="häufige-probleme"></a>Eigene Seiten haben [Konfiguration](installation-konfiguration.md), [Anbindungen](installation-anbindungen.md), [Single Sign-on](installation-sso.md), [Backup und Updates](installation-backup.md), [Überwachung](installation-ueberwachung.md) und [häufige Probleme](installation-probleme.md).

## Voraussetzungen

- Ein Linux-Server (x86_64, wenn du ERiC nutzen willst; auf arm64 geht ELSTER emuliert, siehe [ELSTER auf arm64](installation-anbindungen.md#elster-auf-arm64)) mit Docker und Compose 2.23 oder neuer, oder mit Podman und systemd. Die Quadlets sind für den Betrieb als normaler Nutzer (rootless) geschrieben, die Pfade nutzen `%h` bzw. `~/.config`.
- Eine Domain, die auf den Server zeigt, und erreichbare Ports 80 und 443. Caddy holt das TLS-Zertifikat selbst. Gib Port 443 in der Firewall auch für UDP frei: Darüber spricht Caddy HTTP/3, das auf dem Handy und in schlechten Netzen schneller lädt. Ist UDP gesperrt, bleibt es ohne Fehler bei HTTP/2. 0-RTT von HTTP/3 schaltet der mitgelieferte Caddy ab (`servers { 0rtt off }`, ab Caddy 2.11): Solche Anfragen ließen sich wiederholen, und eine Anfrage an Haben kann buchen oder an ELSTER senden. Hast du schon einen Reverse Proxy (Apache, nginx, Nginx Proxy Manager, Traefik, HAProxy, Caddy), nutzt du den, siehe [Eigener Reverse Proxy](#eigener-reverse-proxy).
- HTTPS ist Pflicht: Passkeys und die [Installation als App](einrichtung.md#als-app-installieren) funktionieren nur über eine sichere Verbindung. <a id="passkeys-und-domain"></a>Passkeys hängen an der Domain aus `BETTER_AUTH_URL`; nach einem Umzug auf eine andere Domain siehe [Häufige Probleme](installation-probleme.md#passkeys-und-domain).
- Für ELSTER ERiC für Linux x86_64; Haben lädt es auf Wunsch selbst herunter (siehe [ERiC einbinden](installation-anbindungen.md#eric-einbinden)). Auf arm64 (Raspberry Pi, Ampere, Jetson) zusätzlich ein statisches QEMU ab Version 9 und rund 750 MB Platz, siehe [ELSTER auf arm64](installation-anbindungen.md#elster-auf-arm64).

> [!NOTE]
> Nur Podman: Rootless Podman darf Ports unter 1024 standardmäßig nicht öffnen. Entweder du senkst die Grenze (`sysctl net.ipv4.ip_unprivileged_port_start=80`) oder du veröffentlichst Caddy auf anderen Ports und leitest weiter. Damit die Dienste ohne angemeldete Sitzung laufen, braucht der Nutzer außerdem `loginctl enable-linger`.

## Image

Das fertige Image gibt es für amd64 und arm64 auf Docker Hub und in der GitHub Container Registry:

| Image | Inhalt |
| --- | --- |
| `docker.io/tristanteu/haben:latest` | Letzte veröffentlichte Version (Standard in Compose und Quadlet) |
| `docker.io/tristanteu/haben:x.y` | Neuester Patch der Version `x.y` |
| `docker.io/tristanteu/haben:x.y.z` | Feste Version, wenn du Updates selbst steuern willst |
| `docker.io/tristanteu/haben:next` | Neuester Release Candidate (`:x.y.z-rc.1` usw.) zum Testen, nur mit Backup |
| `docker.io/tristanteu/haben:edge` | Stand von `main`, nur zum Ausprobieren |
| `ghcr.io/speicherstadt/haben:…` | Dieselben Tags bei GitHub |
| `docker.io/tristanteu/haben-backup:…` / `ghcr.io/speicherstadt/haben-backup:…` | Backup-Container, dieselben Tags wie die App |
| `docker.io/tristanteu/haben-db:…` / `ghcr.io/speicherstadt/haben-db:…` | Datenbank-Container, dieselben Tags wie die App |

ERiC ist nicht enthalten, weil es nicht weitergegeben werden darf. Haben lädt es auf deinen Wunsch direkt von der Finanzverwaltung in das Volume `eric` (siehe [ERiC einbinden](installation-anbindungen.md#eric-einbinden)), oder du mountest es selbst. ERiC gibt es nur für Linux x86_64: Auf arm64 (z. B. Raspberry Pi) läuft alles außer der ELSTER-Übermittlung.

Selbst bauen geht auch, zum Beispiel für einen eigenen Stand. Dafür brauchst du das Repository; danach in `compose.override.yml` beim Dienst `app` (mit Secrets als Dateien auch bei `migrate`) `image: haben` bzw. in `haben-app.container` `Image=localhost/haben:latest` eintragen:

```sh
git clone https://github.com/Speicherstadt/haben.git && cd haben
podman build -t haben -f Containerfile --build-arg HABEN_COMMIT="$(git rev-parse HEAD)" .   # oder docker build
```

`HABEN_COMMIT` setzt den Commit, den `haben status` hinter der Version zeigt. Zum Bauen braucht der Rechner Zugriff auf `packages.wolfi.dev` und `cgr.dev`. Ein eigener Build hat keine Registrierungsnummer für FinTS; die [eigene](installation-anbindungen.md#eigene-nummer) trägst du als `FINTS_PRODUKT_ID` ein.

Die App läuft als Nutzer `bun` (ID 1000) in einem schreibgeschützten Container; beschreibbar sind nur die Volumes unter `/var/lib/haben` und `/tmp`. Schreibt etwas Eigenes außerhalb davon, hängst du dafür ein Volume ein, statt den Schreibschutz abzuschalten. Ob die App bereit ist, meldet [`/api/health`](installation-ueberwachung.md#health).

## Docker Compose

> [!WARNING]
> Docker mit root-Rechten trägt veröffentlichte Ports an `ufw` vorbei ein ([Docker: Packet filtering and firewalls](https://docs.docker.com/engine/network/packet-filtering-firewalls/)): Sie sind von außen erreichbar, auch wenn die Firewall sie sperrt. `compose.yml` veröffentlicht nur Caddy auf 80 und 443; einen eigenen Port in `compose.override.yml` bindest du an `127.0.0.1`, etwa `127.0.0.1:3000:3000`.

Die Downloadbefehle laden alle Vorlagen aus dem letzten veröffentlichten Release. Die Standardkonfiguration verwendet den Image-Tag `latest`. Für eine feste Version `x.y.z` setzt du für die Vorlagen `TAG=vx.y.z`, bevor du `RAW` bildest. In `compose.override.yml` setzt du die Image-Tags von `app`, `db`, `backup` und `restore` ebenfalls auf `x.y.z`.

> [!TIP]
> `.env` und `compose.override.yml` erzeugt auch der [Compose-Generator](compose-generator.md) im Browser.

```sh
mkdir haben && cd haben
RELEASE=$(curl -fsSL -o /dev/null -w '%{url_effective}' https://github.com/Speicherstadt/haben/releases/latest)
TAG=${RELEASE##*/}
RAW=https://raw.githubusercontent.com/Speicherstadt/haben/$TAG/deploy
curl -fLO "$RAW/compose.yml"
curl -fLo .env "$RAW/compose.env.example"
chmod 600 .env   # enthält Passwörter und Schlüssel, nur für dich lesbar
```

In `.env` trägst du ein:

| Variable | Inhalt |
| --- | --- |
| `DOMAIN` | Domain ohne `https://`, z. B. `haben.example.de`. Caddy holt dafür das Zertifikat, die App nutzt `https://DOMAIN` als `BETTER_AUTH_URL` |
| `DB_PASSWORD` | Datenbank-Passwort, nur Buchstaben und Ziffern, weil es in der Verbindungs-URL steht: `openssl rand -hex 24`. Leer nur mit [Secrets als Dateien](installation-konfiguration.md#secrets-als-dateien) |
| `DATABASE_URL` | App-Verbindung aus der Vorlage: `APP_PASSWORT_EINTRAGEN` durch ein zweites Passwort (`openssl rand -hex 24`) ersetzen |
| `MIGRATION_DATABASE_URL` | Eigentümerverbindung aus der Vorlage; `${DB_PASSWORD}` übernimmt Compose aus der Zeile darüber |
| `AUTH_SECRET` | `openssl rand -base64 32`, zusätzlich an einem zweiten Ort sichern |
| `ENCRYPTION_KEY` | `openssl rand -base64 32`, zusätzlich an einem zweiten Ort sichern |
| `RESTIC_PASSWORD` | Verschlüsselt das Backup: `openssl rand -base64 32`, ebenfalls an einem zweiten Ort sichern |
| `RESTIC_REPOSITORY` | optional: Backup auf einem zweiten System statt im Volume `backups`, siehe [Backup und Wiederherstellen](installation-backup.md#backup-und-wiederherstellen) |
| alle weiteren | optional: Backup unter [Backup und Wiederherstellen](installation-backup.md#backup-und-wiederherstellen), SSO unter [Single Sign-on](installation-sso.md), der Rest unter [Umgebungsvariablen](installation-konfiguration.md#umgebungsvariablen) |

```sh
docker compose up -d --wait db
docker compose exec db createuser -U haben --login --no-superuser --no-createdb --no-createrole --pwprompt haben_app
# Zweimal das App-Passwort aus DATABASE_URL eingeben; die Rolle nur einmal anlegen.
docker compose up -d
docker compose logs -f app   # „Migrationen angewendet“, „Einrichtungscode …“, dann „Listening on …“
```

Den Einrichtungscode aus dem Log brauchst du beim ersten Aufruf, um das Konto anzulegen (siehe [Konto anlegen](einrichtung.md#konto-anlegen)).

Die Caddy-Konfiguration steckt in `compose.yml` selbst (mit Sicherheits-Headern und Upload-Grenze wie im `Caddyfile`). ERiC lädst du unter **Einstellungen › ELSTER › ERiC** herunter oder mit `ERIC_AUTO_INSTALL=ja` in `.env` beim Start, siehe [ERiC einbinden](installation-anbindungen.md#eric-einbinden).

Der Dienst `backup` sichert Datenbank und Belege jeden Tag um 03:15 Uhr, siehe [Backup und Wiederherstellen](installation-backup.md#backup-und-wiederherstellen).

**Updates:** `docker compose exec backup backup.sh && docker compose pull && docker compose up -d`. Migrationen laufen beim Start der App, siehe [Updates](installation-backup.md#updates).

**Abweichungen** von `compose.yml`, etwa ein eigener Proxy, zusätzliche Mounts, `extra_hosts` oder eine feste Version, gehören in eine `compose.override.yml` daneben: Compose liest sie automatisch mit, und `compose.yml` lässt sich bei Updates neu herunterladen. Gibt es die Datei schon, kommen neue Einträge unter die vorhandenen Dienste.

### Beispiel-Override-Datei

Lade das Beispiel mit dem Release-Tag deiner `compose.yml` und übernimm nur die Einträge für deine Einrichtung.

```sh
TAG=vx.y.z
curl -fLO "https://raw.githubusercontent.com/Speicherstadt/haben/$TAG/deploy/compose.override.example.yml"
```

## Podman Quadlets

Warum Quadlets auf einem eigenen Server: [Welcher Weg passt?](#welcher-weg-passt)

### Dateien ablegen

```sh
RELEASE=$(curl -fsSL -o /dev/null -w '%{url_effective}' https://github.com/Speicherstadt/haben/releases/latest)
TAG=${RELEASE##*/}
RAW=https://raw.githubusercontent.com/Speicherstadt/haben/$TAG/deploy
mkdir -p ~/.config/containers/systemd ~/.config/systemd/user ~/.config/haben
for f in haben.network haben-db.volume haben-belege.volume haben-eric-log.volume haben-eric.volume haben-caddy.volume \
         haben-backups.volume haben-db.container haben-app.container haben-caddy.container haben-backup.container; do
  curl -fLo ~/.config/containers/systemd/$f "$RAW/quadlet/$f"
done
curl -fLo ~/.config/systemd/user/haben-backup.timer "$RAW/quadlet/haben-backup.timer"
curl -fLo ~/.config/haben/Caddyfile "$RAW/Caddyfile"
curl -fLo ~/.config/haben/haben.env "$RAW/haben.env.example"
touch ~/.config/haben/backup.env   # optional RESTIC_REPOSITORY, siehe Backup und Wiederherstellen
```

Die `.container`-, `.volume`- und `.network`-Dateien verarbeitet der Quadlet-Generator von Podman. `haben-backup.timer` ist eine gewöhnliche systemd-Unit und gehört deshalb nach `~/.config/systemd/user/`; er startet `haben-backup.service`, den der Generator aus `haben-backup.container` erzeugt.

### Secrets anlegen

Zugangsdaten liegen nicht in `haben.env`, sondern als Podman Secrets. Die Quadlets reichen sie als Umgebungsvariablen in die Container.

```sh
DBPW="$(openssl rand -hex 24)"
printf '%s' "$DBPW" | podman secret create haben-db-password -
printf 'postgres://haben:%s@haben-db:5432/haben' "$DBPW" | podman secret create haben-migration-database-url -
APPPW="$(systemd-ask-password 'Passwort der App-Datenbankrolle haben_app')"
printf 'postgres://haben_app:%s@haben-db:5432/haben' "$APPPW" | podman secret create haben-database-url -
unset DBPW APPPW
openssl rand -base64 32 | tr -d '\n' | podman secret create haben-auth-secret -
openssl rand -base64 32 | tr -d '\n' | podman secret create haben-encryption-key -
openssl rand -base64 32 | tr -d '\n' | podman secret create haben-restic-password -
```

| Secret | Variable im Container | Inhalt |
| --- | --- | --- |
| `haben-db-password` | `POSTGRES_PASSWORD` (in `haben-db`) | Passwort des Datenbanknutzers `haben` |
| `haben-database-url` | `DATABASE_URL` | App-Verbindung als `haben_app`, eigenes Passwort |
| `haben-migration-database-url` | `MIGRATION_DATABASE_URL` | Eigentümerverbindung als `haben`, Passwort wie `haben-db-password` |
| `haben-auth-secret` | `BETTER_AUTH_SECRET` | Signiert die Sitzungen und verschlüsselt Authenticator-Schlüssel und Wiederherstellungscodes |
| `haben-encryption-key` | `HABEN_ENCRYPTION_KEY` | Schlüssel für ELSTER-Zertifikat und die API-Schlüssel für Lexoffice und sevDesk |
| `haben-restic-password` | `RESTIC_PASSWORD` (in `haben-backup`) | Verschlüsselt das Backup |
| `haben-storage-key` (optional) | `STORAGE_ENCRYPTION_KEY` | Verschlüsselt die Belegdateien, siehe [Belegdateien verschlüsseln](installation-konfiguration.md#belegdateien-verschlüsseln) |
| `haben-anthropic-key` (optional) | `ANTHROPIC_API_KEY` | Für die KI-Auslesung, siehe [KI-Auslesung (Anthropic)](installation-anbindungen.md#ki-auslesung-anthropic) |
| `haben-extraction-key` (optional) | `EXTRACTION_API_KEY` | Schlüssel eines eigenen KI-Dienstes, falls er einen verlangt, siehe [OpenAI-kompatible Schnittstelle](installation-anbindungen.md#ki-auslesung-über-openai-kompatible-schnittstelle) |
| `haben-oidc-client-secret` (optional) | `OIDC_CLIENT_SECRET` | Clientsecret für den SSO-Modus, siehe [Single Sign-on](installation-sso.md) |
| `haben-enablebanking-key` (optional) | Datei `/run/secrets/enablebanking.pem` | Privater Schlüssel für den Kontoabruf, siehe [Kontoabruf](installation-anbindungen.md#kontoabruf-enable-banking) |

> [!IMPORTANT]
> Sichere die Secrets `haben-encryption-key`, `haben-auth-secret`, `haben-restic-password` und, falls angelegt, `haben-storage-key` getrennt vom Server im Passwortmanager, siehe [Backup und Wiederherstellen](installation-backup.md#backup-und-wiederherstellen). Die Werte liest du jeweils mit `podman secret inspect --showsecret <Secret-Name>` aus.

### Konfiguration

In `~/.config/haben/haben.env` stehen die Werte, die nicht geheim sind. Mindestens die Domain anpassen:

```sh
BETTER_AUTH_URL=https://haben.example.de
```

Im `Caddyfile` dieselbe Domain eintragen (Zeile `haben.example.de {` unter den globalen Optionen). Was es sonst einstellt (Weiterleitung an `haben-app:3000`, Sicherheits-Header, Upload-Grenze), steht in der oben heruntergeladenen Datei; `X-Frame-Options` bleibt dort `SAMEORIGIN`, nicht `DENY`, sonst bleiben die eingebetteten Vorschauen leer.

> [!NOTE]
> Leere Zeilen wie `ELSTER_HERSTELLER_ID=` gelten als nicht gesetzt. Trag die Hersteller-ID erst ein, wenn du sie hast; sie muss dann genau fünf Ziffern haben.

### Starten

In `haben-app.container` die vorbereitete Zeile `Secret=haben-migration-database-url,type=env,target=MIGRATION_DATABASE_URL` einkommentieren.

```sh
systemctl --user daemon-reload
systemctl --user start haben-db
podman exec -it haben-db createuser -U haben --login --no-superuser --no-createdb --no-createrole --pwprompt haben_app
# Zweimal dasselbe App-Passwort wie für haben-database-url eingeben; nur einmal anlegen.
systemctl --user start haben-app haben-caddy
systemctl --user enable --now haben-backup.timer
```

Die Container-Units starten über `[Install] WantedBy=default.target` beim nächsten Boot von selbst, sobald `daemon-reload` gelaufen ist. Logs liest du mit `journalctl --user -u haben-app` (bzw. `haben-db`, `haben-caddy`).

Danach rufst du die Domain im Browser auf und legst das Konto an, siehe [Erste Schritte](einrichtung.md). Den Einrichtungscode dafür zeigt `journalctl --user -u haben-app`.

## Eigener Reverse Proxy

Läuft auf dem Server schon ein Reverse Proxy, etwa Apache, nginx, Nginx Proxy Manager, Traefik, HAProxy oder Caddy, braucht Haben keinen eigenen. Dein Proxy leitet die Domain an die App auf Port 3000 weiter. Er muss:

- HTTPS für die Domain bereitstellen. Die Domain ist dieselbe wie `DOMAIN` in `.env` bzw. `BETTER_AUTH_URL`; sonst funktionieren Passkeys nicht.
- die ganze Domain oder Subdomain an Haben geben. Unter einem Unterpfad wie `example.de/haben` läuft Haben nicht: Die Seite lädt ihre Skripte von `/assets/…` und leitet auf `/login` um, jeweils ab der Wurzel der Domain.
- an `haben-app:3000` weiterleiten (Proxy im selben Container-Netz) oder an `127.0.0.1:3000` (Proxy direkt auf dem Host).
- Anfragen bis 50 MB annehmen, auch auf einer langsamen Leitung. Haben sendet Dateien einzeln und große Dateien in Teilen bis 32 MiB (rund 34 MB), auch aus dem Teilen-Menü der installierten App. Deshalb reicht diese Grenze auch für Archivdateien bis 100 MB und hinter Cloudflare.
- `X-Forwarded-For` setzen, siehe [unten](#x-forwarded-for). Apache, Caddy, Nginx Proxy Manager und Traefik setzen den Header von selbst, bei nginx und HAProxy trägst du ihn ein.
- die Sicherheits-Header setzen wie in den Beispielen: HSTS, `X-Content-Type-Options`, `Referrer-Policy` und `X-Frame-Options: SAMEORIGIN` (nicht `DENY`, sonst bleiben die eingebetteten Vorschauen leer).
- nichts cachen und den `Cache-Control` von Haben nicht überschreiben, also kein „Cache Everything“ bei Cloudflare und kein `proxy_cache` in nginx.
- den `X-Robots-Tag: noindex, nofollow` von Haben durchlassen. Die App setzt ihn auf jeder Antwort selbst, der mitgelieferte Caddy auch; ein eigener Proxy braucht ihn nicht, darf ihn aber nicht entfernen.

Port 3000 der App gehört nicht ins Internet: Dort gäbe es kein HTTPS, und wer aus einem privaten Netz kommt, könnte `X-Forwarded-For` fälschen.

### X-Forwarded-For

Haben begrenzt Anmeldeversuche je Client-Adresse; ohne den Header zählen alle Anfragen als eine Adresse.

- Ohne `HABEN_TRUSTED_PROXIES` glaubt Haben den Header nur einem Proxy aus Loopback oder einem privaten Netz (`127.0.0.0/8`, `::1`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `fc00::/7`) und nimmt den letzten Eintrag, den er angehängt hat. Was ein Client davor mitschickt, zählt nicht.
- Läuft dein Proxy auf einem anderen Rechner mit öffentlicher Adresse, oder stehen zwei Proxys hintereinander (etwa ein CDN vor nginx), trag alle Proxys, auch den inneren (im Container-Netz etwa `172.16.0.0/12`), in [`HABEN_TRUSTED_PROXIES`](installation-konfiguration.md#umgebungsvariablen) ein; Haben überspringt sie alle. Die Variable ersetzt die Vorgabe. Sonst teilen sich alle Nutzer einen Zähler.

### Compose

Lade die [Beispiel-Override-Datei](#beispiel-override-datei) und übernimm die Proxy-Einträge in `compose.override.yml`. Ersetze `DEIN_PROXY_NETZ` durch das Netz deines Proxy-Containers. Das zeigt:

```sh
docker inspect DEIN_PROXY_CONTAINER -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}'
```

Die Datei startet den mitgelieferten Caddy nicht mehr und hängt die App zusätzlich in dieses Netz, dort heißt sie `haben-app`. `docker compose up -d` startet dann alles außer Caddy.

Läuft dein Proxy direkt auf dem Host statt in einem Container, nimmst du die Variante, die am Ende der Datei auskommentiert steht: Sie veröffentlicht die App nur auf `127.0.0.1:3000`, dorthin leitest du weiter.

### Quadlets

`haben-caddy.container`, `haben-caddy.volume` und das `Caddyfile` nicht ablegen und nur `haben-db` und `haben-app` starten. Die App hängt im Netz `haben`:

- Proxy als Podman-Container: ihn zusätzlich in das Netz `haben` hängen. In seiner Quadlet-Datei eine weitere Zeile `Network=haben.network`, sonst `podman network connect haben DEIN_PROXY_CONTAINER`. Weiterleiten an `haben-app:3000`.
- Proxy auf dem Host: in `haben-app.container` die Zeile `PublishPort=127.0.0.1:3000:3000` ergänzen und an `127.0.0.1:3000` weiterleiten.

### Beispiele

Die Beispiele gelten für Apache 2.4, nginx 1.30, Nginx Proxy Manager 2.16, Traefik 3.7, HAProxy 3.4 und Caddy 2.11.

**Apache:** Braucht die Module `proxy`, `proxy_http`, `headers` und `ssl` (Debian und Ubuntu: `a2enmod proxy proxy_http headers ssl`). Das Beispiel gilt für Apache direkt auf dem Host, die App ist dafür auf `127.0.0.1:3000` veröffentlicht, siehe [Compose](#compose):

```apache
<VirtualHost *:80>
    ServerName haben.example.de
    Redirect permanent / https://haben.example.de/
</VirtualHost>

<VirtualHost *:443>
    ServerName haben.example.de
    SSLEngine on
    SSLCertificateFile    /etc/letsencrypt/live/haben.example.de/fullchain.pem
    SSLCertificateKeyFile /etc/letsencrypt/live/haben.example.de/privkey.pem

    Header always set Strict-Transport-Security "max-age=31536000; includeSubDomains"
    Header always set X-Content-Type-Options nosniff
    Header always set Referrer-Policy same-origin
    Header always set X-Frame-Options SAMEORIGIN

    ProxyPreserveHost On
    RequestHeader set X-Forwarded-Proto "https"
    # Apache hängt die Client-Adresse an; ein mitgeschickter Wert soll nicht davorstehen
    RequestHeader unset X-Forwarded-For
    ProxyPass / http://127.0.0.1:3000/
    ProxyPassReverse / http://127.0.0.1:3000/
</VirtualHost>
```

**Caddy:** Den Block aus `deploy/Caddyfile` des verwendeten Releases in dein Caddyfile übernehmen, mit deiner Domain (bei Caddy direkt auf dem Host `reverse_proxy 127.0.0.1:3000`), und `caddy reload` ausführen. Die globale Option `servers { 0rtt off }` vom Anfang der Datei gehört in den globalen Block deines Caddyfile, falls es schon einen hat. Sie braucht Caddy 2.11; ein älterer startet mit ihr nicht. Sie wirkt erst nach einem Neustart von Caddy, `caddy reload` behält den laufenden HTTP/3-Listener samt 0-RTT.

**nginx:** Zertifikat wie für deine anderen Seiten (etwa certbot). Wichtig sind `client_max_body_size` (Standard ist 1 MB) und die `proxy_set_header`-Zeilen:

```nginx
server {
    listen 443 ssl;
    server_name haben.example.de;
    ssl_certificate     /etc/letsencrypt/live/haben.example.de/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/haben.example.de/privkey.pem;

    client_max_body_size 50M;
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    add_header X-Content-Type-Options nosniff always;
    add_header Referrer-Policy same-origin always;
    add_header X-Frame-Options SAMEORIGIN always;

    location / {
        proxy_pass http://haben-app:3000;
        proxy_set_header Host $host;
        # Nur die echte Client-Adresse: $proxy_add_x_forwarded_for hängt an, was der Client mitschickt
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Läuft nginx selbst als Container, ersetzt du die Zeile `proxy_pass` durch diese, sonst antwortet nginx nach einem Update der App mit 502:

```nginx
resolver 127.0.0.11 valid=10s;
set $haben http://haben-app:3000;
proxy_pass $haben;
```

**Nginx Proxy Manager:** Neuer Proxy Host mit deiner Domain, Scheme `http`, Forward Hostname `haben-app`, Forward Port `3000`. Unter SSL ein Let's-Encrypt-Zertifikat anfordern und „Force SSL“ und „HSTS“ einschalten, unter Advanced diese Zeilen eintragen:

```nginx
more_set_headers "X-Content-Type-Options: nosniff";
more_set_headers "Referrer-Policy: same-origin";
more_set_headers "X-Frame-Options: SAMEORIGIN";
```

`add_header` wirkt hier nicht, deshalb `more_set_headers`.

**Traefik:** Router für die Domain mit TLS auf den Service `haben-app:3000`. Traefik begrenzt die Größe von Anfragen nur mit der Middleware `buffering` (`maxRequestBodyBytes`); nutzt du sie, dann mit mindestens 50 MB. Wichtig ist das Zeitlimit des Entrypoints in der statischen Konfiguration: Standard sind 60 Sekunden für die ganze Anfrage, ein längerer Upload bricht mit 502 ab.

```yaml
# traefik.yml
entryPoints:
  websecure:
    address: ":443"
    transport:
      respondingTimeouts:
        readTimeout: 600s
```

Die Sicherheits-Header setzt eine Middleware in der dynamischen Konfiguration, die du am Router einträgst:

```yaml
http:
  middlewares:
    haben-sicherheit:
      headers:
        stsSeconds: 31536000
        stsIncludeSubdomains: true
        contentTypeNosniff: true
        referrerPolicy: same-origin
        customFrameOptionsValue: SAMEORIGIN
```

**HAProxy:** `crt` zeigt auf eine Datei mit Zertifikat und Schlüssel. Das Beispiel setzt `X-Forwarded-For` selbst, weil `option forwardfor` nur anhängt. `resolvers` und `init-addr none` braucht es nur, wenn HAProxy im Container läuft; auf dem Host steht in der Zeile `server` nur `127.0.0.1:3000`.

```
resolvers docker
    nameserver dns 127.0.0.11:53

defaults
    mode http
    timeout connect 5s
    timeout client 60s
    timeout server 60s

frontend haben
    bind :443 ssl crt /etc/haproxy/certs/haben.pem alpn h2,http/1.1
    http-request set-header X-Forwarded-For %[src]
    http-request set-header X-Forwarded-Proto https
    http-response set-header Strict-Transport-Security "max-age=31536000; includeSubDomains"
    http-response set-header X-Content-Type-Options nosniff
    http-response set-header Referrer-Policy same-origin
    http-response set-header X-Frame-Options SAMEORIGIN
    default_backend haben-app

backend haben-app
    server app haben-app:3000 resolvers docker init-addr none
```

## Öffentlich betreiben

Läuft Haben auf einem Server im Internet, liegen Rechnungen, Belege und Bankdaten hinter einer einzigen Anmeldung. Diese Schritte gehören dazu, sie ändern nichts an Haben selbst:

- **Einrichtung sofort abschließen.** Bis das erste Konto angelegt ist, steht `/setup` jedem offen, der den Einrichtungscode kennt, und der steht im Log. Beschränke den Zugriff auf Port 443 (TCP und UDP) bis dahin auf deine Adresse (Firewall des Anbieters, etwa die Cloud Firewall bei Hetzner, oder eine Regel im Reverse Proxy), und öffne ihn erst danach für alle.
- **Nur 80 und 443 freigeben** (443 auch über UDP für HTTP/3). Datenbank und App veröffentlichen keine Ports; das sollte so bleiben. SSH nur mit Schlüssel, Anmeldung per Passwort abschalten, Sicherheitsupdates des Betriebssystems automatisch einspielen.
- **Ein langes, nur hier verwendetes Passwort und Passkeys.** Solange die Anmeldung mit Passwort offen ist, entscheidet ihre Güte; sichere sie zusätzlich mit einer [Authenticator-App](einrichtung.md#anmeldung-mit-authenticator-app) ab (Passkeys benötigen keinen weiteren Code), oder schalte die Passwort-Anmeldung ab zwei Passkeys je Zugang ab ([Nur mit Passkey anmelden](einrichtung.md#konto-anlegen)). Fehlversuche begrenzt Haben je IP-Adresse. Für den Dauerbetrieb im Internet lohnt zusätzlich ein Werkzeug wie fail2ban oder CrowdSec, das wiederholte Fehlschläge auf `/api/auth/sign-in/` am Proxy sperrt.
- **Getrennte Datenbankrollen** einrichten, falls die Installation noch mit einer einzigen Rolle läuft: Dann kann die App selbst die GoBD-Sperren nicht abschalten, auch nicht nach einer Lücke im Code. Siehe [Getrennte Datenbankrollen](installation-konfiguration.md#getrennte-datenbankrollen).
- **Speicher begrenzen**, damit eine Überlast nur die App trifft und nicht die Datenbank auf demselben Rechner. Mit Compose etwa in einer `compose.override.yml` neben der `compose.yml`:

  ```yaml
  services:
    app:
      mem_limit: 2g
  ```

  Für einen großen Umzug (Sicherungen oder Exporte von mehreren hundert MB) setzt du die Grenze vorübergehend höher: Der Import hält die Dateien beim Entpacken im Speicher.

- **Backup auf ein zweites System** (`RESTIC_REPOSITORY`, siehe [Repository auf einem zweiten System](installation-backup.md#repository-auf-einem-zweiten-system)), nicht nur in das Volume auf demselben Server. `AUTH_SECRET`, `ENCRYPTION_KEY` und `RESTIC_PASSWORD` zusätzlich im Passwortmanager ablegen.
- **Keine `robots.txt` mit `Disallow` anlegen.** Haben hält sich selbst aus Suchmaschinen heraus. Eine gesperrte Adresse ruft ein Crawler nicht ab, sieht das `noindex` nie und kann sie trotzdem aufnehmen.
- **Updates bewusst einspielen.** Ein `pull` holt mit `latest` jede neue Version; mach vorher ein Backup, siehe [Updates](installation-backup.md#updates).

## Mehrere Instanzen

<a id="mit-dem-werkzeug"></a><a id="von-hand"></a><a id="weitere-punkte"></a><a id="firma-wechseln"></a><a id="firmenportal"></a><a id="für-andere-betreiben"></a>Mehrere Firmen auf einem Server, das Firmenportal und den Betrieb für andere beschreibt [Mehrere Instanzen](installation-instanzen.md).
