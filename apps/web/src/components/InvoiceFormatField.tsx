import type { CSSProperties } from "react";
import { FORMAT_OPTIONEN, type InvoiceFormat } from "../lib/invoice.ts";
import { Field } from "./Field.tsx";
import { FORMAT_HINT } from "./InvoiceEditorHinweise.tsx";
import { Select } from "./Select.tsx";

/** Format der E-Rechnung, in der Rechnung und in der Vorlage einer wiederkehrenden Rechnung gleich */
export function InvoiceFormatField({ value, onChange, style }: { value: InvoiceFormat; onChange: (format: InvoiceFormat) => void; style?: CSSProperties }) {
  return (
    <Field label="E-Rechnungsformat" hint={FORMAT_HINT} style={style}>
      {(control) => <Select {...control} name="format" value={value} options={FORMAT_OPTIONEN} onChange={(format) => onChange(format as InvoiceFormat)} />}
    </Field>
  );
}
