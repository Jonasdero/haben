import { readFileSync } from "node:fs";
import { erkenneSteuernummer } from "@haben/core";
import type { APIRequestContext } from "@playwright/test";
import { day, USER } from "../daten.ts";
import { CUSTOMERS, SETUP_CODE } from "../einrichtung.ts";

/** IBAN des Lieferanten Funknetz Mobil GmbH, im Kontakt und in den Kontoauszügen (wie in app.spec.ts) */
export const SUPPLIER_IBAN = "DE02100100100006820101";

/** Das Konto über Better Auth wie /setup: mit dem Einrichtungscode, danach ist `request` angemeldet. Gibt die ID zurück */
export async function kontoAnlegen(request: APIRequestContext): Promise<string> {
  const antwort = await request.post("/api/auth/sign-up/email", {
    headers: { "x-haben-setup-code": SETUP_CODE },
    data: { name: USER.name, email: USER.email, password: USER.password },
  });
  if (!antwort.ok()) throw new Error(`Konto anlegen: ${antwort.status()} ${await antwort.text()}`);
  return ((await antwort.json()) as { user: { id: string } }).user.id;
}

/** Firmendaten aus einrichten() in e2e/einrichtung.ts, dazu Gläubiger-ID aus app.spec.ts und DATEV-Nummern aus ablauf-umzug.spec.ts; Logo der Beleggestaltung */
export async function firmaEinrichten(actor: string): Promise<void> {
  const { saveCompany, saveDatevNumbers } = await import("../../src/server/modules/auswertungen/index.ts");
  const { companySchema, saveAccentColor, saveBereiche, saveLogo } = await import("../../src/server/modules/stammdaten/index.ts");
  const { today } = await import("../../src/server/today.ts");
  const steuernummer = erkenneSteuernummer("198/113/10010", "BY");
  if ("fehler" in steuernummer) throw new Error(steuernummer.fehler);
  const firma = companySchema.parse({
    name: "Mustermann IT · Max Mustermann",
    strasse: "Musterstraße 12",
    plz: "93047",
    ort: "Regensburg",
    email: "rechnung@mustermann.example",
    steuernummer: "198/113/10010",
    ustId: "",
    finanzamt: steuernummer.finanzamt,
    bundesland: "BY",
    versteuerung: "ist",
    telefon: "",
    bank: "",
    iban: "DE89370400440532013000",
    bic: "",
    glaeubigerId: "DE98 ZZZ0 9999 9999 99",
    kontenrahmen: "SKR03",
    rechtsform: "einzelunternehmen",
    paymentTermDays: 14,
    defaultFormat: "zugferd",
    kleinunternehmer: false,
  });
  await saveCompany(actor, firma, today());
  await saveLogo(actor, new Uint8Array(readFileSync(new URL("../../public/icon-192.png", import.meta.url))));
  // Der Durchlauf stellt Akzentfarbe und Bereiche nach seinen Proben auf die Vorgabe zurück; dabei entstehen ihre Zeilen
  await saveAccentColor(actor, "#1F6F5C");
  await saveBereiche(actor, []);
  await saveDatevNumbers(actor, { beraterNr: "29098", mandantNr: "55003" });
}

/** Ein Kontakt wie aus dem Formular /kontakte/neu: alle Felder, die das Formular schickt, leer außer den genannten */
async function kontaktEingabe(angaben: Record<string, unknown>) {
  const { contactSchema } = await import("../../src/server/modules/stammdaten/index.ts");
  return contactSchema.parse({
    kundennummer: "",
    strasse: "",
    plz: "",
    ort: "",
    land: "DE",
    ustId: "",
    iban: "",
    leitwegId: "",
    defaultFormat: null,
    ...angaben,
  });
}

async function kontakt(actor: string, angaben: Record<string, unknown>): Promise<string> {
  const { createContact } = await import("../../src/server/modules/stammdaten/index.ts");
  return (await createContact(actor, await kontaktEingabe(angaben))).id;
}

/** Die Kunden wie im Formular, nach Namen */
const kundenAngaben = (c: (typeof CUSTOMERS)[number]) => ({
  name: c.name,
  strasse: c.street,
  plz: c.zip,
  ort: c.city,
  ...(c.phone ? { kommunikation: [{ art: "telefon", wert: c.phone, zweck: "arbeit" }] } : {}),
});

/** Die drei Kunden aus CUSTOMERS und der Lieferant mit IBAN; gibt die IDs nach Namen zurück */
export async function kontakteAnlegen(actor: string): Promise<Record<string, string>> {
  const ids: Record<string, string> = {};
  for (const c of CUSTOMERS) ids[c.name] = await kontakt(actor, kundenAngaben(c));
  ids["Funknetz Mobil GmbH"] = await kontakt(actor, { name: "Funknetz Mobil GmbH", isCustomer: false, isSupplier: true, iban: SUPPLIER_IBAN });
  return ids;
}

/**
 * Kundennummer setzen und wieder leeren wie „Zähler je Kunde“ in app.spec.ts: Der Kontakt steht danach in Version 3, die
 * erste Rechnung verweist auf sie
 */
export async function kundennummerHinUndZurueck(actor: string, id: string): Promise<void> {
  const { updateContact } = await import("../../src/server/modules/stammdaten/index.ts");
  const nordwerk = kundenAngaben(CUSTOMERS[0]!);
  await updateContact(actor, id, await kontaktEingabe({ ...nordwerk, kundennummer: "NW-1" }));
  await updateContact(actor, id, await kontaktEingabe(nordwerk));
}

/** Lastschriftmandat an Rheinpixel mit PDF, danach widerrufen (#445) */
export async function mandatAnlegen(actor: string, kontaktId: string): Promise<void> {
  const { addMandateFile, createMandate, revokeMandate } = await import("../../src/server/modules/stammdaten/index.ts");
  const { today } = await import("../../src/server/today.ts");
  const id = await createMandate(
    actor,
    kontaktId,
    {
      reference: "RP-2026-01",
      signedOn: day(-20),
      scheme: "CORE",
      firstSequence: "FRST",
      debtorName: "Rheinpixel GmbH",
      debtorIban: "DE02 1203 0000 0000 2020 51",
    },
    today(),
  );
  await addMandateFile(actor, id, { filename: "mandat.pdf", bytes: new TextEncoder().encode("%PDF-1.4\nMandat\n%%EOF") });
  await revokeMandate(actor, id, { revokedOn: today() });
}
