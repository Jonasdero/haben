import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type CSSProperties, useState } from "react";
import {
  customFooterRows,
  DEFAULT_FOOTER_COLUMNS,
  FOOTER_PLACEHOLDER_SPECS,
  FOOTER_PLACEHOLDERS,
  footerIssues,
  isKapitalgesellschaft,
  lacksNameAddition,
  LEGAL_PLACEHOLDERS,
  legalAsColumn,
  legalFooterIssues,
  legalInFooter,
  legalInfo,
  legalStellen,
  pickPlaceholders,
  MAX_FOOTER_COLUMNS,
  MAX_FOOTER_TEXT,
  MIN_FOOTER_COLUMNS,
  type FooterAlign,
  type FooterLine,
  type FooterValues,
  type LegalInfoSource,
  type LegalPosition,
  type LetterheadDesign,
  type PflichtangabenStelle,
} from "@haben/core";
import { placeholderGroups } from "../lib/placeholders.ts";
import { useAction } from "../lib/use-action.ts";
import { useFokusNachSperre } from "../lib/use-fokus-nach-sperre.ts";
import { saveLetterheadDesign } from "../server/functions/logo.ts";
import { useMarkenprofil } from "./markenprofil-kontext.ts";
import { Segmented } from "./Segmented.tsx";
import { FooterAlignField, FooterAlignValuesField, LegalPositionField } from "./FooterLayoutFields.tsx";
import { FormattedRuns } from "./FormattedText.tsx";
import { FormattedTextarea } from "./FormattedTextarea.tsx";
import { layoutHint, type LayoutHints } from "./LayoutHint.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";
import { PlaceholderField } from "./PlaceholderField.tsx";
import { useSheet } from "./OptionSheet.tsx";

const COUNT_OPTIONS = Array.from({ length: MAX_FOOTER_COLUMNS - MIN_FOOTER_COLUMNS + 1 }, (_, i) => {
  const count = String(MIN_FOOTER_COLUMNS + i);
  return { value: count, label: count, name: `${count} Spalten` };
});

/**
 * Automatische Fußzeile, Registerangaben je Angabe und Werte der Platzhalter, wie Haben sie setzt (getFooterPreview),
 * mit der abweichenden Postanschrift (#923)
 */
export interface FooterPreview {
  automatic: string[][];
  legal: string[];
  values: FooterValues;
}

/** Werte der Platzhalter wie auf dem Blatt: IBAN in Vierergruppen (formatIban in packages/dokumente) */
const previewValues = (values: FooterValues): FooterValues => ({ ...values, iban: values.iban.replace(/\s+/g, "").replace(/(.{4})(?=.)/g, "$1 ") });

/** Die Vorschau zeigt die Rechnung; ihr Layout bestimmt die Stelle. Ein eigenes Layout setzt sie selbst, gezeigt wie gewählt */
const previewStelle = (design: LetterheadDesign, stellen: readonly PflichtangabenStelle[], position: LegalPosition): PflichtangabenStelle =>
  design.layouts.rechnung.kind === "eingebaut" ? (stellen[0] ?? "spalte") : position === "spalte" ? "spalte" : "zeile";

const plain = (lines: readonly string[]): FooterLine[] => lines.map((text) => ({ runs: [{ text, bold: false, italic: false, underline: false }] }));

/**
 * Fußzeile der Belege: automatisch aus den Firmendaten oder eigene Spalten mit Platzhaltern, die Spalten oben oder unten
 * bündig (#2046); bei GmbH und UG dazu die Stelle der Registerangaben (#1651). Die Vorschau zeigt sie, wie sie auf der
 * Rechnung stehen.
 */
