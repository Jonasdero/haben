import { tabTitel } from "../../lib/tab-titel.ts";
import { formatEuro, periodKey, periodLabel } from "@haben/core";
import { Link, createFileRoute } from "@tanstack/react-router";
import { daysUntil, formatDate, formatDateTime, formatLongDate } from "../../lib/format.ts";
import { EricHinweis } from "../../components/EricHinweis.tsx";
import { EuSchwelleHinweise } from "../../components/EuSchwelleHinweise.tsx";
import { KleinunternehmerHinweise } from "../../components/KleinunternehmerHinweise.tsx";
import { shownAtFirst } from "../../components/TrimmedList.tsx";
import {
  UebersichtAufgaben,
  angebotAufgaben,
  belegeAufgaben,
  dauerbelegAufgaben,
  fristAufgaben,
  mindestbestandAufgaben,
  ordneAufgaben,
  type Todo,
} from "../../components/UebersichtAufgaben.tsx";
import { umsatzsteuerAufgaben, voranmeldungStand } from "../../components/uebersicht-umsatzsteuer.ts";
import { UebersichtAnpassen } from "../../components/UebersichtAnpassen.tsx";
import { UebersichtKarten, type KartenInhalt } from "../../components/UebersichtKarten.tsx";
import { LetzteRechnungen } from "../../components/UebersichtRechnungen.tsx";
import { LetzteVoranmeldungen } from "../../components/UebersichtVoranmeldungen.tsx";
import { UebersichtKennzahlen, ohneKennzahlen, type UebersichtDaten } from "../../components/UebersichtKennzahlen.tsx";
import { getBackupStatus } from "../../server/functions/backup.ts";
import { getDauerbelegPreise } from "../../server/functions/bank-dauerbelege.ts";
import { getInvoiceSummary } from "../../server/functions/invoices.ts";
import { getMindestbestandWarnung } from "../../server/functions/liquiditaet.ts";
import { getExpiringQuotes } from "../../server/functions/quotes.ts";
import { getOverviewCards } from "../../server/functions/uebersicht.ts";
import { getOverview } from "../../server/functions/vat.ts";
import { einrichtungsAufgaben } from "../../lib/einrichtung.ts";
import { offeneAfaText } from "../../lib/offene-afa.ts";
import { ermutigung, gruss } from "../../lib/begruessung.ts";
import { useBereichAktiv } from "../../lib/use-bereich.ts";
import styles from "../../styles/uebersicht.css?url";

