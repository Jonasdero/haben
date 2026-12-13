import type { LegacyNeutralSum, LegacyVatMonth } from "@haben/core";
import { z } from "zod";
import { datevBookingsForPeriod, findLegacyVouchers, legacyVouchersForPeriod, type LegacyVoucherForVat } from "../archiv/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { fortsetzung, limitSchema, offsetSchema } from "./seite.ts";
import { McpError } from "./tokens.ts";
import { euro, link, type McpTool, tool } from "./werkzeug.ts";

/*
 * Werkzeuge zum Umzug aus Lexoffice: lexoffice_belege, lexoffice_beleg und lexoffice_buchungen, dazu die Aufbereitung
 * des Altbestands, die auch lexoffice_abgleich in tools.ts nutzt.
 */

/** Kennungen in den (englischen) Feldnamen der Lexware-API; ohne „etin“, das in Wörtern wie „greeting“ steckt */
const KENNUNG_API = /taxnumber|taxid|idnr|steuernummer/i;

/** Entfernt Felder mit Steuer-ID oder Steuernummer aus beliebig geschachtelten Daten (gespeicherte API-Antworten) */
function withoutKennungen(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutKennungen);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !KENNUNG_API.test(key))
        .map(([key, v]) => [key, withoutKennungen(v)]),
    );
  }
  return value;
}

/** Kennzahlen eines Monats aus dem Lexoffice-Altbestand; Sonderfälle nur, wenn etwas drinsteht */
export function legacyVatMonth(m: LegacyVatMonth) {
  const special = {
    kz41: m.kz41,
    kz43: m.kz43,
    kz21: m.kz21,
    kz45: m.kz45,
    kz60: m.kz60,
    kz87: m.kz87,
    steuerfrei: m.steuerfrei,
    oss: m.oss,
    andereSaetze: m.otherBase,
    kz46: m.kz46,
    kz47: m.kz47,
    kz84: m.kz84,
    kz85: m.kz85,
    kz67: m.kz67,
    kz89: m.kz89,
    kz93: m.kz93,
    kz61: m.kz61,
    andereBezuege: m.otherPurchases,
  };
  return {
    monat: m.month,
    kz81Bemessungsgrundlage19: euro(m.kz81),
    steuer19: euro(m.tax81),
    kz86Bemessungsgrundlage7: euro(m.kz86),
    steuer7: euro(m.tax86),
    kz66Vorsteuer: euro(m.kz66),
    ...Object.fromEntries(
      Object.entries(special)
        .filter(([, cents]) => cents !== 0)
        .map(([key, cents]) => [key, euro(cents)]),
    ),
  };
}

/** Weder Einnahme noch Ausgabe (Privat, Gesellschafter, Kapital, Steuern vom Einkommen), je Art */
export function legacyNeutral(n: LegacyNeutralSum) {
  return { art: n.label, anzahl: n.count, zufluss: euro(n.zufluss), abfluss: euro(n.abfluss) };
}

function legacyVoucher(v: LegacyVoucherForVat) {
  return {
    id: v.id,
    nummer: v.number,
    typ: v.type,
    richtung: v.direction,
    datum: v.date,
    status: v.status,
    kontakt: v.contactName,
    waehrung: v.currency,
    netto: euro(v.net),
    steuer: euro(v.tax),
    brutto: euro(v.gross),
    steuerart: [v.taxType ?? "net", v.taxSubType].filter(Boolean).join("/"),
    steuersaetze: v.taxes.map((t) => ({ satz: t.rate / 100, netto: euro(t.net), steuer: euro(t.tax) })),
    zahlungen: v.payments.map((p) => ({ datum: p.date, betrag: euro(p.amount) })),
    zahlungshistorieHinweis: v.paymentHistoryIssue,
    buchungskontoHinweis: v.accountingTypeIssue,
    dateien: v.files,
    link: link(`/archiv/beleg/${v.id}`),
  };
}