export function FooterCard({
  design,
  seller,
  hidden,
  preview,
  hints,
}: {
  design: LetterheadDesign;
  seller: LegalInfoSource;
  hidden: boolean;
  preview: FooterPreview;
  hints?: LayoutHints | undefined;
}) {
  const save = useServerFn(saveLetterheadDesign);
  const profil = useMarkenprofil();
  const router = useRouter();
  const { busy, notice, run } = useAction();
  useFokusNachSperre(busy);
  const { own, setOwn, shown, edit, setCount, position, setPosition, align, setAlign, alignValues, setAlignValues } = useFooterDraft(design);
  const kapitalgesellschaft = isKapitalgesellschaft(seller.rechtsform);
  // Registerangaben hat heute jede Rechtsform außer dem Einzelunternehmen (legalInfo); nur dann gibt es ihre Einstellung
  const info = legalInfo(seller);
  const withPosition = { ...design, legalPosition: position };
  const issues = own
    ? [...footerIssues(shown), ...legalFooterIssues(shown, { kapitalgesellschaft, soleTrader: info?.soleTrader, legalAsColumn: legalAsColumn(withPosition) })]
    : [];
  const inFooter = own && legalInFooter(shown, info);
  const values = previewValues(preview.values);
  const noBank = own && !shown.some((text) => text.includes("{iban}"));
  const noAddition = own && lacksNameAddition(shown, values);
  const stellen = legalStellen(withPosition);

  const onSave = () =>
    run(async () => {
      // Ausgeschaltet bleiben die Spalten gespeichert und kommen beim Einschalten wieder
      await save({
        data: {
          footerCustom: own,
          footerAlign: align,
          ...(own ? { footerColumns: shown, footerAlignValues: alignValues } : {}),
          ...(info ? { legalPosition: position } : {}),
          profil,
        },
      });
      // Erst mit dem neuen Stand melden: Ohne sync lädt der Router im Hintergrund nach, und dieser Stand überschriebe
      // danach, was jemand gleich nach der Meldung ändert
      await router.invalidate({ sync: true });
    }, "Fußzeile gespeichert. Sie gilt für alle Belege, die ab jetzt festgeschrieben werden.");

  return (
    <section className="card design-card" aria-labelledby="footer-heading">
      <h2 id="footer-heading">Fußzeile</h2>
      <OwnFooterToggle hidden={hidden} own={own} onChange={setOwn} withLegal={Boolean(info)} />
      {own && (
        <>
          <OwnFooterColumns
            shown={shown}
            onCount={setCount}
            edit={edit}
            values={values}
            withLegal={Boolean(info)}
            alignValues={alignValues}
            onAlignValues={setAlignValues}
            alignmentHint={layoutHint(hints, "footerAlignValues")}
          />
          <FooterIssues issues={issues} noBank={noBank} noAddition={noAddition} />
        </>
      )}
      <FooterAlignField align={align} onChange={setAlign} stellen={stellen} hint={layoutHint(hints, "footerAlign")} />
      {info && (
        <LegalPositionField
          position={position}
          onChange={setPosition}
          stellen={stellen}
          inFooter={inFooter}
          own={own}
          hint={layoutHint(hints, "legalPosition")}
        />
      )}
      <div>
        <h3>So steht sie auf dem Blatt</h3>
        <FooterSheetPreview
          columns={own ? customFooterRows(shown, values, { alignValues }) : preview.automatic.map(plain)}
          legal={info && !inFooter ? preview.legal : []}
          stelle={previewStelle(design, stellen, position)}
          align={align}
        />
      </div>
      <div className="actions">
        <button type="button" className="btn" disabled={busy || issues.length > 0} onClick={() => void onSave()}>
          Fußzeile speichern
        </button>
      </div>
      <NoticeBanner notice={notice} />
    </section>
  );
}

/** Stand der Karte; ein neuer Stand vom Server wird übernommen, ohne die Karte zu ersetzen, sonst verschwände die Meldung „gespeichert“ mit ihr */
function useFooterDraft(design: LetterheadDesign) {
  const columns = design.footerColumns;
  const [own, setOwn] = useState(design.footerCustom);
  const [texts, setTexts] = useState<string[]>(columns ?? [...DEFAULT_FOOTER_COLUMNS]);
  const [count, setCount] = useState((columns ?? DEFAULT_FOOTER_COLUMNS).length);
  const [position, setPosition] = useState(design.legalPosition);
  const [align, setAlign] = useState(design.footerAlign);
  const [alignValues, setAlignValues] = useState(design.footerAlignValues);
  const loaded = JSON.stringify([columns, design.footerCustom, design.legalPosition, design.footerAlign, design.footerAlignValues]);
  const [seen, setSeen] = useState(loaded);
  if (loaded !== seen) {
    setSeen(loaded);
    setOwn(design.footerCustom);
    setTexts(columns ?? [...DEFAULT_FOOTER_COLUMNS]);
    setCount((columns ?? DEFAULT_FOOTER_COLUMNS).length);
    setPosition(design.legalPosition);
    setAlign(design.footerAlign);
    setAlignValues(design.footerAlignValues);
  }
  // Weniger Spalten behalten den Text der übrigen: Wer zurückschaltet, verliert nichts
  const shown = Array.from({ length: count }, (_, i) => texts[i] ?? "");
  const edit = (index: number, text: string) =>
    setTexts(Array.from({ length: Math.max(texts.length, index + 1) }, (_, i) => (i === index ? text : (texts[i] ?? ""))));
  return { own, setOwn, shown, edit, setCount, position, setPosition, align, setAlign, alignValues, setAlignValues };
}

/** Hinweis, wenn das Briefpapier den Fuß trägt, und der Schalter für die eigene Fußzeile */
function OwnFooterToggle({ hidden, own, onChange, withLegal }: { hidden: boolean; own: boolean; onChange: (own: boolean) => void; withLegal: boolean }) {
  return (
    <>
      {hidden && (
        <div className="banner banner-info" role="status">
          Ausgeschaltet: Die Fußzeile steht auf dem Briefpapier. Was du hier einstellst, gilt erst wieder, wenn du das unter „Briefpapier“ änderst.
        </div>
      )}
      <div className="checkbox-hinted">
        <label className="checkbox">
          <input type="checkbox" checked={own} onChange={(event) => onChange(event.target.checked)} aria-describedby={own ? undefined : "footer-own-hint"} />
          Eigene Fußzeile
        </label>
        <div id="footer-own-hint" className="field-hint" aria-live="polite">
          {!own &&
            `Haben setzt die Fußzeile aus den Firmendaten zusammen: Kontakt, Bank, Steuernummern${withLegal ? " und die Registerangaben der Gesellschaft" : ""}.`}
        </div>
      </div>
    </>
  );
}

