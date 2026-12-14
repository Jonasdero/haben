import { circleKey, legalInfo } from "@haben/core";
import { legalLine } from "@haben/dokumente";
import { db, schema } from "../../db/index.ts";
import { today } from "../../today.ts";
import { type Article, listCatalogArticles } from "./articles.ts";
import { listBankverbindungen } from "./bankverbindungen.ts";
import { backgroundInfo } from "./background.ts";
import { letterIssues, loadCompany, sellerIssues } from "./company.ts";
import { contactPersonOptions } from "./contact-persons.ts";
import { listContacts } from "./contacts.ts";
import { contactsLastUsed } from "./contact-choices.ts";
import { kleinunternehmerStand } from "./kleinunternehmer-verlauf.ts";
import { loadDesign } from "./letterhead.ts";
import { logoInfo } from "./logo.ts";
import { mandateOptions } from "./sepa-mandate.ts";
import { listTextBlocks } from "./text-blocks.ts";
import { listUnits, type Unit } from "./units.ts";

/** Artikel für die Auswahl in den Positionen: in Editoren von Rechnung und Angebot und im freien Lieferschein (#390) */
export const articleOptions = (articles: Article[]) =>
  articles.map(({ id, number, description, detail, descriptionEn, detailEn, unit, unitPrice, taxRate, priceIncludesTax, arbeitskosten }) => ({
    id,
    number,
    description,
    detail,
    descriptionEn,
    detailEn,
    unit,
    unitPrice,
    taxRate,
    priceIncludesTax,
    arbeitskosten,
  }));

/** Eigene Einheiten (#748) für die Auswahl in den Positionen, ohne archivierte */
export const activeUnitLabels = (units: Unit[]) => units.filter((unit) => !unit.archivedAt).map((unit) => unit.label);

/** Gemeinsame Daten für den Rechnungs- und den Angebotseditor, mit der letzten vergebenen Nummer je Jahr */
export async function editorContext(kind: "rechnung" | "angebot", status: "draft" | "final") {
  const [company, counters, contacts, lastUsed, articles, textBlocks, logo, background, design, mandates, contactPersons, units, bankverbindungen, kuStand] =
    await Promise.all([
      loadCompany(),
      kind === "rechnung" ? db.select().from(schema.invoiceNumberCounters) : db.select().from(schema.quoteNumberCounters),
      listContacts(),
      contactsLastUsed("kunde"),
      // Die Leseansicht zeigt die festgeschriebenen Positionen und braucht keine aktuellen Kundenrabatte.
      status === "draft" ? editorArticles() : [],
      listTextBlocks(),
      logoInfo(),
      backgroundInfo(),
      loadDesign(),
      kind === "rechnung" ? mandateOptions(today()) : Promise.resolve([]),
      contactPersonOptions(),
      listUnits(),
      listBankverbindungen(),
      kind === "rechnung" ? kleinunternehmerStand() : Promise.resolve(undefined),
    ]);
  const { name, strasse, plz, ort, email, telefon, steuernummer, ustId, iban, bic, bank, kontoinhaber } = company;
  return {
    /** Mit dem Zeitpunkt der letzten Rechnung oder des letzten Angebots für „Zuletzt verwendet“ in der Kundenauswahl */
    contacts: contacts.map((contact) => ({ ...contact, lastUsed: lastUsed.get(contact.id) ?? null })),
    /** Gültige Lastschriftmandate je Kunde (#445), für die Zahlungsart der Rechnung */
    mandates,
    /** Ansprechpartner aller Kunden (#424), für die Auswahl unter „Kunde“ */
    contactPersons,
    /** Weitere Zahlungskonten (#1887) und die IBAN des Standards */
    bankverbindungen: bankverbindungen.map(({ id, bezeichnung, iban: kontoIban }) => ({ id, bezeichnung, iban: kontoIban })),
    standardIban: iban,
    articles,
    textBlocks: textBlocks.map(({ id, name, kind, text, contactId }) => ({ id, name, kind, text, contactId })),
    /** Eigene Einheiten (#748) für die Auswahl in den Positionen, ohne archivierte */
    units: activeUnitLabels(units),
    company: {
      name,
      strasse,
      plz,
      ort,
      email,
      telefon,
      steuernummer,
      ustId,
      iban,
      bic,
      bank,
      kontoinhaber,
      logo: logo?.sha256 ?? null,
      background: background?.sha256 ?? null,
      accent: design.accent,
      design,
      legal: legalLine(legalInfo(company)),
    },
    sellerIssues: sellerIssues(company),
    letterIssues: letterIssues(company),
    bundesland: company.bundesland,
    kleinunternehmer: company.kleinunternehmer,
    /** Verlauf für § 19 nach dem Wechsel zur Regelbesteuerung (#2014): Der Editor prüft den Leistungstag wie der Server */
    kleinunternehmerStand: kuStand,
    tageskurs: company.tageskurs,
    /** Skonto-Vorgabe für Kunden ohne eigenes */
    companySkonto: company.skonto,
    /** Vorlagen für den Zahlungsplan im Angebot */
    planTemplates: company.paymentPlanTemplates,
    numberFormat: kind === "rechnung" ? company.invoiceNumberFormat : company.quoteNumberFormat,
    /** Letzte Nummer je Kreis: Jahr (0 = durchlaufender Zähler), beim Kundenkreis Jahr:Kontakt (#1426) */
    numberCounters: Object.fromEntries(counters.map((c) => [circleKey(c.year, c.contactId), c.last])) as Record<string, number>,
    numberRunning: kind === "rechnung" ? company.invoiceCounterRunning : company.quoteCounterRunning,
    /** Zähler kreist je Kunde (#1426): der Editor zeigt den Kreis des gewählten Kontakts */
    numberPerCustomer: kind === "rechnung" ? company.invoiceCounterPerCustomer : company.quoteCounterPerCustomer,
  };
}

/** Katalog für Rechnung, Angebot und direkte Auftragsbestätigung, ohne interne Notizen. */
export async function editorArticles() {
  const articles = await listCatalogArticles();
  return articles.map(({ id, number, description, detail, descriptionEn, detailEn, unit, unitPrice, taxRate, priceIncludesTax, arbeitskosten, discounts }) => ({
    id,
    number,
    description,
    detail,
    descriptionEn,
    detailEn,
    unit,
    unitPrice,
    taxRate,
    priceIncludesTax,
    arbeitskosten,
    discounts: discounts.filter((d) => !d.inactiveName),
  }));
}
