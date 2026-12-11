---
title: "eBay-Kontolöschungs-Meldungen"
description: "Signierter Empfang und dokumentiertes Ergebnis für den eBay-Finanzabruf."
---

# eBay-Kontolöschungs-Meldungen

eBay verlangt für den [Finanzabruf](bank-zahlungsdienstleister.md#ebay-umsätze-über-die-api) eine öffentliche HTTPS-Meldestelle. Die Ausnahme gilt nur, wenn keine eBay-Daten gespeichert werden ([eBay-Vorgaben](https://developer.ebay.com/develop/guides/sell/marketplace-user-account-deletion)).

## Einrichten

1. Einen eigenen öffentlichen Hostnamen mit gültigem Zertifikat auf den Reverse Proxy zeigen lassen. Eine `.local`-Adresse genügt nicht. Nur `/api/eingang/` an Haben weiterleiten; [Caddy- und nginx-Vorlagen](installation-anbindungen.md#eingehende-ebay-webhooks) begrenzen den Zugang.
2. `EBAY_DELETION_URL` auf die vollständige externe Adresse mit `/api/eingang/ebay-kontoloeschung` setzen. `EBAY_DELETION_TOKEN` ist ein eigener zufälliger Prüf-Token mit 32–80 Buchstaben, Ziffern, `_` oder `-`. Für eine neue Production-App zunächst zusätzlich `EBAY_DELETION_SETUP=true` setzen: Damit ist nur die Challenge erreichbar, POST-Meldungen erhalten weiterhin 404. So lässt sich das Keyset aktivieren, bevor eine OAuth-Verbindung besteht.
3. Haben neu starten und URL, Prüf-Token und Kontaktadresse im eBay Developer Portal unter **Alerts and Notifications** eintragen. Das Portal prüft die Challenge und aktiviert dadurch das Production-Keyset. Danach den [eBay-Zugang verbinden](bank-zahlungsdienstleister.md#ebay-umsätze-über-die-api).
4. `EBAY_DELETION_CONNECTION_ID` auf die UUID dieser Verbindung derselben Entwickler-App und Umgebung setzen, `EBAY_DELETION_SETUP` entfernen und Haben neu starten. Anschließend eine Testmeldung im Developer Portal senden.

Im Normalbetrieb bleibt der Empfang ohne alle drei Angaben aus (404). Der ausdrücklich aktivierte Einrichtungsmodus beantwortet ausschließlich die Challenge und speichert nichts. Private Oberfläche, Anmeldung, REST-API und OAuth-Rückleitung werden auf diesem öffentlichen Hostnamen nicht weitergeleitet.

Bei mehreren Haben-Instanzen begrenzt du Anfragen zusätzlich am gemeinsamen Proxy; für eigene Proxy-Netze und Proxy-Ketten setzt du `HABEN_TRUSTED_PROXIES` ([Proxy-Einrichtung](installation-anbindungen.md#eingehende-ebay-webhooks)).

## Verarbeitung

Der Finanzabruf verwirft Käuferkennungen, Anschriften und Freitexte, bevor er etwas speichert. Eine Meldung mit gültiger Signatur bekommt deshalb unter **Einstellungen › Bank** das Ergebnis **„Keine Käuferdaten importiert; Finanzdaten nach § 147 AO aufbewahren.“**; gespeichert werden nur Meldungskennung, Zeitpunkte und Ergebnis. Die Finanzdaten bleiben Buchhaltungsunterlagen ([§ 147 AO](https://www.gesetze-im-internet.de/ao_1977/__147.html)), und Haben ändert keine Buchung.

> [!IMPORTANT]
> Das Ergebnis gilt nur für den Finanzabruf, nicht für Kontakte, Rechnungen, ältere Importwege oder andere Anwendungen. Deren personenbezogene Daten und Aufbewahrungsfristen beurteilst du als Betreiber selbst.
