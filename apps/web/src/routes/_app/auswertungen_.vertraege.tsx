import { EXPENSE_CATEGORIES, formatEuro } from "@haben/core";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { z } from "zod/mini";
import { AbbuchungsreihenKarte } from "../../components/Abbuchungsreihe.tsx";
import { KennzahlKarte } from "../../components/KennzahlKarte.tsx";
import { FilterLeiste, zaehlerText } from "../../components/ListenFilter.tsx";
import { MarkenprofilFilter } from "../../components/MarkenprofilFilter.tsx";
import { VertragsTabelle } from "../../components/VertragsTabelle.tsx";
import { kategorienDerVorlage } from "../../lib/dauerbeleg.ts";
import { siehtSeite } from "../../lib/rollen.ts";
import { tabTitel } from "../../lib/tab-titel.ts";
import { getVertragsBericht } from "../../server/functions/reports.ts";
import type { VertragsBericht } from "../../server/modules/auswertungen/index.ts";
import styles from "../../styles/auswertungen.css?url";
import vertraegeStyles from "../../styles/vertraege.css?url";

/*
 * Auswertungen › Verträge (#3887): was wiederkehrende Rechnungen und Dauerbelege im Monat fest einbringen und kosten. Die
 * Kennzahlen gelten immer für die ganze Firma, der Filter nach Markenprofil nur für die Liste der Einnahmen.
 */

export const Route = createFileRoute("/_app/auswertungen_/vertraege")({
  validateSearch: z.object({
    /** Id eines Markenprofils (#245); eine unbekannte filtert nicht */
    marke: z.optional(z.uuid()),
  }),
  loader: () => getVertragsBericht(),
  head: () => ({ meta: [{ title: tabTitel("Verträge") }], links: [styles, vertraegeStyles].map((href) => ({ rel: "stylesheet", href })) }),
  component: VertraegePage,
});

const KATEGORIEN = new Map<string, string>(Object.entries(EXPENSE_CATEGORIES).map(([key, { label }]) => [key, label]));

function VertraegePage() {
  const { summen, einnahmen, ausgaben, markenprofile, abbuchungsreihen } = Route.useLoaderData();
  const { marke } = Route.useSearch();
  const profil = markenprofile.length > 1 ? markenprofile.find((p) => p.id === marke) : undefined;
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/auswertungen">Auswertungen</Link> › Verträge
          </div>
          <h1>Verträge</h1>
        </div>
      </div>
      <p className="muted small intro-absatz" style={{ margin: 0 }}>
        Aktive wiederkehrende Rechnungen und Dauerbelege, auf den Monat umgerechnet. Einnahmen stehen netto da, Ausgaben ohne die Vorsteuer, die du abziehen
        kannst.
      </p>
      <div className="grid-3">
        <KennzahlKarte label="Feste Einnahmen je Monat" cent={summen.einnahmen.monat} detail={`${formatEuro(summen.einnahmen.jahr)} im Jahr`} />
        <KennzahlKarte label="Feste Ausgaben je Monat" cent={summen.ausgaben.monat} detail={`${formatEuro(summen.ausgaben.jahr)} im Jahr`} />
        <KennzahlKarte label="Differenz je Monat" cent={summen.differenz.monat} detail={`${formatEuro(summen.differenz.jahr)} im Jahr`} />
      </div>
      <AbbuchungsreihenKarte reihen={abbuchungsreihen} />
      {markenprofile.length > 1 && einnahmen.length > 0 && <MarkenFilter markenprofile={markenprofile} einnahmen={einnahmen} profil={profil} />}
      <Einnahmen einnahmen={einnahmen} profil={profil} />
      <Ausgaben ausgaben={ausgaben} />
    </>
  );
}

type Markenprofil = VertragsBericht["markenprofile"][number];

const einnahmenDesProfils = (einnahmen: VertragsBericht["einnahmen"], profil: Markenprofil | undefined) =>
  profil ? einnahmen.filter((v) => v.markenprofilId === profil.id) : einnahmen;

