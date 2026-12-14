import { ARBEITSKOSTEN_OPTIONEN } from "./ArbeitskostenField.tsx";
import { discountInput, amountError, formatDecimal, ITEM_NUMBER_MAX, LINE_DETAIL_MAX, parseEuro } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState, type FormEvent } from "react";
import { useSubmitCheck } from "../lib/use-submit-check.ts";
import { useFokusNachSperre } from "../lib/use-fokus-nach-sperre.ts";
import { errorMessage } from "../lib/format.ts";
import type { Notice } from "../lib/use-action.ts";
import { saveArticle, type getArticles } from "../server/functions/articles.ts";
import type { ArticleOption } from "./ArticleCombobox.tsx";
import { FormattedTextarea } from "./FormattedTextarea.tsx";
import { unitOptions } from "../lib/units.ts";
import { ArticleDiscountFields, type DiscountRow, parseArticleDiscounts } from "./ArticleDiscountFields.tsx";
import type { ContactChoice } from "./ContactCombobox.tsx";
import { Field } from "./Field.tsx";

type Article = Awaited<ReturnType<typeof getArticles>>[number];

/** Vorbelegung eines neuen Artikels, wenn er aus einer Position entsteht */
export type ArticlePrefill = Partial<
  Pick<Article, "description" | "detail" | "number" | "unit" | "unitPrice" | "taxRate" | "priceIncludesTax" | "arbeitskosten">
>;

const RATES = [
  [1900, "19 %"],
  [700, "7 %"],
  [0, "0 %"],
] as const;

function articleValues(form: FormData, price: number) {
  const text = (name: string) => String(form.get(name) ?? "").trim();
  return {
    number: text("number"),
    description: text("description"),
    detail: text("detail"),
    descriptionEn: text("descriptionEn"),
    detailEn: text("detailEn"),
    unit: text("unit"),
    unitPrice: price,
    taxRate: Number(text("taxRate")) as 1900 | 700 | 0,
    priceIncludesTax: text("priceMode") === "brutto",
    arbeitskosten: text("arbeitskosten") === "ja",
    note: text("note"),
  };
}

