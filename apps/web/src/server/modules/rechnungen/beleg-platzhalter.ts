import type { BELEG_PLATZHALTER } from "@haben/core";
import { anredeVon, gruppierteIban } from "@haben/core";
import {
  type BelegtextSlug,
  type BelegtextSprache,
  type Buyer,
  type InvoiceDocument,
  fillBelegtextTemplate as fillTemplate,
  invoiceKindTitle,
  parseBelegtextPlatzhalter,
  type NumberedConfirmationDocument,
  type QuoteDocument,
  texts,
} from "@haben/dokumente";
import { collectedByDirectDebit, invoiceSkonto, paidInvoicePayment } from "@haben/dokumente";
import type { Company } from "../stammdaten/index.ts";

export { fillTemplate };

/*
 * Platzhalter in Einleitung und Hinweis von Rechnung und Angebot (#1334), auch aus Textbausteinen: Im Entwurf stehen sie
 * als Text, aufgelöst werden sie in der Vorschau und beim Festschreiben. Danach stehen in Rechnung, PDF und XML die
 * Werte, nicht mehr die Platzhalter. Dieselben Platzhalter gelten im eigenen Satz unter der Summe aus den Firmendaten
 * (#1211); der steht nur im PDF. Die Namen sind die der E-Mail-Vorlagen; neu sind {leistungszeitraum}, {iban} und
 * {bic}. Unbekannte Platzhalter bleiben stehen (fillTemplate), damit ein Tippfehler auffällt.
 */

type Werte = Record<keyof typeof BELEG_PLATZHALTER, string>;

/** Kundendaten aus dem Beleg, auch für den Versand. {anrede} gehört nicht dazu: Sie gilt nur im Text des Belegs (gemeinsameWerte). */
export function kundenNamen(buyer: Buyer | null) {
  return { kunde: buyer?.name ?? "", kundennummer: buyer?.kundennummer ?? "", ansprechpartner: buyer?.ansprechpartner?.name ?? "" };
}

function gemeinsameWerte(doc: InvoiceDocument | NumberedConfirmationDocument, t: ReturnType<typeof texts>) {
  const { serviceFrom: von, serviceTo: bis } = doc;
  const leistungszeitraum = von && bis && von !== bis ? `${t.date(von)} – ${t.date(bis)}` : von || bis ? t.date((von ?? bis)!) : "";
  return {
    // Im Entwurfs-PDF gibt es noch keine Nummer: „ENTWURF“ wie die Markierung auf dem Blatt
    nummer: doc.number || t.draft.mark,
    datum: t.date(doc.issueDate),
    leistungszeitraum,
    ...kundenNamen(doc.buyer),
    anrede: anredeVon(doc.buyer?.ansprechpartner, doc.buyer),
    firma: doc.seller.name,
    iban: doc.seller.iban ? gruppierteIban(doc.seller.iban) : "",
    bic: doc.seller.bic ?? "",
  };
}

/** Werte einer Rechnung; der Betrag in der Währung der Rechnung wie in der E-Mail ({betrag}) */
export function rechnungsWerte(doc: InvoiceDocument): Werte {
  const t = texts(doc.language, doc.currency);
  return {
    ...gemeinsameWerte(doc, t),
    ...(doc.factoring ? { iban: gruppierteIban(doc.factoring.iban), bic: "" } : {}),
    art: invoiceKindTitle(t, doc),
    betrag: parseBelegtextPlatzhalter("betrag", doc.totals.gross, doc.language ?? "de", doc.currency),
    faellig: doc.dueDate ? parseBelegtextPlatzhalter("faellig", doc.dueDate, doc.language ?? "de", doc.currency) : "",
    gueltig: "",
  };
}

export function angebotsWerte(doc: QuoteDocument): Werte {
  // Betrag in der Währung des Angebots wie im PDF (#2063)
  const t = texts(doc.language, doc.currency);
  return {
    ...gemeinsameWerte(doc, t),
    art: t.titles.angebot,
    betrag: parseBelegtextPlatzhalter("betrag", doc.totals.gross, doc.language ?? "de", doc.currency),
    faellig: "",
    gueltig: parseBelegtextPlatzhalter("gueltig", doc.validUntil, doc.language ?? "de", doc.currency),
  };
}

