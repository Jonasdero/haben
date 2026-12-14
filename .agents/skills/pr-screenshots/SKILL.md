---
name: "pr-screenshots"
description: "Screenshots vorher und nachher für Pull Requests, die das Aussehen von Haben ändern. Zu Beginn jeder Arbeit an der Oberfläche laden, bevor etwas geändert wird, nicht erst beim Pull Request."
---

# Screenshots vorher und nachher

Regel in `docs/mitwirken.md`: Änderungen am Aussehen zeigen Bilder vorher und nachher in der Beschreibung des Pull Requests. Die Bilder für „vorher“ entstehen **bevor** die Oberfläche geändert wird; danach müsste der alte Stand eigens wieder aufgebaut werden.

Was für die Oberfläche gilt, steht in `DESIGN.md` im Wurzelverzeichnis: vor der Arbeit lesen.

Nur Testdaten zeigen, nie echte Belege, Steuernummern, IBANs oder Zugangsdaten: Die Bilder sind öffentlich.

## 1. Vorher aufnehmen

- App starten: eigene Instanz im Dev-Container (Skill `checks`, Schritt 2, eigenes Compose-Projekt und Ports).
- Testdaten mit `bun run dev:daten` statt über die E2E-Tests, im Container mit dem Befehl aus `docs/entwicklung.md` unter „Mit Docker Compose“; `COMPOSE_PROJECT_NAME` und die Ports gelten auch für `exec`. Danach hat jeder Belegeditor Beispiele; angemeldet wird mit dem Testzugang, den der Befehl ausgibt.
- Zeigt die betroffene Ansicht noch nichts, die fehlenden Daten in der Oberfläche ergänzen und sich merken, wie (dieselben Daten für „nachher“).
- Mit einem Browser-Werkzeug (Browserfenster der Session, Playwright o. Ä.) je betroffene Ansicht:
  - hell und dunkel: unten in der Navigation unter „Darstellung“ den Modus wählen oder vor dem Laden `localStorage` `haben-modus` auf `hell` bzw. `dunkel` setzen; ohne gespeicherten Modus gilt „System“ und damit `prefers-color-scheme`, ein gespeicherter geht vor;
  - Desktop (etwa 1280 breit) und, wo es darauf ankommt, Handy (375 × 812);
  - nur der relevante Ausschnitt, wenn die Seite lang ist.
- Dateien benennen: `<ansicht>-<hell|dunkel>-<desktop|handy>-vorher.png`, im Scratchpad ablegen, nicht im Repository von Haben.

## 2. Nachher aufnehmen

Dieselben Ansichten, Themes, Größen und Daten, Endung `-nachher.png`.

## 3. Hochladen

Der erste Weg, der geht:

1. **`Speicherstadt/haben-bilder`**, für alle mit Schreibrecht dort (Maintainer, Collaborators); prüfen mit `gh api repos/Speicherstadt/haben-bilder --jq .permissions.push`. Das README dort gilt (`gh api repos/Speicherstadt/haben-bilder/contents/README.md --jq .content | base64 -d`):
   - flach klonen (`git clone --depth 1 https://github.com/Speicherstadt/haben-bilder` ins Scratchpad), auf `main` je Pull Request ein Ordner `pr-<n>/`;
   - nur neue Commits, nie Force-Push: Die Beschreibung verlinkt über den Commit-SHA;
   - einbinden über `https://raw.githubusercontent.com/Speicherstadt/haben-bilder/<sha>/pr-<n>/<datei>.png`, `<sha>` aus `git rev-parse HEAD` nach dem Push.
2. **Anhang über ein GitHub-Werkzeug:** Kann das vorhandene GitHub-Werkzeug (egal unter welchem Namen) Bilder an Pull Request oder Kommentar hängen und gibt eine Anhang-URL zurück (`github.com/user-attachments/…`), das nutzen. Ein Werkzeug, das die Bilder als Dateien in ein Repository committet, zählt nicht als Anhang.
3. **Anhang über ein Browser-Werkzeug:** Pull Request auf GitHub öffnen, Bilder ins Kommentar- oder Beschreibungsfeld hochladen, die erzeugten Anhang-URLs übernehmen. Den Kommentar nur absenden, wenn die Person das will; die URLs gelten schon nach dem Hochladen.
4. **Person lädt hoch:** Pfade der Bilder nennen und bitten, sie ins Textfeld des Pull Requests zu ziehen.
5. **Notlösung, eigener Fork von `haben-bilder`:** für Agenten ohne jeden Upload und ohne Person, die hochlädt. `Speicherstadt/haben-bilder` forken, nicht den Fork von Haben um einen Branch erweitern. Ordner und Dateinamen wie in Weg 1, nur neue Commits, Einbinden über `https://raw.githubusercontent.com/<konto>/haben-bilder/<sha>/pr-<n>/<datei>.png`. Mit dem Fork verschwinden die Bilder; das in der Beschreibung nicht verschweigen.

Nie ein Branch nur für Bilder in `Speicherstadt/haben`: Jeder Klon lädt alle Branches.

## 4. In die Beschreibung

Als Tabelle, Vorher links, Nachher rechts, je Theme und Größe eine Zeile:

```markdown
| | Vorher | Nachher |
| --- | --- | --- |
| Hell, Desktop | <img src="…" width="400"> | <img src="…" width="400"> |
| Dunkel, Handy | <img src="…" width="200"> | <img src="…" width="200"> |
```

## Nachträglich

Fehlen die Bilder für „vorher“, weil schon geändert ist: einen Worktree auf `origin/main` anlegen, dort eine eigene Instanz starten (Skill `checks`, Schritt 2, anderer Projektname und Ports), dieselben Testdaten anlegen (`bun run dev:daten` wie oben; fehlt der Befehl auf diesem Stand, von Hand einrichten wie in der Oberfläche) und aufnehmen. Danach die Instanz mit `down -v` und den Worktree wieder entfernen.