export function ArticleForm({
  article,
  customers,
  prefill,
  inDialog = false,
  units = [],
  onDone,
}: {
  article: Article | null;
  customers?: ContactChoice[];
  prefill?: ArticlePrefill;
  /** Im Dialog steht der Titel im Dialogkopf und die Knöpfe stehen im Fuß */
  inDialog?: boolean;
  /** Eigene Einheiten (#748) neben den festen */
  units?: readonly string[];
  onDone: (notice: Notice, saved?: ArticleOption) => void;
}) {
  // Das Formular steht auch im Dialog über dem Rechnungseditor, feste IDs wären dort doppelt
  const router = useRouter();
  const save = useServerFn(saveArticle);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const initial = article ?? prefill;
  useFokusNachSperre(busy);
  const [rows, setRows] = useState<DiscountRow[]>(() =>
    (article?.discounts ?? []).map(({ contactId, discount, ...rest }) => ({ key: contactId, contactId, text: discountInput(discount), ...rest })),
  );
  const [open, setOpen] = useState(rows.length > 0);
  const [description, setDescription] = useState(initial?.description ?? "");
  const [priceText, setPriceText] = useState(initial?.unitPrice === undefined ? "" : formatDecimal(initial.unitPrice));
  const price = parseEuro(priceText);
  const { discounts, errors } = parseArticleDiscounts(rows, price);
  const check = useSubmitCheck<string>({
    description: description.trim() ? null : "Gib eine Bezeichnung ein.",
    price: price === null ? amountError("den Preis", 12_050) : null,
    ...errors,
  });

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError(null);
    if (Object.keys(errors).length) setOpen(true);
    if (!check.check() || price === null) return;
    setBusy(true);
    try {
      const values = articleValues(form, price);
      const { id } = await save({ data: { id: article?.id ?? null, article: values, discounts } });
      await router.invalidate();
      onDone({ tone: "ok", text: article ? "Artikel gespeichert." : "Artikel angelegt." }, { ...values, id });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const fields = (
    <fieldset className="fieldset-plain stack" disabled={busy}>
      <div className="form-row cols-2">
        <ArticleTextFields initial={initial} article={article} description={description} onDescription={setDescription} error={check.error("description")} />
        <Field label="Artikelnummer (optional)">
          {(control) => <input {...control} name="number" defaultValue={initial?.number ?? ""} maxLength={ITEM_NUMBER_MAX} />}
        </Field>
        <Field label="Einheit">
          {(control) => (
            <select {...control} name="unit" defaultValue={initial?.unit ?? "Std."}>
              {unitOptions(units, initial?.unit).map((u) => (
                <option key={u}>{u}</option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Preis (€)" error={check.error("price")}>
          {(control) => (
            <input
              {...control}
              name="unitPrice"
              inputMode="decimal"
              value={priceText}
              onChange={(e) => setPriceText(e.target.value)}
              placeholder="0,00"
              required
            />
          )}
        </Field>
        <Field label="Umsatzsteuer">
          {(control) => (
            <select {...control} name="taxRate" defaultValue={String(initial?.taxRate ?? 1900)}>
              {RATES.map(([rate, label]) => (
                <option key={rate} value={rate}>
                  {label}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Preis ist" hint="Passt das nicht zur Rechnung, rechnet Haben den Preis beim Einfügen um." style={{ gridColumn: "1 / -1" }}>
          {(control) => (
            <select {...control} name="priceMode" defaultValue={initial?.priceIncludesTax ? "brutto" : "netto"}>
              <option value="netto">netto, zuzüglich Umsatzsteuer</option>
              <option value="brutto">brutto, inklusive Umsatzsteuer</option>
            </select>
          )}
        </Field>
        <Field
          label="Kosten für § 35a EStG"
          hint="Arbeit, Maschinen und Fahrt kann ein Privatkunde als Handwerkerleistung oder haushaltsnahe Dienstleistung absetzen. Haben nennt ihren Anteil unter den Summen, wenn du ihn in der Rechnung einschaltest."
          style={{ gridColumn: "1 / -1" }}
        >
          {(control) => (
            <select {...control} name="arbeitskosten" defaultValue={initial?.arbeitskosten ? "ja" : "nein"}>
              {ARBEITSKOSTEN_OPTIONEN.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Interne Notiz (optional)" style={{ gridColumn: "1 / -1" }}>
          {(control) => <input {...control} name="note" defaultValue={article?.note ?? ""} maxLength={1000} />}
        </Field>
      </div>
      {customers && <ArticleDiscountFields rows={rows} onChange={setRows} customers={customers} error={check.error} offen={open} onOffen={setOpen} />}
      {error && (
        <div className="banner banner-danger" role="alert">
          {error}
        </div>
      )}
    </fieldset>
  );
  const buttons = (
    <>
      <button type="button" className="btn" onClick={() => onDone(null)}>
        Abbrechen
      </button>
      <button type="submit" className="btn btn-primary" disabled={busy}>
        {article ? "Speichern" : "Anlegen"}
      </button>
    </>
  );
  const name = article ? "Artikel bearbeiten" : "Neuer Artikel";

  if (inDialog) {
    return (
      <form ref={check.form} noValidate onSubmit={onSubmit} aria-label={name}>
        {fields}
        <div className="actions">{buttons}</div>
      </form>
    );
  }
  return (
    <form className="card" ref={check.form} noValidate onSubmit={onSubmit} aria-label={name}>
      <h2 style={{ margin: 0, fontSize: 16 }}>{name}</h2>
      {fields}
      <div className="actions">{buttons}</div>
    </form>
  );
}

/** Bezeichnung und Text der Position, dazu beides für Belege auf Englisch (#2150) */
function ArticleTextFields({
  initial,
  article,
  description,
  onDescription,
  error,
}: {
  initial: ArticlePrefill | Article | null | undefined;
  article: Article | null;
  description: string;
  onDescription: (value: string) => void;
  error: string | undefined;
}) {
  return (
    <>
      <Field label="Bezeichnung" error={error} hint="So steht die Position auf Rechnung und Angebot, in einer Zeile." style={{ gridColumn: "1 / -1" }}>
        {(control) => (
          <input
            {...control}
            name="description"
            value={description}
            onChange={(event) => onDescription(event.target.value)}
            maxLength={500}
            required
            autoFocus
          />
        )}
      </Field>
      <Field label="Text zur Position (optional)" hint="Mehrzeilig darunter, etwa Leistungsumfang oder Konditionen." style={{ gridColumn: "1 / -1" }}>
        {(control) => <FormattedTextarea {...control} name="detail" rows={3} defaultValue={initial?.detail ?? ""} maxLength={LINE_DETAIL_MAX} />}
      </Field>
      <Field label="Auf Englisch (optional)" hint="Bezeichnung in Rechnungen und Angeboten auf Englisch. Leer: die deutsche." style={{ gridColumn: "1 / -1" }}>
        {(control) => <input {...control} name="descriptionEn" lang="en" defaultValue={article?.descriptionEn ?? ""} maxLength={500} />}
      </Field>
      <Field label="Englischer Text (optional)" hint="Leer: der deutsche Text zur Position." style={{ gridColumn: "1 / -1" }}>
        {(control) => <FormattedTextarea {...control} name="detailEn" lang="en" rows={3} defaultValue={article?.detailEn ?? ""} maxLength={LINE_DETAIL_MAX} />}
      </Field>
    </>
  );
}
