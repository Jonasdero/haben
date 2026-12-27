---
title: "Lesezugang für die Steuerberatung"
description: >-
  Der Steuerberatung einen eigenen Lesezugang geben: Auswertungen, Journal, Kontenblätter, Belege
  und Rechnungen direkt einsehen und exportieren. Mitarbeiter bereiten mit einem eigenen Zugang Angebote und
  Rechnungsentwürfe vor, weitere Inhaber bekommen einen Zugang mit allen Rechten.
---

# Zugang für die Steuerberatung

Deine Steuerberatung kann mit einem eigenen Zugang direkt in Haben nachsehen, statt auf den nächsten Export zu warten. Der Zugang kann nur lesen: Er sieht Auswertungen, Journal, Kontenblätter, Belege und Rechnungen und lädt Dateien, den DATEV-Export und das Jahresarchiv herunter. Buchen, Festschreiben, Ändern, Löschen und Senden an ELSTER bleiben bei dir; der Server lehnt alles Schreibende der Steuerberatung ab, auch eine von Hand gestellte Anfrage.

## Rollen

| Rolle | Wer | Was |
| --- | --- | --- |
| **Inhaber** | Das Konto aus der [Einrichtung](einrichtung.md#konto-anlegen) und [weitere](#weitere-inhaber) per Einladung; im SSO-Modus jedes Mitglied der Inhaber-Gruppe | Alles |
| **Steuerberatung** | Weitere Konten, nur per Einladung; im SSO-Modus jedes Mitglied der Steuerberatungs-Gruppe | Nur lesen |
| **Angebote und Rechnungen** | Weitere Konten, nur per Einladung; im SSO-Modus jedes Mitglied der optionalen Gruppe `OIDC_GROUP_VERTRIEB` | [Angebote und Rechnungsentwürfe](#angebote-und-rechnungen) |

Die Steuerberatung sieht:

- **Auswertungen** (EÜR, BWA, Kunden, Liquiditätsvorschau, Kostenstellen, Sphären, Betriebe, offene Posten, Monatsverlauf, Planung, Verträge, [Vorprüfung](umsatzsteuer.md#vorprüfung) je Monat) sowie die CSV-Dateien von EÜR, BWA, Kostenstellen und Kunden und die PDFs von BWA und Kostenstellen
- **Buchungen** (Journal) und **Konten** (Saldenliste, Kontenblätter) mit CSV
- **Belege** mit Originaldatei
- **Rechnungen**, nur festgeschriebene, mit PDF, XML und Anhängen, dazu ihre Mahnungen
- die [Schnellsuche](suche.md#steuerberatung) über diese Seiten, Rechnungen, Belege, Buchungen und Sachkonten
- die gefilterten [Rechnungen](rechnungen.md#liste-als-zip) und [Belege](belege.md#liste-und-status) als ZIP
- **Exporte**: Jahresarchiv (ZIP), DATEV-Buchungsstapel, Saldenliste; mit [Personenkonten](exporte.md#personenkonten) lädt der Inhaber einen Stapel mit neuen Debitoren oder Kreditoren einmal selbst herunter

Nicht für die Steuerberatung sind:

- alles Schreibende: buchen, festschreiben, stornieren, ändern, löschen, hochladen, senden an ELSTER oder per E-Mail
- Einstellungen, ELSTER-Zertifikat und PIN, Bankzugang, SEPA-Überweisungen, API-Tokens und die Verwaltung der Zugänge
- Angebote, Auftragsbestätigungen, Bank, Kasse, Anlagen, Lohn, Umsatzsteuer, Jahreserklärungen, Finanzamt, Jahresabschluss und das Archiv aus dem Umzug; was davon für die Steuerberatung zählt, steht im Jahresarchiv

Die Namen der Konten aus **Bank** sieht sie trotzdem, hinter der Kontobezeichnung in [Buchungen und Konten](buchhaltung.md#die-seite-buchungen) und in der Schnellsuche. Im Einzelunternehmen zeigt ihr die [Steuer-Rücklage](liquiditaet.md#steuer-rücklage) auch den Stand der Steuer- und Rücklagekonten. Am ungebuchten Beleg sieht sie außerdem den Hinweis auf [passende Bankumsätze](belege-bezahlen.md#passende-bankumsätze-vor-dem-buchen), ohne Link in die Bank und ohne Umsätze privater Konten.

## Angebote und Rechnungen

Für Mitarbeiter, die Projekte eigenständig bearbeiten und die Abrechnung vorbereiten. Eingeladen wird wie die Steuerberatung ([Einladen](#einladen)), mit der Rolle **Angebote und Rechnungen**.

- **Angebote** anlegen, ändern, festschreiben, per E-Mail versenden, als angenommen oder abgelehnt markieren.
- **Rechnungen** nur als Entwurf: neu, aus Angebot oder Zeiteinträgen, ändern, löschen, auch Entwürfe anderer. Festschreiben und versenden kann nur der Inhaber; festgeschriebene Rechnungen öffnet die Rolle nicht, am Angebot stehen von ihnen nur Nummer, Datum, Betrag (auch der nach Korrekturen) und Stand.
- **Zeiteinträge** sehen und abrechnen, nicht anlegen oder ändern.
- Kunden, Ansprechpartner und Artikel sind in den Formularen wählbar, aber nicht anzulegen oder zu ändern.
- **Passkeys und Authenticator** verwaltet der Zugang unter **Mein Zugang**.

Auftragsbestätigungen, Lieferscheine, Zahlungen, Bank, Belege, Buchhaltung, Lohn, Steuern, Einstellungen, Schnellsuche und API-Tokens sind gesperrt. Der Server prüft das bei jeder Anfrage.

## Weitere Inhaber

Führt ihr die Firma zu zweit, bekommt im Standardmodus jeder per [Einladung](#einladen) seinen eigenen Zugang als Inhaber; im [SSO-Modus](#im-sso-modus) entscheidet die Gruppe. Alle Inhaber haben dieselben Rechte: Jeder bucht, schreibt fest, sendet an ELSTER, ändert Einstellungen und verwaltet die Zugänge. Jeder kann die anderen auch [sperren und entfernen](#sperren-und-entfernen), selbst den, der Haben eingerichtet hat.

Den eigenen Zugang sperrt oder entfernt niemand selbst, das macht ein anderer Inhaber. So bleibt immer ein aktiver Inhaber übrig; auch die Datenbank lässt den letzten nicht sperren oder entfernen.

An wen Fristerinnerungen gehen, stellst du unter [E-Mail](einrichtung-email.md) ein.

## Einladen

Einladungen gibt es im Standardmodus. Im SSO-Modus entsteht der Zugang ohne Einladung, siehe [Im SSO-Modus](#im-sso-modus).

1. Unter **Einstellungen › Sicherheit › Zugänge** die Rolle wählen, eine Bezeichnung eintragen, etwa den Namen der Person oder der Kanzlei, und **Einladungslink erzeugen**. Das geht nur in den ersten fünf Minuten nach deiner Anmeldung; danach meldest du dich ab und wieder an.
2. Den Link kopieren und der eingeladenen Person auf einem sicheren Weg schicken. Haben zeigt ihn nur dieses eine Mal; gespeichert ist nur ein Hash.
3. Die eingeladene Person öffnet den Link, trägt Name, E-Mail und ein Passwort mit mindestens 12 Zeichen ein und legt den Zugang an. Danach kann sie einen Passkey hinzufügen und meldet sich künftig damit an. Ist im Browser noch jemand angemeldet, etwa du beim Ausprobieren des Links, bietet die Seite erst **Abmelden** an.

Ein Link gilt **einmal** und **72 Stunden**. Ist er abgelaufen oder verloren, erzeugst du einen neuen; einen offenen Link ziehst du mit **Zurückziehen** zurück. Wer den Link hat, kann damit den Zugang anlegen, bei **Inhaber** also einen mit allen Rechten. Ohne Einladung legt niemand ein Konto an: Der Einrichtungscode gilt nur für das erste Konto, und Haben lehnt jede Registrierung ohne gültige Einladung ab.

## Was sich geändert hat

Nach der Anmeldung landet die Steuerberatung auf ihrer Startseite **Steuerberatung**. Dort steht, was seit ihrem letzten Besuch dazugekommen ist: neue und gebuchte Belege, festgeschriebene Rechnungen und Buchungen. Tragen neue Buchungen ein Datum vor dem letzten Besuch, weist Haben darauf hin, weil sie einen Zeitraum ändern, den die Steuerberatung vielleicht schon angesehen hat. Darunter stehen die Exporte je Jahr, die eigenen Passkeys und die [Authenticator-App](einrichtung.md#anmeldung-mit-authenticator-app) zum Absichern der Passwort-Anmeldung; ab zwei Passkeys schaltet sie dort mit **Nur mit Passkey anmelden** die Anmeldung mit Passwort ab ([Konto anlegen](einrichtung.md#konto-anlegen)), zurücksetzen kann es dann nur der Inhaber.

Das gewählte Jahr gilt für alle Exporte. Zur Auswahl steht jedes Jahr, zu dem es ein [Jahresarchiv](exporte.md#jahresexport) mit Inhalt gibt; ohne Buchungen in diesem Jahr ist der DATEV-Buchungsstapel leer, und die Saldenliste enthält höchstens Saldenvorträge.

Als Inhaber siehst du dieselbe Seite unter `/steuerberatung`, um zu prüfen, was deine Steuerberatung sieht.

## Sperren und entfernen

In der Liste der Zugänge steht bei jedem Konto die Rolle und die letzte Anmeldung. Die Aktionen stehen im Menü **⋯** am Ende der Zeile; dein eigener Zugang hat keins. Bei einem anderen Inhaber gibt es nur **Sperren** oder **Freigeben** und **Entfernen**; vor dem Sperren und Entfernen fragt Haben nach.

- **Sperren** beendet alle Sitzungen des Zugangs sofort, zieht einen offenen [Link für ein neues Passwort](#neues-passwort) zurück und verhindert jede weitere Anmeldung, auch per Passkey. **Freigeben** hebt die Sperre auf.
- **Passwort zulassen** steht bei einem Zugang, der sich nur mit Passkey anmeldet (**nur Passkey**, [Konto anlegen](einrichtung.md#konto-anlegen)), und schaltet die Anmeldung mit Passwort wieder ein, etwa nach verlorenen Geräten.
- **Link für neues Passwort** erzeugt einen Link, mit dem die eingeladene Person ein neues Passwort setzt, siehe [Neues Passwort](#neues-passwort).
- **Entfernen** löscht den Zugang mit Passwort, Passkeys, Authenticator und Sitzungen. Name, E-Mail und Rolle bleiben im Änderungsprotokoll, ebenso jede frühere Anmeldung.

Sperrst oder entfernst du einen Inhaber, gilt zusätzlich:

- Es geht wie das Freigeben nur in den ersten fünf Minuten nach deiner Anmeldung; danach meldest du dich neu an.
- Die [API-Tokens](api.md) und das [Kalender-Abo](fristen.md), für die er verantwortlich ist, werden deaktiviert. Ein anderer Inhaber kann sie in den ersten fünf Minuten nach seiner Anmeldung übernehmen und reaktivieren; Token und Link bleiben dann gleich, der frühere Inhaber kennt sie also noch. Scheidet er aus, widerruf sie besser und leg neue an. Freigeben allein reaktiviert nichts.
- Seine offenen Einladungen und Links für ein neues Passwort gelten nicht mehr.
- Steht seine Adresse unter **Einstellungen › E-Mail** als Empfänger der Erinnerungen, trag dort eine andere ein.
- Zugänge, die er eingeladen hat, die Übertragung an ein [Dokumentenarchiv](dokumentenarchiv.md) und [Webhooks](webhooks.md) laufen weiter. Scheidet er aus, prüf, ob sie noch passen.

## Neues Passwort

Hat die eingeladene Person ihr Passwort vergessen, behält sie ihren Zugang samt Protokoll: Du schickst ihr einen Link, mit dem sie ein neues Passwort setzt. Das geht nur im Standardmodus und nur für die Steuerberatung und für Angebote und Rechnungen, solange der Zugang nicht gesperrt ist. Das Passwort eines Inhabers setzt der Betreiber mit `local-owner.ts` neu ([Kein Passkey geht mehr](installation-probleme.md#kein-passkey-geht-mehr)): Sonst könnte sich ein Inhaber unter dem Namen des anderen anmelden.

1. Unter **Einstellungen › Sicherheit › Zugänge** im Menü **⋯** des Zugangs **Link für neues Passwort** wählen, wie beim Einladen in den ersten fünf Minuten nach deiner Anmeldung.
2. Den Link kopieren und auf einem sicheren Weg schicken. Haben zeigt ihn nur dieses eine Mal; gespeichert ist nur ein Hash.
3. Die eingeladene Person öffnet den Link, setzt ein Passwort mit mindestens 12 Zeichen und meldet sich danach damit an.

Der Link gilt **einmal** und **72 Stunden**. Ein neuer Link macht den vorigen ungültig, **Zurückziehen** den offenen. Mit dem neuen Passwort endet jede Sitzung des Zugangs, und die Anmeldung mit Passwort geht wieder, auch wenn vorher **nur Passkey** galt; Passkeys und Authenticator bleiben. **Sperren** zieht einen offenen Link zurück; nach dem Freigeben brauchst du einen neuen. Haben verschickt keine E-Mail, und auf der Anmeldeseite gibt es kein „Passwort vergessen“.

## Protokoll

Jede Anmeldung mit ihrer Art, jede Einladung, jeder Link für ein neues Passwort, jedes Sperren und Entfernen und im SSO-Modus jede Änderung der Rolle stehen mit dem handelnden Konto im [Änderungsprotokoll](buchhaltung.md#manipulationserkennung-hash-kette-und-siegel). Passwörter, Sitzungen, Authenticator-Schlüssel und Wiederherstellungscodes stehen nicht darin.

<a id="sicherheit"></a>Zertifikat, PIN, Zugangsdaten und API-Tokens liefert Haben an die Steuerberatung nicht aus. Einladen können nur Inhaber; die Rolle legt die Einladung fest, die eingeladene Person kann sie nicht ändern. Anmeldeversuche sind wie beim Inhaber begrenzt ([Anmeldung](architektur-anmeldung.md#anmeldung)).

## Im SSO-Modus

Läuft Haben mit `OIDC_ONLY=true`, entscheiden die Gruppen im Anmeldedienst (etwa Authelia), wer die Steuerberatung ist: Mitglieder der Gruppe aus `OIDC_GROUP_STEUERBERATUNG` bekommen bei ihrer ersten Anmeldung automatisch einen Zugang mit Lesezugriff, ohne Einladung, Passwort oder Passkey. Die Rechte sind dieselben wie oben.

- **Einstellungen › Zugänge** zeigt statt „Sicherheit“ die schon angemeldeten Konten mit ihrer zuletzt bestätigten Rolle. Einladen, Sperren und Entfernen gibt es dort nicht; das geschieht über die Gruppen.
- Wer aus der Gruppe genommen wird, verliert den Zugang spätestens nach 15 Minuten ([Höchstens 15 Minuten alte Berechtigungen](installation-sso.md#höchstens-15-minuten-alte-berechtigungen)).
- Die Steuerberatung kann eine neue Instanz nicht erstmals einrichten; das macht ein Inhaber.
- Verliert ein Inhaber diese Rolle, deaktiviert Haben die Tokens, für die er verantwortlich ist; er selbst kann sie dann nicht reaktivieren, siehe [Tokens nach Gruppenentzug](installation-sso.md#tokens-nach-gruppenentzug).

Einrichtung, Authelia-Beispiel und Umstellung bestehender Konten: [Single Sign-on mit OpenID Connect](installation-sso.md).

[Zurück zur Übersicht](ueberblick.md)