/** Einleitung und Hinweis mit aufgelösten Platzhaltern; alles andere bleibt, wie es ist */
export function mitPlatzhaltern<D extends InvoiceDocument | NumberedConfirmationDocument>(doc: D, werte: Werte): D {
  return {
    ...doc,
    ...(doc.intro ? { intro: fillTemplate(doc.intro, werte) } : {}),
    ...(doc.note ? { note: fillTemplate(doc.note, werte) } : {}),
  };
}

/** Festgeschriebene Auftragsbestätigung (#1572): Werte der bestätigten Auswahl und ihrer eigenen Nummer */
export function bestaetigungMitPlatzhaltern(doc: NumberedConfirmationDocument): NumberedConfirmationDocument {
  const t = texts(doc.language, doc.currency);
  return mitPlatzhaltern(doc, {
    ...gemeinsameWerte(doc, t),
    art: t.confirmation,
    betrag: parseBelegtextPlatzhalter("betrag", doc.totals.gross, doc.language ?? "de", doc.currency),
    faellig: "",
    gueltig: "",
  });
}

/** Eigene Sätze unter der Summe aus den Firmendaten (#1211); leer = Vorgabe */
type Saetze = Pick<Company, "zahlungssatz" | "schlusssatzAngebot"> & Partial<Pick<Company, "belegtexte" | "zahlungslink" | "zahlungslinkText">>;

function eigenerBelegtext(saetze: Saetze, slug: BelegtextSlug, sprache: BelegtextSprache, werte: Record<string, string>): string | undefined {
  const vorlage = saetze.belegtexte?.[slug]?.[sprache];
  if (!vorlage) return undefined;
  return (
    fillTemplate(vorlage, werte)
      .replace(/[^\S\u00a0]+/g, " ")
      .trim() || undefined
  );
}

/** Zahlungslink aus den Firmendaten (#1912) für Rechnung und Mahnung; Betrag und Nummer setzt packages/dokumente ein */
export function zahlungslinkAus(firma: Partial<Pick<Company, "zahlungslink" | "zahlungslinkText">>): Pick<InvoiceDocument, "paymentLink"> {
  return firma.zahlungslink ? { paymentLink: { vorlage: firma.zahlungslink, text: firma.zahlungslinkText ?? "" } } : {};
}

