import { countsInTotal, keepLayout, TAX_TREATMENTS } from "@haben/core";
import { deliveryAddressInput } from "./DeliveryAddressFields.tsx";
import { useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import type { FormEvent, MouseEvent } from "react";
import { downloadFrom } from "../lib/download.ts";
import type { FestschreibBestaetigung } from "../lib/festschreib-bestaetigung.ts";
import { finalizeInvoiceDraft } from "../server/functions/invoice-finalize.ts";
import { removeInvoiceDraft, saveInvoiceDraft } from "../server/functions/invoices.ts";
import { finalizeQuoteDraft, removeQuoteDraft, saveQuoteDraft } from "../server/functions/quotes.ts";
import type { DraftInput, GezeigterAbzug } from "../server/modules/rechnungen/index.ts";
import type { InvoiceEditorFigures } from "./use-invoice-editor-figures.ts";

// Speichern, Festschreiben, Entwurf als PDF, Kopieren und Löschen

export function useInvoiceEditorPersist(editor: InvoiceEditorFigures) {
  const { anhangLaeuft, dirty, id, initialId, kind, pruefeEntwurf, quote, reload, run, setDirty, setNotice, shownVersion, variant } = editor;
  const navigate = useNavigate();
  const save = useServerFn(saveInvoiceDraft);
  const remove = useServerFn(removeInvoiceDraft);
  const saveQuote = useServerFn(saveQuoteDraft);
  const removeQuote = useServerFn(removeQuoteDraft);

  const draft = () => draftInput(editor);

  /**
   * `basis` nur direkt vor dem Festschreiben: Hat ein anderer Tab den Entwurf geändert, überschreibt es ihn nicht
   * (draft-version.ts). `gezeigt` auch vor der Entwurfs-PDF: Hat er einen gewählten Abschlag berichtigt, zieht es keinen
   * Betrag ab, den das Formular nicht zeigt (#3861)
   */
  async function persist(basis?: string, gezeigt?: GezeigterAbzug[]): Promise<string> {
    // Ein Anhang, der noch hochlädt, führt den Stand nur weiter, wenn ihn dazwischen kein Speichern ändert
    await anhangLaeuft.current;
    const result = quote
      ? await saveQuote({ data: { id, draft: quoteDraftInput(editor), basis } })
      : await save({ data: { id, draft: draft(), basis, gezeigt } });
    shownVersion.current = result.version;
    setDirty(false);
    return result.id;
  }

  // ignoreBlocker: Nach dem Speichern, Festschreiben, Kopieren und Löschen fragt VerlassenNachfragen nicht (#2550); `geaendert` kann hier noch der alte Stand sein, React rendert erst nach dem Aufruf
  const openSaved = (savedId: string) =>
    quote
      ? navigate({ to: "/angebote/$id", params: { id: savedId }, ignoreBlocker: true })
      : navigate({ to: "/rechnungen/$id", params: { id: savedId }, ignoreBlocker: true });

  const onSave = (event: FormEvent) => {
    event.preventDefault();
    if (!pruefeEntwurf(["contact"])) return;
    void run(async () => {
      const savedId = await persist();
      if (initialId === null) {
        await openSaved(savedId);
      } else {
        await reload();
        setNotice({ tone: "ok", text: "Entwurf gespeichert." });
      }
    });
  };

  const { onFinalize, finalizeNow, finalizeSaved } = useInvoiceEditorFinalize(editor, persist, openSaved);

  // Entwurf als PDF aus dem gespeicherten Stand: Ungespeichertes erst speichern, damit das PDF zeigt, was im Formular steht
  const onDraftPdf = () => {
    if (!pruefeEntwurf()) return;
    void run(async () => {
      const saving = dirty || id === null;
      const savedId = saving ? await persist(undefined, gezeigterAbzug(editor)) : id;
      await downloadFrom(`/api/entwurf/${quote ? "angebot" : "rechnung"}/${savedId}?download`, quote ? "Angebot-Entwurf.pdf" : "Rechnung-Entwurf.pdf");
      if (initialId === null) {
        await openSaved(savedId);
      } else if (saving) {
        await reload();
        setNotice({ tone: "ok", text: "Entwurf gespeichert, das PDF ist heruntergeladen." });
      }
    });
  };

  // Kopieren aus dem gespeicherten Stand wie beim PDF: Ungespeichertes erst speichern, damit die Kopie zeigt, was im Formular steht
  // Nur ein gespeicherter Entwurf; ob die Art sich kopieren lässt, entscheidet useInvoiceCopy
  const copySource = initialId ? { id: initialId, kind, variant } : null;
  const prepareCopy = { pruefe: () => pruefeEntwurf(), speichern: async () => (dirty ? persist() : initialId) };

  const deleteNow = () => {
    void run(async () => {
      if (id) await (quote ? removeQuote({ data: id }) : remove({ data: id }));
      await (quote ? navigate({ to: "/angebote", ignoreBlocker: true }) : navigate({ to: "/rechnungen", ignoreBlocker: true }));
    });
  };

  return { deleteNow, draft, finalizeNow, finalizeSaved, onDraftPdf, onFinalize, onSave, copySource, prepareCopy };
}

const gezeigterAbzug = (editor: InvoiceEditorFigures): GezeigterAbzug[] => editor.deducted.flatMap((a) => a.rates);

/**
 * Festschreiben, bei Rechnungen mit den Rückfragen zur Kleinunternehmergrenze, zu 0 % auf „Regulär“ und zur EU-Schwelle. Festgeschrieben wird nur der Stand, den das
 * Formular zeigt; hat ihn inzwischen ein anderer Tab geändert, lehnt der Server ab (draft-version.ts)
 */
function useInvoiceEditorFinalize(
  editor: InvoiceEditorFigures,
  persist: (basis?: string, gezeigt?: GezeigterAbzug[]) => Promise<string>,
  openSaved: (savedId: string) => Promise<void>,
) {
  const {
    anhangLaeuft,
    dirty,
    festschreibenRef,
    id,
    initialId,
    pruefe,
    quote,
    reload,
    run,
    setConfirming,
    setEuSchwellenfrage,
    setNeuerEntwurf,
    setNotice,
    setNullsatzfrage,
    setUmsatzwarnung,
    shownVersion,
  } = editor;
  const finalize = useServerFn(finalizeInvoiceDraft);
  const finalizeQuote = useServerFn(finalizeQuoteDraft);

  const onFinalize = (event: MouseEvent<HTMLButtonElement>) => {
    festschreibenRef.current = event.currentTarget;
    if (pruefe()) setConfirming(true);
  };

  const finalizeNow = () => {
    void run(async () => {
      // Ein Anhang, der noch hochlädt, führt den Stand erst mit seiner Antwort weiter; scheitert er, fehlte er dem Beleg
      if ((await anhangLaeuft.current) === false) {
        setNotice({ tone: "danger", text: "Noch nicht festgeschrieben: Eine Änderung an den Anhängen hat nicht geklappt. Prüfe die Anhänge." });
        return;
      }
      const basis = id === null ? undefined : (shownVersion.current ?? undefined);
      const savedId = dirty || id === null || basis === undefined ? await persist(basis, gezeigterAbzug(editor)) : id;
      // Der Stand des bestätigten Dialogs, auch für die Rückfrage zur Umsatzgrenze; ein Anhang danach ändert ihn nicht mehr
      const version = shownVersion.current!;
      if (quote) {
        // Scheitert das Festschreiben, legt der nächste Versuch keinen zweiten Entwurf an
        if (initialId === null) setNeuerEntwurf(savedId);
        await finalizeQuote({ data: { id: savedId, version } });
        if (initialId === null) await openSaved(savedId);
        else await reload();
        return;
      }
      if (initialId === null) setNeuerEntwurf(savedId);
      await finalizeSaved(savedId, version);
    });
  };

  /** `bestaetigt` sammelt alle Antworten: Fehlte eine frühere, käme ihre Rückfrage nach der nächsten wieder */
  async function finalizeSaved(savedId: string, version: string, bestaetigt?: FestschreibBestaetigung) {
    const result = await finalize({ data: { id: savedId, version, bestaetigt } });
    if (result.status === "umsatzgrenze") {
      setUmsatzwarnung({ ...result, version, bestaetigt: bestaetigt ?? {} });
      return;
    }
    if (result.status === "nullsatz") {
      setNullsatzfrage({ id: result.id, netto: result.netto, version, bestaetigt: bestaetigt ?? {} });
      return;
    }
    if (result.status === "euSchwelle") {
      const { jahr, vorjahr, laufend, rechnung } = result;
      setEuSchwellenfrage({ id: result.id, jahr, stand: { vorjahr, laufend, rechnung }, version, bestaetigt: bestaetigt ?? {} });
      return;
    }
    if (initialId === null) await openSaved(result.id);
    else await reload();
  }

  return { onFinalize, finalizeNow, finalizeSaved };
}

/** Entwurf einer Rechnung, wie ihn saveInvoiceDraft speichert */
export function draftInput(editor: InvoiceEditorFigures): DraftInput {
  const { advanceType, alreadyPaid, bankverbindungId, contactId, contactPersonId, currencyCode, deducted, discount, exchangeRate, exchangeRateDate, foreign } =
    editor;
  const {
    attachmentsInEInvoice,
    format,
    grossPrices,
    groupedNumbering,
    initial,
    intro,
    issueDate,
    kind,
    language,
    lastschrift,
    mandateId,
    note,
    paidOn,
    paidVia,
    parsed,
  } = editor;
  const { delivery, paymentMethod, propertyRetention, quote, quoteId, references, schluss, serviceFrom, serviceTo, skonto, special } = editor;
  const { taxDetails, taxNote, taxTreatment, term, termValid, variant } = editor;
  return {
    contactId: contactId || null,
    contactPersonId: contactPersonId || null,
    // Bei Lastschrift gilt der Standard, auf ihn lautet das Gläubigerkonto (draftSeller)
    bankverbindungId: lastschrift ? null : bankverbindungId || null,
    letterheadProfileId: editor.letterheadProfileId || null,
    issueDate,
    serviceFrom: serviceFrom || null,
    serviceTo: serviceTo || null,
    paymentTermDays: termValid ? term : initial.paymentTermDays,
    skonto: skonto.stufen,
    format,
    intro,
    note,
    propertyRetention: !quote && propertyRetention,
    ...(!quote ? editor.kostenvorgabe : {}),
    groupedNumbering,
    attachmentsInEInvoice: !quote && attachmentsInEInvoice,
    ...references,
    deliveryAddress: deliveryAddressInput(delivery),
    taxTreatment,
    taxDetails,
    exemptionReason: special ? taxNote : "",
    priceMode: grossPrices ? "brutto" : "netto",
    language,
    variant: kind === "rechnung" ? variant : null,
    advanceType: kind === "rechnung" && variant === "abschlag" ? advanceType : null,
    deducts: schluss ? deducted.map((a) => a.id) : [],
    quoteId: kind === "rechnung" && quoteId ? quoteId : null,
    currency: currencyCode,
    exchangeRate: foreign && exchangeRate.trim() ? exchangeRate : null,
    exchangeRateDate: foreign && exchangeRate.trim() && exchangeRateDate ? exchangeRateDate : null,
    discount,
    paymentMethod: kind === "rechnung" ? paymentMethod : "ueberweisung",
    ...(kind === "rechnung" ? { factoring: paymentMethod === "ueberweisung" ? editor.factoring : null } : {}),
    sepaMandateId: lastschrift ? mandateId || null : null,
    paidVia: alreadyPaid ? paidVia : null,
    paidOn: alreadyPaid ? paidOn || null : null,
    // Unvollständige Positionen fallen weg, ihre Überschrift und Zwischensumme gehen an die Nachbarn (#2084)
    lines: keepLayout(parsed, (l) => l.valid).map(({ valid: _valid, discountError: _error, kind: _kind, ...line }) => line),
  };
}

/** Entwurf eines Angebots: der Rechnungsentwurf ohne Zahlungsangaben, mit Gültigkeit und Zahlungsplan */
export function quoteDraftInput(editor: InvoiceEditorFigures) {
  const { parsed, plan, planInConfirmation, validUntil } = editor;
  const {
    paymentTermDays: _term,
    skonto: _skonto,
    format: _format,
    exchangeRate: _rate,
    exchangeRateDate: _rateDate,
    quoteId: _quote,
    paymentMethod: _method,
    factoring: _factoring,
    sepaMandateId: _mandate,
    paidVia: _paidVia,
    paidOn: _paidOn,
    propertyRetention: _propertyRetention,
    defaultKost1Id: _kost1,
    defaultKost2Id: _kost2,
    ...common
  } = draftInput(editor);
  const quoteLines = keepLayout(parsed, (l) => l.valid).map(({ valid: _valid, discountError: _error, kost1Id: _kost1, kost2Id: _kost2, ...line }) => line);
  // Aus jeder Zeile des Plans entsteht eine Abschlagsrechnung; eine Anzahlung mit deutscher Umsatzsteuer gibt es in
  // Fremdwährung nicht (#516). Ohne deutsche Steuer bleibt der Plan.
  const germanVat =
    TAX_TREATMENTS[common.taxTreatment ?? "regulaer"].vatPayable &&
    parsed.some((line) => line.valid && countsInTotal({ kind: line.kind ?? null }) && line.taxRate > 0);
  const rows = common.currency === "EUR" || !germanVat ? plan.rows : [];
  return { ...common, lines: quoteLines, validUntil, paymentPlan: rows, paymentPlanInConfirmation: rows.length > 0 && planInConfirmation };
}