export const Route = createFileRoute("/_app/")({
  loader: async () => {
    const [vat, invoices, backup, mindestbestand, angebote, dauerbelegPreise, karten] = await Promise.all([
      getOverview(),
      getInvoiceSummary(),
      getBackupStatus(),
      getMindestbestandWarnung(),
      getExpiringQuotes(),
      getDauerbelegPreise(),
      getOverviewCards(),
    ]);
    return { ...vat, invoices, backup, mindestbestand, angebote, dauerbelegPreise, karten };
  },
  head: () => ({ meta: [{ title: tabTitel("Übersicht") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: OverviewPage,
});

const BESCHEID_LABEL: Record<string, string> = {
  ESB: "Steuerbescheid",
  DivaBescheidESt: "Einkommensteuerbescheid",
  DivaBescheidUSt: "Umsatzsteuerbescheid",
  DivaBescheidGewSt: "Gewerbesteuer-Messbescheid",
  DivaBescheidKSt: "Körperschaftsteuerbescheid",
  DivaBescheidFEIN: "Feststellungsbescheid",
  DivaSonstigerVA: "Bescheid",
};

/** Vor der nächsten Leistung klären: Reverse Charge und die steuerfreie Lieferung brauchen eine gültige Nummer (#1489) */
function ustIdAufgaben(ungueltig: { contactId: string; kontakt: string; nummer: string; meldung: string }[]): Todo[] {
  return ungueltig.map((u) => ({
    id: `ustid-${u.nummer}`,
    title: `USt-IdNr. von ${u.kontakt} laut BZSt nicht gültig`,
    detail: `${u.nummer}: ${u.meldung}`,
    action: "Ansehen",
    tone: "warn",
    to: "/kontakte/$id",
    kontakt: u.contactId,
  }));
}

/** Was im Bankabgleich zu tun ist: Geldtransit und offene Umsätze */
function bankAufgaben(data: UebersichtDaten): Todo[] {
  const todos: Todo[] = [];
  if (data.transit !== 0) {
    todos.push({
      title: "Geldtransit nicht ausgeglichen",
      detail: `${formatEuro(Math.abs(data.transit))} ${data.transit > 0 ? "abgegangen, aber auf keinem deiner Konten angekommen" : "angekommen, ohne dass es woanders abgegangen ist"}: Beim Geldtransit, dem Geld zwischen deinen eigenen Konten, fehlt die Gegenbuchung`,
      action: "Zur Bank",
      tone: "warn",
      to: "/bank",
    });
  }
  for (const provider of data.invoices.bank.filter((a) => a.staleOpenCount > 0)) {
    todos.push({
      id: provider.id,
      title: `${provider.name}: ${provider.staleOpenCount} ${provider.staleOpenCount === 1 ? "Umsatz" : "Umsätze"} seit über zwei Wochen offen`,
      detail: "Zahlungen, Gebühren oder Auszahlungen beim Zahlungsdienstleister noch nicht zugeordnet",
      action: "Zuordnen",
      tone: "info",
      to: "/bank",
      konto: provider.id,
    });
  }
  const openBank = data.invoices.bank.reduce((sum, a) => sum + a.openCount, 0);
  if (openBank > 0) {
    todos.push({
      title: `${openBank} ${openBank === 1 ? "Bankumsatz" : "Bankumsätze"} ohne Zuordnung`,
      detail: data.invoices.bank
        .filter((a) => a.openCount > 0)
        .map((a) => a.name)
        .join(" und "),
      action: "Zuordnen",
      tone: "info",
      to: "/bank",
    });
  }
  return todos;
}

/**
 * Was in den Einstellungen fehlt: Firmendaten, ELSTER-Zertifikat und Backup. Ohne `elsterHinweise` (die Steuerberatung gibt
 * die Meldungen ab, #3248) fehlt die Aufgabe, ein Zertifikat zu hinterlegen; ein hinterlegtes meldet weiter seinen Ablauf
 */
function einstellungsAufgaben(data: UebersichtDaten, backup: Awaited<ReturnType<typeof getBackupStatus>>, elsterHinweise: boolean): Todo[] {
  const todos: Todo[] = [];
  const certificateDays = data.certificate?.validUntil ? daysUntil(data.certificate.validUntil) : null;
  if (data.companyIssues.length > 0 && !data.kleinunternehmer) {
    const detail = data.companyIssues.join(" ");
    todos.push({ title: "Firmendaten vervollständigen", detail, action: "Ergänzen", tone: "warn", to: "/einstellungen", bereich: "firma" });
  }
  if (!data.certificate) {
    if (!data.kleinunternehmer && elsterHinweise)
      todos.push({
        title: "ELSTER-Zertifikat hinterlegen",
        detail: "Die .pfx-Datei aus Mein ELSTER wird zum Senden gebraucht",
        action: "Hochladen",
        tone: "neutral",
        to: "/einstellungen",
        bereich: "elster",
      });
  } else if (certificateDays !== null && certificateDays <= 30) {
    todos.push({
      title: certificateDays < 0 ? "ELSTER-Zertifikat abgelaufen" : "ELSTER-Zertifikat läuft bald ab",
      detail: `Gültig bis ${formatDate(data.certificate.validUntil!)}`,
      frist: data.certificate.validUntil!,
      action: "Erneuern",
      tone: "warn",
      to: "/einstellungen",
      bereich: "elster",
    });
  }

  for (const { kind, run } of backup.failed) {
    todos.push({
      title: kind === "backup" ? "Backup fehlgeschlagen" : "Test-Restore fehlgeschlagen",
      detail: `${formatDateTime(run.at)}${run.message ? ` · ${run.message}` : ""}`,
      action: "Ansehen",
      tone: "warn",
      to: "/einstellungen",
      bereich: "betrieb",
    });
  }
  if (backup.overdue) {
    todos.push({
      title: "Backup überfällig",
      detail: backup.lastBackup ? `Letztes erfolgreiches Backup ${formatDateTime(backup.lastBackup.at)}` : "Noch kein erfolgreiches Backup",
      action: "Ansehen",
      tone: "warn",
      to: "/einstellungen",
      bereich: "betrieb",
    });
  } else if (backup.state === "keins") {
    todos.push({
      title: "Backup einrichten",
      detail: "Noch kein Backup eingetragen",
      action: "Ansehen",
      tone: "neutral",
      to: "/einstellungen",
      bereich: "betrieb",
    });
  }
  return todos;
}

/** Abschreibung und Privatnutzung abgeschlossener Jahre, je Jahr eine Aufgabe */
function afaAufgaben(offen: { year: number; count: number; vehicles: number }[]): Todo[] {
  return offen.map((afa) => ({
    id: `afa-${afa.year}`,
    title: afa.count > 0 ? `${afa.vehicles > 0 ? "AfA und Privatnutzung" : "Abschreibung (AfA)"} ${afa.year} buchen` : `Privatnutzung ${afa.year} buchen`,
    detail: `Noch nicht gebucht für ${offeneAfaText({ anlagen: afa.count, fahrzeuge: afa.vehicles })}`,
    action: "Öffnen",
    tone: "info",
    to: "/anlagen",
  }));
}

function OverviewPage() {
  const data = Route.useLoaderData();
  const { user, einrichtung } = Route.useRouteContext();
  const jetzt = new Date();
  const key = periodKey(data.period);
  const stand = voranmeldungStand(data);
  const { sent, vatRequired, ueberfaellig, showVatPeriod } = stand;

  const schreiben = useBereichAktiv("rechnungserstellung");
  const mahnwesen = useBereichAktiv("mahnwesen");
  const elsterHinweise = useBereichAktiv("elsterhinweise");
  const angebote = useBereichAktiv("/angebote");
  const todos: Todo[] = [...einrichtungsAufgaben(einrichtung), ...ustIdAufgaben(data.ustIdUngueltig)];
  todos.push(
    ...fristAufgaben(data.fristenUeberfaellig, ueberfaellig),
    ...umsatzsteuerAufgaben(data, stand),
    ...mindestbestandAufgaben(data.mindestbestand),
    ...(angebote ? angebotAufgaben(data.angebote) : []),
    ...dauerbelegAufgaben(data.dauerbelegPreise),
    ...bankAufgaben(data),
  );
  if (data.invoices.overdueCount > 0) {
    todos.push({
      title: `${data.invoices.overdueCount} ${data.invoices.overdueCount === 1 ? "Rechnung" : "Rechnungen"} überfällig`,
      detail: "Zahlungseingang prüfen oder erinnern",
      action: mahnwesen ? "Mahnen" : "Ansehen",
      tone: "warn",
      to: mahnwesen ? "/rechnungen/mahnwesen" : "/rechnungen",
    });
  }
  for (const appeal of data.appeals) {
    const days = daysUntil(appeal.fristende);
    todos.push({
      id: `bescheid-${appeal.id}`,
      title: `Bescheid ${appeal.veranlagungszeitraum ? `${appeal.veranlagungszeitraum} ` : ""}prüfen`,
      detail: `${BESCHEID_LABEL[appeal.datenart] ?? "Bescheid"} · Einspruch bis ${formatDate(appeal.fristende)}`,
      frist: appeal.fristende,
      action: "Ansehen",
      tone: days <= 7 ? "warn" : "info",
      to: "/finanzamt",
      erledigen: { id: appeal.id },
    });
  }
  todos.push(...afaAufgaben(data.afaPending));
  if (data.invoices.drafts > 0) {
    todos.push({
      title: `${data.invoices.drafts} ${data.invoices.drafts === 1 ? "Rechnungsentwurf" : "Rechnungsentwürfe"}`,
      detail: "Noch nicht festgeschrieben",
      action: "Öffnen",
      tone: "neutral",
      to: "/rechnungen",
    });
  }
  todos.push(...belegeAufgaben(data.belegeOffen), ...einstellungsAufgaben(data, data.backup, elsterHinweise));

  const geordnet = ordneAufgaben(todos);
  const satz = ermutigung(jetzt, geordnet.length === 0);
  // Steht die Voranmeldung nicht unter den sichtbaren Aufgaben (gesendet, keine Pflicht oder hinter „n weitere“), bleibt der Weg hier
  const voranmeldungOffen = geordnet.slice(0, shownAtFirst(geordnet.length)).some((todo) => todo.to === "/umsatzsteuer/$zeitraum");
  const inhalt: KartenInhalt = {
    kennzahlen: ohneKennzahlen(data, stand.vorStart) ? null : <UebersichtKennzahlen data={data} stand={stand} />,
    voranmeldungen: vatRequired || data.recent.length > 0 ? <LetzteVoranmeldungen data={data} elsterHinweise={elsterHinweise} /> : null,
    rechnungen: <LetzteRechnungen recent={data.invoices.recent} schreiben={schreiben} />,
  };

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{formatLongDate(jetzt)}</div>
          <h1>{gruss(user.name, jetzt)}</h1>
          {/* Am Handy steht der Satz im Kopf über den Knöpfen, sonst darunter im Fluss (DESIGN.md, Seitenkopf) */}
          <p className="begruessung begruessung-kopf">{satz}</p>
        </div>
        <div className="actions">
          {showVatPeriod && !voranmeldungOffen && (
            <Link to="/umsatzsteuer/$zeitraum" params={{ zeitraum: key }} className="btn btn-ghost">
              Voranmeldung {periodLabel(data.period)}
              {sent && " · abgegeben"}
            </Link>
          )}
          <UebersichtAnpassen karten={data.karten} inhalt={inhalt} />
          {schreiben && (
            <Link to="/rechnungen/neu" className="btn btn-primary">
              Neue Rechnung
            </Link>
          )}
        </div>
      </div>

      <p className="begruessung begruessung-fluss">{satz}</p>

      {data.mode === "simuliert" && vatRequired && elsterHinweise && <EricHinweis />}

      {data.kleinunternehmerStand && <KleinunternehmerHinweise stand={data.kleinunternehmerStand} />}

      {data.euSchwelle && <EuSchwelleHinweise {...data.euSchwelle} zeitraum={data.laufenderZeitraum} />}

      <UebersichtAufgaben geordnet={geordnet} zeitraum={key} />

      <UebersichtKarten karten={data.karten} inhalt={inhalt} />
    </>
  );
}