/** Rechnung mit aufgelösten Platzhaltern in Einleitung, Hinweis und dem eigenen Zahlungssatz, dazu der Zahlungslink */
export function rechnungMitPlatzhaltern(doc: InvoiceDocument, saetze: Saetze): InvoiceDocument {
  const werte = rechnungsWerte(doc);
  const sprache = doc.language ?? "de";
  const t = texts(sprache, doc.currency);
  // Ein eigener Zahlungssatz könnte das Firmenkonto als Ziel nennen; bei Abtretung gilt der Satz des Belegs.
  const paid = paidInvoicePayment(doc);
  const { slug, zusaetzlich } = ((): { slug: BelegtextSlug | undefined; zusaetzlich: Record<string, string> } => {
    if (doc.kind === "storno") return { slug: "rechnung.storno" as const, zusaetzlich: {} };
    if (doc.kind === "korrektur" && doc.totals.gross < 0) return { slug: "rechnung.korrektur" as const, zusaetzlich: {} };
    if (doc.totals.gross <= 0) return { slug: "rechnung.zahlung.keine" as const, zusaetzlich: {} };
    if (paid)
      return {
        slug: "rechnung.zahlung.bereits_bezahlt" as const,
        zusaetzlich: {
          bezahlt_am: parseBelegtextPlatzhalter("bezahlt_am", paid.paidOn, sprache, doc.currency),
          bezahlt_ueber: parseBelegtextPlatzhalter("bezahlt_ueber", paid.paidVia, sprache, doc.currency),
        },
      };
    if (collectedByDirectDebit(doc))
      return {
        slug: "rechnung.zahlung.lastschrift" as const,
        zusaetzlich: {
          betrag: parseBelegtextPlatzhalter("betrag", doc.totals.gross, sprache, doc.currency),
          einzugsdatum: parseBelegtextPlatzhalter("einzugsdatum", doc.directDebit.collectionDate, sprache, doc.currency),
          iban: parseBelegtextPlatzhalter("iban", doc.directDebit.debtorIban, sprache, doc.currency),
          mandatsreferenz: parseBelegtextPlatzhalter("mandatsreferenz", doc.directDebit.mandateReference, sprache, doc.currency),
          glaeubiger_id: parseBelegtextPlatzhalter("glaeubiger_id", doc.directDebit.creditorId, sprache, doc.currency),
        },
      };
    return { slug: undefined, zusaetzlich: {} };
  })();
  const { paymentText, statusPaymentText, skontoTexts } = (() => {
    if (slug) return { statusPaymentText: eigenerBelegtext(saetze, slug, sprache, { ...werte, ...zusaetzlich }) };
    if (doc.factoring) return {};
    const paymentText = eigenerBelegtext(saetze, "rechnung.zahlung.ueberweisung", sprache, werte);
    const skonto = invoiceSkonto(doc);
    const eigeneSkontoSaetze = skonto.map((stufe) =>
      eigenerBelegtext(saetze, "rechnung.zahlung.skonto", sprache, {
        ...werte,
        skonto_prozent: parseBelegtextPlatzhalter("skonto_prozent", stufe.percent, sprache, doc.currency),
        skonto_faellig: parseBelegtextPlatzhalter("skonto_faellig", stufe.until, sprache, doc.currency),
        skonto_betrag: parseBelegtextPlatzhalter("skonto_betrag", stufe.amount, sprache, doc.currency),
        zu_zahlen: parseBelegtextPlatzhalter("zu_zahlen", stufe.payable, sprache, doc.currency),
      }),
    );
    const skontoTexts = eigeneSkontoSaetze.some(Boolean)
      ? eigeneSkontoSaetze.map((satz, index) => {
          const stufe = skonto[index]!;
          return satz ?? t.skonto(t.percent(stufe.percent), t.date(stufe.until), t.money(stufe.amount), t.money(stufe.payable));
        })
      : undefined;
    return { paymentText, skontoTexts };
  })();
  return {
    ...mitPlatzhaltern(doc, werte),
    ...(paymentText ? { paymentText } : {}),
    ...(statusPaymentText ? { statusPaymentText } : {}),
    ...(skontoTexts ? { skontoTexts } : {}),
    ...zahlungslinkAus(saetze),
  };
}

/** Angebot mit aufgelösten Platzhaltern in Einleitung, Hinweis und dem eigenen Schlusssatz */
export function angebotMitPlatzhaltern(doc: QuoteDocument, saetze: Saetze): QuoteDocument {
  const werte = angebotsWerte(doc);
  const closingText = eigenerBelegtext(saetze, "angebot.schlusssatz", doc.language ?? "de", werte);
  return { ...mitPlatzhaltern(doc, werte), ...(closingText ? { closingText } : {}) };
}

type Texte = { intro: string; note: string; introVorlage: string; noteVorlage: string };

/**
 * Was beim Festschreiben in den Beleg geht (#1334): in intro/note die Werte wie auf dem Blatt, in die Vorlage der Text
 * mit Platzhaltern, aber nur, wenn eingesetzt wurde; ohne Platzhalter bleibt sie leer
 */
export function textMitVorlage(entwurf: Pick<Texte, "intro" | "note">, blatt: { intro?: string; note?: string }): Texte {
  const intro = blatt.intro ?? "";
  const note = blatt.note ?? "";
  return { intro, note, introVorlage: intro === entwurf.intro ? "" : entwurf.intro, noteVorlage: note === entwurf.note ? "" : entwurf.note };
}

/** Einleitung und Hinweis mit Platzhaltern für Kopie, Rechnung aus Angebot und Auftragsbestätigung; ohne Vorlage der Text selbst */
export function mitVorlage(beleg: Texte): Pick<Texte, "intro" | "note"> {
  return { intro: beleg.introVorlage || beleg.intro, note: beleg.noteVorlage || beleg.note };
}
