import {
  AUFLADUNG,
  EINNAHME_KATEGORIEN,
  formatEuro,
  istDirekteinnahmeMitSteuersatz,
  istNichtSteuerbareDirekteinnahme,
  istSphaerenEinnahme,
  kalenderjahr,
  kategorieAnteil,
  kategorieArt,
  kategorieFehler,
  section4NeedsAncillary,
  type DirektKategorie,
  type KategorieAngabe,
} from "@haben/core";
import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import { DatumFeld } from "./DatumFeld.tsx";
import { Icon } from "./Icon.tsx";
import { Field } from "./Field.tsx";
import { CategoryCombobox } from "./CategoryCombobox.tsx";
import { EigenesKontoWahl, passendesKonto, type OwnAccountChoice } from "./EigenesKontoWahl.tsx";
import { gruppeVon, kategorieRang } from "./KategorieGruppen.ts";
import { Select } from "./Select.tsx";

/** Steuerangaben eines direkt gebuchten Bankumsatzes, bei § 4 mit Leistungstag */
export interface KategorieWahl extends KategorieAngabe {
  serviceDate?: string | null;
  fullPaymentAmount?: number | null;
  /** Eigenes Aufwandskonto der Ausgabe (#270) als ID, aufgelöst wird beim Anzeigen */
  ownAccountId?: string;
}

export function steuerfreieKategorieFehler(wahl: KategorieWahl | undefined, amount: number | null, buchungstag?: string) {
  const steuerfrei = wahl?.kategorie === "steuerfrei" ? wahl : null;
  const hilfsumsatzFehlt = steuerfrei && steuerfrei.ancillary == null && section4NeedsAncillary(steuerfrei.exemption);
  return {
    befreiung: steuerfrei && !hilfsumsatzFehlt ? kategorieFehler(steuerfrei, false) : null,
    leistungstag: !steuerfrei
      ? null
      : !steuerfrei.serviceDate
        ? "Gib das Leistungsdatum an."
        : buchungstag && steuerfrei.serviceDate > buchungstag
          ? "Die Leistung muss bei Zahlung bereits erbracht sein."
          : null,
    hilfsumsatz: hilfsumsatzFehlt ? "Gib an, ob ein Hilfsumsatz vorliegt." : null,
    vollzahlung:
      steuerfrei && amount !== null && amount > 0 && steuerfrei.fullPaymentAmount !== amount
        ? "Bestätige, dass die Leistung mit diesem Betrag vollständig bezahlt ist."
        : null,
  };
}

export interface KategorieOptionen {
  kategorien: { value: DirektKategorie; label: string; art: "einnahme" | "ausgabe" }[];
  /** Stand heute; ob am Tag der Zahlung, prüft der Server */
  kleinunternehmer: boolean;
  /** Eigene Aufwandskonten der Firma (#270); fehlt die Liste, bleibt es beim Konto der Kategorie */
  ownAccounts?: OwnAccountChoice[];
  gemeldeteMonate?: readonly string[];
  gemeldeteUstJahre?: readonly number[];
}

/**
 * Die aufgelöste Angabe zu einer Wahl (#270): Der Kern und die Buchungsvorschau brauchen Nummer und Name des eigenen
 * Kontos und bei steuerfreien Erlösen die Befreiung und den Leistungstag.
 */
export function kategorieAngabe(wahl: KategorieWahl, accounts: readonly OwnAccountChoice[]): KategorieAngabe & Pick<KategorieWahl, "serviceDate"> {
  const { kategorie, steuersatz, exemption, ancillary, serviceDate, ownAccountId } = wahl;
  if (kategorie === "steuerfrei") return { kategorie, steuersatz, exemption, ancillary, serviceDate };
  const konto = ownAccountId ? accounts.find((a) => a.id === ownAccountId && a.parentCategory === kategorie) : undefined;
  return konto
    ? {
        kategorie,
        steuersatz,
        ownAccount: { id: konto.id, account: konto.account, name: konto.name, parentCategory: konto.parentCategory },
      }
    : { kategorie, steuersatz };
}

// Erlöse und sonstige Erträge mit 19 % vorbelegt, als Kleinunternehmer ohne; nicht steuerbare Einnahme und Ausgaben immer ohne (#1131)
const steuersatzFuer = (options: KategorieOptionen, kategorie: DirektKategorie) =>
  istDirekteinnahmeMitSteuersatz(kategorie) && !options.kleinunternehmer ? 1900 : 0;

