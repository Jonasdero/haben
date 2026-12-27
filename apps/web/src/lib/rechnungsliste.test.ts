import type { InvoiceListStatus } from "@haben/core";
import { expect, it } from "vitest";
import { filterRechnungen, profileMitRechnungen, RECHNUNG_SUCHE_HOECHSTENS, rechnungenAuswahl, rechnungenZipAdresse } from "./rechnungsliste.ts";
import { type DurchsuchbareRechnung, sucheRechnungen } from "./rechnungssuche.ts";

const alle: InvoiceListStatus[] = ["entwurf", "offen", "teilbezahlt", "bezahlt", "ausgebucht", "ueberfaellig", "storniert", "storno", "korrektur"];
const liste = alle.map((listStatus) => ({ listStatus, issueDate: "2026-07-01", markenprofil: null }));

it("gruppiert die Zustände und zeigt Storno und Korrektur nur unter Alle", () => {
  expect(filterRechnungen(liste, {}).treffer).toEqual(liste);
  for (const [status, erwartet] of [
    ["entwurf", ["entwurf"]],
    ["offen", ["offen", "teilbezahlt", "ueberfaellig"]],
    ["ueberfaellig", ["ueberfaellig"]],
    ["erledigt", ["bezahlt", "ausgebucht", "storniert"]],
  ] as const) {
    const { treffer, ueberfaellig } = filterRechnungen(liste, { status });
    expect(treffer.map((r) => r.listStatus)).toEqual(erwartet);
    expect(ueberfaellig).toBe(1);
  }
});

it("nimmt das eingetragene Rechnungsdatum auch bei Entwürfen und zählt nur im gewählten Zeitraum", () => {
  const rechnungen = [...liste, { listStatus: "ueberfaellig" as const, issueDate: "2026-06-30", markenprofil: null }];
  const zeitraum = { von: "2026-07-01", bis: "2026-09-30" };
  expect(filterRechnungen(rechnungen, { ...zeitraum, status: "entwurf" })).toEqual({ treffer: [liste[0]], ueberfaellig: 1 });
  expect(filterRechnungen(rechnungen, { bis: "2026-06-29" })).toEqual({ treffer: [], ueberfaellig: 0 });
});

it("filtert nach Markenprofil (#245); ohne Angabe zählt eine Rechnung zum Standardprofil, eine mit gelöschtem Profil nur unter Alle", () => {
  const vonProfil = (markenprofil: string | null, listStatus: InvoiceListStatus = "ueberfaellig") => ({ listStatus, issueDate: "2026-07-01", markenprofil });
  const [alt, firma, studio, geloescht] = [vonProfil(null), vonProfil("firma"), vonProfil("studio", "bezahlt"), vonProfil("weg")];
  const rechnungen = [alt, firma, studio, geloescht];
  expect(filterRechnungen(rechnungen, {}).treffer).toEqual(rechnungen);
  expect(filterRechnungen(rechnungen, { profil: { id: "firma", isDefault: true } })).toEqual({ treffer: [alt, firma], ueberfaellig: 2 });
  expect(filterRechnungen(rechnungen, { profil: { id: "studio", isDefault: false } })).toEqual({ treffer: [studio], ueberfaellig: 0 });
  expect(filterRechnungen(rechnungen, { profil: { id: "studio", isDefault: false }, status: "offen" }).treffer).toEqual([]);
});

it("bietet nur Markenprofile mit Rechnungen an, das gewählte bleibt", () => {
  const profile = [
    { id: "firma", isDefault: true },
    { id: "studio", isDefault: false },
    { id: "verlag", isDefault: false },
  ];
  const ids = (marken: (string | null)[], gewaehlt?: string) => profileMitRechnungen(profile, marken, gewaehlt).map((p) => p.id);
  expect(ids([null, "verlag"])).toEqual(["firma", "verlag"]);
  expect(ids(["verlag"], "studio")).toEqual(["studio", "verlag"]);
});

const KEINE = new Set<string>();
const zeile = (id: string, angaben: Partial<DurchsuchbareRechnung> = {}): DurchsuchbareRechnung => ({
  id,
  number: null,
  customer: "–",
  contactName: null,
  buyerOrderReference: null,
  sellerOrderReference: null,
  suchBruttoEuro: null,
  suchBruttoFremd: null,
  ...angaben,
});

it("sucht in Nummer, Kunde, Kontakt, Bestellnummern und Betrag und nimmt Treffer im Text dazu", () => {
  const rechnungen = [
    zeile("nummer", { number: "RE-2026-0034" }),
    zeile("kunde", { customer: "Nordwerk GmbH" }),
    zeile("kontakt", { contactName: "Nordwerk neu" }),
    zeile("bestellung", { buyerOrderReference: "PO-77" }),
    zeile("auftrag", { sellerOrderReference: "AB-88" }),
    zeile("betrag", { suchBruttoEuro: 11900 }),
    zeile("text"),
  ];
  const ids = (suche: string, nachText: ReadonlySet<string> = KEINE) => sucheRechnungen(rechnungen, suche, nachText).map((r) => r.id);
  expect(ids("  ")).toHaveLength(7);
  expect(ids("re-2026")).toEqual(["nummer"]);
  expect(ids(" nordwerk ")).toEqual(["kunde", "kontakt"]);
  expect(ids("po-77")).toEqual(["bestellung"]);
  expect(ids("ab-88")).toEqual(["auftrag"]);
  expect(ids("119,00")).toEqual(["betrag"]);
  expect(ids("wartung", new Set(["text"]))).toEqual(["text"]);
});

it("trägt den Filter der Liste in die Adresse der ZIP und liest ihn dort unverändert zurück (#4059)", () => {
  const filter = {
    suche: "Müller & Söhne 100 %",
    status: "offen",
    von: "2026-04-01",
    bis: "2026-06-30",
    marke: "0b5a1c52-6d0e-4c8a-9a51-1f5f0a9d7c11",
  } as const;
  const adresse = new URL(rechnungenZipAdresse(filter), "https://haben.test");
  expect(adresse.pathname).toBe("/api/rechnungen-zip");
  expect(rechnungenAuswahl.parse(Object.fromEntries(adresse.searchParams))).toEqual(filter);
  expect(rechnungenZipAdresse({ suche: "", status: undefined })).toBe("/api/rechnungen-zip");
  expect(rechnungenAuswahl.safeParse({ von: "2026-02-30" }).success).toBe(false);
});

it("kürzt eine überlange Suche in der Adresse, statt die Seite scheitern zu lassen, und liest eine Zahl als Text (#4128)", () => {
  expect(rechnungenAuswahl.parse({ suche: `${"a".repeat(RECHNUNG_SUCHE_HOECHSTENS)}überzählig` })).toEqual({ suche: "a".repeat(200) });
  expect(rechnungenAuswahl.parse({ suche: 2026 })).toEqual({ suche: "2026" });
  expect(rechnungenAuswahl.parse({})).toEqual({});
});

it("nimmt ein NUL aus der Suche, das Postgres als Text ablehnt (Nachprüfung #4215)", () => {
  expect(rechnungenAuswahl.parse({ suche: "Mül\u0000ler" })).toEqual({ suche: "Müller" });
});
