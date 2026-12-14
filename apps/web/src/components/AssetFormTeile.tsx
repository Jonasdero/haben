import {
  ASSET_KINDS,
  ASSET_METHODS,
  type AssetKind,
  type AssetMethod,
  usesUsefulLife,
  CAR_DRIVES,
  type CarDrive,
  formatEuro,
  type PrivateUseRate,
  type privateUseMonth,
} from "@haben/core";
import { AssetMethodOptions, hasMethodHint } from "./AssetMethodOptions.tsx";
import { DatumFeld } from "./DatumFeld.tsx";
import { Field } from "./Field.tsx";
import { KostenstelleWahl, type KostenstellenWahlwert } from "./KostenstelleWahl.tsx";
import type { AssetErrorKey, AssetState } from "./asset-form-lesen.ts";
import { FieldGroup } from "./FieldGroup.tsx";

/* Abschnitte des Formulars für eine Anlage (AssetForm.tsx) */

type TeilProps = { v: AssetState; set: (patch: Partial<AssetState>) => void; error: (key: AssetErrorKey) => string | undefined };

// Schlüssel als Literale: PrivateUseRate trägt die Einheit Basispunkte und taugt deshalb nicht als Schlüssel eines Record
const RATE_LABELS: Record<100 | 50 | 25, string> = { 100: "1 %", 50: "0,5 %", 25: "0,25 %" };