/** Vorbelegung nach Richtung: ein Eingang ist meist eine Einnahme, ein Ausgang eine Ausgabe */
export function kategorieWahlFuer(options: KategorieOptionen, amount: number): KategorieWahl {
  const kategorie = amount > 0 ? "erloese" : "sonstiges";
  return { kategorie, steuersatz: steuersatzFuer(options, kategorie) };
}

/**
 * Die Kategorien zur Auswahl: erst die Einnahmen, dann die Ausgaben in ihren Gruppen. Kleinunternehmer bekommen die sonstigen
 * betrieblichen Erträge nicht angeboten (#2347); eine schon gewählte bleibt sichtbar, den Tag der Zahlung prüft der Server.
 */
export function kategorieAngebot({ kategorien: alle, kleinunternehmer }: KategorieOptionen, gewaehlt?: string): { value: string; label: string }[] {
  const kategorien = alle.filter((k) => !(kleinunternehmer && k.value === "sonstigeErtraege" && gewaehlt !== k.value));
  const ausgaben = kategorien.filter((k) => k.art === "ausgabe").sort((a, b) => kategorieRang(a.value) - kategorieRang(b.value));
  return [...kategorien.filter((k) => k.art === "einnahme"), ...ausgaben];
}

/** Gruppe in der Auswahl: die Einnahmen für sich, die Ausgaben in ihren Gruppen */
const gruppeDirekt = (kategorie: string) => (kategorieArt(kategorie) === "einnahme" ? "Einnahmen" : gruppeVon(kategorie));

interface KategorieFelderProps {
  options: KategorieOptionen;
  value: KategorieWahl;
  /** Betrag mit Vorzeichen wie auf dem Konto, für die Aufteilung in Netto und Steuer; null ohne gültigen Betrag */
  amount: number | null;
  buchungstag?: string;
  befreiungFehler?: string;
  leistungsdatumFehler?: string;
  hilfsumsatzFehler?: string;
  vollzahlungFehler?: string;
  onChange: (wahl: KategorieWahl) => void;
}

export function KategorieFelder(props: KategorieFelderProps) {
  const { options, value, amount, onChange } = props;
  const einnahme = options.kategorien.find((k) => k.value === value.kategorie)?.art === "einnahme";
  const nichtSteuerbar = istNichtSteuerbareDirekteinnahme(value.kategorie);
  const steuerfrei = value.kategorie === "steuerfrei";
  const anteil = amount !== null && einnahme && value.steuersatz !== 0 ? kategorieAnteil(value, amount) : null;
  // Auswahl und Hinweis nach dem gewählten Satz, nicht nach dem Stand von heute: Ein gelernter Vorschlag (#295) kann aus
  // einem Monat mit anderem Kleinunternehmer-Stand stammen; gebucht wird, was hier steht (Stand am Tag der Zahlung prüft der Server)
  const ohneSteuer = value.kategorie === "erloese" && value.steuersatz === 0;
  const mitAuswahl = istDirekteinnahmeMitSteuersatz(value.kategorie) && !(options.kleinunternehmer && ohneSteuer);
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="form-row cols-2">
        <Field label="Kategorie">
          {(control) => (
            <CategoryCombobox
              {...control}
              categories={kategorieAngebot(options, value.kategorie)}
              gruppe={gruppeDirekt}
              sortieren={false}
              value={value.kategorie}
              onChoose={(wert) => {
                // Ein geleertes Feld lässt die bisherige Kategorie stehen: gebucht wird immer auf eine
                if (wert === "") return;
                const kategorie = wert as DirektKategorie;
                // Das eigene Aufwandskonto (#270) bleibt nur, wenn es zur neuen Kategorie passt; sonst still das Konto der
                // Kategorie, statt eine Angabe zu behalten, die der Server ablehnen würde
                const ownAccountId = passendesKonto(options.ownAccounts ?? [], kategorie, value.ownAccountId ?? "") || undefined;
                onChange({ kategorie, steuersatz: steuersatzFuer(options, kategorie), ownAccountId });
              }}
              required
            />
          )}
        </Field>
        {mitAuswahl && (
          <Field label="Steuersatz">
            {(control) => (
              <select {...control} value={value.steuersatz} onChange={(e) => onChange({ ...value, steuersatz: Number(e.target.value) })}>
                <option value={1900}>19 %</option>
                <option value={700}>7 %</option>
                {(options.kleinunternehmer || ohneSteuer) && <option value={0}>ohne (Kleinunternehmer)</option>}
              </select>
            )}
          </Field>
        )}
      </div>
      {steuerfrei && <SteuerfreieEinnahmeFelder {...props} />}
      {!einnahme && (
        <EigenesKontoWahl
          accounts={options.ownAccounts ?? []}
          category={value.kategorie}
          value={value.ownAccountId ?? ""}
          onChange={(id) => onChange({ ...value, ownAccountId: id || undefined })}
          style={{ maxWidth: 320 }}
        />
      )}
      <span className="small muted">
        {!einnahme ? (
          <>
            Gebucht brutto als Ausgabe, ohne Vorsteuer: Die gibt es nur mit Rechnung. Mit Rechnung den Beleg unter <Link to="/belege">Belege</Link> buchen.
          </>
        ) : istSphaerenEinnahme(value.kategorie) ? (
          `Gebucht als Einnahme ohne Umsatzsteuer, nicht in der Voranmeldung. ${EINNAHME_KATEGORIEN[value.kategorie].hint}`
        ) : nichtSteuerbar ? (
          "Gebucht als Einnahme ohne Umsatzsteuer, nicht in der Voranmeldung. Prüfe anhand der Abrechnung, ob die Gutschrift ohne Leistungsaustausch erfolgt."
        ) : steuerfrei ? (
          "Bankbuchung und EÜR folgen der Zahlung. Für Kennzahl 48 zählt der Tag der Leistung."
        ) : ohneSteuer ? (
          "Als Kleinunternehmer ohne Umsatzsteuer (§ 19 UStG)."
        ) : (
          `Bank an ${value.kategorie === "sonstigeErtraege" ? "Sonstige betriebliche Erträge" : "Erlöse"} und Umsatzsteuer, fällig mit der Zahlung, bei Ist- wie bei Soll-Versteuerung${
            anteil ? `: ${formatEuro(Math.abs(anteil.base))} netto, ${formatEuro(Math.abs(anteil.tax))} Umsatzsteuer` : ""
          }.`
        )}
      </span>
    </div>
  );
}