export const LEXOFFICE_BELEG_TOOLS: McpTool[] = [
  tool({
    name: "lexoffice_belege",
    title: "Umzug aus Lexoffice: Belege",
    description:
      "Aus Lexware Office abgerufene Rechnungen, Gutschriften und Belege eines Jahres oder Monats mit Beträgen je Steuersatz, Steuerart " +
      "und Zahlungen. Damit lässt sich eine Abweichung in der Umsatzsteuer je Monat bis auf den Beleg zurückverfolgen. Bei " +
      "Ist-Versteuerung kommen standardmäßig auch Einnahmen dazu, die im Zeitraum bezahlt wurden (nachZahlung). Was weder Einnahme " +
      "noch Ausgabe ist (Privat, Gesellschafter, Kapital, Darlehen, Steuern vom Einkommen), fehlt in belege und steht summiert unter " +
      "nichtEinnahmeOderAusgabe.",
    scope: "haben:lesen",
    input: {
      zeitraum: z
        .string()
        .regex(/^\d{4}(-\d{2})?$/)
        .describe("Jahr als JJJJ oder Monat als JJJJ-MM, nach Belegdatum"),
      richtung: z.enum(["alle", "einnahme", "ausgabe"]).default("alle"),
      suche: z.string().max(100).default("").describe("Teil von Belegnummer, Kontakt oder Notiz"),
      nachZahlung: z.boolean().optional().describe("Auch Einnahmen mit Zahlung im Zeitraum; Standard: bei Ist-Versteuerung ja"),
      limit: limitSchema,
      offset: offsetSchema,
    },
    run: async ({ zeitraum, richtung, suche, nachZahlung, limit, offset }) => {
      const company = await loadCompany();
      const withPayments = nachZahlung ?? company.versteuerung === "ist";
      const { total, vouchers, neutral } = await legacyVouchersForPeriod({ period: zeitraum, direction: richtung, search: suche, withPayments, limit, offset });
      return {
        zeitraum,
        versteuerung: company.versteuerung,
        nachZahlung: withPayments,
        anzahl: total,
        ...fortsetzung(total, limit, offset, vouchers.length),
        belege: vouchers.map(legacyVoucher),
        nichtEinnahmeOderAusgabe: neutral.map(legacyNeutral),
      };
    },
  }),

  tool({
    name: "lexoffice_beleg",
    title: "Umzug aus Lexoffice: ein Beleg",
    description:
      "Ein aus Lexware Office abgerufener Beleg mit allen Feldern, Zahlungsstatus, Kategorien, Dateien und der gespeicherten Antwort " +
      "der Lexware-API. Gesucht nach ID (aus lexoffice_belege), Lexoffice-ID oder Belegnummer. Hilft, wenn der Abruf einen Beleg falsch " +
      "gelesen hat oder ein Betrag nicht zu Lexware Office passt.",
    scope: "haben:lesen",
    input: { beleg: z.string().min(1).max(100).describe("ID, Lexoffice-ID oder Belegnummer") },
    run: async ({ beleg }) => {
      const found = await findLegacyVouchers(beleg);
      if (found.length === 0) throw new McpError(`Kein Lexoffice-Beleg „${beleg}“ gefunden.`);
      return {
        belege: found.map(({ voucher, files, raw }) => ({
          id: voucher.id,
          lexofficeId: voucher.lexofficeId,
          typ: voucher.type,
          richtung: voucher.direction,
          nummer: voucher.number,
          datum: voucher.date,
          faellig: voucher.dueDate,
          leistungVon: voucher.serviceFrom,
          leistungBis: voucher.serviceTo,
          status: voucher.status,
          kontakt: voucher.contactName,
          waehrung: voucher.currency,
          notiz: voucher.remark,
          netto: euro(voucher.net),
          steuer: euro(voucher.tax),
          brutto: euro(voucher.gross),
          abgerufen: voucher.createdAt,
          buchungskontoHinweis: voucher.accountingTypeIssue,
          steuersaetze: voucher.taxes.map((t) => ({ satz: t.rate / 100, netto: euro(t.net), steuer: euro(t.tax) })),
          kategorien: voucher.categories.map((c) => ({ kategorie: c.name, satz: c.rate / 100, netto: euro(c.net), steuer: euro(c.tax) })),
          zahlungsstatus: voucher.payment && {
            hinweis: voucher.paymentHistoryIssue,
            status: voucher.payment.status,
            offen: euro(voucher.payment.openAmount),
            bezahltAm: voucher.payment.paidDate,
            zahlungen: voucher.payment.items.map((i) => ({ art: i.type, datum: i.date, betrag: euro(i.amount), konto: i.account ?? null })),
          },
          dateien: files.map((f) => ({ art: f.role, name: f.filename, typ: f.mimeType, groesse: f.size })),
          apiAntwort: withoutKennungen(raw),
          link: link(`/archiv/beleg/${voucher.id}`),
        })),
      };
    },
  }),
];

export const LEXOFFICE_BUCHUNGEN_TOOLS: McpTool[] = [
  tool({
    name: "lexoffice_buchungen",
    title: "Umzug aus Lexoffice: Buchungen aus dem DATEV-Stapel",
    description:
      "Einzelne Buchungen aus dem archivierten DATEV-Buchungsstapel von Lexware Office für ein Jahr oder einen Monat, auf Wunsch nur " +
      "für ein Konto (als Konto oder Gegenkonto) oder nur Buchungen, deren Belegnummer keinen abgerufenen Beleg findet.",
    scope: "haben:lesen",
    input: {
      zeitraum: z
        .string()
        .regex(/^\d{4}(-\d{2})?$/)
        .describe("Jahr als JJJJ oder Monat als JJJJ-MM"),
      konto: z.string().max(10).default("").describe("Kontonummer, z. B. 8400"),
      ohneBeleg: z.boolean().default(false).describe("Nur Buchungen mit Belegnummer, zu der kein Lexoffice-Beleg existiert"),
      limit: limitSchema,
      offset: offsetSchema,
    },
    run: async ({ zeitraum, konto, ohneBeleg, limit, offset }) => {
      const year = Number(zeitraum.slice(0, 4));
      const month = zeitraum.length > 4 ? Number(zeitraum.slice(5, 7)) : undefined;
      if (month !== undefined && (month < 1 || month > 12)) throw new McpError(`Zeitraum „${zeitraum}“ ungültig.`);
      const { total, rows } = await datevBookingsForPeriod({ year, month, account: konto, unmatched: ohneBeleg, limit, offset });
      return {
        zeitraum,
        anzahl: total,
        ...fortsetzung(total, limit, offset, rows.length),
        buchungen: rows.map((b) => ({
          datum: b.date,
          betrag: euro(b.amount),
          sollHaben: b.side,
          konto: b.account,
          gegenkonto: b.contraAccount,
          buSchluessel: b.buKey,
          belegnummer: b.voucherField1,
          text: b.text,
          // Ein Belegfeld ohne Nummer hat nichts zu finden: null wie ein leeres Feld (#1355)
          belegGefunden: b.voucherField1 && !b.internalId && !b.withoutNumber ? b.matched : null,
        })),
        link: link(`/archiv?ansicht=buchungen&jahr=${year}`),
      };
    },
  }),
];
