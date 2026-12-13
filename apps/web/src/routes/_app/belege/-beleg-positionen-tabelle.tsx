import { isCustomRate, MAX_BELEG_POSITIONEN, PRIVATENTNAHME } from "@haben/core";
import { type ReactNode, useCallback, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import { CategoryCombobox } from "../../../components/CategoryCombobox.tsx";
import { Field } from "../../../components/Field.tsx";
import { FundMarke } from "../../../components/Fundstellen.tsx";
import { Icon } from "../../../components/Icon.tsx";
import { ausWahl, gruppeMitKonten, kategorienMitKonten, wahlWert } from "../../../components/KategorieMitKonten.ts";
import { LineHandle } from "../../../components/LineHandle.tsx";
import { LineHeader } from "../../../components/LineHeader.tsx";
import { Segmented } from "../../../components/Segmented.tsx";
import { TaxRateField } from "../../../components/TaxRateField.tsx";
import { taxRateDate } from "../../../lib/tax-rate-field.ts";
import { SortableBlock, SortableList, useSortableList } from "../../../lib/use-sortable-list.tsx";
import { useWidthStep } from "../../../lib/use-width-step.ts";
import { AnlageFelder } from "./-beleg-anlage.tsx";
import { BelegSummen } from "./-beleg-summen.tsx";
import { type Basis, istAnteil, type PositionState } from "./-beleg-positionen.ts";
import { entfernenUndFokus, PositionAktionen, positionHinzufuegen } from "./-beleg-positionen-aktionen.tsx";
import { AnteilZeile, PrivatVorschlag, vorgabe } from "./-beleg-davon-privat.tsx";
import { FlaecheZeile } from "./-beleg-flaeche-zeile.tsx";
import type { Detail } from "./-beleg-vorschau.tsx";
import type { DocumentFormState } from "./-beleg-zustand.ts";
import { KategorieHinweis } from "./-beleg-kategorie-hinweis.tsx";
import {
  istHandy,
  PositionBlatt,
  PositionBlattKontext,
  type PositionBlattSteuerung,
  PositionKnopf,
  useHandy,
  usePositionBlatt,
} from "./-beleg-positionen-handy.tsx";
import { betragKopf, betragName, KostenstelleZelle, ohneKostenstelle, positionsNummern, verschobenAnsage } from "./-beleg-positionen-zellen.tsx";

/*
 * Karte „Positionen“ (#1975, #355): je Position eine Linie mit Griff, Nummer, ⋯ und Mülleimer, darunter Kategorie,
 * Beschreibung, Betrag und Satz mit ihrem Namen darüber, darunter die Summen gegen den Beleg. Ein Privatanteil steht als
 * Zeile unter seiner Position und wandert mit ihr. Verschieben am Griff oder über dessen Menü.
 * Am Handy ist jede Position ein Knopf, ihre Felder stehen im Blatt (-beleg-positionen-handy.tsx).
 */

const BASEN: { value: Basis; label: string; name: string }[] = [
  { value: "brutto", label: "Brutto", name: "Beträge brutto" },
  { value: "netto", label: "Netto", name: "Beträge netto" },
];

export function Positionen({ f, data }: { f: DocumentFormState; data: Detail }) {
  const { fieldsDisabled, reverseCharge, basis, chooseBasis, category, readOnly } = f;
  const anzahlPositionen = f.positionen.filter((p) => !istAnteil(p)).length;
  // Am Handy die Position, deren Blatt offen ist
  const [offen, setOffen] = useState<number | null>(null);
  const blatt = useMemo<PositionBlattSteuerung>(
    () => ({
      zeigen: (key) => {
        if (istHandy()) flushSync(() => setOffen(key));
      },
      schliessen: () => setOffen(null),
    }),
    [],
  );
  return (
    // Der Schalter steht im legend; der Name der Gruppe bleibt trotzdem „Positionen“ (aria-labelledby)
    <fieldset className="card positionen-karte" disabled={fieldsDisabled} aria-labelledby="positionen-titel">
      <legend className="card-legend">
        <span id="positionen-titel">Positionen</span>
        {/* Bei § 13b und Erwerb zahlt man netto, dann gibt es nichts umzuschalten */}
        {!reverseCharge && !readOnly && (
          <span className="positionen-basis">
            <span className="small muted" aria-hidden="true">
              Beträge
            </span>
            <Segmented label="Beträge der Positionen" options={BASEN} value={basis} onChange={chooseBasis} disabled={fieldsDisabled} />
          </span>
        )}
      </legend>
      <KategorieHinweis f={f} data={data} />
      {f.locked && !data.cancellation && data.cancellationIssues.length === 0 && (
        // Ein gebuchter Beleg ist gesperrt; statt die Felder stillschweigend zu sperren, sagt die Seite warum (#1112). Nur, wenn
        // er sich stornieren lässt: Bei einem Anlagegut oder einem übernommenen Beleg nennt die Seite den Grund
        <p className="small muted">Gebucht: Positionen ändern geht vor dem Buchen. Ein gebuchter Beleg lässt sich stornieren und die Kopie danach ändern.</p>
      )}
      {/* Der Knopf steht in der Liste, nach einer Linie über ihm, die die letzte Position abschließt (#355) */}
      <PositionBlattKontext.Provider value={blatt}>
        <PositionsListe f={f} data={data} offen={offen} oeffnen={setOffen}>
          {!readOnly && (
            <div className="actions positionen-aktionen">
              {/* Bei der Höchstzahl steht die Grenze an der Stelle des Knopfs (DESIGN.md, Gesperrte Knöpfe) */}
              {anzahlPositionen < MAX_BELEG_POSITIONEN ? (
                <button
                  type="button"
                  className="btn positionen-neu"
                  onClick={() => positionHinzufuegen(f, blatt)}
                  aria-describedby={nurEineKategorie(f) ? "nur-eine-kategorie" : undefined}
                >
                  <Icon name="plus" size={16} />
                  Position hinzufügen
                </button>
              ) : (
                <p id="positionen-grenze" className="small muted" style={{ margin: 0 }}>
                  Höchstens {MAX_BELEG_POSITIONEN} Positionen.
                </p>
              )}
              <span className="small muted">
                {nurEineKategorie(f) && (
                  <span id="nur-eine-kategorie">Mit {nurEineKategorie(f)} bucht Haben alle Positionen auf eine Kategorie. Mehrere gehen noch nicht. </span>
                )}
                Gutschriften gibst du mit Minus ein.
              </span>
            </div>
          )}
        </PositionsListe>
        {category === "anlage" && <AnlageFelder f={f} data={data} />}
        <BelegSummen f={f} data={data} blatt={blatt} />
      </PositionBlattKontext.Provider>
    </fieldset>
  );
}

/** Innergemeinschaftlicher Erwerb und Fremdwährung buchen mit einer Kategorie (splitBookingIssues); null, wenn mehrere gehen */
const nurEineKategorie = (f: DocumentFormState): string | null =>
  f.reverseCharge === "ig_erwerb" ? "innergemeinschaftlichem Erwerb" : f.foreign ? "Fremdwährung" : null;

/** Ein Privatanteil gehört zum Block der Position davor */
const anteilFolgt = (list: PositionState[], i: number) => istAnteil(list[i]!);

function PositionsListe({
  f,
  data,
  offen,
  oeffnen,
  children,
}: {
  f: DocumentFormState;
  data: Detail;
  offen: number | null;
  oeffnen: (key: number | null) => void;
  children: ReactNode;
}) {
  const { positionen, setPositionen, setDirty } = f;
  const list = useSortableList({
    items: positionen,
    keyOf: (p) => p.key,
    setItems: (update) => {
      setPositionen(update);
      setDirty(true);
    },
    continuesBlock: anteilFolgt,
    ansageNach: verschobenAnsage,
  });
  const handy = useHandy();
  const nummern = positionsNummern(positionen);
  // Am Handy öffnet eine Position ihr Blatt, solange sich etwas ändern lässt; gebucht und während der Auslesung nur die Übersicht
  const bearbeitbar = !f.readOnly && !f.running;
  // Verschieben erst ab zwei Positionen; ein Anteil zählt nicht mit
  const mitGriff = list.blocks.length > 1 && !f.readOnly && (!handy || bearbeitbar);
  // Spalte Kostenstelle nur, wenn die Firma welche angelegt hat oder eine Position noch eine archivierte trägt (#313)
  const mitKost = data.kostenstellen.some((k) => !k.archivedAt) || positionen.some((p) => p.kost1Id || p.kost2Id);
  if (handy) {
    const start = offen === null ? -1 : positionen.findIndex((p) => p.key === offen && !istAnteil(p));
    const block = start < 0 ? null : list.blocks.find((b) => b.start === start);
    return (
      <>
        <div className={["positionen positionen-handy", mitGriff && "mit-griff", mitKost && "mit-kost"].filter(Boolean).join(" ")}>
          <SortableList list={list}>
            {list.blocks.map((b) => {
              const p = positionen[b.start]!;
              const nummer = nummern.get(p.key)!;
              return (
                <SortableBlock key={b.id} list={list} block={b}>
                  {(griff) => (
                    <PositionKnopf
                      f={f}
                      data={data}
                      p={p}
                      nummer={nummer}
                      betragKopf={betragKopf(f)}
                      // Am Handy nur das Menü des Griffs: Ziehen stieße sich mit dem Rollen der Seite
                      griff={mitGriff ? <LineHandle list={list} block={b} griff={{ ref: griff.ref }} name={`Position ${nummer}`} /> : null}
                      oeffnen={bearbeitbar ? () => oeffnen(p.key) : null}
                    />
                  )}
                </SortableBlock>
              );
            })}
          </SortableList>
          {children}
        </div>
        {block && offen !== null && (
          <PositionBlatt key={offen} nummer={nummern.get(offen)!} positionKey={offen} schliessen={() => oeffnen(null)}>
            <PositionenRahmen mitKost={mitKost}>
              <BlockZeilen f={f} data={data} zeilen={positionen.slice(block.start, block.start + block.length)} mitKost={mitKost} griff={null} />
            </PositionenRahmen>
          </PositionBlatt>
        )}
      </>
    );
  }
  return (
    <PositionenRahmen mitKost={mitKost}>
      {/* Kein Spaltenkopf: Jedes Feld nennt seinen Namen darüber, wie in Rechnung und Angebot (#355) */}
      <SortableList list={list}>
        {list.blocks.map((block) => (
          <SortableBlock key={block.id} list={list} block={block}>
            {(griff) => (
              <BlockZeilen
                f={f}
                data={data}
                zeilen={positionen.slice(block.start, block.start + block.length)}
                mitKost={mitKost}
                griff={mitGriff ? <LineHandle list={list} block={block} griff={griff} name={`Position ${nummern.get(positionen[block.start]!.key)}`} /> : null}
              />
            )}
          </SortableBlock>
        ))}
      </SortableList>
      {children}
    </PositionenRahmen>
  );
}

/**
 * Ab dieser Breite der Liste steht eine Position in einer Reihe: Kategorie und Beschreibung je rund 250 px, damit lange Kategorien
 * samt Konto lesbar bleiben, Betrag 120 px, Satz 96 px. Mit Kostenstelle (120 px) braucht die Reihe mehr. Darunter Kategorie und Beschreibung oben, die Zahlen darunter;
 * bis 460 px (Handy, Blatt) je Feld eine Reihe, Betrag und Satz zusammen
 */
export const BELEG_EINZEILIG_AB = 760;
export const BELEG_EINZEILIG_AB_MIT_KOST = 900;

export type BelegPositionenBreite = "breit" | "schmal" | "handy";

export function belegPositionenBreite(px: number, mitKost: boolean): BelegPositionenBreite {
  if (px >= (mitKost ? BELEG_EINZEILIG_AB_MIT_KOST : BELEG_EINZEILIG_AB)) return "breit";
  return px <= 460 ? "handy" : "schmal";
}

/** Die Liste mit ihrer Breitenstufe (`data-breite`, gemessen wie in Rechnung und Angebot), in der Karte und im Blatt am Handy */
function PositionenRahmen({ mitKost, children }: { mitKost: boolean; children: ReactNode }) {
  const stufe = useCallback((px: number) => belegPositionenBreite(px, mitKost), [mitKost]);
  const rahmen = useWidthStep(stufe, "schmal");
  return (
    <div className={mitKost ? "positionen mit-kost" : "positionen"} ref={rahmen.ref} data-breite={rahmen.step}>
      {children}
    </div>
  );
}

/** Die Zeilen eines Blocks: die Position und ihr Privatanteil; in der Liste und am Handy im Blatt */
function BlockZeilen({ f, data, zeilen, mitKost, griff }: { f: DocumentFormState; data: Detail; zeilen: PositionState[]; mitKost: boolean; griff: ReactNode }) {
  const blatt = usePositionBlatt();
  const nummern = positionsNummern(f.positionen);
  return zeilen.map((p) => {
    const nummer = nummern.get(p.key)!;
    return istAnteil(p) && p.flaeche ? (
      <FlaecheZeile key={p.key} f={f} p={p} nummer={nummer} entfernen={() => entfernenUndFokus(f, blatt, (x) => x.key === p.key)} />
    ) : istAnteil(p) ? (
      <AnteilZeile key={p.key} f={f} p={p} nummer={nummer} entfernen={() => entfernenUndFokus(f, blatt, (x) => x.key === p.key)} />
    ) : (
      <PositionsZeile key={p.key} f={f} data={data} p={p} nummer={nummer} mitKost={mitKost} griff={griff} />
    );
  });
}

/** Feld einer Zelle mit fester id (Fokus nach dem Anlegen, Meldungen aus der Prüfung) und ihrer Meldung */
function zelle(f: DocumentFormState, key: number, feld: "kategorie" | "betrag" | "satz") {
  const id = `position-${feld}-${key}`;
  return { id, meldung: f.error(id) ?? undefined };
}

/**
 * Eine Position: die Linie mit Griff, Nummer, ⋯ und Mülleimer (LineHeader), darunter die Felder, jedes mit seinem Namen
 * darüber. Wie sie stehen, entscheidet die Breite der Liste (`data-breite`, styles.css)
 */
function PositionsZeile({
  f,
  data,
  p,
  nummer,
  mitKost,
  griff,
}: {
  f: DocumentFormState;
  data: Detail;
  p: PositionState;
  nummer: number;
  mitKost: boolean;
  griff: ReactNode;
}) {
  const { updatePosition, positionen, reverseCharge, foreign, currencyCode } = f;
  const kategorie = zelle(f, p.key, "kategorie");
  const betrag = zelle(f, p.key, "betrag");
  const satz = zelle(f, p.key, "satz");
  // Höchstens ein eigener Satz je Beleg (#696): Trägt eine andere Position schon einen, steht er zur Wahl, ein neuer nicht
  const eigeneSaetze = [...new Set(positionen.filter((x) => x.key !== p.key && isCustomRate(x.taxRate, taxRateDate(f))).map((x) => x.taxRate))];
  return (
    <div className="position-row" data-position={p.key} data-fund={`position-${nummer}`}>
      <LineHeader griff={griff} nummer={String(nummer)} pos aktionen={<PositionAktionen f={f} data={data} p={p} nummer={nummer} />} />
      <div className="position-felder">
        <Field id={kategorie.id} className="position-kategorie" label="Kategorie" error={kategorie.meldung}>
          {(control) => (
            <CategoryCombobox
              id={control.id}
              label={`Kategorie Position ${nummer}`}
              aria-describedby={control["aria-describedby"]}
              aria-invalid={control["aria-invalid"]}
              // Eigene Konten (#270) stehen als Einträge unter ihrer Kategorie; eins zu wählen setzt beide
              categories={kategorienMitKonten(data.entnahme ? [...data.categories, data.entnahme] : data.categories, data.ownAccounts, p.ownAccountId)}
              sortieren={false}
              gruppe={gruppeMitKonten(data.categories, data.ownAccounts)}
              value={wahlWert(p.category, p.ownAccountId)}
              onChoose={(next) => {
                const { category, ownAccountId } = ausWahl(next, data.ownAccounts);
                updatePosition(p.key, {
                  category: category as PositionState["category"],
                  ownAccountId,
                  // Einfuhrumsatzsteuer ist kein Aufwand, eine Entnahme keiner des Betriebs: ohne Kostenstelle (#313)
                  ...(ohneKostenstelle(category) ? { kost1Id: "", kost2Id: "" } : {}),
                  // Eine neu gewählte Kategorie mit Vorgabe der Firmendaten schlägt den Privatanteil vor (#2274), still gesetzt wird er nicht
                  vorschlag: category !== p.category ? vorgabe(data, category) !== null : p.vorschlag,
                });
              }}
            />
          )}
        </Field>
        <Field className="position-text" label="Beschreibung">
          {(control) => (
            <div className="position-text-feld">
              <FundMarke feld={`position-${nummer}`} />
              <input
                {...control}
                name={`beschreibung-${p.key}`}
                autoComplete="off"
                aria-label={`Beschreibung Position ${nummer}`}
                value={p.description}
                maxLength={200}
                onChange={(e) => updatePosition(p.key, { description: e.target.value })}
              />
            </div>
          )}
        </Field>
        {mitKost && <KostenstelleZelle f={f} data={data} p={p} nummer={nummer} />}
        <Field id={betrag.id} className="position-betrag" label={betragName(f)} error={betrag.meldung}>
          {(control) => (
            // Die Währung steht im Feld wie in Rechnung und Angebot; der zugängliche Name nennt sie schon
            <span className="feld-waehrung" data-waehrung={foreign ? currencyCode : "€"}>
              <input
                {...control}
                className="num"
                inputMode="decimal"
                autoComplete="off"
                aria-label={`${betragName(f)} Position ${nummer}${foreign ? ` in ${currencyCode}` : " in Euro"}`}
                value={p.betrag}
                placeholder="0,00"
                onChange={(e) => updatePosition(p.key, { betrag: e.target.value })}
              />
            </span>
          )}
        </Field>
        <TaxRateField
          // Vorgelesen „Satz Position 2“
          label={
            <>
              Satz<span className="visually-hidden"> Position {nummer}</span>
            </>
          }
          className="position-satz"
          value={p.taxRate}
          date={taxRateDate(f)}
          onChange={(taxRate) => updatePosition(p.key, { taxRate })}
          error={satz.meldung}
          withoutZero={Boolean(reverseCharge)}
          allowCustom={!reverseCharge && !foreign && eigeneSaetze.length === 0}
          extra={eigeneSaetze}
        />
      </div>
      {p.category === PRIVATENTNAHME && (
        <p className="small muted position-hinweis">Privat: keine Betriebsausgabe, keine Vorsteuer. Gebucht wird brutto als Entnahme.</p>
      )}
      <PrivatVorschlag f={f} data={data} p={p} />
    </div>
  );
}
