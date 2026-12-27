import {
  DEFAULT_INTEREST_MARKUP,
  MAHNUNG_PLATZHALTER,
  mahnText,
  dunningAmounts,
  dunningFeeError,
  formatDecimal,
  parseEuro,
  type CustomerType,
  type DunningLevel,
} from "@haben/core";
import { useState } from "react";
import { formatDate } from "../../../../lib/format.ts";
import { placeholderGroups } from "../../../../lib/placeholders.ts";
import { useSubmitCheck } from "../../../../lib/use-submit-check.ts";
import type { getDunningDraft } from "../../../../server/functions/dunning.ts";

export type DunningDraft = Awaited<ReturnType<typeof getDunningDraft>>;

/** Stufe mit Einleitung und Schluss; eine andere Stufe bringt ihre eigenen Texte mit */
function useDunningTexts(draft: DunningDraft) {
  const [level, setLevel] = useState<DunningLevel>(draft.level);
  const [intro, setIntro] = useState(draft.texts[draft.level].intro);
  const [closing, setClosing] = useState(draft.texts[draft.level].closing);
  const { ansprechpartner, kundennummer } = draft.invoice;
  const werte = { ansprechpartner, kundennummer };

  function chooseLevel(next: DunningLevel) {
    setLevel(next);
    setIntro(draft.texts[next].intro);
    setClosing(draft.texts[next].closing);
  }

  return {
    ...{ level, chooseLevel, intro, setIntro, closing, setClosing },
    placeholders: placeholderGroups(MAHNUNG_PLATZHALTER, werte),
    introMissing: !mahnText(intro, werte).trim(),
  };
}

/** Zustand des Mahnungseditors: Felder, Forderung, Prüfung und die Eingabe für Vorschau, Entwurf und Erstellen */
export function useDunningForm(draft: DunningDraft) {
  const texts = useDunningTexts(draft);
  const [dueDate, setDueDate] = useState(draft.dueDate);
  const [fee, setFee] = useState(draft.fee ? formatDecimal(draft.fee) : "");
  const [flatFee, setFlatFee] = useState(false);
  const [interest, setInterest] = useState<CustomerType | "">("");

  const feeError = dunningFeeError(fee);
  // Eine ungültige Gebühr zählt nirgends: Forderung, Vorschau und Knöpfe gehen von derselben Gebühr aus
  const validFee = feeError === null && fee.trim() ? (parseEuro(fee) ?? 0) : 0;
  const amounts = dunningAmounts({
    open: draft.invoice.open,
    dueDate: draft.invoice.dueDate,
    date: draft.date,
    fee: validFee,
    flatFee,
    interestRate: interest && draft.baseRate !== null ? draft.baseRate + DEFAULT_INTEREST_MARKUP[interest] : null,
  });
  const { form, error, check } = useSubmitCheck({
    dueDate: dueDate > draft.date ? null : `Wähle einen Tag nach dem ${formatDate(draft.date)}.`,
    fee: feeError,
    intro: texts.introMissing ? "Trag eine Einleitung ein." : null,
  });

  return {
    ...texts,
    ...{ dueDate, setDueDate, fee, setFee, flatFee, setFlatFee, interest, setInterest },
    ...{ amounts, form, error, check },
    input: {
      invoiceId: draft.invoice.id,
      level: texts.level,
      dueDate,
      fee: validFee,
      flatFee,
      interest: interest || null,
      intro: texts.intro,
      closing: texts.closing,
    },
  };
}

export type DunningForm = ReturnType<typeof useDunningForm>;
