import { abziehbarerAnteil, compactIban, formatDecimal, formatHundredths, ibanProblem, isKapitalgesellschaft, type Rechtsform } from "@haben/core";
import { getRouteApi, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { beiEingabe } from "../../lib/bei-eingabe.ts";
import { useAction } from "../../lib/use-action.ts";
import { emailFehler, useSubmitCheck } from "../../lib/use-submit-check.ts";
import { saveCompany } from "../../server/functions/company.ts";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { ibanAnzeige } from "../IbanInput.tsx";
import { PrivatanteilVorgaben, privatanteilFehler, privatanteilTexte } from "../PrivatanteilVorgaben.tsx";
import { parseSkontoRows, toSkontoRows } from "../SkontoFields.tsx";
import { type FirmaAbschnitt, useOffeneAbschnitte } from "./EinklappAbschnitt.tsx";
import { Bankverbindung } from "./Bankverbindung.tsx";
import { ElsterLuecken, insFeld, useLeereElsterFelder } from "./ElsterLuecken.tsx";
import { firmaDaten } from "./firma-daten.ts";
import { Handelsregister } from "./Handelsregister.tsx";
import { dunningErrors, Mahnwesen } from "./Mahnwesen.tsx";
import { RechnungenAngebote } from "./RechnungenAngebote.tsx";
import { Anschrift, Postanschrift, postanschriftAus, postanschriftFehler, Unternehmen } from "./Stammdaten.tsx";
import { useZahlungslink } from "./ZahlungslinkFelder.tsx";
import { useSteuerangaben } from "./steuerangaben.ts";
import { Steuern, useRegelbesteuerung } from "./Steuern.tsx";

const route = getRouteApi("/_app/einstellungen");

/** Der Abschnitt, in dem das Feld mit diesem Schlüssel (siehe useSubmitCheck) steht; null, wo es keinen einklappbaren gibt */
const abschnittVonFeld = (feld: string): FirmaAbschnitt | null =>
  feld.startsWith("dunning-")
    ? "company-dunning"
    : feld.startsWith("privateShare-")
      ? "company-private"
      : feld.startsWith("postanschrift-")
        ? "company-postanschrift"
        : null;

/** Mahngebühren je Stufe als Text im Formular; ohne Gebühr leer */
function gebuehrTexte(fees: Record<"1" | "2" | "3", number>) {
  const text = (level: "1" | "2" | "3") => (fees[level] ? formatDecimal(fees[level]) : "");
  return { "1": text("1"), "2": text("2"), "3": text("3") };
}

const abschnitteMitFehler = (fehler: Record<string, string | null | undefined>) =>
  Object.entries(fehler).flatMap(([feld, text]) => (text ? (abschnittVonFeld(feld) ?? []) : []));

export function CompanyForm() {
  const { company, missingFields, taxNumberIssue, letterIssues, locks, regelbesteuerung } = route.useLoaderData();
  const router = useRouter();
  const save = useServerFn(saveCompany);
  const { busy, notice, run } = useAction();
  // Steuert, was nur ein Einzelunternehmen hat: Einkunftsart der EÜR und Privatanteile
  const [rechtsform, setRechtsform] = useState<Rechtsform>(company.rechtsform);
  const gesellschaft = isKapitalgesellschaft(rechtsform);
  const [skontoRows, setSkontoRows] = useState(() => toSkontoRows(company.skonto));
  const [baseRate, setBaseRate] = useState(company.dunning.baseRate === null ? "" : formatHundredths(company.dunning.baseRate));
  const [fees, setFees] = useState(() => gebuehrTexte(company.dunning.fees));
  const [email, setEmail] = useState(company.email);
  // IBAN hier, weil die Prüfung beim Speichern sie braucht und das Feld sie formatiert; Steuernummer und USt-IdNr. in useSteuerangaben
  const [iban, setIban] = useState(ibanAnzeige(company.iban));
  const zahlungslink = useZahlungslink(company);
  const [privatanteile, setPrivatanteile] = useState(() => privatanteilTexte(company.privateShares));
  const [postanschrift, setPostanschrift] = useState(() => postanschriftAus(company));
  const steuer = useSteuerangaben(company);
  const { abschnitt, aufklappen } = useOffeneAbschnitte(letterIssues.length > 0);
  const regel = useRegelbesteuerung(company, regelbesteuerung);
  const fehler = {
    ...steuer.fehler,
    email: emailFehler(email),
    iban: ibanFehler(company.iban, iban),
    ...zahlungslink.fehler,
    ...dunningErrors(baseRate, fees),
    ...privatanteilFehler(privatanteile, gesellschaft),
    ...postanschriftFehler(postanschrift),
    ...regel.fehler,
  };
  const { form: checkScope, error, check } = useSubmitCheck(fehler);
  const elster = useElsterFormular(checkScope, company);

  // Wer zur GmbH oder UG wechselt, hat die Pflichtangaben noch nicht eingetragen: Das Handelsregister steht dann offen
  function wechseln(neu: Rechtsform) {
    if ((isKapitalgesellschaft(neu) || neu === "ek") && neu !== rechtsform) aufklappen(["company-register"]);
    setRechtsform(neu);
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Vor der Prüfung aufklappen: In einem zugeklappten Abschnitt fände der Fokus das Feld mit dem Fehler nicht
    flushSync(() => aufklappen(abschnitteMitFehler(fehler)));
    if (!check()) return;
    const form = new FormData(event.currentTarget);
    steuer.insFormular(form);
    const skonto = parseSkontoRows(skontoRows);
    void run(async () => {
      if (!skonto.valid) throw new Error("Skonto: je Stufe einen Satz (z. B. 2) und eine Frist in Tagen angeben.");
      await save({ data: firmaDaten({ form, company, rechtsform, skonto: skonto.stufen, fees, privatanteile }) });
      await router.invalidate();
    }, "Firmendaten gespeichert.");
  }

  return (
    <form ref={elster.ref} className="card form-card" onSubmit={onSubmit} {...beiEingabe(elster.pruefen)} aria-labelledby="company-heading" noValidate>
      <div className="form-card-head">
        <h2 id="company-heading">Firmendaten</h2>
        <ElsterLuecken missingFields={missingFields} taxNumberIssue={taxNumberIssue} />
      </div>

      <Unternehmen company={company} eingetragen={rechtsform === "ek"} email={email} onEmail={setEmail} error={error} elsterLeer={elster.leer} />

      <Anschrift company={company} {...steuer.anschrift} elsterLeer={elster.leer} />
      <Postanschrift company={company} werte={postanschrift} onWerte={setPostanschrift} error={error} {...abschnitt("company-postanschrift")} />

      {(gesellschaft || rechtsform === "ek") && (
        <Handelsregister company={company} einzelkaufmann={rechtsform === "ek"} letterIssues={letterIssues} {...abschnitt("company-register")} />
      )}

      <Steuern
        company={company}
        locks={locks}
        rechtsform={rechtsform}
        onRechtsform={wechseln}
        {...steuer.felder(error)}
        regel={regel}
        error={error}
        elsterLeer={elster.leer}
      />

      <Bankverbindung company={company} iban={iban} onIban={setIban} error={error} />

      <RechnungenAngebote company={company} skontoRows={skontoRows} onSkonto={setSkontoRows} zahlungslink={zahlungslink} error={error} />

      {!gesellschaft && (
        <PrivatanteilVorgaben
          texte={privatanteile}
          abzug={abziehbarerAnteil(company, null) > 0}
          onChange={setPrivatanteile}
          error={error}
          {...abschnitt("company-private")}
        />
      )}

      <Mahnwesen company={company} baseRate={baseRate} onBaseRate={setBaseRate} fees={fees} onFees={setFees} error={error} {...abschnitt("company-dunning")} />

      <NoticeBanner notice={notice} />
      <div className="actions form-footer">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Speichern
        </button>
      </div>
    </form>
  );
}

/**
 * Was das Formular für ELSTER braucht: welche Felder leer sind (useLeereElsterFelder) und, kommt man über „Zu den
 * Firmendaten“ mit `feld` (Jahreserklärung, E-Bilanz), den Fokus in dieses Feld beim Laden, wie beim Klick im Hinweis
 * oben. `ref` gehört ans Formular und gibt es auch an useSubmitCheck weiter.
 */
function useElsterFormular(checkScope: (element: HTMLElement | null) => void, company: Parameters<typeof useLeereElsterFelder>[1]) {
  const form = useRef<HTMLFormElement | null>(null);
  // Stabil, sonst riefe React den Ref bei jedem Rendern neu auf; checkScope setzt nur einen eigenen Ref und bleibt gleich
  // biome-ignore lint/correctness/useExhaustiveDependencies: checkScope ist je Rendern neu, wirkt aber gleich
  const ref = useCallback((element: HTMLFormElement | null) => {
    form.current = element;
    checkScope(element);
  }, []);
  const { feld } = route.useSearch();
  useEffect(() => {
    if (feld) insFeld(form.current, feld);
  }, [feld]);
  return { ref, ...useLeereElsterFelder(form, company) };
}

/** Wie der Server (saveCompanyIn): Prüfziffer und Länge, eine gespeicherte, die nicht passt, hält das Speichern nicht auf */
function ibanFehler(bisher: string, iban: string): string | null {
  if (compactIban(bisher) === compactIban(iban)) return null;
  return ibanProblem(iban);
}