function MarkenFilter({
  markenprofile,
  einnahmen,
  profil,
}: Pick<VertragsBericht, "markenprofile" | "einnahmen"> & {
  profil: Markenprofil | undefined;
}) {
  const navigate = useNavigate({ from: Route.fullPath });
  const waehlbar = markenprofile.filter((p) => p === profil || einnahmen.some((v) => v.markenprofilId === p.id));
  const anzahl = einnahmenDesProfils(einnahmen, profil).length;
  return (
    <FilterLeiste label="Einnahmen filtern" zaehler={zaehlerText(anzahl, einnahmen.length, ["feste Einnahme", "feste Einnahmen", "festen Einnahmen"])}>
      <MarkenprofilFilter profile={waehlbar} gewaehlt={profil?.id} onWahl={(marke) => void navigate({ search: { marke }, resetScroll: false })} />
    </FilterLeiste>
  );
}

function Einnahmen({ einnahmen, profil }: { einnahmen: VertragsBericht["einnahmen"]; profil: Markenprofil | undefined }) {
  const { user } = Route.useRouteContext();
  const zeilen = einnahmenDesProfils(einnahmen, profil).map((v) => ({ ...v, unterName: v.kunde }));
  return (
    <section className="card vertraege-karte" aria-labelledby="vertraege-einnahmen">
      <h2 id="vertraege-einnahmen">Feste Einnahmen</h2>
      {profil && zeilen.length > 0 && (
        <p className="muted small" style={{ marginTop: 0 }}>
          Nur Verträge mit dem Markenprofil „{profil.name}“. Die drei Zahlen oben gelten für die ganze Firma.
        </p>
      )}
      {zeilen.length > 0 ? (
        <VertragsTabelle
          name="Feste Einnahmen"
          zeilen={zeilen}
          link={(v) =>
            siehtSeite(user.role, `/rechnungen/wiederkehrend/${v.id}`) ? (
              <Link to="/rechnungen/wiederkehrend/$id" params={{ id: v.id }}>
                {v.name}
              </Link>
            ) : (
              v.name
            )
          }
        />
      ) : profil ? (
        <p className="muted" style={{ margin: 0 }}>
          Keine Verträge mit dem Markenprofil „{profil.name}“. <Link to="/auswertungen/vertraege">Filter zurücksetzen</Link>
        </p>
      ) : (
        <p className="muted" style={{ margin: 0 }}>
          Hier stehen aktive wiederkehrende Rechnungen, anzulegen unter{" "}
          {siehtSeite(user.role, "/rechnungen/wiederkehrend") ? (
            <Link to="/rechnungen/wiederkehrend">Rechnungen › Wiederkehrend</Link>
          ) : (
            "Rechnungen › Wiederkehrend"
          )}
          .
        </p>
      )}
    </section>
  );
}

function Ausgaben({ ausgaben }: { ausgaben: VertragsBericht["ausgaben"] }) {
  const { user } = Route.useRouteContext();
  const zeilen = ausgaben.map((v) => ({
    ...v,
    unterName: [v.lieferant, kategorienDerVorlage(v.amounts, KATEGORIEN), v.privat !== 0 && `dazu ${formatEuro(v.privat)} privat je Termin`]
      .filter(Boolean)
      .join(" · "),
  }));
  return (
    <section className="card vertraege-karte" aria-labelledby="vertraege-ausgaben">
      <h2 id="vertraege-ausgaben">Feste Ausgaben</h2>
      {zeilen.length > 0 ? (
        <VertragsTabelle
          name="Feste Ausgaben"
          zeilen={zeilen}
          link={(v) =>
            siehtSeite(user.role, `/dauerbelege/${v.id}`) ? (
              <Link to="/dauerbelege/$id" params={{ id: v.id }}>
                {v.name}
              </Link>
            ) : (
              v.name
            )
          }
        />
      ) : (
        <p className="muted" style={{ margin: 0 }}>
          Hier stehen aktive Dauerbelege, etwa für Miete oder Versicherung, anzulegen unter{" "}
          {siehtSeite(user.role, "/dauerbelege") ? <Link to="/dauerbelege">Dauerbelege</Link> : "Dauerbelege"}.
        </p>
      )}
    </section>
  );
}
