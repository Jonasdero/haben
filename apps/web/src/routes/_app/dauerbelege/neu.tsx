import { tabTitel } from "../../../lib/tab-titel.ts";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { ActionBar } from "../../../components/ActionBar.tsx";
import { DAUERBELEG_FORM_ID, DauerbelegForm } from "../../../components/DauerbelegForm.tsx";
import { Icon } from "../../../components/Icon.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { dauerbelegFormData } from "../../../lib/dauerbeleg.ts";
import { type DauerbelegValues, leererDauerbeleg } from "../../../lib/dauerbeleg-werte.ts";
import { formatDate } from "../../../lib/format.ts";
import { useAction } from "../../../lib/use-action.ts";
import { getDauerbelegForm, pruefeVorlagegrundlagen, saveDauerbeleg } from "../../../server/functions/dauerbelege.ts";

export const Route = createFileRoute("/_app/dauerbelege/neu")({
  /**
   * beleg: Dauerbeleg aus diesem Beleg vorbelegen (#3298); ungültige oder unpassende id → leeres Formular. Kein Längenrand:
   * Eine zu lange Kennung scheitert nicht an der Suche, sondern an derselben Prüfung wie jeder Unsinn
   */
  validateSearch: z.object({
    beleg: z.union([z.string(), z.number()]).transform(String).optional(),
    /** umsatz: aus der regelmäßigen Abbuchung vorbelegen, zu der dieser Umsatz gehört (#4063); sonst wie `beleg` */
    umsatz: z.union([z.string(), z.number()]).transform(String).optional(),
  }),
  loaderDeps: ({ search }) => ({ beleg: search.beleg ?? null, umsatz: search.umsatz ?? null }),
  loader: ({ deps }) => getDauerbelegForm({ data: deps }),
  head: () => ({ meta: [{ title: tabTitel("Neuer Dauerbeleg") }] }),
  component: NewDauerbelegPage,
});

function NewDauerbelegPage() {
  const { suppliers, categories, ownAccounts, kostenstellen, kleinunternehmer, today, vorlage, ausUmsatz } = Route.useLoaderData();
  const { rechtsform } = Route.useRouteContext();
  const navigate = useNavigate();
  const save = useServerFn(saveDauerbeleg);
  const pruefeVorlage = useServerFn(pruefeVorlagegrundlagen);
  const { busy, notice, run } = useAction();
  // Anfangswerte aus dem Beleg (#3298), sonst das leere Formular; die Datei des Belegs wird nicht hochgeladen
  const initial: DauerbelegValues = vorlage?.initial ?? ausUmsatz?.initial ?? leererDauerbeleg(today);
  // Oben und am Handy in der Leiste unten (DESIGN.md, Beleg-Editoren)
  const anlegen = (
    <button type="submit" form={DAUERBELEG_FORM_ID} className="btn btn-primary" disabled={busy}>
      Dauerbeleg anlegen
    </button>
  );
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/dauerbelege">Dauerbelege</Link> › Neu
          </div>
          <h1>Neuer Dauerbeleg</h1>
        </div>
        <div className="actions editor-actions">{anlegen}</div>
      </div>
      <NoticeBanner notice={notice} />
      {vorlage && (
        <p className="small" style={{ margin: 0 }}>
          Vorbelegt aus dem{" "}
          <Link to="/belege/$id" params={{ id: vorlage.belegId }}>
            Beleg
          </Link>
          . Nach dem Speichern trägt er den Zustand „In Vorlage übernommen“.
        </p>
      )}
      {vorlage?.hinweis && (
        <div className="banner" role="status">
          <Icon name="alert" />
          <span>{vorlage.hinweis}</span>
        </div>
      )}
      {!vorlage && ausUmsatz && <AusAbbuchung beleg={ausUmsatz.beleg} liegtZurueck={ausUmsatz.initial.nextDate < today} />}
      <DauerbelegForm
        key={vorlage?.belegId ?? ausUmsatz?.transactionId ?? "neu"}
        initial={initial}
        stammdaten={{ suppliers, categories, ownAccounts, kostenstellen, kleinunternehmer, rechtsform }}
        vorlage={{ isNew: true, ...(vorlage ? { datei: vorlage.datei, satzOffen: vorlage.hinweis !== null } : {}) }}
        busy={busy}
        run={run}
        // Sichtcheck vor dem Sperren (#3386): aus dem Beleg oder aus der gewählten Datei, gespeichert wird dabei nichts
        sichtcheck={async (file) => {
          const daten = new FormData();
          if (vorlage?.belegId) daten.set("beleg", vorlage.belegId);
          else if (file) daten.set("datei", file);
          else return [];
          return (await pruefeVorlage({ data: daten })).treffer;
        }}
        onSubmit={async (values, file) => {
          const result = await save({ data: dauerbelegFormData(null, values, file, vorlage?.belegId ?? null) });
          await navigate({ to: "/dauerbelege/$id", params: { id: result.id } });
        }}
      />
      <ActionBar>{anlegen}</ActionBar>
    </>
  );
}

/** Woher die Angaben kommen, wenn das Formular aus einer regelmäßigen Abbuchung vorbelegt ist (#4063) */
function AusAbbuchung({ beleg, liegtZurueck }: { beleg: { id: string; datum: string | null } | null; liegtZurueck: boolean }) {
  return (
    <p className="small" style={{ margin: 0 }}>
      Vorbelegt aus der regelmäßigen Abbuchung
      {beleg && (
        <>
          {" "}
          und ihrem letzten{" "}
          <Link to="/belege/$id" params={{ id: beleg.id }}>
            Beleg
          </Link>
          {beleg.datum && ` vom ${formatDate(beleg.datum)}`}
        </>
      )}
      . Lade den Vertrag oder die Dauerrechnung hoch und prüfe, ob dieses Dokument die Umsatzsteuer ausweist.
      {liegtZurueck && " Der nächste Termin liegt schon zurück: Nach dem Speichern legt Haben innerhalb einer Stunde auch die Belege seitdem an."}
    </p>
  );
}
