import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { alsPrivatkontoMoeglich, AMAZON_MARKETPLACES, compactIban, ibanProblem, PAYMENT_PROVIDERS } from "@haben/core";
import { type FormEvent, useState } from "react";
import { IbanInput } from "../../components/IbanInput.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { PURPOSE_SHORT } from "../../lib/kontozweck.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { updateBankAccount } from "../../server/functions/bank.ts";
import { FormDialog } from "../../components/FormDialog.tsx";
import { Field } from "../../components/Field.tsx";
import { useKontoAutomatik } from "./-bank-konto-automatik.tsx";
import { AnfangsbestandFelder, useAnfangsbestand } from "./-bank-anfangsbestand.tsx";
import { KartenFelder, kartenziffernProblem, SachkontoFeld, type SachkontoDaten } from "./-bank-sachkonto.tsx";
import type { Data } from "./-bank-daten.ts";
import { BankKostenstellenWahl, type BankKostenwahl } from "./-bank-kostenstellen.tsx";

/**
 * Name und Zweck eines Kontos im Dialog (#1951), etwa „Geschäftskonto“ und „Steuerkonto“ bei derselben Bank, dazu das
 * Sachkonto bis zur ersten Buchung (#1853) und der Anfangsbestand, wo kein Auszug den Kontostand nennt (#2503, #2735)
 */
