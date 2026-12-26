import {
  ALLE_PLANPOSTEN,
  liquiditaetsVorschau,
  nachDemEnde,
  ohnePlanposten,
  szenarioKunden,
  verschiebePosten,
  type Cents,
  type Horizont,
  type LiquiditaetsPosten,
  type NachDemEnde,
  type Szenario,
  type Vorschau,
} from "@haben/core";
import { abschlaegePosten } from "./abschlaege.ts";
import { darlehenPosten } from "./darlehen.ts";
import { dauerbelegPosten } from "./dauerbelege.ts";
import { kontostaende, type Kontostaende } from "./konten.ts";
import { ladeKontext } from "./kontext.ts";
import { lohnPostenLaden, type LohnSchalter } from "./lohn.ts";
import { nachzahlungenPosten } from "./nachzahlung.ts";
import { offenePostenPosten } from "./offene-posten.ts";
import { planpostenLaden, type PlanpostenStand } from "./planposten.ts";
import { ladeUmsatzsteuer } from "./umsatzsteuer.ts";
import { vorauszahlungPosten } from "./vorauszahlungen.ts";
import { wiederkehrendPosten } from "./wiederkehrend.ts";

export type { LohnSchalter };

export interface LiquiditaetsBericht {
  vorschau: Vorschau;
  /** Dieselbe Vorschau mit dem gewählten Szenario (#2539); null ohne */
  szenario: { vorschau: Vorschau; nachDemEnde: NachDemEnde } | null;
  /** Kunden mit Eingängen, die ein Szenario verschieben kann */
  kunden: { id: string; name: string }[];
  /** Von Hand eingetragene Zahlungen (#2760), auch abgelaufene */
  planposten: PlanpostenStand[];
  konten: Kontostaende;
  /** Aus den Firmendaten; null = keine Warnung */
  mindestbestand: Cents | null;
  /**
   * Was in der Vorschau fehlt, für den Hinweiskasten der Seite, etwa Einkommensteuer-Vorauszahlungen ohne zugeordnete
   * Zahlung, ein Darlehen ohne zugeordnete Rate, der Lohn eines Teilmonats, Abschläge ohne Leistungszeitraum oder eine
   * Steuerberechnung ohne Angaben
   */
  hinweise: string[];
  /** Schalter „Lohn in der Liquiditätsvorschau“ für die Karte unten auf der Seite */
  lohn: LohnSchalter;
  /** Schalter „Zahlungsverhalten einrechnen“ für die Karte unten auf der Seite */
  zahlungsverhalten: boolean;
}

interface VorschauOptionen {
  ueberfaellige?: boolean | undefined;
  skonto?: boolean | undefined;
  szenario?: Szenario | undefined;
  ohnePlanposten?: string | undefined;
}

/**
 * Liquiditätsvorschau für die Seite Auswertungen › Liquidität (#1381): Kontostände plus offene Posten, Abschläge aus
 * Zahlungsplänen, künftige Dauerbelege und wiederkehrende Rechnungen, Vorauszahlungen, Nachzahlungen der Vorjahre,
 * Darlehensraten, Löhne mit Lohnsteuer und Beiträgen, Planposten und die Umsatzsteuer der noch nicht abgegebenen Zeiträume.
 * Rechnet nur, bucht nichts. `ueberfaellige: false` lässt überfällige Forderungen weg, `skonto: true` nimmt Verbindlichkeiten
 * zum Skonto-Termin (#2538). `szenario` (#2539) und `ohnePlanposten` (#2760: eine ID oder alle) rechnen daneben eine zweite
 * Vorschau; Warnungen und Kennzahlen ohne Szenario bleiben davon unberührt.
 */
export async function liquiditaetsvorschau(
  heute: string,
  horizont: Horizont,
  { ueberfaellige = true, skonto = false, szenario, ohnePlanposten: ohne }: VorschauOptionen = {},
): Promise<LiquiditaetsBericht> {
  const k = await ladeKontext(heute, horizont);
  // Nacheinander: jeder Adapter stellt mehrere Abfragen, gleichzeitig belegten sie den Pool
  const konten = await kontostaende(heute);
  const darlehen = await darlehenPosten(k);
  const lohn = await lohnPostenLaden(k);
  const vorauszahlungen = await vorauszahlungPosten(k);
  const abschlaege = await abschlaegePosten(k);
  const nachzahlungen = await nachzahlungenPosten(k);
  const vonHand = await planpostenLaden(k);
  const posten = [
    ...(await offenePostenPosten(k, { ueberfaellige, skonto })),
    ...abschlaege.posten,
    ...(await dauerbelegPosten(k)),
    ...(await wiederkehrendPosten(k)),
    ...vorauszahlungen.posten,
    ...nachzahlungen.posten,
    ...darlehen.posten,
    ...lohn.posten,
    ...vonHand.posten,
  ];
  // Die Umsatzsteuer rechnet mit der Steuer der übrigen Posten
  const umsatzsteuer = await ladeUmsatzsteuer(k);
  const rechne = (p: readonly LiquiditaetsPosten[]) => liquiditaetsVorschau({ heute, horizont, start: konten.bestand, posten: [...p, ...umsatzsteuer(p)] });
  const vorschau = rechne(posten);
  const verschoben = szenario ? verschiebePosten(posten, szenario, k.bundesland) : posten;
  // Ein alter Link kann einen gelöschten Planposten nennen; dann fehlt nichts, und es gibt kein Szenario
  const weglassen = vonHand.planposten.some((p) => ohne === ALLE_PLANPOSTEN || p.id === ohne) ? ohne : undefined;
  const imSzenario = weglassen ? ohnePlanposten(verschoben, weglassen) : verschoben;
  return {
    vorschau,
    szenario: szenario || weglassen ? { vorschau: rechne(imSzenario), nachDemEnde: nachDemEnde(posten, verschoben, vorschau.bis) } : null,
    kunden: szenarioKunden(vorschau.zeitraeume.flatMap((z) => z.posten)),
    planposten: vonHand.planposten,
    konten,
    mindestbestand: k.mindestbestand,
    hinweise: [...vorauszahlungen.hinweise, ...darlehen.hinweise, ...lohn.hinweise, ...abschlaege.hinweise, ...nachzahlungen.hinweise],
    lohn: lohn.schalter,
    zahlungsverhalten: k.zahlungsverhalten,
  };
}
