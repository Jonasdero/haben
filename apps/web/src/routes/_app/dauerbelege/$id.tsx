import { tabTitel } from "../../../lib/tab-titel.ts";
import { formatEuro } from "@haben/core";
import { Link, createFileRoute, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { DauerbelegForm } from "../../../components/DauerbelegForm.tsx";
import { NewTabLink } from "../../../components/NewTabLink.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { type DauerbelegValues, dauerbelegFormData, zeitraumText } from "../../../lib/dauerbeleg.ts";
import { mitNeuemBetrag, neuerBetragSuche } from "../../../lib/dauerbeleg-neuer-betrag.ts";
import { ohneFremdeKonten } from "../../../lib/dauerbeleg-werte.ts";
import { formatDate, formatDateTime, formatSize } from "../../../lib/format.ts";
import { useAction } from "../../../lib/use-action.ts";
import { getDauerbelegDetail, pruefeVorlagegrundlagen, saveDauerbeleg } from "../../../server/functions/dauerbelege.ts";
import { BeendetFormular } from "./-beendet-formular.tsx";
import { DauerbelegHinweise } from "./-dauerbeleg-hinweise.tsx";
import { useDauerbelegKopf } from "./-dauerbeleg-kopf.tsx";
import { HistorieAngaben } from "./-historie.tsx";

export const Route = createFileRoute("/_app/dauerbelege/$id")({
  validateSearch: neuerBetragSuche,
  loader: ({ params }) => getDauerbelegDetail({ data: params.id }),
  head: ({ loaderData }) => ({ meta: [{ title: tabTitel(loaderData?.vorlage.name ?? "Dauerbeleg") }] }),
  component: DauerbelegDetailPage,
});

const STATUS_TEXT = {
  aktiv: "Aktiv: Haben legt zu jedem Termin einen Beleg zum Prüfen an.",
  pausiert: "Pausiert: Bis zum Fortsetzen entstehen keine Belege. Termine, die in die Pause fallen, legt Haben auch danach nicht an.",
  beendet: "Beendet: Es entstehen keine Belege mehr. Die angelegten bleiben, wie sie sind. Fortsetzen nimmt die Vorlage wieder auf.",
} as const;

function DauerbelegDetailPage() {
  const { vorlage, belege, sevdesk, suppliers, categories, ownAccounts, kostenstellen, kleinunternehmer } = Route.useLoaderData();
  const { rechtsform } = Route.useRouteContext();
  const { betrag } = Route.useSearch();
  const router = useRouter();
  const save = useServerFn(saveDauerbeleg);
  const pruefeVorlage = useServerFn(pruefeVorlagegrundlagen);
  const { busy, notice, run } = useAction();
  // Formular und Block der beendeten Vorlage melden ungespeicherte Änderungen; Pausieren und Fortsetzen fragen dann erst
  // nach (#1805). Beenden stoppt die Vorlage, fortsetzen geht danach wieder (#3111)
  const [dirty, setDirty] = useState(false);

  // Bei beendet steht kein Formular da, in das der Betrag käme
  const { werte: initial, neuerBetrag } = mitNeuemBetrag(dauerbelegWerte({ vorlage, ownAccounts }), vorlage.status === "beendet" ? undefined : betrag);

  const vertrag =
    vorlage.sha256 && vorlage.filename && vorlage.size !== null
      ? { href: `/api/dauerbeleg/${vorlage.id}`, name: vorlage.filename, groesse: formatSize(vorlage.size) }
      : null;
  // Vertragszeitraum der beendeten Vorlage in ihrem Block ohne Formular (#3274); offene zeigen ihn im Kopf
  const zeitraum = zeitraumText(vorlage.startDate, vorlage.endDate);
  const { kopf, leiste } = useDauerbelegKopf({ vorlage, ohneBelege: belege.length === 0, dirty: dirty || Boolean(neuerBetrag?.eingetragen), busy, run });

  const seite = (
    <>
      {sevdesk && (
        <section className="card stack" aria-labelledby="sevdesk-heading">
          <h2 id="sevdesk-heading">Aus sevDesk übernommen</h2>
          <p className="small muted" style={{ margin: 0 }}>
            Vorlage {sevdesk.id}. Prüfe die Angaben, bevor du fortsetzt. Ein neuer Abruf ändert diesen Dauerbeleg nicht.
          </p>
          {sevdesk.hinweise.length > 0 && (
            <ul className="small" style={{ margin: 0 }}>
              {sevdesk.hinweise.map((h) => (
                <li key={h}>{h}</li>
              ))}
            </ul>
          )}
        </section>
      )}
      <section className="card stack" aria-labelledby="belege-heading">
        <h2 id="belege-heading">Angelegte Belege</h2>
        {vorlage.lastRunAt && (
          <p className="small muted" style={{ margin: 0 }}>
            Zuletzt geprüft {formatDateTime(vorlage.lastRunAt)}
          </p>
        )}
        {belege.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            Noch keine. {vorlage.status === "aktiv" ? `Der erste entsteht am ${formatDate(vorlage.nextDate)}.` : ""}
          </p>
        ) : (
          <div className="table">
            {belege.map((beleg) => (
              <Link key={beleg.id} to="/belege/$id" params={{ id: beleg.id }} className="table-row recurring-history-cols">
                <div className="small">{beleg.documentDate ? formatDate(beleg.documentDate) : "–"}</div>
                <HistorieAngaben {...beleg} />
              </Link>
            ))}
          </div>
        )}
      </section>
    </>
  );

  return (
    <>
      {kopf}
      {vorlage.lastError && (
        <div className="banner" role="alert">
          {vorlage.lastError}
        </div>
      )}
      <NoticeBanner notice={notice} />
      <DauerbelegHinweise vorlage={vorlage} ownAccounts={ownAccounts} neuerBetrag={neuerBetrag} />
      <p className="small" style={{ margin: 0 }}>
        {STATUS_TEXT[vorlage.status]}
      </p>
      {vorlage.status === "beendet" ? (
        <div className="editor-grid serie-grid">
          <div className="stack">
            <section className="card stack" aria-label="Dauerbeleg">
              <p style={{ margin: 0 }}>
                {vorlage.supplierName} · {formatEuro(vorlage.amounts.reduce((s, a) => s + a.net + a.tax, 0))} je Beleg
              </p>
              {zeitraum && (
                <p className="small muted" style={{ margin: 0 }}>
                  {zeitraum}
                </p>
              )}
              {vertrag && (
                <p className="small muted" style={{ margin: 0 }}>
                  Vertrag: <NewTabLink href={vertrag.href}>{vertrag.name}</NewTabLink> ({vertrag.groesse})
                </p>
              )}
            </section>
            <BeendetFormular
              key={vorlage.updatedAt.toISOString()}
              vorlage={vorlage}
              hatDatei={Boolean(vorlage.sha256)}
              busy={busy}
              run={run}
              onDirtyChange={setDirty}
            />
          </div>
          <div className="stack">{seite}</div>
        </div>
      ) : (
        <DauerbelegForm
          // Mit Millisekunden: String(Date) endet bei der Sekunde, zwei Aktionen in derselben Sekunde ließen das Formular stehen
          key={vorlage.updatedAt.toISOString()}
          initial={initial}
          stammdaten={{ suppliers, categories, ownAccounts, kostenstellen, kleinunternehmer, rechtsform }}
          vorlage={{ isNew: false, withoutFile: !vorlage.sha256, vertrag, laeuft: vorlage.status === "aktiv" }}
          busy={busy}
          run={run}
          erfolg="Gespeichert. Die Änderung gilt für künftige Belege."
          seite={seite}
          onDirtyChange={setDirty}
          // Sichtcheck vor dem Sperren (#3386): nur bei neuer Datei; die Originale der bisherigen Datei sind längst in Vorlage
          sichtcheck={async (file) => {
            if (!file) return [];
            const daten = new FormData();
            daten.set("datei", file);
            return (await pruefeVorlage({ data: daten })).treffer;
          }}
          onSubmit={async (values, file) => {
            await save({ data: dauerbelegFormData(vorlage.id, values, file) });
            // Der Betrag aus der Adresse ist damit erledigt; sonst stünde er nach dem Speichern wieder im Formular (#4053)
            if (betrag !== undefined)
              await router.navigate({ to: "/dauerbelege/$id", params: { id: vorlage.id }, search: {}, replace: true, resetScroll: false });
            await router.invalidate({ sync: true });
          }}
        />
      )}
      {leiste}
    </>
  );
}

/** Anfangswerte des Dauerbeleg-Formulars aus der geladenen Vorlage */
function dauerbelegWerte({ vorlage, ownAccounts }: Pick<Awaited<ReturnType<typeof getDauerbelegDetail>>, "vorlage" | "ownAccounts">): DauerbelegValues {
  return {
    name: vorlage.name,
    supplierName: vorlage.supplierName,
    supplierUstId: vorlage.supplierUstId,
    supplierContactId: vorlage.supplierContactId,
    reference: vorlage.reference,
    payment: vorlage.payment,
    amounts: ohneFremdeKonten(
      vorlage.amounts.map((a) => ({ ...a, taxRate: a.taxRate as 1900 | 700 | 0 })),
      ownAccounts,
    ),
    taxShown: vorlage.taxShown,
    kleinbetrag: vorlage.kleinbetrag,
    note: vorlage.note,
    recurrence: vorlage.recurrence,
    nextDate: vorlage.nextDate,
    anchorDay: vorlage.anchorDay,
    startDate: vorlage.startDate ?? "",
    endDate: vorlage.endDate,
    dueDays: vorlage.dueDays,
  };
}