function LeistungszeitraumHinweis({ tag, options }: { tag: string; options: KategorieOptionen }) {
  const monat = options.gemeldeteMonate?.includes(tag.slice(0, 7));
  const jahr = options.gemeldeteUstJahre?.includes(kalenderjahr(tag));
  if (!monat && !jahr) return null;
  const meldung = monat && jahr ? "Voranmeldung und Jahreserklärung sind" : monat ? "Die Voranmeldung ist" : "Die Jahreserklärung ist";
  return (
    <div className="banner" role="status">
      <Icon name="alert" />
      <span>{meldung} für den Leistungszeitraum schon abgegeben. Prüfe, ob du eine Berichtigung einreichen musst.</span>
    </div>
  );
}

function SteuerfreieEinnahmeFelder(props: KategorieFelderProps) {
  const { options, value, buchungstag, befreiungFehler, leistungsdatumFehler, hilfsumsatzFehler, onChange } = props;
  const provision = value.exemption ?? { number: "", letter: null };
  const brauchtHilfsumsatz = section4NeedsAncillary(provision);
  const [datumUngueltig, setDatumUngueltig] = useState(false);
  return (
    <>
      <div className="form-row cols-2">
        <Field label="Befreiungsvorschrift (§ 4 Nr.)" error={befreiungFehler} hint="Zum Beispiel Nummer 14, Buchstabe a für Heilbehandlung.">
          {(control) => (
            <input
              {...control}
              value={provision.number}
              maxLength={3}
              required
              onChange={(event) => onChange({ ...value, exemption: { ...provision, number: event.target.value.trim().toLowerCase() }, ancillary: null })}
            />
          )}
        </Field>
        <Field label="Buchstabe (falls vorhanden)">
          {(control) => (
            <input
              {...control}
              value={provision.letter ?? ""}
              maxLength={1}
              onChange={(event) =>
                onChange({ ...value, exemption: { ...provision, letter: event.target.value.trim().toLowerCase() || null }, ancillary: null })
              }
            />
          )}
        </Field>
      </div>
      <div className="form-row cols-2">
        <Field label="Leistungsdatum" error={leistungsdatumFehler}>
          {(control) => (
            <DatumFeld
              {...control}
              max={buchungstag}
              value={value.serviceDate ?? ""}
              required
              onChange={(tag) => onChange({ ...value, serviceDate: tag || null })}
              onUngueltig={setDatumUngueltig}
            />
          )}
        </Field>
        {brauchtHilfsumsatz && (
          <Field label="Hilfsumsatz (§ 19 Abs. 2 UStG)" error={hilfsumsatzFehler}>
            {(control) => (
              <Select
                {...control}
                value={value.ancillary == null ? null : value.ancillary ? "ja" : "nein"}
                required
                onChange={(angabe) => onChange({ ...value, ancillary: angabe === "ja" })}
                options={[
                  { value: "nein", label: "Nein" },
                  { value: "ja", label: "Ja" },
                ]}
              />
            )}
          </Field>
        )}
      </div>
      {value.serviceDate && !datumUngueltig && <LeistungszeitraumHinweis tag={value.serviceDate} options={options} />}
      <Vollzahlung {...props} />
    </>
  );
}

