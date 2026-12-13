import { formatEuro } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { abgabePille, elsterNotice } from "../lib/elster.ts";
import { useAction } from "../lib/use-action.ts";
import { type getAnnualReturns, submitKapgReturn } from "../server/functions/annual.ts";
import { ElsterSubmit } from "./ElsterSubmit.tsx";
import { VermerkAbschnitt } from "./jahreserklaerung/AbgabeVermerken.tsx";
import { teileHinweise } from "../lib/hinweise.ts";
import { Icon } from "./Icon.tsx";
import { Status } from "./Status.tsx";
import { ScrollTable } from "./ScrollTable.tsx";
import { useElsterAuftrag } from "../lib/use-elster-auftrag.ts";

/*
 * GmbH und UG auf der Seite Jahreserklärung: Körperschaftsteuer- und Gewerbesteuererklärung mit den Werten aus der
 * Steuerberechnung des Jahresabschlusses, dazu die Angaben, die nur die Erklärung braucht (Anteilseigner, Verträge).
 */

type Data = Awaited<ReturnType<typeof getAnnualReturns>>;
type Kapg = NonNullable<Data["kapg"]>;
type Hinweis = Kapg["kst"]["issues"][number];

const LINK_LABEL = { "/einstellungen": "Zu den Firmendaten", "/abschluss": "Zum Jahresabschluss" } as const;
const ganzeEuro = (euros: number) => formatEuro(euros * 100);

/** Hinweise einer Erklärung: je Ton ein Kasten, mehrere als Liste darin, statt eines Kastens je Hinweis */
function Hinweise({ issues }: { issues: Hinweis[] }) {
  const warnungen = issues.filter((issue) => issue.tone !== "hinweis");
  const infos = issues.filter((issue) => issue.tone === "hinweis");
  return (
    <>
      <HinweisKasten issues={warnungen} info={false} />
      <HinweisKasten issues={infos} info />
    </>
  );
}

/** Was Körperschaft- und Gewerbesteuer gleich melden (Jahresabschluss, Firmendaten), einmal über beiden Erklärungen */
const geteilt = (data: Data) => teileHinweise(data.kapg!.kst.issues, data.kapg!.gewst.issues);

export function KapgGemeinsameHinweise({ data }: { data: Data }) {
  const { gemeinsam } = geteilt(data);
  if (gemeinsam.length === 0) return null;
  return (
    <section className="stack" style={{ gap: 8 }} aria-label="Hinweise zur Körperschaft- und Gewerbesteuererklärung">
      <p className="small muted" style={{ margin: 0 }}>
        Für die Körperschaft- und die Gewerbesteuererklärung:
      </p>
      <Hinweise issues={gemeinsam} />
    </section>
  );
}

function HinweisText({ issue }: { issue: Hinweis }) {
  return (
    <>
      {issue.text}{" "}
      {issue.link && (
        <Link
          to={issue.link}
          search={issue.link === "/einstellungen" ? { ...(issue.bereich && { bereich: issue.bereich }), ...(issue.feld && { feld: issue.feld }) } : {}}
        >
          {LINK_LABEL[issue.link]}
        </Link>
      )}
    </>
  );
}