export function NameUndZweckDialog({
  account,
  purposes,
  ledger,
  sachkonten,
  onClose,
}: {
  account: Data["accounts"][number];
  purposes: Data["purposes"];
  ledger: string | undefined;
  sachkonten: SachkontoDaten & Pick<Data, "kostenstellen">;
  onClose: () => void;
}) {
  const router = useRouter();
  const updateFn = useServerFn(updateBankAccount);
  const [name, setName] = useState(account.name);
  const [purpose, setPurpose] = useState(account.purpose);
  const [marketplace, setMarketplace] = useState(account.marketplace ?? "");
  const [bankLedgerIndex, setBankLedgerIndex] = useState(account.bankLedgerIndex);
  const [kostenwahl, setKostenwahl] = useState<BankKostenwahl>({});
  const [abrechnung, setAbrechnung] = useState(account.cardClearingAccount);
  const [ziffern, setZiffern] = useState(account.cardLast4 ?? "");
  // Ein Konto bei einem Anbieter ist betrieblich oder ein Privatkonto (#2864); Verrechnungskonto und Saldo hat nur das betriebliche
  const beimAnbieter = account.provider !== null;
  const dienstleister = purpose === "zahlungsdienstleister";
  const karte = purpose === "kreditkarte";
  // Ohne IBAN wird aus der Karte kein Bankkonto (#2615)
  const zweckFest = account.purpose === "kreditkarte" && !account.iban;
  const [iban, setIban] = useState("");
  const anfangsbestand = useAnfangsbestand(account);
  // Ein Privatkonto zeigt keinen Stand; der Server lehnt ihn dort ab
  const mitAnfangsbestand = account.anfangsbestandMoeglich && purpose !== "privat";
  const automatik = useKontoAutomatik(account, purpose);
  const { busy, notice, run } = useAction();
  const { form, error, check } = useSubmitCheck({
    name: name.trim() === "" ? "Trag einen Namen ein." : null,
    iban: zweckFest && iban.trim() !== "" ? ibanProblem(iban) : null,
    ziffern: karte ? kartenziffernProblem(ziffern) : null,
    ...(mitAnfangsbestand ? anfangsbestand.fehler : { anfangsbestand: null, stichtag: null }),
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    void run(async () => {
      await updateFn({
        data: {
          id: account.id,
          name,
          purpose,
          marketplace: account.provider === "amazon" ? marketplace : undefined,
          iban: zweckFest ? compactIban(iban) : undefined,
          // Nach der ersten Buchung fest; ein privates Konto hat keins (der Server setzt es dann zurück), eine Karte auch nicht
          bankLedgerIndex: account.geldkontoFest || purpose === "privat" || karte ? undefined : bankLedgerIndex,
          cardClearingAccount: karte && !account.geldkontoFest ? abrechnung : undefined,
          cardLast4: karte ? ziffern.trim() : undefined,
          anfangsbestand: mitAnfangsbestand ? anfangsbestand.wert : undefined,
          defaultKost1Id: kostenwahl.kost1Id,
          defaultKost2Id: kostenwahl.kost2Id,
          ...automatik.angaben,
        },
      });
      await router.invalidate();
      onClose();
    });
  }

  return (
    <FormDialog open title="Name und Zweck" onClose={onClose}>
      <form ref={form} onSubmit={onSubmit} aria-label="Name und Zweck des Kontos" noValidate>
        <KontoKopf account={account} ledger={ledger} />
        <Field label="Name des Kontos" error={error("name")}>
          {(control) => <input {...control} value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} />}
        </Field>
        {account.provider && alsPrivatkontoMoeglich(account.provider) && (
          <ZweckBeimAnbieterFeld wert={purpose} onChange={setPurpose} fest={account.geldkontoFest} />
        )}
        {!beimAnbieter && !zweckFest && <ZweckFeld wert={purpose} purposes={purposes} onChange={setPurpose} />}
        {zweckFest && <IbanNachtragenFeld wert={iban} onChange={setIban} error={error("iban")} />}
        {karte && (
          <KartenFelder
            daten={sachkonten}
            kontoId={account.id}
            abrechnung={abrechnung}
            onAbrechnung={setAbrechnung}
            ziffern={ziffern}
            onZiffern={setZiffern}
            ziffernFehler={error("ziffern")}
            verrechnungskonto={account.ledgerIndex !== null && account.purpose === "kreditkarte" ? ledger : undefined}
            fest={account.geldkontoFest}
          />
        )}
        {purpose !== "privat" && !karte && (
          <SachkontoFeld
            daten={sachkonten}
            kontoId={account.id}
            wert={bankLedgerIndex}
            onChange={setBankLedgerIndex}
            dienstleister={dienstleister}
            verrechnungskonto={account.ledgerIndex !== null ? ledger : undefined}
            fest={account.geldkontoFest}
          />
        )}
        {account.provider === "amazon" && <MarktplatzFeld wert={marketplace} onChange={setMarketplace} fest={account.hasTransactions} />}
        <BankKostenstellenWahl
          kostenstellen={sachkonten.kostenstellen}
          wert={kostenwahl}
          vorgabe={{ kost1Id: account.defaultKost1Id, kost2Id: account.defaultKost2Id }}
          label=" für Direktbuchungen"
          onChange={setKostenwahl}
        />
        {mitAnfangsbestand && <AnfangsbestandFelder a={anfangsbestand} dienstleister={dienstleister} karte={karte} error={error} />}
        {automatik.felder}
        {!beimAnbieter && <ZweckHinweis />}
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Speichern
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

type Zweckwahl = {
  wert: Data["accounts"][number]["purpose"];
  purposes: readonly { value: string; label: string }[];
  onChange: (purpose: Data["accounts"][number]["purpose"]) => void;
};

/** Zweck eines Kontos bei einem Zahlungsdienstleister (#2864): betrieblich oder Privatkonto, fest ab der ersten Buchung */
function ZweckBeimAnbieterFeld({ fest, ...wahl }: Omit<Zweckwahl, "purposes"> & { fest: boolean }) {
  return (
    <ZweckFeld
      {...wahl}
      purposes={[
        { value: "zahlungsdienstleister", label: "Zahlungsdienstleister" },
        { value: "privat", label: "Privatkonto" },
      ]}
      fest={fest}
      hint={
        fest
          ? "Fest, weil schon einmal ein Umsatz des Kontos zugeordnet war oder es einen Anfangsbestand hat."
          : "Nutzt du das Konto auch privat, wähle Privatkonto: Haben führt dann kein Guthaben und bucht nichts von selbst. Fest ab der ersten Zuordnung oder mit Anfangsbestand."
      }
    />
  );
}

/** Zweck eines Bankkontos */
function ZweckFeld({ wert, purposes, onChange, fest = false, hint }: Zweckwahl & { fest?: boolean; hint?: string | undefined }) {
  return (
    <Field label="Zweck" hint={hint}>
      {(control) => (
        <select {...control} value={wert} disabled={fest} onChange={(e) => onChange(e.target.value as typeof wert)}>
          {purposes.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

/** Die IBAN einer Karte, die noch keine hat (#3864): einmal, denn der Import findet das Konto über sie */
function IbanNachtragenFeld({ wert, onChange, error }: { wert: string; onChange: (wert: string) => void; error: string | undefined }) {
  return (
    <Field label="IBAN (freiwillig)" error={error} hint="Einmal gespeichert, lässt sie sich nicht mehr ändern.">
      {(control) => <IbanInput {...control} value={wert} onChange={onChange} className="mono" spellCheck={false} autoCapitalize="off" />}
    </Field>
  );
}

/** Marktplatz eines Amazon-Kontos, änderbar bis zum ersten Import */
function MarktplatzFeld({ wert, onChange, fest }: { wert: string; onChange: (wert: string) => void; fest: boolean }) {
  return (
    <>
      <Field label="Marktplatz">
        {(control) => (
          <select {...control} value={wert} onChange={(e) => onChange(e.target.value)} disabled={fest} aria-describedby="marktplatz-hinweis">
            {AMAZON_MARKETPLACES.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        )}
      </Field>
      <span className="small muted" id="marktplatz-hinweis">
        {fest
          ? "Der Marktplatz lässt sich nach dem ersten Import nicht mehr ändern, damit kein Report in das falsche Konto läuft."
          : "Jede Amazon-Abrechnung gehört zu ihrem Marktplatz; ein Report für einen anderen Marktplatz wird abgelehnt."}
      </span>
    </>
  );
}

/** Zweck und IBAN bzw. Konto im Kontenrahmen, bei einem Privatkonto ohne IBAN der Anbieter, bei einer Kreditkarte mit den letzten Ziffern */
function KontoKopf({ account, ledger }: { account: Data["accounts"][number]; ledger: string | undefined }) {
  const konto =
    account.purpose === "privat" && account.provider
      ? PAYMENT_PROVIDERS[account.provider].label
      : `${account.ledgerIndex !== null ? "Verrechnungskonto" : "Sachkonto"} ${ledger ?? ""}`;
  return (
    <p className="small muted" style={{ margin: 0 }}>
      {PURPOSE_SHORT[account.purpose]} · {account.iban ? account.iban.replace(/(.{4})/g, "$1 ").trim() : konto}
      {account.cardLast4 ? ` · Karte •••• ${account.cardLast4}` : ""}
    </p>
  );
}

/** Was Name und Zweck eines Bankkontos bewirken */
function ZweckHinweis() {
  return (
    <span className="small muted">
      Der Name ist nur Anzeige; Umsätze und Import bleiben, wie sie sind. Der Zweck steuert Vorschläge im Bankabgleich (Geldtransit zwischen eigenen Konten,
      Umsatzsteuer auf dem Steuerkonto, Privat beim Privatkonto), die IBAN für „Bankverbindung ändern“ beim Finanzamt und die Deckung der Zahllast in der
      Übersicht.
    </span>
  );
}
