---
title: "E-Mail-Versand in Haben einrichten: SMTP oder Microsoft 365"
description: >-
  Rechnungen, Angebote, Mahnungen und Fristerinnerungen per E-Mail versenden: Zugang über SMTP
  oder für Microsoft 365 über Microsoft Graph einrichten, auch für den Abruf von Belegen aus Microsoft 365.
---

# E-Mail-Versand

Für [Rechnungen, Angebote und Mahnungen per E-Mail](rechnungen.md#per-e-mail-versenden) braucht Haben einen E-Mail-Zugang über SMTP oder, für Postfächer in Microsoft 365, über [Microsoft Graph](#e-mail-über-microsoft-365). Wenn die Instanz den Zugang nicht [vorgibt](#zugang-der-instanz), trägst du ihn unter **Einstellungen › E-Mail › E-Mail-Versand** ein:

| Feld | Inhalt |
| --- | --- |
| Anbieter | Gmail, GMX, web.de, Posteo oder mailbox.org belegen Server, Port und Verschlüsselung vor; sonst eigener Server |
| Benutzername, Passwort | Zugang zum Postfach |
| Absender | Adresse, von der gesendet wird |
| Absendername | Steht beim Empfänger vor der Adresse; leer der Firmenname, ohne Firmennamen „Haben“ |
| Antworten an | Optional: Antwortadresse (Reply-To), etwa wenn Haben von einer No-Reply-Adresse sendet |
| Empfänger der Erinnerungen | Bekommt Fristerinnerungen und die Test-Mail |

**Test-Mail senden** prüft den Zugang. Mit „Prüfwert des Änderungsprotokolls wöchentlich mailen“ bekommt der Empfänger der Erinnerungen einmal pro Woche den aktuellen Prüfwert, wenn sich etwas geändert hat oder die Prüfung einen neuen Befund oder [verwaiste Dateien](installation-backup.md#dokumentenspeicher-prüfen-und-aufräumen) meldet. Bewahre diese Mails auf. Mit ihnen lässt sich später zeigen, dass das Protokoll bis dahin unverändert ist (siehe [Buchhaltung in Haben](buchhaltung.md#manipulationserkennung-hash-kette-und-siegel)).

- **Gmail:** Zwei-Faktor-Anmeldung einschalten und unter myaccount.google.com › Sicherheit › App-Passwörter ein App-Passwort erzeugen; das ist das Passwort für Haben, Benutzername ist die Gmail-Adresse. Eine eigene Gmail-Anbindung über die Google-API braucht es nicht.
- **GMX und web.de:** im Postfach unter Einstellungen › POP3/IMAP den Zugriff per externem Programm erlauben.

**Gesendete Mails ablegen in Ordner** (nur SMTP): Trägst du einen Ordner ein, etwa „Gesendet“, legt Haben jede gesendete Mail mit Anhängen per IMAP dort ab (Port 993, Zugang wie bei SMTP); bei Gmail und Microsoft 365 passiert das von selbst. Der **IMAP-Server** ist leer der SMTP-Server mit „imap.“ statt „smtp.“. Scheitert die Ablage, ist die Mail trotzdem gesendet, und die zuletzt gesendeten Mails zeigen „gesendet, nicht abgelegt“ mit dem Grund.

In der Karte **E-Mail-Vorlagen** legst du Betreff und Text der E-Mails je Art und Sprache fest, auf Wunsch mehrere mit eigenem Namen zur Wahl beim Versand (siehe [Per E-Mail versenden](rechnungen.md#per-e-mail-versenden)).

Zum Ändern anderer Angaben das Passwortfeld leer lassen. Den Zugang einrichten oder Versandweg, Server, Anmeldedaten oder Postfach ändern geht nur in den ersten fünf Minuten nach der Anmeldung; danach meldest du dich ab und wieder an.

## Signatur

In der Karte **Signatur** hinterlegst du einmal, was unter jeder E-Mail mit Rechnung, Angebot (auch beim Nachfassen) oder Mahnung steht, etwa Name, Telefon und Website. Es ist reiner Text ohne Platzhalter, für deutsche und englische E-Mails derselbe. Was du dort einträgst, nimm aus den **E-Mail-Vorlagen** heraus, sonst steht es doppelt da. Auch der Standardtext endet mit dem Firmennamen; steht der in der Signatur, leg eine eigene Vorlage ohne ihn an.

- **Logo in der Signatur zeigen** setzt das Logo aus der [Beleggestaltung](beleggestaltung.md) über den Text; ab Werk ist es aus. Es steckt in der E-Mail selbst, wird also nicht aus dem Internet geladen. Fehlt das Logo, geht die E-Mail ohne Bild hinaus.
- Mit mehreren [Markenprofilen](beleggestaltung.md#markenprofile) wählst du unter **Markenprofil**, für welches der Text gilt; ein leerer Text übernimmt die Signatur für alle Marken. Der Schalter für das Logo gilt für alle Marken, gezeigt wird das Logo aus dem Profil des Belegs.
- Die [Pflichtangaben](rechnungen.md#pflichtangaben-einer-gmbh-oder-ug) von GmbH, UG und e.K. setzt Haben weiter selbst darunter.

Das Versandformular zeigt vor dem Senden, was Haben anhängt, und die **Test-Mail** kommt mit der Signatur an, die aus der Zeile eines [Markenprofils](#absender-je-marke) mit dessen Signatur.

## Zugang der Instanz

Steht der [SMTP-Zugang in der Konfiguration der Instanz](installation-konfiguration.md#e-mail-zugang-der-instanz), gilt er für alle Mails. Ein in Haben gespeicherter Zugang ruht so lange. Unter **E-Mail-Versand** kannst du eine Test-Mail senden. Die Absenderadresse kommt aus `HABEN_MAIL_FROM`, der Name aus derselben Angabe oder aus den Firmendaten, bei einem [Markenprofil](#absender-je-marke) mit eigenem Absendernamen von dort. Scheitert Versand oder Ablage, zeigt Haben nur einen Hinweis. Die Ursache findet der Betreiber im [Server-Log](installation-konfiguration.md#e-mail-zugang-der-instanz).

Unter **Antworten, Ablage und Erinnerungen** wählst du Antwortadresse, Ordner für gesendete Mails und Empfänger der Erinnerungen. Der Server für die Ablage ergibt sich aus dem SMTP-Server wie oben. Ohne eingetragenen Empfänger nimmt Haben die Adresse des lokalen Inhabers, bei [mehreren](steuerberatung.md#weitere-inhaber) die desjenigen mit dem ältesten Zugang, der nicht gesperrt ist. Bei SSO trägst du den Empfänger vor dem ersten Test ein. Fristerinnerungen und die Mail mit dem Prüfwert sind von Anfang an eingeschaltet. Deine Vorlagen kannst du weiter ändern. Beim [Wechsel in den Echtbetrieb](einrichtung-echtbetrieb.md#in-der-neuen-instanz) gelten für die Übernahme eigene Regeln.

## Absender je Marke

Mit mehreren [Markenprofilen](beleggestaltung.md#markenprofile) gehen Rechnungen, Angebote und Mahnungen unter dem Absender ihrer Marke hinaus, über denselben Zugang. In der Karte **Absender je Markenprofil** trägst du je Profil **Absender**, **Absendername** und **Antworten an** ein; was leer bleibt, kommt aus dem E-Mail-Versand. Das Versandformular nennt den Absender der Marke, die **Blindkopie an mich** geht an ihn.

- Dein E-Mail-Anbieter muss die Adresse für den Zugang erlauben, etwa als Alias oder als weitere Absenderadresse. Hat die Marke eine eigene Domain, trag den Anbieter auch dort in **SPF** und **DKIM** ein, sonst landen ihre Mails leicht im Spam. Lehnt er die Adresse ab, sendet Haben nichts und zeigt seine Meldung; unter dem Absender der Firma geht der Beleg nicht ersatzweise hinaus.
- Schick vor dem ersten Beleg eine **Test-Mail** aus der Zeile des Profils und sieh nach, wer als Absender dasteht. Manche Anbieter, etwa Gmail, setzen statt einer nicht eingerichteten Adresse ohne Meldung die des Kontos ein; das kann Haben nicht erkennen.
- Bei Microsoft 365 sendet Haben aus dem Postfach der Markenadresse, solange das Feld **Postfach** leer ist. Nimm es in [Schritt 5](#e-mail-über-microsoft-365) mit auf. Ist die Adresse nur ein Alias, trag unter **Postfach** das Postfach dazu ein.
- Beim [Zugang der Instanz](#zugang-der-instanz) bleibt es bei der Absenderadresse des Betreibers. Von der Marke gelten Absendername, Antwortadresse, Vorlagen und Signatur, eine früher eingetragene Adresse ruht so lange. Trag deshalb **Antworten an** ein: Fehlt die Adresse am Profil und unter **Antworten, Ablage und Erinnerungen**, gehen Antworten an den Betreiber.
- Fristerinnerungen und der wöchentliche Prüfwert behalten den Absender aus dem E-Mail-Versand.

Eigenen Betreff und Text je Marke wählst du in der Karte **E-Mail-Vorlagen** unter **Markenprofil**, auch den Gruß mit den Kontaktangaben der Marke. Was dort leer bleibt, kommt aus den Vorlagen für alle Marken. Ebenso geht es mit der [Signatur](#signatur).

## Versand über den Betreiber

Ohne eigenen Zugang in der Instanz oder in den Einstellungen kann dein Betreiber den Versand an dich übernehmen. Hat er den [Systemversand](installation-konfiguration.md#systemversand) eingerichtet, gehen Prüfwert, [Fristerinnerungen](fristen.md#erinnerungen-per-e-mail) und Test-Mail an die Adresse des lokalen Inhabers, bei mehreren an dieselbe wie oben. Haben erinnert sieben Tage und einen Tag vor der Frist. Die Einstellungen zeigen die Adresse und **Test-Mail senden**. Bei SSO kann es mehrere Inhaber geben und Adressänderungen beim Anbieter kommen in Haben nicht zuverlässig an. Dafür brauchst du einen eigenen Mailzugang.

Sobald du deinen eigenen Zugang speicherst, gelten für alle Mails nur noch dieser Zugang und deine Einstellungen, auch bei einem Versandfehler. Entfernst du ihn, greift wieder der Systemversand. Rechnungen, Angebote und Mahnungen brauchen immer deinen eigenen Zugang.

## E-Mail über Microsoft 365

Weil Microsoft SMTP mit Passwort in Exchange Online abschaltet, sendet Haben für Microsoft 365 über **Microsoft Graph**, aus einem Benutzerpostfach oder einer **Shared Mailbox**; die Mail steht danach in dessen „Gesendeten Elementen“. Für die Einrichtung brauchst du Administratorrechte im Tenant (Entra ID und Exchange Online).

> [!WARNING]
> Die Berechtigung `Mail.Send` (Application) mit Administratorzustimmung erlaubt der App, **als jedes Postfach des Tenants** zu senden. Beschränke sie auf die Postfächer, aus denen Haben senden soll (Schritt 5).

**1. App registrieren.** Im Entra-Admin-Center unter **Anwendungen › App-Registrierungen › Neue Registrierung** einen Namen wählen (etwa „Haben Mailversand“), Konten nur in diesem Verzeichnis, keine Umleitungs-URI. Auf der Übersicht stehen **Anwendungs-ID (Client)** und **Verzeichnis-ID (Mandant)**; beide trägst du in Haben ein.

**2. Zertifikat erzeugen und hochladen (empfohlen).** Ein Zertifikat ersetzt das Secret, das nach höchstens 24 Monaten abläuft. Auf einem beliebigen Rechner:

```sh
openssl req -x509 -newkey rsa:2048 -nodes -keyout haben-mail.key -out haben-mail.crt -days 730 -subj "/CN=Haben Mailversand"
```

`haben-mail.crt` lädst du in der App-Registrierung unter **Zertifikate & Geheimnisse › Zertifikate** hoch. In Haben wählst du **Zertifikat** als Anmeldung und gibst beide Dateien an (`.crt` und `.key`, ohne Passwort). Haben prüft, dass Schlüssel und Zertifikat zusammengehören und das Zertifikat nicht abgelaufen ist, und zeigt danach nur noch den Fingerabdruck. Lösche `haben-mail.key` anschließend vom Rechner. Das Zertifikat läuft nach 730 Tagen ab; Haben erinnert nicht daran, trage den Termin in deinen Kalender ein.

*Alternative Client Secret:* unter **Zertifikate & Geheimnisse › Geheimnisse › Neues Clientgeheimnis** erzeugen, den **Wert** (nicht die ID) sofort kopieren und in Haben unter **Client Secret** eintragen.

**3. Berechtigung vergeben.** Es gibt zwei Wege:

- **Eingeschränkt (empfohlen):** Die Rechte kommen aus **Exchange Online** (RBAC für Anwendungen), die App bekommt in Entra ID **keine** Graph-Berechtigung. Weiter mit Schritt 4 und 5.
- **Tenantweit (schnell, nicht empfohlen):** In der App-Registrierung unter **API-Berechtigungen › Berechtigung hinzufügen › Microsoft Graph › Anwendungsberechtigungen** `Mail.Send` wählen und **Administratorzustimmung erteilen**. Danach darf die App aus jedem Postfach senden. Eine Einschränkung nach Schritt 5 wirkt dann **nicht**, weil Microsoft die Rechte aus Entra ID und aus Exchange vereinigt.

**4. Dienstprinzipal in Exchange Online anlegen.** In PowerShell mit dem Modul `ExchangeOnlineManagement` als Administrator:

```powershell
Connect-ExchangeOnline
# AppId = Anwendungs-ID (Client). ObjectId = Objekt-ID der *Unternehmensanwendung* (Entra ID › Unternehmensanwendungen),
# nicht die Objekt-ID der App-Registrierung: Beide Seiten zeigen verschiedene Werte.
New-ServicePrincipal -AppId <Anwendungs-ID> -ObjectId <Objekt-ID der Unternehmensanwendung> -DisplayName "Haben Mailversand"
```

**5. Auf bestimmte Postfächer beschränken.** Ein Verwaltungsbereich nennt die erlaubten Postfächer, die Rollenzuweisung gibt der App `Mail.Send` nur dafür:

```powershell
New-ManagementScope -Name "Haben Postfächer" -RecipientRestrictionFilter "PrimarySmtpAddress -eq 'rechnung@firma.example'"
New-ManagementRoleAssignment -App <Objekt-ID der Unternehmensanwendung> -Role "Application Mail.Send" -CustomResourceScope "Haben Postfächer"
Test-ServicePrincipalAuthorization -Identity <Objekt-ID der Unternehmensanwendung> -Resource rechnung@firma.example
```

Mehrere Postfächer verbindest du im Filter mit `-or`; statt eines Filters geht auch eine Administrative Unit (`-RecipientAdministrativeUnitScope`). `InScope` muss bei `Test-ServicePrincipalAuthorization` für das Postfach `True` sein und für ein anderes `False`. Änderungen wirken laut Microsoft nach 30 Minuten bis 2 Stunden; der Testbefehl umgeht diesen Zwischenspeicher. Ältere Anleitungen nennen **Application Access Policies**; Microsoft hat sie durch RBAC für Anwendungen ersetzt. Quellen: [RBAC for Applications in Exchange Online](https://learn.microsoft.com/en-us/exchange/permissions-exo/application-rbac), [user: sendMail](https://learn.microsoft.com/en-us/graph/api/user-sendmail?view=graph-rest-1.0).

**6. In Haben eintragen.** Unter **Einstellungen › E-Mail › E-Mail-Versand** den Versandweg **Microsoft 365 (Graph)** wählen und eintragen:

| Feld | Inhalt |
| --- | --- |
| Verzeichnis-ID (Tenant) | GUID oder Domäne des Tenants (`firma.onmicrosoft.com`) |
| Anwendungs-ID (Client) | GUID der App-Registrierung |
| Anmeldung | Zertifikat oder Client Secret |
| Absender | Adresse des Postfachs, aus dem gesendet wird, auch die einer Shared Mailbox |
| Postfach | Nur nötig, wenn es von der Absenderadresse abweicht: Benutzerprinzipalname (UPN) oder Objekt-ID, etwa bei einer Alias-Adresse |

Dann **Speichern** und **Test-Mail senden**; sie geht an die Adresse für Erinnerungen. Beim Ändern anderer Angaben lässt du Secret oder Zertifikat leer, dann bleibt das gespeicherte. Beim Wechsel des Versandwegs oder der Anmeldeart musst du das Geheimnis neu angeben.

**Shared Mailbox als Absender.** Trage die Adresse der Shared Mailbox als **Absender** ein. Die Mail geht als diese Mailbox hinaus und liegt in deren „Gesendeten Elementen“. Die Shared Mailbox braucht keine Anmeldung; die Rechte der App in Schritt 5 müssen sie einschließen. „Blindkopie an mich“ schickt die Kopie an diese Adresse.

**Grenzen gegenüber SMTP:**

- **Anhänge:** höchstens 2,5 MB zusammen, das Logo der [Signatur](#signatur) zählt mit. Darüber lehnt Haben den Versand vor dem Senden mit einer Meldung ab. Für größere Anhänge nutze SMTP.
- **Nur HTML:** Eine Nachricht über Graph hat einen Inhalt. Haben sendet den HTML-Teil, einen Nur-Text-Teil daneben gibt es nicht.
- **Absendername:** Haben schickt den Namen aus den Einstellungen mit. Ob Exchange ihn übernimmt oder den Anzeigenamen des Postfachs verwendet, ist nicht geprüft.
- **Ungeprüft:** Haben ist gegen einen gemockten Endpunkt getestet, nicht gegen einen echten Tenant. Meldet sich etwas anders als hier beschrieben, bitte als Issue melden (ohne Tenant-IDs und Adressen).

**Fehlerbilder.** Jeder Versuch steht im Versandprotokoll mit dem Versandweg. Die Meldung nennt dahinter den Fehlercode und die Anfrage-ID von Microsoft; mit ihr findet der Support die Anfrage.

| Meldung | Ursache und Abhilfe |
| --- | --- |
| „Die Anmeldung bei Microsoft Entra ID ist fehlgeschlagen … AADSTS…“ | Tenant, Client-ID, Secret oder Zertifikat stimmen nicht, das Secret ist abgelaufen oder das Zertifikat fehlt in Entra ID. Den Code (AADSTS) in der [Fehlerliste von Microsoft](https://learn.microsoft.com/en-us/entra/identity-platform/reference-error-codes) nachschlagen |
| „Die App darf nicht aus dem Postfach … senden“ (403) | Die Rolle `Application Mail.Send` fehlt, das Postfach liegt nicht im Verwaltungsbereich, oder die Änderung ist noch nicht wirksam (bis zu 2 Stunden). Mit `Test-ServicePrincipalAuthorization` prüfen |
| „Das Postfach … gibt es nicht“ (404) | Absenderadresse oder Feld Postfach falsch; bei einer Alias-Adresse den Benutzerprinzipalnamen eintragen |
| „Microsoft 365 hat die Mail abgelehnt“ (400) | Ungültiger Empfänger oder Inhalt |
| „Microsoft 365 ist überlastet“ (429) | Haben hat nach der Wartezeit von Microsoft dreimal versucht (höchstens 30 Sekunden). Später erneut senden. |
| „Keine Verbindung zu Microsoft 365“ | Netzwerk oder Zeitüberschreitung. Haben wiederholt dann **nicht** von selbst: Die Mail ist vielleicht doch angekommen, prüfe „Gesendete Elemente“, bevor du erneut sendest |

### Belege aus Microsoft 365 abholen

Dieselbe App holt auch [Belege per E-Mail](belege.md#postfach-in-microsoft-365) aus einem Postfach im Tenant. Dafür bekommt sie zusätzlich die Rolle `Application Mail.ReadWrite`, beschränkt auf das Postfach für Rechnungen:

```powershell
New-ManagementScope -Name "Haben Rechnungseingang" -RecipientRestrictionFilter "PrimarySmtpAddress -eq 'rechnungen@firma.example'"
New-ManagementRoleAssignment -App <Objekt-ID der Unternehmensanwendung> -Role "Application Mail.ReadWrite" -CustomResourceScope "Haben Rechnungseingang"
Test-ServicePrincipalAuthorization -Identity <Objekt-ID der Unternehmensanwendung> -Resource rechnungen@firma.example
```

Fehlt der Dienstprinzipal, weil du in Schritt 3 den tenantweiten Weg gewählt hast, legst du ihn zuerst nach Schritt 4 an.

Ein eigener Bereich hält das Lesen vom Senden getrennt: Die App liest dann nur dieses Postfach, auch wenn sie aus anderen sendet. Tenantweit ginge es mit der Graph-Berechtigung `Mail.ReadWrite` (Application); dann liest die App jedes Postfach, und der Bereich oben wirkt nicht mehr, weil Microsoft die Rechte aus Entra ID und Exchange vereinigt. Wie beim Versand ist der Abruf gegen einen nachgebauten Endpunkt getestet, nicht gegen einen echten Tenant. Quellen: [RBAC for Applications in Exchange Online](https://learn.microsoft.com/en-us/exchange/permissions-exo/application-rbac), [List messages](https://learn.microsoft.com/en-us/graph/api/user-list-messages?view=graph-rest-1.0), [Get MIME content of a message](https://learn.microsoft.com/en-us/graph/outlook-get-mime-message).

| Meldung beim Abruf | Ursache und Abhilfe |
| --- | --- |
| „Die App darf das Postfach … nicht lesen“ (403) | Die Rolle `Application Mail.ReadWrite` fehlt für dieses Postfach, oder die Änderung ist noch nicht wirksam (bis zu 2 Stunden) |
| „Das Postfach … oder der Ordner wurde nicht gefunden“ (404) | Adresse des Postfachs falsch, bei einer Alias-Adresse den Benutzerprinzipalnamen eintragen. Kommt sie nur einmal, wurde wohl eine Mail während des Abrufs in Outlook verschoben; der nächste Abruf holt den Rest |
| „Den Ordner … gibt es im Postfach … nicht“ | Ordnername falsch geschrieben; Unterordner mit „/“ angeben |
| „Für Microsoft 365 nutzt Haben den Zugang aus dem E-Mail-Versand“ | Für den Abruf muss ein Zugang zu Microsoft 365 gespeichert sein. Gibt die Instanz SMTP vor, gilt ein früher gespeicherter weiter, ein neuer lässt sich nicht eintragen. |
| „Die Liste aus dem Postfach … hat mehr als 50 Seiten“ | Mehr als 50.000 ungelesene Mails im Ordner. Alte Mails als gelesen markieren oder einen eigenen Ordner für Belege nehmen |

In der Oberfläche hinterlegtes SMTP-Passwort, Client Secret und privater Schlüssel liegen verschlüsselt in der Datenbank; sie stehen nicht im Audit-Log und werden nie angezeigt. Tenant, Client, Fingerabdruck und Postfach stehen im Audit-Log, sie sind keine Geheimnisse. Sichere `HABEN_ENCRYPTION_KEY` wie sonst getrennt vom Backup.
