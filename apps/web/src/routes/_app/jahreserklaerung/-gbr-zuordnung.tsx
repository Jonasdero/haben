import { formatEuro } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { GbrPartnerSelect } from "../../../components/GbrPartnerSelect.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import type { Data } from "../../../components/jahreserklaerung/typen.ts";
import { formatDate, formatDateTime } from "../../../lib/format.ts";
import { useAction } from "../../../lib/use-action.ts";
import { useSubmitCheck } from "../../../lib/use-submit-check.ts";
import { assignGbrPartnerFn } from "../../../server/functions/gbr.ts";

type Buchung = NonNullable<Data["gbrZuordnung"]>[number];
type Partner = { number: number; name: string };

/** Betrag einer Buchung als Einlage und/oder Entnahme, etwa „Entnahme 119,00 €“ */
export function bewegungText(b: Pick<Buchung, "einlagen" | "entnahmen">): string {
  const teile = [b.einlagen !== 0 && `Einlage ${formatEuro(b.einlagen)}`, b.entnahmen !== 0 && `Entnahme ${formatEuro(b.entnahmen)}`];
  return teile.filter(Boolean).join(", ");
}

/** Eine Zeile des Protokolls: wer wann wem zugeordnet hat und wem vorher */
export function protokollText(eintrag: Buchung["protokoll"][number], partners: readonly Partner[]): string {
  const name = (number: number | null) => (number === null ? "ohne Gesellschafter" : (partners.find((p) => p.number === number)?.name ?? `Nr. ${number}`));
  const wer = eintrag.createdByName ?? eintrag.createdBy;
  return `${formatDateTime(eintrag.createdAt)}, ${wer}: ${name(eintrag.partnerNumber)} statt ${name(eintrag.previousPartnerNumber)}`;
}

/** Fehler am Auswahlfeld: nichts gewählt oder derselbe Gesellschafter wie bisher */
export function zuordnungFehler(gewaehlt: number | undefined, bisher: number | null): string | null {
  if (gewaehlt === undefined) return "Wähle den Gesellschafter der Einlage oder Entnahme.";
  return gewaehlt === bisher ? "Die Buchung ist diesem Gesellschafter schon zugeordnet." : null;
}

/**
 * Warnung vor dem Zuordnen in einem Jahr mit Vermerk der Anlage EÜR: nicht gesperrt, aber die Feststellung weicht dann ab.
 * Eine Abweichung nennt sie nur, wenn der Vermerk ihren Stand festgehalten hat (#2614).
 */
export function nachAbgabeHinweis(year: number, festgehalten: boolean): string {
  const abweichung = festgehalten
    ? "die Feststellung nennt die Abweichung vom abgegebenen Stand"
    : "die Abweichung vom abgegebenen Stand kann Haben nicht nennen, weil er nicht festgehalten ist";
  return `Die Anlage EÜR ${year} ist als abgegeben vermerkt. Eine Zuordnung ändert danach Feststellung, Kapitalkonten und Vortrag ins Folgejahr; ${abweichung}.`;
}

/**
 * Einlagen und Entnahmen ohne Gesellschafter an der Buchung (#2540), etwa aus dem Import oder von automatisch gebuchten
 * Dauerbelegen: Hier ordnet man sie zu. Die Buchung bleibt, wie sie ist; die Zuordnung steht mit Protokoll daneben.
 */
export function GbrZuordnungSection({
  report: { year, rows: partners, abgegeben },
  buchungen,
  vermerkt,
}: {
  report: Pick<NonNullable<Data["gbr"]>, "year" | "abgegeben"> & { rows: readonly Partner[] };
  buchungen: readonly Buchung[];
  vermerkt: boolean;
}) {
  if (buchungen.length === 0) return null;
  return (
    <section className="card jump-target" id="zuordnung" aria-labelledby="zuordnung-heading">
      <h2 id="zuordnung-heading" style={{ margin: 0 }}>
        Einlagen und Entnahmen zuordnen {year}
      </h2>
      <p className="small muted" style={{ margin: 0, maxWidth: 760 }}>
        Diese Buchungen tragen keinen Gesellschafter, etwa aus einem Import oder von automatisch gebuchten Dauerbelegen. Die Buchung bleibt unverändert; Haben
        hält die Zuordnung daneben fest, mit Datum und wer sie vorgenommen hat. Ein Storno folgt ihr.
      </p>
      {vermerkt && (
        <div className="banner banner-warn" role="note">
          {nachAbgabeHinweis(year, abgegeben !== null)}
        </div>
      )}
      <ul className="stack" style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {buchungen.map((b) => (
          <ZuordnungZeile key={b.entryId} buchung={b} partners={partners} />
        ))}
      </ul>
    </section>
  );
}

function ZuordnungZeile({ buchung, partners }: { buchung: Buchung; partners: readonly Partner[] }) {
  const router = useRouter();
  const assign = useServerFn(assignGbrPartnerFn);
  const { run, notice, busy } = useAction();
  const [partner, setPartner] = useState<number | undefined>(buchung.partnerNumber ?? undefined);
  const titel = `${formatDate(buchung.date)} · ${buchung.description} · ${bewegungText(buchung)}`;
  // Geprüft beim Absenden statt gesperrtem Knopf (DESIGN.md, Gesperrte Knöpfe)
  const { form, error, check } = useSubmitCheck({ partner: zuordnungFehler(partner, buchung.partnerNumber) });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check() || partner === undefined) return;
    void run(async () => {
      await assign({ data: { entryId: buchung.entryId, partnerNumber: partner } });
      await router.invalidate({ sync: true });
    }, "Zugeordnet.");
  }
  return (
    <li className="form-section stack">
      <strong>{titel}</strong>
      {buchung.protokoll.length > 0 && (
        <ul className="small muted" style={{ margin: 0 }} aria-label="Protokoll der Zuordnung">
          {buchung.protokoll.map((eintrag) => (
            <li key={eintrag.version}>{protokollText(eintrag, partners)}</li>
          ))}
        </ul>
      )}
      <form ref={form} className="form-grid" aria-label={`Zuordnen: ${titel}`} onSubmit={submit} noValidate>
        <GbrPartnerSelect partners={partners} value={partner} onChange={setPartner} error={error("partner")} />
        <div className="actions" style={{ alignSelf: "end" }}>
          <button type="submit" className="btn" disabled={busy}>
            {buchung.partnerNumber === null ? "Zuordnen" : "Zuordnung ändern"}
          </button>
        </div>
      </form>
      <NoticeBanner notice={notice} />
    </li>
  );
}
