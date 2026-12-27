---
title: "Backup, Wiederherstellen und Updates"
description: >-
  Tägliches Backup mit restic, Repository auf einem zweiten System, Test-Restore, Wiederherstellen, Updates und PostgreSQL-Update.
---

# Backup und Updates

## Backup und Wiederherstellen

Ein Update lässt sich nicht einfach zurücknehmen: Migrationen ändern die Datenbank und laufen nicht rückwärts. Zurück geht es nur mit dem alten Image **und** dem Backup von vor dem Update. Das Backup läuft im Container `tristanteu/haben-backup`:

| | Compose | Quadlets |
| --- | --- | --- |
| Zeitplan | Dienst `backup`, täglich um `BACKUP_TIME` (Standard 03:15, Zeitzone Europe/Berlin), [Uhrzeit ändern](#uhrzeit-des-backups-ändern) | `haben-backup.timer` startet `haben-backup.container` täglich um 03:15 Uhr, ein verpasster Lauf wird nachgeholt (`Persistent=true`), [Uhrzeit ändern](#uhrzeit-des-backups-ändern) |
| Backup jetzt | `docker compose exec backup backup.sh` | `systemctl --user start haben-backup` |
| Protokoll | `docker compose logs backup` | `journalctl --user -u haben-backup` |
| Stand | `docker compose exec app haben status`: Version, ERiC, letzte erfolgreiche Sicherung und Speicher (`--json` für Skripte; das Feld `schema` steigt, wenn ein Feld entfällt oder seine Bedeutung ändert) | `podman exec haben-app haben status` |
| Passwort des Backups | `RESTIC_PASSWORD` in `.env` | Secret `haben-restic-password` |
| Repository auf einem zweiten System | `RESTIC_REPOSITORY` in `.env` | `RESTIC_REPOSITORY` in `~/.config/haben/backup.env` |
| Test-Restore | alle `RESTORE_CHECK_DAYS` Tage (`.env`, Standard 7) | alle `RESTORE_CHECK_DAYS` Tage (`backup.env`, Standard 7) |

Jeder Lauf sichert einen geprüften Dump der Datenbank und die Belegdateien verschlüsselt mit restic.

- **Aufbewahrung:** Es bleiben 14 tägliche, 24 monatliche und 11 jährliche Stände; die Jahresstände decken die längste Aufbewahrungsfrist ab, 10 Jahre für Bücher und Aufzeichnungen (§ 147 Abs. 3 AO).
- **Nicht dabei** sind die Volumes `caddy`, `eric` und `eric-log` und die Schlüssel.

Ergebnis und Ziel stehen unter **Einstellungen › Prüfung und Betrieb** und in der [Verfahrensdokumentation](verfahrensdokumentation.md). Schlug der letzte Lauf fehl oder lief seit zwei Tagen keiner durch, warnt die Übersicht, und `docker compose ps` zeigt den Dienst `backup` als `unhealthy`.

> [!IMPORTANT]
> Sichere diese Werte getrennt vom Server, zum Beispiel im Passwortmanager, und verwende sie beim Wiederherstellen unverändert:
>
> - `HABEN_ENCRYPTION_KEY` (Compose: `ENCRYPTION_KEY`, Quadlet-Secret: `haben-encryption-key`): Ohne ihn sind ELSTER-Zertifikat, PIN, Mail-Zugänge, Bankabruf, die Zugänge zu Zahlungsdienstleistern, Stores und Marktplätzen, die Schlüssel für Lexoffice und sevDesk und der in den Einstellungen hinterlegte Schlüssel der KI-Auslesung im Backup nicht lesbar; die Zugänge trägst du dann neu ein. Was dann gilt, steht für Banken über Enable Banking unter [Zustimmung](bank.md#zustimmung), für Zahlungsdienstleister, Stores, Etsy und Amazon unter [Zugang nicht mehr lesbar](bank-zahlungsdienstleister.md#zugang-nicht-mehr-lesbar).
> - `STORAGE_ENCRYPTION_KEY` (Quadlet-Secret: `haben-storage-key`), falls gesetzt ([Belegdateien verschlüsseln](installation-konfiguration.md#belegdateien-verschlüsseln)): Ohne ihn sind alle Belege verloren, auch im Backup. Nach einem Wechsel oder dem Ausschalten auch den bisherigen, solange es Backups von vorher gibt.
> - `BETTER_AUTH_SECRET` (Compose: `AUTH_SECRET`, Quadlet-Secret: `haben-auth-secret`): Ohne ihn sind Authenticator-Schlüssel und Wiederherstellungscodes nicht lesbar; die Passwort-Anmeldung mit aktiviertem Authenticator scheitert. Ein vorhandener Passkey bleibt nutzbar.
> - `RESTIC_PASSWORD` (Quadlet-Secret: `haben-restic-password`): Ohne dieses Passwort lässt sich das Backup nicht öffnen.

### Jahresarchive ohne Haben lesen

Mit der aktuellen Vorlage sichert der Backup-Dienst zusätzlich zwei [Jahresarchive](exporte.md#jahresexport) als `Haben-<Jahr>.zip`, für das laufende und das vorige Kalenderjahr. Ältere Jahre bleiben im Dump und in den Belegdateien. Die App muss während des Exports laufen. Der Export folgt auf den Dump. Eine Änderung nach dem Dump kann schon im ZIP stehen. Kommt während der Erstellung eines ZIPs eine Buchung hinzu, verwirft der Dienst dieses ZIP. So haben Journal und DATEV-Stapel denselben Buchungsstand.

App und Backup brauchen dafür ein gemeinsames Volume unter `/run/haben-export`. Fehlt es, sichert das Backup weiter Datenbank und Belege, meldet aber jedes Mal fehlende Jahresarchive. In einer älteren Installation ergänzt du es einmal:

- **Compose:** nur `compose.yml` neu laden ([Docker Compose](installation.md#docker-compose)), nicht `.env`, dann `docker compose up -d`.
- **Quadlets:** `Volume=haben-backup-export:/run/haben-export` in `haben-app.container` und `Volume=haben-backup-export:/run/haben-export:ro` in `haben-backup.container` eintragen, dann `systemctl --user daemon-reload` und `systemctl --user restart haben-app`.
- **Synology, TrueNAS, Coolify:** die aktuelle YAML einfügen und deine Werte aus der bisherigen übernehmen.
- **Unraid:** in der **Advanced View** bei **Extra Parameters** ergänzen, in `haben` `-v haben-backup-export:/run/haben-export`, in `haben-backup` `-v haben-backup-export:/run/haben-export:ro`. Lade die Vorlagen nicht neu, das überschreibt deine Schlüssel.

Für die Archive gilt:

- Im ZIP liegen die Originale, `buchungen/journal.csv` und der [DATEV-Stapel](exporte.md#datev-export-für-die-steuerberatung) unter `datev/EXTF_Buchungsstapel.csv`. Der Stapel gehört zum laufenden bzw. vorigen **Wirtschaftsjahr**. Die genauen Daten stehen in `LIESMICH.txt`.
- Fehlt die Berater- oder Mandantennummer, nennt `LIESMICH.txt` den Platzhalter, den die Kanzlei vor dem Import ersetzen muss. Das Backup vergibt keine Personenkonten. Fehlt bei eingeschalteten Personenkonten auch nur eine festgeschriebene Nummer, verwendet der ganze Stapel die Sammelkonten.
- Das Erstellen kostet Zeit und vorübergehend Platz für beide ZIPs neben dem Dump. Mit `BACKUP_EXPORT=false` beim Dienst `backup` schaltest du es ab. Mit `STORAGE_ENCRYPTION_KEY` entfällt der Export immer, damit Belege im Backup nur mit diesem Schlüssel lesbar bleiben.
- Bei einem Exportfehler sichert restic weiterhin Dump, Belegdateien und jedes vollständige ZIP. Den Hinweis zeigen **Einstellungen › Prüfung und Betrieb** und `haben status`. Prüfe, ob die App läuft und nur App und Backup dasselbe Volume unter `/run/haben-export` haben. Wer auf den Socket darin zugreifen kann, kann die Archive lesen.

Auf dem zweiten Rechner brauchst du restic, die Adresse und Zugangsdaten des Repositorys und das Backup-Passwort. Für ein Ziel über rclone brauchst du auch dort rclone mit der passenden Konfiguration. Zum Entpacken und Prüfen nutzt die Anleitung `unzip` und `sha256sum`. Setze `RESTIC_REPOSITORY` auf dein Ziel und ersetze `SNAPSHOT` durch die Kennung aus der Liste und `2026` durch das gewünschte Jahr.

```bash
umask 077
export RESTIC_REPOSITORY=/pfad/zum/repository
restic snapshots --tag haben
ziel=$(mktemp -d)
restic restore SNAPSHOT --target "$ziel" --include '/var/lib/haben-backup/stand/Haben-*.zip'
cd "$ziel/var/lib/haben-backup/stand"
unzip Haben-2026.zip -d 2026
cd 2026
sha256sum -c pruefsummen.sha256
```

Die ZIPs und die entpackten Dateien sind unverschlüsselt. Bewahre sie geschützt auf und lösche sie nach Gebrauch.

### Uhrzeit des Backups ändern

Laufen viele Instanzen auf einem Server, verteilst du die Zeiten, damit nicht alle Backups gleichzeitig Platte, Prozessor und Backup-Ziel belasten.

**Compose:** Trag `BACKUP_TIME=02:40` (Form `HH:MM`, 00:00 bis 23:59) in die `.env` ein und erstelle den Dienst neu. `--no-deps` lässt App und Datenbank unberührt:

```bash
docker compose up -d --no-deps backup
```

Mit dem [Werkzeug für mehrere Instanzen](installation-instanzen.md#mit-dem-werkzeug) erledigt `backup-zeit` beides und prüft die Form vorher:

```bash
bun deploy/instanzen/haben-instanzen.ts backup-zeit firma1 02:40
```

Bei neuen Instanzen setzt `neu <name> <domain> --backup-zeit 02:40` die Zeit gleich beim Anlegen. Läuft gerade ein Backup, bricht das Neuerstellen des Dienstes es ab: Ändere die Zeit also nicht mitten im Lauf (`docker compose logs backup`).

**Quadlets:** Ändere `haben-backup.timer` nicht selbst, sonst lässt sie sich nicht mehr unverändert neu herunterladen. Lege die Zeit in einem Drop-in ab, `~/.config/systemd/user/haben-backup.timer.d/zeit.conf`:

```ini
[Timer]
OnCalendar=
OnCalendar=*-*-* 02:40:00
```

Die leere Zeile `OnCalendar=` setzt die Liste der Vorlage zurück; ohne sie liefe das Backup um 03:15 und um 02:40. Die Uhrzeit gilt in der Zeitzone des Servers. Danach:

```bash
systemctl --user daemon-reload
systemctl --user restart haben-backup.timer
systemctl --user list-timers haben-backup.timer
```

`list-timers` zeigt in der Spalte `NEXT`, wann der nächste Lauf ansteht.

### Dokumentenspeicher prüfen und aufräumen

Bricht ein Upload nach dem Speichern der Datei ab, kann eine Datei ohne Verweis zurückbleiben. Die tägliche Vollprüfung zählt solche Dateien und Reste abgebrochener Schreibvorgänge (`.tmp`), sobald sie älter als 24 Stunden sind. Sie löscht nichts. Unter **Kette prüfen**, in der Wochenmail und in `haben status` siehst du die Anzahl und den belegten Platz.

In `haben status --json` steht unter `speicher.verwaist` der letzte Stand mit `dateien`, `bytes` und `stand`. Bis zur ersten Zählung ist der Wert `null`. Bricht das Auflisten ab, bleibt der Wert für diesen Lauf ebenfalls `null` und das Log nennt die Ursache. Die Befunde zu fehlenden oder veränderten Dateien bleiben erhalten.

Mit [`FILE_CHECK_TIME`](installation-konfiguration.md#umgebungsvariablen) kannst du die Prüfung zeitlich vom Backup trennen. Trage etwa `FILE_CHECK_TIME=02:00` in die `.env` ein und erstelle den Dienst mit `docker compose up -d --no-deps app` neu. Wenn du eine ältere Compose-Vorlage verwendest, ergänze unter `app.environment` die Zeile `FILE_CHECK_TIME: ${FILE_CHECK_TIME:-}`.

Haben prüft beim ersten stündlichen Lauf ab 02:00 Uhr Berliner Zeit. Termine zwischen 23:00 Uhr und Mitternacht holt Haben nötigenfalls in der ersten Stunde des Folgetags nach. Ohne Angabe ist die Prüfung 24 Stunden nach dem letzten Lauf wieder fällig.

Mit diesem Befehl siehst du den aktuellen Bestand, ohne etwas zu löschen.

```bash
docker compose exec app haben dateien-aufraeumen
```

Prüfe die Liste und deine letzte Sicherung. Wenn du die verwaisten Dateien löschen willst, führe den Befehl mit `--loeschen` aus.

```bash
docker compose exec app haben dateien-aufraeumen --loeschen
```

Bei Quadlets ersetze `docker compose exec app` durch `podman exec haben-app`. Der Befehl prüft die Verweise vor dem Löschen erneut. Dateien, die inzwischen zu einem Datensatz gehören, bleiben erhalten. Für jede gelöschte Datei gibt der Befehl Hash oder Namen des temporären Rests und die Größe aus. Die nächste Vollprüfung aktualisiert die Anzeige.

### Repository auf einem zweiten System

Ohne `RESTIC_REPOSITORY` liegt das Backup im Volume `backups` bzw. `haben-backups` auf demselben Server. Das hilft gegen ein missglücktes Update, aber nicht gegen einen Plattenschaden, einen verlorenen Server oder ein versehentliches `docker compose down -v`, das die Volumes samt Backup löscht. Für den Ernstfall gehört das Repository auf ein zweites System. restic kennt dafür unter anderem:

| Ziel | `RESTIC_REPOSITORY` | Dazu |
| --- | --- | --- |
| SFTP | `sftp:backup@example.de:/srv/restic/haben` | SSH-Schlüssel einhängen: in `compose.override.yml` bei `backup` und `restore` `~/.ssh:/root/.ssh:ro` unter `volumes` eintragen ([SFTP Schritt für Schritt](#sftp-schritt-für-schritt)) bzw. `Volume=%h/.ssh:/root/.ssh:ro` in `haben-backup.container`. Der Host muss in `known_hosts` stehen |
| S3 (AWS, Hetzner, Backblaze …) | `s3:https://fsn1.your-objectstorage.com/bucket/haben` | `AWS_ACCESS_KEY_ID` und `AWS_SECRET_ACCESS_KEY` |
| Cloudflare R2 | `s3:https://<konto-id>.eu.r2.cloudflarestorage.com/<bucket>/haben` | `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` und `AWS_DEFAULT_REGION=auto`. Den Bucket legst du mit der Jurisdiktion EU an; nur dann gehört der Endpunkt mit `.eu.` dazu und die Daten bleiben in der EU. Ohne die Region signiert restic mit `us-east-1` |
| restic REST-Server | `rest:https://nutzer:passwort@backup.example.de/haben` | Sonderzeichen im Passwort prozentkodieren, etwa `/` als `%2F`, `#` als `%23`, `$` als `%24` |
| rclone (WebDAV, OneDrive, SMB und weitere) | `rclone:<abschnitt>:<pfad>` | rclone-Konfiguration als Datei einhängen ([Ziel über rclone](#ziel-über-rclone-für-webdav-onedrive-und-smb)); ohne Datei geht auch `rclone::<typ>,<parameter>:<pfad>`, dann stehen die Zugangsdaten aber im Klartext in der `.env` |

Das Protokoll des Backup-Containers und Haben nennen Ziel und Fehlermeldungen ohne Nutzer und Passwort.

Mit Compose trägst du die Werte in `.env` ein, mit den Quadlets in `~/.config/haben/backup.env`, zum Beispiel:

```sh
RESTIC_REPOSITORY=s3:https://fsn1.your-objectstorage.com/bucket/haben
AWS_ACCESS_KEY_ID=…
AWS_SECRET_ACCESS_KEY=…
```

`AWS_DEFAULT_REGION` ist optional.

#### Ziel über rclone für WebDAV, OneDrive und SMB

restic kennt nur wenige Ziele selbst. Für alles andere ruft es `rclone` auf, und rclone deckt [über 70 Speicher](https://rclone.org/overview/) ab: WebDAV (Nextcloud, HiDrive, Strato), OneDrive, Google Drive, Dropbox, Box, pCloud, SMB und weitere. Das Backup-Image bringt rclone mit; Haben baut die Typen nicht nach, sondern liest nur die rclone-Konfiguration. Was rclone kann, kann damit auch das Backup.

1. **Konfiguration anlegen**, auf einem Rechner mit Browser; OneDrive und Google Drive brauchen den Anmeldedialog dort:

    ```sh
    rclone config
    ```

    Abschnitt anlegen, Typ wählen, Zugangsdaten eintragen. Ergebnis ist eine Datei `~/.config/rclone/rclone.conf`. Ohne Dialog geht es auch, etwa für eine Nextcloud:

    ```sh
    rclone config create webdav webdav url=https://cloud.example.de/remote.php/dav/files/<nutzer> vendor=nextcloud user=<nutzer> pass=<App-Passwort>
    ```

    Das Passwort speichert rclone dabei verschleiert.

2. **Datei zum Server**, mit Rechten 600:

    ```sh
    install -m 600 rclone.conf /root/haben/rclone.conf
    ```

3. **Datei in den Container einhängen.** Compose: die Datei in `compose.override.yml` bei `backup` und `restore` einhängen, damit sie beim nächsten Herunterladen von `compose.yml` erhalten bleibt:

    ```yaml
    services:
      backup:
        volumes:
          - /root/haben/rclone.conf:/var/lib/haben-backup/rclone.conf:ro
      restore:
        volumes:
          - /root/haben/rclone.conf:/var/lib/haben-backup/rclone.conf:ro
    ```

    **Ziele mit Anmeldung (OneDrive, Google Drive, Box, Dropbox): Verzeichnis einhängen, keine einzelne Datei.** rclone erneuert dort den Token und schreibt die Konfiguration neu; in eine einzeln eingehängte Datei kann es das nicht, und das Ziel ist beim nächsten Lauf tot. Hänge ein Verzeichnis ein und nenne den Pfad in der `.env`:

    ```yaml
    services:
      backup:
        volumes:
          - /root/haben/rclone:/var/lib/haben-backup/rclone
      restore:
        volumes:
          - /root/haben/rclone:/var/lib/haben-backup/rclone
    ```

    ```sh
    RCLONE_CONFIG=/var/lib/haben-backup/rclone/rclone.conf
    ```

    WebDAV, SMB und SFTP schreiben nichts zurück; dort reicht die einzelne Datei.

    Auf anderen Plattformen:

    | Plattform | Einhängen |
    | --- | --- |
    | Quadlets | `Volume=%h/haben/rclone.conf:/var/lib/haben-backup/rclone.conf:ro` in `haben-backup.container`, mit Anmeldung `Volume=%h/haben/rclone:/var/lib/haben-backup/rclone`; danach `systemctl --user daemon-reload` |
    | Unraid | die Datei als zusätzlichen Pfad `/var/lib/haben-backup/rclone.conf` mit Zugriffsart „Nur lesen“ |
    | Helm | `backup.extraVolumes` und `backup.extraVolumeMounts`, für WebDAV und SMB aus einem Secret mit `subPath: rclone.conf`, mit Anmeldung ein PVC |

    Liegt die Datei nicht unter `/var/lib/haben-backup/rclone.conf`, setzt du `RCLONE_CONFIG` auf ihren Pfad.

4. **Ziel eintragen:** `RESTIC_REPOSITORY=rclone:<abschnitt>:<pfad>`. Der Abschnitt ist der Name in eckigen Klammern der Konfiguration, der Pfad der Ordner im Ziel, den Haben anlegt, etwa `rclone:onedrive:haben`. Ohne Konfigurationsdatei geht auch eine Verbindungszeichenkette wie `rclone::webdav,url='https://dav.example/haben':haben` (rclone-Doku, „Connection strings“); dann stehen die Zugangsdaten aber im Klartext in der `.env`.

5. **Starten** mit `docker compose up -d` bzw. `systemctl --user daemon-reload && systemctl --user start haben-backup.timer`, für einen Lauf sofort `systemctl --user start haben-backup`. Fehlt die Konfiguration oder der Abschnitt darin, meldet der Container das beim Start.

> [!IMPORTANT]
> Die rclone-Konfiguration ist ein Geheimnis: bei OneDrive steht ein OAuth-Token darin, bei WebDAV das Passwort. Verschleiert ist keine Verschlüsselung, wer die Datei liest, kommt an den Zugang. Deshalb Rechte 600, nicht ins Repository, und nicht in eine Sicherung, die jeder lesen kann.

Grenzen: restic legt viele kleine Objekte an. Bei OneDrive drosselt Microsoft gern, und `restic forget --prune` wird dort zäh, weil es Objekte liest, umbenennt und löscht. Für ein Repository von wenigen hundert Megabyte ist das unkritisch; wer mehr sichern will, nimmt S3 (nativ, ohne rclone) oder ein zweites System per SFTP.

#### SFTP Schritt für Schritt

Am Beispiel Docker Compose; die Befehle laufen als der Benutzer, der `docker compose` startet.

1. **Schlüssel anlegen:** `ssh-keygen -t ed25519 -N "" -f ~/.ssh/id_ed25519`. Den öffentlichen Teil (`~/.ssh/id_ed25519.pub`) beim Anbieter des Ziels für den SFTP- bzw. SSH-Zugang hinterlegen.
2. **Host in `known_hosts` eintragen:** `ssh-keyscan -t ed25519 <host> >> ~/.ssh/known_hosts`, danach einmal `ssh <benutzer>@<host>`; das muss ohne Passwortabfrage klappen.
3. **Einhängen:** in [`compose.override.yml`](installation.md#docker-compose) bei `backup` und `restore`:

    ```yaml
    services:
      backup:
        volumes:
          - ~/.ssh:/root/.ssh:ro
      restore:
        volumes:
          - ~/.ssh:/root/.ssh:ro
    ```

    Zeigt `~` auf dem Server nicht auf das richtige Verzeichnis, etwa auf einem NAS, den vollen Pfad nehmen, zum Beispiel `/share/homes/<benutzer>/.ssh:/root/.ssh:ro`.

4. **In `.env`:** `RESTIC_REPOSITORY=sftp:<benutzer>@<host>:/pfad/zum/backup`. Heißt der Schlüssel nicht `id_ed25519` oder `id_rsa`, eine `~/.ssh/config` mit `Host <host>` und `IdentityFile ~/.ssh/<name>` anlegen.
5. **Übernehmen und testen:** `docker compose up -d`, damit der Container mit Einhängung und neuer Variable startet, dann einmal `docker compose exec backup backup.sh`. Beim ersten Lauf legt es das Repository an.

#### Ziel gegen Löschen schützen

Wer den Server übernommen hat, kommt mit dessen Zugangsdaten auch an das Backup. Er kann ältere Stände löschen oder durch gefälschte ersetzen, und der [Test-Restore](#test-restore) vergleicht dann mit falschen Werten. Dagegen hilft ein Ziel, das alte Daten unabhängig vom Server behält:

- **S3 mit Versionen:** Schalte im Bucket die Versionierung ein und gib dem Server einen Zugangsschlüssel, der Versionen nicht endgültig löschen und den Bucket nicht umstellen darf. Löschen setzt dann nur eine Markierung, die Daten bleiben als ältere Version erhalten.
- **S3 mit Object Lock:** [Object Lock](https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-lock.html) sperrt jede Version zusätzlich für eine Frist ab dem Hochladen. Trag die Frist als Standard am Bucket ein, restic setzt selbst keine, und nimm den Modus „Compliance“: Dann löscht bis zum Ablauf niemand, auch du nicht. Im Modus „Governance“ kann ein Zugang mit passendem Recht die Sperre aufheben. restic lädt vorhandene Daten nicht neu hoch. Für ältere Stände ist die Frist also irgendwann vorbei, dann schützt nur noch das fehlende Recht zum Löschen.
- **NAS oder eigener Server:** Lass das Zielsystem selbst Snapshots seines Dateisystems anlegen (etwa mit ZFS oder Btrfs), die der Zugang des Backups nicht löschen darf.

So bleiben die echten Stände erhalten. Den Austausch bemerkt der Test-Restore trotzdem nicht. Vergleiche nach einem Verdacht deshalb die älteren Versionen oder die zweite Kopie von einem anderen Rechner aus.

Das Aufräumen nach der Aufbewahrung macht weiter das tägliche Backup. Wie lange Gelöschtes am Ziel wiederherstellbar bleibt, legst du dort fest, bei S3 mit einer Lebenszyklus-Regel für ältere Versionen. Nimm eine Frist, in der dir ein Einbruch sicher auffällt, zum Beispiel 90 Tage.

Ein rest-server mit `--append-only` geht nicht als direktes Ziel. Er verbietet das Löschen, und sobald ein Stand nach der Aufbewahrung wegfallen soll, gilt jedes Backup als fehlgeschlagen. Für eine zweite Kopie eignet er sich: Ein anderer Rechner überträgt die Stände mit `restic copy`. Aufräumen solltest du dort nur von einem [getrennten, gut gesicherten Rechner](https://restic.readthedocs.io/en/stable/060_forget.html#security-considerations-in-append-only-mode) aus.

### Test-Restore

Alle `RESTORE_CHECK_DAYS` Tage (Standard 7, `0` schaltet es ab) macht der Backup-Container Folgendes:

- Er liest einen Teil der Daten im Repository (`restic check`, `RESTORE_CHECK_SUBSET`, Standard `5%`).
- Er spielt das neue Backup in eine Wegwerf-Datenbank ein und prüft darin Hash-Kette und Siegel wie **Kette prüfen**. Auch ein [erklärter Befund](buchhaltung.md#befund-erklären) lässt ihn scheitern.
- Er vergleicht darin den letzten Eintrag mit der laufenden Datenbank.
- Er vergleicht den [Prüfwert](buchhaltung.md#manipulationserkennung-hash-kette-und-siegel) jedes älteren Stands mit der laufenden Datenbank. Dafür liegt in jedem Stand die Datei `pruefwert.txt` mit Nummer und Hash des letzten Eintrags; eingespielt wird der ältere Stand nicht. Fehlt die Datei in einem jüngeren Stand, obwohl ältere sie haben, schlägt der Test-Restore fehl.
- Er prüft zufällige Dateien gegen ihre Prüfsumme (`RESTORE_CHECK_FILES`, Standard 20). Verschlüsselte Belege entschlüsselt er dafür mit demselben `STORAGE_ENCRYPTION_KEY` wie die App ([Belegdateien verschlüsseln](installation-konfiguration.md#belegdateien-verschlüsseln)); eine Datei, die die App so nicht öffnen würde, lässt ihn scheitern.

`RESTORE_CHECK_SUBSET` und `RESTORE_CHECK_FILES` wirken nur bei den Quadlets in `backup.env`; `compose.yml` reicht sie nicht durch.

Das Ergebnis steht in der App und nennt, mit wie vielen älteren Ständen seit wann er verglichen hat. Stände von vor der Einführung der Datei zählt es als „ohne Prüfwert“. Hat noch kein älterer Stand die Datei, etwa beim ersten Test-Restore direkt nach dem Update, steht dort statt der Anzahl „noch kein älterer Stand mit Prüfwert“. Der Vergleich beginnt dann mit dem nächsten Test-Restore.

Der Datenbankserver braucht dafür kurzzeitig Platz für eine zweite Kopie der Datenbank. Von Hand: `docker compose exec backup restore-check.sh` bzw. mit den Quadlets `podman run` wie unten unter Wiederherstellen, mit `restore-check.sh` statt `restore.sh latest`, `/belege` nur lesend und bei verschlüsselten Belegen `--secret haben-storage-key,type=env,target=STORAGE_ENCRYPTION_KEY`.

#### Wenn der Vergleich abweicht

„Die laufende Hash-Kette passt nicht zu … älteren Ständen“ heißt: Das Änderungsprotokoll ist nicht mehr dasselbe wie damals. Dafür gibt es drei Gründe.

- **Du hast einen älteren Stand eingespielt,** etwa um ein Update zurückzunehmen. Die Stände, die zwischen ihm und dem Einspielen entstanden sind, enthalten Einträge, die es nicht mehr gibt. Gib ihnen einen anderen Tag, dann zählen sie beim Vergleich nicht mehr mit.
- **Im Repository liegen Stände einer anderen Installation,** etwa weil du Haben neu aufgesetzt hast oder zwei Instanzen dasselbe Repository mit demselben `BACKUP_HOST` nutzen. Gib den fremden Ständen einen anderen Tag. Laufen beide Instanzen weiter, braucht jede einen eigenen `BACKUP_HOST`.
- **Nichts davon trifft zu.** Dann wurden Einträge geändert oder gelöscht, und die älteren Stände sind der Nachweis. [Sichere zuerst das Repository](#repository-als-nachweis-sichern), sonst löscht das tägliche Aufräumen nach und nach die Stände der letzten zwei Wochen. Geh dann weiter vor wie unter [Wenn die Prüfung etwas findet](buchhaltung.md#wenn-die-prüfung-etwas-findet).

„Ohne Prüfwert, obwohl ältere Stände einen haben“ heißt: In den genannten Ständen fehlt die Datei `pruefwert.txt`. Das passiert, wenn du zwischendurch ein älteres Backup-Image benutzt hast oder die Hash-Kette beim Backup nicht lesbar war. Dann steht es im Log des Backup-Containers. Gib auch diesen Ständen einen anderen Tag. Ist der neueste dabei, mach zuerst ein neues Backup. Findest du keinen solchen Grund, behandle die Meldung wie eine Abweichung. Dasselbe gilt für „Dem Dump fehlt die Prüfung der Hash-Kette“.

So bekommen die verworfenen Stände einen anderen Tag, mit den Kennungen aus der Liste:

```sh
docker compose exec backup restic snapshots --tag haben
docker compose exec backup restic tag --set haben-verworfen <kennung> <kennung>
docker compose exec backup restore-check.sh
```

Mit den Quadlets nimmst du `podman run` wie unten unter Wiederherstellen und schreibst den Befehl ab `restic` statt `restore.sh latest`, in [Kubernetes](kubernetes.md) `kubectl -n haben exec deploy/haben -c backup -- restic …`. Notiere, wann und warum du eingespielt hast. Das tägliche Aufräumen lässt Stände mit anderem Tag liegen. Sie haben jetzt neue Kennungen, `restic snapshots --tag haben-verworfen` zeigt sie. Brauchst du die Stände nicht mehr, löschst du sie mit `restic forget --prune <kennung>`.

#### Repository als Nachweis sichern

Diese Befehle kopieren das Repository aus dem Volume unter `/backups`. Hast du auf ein [zweites System](#repository-auf-einem-zweiten-system) umgestellt, liegt dort höchstens noch ein alter Stand. Halte das Backup dann genauso an, kopiere aber auf dem zweiten System das ganze Verzeichnis oder den Bucket.

Lass dir zuerst mit `restic snapshots` ohne `--tag` alle Stände zeigen, die letzte Zeile nennt ihre Anzahl. Halte dann das tägliche Backup an, nicht während eines laufenden Backups, und kopiere das ganze Repository. Datum und Uhrzeit im Namen sorgen dafür, dass ein zweiter Versuch nicht in eine abgebrochene Kopie schreibt. Der letzte Befehl listet die Stände in der Kopie auf, je Stand eine Datei unter `snapshots`.

Mit Compose:

```sh
docker compose stop backup
kopie="haben-repository-$(date +%Y-%m-%d-%H%M%S)"
docker compose cp backup:/backups "$kopie"
ls "$kopie/snapshots"
```

Mit den Quadlets, `disable` hält das Backup auch über einen Neustart des Rechners an:

```sh
systemctl --user disable --now haben-backup.timer
kopie="haben-repository-$(date +%Y-%m-%d-%H%M%S).tar"
podman volume export haben-backups --output "$kopie"
tar -tf "$kopie" | grep 'snapshots/.'
```

In Kubernetes läuft das Backup im Pod der App. `restore.enabled` stoppt beide und hängt das Repository in einem eigenen Pod ein, [mit Flux](kubernetes.md#mit-flux) setzt du es per Commit:

```sh
helm upgrade haben ./haben/deploy/helm -n haben -f werte.yaml --set restore.enabled=true
kubectl -n haben rollout status deploy/haben-restore
kopie="haben-repository-$(date +%Y-%m-%d-%H%M%S).tar"
kubectl -n haben exec deploy/haben-restore -- tar -C /backups -cf - . > "$kopie"
tar -tf "$kopie" | grep 'snapshots/.'
```

Vollständig ist die Kopie, wenn kein Befehl einen Fehler gemeldet hat und sie so viele Stände enthält, wie `restic snapshots` gezählt hat. Sonst lösch sie und kopiere noch einmal.

Bring die Kopie auf einen anderen Rechner oder Datenträger, an den der Server nicht herankommt. Sie ist verschlüsselt wie das Original, bewahre das `RESTIC_PASSWORD` von heute dazu auf.

Starte das Backup erst wieder, wenn die Kopie vollständig ist, denn der nächste Lauf räumt im Repository auf:

- **Compose:** `docker compose start backup`
- **Quadlets:** `systemctl --user enable --now haben-backup.timer`
- **Kubernetes:** `helm upgrade haben ./haben/deploy/helm -n haben -f werte.yaml`

### Wiederherstellen

`restore.sh` im Backup-Image ersetzt Datenbank und Belege vollständig durch einen Stand aus dem Backup. Es fragt vorher nach und macht nur bei `ja` weiter. Läuft die App noch oder scheitert das Einspielen, bricht es ab, ohne etwas zu ändern. Ebenso, wenn die Belege im Stand [verschlüsselt](installation-konfiguration.md#belegdateien-verschlüsseln) liegen, aber keine unter dem eingetragenen `STORAGE_ENCRYPTION_KEY`. Die Meldung nennt die Kennung ihres Schlüssels, den Ordner unter `enc/`. Die Kennung eines aufbewahrten Schlüssels zeigt `base64 -d <datei mit dem Schlüssel> | sha256sum | cut -c1-8`.

Mit Compose:

```sh
docker compose stop app
docker compose run --rm restore          # verfügbare Stände anzeigen
docker compose run --rm restore latest   # oder eine Snapshot-ID
docker compose up -d
```

Mit den Quadlets:

```sh
systemctl --user stop haben-app
podman run --rm -it --network haben --env-file ~/.config/haben/backup.env -e PGHOST=haben-db \
  --secret haben-db-password,type=env,target=PGPASSWORD \
  --secret haben-restic-password,type=env,target=RESTIC_PASSWORD \
  -v haben-belege:/belege -v haben-backups:/backups \
  docker.io/tristanteu/haben-backup:latest restore.sh latest   # ohne latest: Stände anzeigen
systemctl --user start haben-app
```

Liegt das Repository per SFTP auf einem anderen System, gehört `-v ~/.ssh:/root/.ssh:ro` dazu, bei einem rclone-Ziel `-v ~/haben/rclone.conf:/var/lib/haben-backup/rclone.conf:ro`. Bei verschlüsselten Belegen kommt `--secret haben-storage-key,type=env,target=STORAGE_ENCRYPTION_KEY` dazu.

Stammt der Stand aus der Zeit vor einem Wechsel von `STORAGE_ENCRYPTION_KEY`, liegen seine Belege unter dem damaligen Schlüssel. Trag ihn vor dem Einspielen ein, in der `.env` bzw. im Secret `haben-storage-key` wie beim Wechseln unter [Belegdateien verschlüsseln](installation-konfiguration.md#belegdateien-verschlüsseln). `docker compose up -d` gibt App und Backup den geänderten Schlüssel, `start` würde die alten Container mit dem alten starten. Zum heutigen Schlüssel kommst du danach wie bei einem Wechsel.

Danach meldest du dich an und prüfst Stichproben, etwa die letzte Rechnung, den letzten Beleg und die Bankumsätze. War es nicht der neueste Stand, gibst du den jüngeren einen [anderen Tag](#wenn-der-vergleich-abweicht), sonst schlägt der nächste Test-Restore fehl.

Auf einem frischen System:

1. Haben wie bei der [Installation](installation.md) einrichten, mit denselben Werten für `HABEN_ENCRYPTION_KEY`, `BETTER_AUTH_SECRET`, `STORAGE_ENCRYPTION_KEY` (falls gesetzt), das Passwort des Backups und `RESTIC_REPOSITORY`.
2. Nur die Datenbank starten (`docker compose up -d db` bzw. `systemctl --user start haben-db`).
3. Die App-Rolle aus [Getrennte Datenbankrollen](installation-konfiguration.md#getrennte-datenbankrollen) anlegen; der Dump enthält keine Rollen. Ihr Passwort darf neu sein, wenn `DATABASE_URL` dazu passt.
4. Den Stand wie oben wiederherstellen und die App starten.

Probiere die Wiederherstellung einmal aus, bevor du dich auf das Backup verlässt.

### Auf einen anderen Server umziehen

Ein Umzug ist ein Backup auf dem alten und ein Wiederherstellen auf dem neuen System.

1. **Anmeldung mit Passwort zulassen.** Nur wenn sich die Adresse ändert: Ist **Nur mit Passkey anmelden** eingeschaltet, lass auf dem alten System unter **Einstellungen › Sicherheit › Passkeys** mit **Passwort wieder zulassen** die Anmeldung mit Passwort wieder zu. Das gilt je Zugang, auch für die Steuerberatung. Passkeys sind an die Adresse gebunden und gehen an der neuen nicht mehr ([Passkeys nach einem Domainwechsel](installation-probleme.md#passkeys-und-domain)).
2. **Prüfwert notieren.** Unter **Einstellungen › Prüfung und Betrieb › Änderungsprotokoll prüfen** steht der aktuelle Prüfwert. Notiere ihn ganz, mit Nummer.
3. **App stoppen, letztes Backup.** Stoppe danach die App (`docker compose stop app` bzw. `systemctl --user stop haben-app`) und mach ein letztes Backup. Solange die App läuft, holt sie weiter Bankumsätze und Post von ELSTER ab und schreibt wiederkehrende Rechnungen. Das fehlte sonst im Backup.
4. **Wiederherstellen.** Auf dem neuen System Haben einrichten und das Backup einspielen, wie unter [Wiederherstellen](#wiederherstellen) für ein frisches System beschrieben, mit denselben Schlüsseln.
5. **Anmelden.** An derselben Adresse meldest du dich an wie bisher. An einer neuen Adresse meldest du dich mit E-Mail und Passwort an, legst neue Passkeys an und entfernst die alten. Mit [Single Sign-on](installation-sso.md#haben-konfigurieren) übernimmst du dessen Einstellungen und trägst beim Anmeldedienst die neue Adresse ein.
6. **Prüfen.** „Kette prüfen“ zeigt, dass Festschreibungen, Änderungsprotokoll und Siegel zusammenpassen. Füge dann den notierten Prüfwert in das Feld **Prüfwert aus Mail oder Jahresarchiv** ein und klicke **Vergleichen**. Stimmt er, enthält das Backup den notierten Stand und ist kein älteres ([Hash-Kette und Siegel](buchhaltung.md#manipulationserkennung-hash-kette-und-siegel)).

Die App auf dem alten System bleibt gestoppt, sonst arbeiten zwei Instanzen nebeneinander. Du löschst das alte System erst, wenn die Prüfung stimmt.

### Update zurücknehmen

1. Vor dem Update ein Backup machen (`docker compose exec backup backup.sh` bzw. `systemctl --user start haben-backup`), wie unter [Updates](#updates).
2. Geht nach dem Update etwas schief: die vorherige Version fest eintragen, in `compose.override.yml` beim Dienst `app` und, mit [Secrets als Dateien](installation-konfiguration.md#secrets-als-dateien), auch beim Dienst `migrate` etwa `image: tristanteu/haben:x.y.z` (der [Compose-Generator](compose-generator.md) setzt den Tag für alle Dienste, die er erzeugt), im Quadlet `Image=docker.io/tristanteu/haben:x.y.z`. Bei einer Instanz aus dem [Werkzeug](installation-instanzen.md#mit-dem-werkzeug) stehen die Zeilen `image:` für `app`, `db`, `backup` und `restore` dort, sobald `neu` oder `update` sie eingetragen hat; du änderst bei allen vier die Version. `update --version` nimmt keine ältere Version, weil die Datenbank dann schon migriert ist.
3. Den Stand von vor dem Update einspielen, wie oben unter [Wiederherstellen](#wiederherstellen). Die Snapshot-ID zeigt `restore.sh` ohne Argument; `latest` passt nur, wenn seit dem Update kein Backup mehr lief.
4. Die App starten (`docker compose up -d` bzw. `systemctl --user daemon-reload && systemctl --user start haben-app`).
5. Backups, die seit dem Update entstanden sind, passen nicht mehr zur eingespielten Datenbank. Gib ihnen einen anderen Tag, siehe [Wenn der Vergleich abweicht](#wenn-der-vergleich-abweicht). Hast du auch das Backup-Image auf eine ältere Version gesetzt, fehlt seinen Ständen womöglich der Prüfwert. Nach dem nächsten Update meldet der Test-Restore sie als „Ohne Prüfwert“, wenn ältere Stände einen haben. Auch sie bekommen dann einen anderen Tag.

Nur das alte Image ohne das alte Backup reicht nicht: Die alte Version startet dann mit einer Datenbank, die schon migriert ist.

## Updates

**Dauerbelege aus Versionen vor 0.17.0:** Ist an einer Vorlage noch ein Privatanteil in Prozent gespeichert, starte Haben einmal mit Version 0.17.0 oder 0.18.0 (Version fest eintragen wie unter [Update zurücknehmen](#update-zurücknehmen)). Beim Start stellt diese Version den Privatanteil auf eine Entnahmezeile um. Danach kannst du auf die aktuelle Version aktualisieren. Das gilt auch beim Einspielen eines Backups aus der Zeit vor 0.17.0.

Welche Version die neueste ist, zeigt **Einstellungen › Prüfung und Betrieb › Version**. Vor jedem Update ein Backup machen; nur damit lässt sich das Update zurücknehmen, siehe [Update zurücknehmen](#update-zurücknehmen). Die Migrationen laufen beim Start der App; schlägt eine fehl, startet sie nicht, und der Grund steht im Log. Mit [Secrets als Dateien](installation-konfiguration.md#secrets-als-dateien) migriert vorher der Dienst `migrate`, der Grund steht dann in `docker compose logs migrate`. Mit Compose:

```sh
docker compose exec backup backup.sh   # Stand vor dem Update sichern
docker compose pull && docker compose up -d
```

Mit den Quadlets:

```sh
systemctl --user start haben-backup    # Stand vor dem Update sichern
podman auto-update                     # neue Images ziehen, haben-app und haben-db neu starten
podman pull docker.io/tristanteu/haben-backup:latest
```

`podman auto-update` erfasst nur laufende Container. Das Backup läuft bloß kurz, sein Image holst du deshalb mit `podman pull`.

Für die Jahresarchive im Backup braucht eine ältere Installation einmal [ein weiteres Volume](#jahresarchive-ohne-haben-lesen).

- **Automatisch:** `haben-app.container` und `haben-db.container` tragen `AutoUpdate=registry`; mit `systemctl --user enable --now podman-auto-update.timer` prüft Podman täglich selbst auf neue Images.
- **Fester Stand:** Lade die Quadlet-Vorlagen mit `TAG=vx.y.z` und setze `Image=` in `haben-app.container`, `haben-db.container` und `haben-backup.container` jeweils auf den Image-Tag `x.y.z`.
- **Selbst gebautes Image:** `git pull`, `podman build -t haben -f Containerfile .` und `systemctl --user restart haben-app`.

`podman auto-update` tauscht nur das Image. Lädst du neue Quadlet-Dateien wie `haben-app.container`, hole auch die `.volume`-Dateien, auf die sie verweisen (etwa `haben-eric-log.volume`), und führe danach `systemctl --user daemon-reload` aus.

### PostgreSQL-Update

Die Datenbank läuft im Image `tristanteu/haben-db` (aus `deploy/db`): das offizielle `postgres:19` plus die Programme der älteren Versionen ab 16.

Findet der Container beim Start im Volume noch einen Datenbestand einer älteren Version, hebt er ihn mit `pg_upgrade` an und startet danach normal. Ein Update auf ein neues Postgres ist damit ein normales Update wie oben, mit Backup vorher. Das Upgrade dauert bei einer Buchhaltung meist unter einer Minute; im Log steht es so:

```text
haben-db: Aktualisiere die Datenbank von PostgreSQL 16 (/var/lib/postgresql/data) auf 19 (/var/lib/postgresql/data/19/docker) …
haben-db: Upgrade auf PostgreSQL 19 fertig. Der alte Bestand liegt unverändert in /var/lib/postgresql/data/16/docker;
```

Im Volume liegt danach je Version ein Verzeichnis, `16/docker` mit dem alten und `19/docker` mit dem neuen Bestand. `pg_upgrade` kopiert, der alte Bestand bleibt also unverändert erhalten und braucht noch einmal so viel Platz wie die Datenbank. Läuft Haben einwandfrei, kann er weg:

```sh
docker compose exec db rm -rf /var/lib/postgresql/data/16   # Compose
podman exec haben-db rm -rf /var/lib/postgresql/data/16     # Quadlets
```

Schlägt das Upgrade fehl, bricht der Container mit der Meldung von `pg_upgrade` ab und lässt alles, wie es war: Mit dem bisherigen Image (`image: postgres:16` beim Dienst `db` in `compose.override.yml`, `Image=docker.io/library/postgres:16` im Quadlet) startet die alte Datenbank wieder.

Steht in deiner `compose.yml` bzw. `haben-db.container` noch `postgres:16` (Installationen bis Haben 0.2), ändert ein Update der Images daran nichts: Setz das Image des Dienstes `db` auf `tristanteu/haben-db:latest` oder hol die Datei einmal neu, mit Backup vorher.

### Update auf das Journal

Wer vor Version 0.7.0 gebucht hat, bei dem prüft Haben beim ersten Start nach dem Update einmal, ob die gesendeten Voranmeldungen, Zusammenfassenden Meldungen und Jahreserklärungen mit dem Journal übereinstimmen (wie der [Abgleich im Journal](buchhaltung.md#abgleich-im-journal)).

Belege mit § 13b oder innergemeinschaftlichem Erwerb und Zahlungen auf Ausgangsrechnungen bei Ist, die vor dem Update gebucht wurden, liest Haben dabei mit der Bemessungsgrundlage, die eine heutige Buchung trüge; die gebuchten Zeilen bleiben unverändert, und eine Zahlung, die davon abweicht, meldet die Prüfung.

Stimmt alles, ändert sich nichts. **Bei einer Abweichung startet Haben nicht**; im Log stehen Jahr, Zeitraum und Befund mit beiden Beträgen, die Daten bleiben unverändert. Dann gibt es zwei Wege:

- **Auf der bisherigen Version bleiben**, bis das Jahr erklärt ist: das Image auf die letzte Version vor dem Update festsetzen (`tristanteu/haben:x.y.z`, mit Secrets als Dateien auch beim Dienst `migrate`; die Version nennt die Release-Notiz). Eine Berichtigung eines solchen Jahres geht nur mit dieser Version.
- **Die Abweichung übernehmen:** `HABEN_ABWEICHUNG_UEBERNEHMEN=2026` setzen (mehrere Jahre mit Komma) und neu starten. Gesendete Meldungen bleiben, wie sie sind; alles Offene rechnet aus dem Journal, und eine [berichtigte Voranmeldung](umsatzsteuer.md#berichtigte-anmeldung) in diesem Jahr beginnt mit den gesendeten Werten. Die Befunde stehen im Änderungsprotokoll.

> [!WARNING]
> Kläre das vorher mit deiner Steuerberatung. Ergibt das Journal für ein gemeldetes Jahr etwas anderes, prüfe, ob die damals gemeldeten Werte unrichtig waren. Kann es dadurch zu einer Verkürzung von Steuern kommen oder ist es dazu gekommen und läuft die Festsetzungsfrist noch, ist das unverzüglich anzuzeigen und die Voranmeldung bzw. Erklärung zu berichtigen ([§ 153 Abs. 1 Satz 1 Nr. 1 AO](https://www.gesetze-im-internet.de/ao_1977/__153.html)).