function Vollzahlung({ amount, value, onChange, vollzahlungFehler }: KategorieFelderProps) {
  const vollzahlungHinweisId = useId();
  return (
    <div className="checkbox-hinted">
      <label className="checkbox">
        <input
          type="checkbox"
          aria-describedby={vollzahlungHinweisId}
          aria-invalid={vollzahlungFehler ? true : undefined}
          checked={amount !== null && amount > 0 && value.fullPaymentAmount === amount}
          onChange={(event) => onChange({ ...value, fullPaymentAmount: event.target.checked && amount !== null && amount > 0 ? amount : null })}
        />
        Mit diesem Betrag vollständig bezahlt
      </label>
      <span id={vollzahlungHinweisId} className={vollzahlungFehler ? "field-error" : "field-hint"}>
        {vollzahlungFehler ?? "An- und Teilzahlungen erfasst du über die Rechnung."}
      </span>
    </div>
  );
}

/**
 * Wahl einer Aufladung (#1356): Eine Aufladung ist eine Ausgabe ohne Steuersatz. Steht aus einem gelernten Vorschlag
 * (#295) noch eine Einnahme oder ein Steuersatz in der Wahl, gilt „Sonstiger Aufwand“ ohne Satz — Anzeige und Buchung
 * lesen beide hier.
 */
export function aufladungWahl(wahl: KategorieWahl): KategorieWahl {
  // Ohne ownAccountId: Eine Aufladung trägt kein eigenes Aufwandskonto (#270), ein geleertes Feld bleibt geleert
  return { kategorie: kategorieArt(wahl.kategorie) === "ausgabe" ? wahl.kategorie : "sonstiges", steuersatz: 0 };
}

/** Eintrag im Zuordnungsdialog, direkt neben „Kategorie“ (#1356) */
export const AUFLADUNG_OPTION = { value: "aufladung", label: AUFLADUNG.text } as const;

/** Hinweis unter den Feldern einer Aufladung: warum kein Steuersatz und wann die Vorsteuer entsteht (#1356) */
const AUFLADUNG_HINWEIS =
  "Gebucht als Aufwand im Monat der Zahlung (§ 11 Abs. 2 EStG). Die Aufladung selbst trägt keine Umsatzsteuer (§ 3 Abs. 15 UStG, Mehrzweck-Gutschein); die Vorsteuer entsteht erst mit der Rechnung über die Leistung (§ 15 Abs. 1 Satz 1 Nr. 1 Satz 2 UStG).";

/**
 * Felder einer Aufladung eines Guthabens (#1356): dieselbe Kategorie wie bei „Direkt buchen“, aber nur Ausgaben. Einen
 * Steuersatz gibt es hier nicht: Die Aufladung selbst unterliegt nicht der Umsatzsteuer (§ 3 Abs. 15 UStG), die Vorsteuer
 * entsteht erst mit der Rechnung über die Leistung (§ 15 Abs. 1 Satz 1 Nr. 1 Satz 2 UStG).
 */
export function AufladungFelder({
  options,
  value,
  amount,
  onChange,
}: {
  options: KategorieOptionen;
  value: KategorieWahl;
  amount: number | null;
  onChange: (wahl: KategorieWahl) => void;
}) {
  // Ohne eigene Aufwandskonten: Eine Aufladung bucht auf das Konto ihrer Kategorie, der Server lehnt ein Konto ab (#270)
  const ausgaben = { ...options, kategorien: options.kategorien.filter((k) => k.art === "ausgabe"), ownAccounts: [] };
  return (
    <>
      <KategorieFelder options={ausgaben} value={aufladungWahl(value)} amount={amount} onChange={onChange} />
      <span className="small muted">{AUFLADUNG_HINWEIS}</span>
    </>
  );
}

/**
 * Felder einer Direktbuchung auf eine Kategorie (#1356): dieselben Felder für „Kategorie“ und „Aufladung“, nur die
 * Aufladung ohne Steuersatz. Eine Stelle, damit Dialog und Buchung dieselbe Wahl lesen.
 */
export function DirektKategorieFelder({ kind, ...felder }: Parameters<typeof KategorieFelder>[0] & { kind: "kategorie" | "aufladung" }) {
  return kind === "aufladung" ? <AufladungFelder {...felder} /> : <KategorieFelder {...felder} />;
}
