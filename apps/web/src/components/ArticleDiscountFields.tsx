import { useId, useRef } from "react";
import { type Discount, parseDiscount } from "@haben/core";
import type { FieldErrors } from "../lib/use-submit-check.ts";
import { Accordion } from "./Accordion.tsx";
import { ContactCombobox, type ContactChoice } from "./ContactCombobox.tsx";
import { Field } from "./Field.tsx";
import { Icon } from "./Icon.tsx";
import { EinklappAbschnitt, type Aufklappen } from "./firma/EinklappAbschnitt.tsx";

export interface DiscountRow {
  key: string;
  contactId: string;
  text: string;
  inactiveName?: string;
}

export function parseArticleDiscounts(rows: DiscountRow[], price: number | null) {
  const seen = new Set<string>();
  const errors: FieldErrors<string> = {};
  const discounts: { contactId: string; discount: Discount }[] = [];
  for (const { key, contactId, text } of rows) {
    if (!contactId) errors[`kunde-${key}`] = "Wähle einen Kunden.";
    else if (seen.has(contactId)) errors[`kunde-${key}`] = "Wähle jeden Kunden nur einmal.";
    seen.add(contactId);
    const discount = parseDiscount(text);
    if (!discount || discount === "ungültig") errors[`rabatt-${key}`] = "Gib einen Prozentsatz bis 100 % oder einen positiven Betrag ein.";
    else if (discount.kind === "betrag" && price !== null && discount.value > price) errors[`rabatt-${key}`] = "Der Rabatt ist höher als der Einzelpreis.";
    else discounts.push({ contactId, discount });
  }
  return { discounts, errors };
}

export function ArticleDiscountFields({
  rows,
  onChange,
  customers,
  error,
  ...section
}: Aufklappen & {
  rows: DiscountRow[];
  onChange: (rows: DiscountRow[]) => void;
  customers: ContactChoice[];
  error: (key: string) => string | undefined;
}) {
  const nextKey = useRef(0);
  const id = useId();
  const add = useRef<HTMLButtonElement>(null);
  const update = (key: string, patch: Partial<DiscountRow>) => onChange(rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  function append() {
    const key = `neu-${nextKey.current++}`;
    onChange([...rows, { key, contactId: "", text: "" }]);
    requestAnimationFrame(() => document.getElementById(`${id}-${key}`)?.focus());
  }
  return (
    <Accordion inKarte>
      <EinklappAbschnitt id={id} titel="Rabatte je Kunde" kurz={rows.length === 1 ? "1 Rabatt" : `${rows.length} Rabatte`} {...section}>
        <div className="stack artikelrabatte" style={{ gap: 12 }}>
          <p className="small muted" style={{ margin: 0 }}>
            Gib einen Prozentsatz oder einen Betrag je Einheit ein. Für den Betrag gilt die Preisart des Artikels.
          </p>
          {rows.map((row, i) => (
            <div className="form-row" key={row.key} style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              <Field id={`${id}-${row.key}`} label={`Kunde ${i + 1}`} error={error(`kunde-${row.key}`)} style={{ flex: "2 1 220px" }}>
                {(control) =>
                  row.inactiveName ? (
                    <input {...control} readOnly value={`${row.inactiveName} (inaktiv)`} />
                  ) : (
                    <ContactCombobox
                      {...control}
                      rolle="kunde"
                      contacts={customers}
                      contactId={row.contactId}
                      placeholder="Kunden wählen"
                      onChoose={(contactId) => update(row.key, { contactId })}
                    />
                  )
                }
              </Field>
              <Field label={`Rabatt ${i + 1}`} error={error(`rabatt-${row.key}`)} style={{ flex: "1 1 130px" }}>
                {(control) => (
                  <input
                    {...control}
                    value={row.text}
                    readOnly={!!row.inactiveName}
                    placeholder="10 % oder 5,00"
                    onChange={(e) => update(row.key, { text: e.target.value })}
                  />
                )}
              </Field>
              <button
                type="button"
                className="btn btn-ghost btn-icon btn-danger"
                style={{ marginTop: 28 }}
                aria-label={`Rabatt ${i + 1} entfernen`}
                onClick={() => {
                  onChange(rows.filter((r) => r.key !== row.key));
                  requestAnimationFrame(() => add.current?.focus());
                }}
              >
                <Icon name="trash" size={16} />
              </button>
            </div>
          ))}
          <div>
            <button type="button" ref={add} className="btn" onClick={append}>
              <Icon name="plus" size={16} /> Rabatt hinzufügen
            </button>
          </div>
        </div>
      </EinklappAbschnitt>
    </Accordion>
  );
}
