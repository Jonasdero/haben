---
title: "ERiC, KI-Auslesung, Kontoabruf einbinden"
description: >-
  ERiC für ELSTER einbinden (auch auf arm64), KI-Auslesung mit Anthropic oder einem OpenAI-kompatiblen Dienst wie Ollama, Kontoabruf über Enable Banking, FinTS oder Vivid.
---

# Anbindungen

## ERiC einbinden

ERiC ist die Bibliothek der Finanzverwaltung für ELSTER. Sie ist kostenlos, darf aber nicht mit Haben weitergegeben werden. Deshalb lädt Haben sie auf deinen Wunsch direkt von `download.elster.de` auf deinen Server, nur den Teil für Linux x86_64 (rund 300 MB). Mit dem Download stimmst du den [Nutzungsbedingungen von ERiC](https://www.elster.de/elsterweb/entwickler/infoseite/eric) zu.

| Weg | So geht's |
| --- | --- |
| Per Knopf | **Einstellungen › ELSTER › ERiC**: Version prüfen, den Nutzungsbedingungen zustimmen, **Herunterladen und einrichten**. Der Download läuft im Hintergrund; danach prüft und sendet Haben ohne Neustart über ERiC |
| Beim Start | `ERIC_AUTO_INSTALL=ja` in `.env` bzw. `haben.env`. Fehlt ERiC, lädt der Container es vor dem Start der App; schlägt das fehl, startet die App trotzdem (simuliert) |
| Auf der Kommandozeile | `docker compose exec app bun /app/packages/elster/src/install-cli.ts --lizenz-akzeptiert [Version]` bzw. `podman exec haben-app …` |

- **Prüfsumme:** Mit `ERIC_SHA256` legst du die erwartete Prüfsumme fest, etwa die einer Installation, der du schon vertraust; weicht der Download ab, installiert Haben ihn nicht.
- **Speicher:** ERiC landet im Volume `eric` bzw. `haben-eric`; während der Installation braucht es kurz rund 800 MB frei.
- **Version:** Die Version, die Haben vorschlägt, ist die zuletzt bekannte; die aktuelle steht auf der Infoseite. Die Finanzverwaltung stellt alte Versionen nach einiger Zeit ab, und Vordrucke eines neuen Jahres brauchen meist eine neue Version. Dann die neue Versionsnummer eintragen und erneut laden.
- **Hersteller-ID und Datenschutzhinweise:** Zum Prüfen und Übermitteln brauchst du zusätzlich eine eigene Hersteller-ID; ERiC nimmt die frühere Test-Hersteller-ID nicht mehr an. Vor der ersten Nutzung bestätigst du außerdem unter **Einstellungen › ELSTER › ERiC** die Datenschutzhinweise der Finanzverwaltung, wie es der ERiC-Lizenzvertrag verlangt. Siehe [ELSTER einrichten](einrichtung-elster.md), dort auch, wer bei Haben als Hersteller gilt.

Lieber von Hand? Entpacke das Paket auf dem Host nach `/opt/eric`, sodass `/opt/eric/lib/libericapi.so` und `/opt/eric/lib/plugins/` existieren (bei älteren ERiC-Versionen `lib/plugins2/`), und binde es ein. `ERIC_HOME` hat Vorrang vor dem heruntergeladenen ERiC.

| | Compose | Quadlet |
| --- | --- | --- |
| Verzeichnis mounten | in `compose.override.yml` beim Dienst `app` unter `volumes` `- /opt/eric:/opt/eric:ro` eintragen (Beispiel in der [Beispiel-Override-Datei](installation.md#beispiel-override-datei)) | in `haben-app.container` die Zeile `Volume=/opt/eric:/opt/eric:ro` einkommentieren |
| Variable | `ERIC_HOME=/opt/eric` in `.env` | `ERIC_HOME=/opt/eric` in `haben.env` einkommentieren |
| Neu starten | `docker compose up -d` | `systemctl --user daemon-reload && systemctl --user restart haben-app` |

Ohne ERiC prüft und sendet Haben nur simuliert; die Oberfläche zeigt „Senden ist noch nicht eingerichtet“, und nichts geht an das Finanzamt.

Ob ERiC lädt, zeigt `docker compose exec app haben eric pruefen` bzw. `podman exec haben-app haben eric pruefen`, etwa nach einem Update von Haben oder ERiC und nach dem Einbinden von Hand. Der Befehl braucht weder Zertifikat noch Netz und sendet nichts: ERiC prüft eine erfundene Voranmeldung und die Anfragen an das Postfach.

- **Ausgabe:** Version und Pfad von ERiC, ob ERiC die Hersteller-ID annimmt, und je Prüfung der Code von ERiC. Fehlt die Bibliothek, das Plugin der Voranmeldung oder die Hersteller-ID, nennt er genau das.
- **Für Skripte:** `--json` gibt dasselbe als JSON aus; der Exit-Code ist nur 0, wenn alles durchläuft.

### ELSTER auf arm64

Die x86_64-Laufzeit lohnt sich erst mit eigener Hersteller-ID: ERiC verlangt sie schon fürs Prüfen, zum Senden kommt die Zertifikatsdatei dazu ([ELSTER einrichten](einrichtung-elster.md#was-du-brauchst)).

ERiC gibt die Finanzverwaltung nur als fertige Bibliothek heraus, für Server nur für Linux x86_64; selbst übersetzen lässt sie sich nicht. Auf einem arm64-Server (Raspberry Pi, Ampere, Jetson) läuft Haben trotzdem nativ: Emuliert wird nur der kurzlebige Kindprozess, der für jede Prüfung und Übermittlung ERiC lädt. `ERIC_WORKER_COMMAND` startet ihn mit QEMU als x86_64-Prozess, mit Bun und den Bibliotheken aus dem amd64-Image derselben Haben-Version.

Das ist deutlich langsamer, rund 25 Sekunden je Aufruf statt einer. Für gelegentliche Meldungen reicht das; nach 120 Sekunden bricht Haben einen Aufruf ab.

1. **QEMU besorgen:** ein statisch gebautes `qemu-x86_64` (User-Mode) ab Version 9; mit 8.2 stürzt Bun schon beim Start ab. Debian ab 13 hat es im Paket `qemu-user` (`/usr/bin/qemu-x86_64`), Alpine ab 3.20 im Paket `qemu-x86_64`, ältere Systeme wie Ubuntu 24.04 nur 8.2 in `qemu-user-static`. Das Programm aus dem Debian-Paket läuft auch dort, z. B. mit `apt-get download qemu-user` in einem Container mit `debian:trixie` und `dpkg-deb -x`.
2. **Laufzeit anlegen:** auf dem Host als root, mit derselben Version wie das App-Image. Das Skript kommt vom Tag dieser Version, damit Skript und App zusammenpassen:

    ```sh
    VERSION=x.y.z   # Version deines App-Images
    curl -O https://raw.githubusercontent.com/Speicherstadt/haben/v$VERSION/deploy/eric-x86_64/einrichten.sh
    sudo QEMU=/pfad/zu/qemu-x86_64 sh einrichten.sh $VERSION /opt/haben-x86_64
    ```

    Das Skript startet QEMU zuerst in einem leeren chroot: Nur ein statisch gebautes QEMU läuft dort, wie später im Container. Dann lädt es das amd64-Image von Haben, entpackt es nach `/opt/haben-x86_64/root` (rund 730 MB), kopiert QEMU daneben und legt `worker.sh` an, den Befehl für `ERIC_WORKER_COMMAND`.

3. **In der App einbinden** und neu starten:

    | | Compose | Quadlet |
    | --- | --- | --- |
    | Verzeichnis mounten | in `compose.override.yml` beim Dienst `app` unter `volumes` `- /opt/haben-x86_64:/opt/haben-x86_64:ro` eintragen (Beispiel in der [Beispiel-Override-Datei](installation.md#beispiel-override-datei); der [Compose-Generator](compose-generator.md) erzeugt Mount und Variable) | in `haben-app.container` die Zeile `Volume=/opt/haben-x86_64:/opt/haben-x86_64:ro` einkommentieren |
    | Variable | `ERIC_WORKER_COMMAND=/opt/haben-x86_64/worker.sh` in `.env` | `ERIC_WORKER_COMMAND=/opt/haben-x86_64/worker.sh` in `haben.env` einkommentieren |
    | Neu starten | `docker compose up -d` | `systemctl --user daemon-reload && systemctl --user restart haben-app` |

4. **ERiC laden** wie oben unter [ERiC einbinden](#eric-einbinden); mit `ERIC_WORKER_COMMAND` bietet Haben den Download auch auf arm64 an. Danach zeigt `haben eric pruefen`, ob ERiC unter QEMU lädt; ohne `ERIC_WORKER_COMMAND` endet er auf arm64 mit „ERiC gibt es nur für Linux x86_64: auf arm64 ERIC_WORKER_COMMAND setzen (ELSTER auf arm64).“

Ausprobiert sind so bisher Prüfen und Postfach mit echtem ERiC. **Eine echte Übermittlung an ELSTER unter QEMU hat noch niemand getestet.** Der Weg ist derselbe wie beim Prüfen, nur mit Zertifikat und Netz. Prüfe deine erste Meldung danach im ELSTER-Portal.

Nach jedem Update von Haben `einrichten.sh` mit der neuen Version wiederholen. `worker.sh` vergleicht beide Versionen und startet nicht, wenn sie verschieden sind; Haben zeigt dann „x86_64-Laufzeit für ERiC ist Version …“ an.

## KI-Auslesung (Anthropic)

Optional. Ist `ANTHROPIC_API_KEY` gesetzt, liest Haben Belege, die keine E-Rechnung sind, mit Claude aus. Ohne die Variable trägst du den Schlüssel in Haben unter **Einstellungen › KI-Assistenten und API** ein ([Erste Schritte](einrichtung.md#ki-auslesung-von-belegen)); ist sie gesetzt, gilt nur sie. Mit Podman:

```sh
read -rs KEY   # Schlüssel einfügen, Enter; so landet er nicht in der Shell-Historie
printf '%s' "$KEY" | podman secret create haben-anthropic-key - && unset KEY
# in haben-app.container die Zeile "Secret=haben-anthropic-key,…" einkommentieren
systemctl --user daemon-reload && systemctl --user restart haben-app
```

An Anthropic geht nur die Belegdatei mit einer festen Anweisung, nach dem Hochladen oder mit „Mit KI neu auslesen“; E-Rechnungen liest Haben immer lokal. Was genau gesendet wird und zurückkommt, steht unter [KI-Auslesung](belege.md#ki-auslesung).

## KI-Auslesung über OpenAI-kompatible Schnittstelle

Optional und statt Anthropic. Haben spricht jeden Dienst an, der die OpenAI-Schnittstelle `POST /v1/chat/completions` anbietet. Den Zugang kannst du auch unter **Einstellungen › KI-Assistenten und API** eintragen, solange die Umgebung keinen Anbieter vorgibt ([Erste Schritte](einrichtung.md#ki-auslesung-von-belegen)):

- **Selbst betrieben:** etwa mit [Ollama](https://docs.ollama.com/api/openai-compatibility), LM Studio, vLLM oder Docker Model Runner (`docker model run`). Ein schon laufender Dienst genügt; einen Modell-Container bringt Haben nicht mit.
- **In der Cloud:** etwa [OpenRouter](https://openrouter.ai/docs/quickstart), OpenAI oder ein anderer Anbieter mit OpenAI-kompatibler API.

Für die Standardeinstellung brauchst du ein Vision-Modell wie `qwen2.5vl`. Für PDFs mit auslesbarer Textschicht kannst du mit `EXTRACTION_INPUT=text` auch ein reines Textmodell verwenden. Reine Texterkennung (OCR) reicht zum Ausfüllen der Belegfelder nicht aus.

```sh
# .env (Compose) bzw. haben.env (Quadlets)
EXTRACTION_BASE_URL=http://host.docker.internal:11434/v1
EXTRACTION_MODEL=qwen2.5vl:7b
```

Für einen Dienst in der Cloud kommen Adresse, Modellname und Schlüssel vom Anbieter, etwa für OpenRouter:

```sh
EXTRACTION_BASE_URL=https://openrouter.ai/api/v1
EXTRACTION_MODEL=qwen/qwen2.5-vl-72b-instruct   # Modellname wie in der Modellliste des Anbieters, mit Bildeingabe
EXTRACTION_API_KEY=sk-or-…                      # Quadlets: als Secret haben-extraction-key
```

Was dabei passiert:

- **Nur dieser Dienst.** Ist `EXTRACTION_BASE_URL` gesetzt, gehen Belege ausschließlich an diese Adresse, auch wenn zusätzlich `ANTHROPIC_API_KEY` gesetzt ist. Ist der Dienst nicht erreichbar, zu langsam oder antwortet er falsch, steht der Fehler am Beleg; Haben weicht nie auf Anthropic oder einen anderen Anbieter aus. Leitet der Dienst auf eine andere Adresse um (HTTP 3xx), folgt Haben dem nicht und meldet es am Beleg.
- **Fotos und PDFs.** Standardmäßig sendet Haben Fotos als Bild. Bei PDFs kommt auch [Text von Seiten jenseits der Bildgrenze](belege.md#ki-auslesung) mit. Für längere Scans kannst du die Bildgrenze mit `EXTRACTION_MAX_PAGES` erhöhen. Im Textmodus meldet Haben bei Fotos und PDFs ohne auslesbare Textschicht einen Fehler am Beleg und sendet nichts, außer ein Dokumentenarchiv hat den [OCR-Text mitgeschickt](api.md#ocr-text-mitschicken).
- **Daten.** Bei einem selbst betriebenen Modell verlässt der Beleg deinen Server nicht; bei einem Dienst in der Cloud liest ihn dieser Anbieter und, bei Vermittlern wie OpenRouter, der Anbieter des Modells. Was sie speichern oder zum Training nutzen, regeln deren Bedingungen, nicht Haben. Anfragen an OpenRouter [ordnet Haben öffentlich dem Projekt zu](https://openrouter.ai/docs/app-attribution), mit `https://haben.app` als Adresse, nicht der deiner Instanz.
- **Antwortformat.** Das Modell soll strukturiert nach einem JSON-Schema antworten; Ollama, LM Studio und vLLM können das, bei Cloud-Diensten hängt es vom Modell ab. Haben prüft Beträge, Daten und Summen der Antwort wie bei Claude.
- **Authentifizierung.** Ohne `EXTRACTION_API_KEY` schickt Haben keinen Schlüssel. Verlangt der Dienst einen (jeder Cloud-Dienst wie OpenRouter, vLLM mit `--api-key`, ein Proxy davor), setze ihn; bei den Quadlets als Secret `haben-extraction-key` (Zeile in `haben-app.container` einkommentieren). Er steht nirgends in der Oberfläche oder im Log.
- **Wartezeit.** Auf einer CPU braucht ein 7B-Vision-Modell für einen Beleg leicht ein bis mehrere Minuten; ein Cloud-Dienst antwortet meist in Sekunden. Haben wartet `EXTRACTION_TIMEOUT_SECONDS` (Standard 300) und meldet dann eine Zeitüberschreitung am Beleg.
- **Log.** Bei einem Fehler stehen nur Anbieter, Modell und die Art des Fehlers im Log, keine Beleginhalte und keine Schlüssel. Welcher Anbieter gilt, zeigt **Einstellungen › KI-Assistenten und API › Belegauslesung**.

### Den Dienst aus dem Container erreichen

Das betrifft nur selbst betriebene Dienste; ein Cloud-Dienst ist über seine öffentliche Adresse erreichbar. Im Container ist `localhost` der Container selbst, nicht der Server. Läuft Ollama direkt auf dem Server:

| Betrieb | Adresse | Was noch nötig ist |
| --- | --- | --- |
| Docker Compose unter Linux | `http://host.docker.internal:11434/v1` | `extra_hosts` in `compose.override.yml` wie unten (der [Compose-Generator](compose-generator.md) erzeugt es mit „Lokales Modell auf dem Server“); Ollama muss auf der Docker-Bridge lauschen: `OLLAMA_HOST=0.0.0.0:11434` (oder die Adresse der Bridge, meist `172.17.0.1`) |
| Docker Desktop (macOS, Windows) | `http://host.docker.internal:11434/v1` | nichts |
| Podman (Quadlets) | `http://host.containers.internal:11434/v1` | Ollama mit `OLLAMA_HOST=0.0.0.0:11434`; den Namen trägt Podman selbst im Container ein |
| Dienst auf einem anderen Rechner im Netz | `http://192.168.178.20:11434/v1` | Firewall für den Port öffnen, nur für den Server |

```yaml
services:
  app:
    extra_hosts:
      - host.docker.internal:host-gateway
```

Lauscht Ollama auf `0.0.0.0`, ist es von allen Rechnern im Netz erreichbar und hat keine Anmeldung. Beschränke den Port mit der Firewall auf den Server, oder setze einen Reverse Proxy mit Schlüssel davor und trage den Schlüssel als `EXTRACTION_API_KEY` ein.

Prüfen, ob der Container den Dienst erreicht:

```sh
docker compose exec app bun -e 'fetch(process.env.EXTRACTION_BASE_URL + "/models").then(r => r.text()).then(console.log, console.error)'
# Quadlets: podman exec haben-app bun -e '…'
```

Danach zeigt **Einstellungen › KI-Assistenten und API** „Eigener Dienst (OpenAI-kompatibel)“ mit dem Modell. Lade zum Test ein PDF mit Textschicht und ohne eingebettete E-Rechnung hoch. Der Beleg zeigt „Wartet auf Auslesung“ oder „Wird ausgelesen“ und danach die Felder oder den Fehler.

### Beispiel: Ollama als eigener Container

Wer Ollama nicht schon betreibt, kann es neben Haben starten, etwa in einer `compose.override.yml`. Haben braucht diesen Container nicht.

```yaml
services:
  ollama:
    image: ollama/ollama:latest
    restart: unless-stopped
    volumes:
      - ollama:/root/.ollama
    # Mit NVIDIA-GPU deutlich schneller; ohne GPU diese Zeilen weglassen
    # deploy:
    #   resources:
    #     reservations:
    #       devices: [{ driver: nvidia, count: all, capabilities: [gpu] }]
  app:
    environment:
      EXTRACTION_BASE_URL: http://ollama:11434/v1
      EXTRACTION_MODEL: qwen2.5vl:7b

volumes:
  ollama:
```

Das Modell lädst du einmal: `docker compose exec ollama ollama pull qwen2.5vl:7b` (rund 6 GB). Im selben Compose-Projekt erreicht Haben den Dienst unter seinem Namen `ollama`, ohne dass der Port nach außen offen ist.

Ein lokales 7B-Modell liest saubere PDFs und gut ausgeleuchtete Fotos meist richtig, verliest sich aber eher als Claude bei Kassenzetteln und schrägen Fotos; jeder Beleg bleibt „Zu prüfen“, bis du ihn bestätigst.

## Kontoabruf (Enable Banking)

Optional. Haben holt die Umsätze einmal täglich selbst über [Enable Banking](https://enablebanking.com), einen PSD2-Dienst mit Zugang zu fast allen deutschen Banken (DKB, Sparkassen, Volksbanken, N26 und viele mehr). Ohne Einrichtung bleibt der Import per CSV oder CAMT; beides geht auch nebeneinander.

1. Bei Enable Banking ein Konto anlegen und im Kontrollzentrum unter **API applications** eine Anwendung registrieren.
2. Als **Redirect URL** die Adresse `https://<deine Domain>/api/bank/callback` eintragen. Haben zeigt sie beim Verbinden auch an.
3. Den Schlüssel im Browser erzeugen lassen. Enable Banking lädt dann `<Application ID>.pem` herunter; die Application ID steht auch in der Übersicht.
4. Die Anwendung aktivieren, indem du im Kontrollzentrum deine eigenen Konten verknüpfst; sie darf dann nur diese abrufen. Für den produktiven Abruf verlangt Enable Banking eine bezahlte Vereinbarung je Firma ([Bedingungen bei Enable Banking](https://enablebanking.com)); ohne sie bleiben [FinTS](#kontoabruf-über-fints) oder der Datei-Import.
5. Als **Privacy Policy URL** und **Terms of Service URL** trägst du Datenschutzerklärung und Impressum deiner eigenen Website ein: Die Instanz betreibst du selbst, Haben bringt keine eigenen Seiten dafür mit.

Schlüssel und ID an Haben übergeben, am einfachsten in der Oberfläche:

1. Unter **Einstellungen › Bank** die heruntergeladene `.pem`-Datei wählen; die Application ID übernimmt Haben aus dem Dateinamen.
2. **Prüfen und speichern** klicken. Haben fragt bei Enable Banking die Bankliste ab und speichert Schlüssel und ID nur, wenn das klappt.

Der Schlüssel liegt danach verschlüsselt in der Datenbank wie das SMTP-Passwort; im Audit-Log steht nur die Application ID.

Alternativ über die Umgebung, etwa wenn du die Einrichtung automatisierst. Was in den Einstellungen gespeichert ist, geht vor:

```sh
# Compose: Datei neben compose.yml legen, in compose.override.yml einhängen (wie in compose.override.example.yml), ID in .env
cp ~/Downloads/<Application ID>.pem ./enablebanking.pem && chown 1000:1000 enablebanking.pem && chmod 400 enablebanking.pem
echo 'ENABLE_BANKING_APP_ID=<Application ID>' >> .env
docker compose up -d

# Quadlets: Schlüssel als Secret, Zeile "Secret=haben-enablebanking-key,…" in haben-app.container einkommentieren
podman secret create haben-enablebanking-key ~/Downloads/<Application ID>.pem
# in haben.env: ENABLE_BANKING_APP_ID=<Application ID>
systemctl --user daemon-reload && systemctl --user restart haben-app
```

Danach bietet **Konten hinzufügen › Bank hinzufügen** unter **Einstellungen › Bank** den Weg **Online-Banking über Enable Banking (PSD2)** an. Ablauf, Zustimmung und Dubletten stehen in [Bankimport und Abgleich](bank.md#automatischer-abruf).

Was an Enable Banking geht: beim Verbinden die gewählte Bank und die Rückleitungsadresse, danach nur Abrufe von Umsätzen und Kontoständen der freigegebenen Konten. Die Anmeldung bei der Bank geschieht auf deren Seite; Haben sieht weder Zugangsdaten noch TAN. Zahlungen auslösen kann Haben nicht.

## Zahlungsdienstleister

<a id="ebay-abruf"></a><a id="paypal-abruf"></a><a id="amazon-abruf"></a><a id="stripe-abruf"></a>Der Abruf von eBay, PayPal, Amazon und Stripe braucht auf dem Server keine Umgebungsvariable und kein Secret, außer für [Testschlüssel von Stripe](bank-zahlungsdienstleister.md#stripe-testschlüssel) in Entwicklungsumgebungen. Die Zugangsdaten trägst du in Haben ein ([Zahlungsdienstleister](bank-zahlungsdienstleister.md)); sie liegen mit dem Schlüssel der Installation verschlüsselt in der Datenbank, wechselst du ihn, trägst du sie neu ein. Der Server muss diese Hosts auf Port 443 erreichen:

| Dienst | Hosts |
| --- | --- |
| eBay | `apiz.ebay.com`, `api.ebay.com`, im Browser `auth.ebay.com`; Sandbox: `apiz.sandbox.ebay.com`, `api.sandbox.ebay.com`, `auth.sandbox.ebay.com` |
| PayPal | `api-m.paypal.com`, Sandbox: `api-m.sandbox.paypal.com` |
| Amazon | `api.amazon.com`, `sellingpartnerapi-eu.amazon.com`, `*.s3.eu-west-1.amazonaws.com`, `*.s3-eu-west-1.amazonaws.com` |
| Stripe | `api.stripe.com` |

<a id="ebay-kontolöschungen-empfangen"></a>Für [eBay-Kontolöschungen](bank-ebay-kontoloeschungen.md) braucht es zusätzlich einen öffentlichen Empfang, siehe [Eingehende eBay-Webhooks](#eingehende-ebay-webhooks).

## Kontoabruf über Vivid

Konten bei Vivid Business holt Haben über die [API von Vivid](https://api.prime.vivid.money/sme-integration/docs/). Ohne API-Schlüssel bindest du Vivid wie jede andere Bank über Enable Banking an.

1. Lege in Vivid Business unter **API › Add API token** einen Schlüssel mit den Rechten `accounts:read` und `transactions:read` an.
2. Öffne in Haben **Einstellungen › Bank › Konten hinzufügen › Bank hinzufügen**, wähle **Vivid Business** und klicke **Weiter**. Füge den Schlüssel ein, wähle bei Bedarf **Umsätze abrufen ab** und klicke **Verbinden**.

Haben prüft den Schlüssel, speichert ihn verschlüsselt, ordnet die Konten in Euro über die IBAN zu und ruft danach einmal täglich ab. Ein Konto ruft Haben nur über einen Weg ab: Kam es bisher über Enable Banking oder FinTS, holt es ab jetzt Vivid. Der Server braucht HTTPS-Zugriff auf `api.prime.vivid.money`.

Was die API nicht hergibt:

- **Nur 90 Tage:** Ältere Umsätze importierst du vor dem Verbinden per Datei.
- **Kein Verwendungszweck:** Bei Überweisungen steht nur „Überweisung“, die [Vorschläge](bank.md#vorschläge) gehen dort nur nach Betrag. Bei Kartenzahlungen steht der Händler als Gegenseite.
- **Kein Buchungstag:** Haben nimmt den Tag der Zahlung, bei Karten den der Freigabe; er kann vom Kontoauszug abweichen. Vorgemerkte Kartenzahlungen stehen [grau über der Liste](bank.md#welche-umsätze-abgerufen-werden), bis Vivid sie bucht.
- **Kein Kontostand:** Haben übernimmt keinen und prüft keine Salden.

Ein Schlüssel gilt höchstens 180 Tage. Ist er abgelaufen, in Vivid gelöscht oder fehlt ihm ein Recht, steht die Verbindung auf **Schlüssel abgelehnt**; mit einem neuen Schlüssel im selben Abschnitt macht Haben dort weiter, wo es aufgehört hat. **Trennen** löscht den Schlüssel in Haben, in Vivid gilt er, bis du ihn dort löschst.

## Kontoabruf über FinTS

Optional. Über FinTS (früher HBCI) holt Haben die Umsätze direkt bei der Bank, ohne Enable Banking und ohne Vertrag mit einem Dienst dazwischen. Die meisten Sparkassen, Volks- und Raiffeisenbanken und viele Direktbanken bieten FinTS mit PIN/TAN an, Neobanken meist nicht; dort bleiben Enable Banking oder der Dateiimport.

> [!WARNING]
> **Betreibst du Haben für andere, etwa als Hoster oder IT-Dienstleister, schalte FinTS ab.**
>
> - **Für dich selbst** ist FinTS kein Problem: Du rufst mit deiner eigenen PIN deine eigenen Konten ab, mit Software, über die du selbst verfügst, auch auf einem selbst verwalteten Mietserver. Das ist wie Online-Banking und fällt nicht unter das Aufsichtsrecht ([Merkblatt ZAG der BaFin, B.VII](https://www.bafin.de/SharedDocs/Veroeffentlichungen/DE/Merkblatt/mb_111222_zag.html): ausgenommen ist Software „im Verfügungsbereich des Zahlungsdienstnutzers“).
> - **Für andere** ist es ein Dienst: Deine Kunden geben PIN und TAN auf deinem Server ein, und du rufst damit ihre Konten ab. Genau daran knüpft die BaFin an. Du erbringst dann einen Kontoinformationsdienst und musst bei der BaFin registriert sein ([§ 34 ZAG](https://www.gesetze-im-internet.de/zag_2018/__34.html)); ohne Registrierung ist das strafbar, auch fahrlässig ([§ 63 Abs. 1 Nr. 4, Abs. 3 ZAG](https://www.gesetze-im-internet.de/zag_2018/__63.html)). Auch eine eigene Instanz je Kunde hilft nach unserer Einschätzung nicht, solange du Server und Schlüssel hast.
> - **Auf dem Server des Kunden:** Richtest du Haben nur auf einem Server ein, den dein Kunde selbst betreibt, ruft er seine Konten selbst ab, und FinTS darf an bleiben.
>
> Instanzen, die du mit [`haben-instanzen`](installation.md#mehrere-instanzen) anlegst, haben FinTS von Anfang an aus. Sonst zum Abschalten `FINTS_PRODUKT_ID` leer lassen und die Nummer im Image ausblenden: in `compose.override.yml` beim Dienst `app` unter `volumes` `- /dev/null:/app/fints-produkt-id:ro`, bei Quadlets in `haben-app.container` `Volume=/dev/null:/app/fints-produkt-id:ro`. Enable Banking mit eigenem Vertrag des Kunden und der Dateiimport bleiben: Dort kommen PIN und TAN nicht auf deinen Server.

### Registrierungsnummer

FinTS-Zugang gibt es nur für Software, die bei der Deutschen Kreditwirtschaft (DK) registriert ist. Das offizielle Image von Docker Hub und GHCR bringt die Registrierungsnummer des Projekts mit, du trägst nichts ein. Images bis Version 0.17.0 haben sie noch nicht; dort bleibt FinTS bis zum Update aus. **Beantrage dafür keine eigene Registrierung:** Die DK registriert das Produkt, nicht die Installation, und will von Betreibern eines unveränderten Haben keine Anträge ([Klarstellung der DK in #2423](https://github.com/Speicherstadt/haben/issues/2423)).

> [!NOTE]
> Eine neue Nummer gilt nicht sofort bei allen Banken: Die DK gibt Registrierungen gesammelt weiter, und jede Bank übernimmt sie selbst, das dauert Tage bis Wochen ([Hinweis der DK in #654](https://github.com/Speicherstadt/haben/issues/654#issuecomment-6915898298)). Bis dahin lehnt die Bank die Anmeldung ab, etwa mit „FinTS-Produkt ist nicht registriert“ oder „Das Kundenprodukt wird nicht unterstützt.“; Haben weist darauf hin. Dann später noch einmal versuchen.

### Konten verbinden

1. Unter **Einstellungen › Bank** **Konten hinzufügen › Bank hinzufügen › FinTS (PIN/TAN)** wählen. Bankleitzahl, [FinTS-Adresse](#die-fints-adresse-der-bank), Anmeldename und PIN eintragen, die Kunden-ID nur, wenn die Bank sie getrennt vom Anmeldenamen nennt.
2. TAN-Verfahren wählen, etwa pushTAN oder chipTAN, und wenn nötig das TAN-Medium.
3. Freigeben: die TAN eintragen oder in der App der Bank freigeben und **Freigegeben, weiter** klicken. Eine offene Freigabe wartet zehn Minuten.
4. Die Konten anhaken, die Haben übernehmen soll, etwa nicht das private Girokonto unter demselben Zugang. Kreditkarten, Depots und Konten in Fremdwährung stehen nicht zur Wahl.

Haben ordnet die Konten über die IBAN zu, legt fehlende an, holt die ersten Umsätze und ruft danach einmal täglich ab. Ein Konto ruft Haben nur über einen Weg ab: Kam es bisher über Enable Banking oder Vivid, holt es ab jetzt FinTS.

Unter **Einstellungen › Bank** stehen an jedem Konto:

- **Jetzt abrufen**;
- unter **⋯** **Zugang ändern**: neue PIN, andere Konten; ein abgewähltes behält seine Umsätze. **Umsätze abrufen ab** zeigt den Tag, den du gewählt hast, sonst den Jahresbeginn. Ein neuer Tag gilt nur für Konten, die Haben noch nicht abruft;
- unter **⋯** **Trennen**: löscht PIN und Bankdaten, die Umsätze bleiben.

Haben nimmt CAMT, wenn die Bank es für das Konto anbietet, sonst MT940. Manche Banken schicken CAMT immer oder bei einzelnen Abrufen ohne gebuchten Saldo, etwa Vivid Business. Die Umsätze übernimmt Haben trotzdem; einen Kontostand zeigt das Konto dann erst wieder, wenn die Bank einen nennt. Nennt sie nie einen, trag den [Anfangsbestand](bank-von-hand.md#anfangsbestand) ein.

??? info "Jahr bei MT940"

    MT940 nennt beim Buchungstag kein Jahr; Haben nimmt es aus Anfangs- und Endsaldo des Auszugs. Passt der Tag in kein oder in mehr als ein Jahr dazwischen, nimmt es das Jahr, in dem der Buchungstag der Wertstellung am nächsten liegt: Eine Erstattung, deren Wertstellung über ein halbes Jahr zurückliegt, landet dann im Vorjahr.

??? info "Buchungstag bei CAMT"

    Nennt die Bank zu einem Umsatz keinen Buchungstag, nimmt Haben die Wertstellung. Reicht sie später einen anderen Tag nach, kommt der Umsatz noch einmal: [als Dublette markieren](bank.md#dubletten). Fehlen beide Tage, überspringt Haben den Umsatz und vermerkt das im [Abrufprotokoll](bank.md#verbindungen).

Was an die Bank geht: Produktnummer und Version von Haben, Anmeldename und PIN und danach Abrufe von Umsätzen der Konten, über TLS direkt zur Bank. Die PIN speichert Haben verschlüsselt in der Datenbank wie das SMTP-Passwort, damit der tägliche Abruf ohne dich läuft; im Audit-Log steht sie nicht. Eine TAN speichert Haben nie. Zahlungen auslösen kann Haben über FinTS nicht.

### Wenn etwas schiefgeht

| Status an der Verbindung | Was du tust |
| --- | --- |
| **TAN nötig** | Banken verlangen auch zum Lesen regelmäßig eine TAN, spätestens nach 180 Tagen ([Art. 10 der Delegierten Verordnung (EU) 2018/389](https://eur-lex.europa.eu/legal-content/DE/TXT/?uri=CELEX:02018R0389-20230725)). **Jetzt abrufen** klicken und freigeben. Push-Anfragen, die der tägliche Abruf oder ein [KI-Assistent](ki-assistenten.md#bankabgleich-im-gespräch) auslöst, musst du nicht freigeben. |
| **Fehler** mit dem Text der Bank | Haben versucht es nicht wieder, denn nach wenigen falschen PINs sperrt die Bank den Zugang. Unter **Zugang ändern** die neue PIN eintragen. Lehnt die Bank den Zeitraum ab, dort einen späteren Tag unter **Umsätze abrufen ab** wählen. |
| Fehler beim Lesen der Umsätze | Bleibt er, die Umsätze dieses Kontos ab dem Tag nach dem letzten vorhandenen als Datei aus dem Online-Banking importieren; der Abruf macht danach weiter. |

Ist die Bank nur nicht erreichbar, bleibt die Verbindung aktiv, und Haben versucht es am nächsten Tag wieder.

### Die FinTS-Adresse der Bank

Die Adresse nennt die Bank, meist auf ihren Seiten zu HBCI oder FinTS oder in der Anleitung für Banking-Programme; sie beginnt mit `https://`. Eine Liste der Adressen bringt Haben nicht mit.

Manche Banken laufen über den Zugang einer anderen. **FYRST** nutzt den der Postbank ([Angaben](https://github.com/Speicherstadt/haben/issues/2502#issuecomment-7413285527) und [BestSign](https://github.com/Speicherstadt/haben/issues/2502#issuecomment-7414061524) aus #2502):

- Bankleitzahl `10010010`, auch wenn deine IBAN eine andere enthält;
- FinTS-Adresse `https://hbci.postbank.de/banking/hbci.do`;
- als Anmeldename die PostbankID, als PIN ihr Passwort, Kunden-ID leer;
- als TAN-Verfahren BestSign oder BestSign Push, danach als TAN-Medium das BestSign-Gerät. So klappt der Abruf der Umsätze.

<a id="produkt-registrieren"></a>

### Eigene Nummer

Eine eigene Registrierung braucht nur, wer Haben selbst baut oder ändert: Ein eigener Build ist ein eigenes Produkt und hat keine Nummer, FinTS bleibt dort aus.

1. Das Formular der [Produktregistrierung](https://www.fints.org/de/hersteller/produktregistrierung) ausfüllen und an die DK schicken, Produktkategorie **Web-Server**, als Produktname „Haben (eigener Build)“. Die Registrierung ist derzeit kostenlos ([FAQ der DK](https://www.fints.org/de/hersteller/faq-produktregistrierung)); die DK nennt 10 bis 15 Werktage.
2. Die Registrierungsnummer aus der Antwort als `FINTS_PRODUKT_ID` eintragen und Haben neu starten:

    ```sh
    # Compose
    echo 'FINTS_PRODUKT_ID=<Registrierungsnummer>' >> .env
    docker compose up -d

    # Quadlets: in haben.env FINTS_PRODUKT_ID=<Registrierungsnummer>
    systemctl --user restart haben-app
    ```

    Mit dem [Werkzeug für mehrere Instanzen](installation.md#mehrere-instanzen) setzt `neu --fints-produkt-id <Registrierungsnummer>` sie gleich beim Anlegen.

`FINTS_PRODUKT_ID` geht der Nummer im Image vor; sollte die Nummer des Projekts einmal gesperrt sein, hilft eine eigene sofort weiter. Ob sie gilt, sagt erst die Bank. Die DK will sie nur im registrierten Produkt sehen ([Antwort der DK in #654](https://github.com/Speicherstadt/haben/issues/654#issuecomment-6820986969)): Trag sie in `.env` bzw. `haben.env` ein, nicht in ein öffentliches Repository.

## Eingehende eBay-Webhooks

Haben bleibt privat. Ein eigener öffentlicher Hostname leitet ausschließlich `/api/eingang/` zum Haben-Dienst; dort ist nur ein vollständig konfigurierter Empfänger aktiv. URL, Prüf-Token und Verarbeitung: [eBay-Kontolöschungen](bank-ebay-kontoloeschungen.md).

Caddy (Dienstname `app` im gemeinsamen Docker-Netz):

```caddy
eingang.example.org {
    @eingang path /api/eingang/*
    handle @eingang {
        reverse_proxy app:3000 {
            header_up X-Forwarded-For {remote_host}
        }
    }
    handle {
        respond 404
    }
}
```

nginx (Zertifikat und Schlüssel durch eigene Pfade ersetzen):

```nginx
server {
    listen 443 ssl;
    server_name eingang.example.org;
    ssl_certificate /etc/nginx/tls/fullchain.pem;
    ssl_certificate_key /etc/nginx/tls/privkey.pem;

    location ^~ /api/eingang/ {
        client_max_body_size 32k;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_pass http://app:3000;
    }
    location / {
        return 404;
    }
}
```

Die Beispiele setzen einen direkt öffentlich erreichten Proxy voraus und überschreiben `X-Forwarded-For` mit der Client-Adresse. Haben berücksichtigt den Header nur von vertrauten Proxys; bei einem Proxy außerhalb der Standardnetze oder mehreren Proxys `HABEN_TRUSTED_PROXIES` passend setzen ([X-Forwarded-For](installation.md#x-forwarded-for)). Den Haben-Port nicht zusätzlich direkt öffentlich veröffentlichen. Nach dem Einrichten müssen `/`, `/login` und `/api/v1/` auf dem Webhook-Host 404 liefern; Challenge und signierte Testmeldung gehen ausschließlich an `/api/eingang/ebay-kontoloeschung`.
