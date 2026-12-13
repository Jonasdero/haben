import { currentYear } from "@haben/core";
import { useState } from "react";
import { useSubmitCheck } from "../lib/use-submit-check.ts";
import { Link } from "@tanstack/react-router";
import { Field } from "./Field.tsx";

type Partners = readonly { number: number; name: string }[];

/**
 * Gesellschafterwahl in den Bankformularen, die genau eine Person für die Buchung brauchen. `feldregeln` wie bei
 * `useSubmitCheck`: `check` prüft dann auch die Regeln an den übrigen Feldern des Formulars.
 */
export function useGbrPartnerFeld(partners: Partners | null | undefined, optionen: { feldregeln?: boolean } = {}) {
  const [partnerNumber, setPartnerNumber] = useState<number>();
  const { form, check, error } = useSubmitCheck({ partner: partners && !partnerNumber ? "Wähle einen Gesellschafter." : null }, optionen);
  return {
    form,
    check,
    partnerNumber: partners ? partnerNumber : undefined,
    feld: partners && <GbrPartnerSelect partners={partners} value={partnerNumber} onChange={setPartnerNumber} error={error("partner")} />,
  };
}

export function GbrPartnerSelect({
  partners,
  ariaLabel,
  value,
  onChange,
  error,
}: {
  partners: Partners;
  ariaLabel?: string;
  value?: number;
  onChange?: (number: number | undefined) => void;
  error?: string;
}) {
  return (
    <Field
      label="Gesellschafter"
      error={error}
      hint={
        partners.length === 0 && (
          <Link to="/jahreserklaerung/$jahr" params={{ jahr: String(currentYear()) }} hash="feststellung">
            Gesellschafter unter Feststellung erfassen
          </Link>
        )
      }
    >
      {(control) => (
        <select
          {...control}
          aria-label={ariaLabel}
          name="partnerNumber"
          value={onChange ? (value ?? "") : undefined}
          required
          onChange={onChange && ((e) => onChange(Number(e.target.value) || undefined))}
        >
          <option value="">Bitte wählen</option>
          {partners.map((p) => (
            <option key={p.number} value={p.number}>
              {p.number} · {p.name}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}