function HinweisKasten({ issues, info }: { issues: Hinweis[]; info: boolean }) {
  if (issues.length === 0) return null;
  return (
    <div className={`banner ${info ? "banner-info" : ""}`} role="status">
      <Icon name={info ? "info" : "alert"} />
      {issues.length === 1 ? (
        <span>
          <HinweisText issue={issues[0]!} />
        </span>
      ) : (
        <ul className="banner-list">
          {issues.map((issue) => (
            <li key={issue.text}>
              <HinweisText issue={issue} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Neben dem Titel: übermittelt oder außerhalb abgegeben (#2174) mit Tag, sonst nichts */
function AbgabeStand({ teil }: { teil: Pick<Kapg["kst"], "sent" | "submitted"> }) {
  if (!teil.sent && !teil.submitted) return null;
  return (
    <Status tone="ok" inline>
      {abgabePille({ sent: teil.sent?.createdAt ?? null, submitted: teil.submitted }).text}
    </Status>
  );
}

function Zeile({ label, value, total }: { label: string; value: string; total?: boolean }) {
  return (
    <tr style={total ? { fontWeight: 600 } : undefined}>
      <th scope="row" style={total ? { fontWeight: 600 } : undefined}>
        {label}
      </th>
      <td className="num">{value}</td>
    </tr>
  );
}

/**
 * Rechte Spalte einer Erklärung: Senden über ERiC und, solange nichts übermittelt ist, „Schon anders abgegeben?“ für die
 * Abgabe durch die Steuerberatung (#2174). Ist sie vermerkt, fehlt das Senden; ohne eigene Hersteller-ID steht der Vermerk
 * vorn wie bei der Umsatzsteuer (#2114).
 */
function Senden({ form, data, blocked, sent }: { form: "kst" | "gewst"; data: Data; blocked: boolean; sent: boolean }) {
  const kapg = data.kapg!;
  const vermerkt = kapg[form].submitted;
  const senden = !vermerkt && <SendenKarte form={form} data={data} blocked={blocked} sent={sent} />;
  const ohneSenden = !data.herstellerIdConfigured;
  return (
    <div className="stack">
      {!ohneSenden && senden}
      {!sent && (
        <VermerkAbschnitt
          art={form}
          year={data.year}
          today={data.today}
          berechnet={0}
          vermerkt={vermerkt}
          gesperrt={kapg.closed ? null : `Vermerken geht erst, wenn ${data.year} abgeschlossen ist.`}
        />
      )}
      {ohneSenden && senden}
    </div>
  );
}

function SendenKarte({ form, data, blocked, sent }: { form: "kst" | "gewst"; data: Data; blocked: boolean; sent: boolean }) {
  const router = useRouter();
  const submit = useServerFn(submitKapgReturn);
  const abwarten = useElsterAuftrag();
  const { busy, notice, setNotice, run } = useAction();
  const name = form === "kst" ? "Körperschaftsteuererklärung" : "Gewerbesteuererklärung";
  const kapg = data.kapg!;
  const berichtigung = kapg[form].sent?.iabBerichtigung ?? false;
  return (
    <ElsterSubmit
      setup={data}
      title={berichtigung ? `${name} berichtigen` : `${name} übermitteln`}
      ready={!blocked}
      busy={busy}
      notice={notice}
      lockedHint={
        sent && !berichtigung
          ? "Schon übermittelt. Eine Berichtigung geht über das ELSTER-Portal."
          : kapg.closed
            ? undefined
            : `Echt senden erst, wenn ${data.year} abgeschlossen ist.`
      }
      confirmTitle={berichtigung ? `Berichtigung für ${data.year} verbindlich senden?` : `${name} ${data.year} verbindlich senden?`}
      confirmFacts={[
        { label: "Steuerart", value: name },
        { label: "Zeitraum", value: String(data.year) },
      ]}
      confirmText={`Die ${name} ${data.year} geht verbindlich an das Finanzamt.`}
      footer="„Nur prüfen“ lässt ERiC die Erklärung gegen die Vorgaben des Jahres prüfen, ohne zu senden. Die PIN wird nicht gespeichert."
      onSubmit={(kind, pin) =>
        run(async () => {
          const result = await abwarten(submit({ data: { form, year: data.year, kind, pin, berichtigung } }));
          setNotice(elsterNotice(kind, result, "Übermittelt."));
          await router.invalidate();
        })
      }
    />
  );
}

export function KstSection({ data }: { data: Data }) {
  const k = data.kapg!.kst;
  const w = k.werte;
  const blocked = k.issues.some((i) => i.tone === "fehler");
  return (
    <section className="grid-main jump-target" id="kst" aria-labelledby="kst-heading">
      <div className="card" style={{ gap: 12 }}>
        <h2 id="kst-heading" style={{ margin: 0 }}>
          Körperschaftsteuererklärung <AbgabeStand teil={k} />
        </h2>
        <Hinweise issues={geteilt(data).nurA} />
        {w && (
          <ScrollTable className="report-table">
            <tbody>
              <Zeile label="Einkünfte aus Gewerbebetrieb (Anlage GK, Zeile 300)" value={ganzeEuro(w.einkuenfte)} />
              {w.verlustabzug.sockel + w.verlustabzug.quote > 0 && (
                <Zeile label="Verlustabzug (Anlage Verluste)" value={`−${ganzeEuro(w.verlustabzug.sockel + w.verlustabzug.quote)}`} />
              )}
              <Zeile label="Zu versteuerndes Einkommen" value={ganzeEuro(w.zvE)} total />
              <Zeile label="Körperschaftsteuer 15 %" value={ganzeEuro(w.kst)} total />
              {w.verlust && <Zeile label={`Verbleibender Verlustvortrag zum 31.12.${data.year}`} value={ganzeEuro(w.verlust.ende)} />}
            </tbody>
          </ScrollTable>
        )}
        <p className="small muted" style={{ margin: 0 }}>
          Mit Anlage GK, ZVE, WA, KSt 1 F und, wenn es Verluste gibt, Anlage Verluste; in vollen Euro. Den Solidaritätszuschlag setzt das Finanzamt fest.
        </p>
      </div>
      <Senden form="kst" data={data} blocked={blocked} sent={k.sent !== null} />
    </section>
  );
}

export function GewstSection({ data }: { data: Data }) {
  const g = data.kapg!.gewst;
  const w = g.werte;
  const blocked = g.issues.some((i) => i.tone === "fehler");
  return (
    <section className="grid-main jump-target" id="gewst" aria-labelledby="gewst-heading">
      <div className="card" style={{ gap: 12 }}>
        <h2 id="gewst-heading" style={{ margin: 0 }}>
          Gewerbesteuererklärung <AbgabeStand teil={g} />
        </h2>
        <Hinweise issues={geteilt(data).nurB} />
        {w && (
          <ScrollTable className="report-table">
            <tbody>
              <Zeile label="Gewinn aus Gewerbebetrieb (Zeile 39)" value={formatEuro(w.gewinn)} />
              <Zeile label="Gewerbeertrag (berechnet)" value={formatEuro(w.gewerbeertrag)} />
              <Zeile label="Steuermessbetrag (berechnet)" value={formatEuro(w.messbetrag)} />
              <Zeile label="Gewerbesteuer (berechnet)" value={formatEuro(w.gewst)} total />
            </tbody>
          </ScrollTable>
        )}
        <p className="small muted" style={{ margin: 0 }}>
          Gesendet werden Gewinn, Hinzurechnungen nach § 8 Nr. 1 GewStG in voller Höhe und der Gewerbeverlust des Vorjahres; Messbetrag und Steuer setzen
          Finanzamt und Gemeinde fest.
        </p>
      </div>
      <Senden form="gewst" data={data} blocked={blocked} sent={g.sent !== null} />
    </section>
  );
}

export { KapgAngaben } from "./KapgAngaben.tsx";
