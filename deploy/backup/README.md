# haben-backup

Backup für [Haben](https://github.com/Speicherstadt/haben), die selbst gehostete Buchhaltung: ein SQL-Dump der Datenbank und die Belegdateien, verschlüsselt mit [restic](https://restic.net). Basis ist das gemeinsame Backup-Image der Speicherstadt ([`images/backup`](https://github.com/Speicherstadt/bausteine/tree/main/images/backup) in Bausteine) mit Zeitplan, Sperre, Aufbewahrung, Statusdatei und Test-Restore; dazu kommen die Programme von PostgreSQL 16 bis 19 und Habens Skripte in `/opt/haben-backup`:

| Skript | |
| --- | --- |
| `ablegen` | `pg_dump` in der Version, in der die Datenbank läuft, damit sich der Dump in dieselbe Datenbank wieder einspielen lässt |
| `einspielen` | Datenbank und Belege ersetzen, nur ohne offene Verbindung zur Datenbank; verschlüsselte Belege nur mit ihrem `STORAGE_ENCRYPTION_KEY` |
| `pruefen` | Test-Restore: Dump in eine Wegwerf-Datenbank, Hash-Kette und Siegel, Kopf der Kette gegen die laufende Datenbank, Stichprobe der Belege; verschlüsselte Belege mit demselben `STORAGE_ENCRYPTION_KEY` (oder `STORAGE_ENCRYPTION_KEY_FILE`) wie die App |
| `melden` | Jeden Lauf in die Tabelle `backup_status` der App eintragen (Einstellungen › Prüfung und Betrieb, Hinweis in der Übersicht) |

- Compose: Dienst `backup` in [`deploy/compose.yml`](https://github.com/Speicherstadt/haben/blob/main/deploy/compose.yml), sichert täglich um `BACKUP_TIME` (Standard 03:15).
- Podman Quadlets: [`haben-backup.container`](https://github.com/Speicherstadt/haben/blob/main/deploy/quadlet/haben-backup.container), gestartet von `haben-backup.timer`.
- Aufbewahrung: 14 tägliche, 24 monatliche und 11 jährliche Stände (10 Jahre für Bücher und Aufzeichnungen, § 147 Abs. 3 AO).
- Repository standardmäßig im Volume unter `/backups`, mit `RESTIC_REPOSITORY` (`sftp:…`, `s3:…`, `rest:…`, `rclone:<abschnitt>:<pfad>` für WebDAV, OneDrive und weitere) auf einem zweiten System.

| Befehl | |
| --- | --- |
| (keiner) | Zeitplan: `backup.sh` täglich um `BACKUP_TIME` |
| `backup.sh` | Ein Backup jetzt; alle `RESTORE_CHECK_DAYS` Tage (Standard 7) folgt ein Test-Restore |
| `restore-check.sh` / `restore-check.sh <id>` | Test-Restore jetzt: in eine Wegwerf-Datenbank einspielen, Hash-Kette, Siegel und eine Stichprobe der Dateien prüfen, nichts ersetzen |
| `restore.sh` | Verfügbare Stände anzeigen |
| `restore.sh latest` / `restore.sh <id>` | Datenbank und Belege ersetzen (App vorher stoppen, `/belege` schreibbar einhängen, bei verschlüsselten Belegen ihren `STORAGE_ENCRYPTION_KEY` mitgeben) |
| `backup-gesund` | Healthcheck: ungesund, wenn der letzte Lauf fehlschlug oder seit zwei Tagen keiner durchlief |

Die Tags folgen Haben (`:latest`, `:0.2`, `:0.2.0`, `:next`). Einrichten, Wiederherstellen und Update zurücknehmen: [Backup und Updates › Backup und Wiederherstellen](https://haben.app/installation-backup.html#backup-und-wiederherstellen).