/** Anzahl und Text der eigenen Spalten; jede Spalte hat ihre Platzhalter am Feld, mit den Werten aus den Firmendaten */
function OwnFooterColumns({
  shown,
  onCount,
  edit,
  values,
  withLegal,
  alignValues,
  onAlignValues,
  alignmentHint,
}: {
  shown: string[];
  onCount: (count: number) => void;
  edit: (index: number, text: string) => void;
  values: FooterValues;
  withLegal: boolean;
  alignValues: boolean;
  onAlignValues: (align: boolean) => void;
  alignmentHint: ReturnType<typeof layoutHint>;
}) {
  const count = shown.length;
  const phone = useSheet();
  const keys = withLegal ? FOOTER_PLACEHOLDERS : FOOTER_PLACEHOLDERS.filter((name) => !(LEGAL_PLACEHOLDERS as readonly string[]).includes(name));
  const placeholders = placeholderGroups(pickPlaceholders(FOOTER_PLACEHOLDER_SPECS, keys), values);
  return (
    <>
      <div>
        <h3>Anzahl Spalten</h3>
        <Segmented label="Anzahl der Spalten" options={COUNT_OPTIONS} value={String(count)} onChange={(value) => onCount(Number(value))} />
      </div>
      <FooterAlignValuesField checked={alignValues} onChange={onAlignValues} hint={alignmentHint} />
      <div className="footer-columns" style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}>
        {shown.map((text, index) => (
          // Unbekannte Platzhalter meldet die Karte schon als Fehler (FooterIssues); der Hinweis am Feld wäre doppelt
          <PlaceholderField
            key={index}
            label={`Spalte ${index + 1}`}
            placeholders={placeholders}
            // Ab drei Spalten und am Handy passt neben „Spalte n“ nur „{ }“
            compact={count >= 3 || phone}
            value={text}
            describedBy={alignValues ? "footer-value-hint" : undefined}
            warnUnknown={false}
          >
            {(control) => (
              <FormattedTextarea
                {...control}
                className="mono autogrow"
                rows={5}
                maxLength={MAX_FOOTER_TEXT}
                value={text}
                onChange={(event) => edit(index, event.target.value)}
              />
            )}
          </PlaceholderField>
        ))}
      </div>
    </>
  );
}

/** Warum sich die Fußzeile nicht speichern lässt, und die Hinweise ohne Bankverbindung und ohne Namenszusatz (#1361) */
function FooterIssues({ issues, noBank, noAddition }: { issues: readonly string[]; noBank: boolean; noAddition: boolean }) {
  return (
    <>
      {issues.map((issue) => (
        <div key={issue} className="banner banner-danger" role="alert">
          {issue}
        </div>
      ))}
      {noBank && (
        <div className="banner banner-warn" role="status">
          Ohne {"{iban}"} steht die Bankverbindung nicht auf dem Blatt.
        </div>
      )}
      {noAddition && (
        <div className="banner banner-warn" role="status">
          Ohne {"{namenszusatz}"} fehlt der Namenszusatz aus den Firmendaten in der Fußzeile.
        </div>
      )}
    </>
  );
}

/** Spalten des Fußes und die Registerangaben an ihrer Stelle: als weitere Spalte, als Zeile darunter oder untereinander in der Randspalte */
function FooterSheetPreview({ columns, legal, stelle, align }: { columns: FooterLine[][]; legal: string[]; stelle: PflichtangabenStelle; align: FooterAlign }) {
  const asColumn = legal.length > 0 && stelle !== "zeile";
  const all = asColumn ? [...columns, plain(legal)] : columns;
  return (
    <div className="footer-preview" data-stelle={stelle} data-align={align}>
      <div className="footer-columns" style={{ "--footer-preview-columns": all.length } as CSSProperties}>
        {all.map((lines, index) => (
          <FooterPreviewColumn key={index} lines={lines} />
        ))}
      </div>
      {legal.length > 0 && stelle === "zeile" && <p className="footer-preview-legal">{legal.join(" · ")}</p>}
    </div>
  );
}

function FooterPreviewColumn({ lines }: { lines: FooterLine[] }) {
  return (
    <div className={lines.some((line) => line.label) ? "footer-preview-aligned" : undefined}>
      {lines.map(({ label, runs }, index) => (
        <div key={index} className={label ? "footer-preview-value-row" : undefined}>
          {label && (
            <span>
              <FormattedRuns runs={label} />
            </span>
          )}
          <span>
            <FormattedRuns runs={runs} />
          </span>
        </div>
      ))}
    </div>
  );
}