export function AssetBasics({
  v,
  set,
  chooseKind,
  locked,
  error,
  costCenters,
  costCenterLocked,
}: TeilProps & { chooseKind: (kind: AssetKind) => void; locked: boolean; costCenters: KostenstellenWahlwert[]; costCenterLocked: boolean }) {
  return (
    <section className="form-section" aria-labelledby="asset-basics">
      <h3 id="asset-basics">Anlage</h3>
      <Field label="Bezeichnung" error={error("name")}>
        {(control) => (
          <input
            {...control}
            value={v.name}
            onChange={(e) => set({ name: e.target.value })}
            required
            maxLength={200}
            placeholder="z. B. VW Passat, Kennzeichen R-AB 123"
          />
        )}
      </Field>
      <div className="form-row cols-2">
        <Field label="Art">
          {(control) => (
            <select {...control} value={v.kind} onChange={(e) => chooseKind(e.target.value as AssetKind)} disabled={locked}>
              {Object.entries(ASSET_KINDS).map(([value, k]) => (
                <option key={value} value={value}>
                  {k.label}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Anschaffungsdatum" error={error("acquisitionDate")}>
          {(control) => <DatumFeld {...control} value={v.acquisitionDate} onChange={(wert) => set({ acquisitionDate: wert })} disabled={locked} required />}
        </Field>
      </div>
      <Field label="Anschaffungskosten netto (€)" error={error("cost")}>
        {(control) => <input {...control} inputMode="decimal" value={v.cost} onChange={(e) => set({ cost: e.target.value })} disabled={locked} />}
      </Field>
      <KostenstelleWahl kostenstellen={costCenters} value={v.kost1Id ?? ""} disabled={costCenterLocked} onChange={(id) => set({ kost1Id: id || null })} />
    </section>
  );
}

export function AssetOpening({ v, set, locked, error }: TeilProps & { locked: boolean }) {
  return (
    <>
      <div className="form-row cols-2">
        <Field label="Erster Tag in Haben" describedBy="opening-hint" error={error("openingDate")}>
          {(control) => <DatumFeld {...control} value={v.openingDate} onChange={(wert) => set({ openingDate: wert })} disabled={locked} required />}
        </Field>
        <Field label="Restbuchwert zum Vortag (€)" describedBy="opening-hint" error={error("opening")}>
          {(control) => (
            <input {...control} inputMode="decimal" value={v.openingBookValue} onChange={(e) => set({ openingBookValue: e.target.value })} disabled={locked} />
          )}
        </Field>
      </div>
      <p id="opening-hint" className="field-hint">
        Aus dem Anlagenverzeichnis der bisherigen Buchhaltung: der erste Tag, an dem Haben die Anlage führt (ein Monatserster oder der Anschaffungstag), und der
        Buchwert am Tag davor, etwa 01.01. und der Buchwert zum 31.12. des Vorjahres. Haben schreibt ab diesem Monat über die restliche Nutzungsdauer ab.
      </p>
    </>
  );
}

/**
 * Abgang mit Datum und, im Einzelunternehmen, der Art (#1970): Bei einer Entnahme Entnahmewert und Vorsteuer beim Kauf.
 * `locked`: Die AfA des Abgangsjahres ist gebucht.
 */
export function AssetDisposal({ v, set, error, locked, withdrawalAvailable }: TeilProps & { locked: boolean; withdrawalAvailable: boolean }) {
  const kindShown = withdrawalAvailable && v.disposalDate !== "";
  const entnahme = kindShown && v.disposalKind === "entnahme";
  return (
    <section className="form-section" aria-labelledby="asset-disposal">
      <h3 id="asset-disposal">Abgang</h3>
      <fieldset className="stack fieldset-plain" disabled={locked}>
        <div className="form-row cols-2">
          <Field label="Abgang (Verkauf, Entnahme, Verschrottung)" describedBy="disposal-hint">
            {(control) => <DatumFeld {...control} value={v.disposalDate} onChange={(wert) => set({ disposalDate: wert })} disabled={locked} />}
          </Field>
        </div>
        {kindShown && (
          <FieldGroup label="Art des Abgangs">
            <label className="checkbox">
              <input type="radio" name="disposal-kind" checked={v.disposalKind === "abgang"} onChange={() => set({ disposalKind: "abgang" })} />
              Verkauf oder Verschrottung
            </label>
            <label className="checkbox">
              <input type="radio" name="disposal-kind" checked={v.disposalKind === "entnahme"} onChange={() => set({ disposalKind: "entnahme" })} />
              Entnahme ins Privatvermögen
            </label>
          </FieldGroup>
        )}
        {entnahme && (
          <>
            <div className="form-row cols-2">
              <Field
                label="Entnahmewert netto (€)"
                hint="Was der Gegenstand zum Zeitpunkt der Entnahme im Einkauf kosten würde; für die EÜR der Teilwert."
                error={error("withdrawalValue")}
              >
                {(control) => <input {...control} inputMode="decimal" value={v.withdrawalValue} onChange={(e) => set({ withdrawalValue: e.target.value })} />}
              </Field>
            </div>
            <div className="checkbox-hinted">
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={v.withdrawalInputVat}
                  onChange={(e) => set({ withdrawalInputVat: e.target.checked })}
                  aria-describedby="withdrawal-vat-hint"
                />
                Beim Kauf Vorsteuer gezogen
              </label>
              <span id="withdrawal-vat-hint" className="field-hint">
                Dann fällt im Monat der Entnahme Umsatzsteuer an, 19&nbsp;% auf den Entnahmewert; als Kleinunternehmer ist sie steuerfrei. Ohne Vorsteuer beim
                Kauf ist die Entnahme nicht umsatzsteuerbar.
              </span>
            </div>
          </>
        )}
        <p id="disposal-hint" className="field-hint">
          {entnahme
            ? "Bis zum Abgangsmonat wird abgeschrieben. Der Entnahmewert zählt in der EÜR als Einnahme, der Restbuchwert als Ausgabe; gebucht wird mit der AfA des Jahres."
            : "Bis zum Abgangsmonat wird abgeschrieben, der Rest geht als Restbuchwert in die Ausgaben. Einen Verkauf stellst du als Rechnung."}
        </p>
      </fieldset>
    </section>
  );
}

/** Privatnutzung eines Fahrzeugs nach der Listenpreismethode */
export function AssetPrivateUse({
  v,
  set,
  locked,
  suggestion,
  effectiveRate,
  monthly,
  error,
}: TeilProps & { locked: boolean; suggestion: PrivateUseRate; effectiveRate: PrivateUseRate; monthly: ReturnType<typeof privateUseMonth> | null }) {
  return (
    <fieldset className="stack" style={{ gridColumn: "1 / -1", border: 0, padding: 0, margin: 0, gap: 12 }} disabled={locked}>
      <label className="checkbox">
        <input type="checkbox" checked={v.privateUsed} onChange={(e) => set({ privateUsed: e.target.checked })} />
        Auch privat genutzt (Listenpreismethode, ohne Fahrtenbuch)
      </label>
      {v.privateUsed && (
        <div className="form-grid">
          <Field
            label="Bruttolistenpreis (€)"
            hint="Inländischer Listenpreis bei Erstzulassung inklusive Sonderausstattung und Umsatzsteuer, nicht der Kaufpreis."
            error={error("listPrice")}
          >
            {(control) => <input {...control} inputMode="decimal" value={v.listPrice} onChange={(e) => set({ listPrice: e.target.value })} />}
          </Field>
          <Field label="Antrieb">
            {(control) => (
              <select {...control} value={v.drive} onChange={(e) => set({ drive: e.target.value as CarDrive })}>
                {Object.entries(CAR_DRIVES).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Satz je Monat">
            {(control) => (
              <select {...control} value={effectiveRate} onChange={(e) => set({ rate: Number(e.target.value) as PrivateUseRate, rateTouched: true })}>
                {([100, 50, 25] as const).map((r) => (
                  <option key={r} value={r}>
                    {RATE_LABELS[r]}
                    {r === suggestion ? " (Vorschlag)" : ""}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <label className="checkbox" style={{ alignSelf: "end" }}>
            <input type="checkbox" checked={v.vat} onChange={(e) => set({ vat: e.target.checked })} />
            Umsatzsteuer auf die Privatnutzung
          </label>
          {monthly && (
            <p className="small muted" style={{ gridColumn: "1 / -1", margin: 0 }}>
              Je Monat {formatEuro(monthly.withdrawal)} Entnahme
              {monthly.vat ? `, Umsatzsteuer ${formatEuro(monthly.vat)} auf ${formatEuro(monthly.vatBase)} (1 % des Listenpreises abzüglich 20 %)` : ""}. Die
              Umsatzsteuer kommt in die Voranmeldung, gebucht wird mit der AfA zum Jahresende. Ohne Vorsteuerabzug beim Kauf oder als Kleinunternehmer fällt
              keine Umsatzsteuer an.
            </p>
          )}
        </div>
      )}
    </fieldset>
  );
}

/**
 * Wählbare Methoden: Elektro nur bei Fahrzeugen im Einzelunternehmen; bei einer Beleg-Anlage (`fromDocument`) nur
 * Methoden auf dem Anlagekonto der Art, GWG und Sammelposten legt die Belegbuchung mit eigenem Konto fest.
 */
export function methodChoices(kind: AssetKind, fromDocument: boolean, elektroOffered: boolean): AssetMethod[] {
  const all = Object.keys(ASSET_METHODS) as AssetMethod[];
  return all.filter((m) => (m !== "elektro" || (kind === "kfz" && elektroOffered)) && (!fromDocument || (m !== "gwg" && m !== "sammelposten")));
}

export function AssetDepreciation({
  v,
  set,
  error,
  locked,
  lifeEditable,
  switchEditable,
  elektroOffered,
  showOpening,
  lifeMonths,
}: TeilProps & { locked: boolean; lifeEditable: boolean; switchEditable: boolean; elektroOffered: boolean; showOpening: boolean; lifeMonths: number | null }) {
  // Bei einer Beleg-Anlage vor der ersten AfA bleibt das Anlagekonto: nur Methoden ohne eigenes Konto
  const methodLocked = locked && !lifeEditable;
  return (
    <section className="form-section" aria-labelledby="asset-depreciation">
      <h3 id="asset-depreciation">Abschreibung</h3>
      <p id="asset-depreciation-hint" className="field-hint">
        Die Kosten einer Anlage verteilst du auf mehrere Jahre; nur bei GWG und bei Computern und Software setzt du sie im Jahr des Kaufs ganz ab (Fachwort:
        AfA, Absetzung für Abnutzung).
      </p>
      <div className="form-row cols-2">
        <Field label="Abschreibung" describedBy={hasMethodHint(v.method) ? "asset-depreciation-hint method-hint" : "asset-depreciation-hint"}>
          {(control) => (
            <select {...control} value={v.method} onChange={(e) => set({ method: e.target.value as AssetMethod })} disabled={methodLocked}>
              {Object.entries(ASSET_METHODS)
                .filter(([value]) => value === v.method || methodChoices(v.kind, locked, elektroOffered).includes(value as AssetMethod))
                .map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
            </select>
          )}
        </Field>
        {usesUsefulLife(v.method) && (
          <Field label="Nutzungsdauer in Jahren" describedBy="life-hint" error={error("years")}>
            {(control) => (
              <input {...control} inputMode="decimal" value={v.years} onChange={(e) => set({ years: e.target.value })} disabled={locked && !lifeEditable} />
            )}
          </Field>
        )}
      </div>
      {usesUsefulLife(v.method) && (
        <p id="life-hint" className="field-hint">
          Laut AfA-Tabelle z. B. Pkw 6, Büromöbel 13 Jahre.
        </p>
      )}
      <AssetMethodOptions
        method={v.method}
        acquisitionDate={v.acquisitionDate}
        lifeMonths={lifeMonths}
        rate={v.rateText}
        onRate={(rateText) => set({ rateText })}
        linearFrom={v.linearFrom}
        onLinearFrom={(linearFrom) => set({ linearFrom })}
        memo={v.memoValue}
        onMemo={(memoValue) => set({ memoValue })}
        locked={methodLocked}
        switchEditable={switchEditable}
        rateError={error("rate")}
        linearFromError={error("linearFrom")}
      />
      {showOpening && <AssetOpening v={v} set={set} locked={locked} error={error} />}
    </section>
  );
}
