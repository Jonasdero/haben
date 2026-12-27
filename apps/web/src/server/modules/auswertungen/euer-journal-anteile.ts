import { euerKostenanteile, istAusbuchung, istEuerSteueranteil, saldierterKostenstand, zahlungsStand, type BasisPoints, type Kontenrahmen } from "@haben/core";
import { satzZumErloesSchluessel } from "../rechnungen/index.ts";
import { ohneKostenstelle } from "./euer-beleg-kosten.ts";
import type { KorrigierteRechnung, Verrechnung } from "./euer-journal-ausgleiche.ts";
import type { Buchung, Zeile } from "./euer-journal-buchungen.ts";
import {
  gebuchtVor4180,
  kostenDerAusbuchung,
  kostenNachVorlagen,
  kostenZusammen,
  nachSteuerVerteilt,
  naechster,
  offenerSaldo,
  standBei,
  standWieGebucht,
  steuerJeSchluessel,
  umhaengungGetrennt,
  verrechneStand,
  vorlagenFuer,
  type Kostenanteile,
  type Rahmen,
  type Stand,
} from "./euer-journal-stand.ts";
import { mitgezogen, umgehaengt, type Damals, type Sicht } from "./euer-journal-umgehaengt.ts";
import { berichtigungen, bringtNichts, jeGegenrechnung, verrechnetNach, type Ereignis } from "./euer-journal-zwischenstand.ts";

export type Rechnungskosten = Map<string, Kostenanteile>;

/** Zeile einer Rechnung; `neuerSatz`, wenn erst eine Gegenrechnung ihren Steuersatz einführt (mitNeuenSaetzen) */
type RechnungsZeile = Zeile & { neuerSatz?: BasisPoints | undefined };

const zeilenSchluessel = (z: Zeile) => `${z.account}|${z.taxCode ?? ""}`;

/**
 * Zeilen der Rechnung und je eine leere für jede Zeile der Gegenrechnungen mit einem Steuersatz, den die Rechnung nicht hat:
 * Eine Korrektur berichtigt 19 % auf 7 % (#3862). Erst darauf kann restNachVerrechnungen dieses Entgelt stellen. Ob die Rechnung
 * einen Satz hat, sagen ihre Erlöse: Die Umsatzsteuer dazu bucht bei einem Anzahlungsplan schon die Korrektur auf die Rechnung.
 * Auch diese Steuerzeile trägt deshalb `neuerSatz` und gilt nicht für Zahlungen, die ohne ihn gebucht sind.
 */
export function mitNeuenSaetzen(kr: Kontenrahmen, zeilen: Zeile[], verrechnungen: readonly Verrechnung[]): RechnungsZeile[] {
  const erloese = zeilen.filter((z) => !istEuerSteueranteil(kr, z, "sonst"));
  const saetze = new Set(erloese.flatMap((z) => (z.taxCode ? [satzZumErloesSchluessel(z.taxCode)] : [])));
  const neuerSatz = ({ taxCode }: Zeile) => {
    const satz = taxCode ? satzZumErloesSchluessel(taxCode) : undefined;
    return satz === undefined || saetze.has(satz) ? undefined : satz;
  };
  const neu = new Map<string, RechnungsZeile>();
  for (const z of verrechnungen.flatMap((v) => v.zeilen)) {
    const satz = neuerSatz(z);
    if (satz !== undefined) neu.set(zeilenSchluessel(z), { ...z, debit: 0, credit: 0, kostenanteile: undefined, neuerSatz: satz });
  }
  return [...zeilen.map((z) => ({ ...z, neuerSatz: neuerSatz(z) })), ...neu.values()];
}

/**
 * Zeilen und offener Posten einer Rechnung nach ihren Verrechnungen: Eine Verrechnung nimmt das Entgelt der Gegenrechnung
 * weg, also deren Anteil an den Zeilen; über den Rest verteilen sich die Zahlungen. Ohne diesen Schritt teilt die EÜR eine
 * Zahlung über die volle Rechnung, während die Voranmeldung sie über den Rest teilt (#877, Befund 3).
 *
 * `traegt` sagt, ob ein neuer Satz (mitNeuenSaetzen) für die Zahlung zählt, für die der Rest gilt. Eine Zahlung von vor #3862 ist
 * ohne ihn gebucht; für sie bleibt der Rest wie damals, sonst änderte sich die EÜR nachträglich und wiche von der Voranmeldung ab.
 */
function restNachVerrechnungen(
  kr: Kontenrahmen,
  zeilen: RechnungsZeile[],
  gesamt: number,
  verrechnungen: readonly Verrechnung[],
  traegt: (satz: BasisPoints) => boolean,
): Rahmen {
  if (verrechnungen.length === 0 || gesamt === 0) return { zeilen, gesamt };
  const saldo = zeilen.map((z) => z.debit - z.credit);
  const kosten = zeilen.map((z) => z.kostenanteile);
  const gilt = ({ neuerSatz }: RechnungsZeile) => neuerSatz === undefined || traegt(neuerSatz);
  const jeZeile = new Map(zeilen.flatMap((z, i) => (gilt(z) ? [[zeilenSchluessel(z), i] as const] : [])));
  // Falls die Gegenrechnung ein anderes Konto führt: je Steuerschlüssel die Erlös- oder die Steuerzeile mit dem größten Betrag
  const artUndSatz = (rahmen: Kontenrahmen, z: Zeile) => `${z.taxCode && istEuerSteueranteil(rahmen, z, "sonst") ? "steuer" : "entgelt"}|${z.taxCode ?? ""}`;
  const jeSatz = new Map<string, number>();
  zeilen.forEach((z, i) => {
    if (!gilt(z)) return;
    const satz = artUndSatz(kr, z);
    const alt = jeSatz.get(satz);
    if (alt === undefined || Math.abs(saldo[i]!) > Math.abs(saldo[alt]!)) jeSatz.set(satz, i);
  });
  const umgehaengt: Kostenanteile = zeilen.map(() => undefined);
  let abgezogen = 0;
  for (const v of verrechnungen) {
    if (v.gesamt === 0 || v.betrag === 0) continue;
    // Der Anteil der Gegenrechnung an ihren eigenen Zeilen, ausgeglichen so weit wie ihr offener Posten reicht
    const ausgeglichen = Math.sign(v.gesamt) * v.betrag;
    const anteil = zahlungsStand(v.kontenrahmen, v.zeilen, v.gesamt, ausgeglichen);
    anteil.forEach((a, i) => {
      const quelle = v.zeilen[i]!;
      const ziel = jeZeile.get(zeilenSchluessel(quelle)) ?? jeSatz.get(artUndSatz(v.kontenrahmen, quelle));
      if (ziel === undefined) return;
      if (a === 0) {
        umgehaengt[ziel] = kostenZusammen(umgehaengt[ziel], saldierterKostenstand(quelle.kostenanteile, v.gesamt, ausgeglichen));
        return;
      }
      const korrektur = euerKostenanteile(quelle.kostenanteile, a);
      // Die Korrektur berichtigt den Umsatz, für den sie gilt (§ 17 Abs. 1 Satz 1 UStG). Ohne Kostenstelle ist das wie im Journal der Umsatz
      // „ohne“ (Vorgabe von Haben, #4289); was in der Rechnung eine trägt, bleibt ungekürzt
      if (korrektur || kosten[ziel]) kosten[ziel] = kostenZusammen(kosten[ziel] ?? [ohneKostenstelle(saldo[ziel]!)], korrektur ?? [ohneKostenstelle(a)]);
      saldo[ziel] = saldo[ziel]! + a;
      abgezogen += a;
    });
  }
  if (abgezogen === 0) return { zeilen, gesamt };
  return {
    zeilen: zeilen.map((z, i) => ({ ...z, debit: Math.max(saldo[i]!, 0), credit: saldo[i]! < 0 ? -saldo[i]! : 0, kostenanteile: kosten[i] })),
    gesamt: gesamt - abgezogen,
    umgehaengt,
  };
}

/**
 * Der unbezahlte Teil einer stornierten Rechnung, als Verrechnung mit ihrem Storno: `zeilen` der Rechnung ohne das, was ihre
 * Zahlungen (`anteile`, `kosten`) davon tragen. Vom Storno bleibt so übrig, was zu erstatten ist, mit den Sätzen, die die
 * Zahlungen hatten (zuErstatten im Bankabgleich, #3862). Zählt die EÜR je Kostenstelle, steht eine Zeile ohne mit ihrem
 * ganzen Saldo dort, sonst bliebe nach der Erstattung je Kostenstelle ein Rest.
 */
export function unbezahlterTeil(
  { kontenrahmen, zeilen, kosten }: { kontenrahmen: Kontenrahmen; zeilen: readonly Zeile[]; kosten?: Rechnungskosten | undefined },
  anteile: ReadonlyMap<string, number[]>,
): Verrechnung {
  const gezahlt = [...anteile.values()];
  const gezahlteKosten = [...(kosten?.values() ?? [])];
  const offen = zeilen.map((z, i) => {
    const saldo = gezahlt.reduce((rest, anteil) => rest - anteil[i]!, z.debit - z.credit);
    const alle = z.kostenanteile ?? (kosten?.size ? [ohneKostenstelle(z.debit - z.credit)] : undefined);
    const kostenanteile = gezahlteKosten.reduce((rest, teil) => kostenZusammen(rest, teil[i], -1), alle);
    return { ...z, debit: Math.max(saldo, 0), credit: Math.max(-saldo, 0), kostenanteile };
  });
  const gesamt = offen.reduce((summe, z) => summe + z.credit - z.debit, 0);
  return { id: "unbezahlt", kontenrahmen, zeilen: offen, gesamt, betrag: Math.abs(gesamt), date: "", position: 0 };
}

/** Ob `a` der Rest ist, den der Schritt der Zahlung `z` gleich nach ihr ausbucht */
const ausbuchungFolgt = (z: Buchung, a: Buchung) =>
  !a.reversesId && z.schritt !== undefined && a.schritt === z.schritt && a.position! > z.position! && istAusbuchung(a.kontenrahmen, a.zeilen);

/**
 * Ob `b` bei Ist den Rest im Schritt einer Zahlung ausbucht und beide gebucht sind wie vor #4180: ohne erstattete Korrektur immer,
 * sonst nur ältere (gebuchtVor4180). Dann zählen sie auch wie davor, damit frühere Jahre bleiben, wie sie waren.
 */
function zaehltWieVor4180(b: Buchung, rechnung: Pick<Buchung, "kontenrahmen" | "zeilen">, ausgleiche: readonly Buchung[], korrektur?: KorrigierteRechnung) {
  if (!korrektur?.zahlungenMelden || !ausgleiche.some((zahlung) => ausbuchungFolgt(zahlung, b))) return false;
  const bisDahin = (a: Buchung) => a.position! <= b.position!;
  const { belege = [], erstattungen = [] } = korrektur;
  if (erstattungen.filter(bisDahin).reduce((summe, e) => summe + offenerSaldo(e), 0) === 0) return true;
  const ausbuchungen = ausgleiche.filter((a) => bisDahin(a) && istAusbuchung(a.kontenrahmen, a.zeilen));
  return gebuchtVor4180(ausbuchungen, [rechnung, ...belege.filter(bisDahin)]);
}

/** Womit rechnungsAnteile neben den Ausgleichen rechnet */
interface Umstaende {
  verrechnungen?: readonly Verrechnung[];
  /** Bekommt je Buchung die Anteile nach Kostenstellen */
  kosten?: Rechnungskosten | undefined;
  /**
   * Ein Storno, dessen Rechnung verrechnet war oder eine Korrektur und eine Ausbuchung hatte: deren unbezahlter Teil
   * (unbezahlterTeil), wie er an einer Position im Audit-Log war
   */
  unbezahlt?: ((position: number) => Verrechnung) | undefined;
  /** Bei Soll, wenn für jene Rechnung `korrektur` gilt: Die Erstattung nimmt die Sätze der Zahlungen zurück, gleich was gespeichert ist */
  wieGezahlt?: boolean;
  korrektur?: KorrigierteRechnung | undefined;
}

/** Mit jeder Steuerzeile für sich oder je Steuerschlüssel mit einer (steuerJeSchluessel) */
function sichten(kr: Kontenrahmen, zeilen: RechnungsZeile[], gesamt: number): { jeZeile: Sicht; jeSchluessel: Sicht } {
  const jeZeile: Sicht = { rest: (weg, traegt = () => true) => restNachVerrechnungen(kr, zeilen, gesamt, weg, traegt), stand: (stand) => stand };
  const { zeilen: zusammen, besetzt, stand } = steuerJeSchluessel(kr, zeilen);
  const jeSchluessel: Sicht = {
    rest: (weg, traegt = () => true) => {
      const ohneLeere = besetzt.map((i) => zusammen[i]!);
      const rest = restNachVerrechnungen(kr, ohneLeere, gesamt, weg, traegt);
      const umgehaengt = rest.umgehaengt && zusammen.map((_, i) => rest.umgehaengt![besetzt.indexOf(i)]);
      return { ...rest, zeilen: zusammen.map((z, i) => rest.zeilen[besetzt.indexOf(i)] ?? z), umgehaengt };
    },
    stand,
  };
  return { jeZeile, jeSchluessel };
}

function inReihenfolge(ausgleiche: readonly Buchung[], verrechnungen: readonly Verrechnung[]): Ereignis[] {
  const ausgleich = (b: Buchung) => ({ id: b.id, date: b.date, hebtAuf: b.reversesId, position: b.position ?? Number.MAX_SAFE_INTEGER });
  const gegenrechnungen = new Map(verrechnungen.map((v) => [v.gegen ?? v.id, v]));
  return [
    ...ausgleiche.map((b) => ({ ...ausgleich(b), zahlung: b })),
    ...verrechnungen.map((v) => ({
      id: v.id,
      date: v.date,
      hebtAuf: v.hebtAuf ?? null,
      position: v.position,
      verrechnung: { ...v, zeilen: v.zeilen.flatMap(umhaengungGetrennt) },
      gegen: v.gegen ?? v.id,
    })),
    ...[...gegenrechnungen].flatMap(([gegen, { gesamt, erstattungen = [] }]) =>
      erstattungen.map((b) => ({ ...ausgleich(b), gegen, erstattet: -Math.sign(gesamt) * offenerSaldo(b) })),
    ),
  ].sort((a, b) => a.position - b.position);
}

/** Was dem Erfassten zum Rest nach den Verrechnungen fehlt, wenn die Rechnung erledigt ist */
function fehlbetrag(kr: Kontenrahmen, rest: Rahmen, erfasst: Stand): Stand | undefined {
  return erfasst.betrag === rest.gesamt ? verrechneStand(standBei(kr, rest, rest.gesamt, "sonst", erfasst.kosten.length > 0), erfasst, -1) : undefined;
}

/**
 * Was jede Buchung zu einer Rechnung in der EÜR bewirkt, als Anteil an deren Zeilen. Jede Teilzahlung zählt gegen das bereits
 * Erfasste; eine Gegenbuchung hebt genau ihre ursprünglichen Anteile auf. Verrechnungen wirken wie eine Zahlung ohne Geld: Sie
 * nehmen das Entgelt der Gegenrechnung aus dem Mix, und zwar an ihrer Stelle in der Reihenfolge der Buchungen — eine Zahlung
 * davor verteilt sich über die volle Rechnung, eine danach über den Rest (#877).
 *
 * Sobald die Rechnung eine Korrektur und eine Ausbuchung hat, bei Soll schon mit einer Verrechnung (`korrektur`), zählen
 * Ausbuchungen und Zahlungen, wie sie gebucht sind (#3907): Die Ausbuchung trägt dann nur die Sätze, die nach der Korrektur übrig
 * sind, auch wenn noch nichts verrechnet ist, und der gespeicherte Anteil steht auch in der Voranmeldung.
 *
 * Bei Soll meldet die Voranmeldung Rechnung, Korrektur und Ausbuchung, nicht die Zahlungen. Tragen Zahlungen von vor der
 * Verrechnung noch die Sätze der vollen Rechnung, wichen die Einnahmen davon ab. Solange die Rechnung erledigt ist, gilt deshalb
 * eine Berichtigung: Entgelt gegen Umsatzsteuer, zusammen null. Sie zählt am Tag, an dem die Rechnung erledigt ist, damit ein
 * früheres Jahr bleibt, wie es war, und fällt am Tag der Aufhebung weg, die sie wieder öffnet (berichtigungen). Bei Ist melden
 * die Zahlungen, die EÜR folgt ihnen ohne Berichtigung.
 *
 * Hängt eine verrechnete Korrektur Umsatz nur auf eine andere Kostenstelle um, zieht davon so viel um, wie die Rechnung bezahlt
 * ist, bei Ist und Soll am Tag einer Zahlung oder ihrer eigenen Verrechnung. Bliebe es im Mix der Zahlungen, stünde es nach einer
 * Aufhebung noch dort und käme mit der Erstattung der Korrektur ein zweites Mal.
 *
 * Eine Erstattung auf ein Storno, dessen Rechnung verrechnet war oder eine Korrektur und eine Ausbuchung hatte (`unbezahlt`,
 * unbezahlterTeil), nimmt die Sätze der Zahlungen zurück, vor #3862 bzw. #4136 die des Stornos. Welches von beidem, sagt ihr
 * gespeicherter Anteil. Gilt `korrektur`, sind es bei Soll immer die der Zahlungen (`wieGezahlt`): Die Voranmeldung meldet die
 * Erstattung nicht, und am Ende bleibt keine Einnahme.
 */
export function rechnungsAnteile(
  kr: Kontenrahmen,
  zeilen: Zeile[],
  gesamt: number,
  ausgleiche: Buchung[],
  { verrechnungen = [], kosten, unbezahlt, wieGezahlt = false, korrektur }: Umstaende = {},
): Map<string, number[]> {
  const mitKosten = Boolean(
    kosten && [zeilen, ...verrechnungen.map((v) => v.zeilen), unbezahlt?.(Infinity).zeilen ?? []].some((liste) => liste.some((z) => z.kostenanteile)),
  );
  const leer: Stand = { betrag: 0, anteile: zeilen.map(() => 0), kosten: mitKosten ? zeilen.map(() => undefined) : [] };
  /** Was jede Buchung selbst ausgleicht, ohne Berichtigung; genau das nimmt ihre Aufhebung zurück */
  const eigene = new Map<string, Stand>();
  const bei = new Map<string, Damals>();
  let aktiv: Verrechnung[] = [];
  // let: Zahlungen und Ausbuchungen, die nach jedem Ereignis gelten
  let gebucht: Damals["gebucht"] = new Map();
  let erfasst = leer;

  const { jeZeile, jeSchluessel } = sichten(kr, zeilen, gesamt);
  const wieVor4180 = (b: Buchung) => zaehltWieVor4180(b, { kontenrahmen: kr, zeilen }, ausgleiche, korrektur);
  const eigenerAnteil = (b: Buchung, position: number, wieGebucht: boolean, sicht: Sicht, bisher: Stand) => {
    const betrag = -offenerSaldo(b);
    const restOhne = (weg: readonly Verrechnung[]) => sicht.rest(weg, (satz) => Boolean(b.anteile?.some((s) => s.rate === satz)));
    const verteiltAuf = (rest: Rahmen) => standBei(kr, rest, bisher.betrag + betrag, b.sourceType === "import" ? "importZahlung" : "sonst", mitKosten);
    const rest = restOhne(aktiv);
    const gezahlt = unbezahlt ? restOhne([unbezahlt(position)]) : undefined;
    if (wieGezahlt && gezahlt?.gesamt) return verrechneStand(verteiltAuf(gezahlt), bisher, -1);
    const moeglich = [verteiltAuf(rest)];
    // Passen beide je Steuersatz, gilt die Zahlung: Dann weicht nur die Kostenstelle ab. Ohne gespeicherten Anteil gilt das Storno.
    if (gezahlt) moeglich[b.anteile ? "unshift" : "push"](verteiltAuf(gezahlt));
    const vorlagen = vorlagenFuer(rest, sicht.rest([]), bisher);
    const nachBuchung = wieGebucht ? standWieGebucht(kr, vorlagen, bisher, betrag, b.anteile) : undefined;
    if (nachBuchung) moeglich.push(nachBuchung);
    const eigen = naechster(
      kr,
      zeilen,
      moeglich.map((stand) => verrechneStand(stand, bisher, -1)),
      b.anteile,
    );
    if (!mitKosten || !wieGebucht || !istAusbuchung(b.kontenrahmen, b.zeilen)) return eigen;
    // Stehen Zahlungen noch bei der Kostenstelle einer zurückgenommenen Position, verschiebt sie die nächste Zahlung oder die
    // Berichtigung. Eine Ausbuchung nähme die Verschiebung auf sich, und dort zählt sie nicht.
    const kostenanteile = wieVor4180(b)
      ? kostenNachVorlagen(vorlagen, betrag, eigen.anteile)
      : kostenDerAusbuchung(kr, b, vorlagen, { betrag, anteile: eigen.anteile });
    return { ...eigen, kosten: kostenanteile };
  };
  /**
   * Bei Ist trägt eine Zahlung, deren Schritt danach den Rest ausbucht, je Kostenstelle nur, was nach der Ausbuchung übrig ist, wie
   * sie gebucht ist (zahlungMitAusbuchung im Bankabgleich, #4180). Bei Soll gleicht die Berichtigung es aus.
   */
  const mitAusbuchungDanach = (eigen: Stand, danach: Buchung, sicht: Sicht): Stand => {
    const bezahlt = verrechneStand(erfasst, eigen, 1);
    const ausbuchung = eigenerAnteil(danach, danach.position!, true, sicht, bezahlt);
    const { betrag, anteile } = verrechneStand(bezahlt, ausbuchung, 1);
    const zusammen = { betrag, anteile, kosten: kostenNachVorlagen(vorlagenFuer(sicht.rest(aktiv), sicht.rest([]), erfasst), betrag, anteile) };
    return { ...eigen, kosten: verrechneStand(verrechneStand(zusammen, erfasst, -1), ausbuchung, -1).kosten };
  };
  const ausbuchungDanach = (zahlung: Buchung) =>
    mitKosten && korrektur?.zahlungenMelden ? ausgleiche.find((a) => ausbuchungFolgt(zahlung, a) && !wieVor4180(a)) : undefined;
  // Auch eine Ausbuchung von vor der Korrektur: Was sie bei einer neuen Kostenstelle nicht mindert, holt die nächste nach
  const folgtSteuer = (a: Buchung) => (wieVor4180(a) ? () => false : nachSteuerVerteilt(kr, a, zeilen));

  const ereignisse = inReihenfolge(ausgleiche, verrechnungen);
  for (const ereignis of ereignisse) {
    const { id, hebtAuf, position, zahlung } = ereignis;
    // Zahlungen vor einer Aufhebung bleiben beim damaligen Rest
    aktiv = verrechnetNach(aktiv, ereignis);
    const original = hebtAuf ? eigene.get(hebtAuf) : undefined;
    const korrigiert = korrektur !== undefined && position >= korrektur.ab;
    // Davor bleibt jede Steuerzeile für sich, sonst verschöben sich Cents früherer Zahlungen
    const sicht = korrigiert ? jeSchluessel : jeZeile;
    erfasst = sicht.stand(erfasst);
    const anteil = zahlung ? eigenerAnteil(zahlung, position, korrigiert, sicht, erfasst) : leer;
    const danach = zahlung && ausbuchungDanach(zahlung);
    const eigen = original ? verrechneStand(leer, original, -1) : danach ? mitAusbuchungDanach(anteil, danach, sicht) : anteil;
    erfasst = sicht.stand(verrechneStand(erfasst, eigen, 1));
    eigene.set(id, eigen);
    if (zahlung)
      gebucht = new Map(
        hebtAuf
          ? [...gebucht].filter(([g]) => g !== hebtAuf)
          : [...gebucht, [id, mitKosten ? mitgezogen(zahlung, zeilen, { erfasst, gebucht, folgtSteuer, danach }) : []]],
      );
    bei.set(id, { verrechnet: jeGegenrechnung(aktiv, new Map()), gebucht });
  }
  // let: ob `korrektur` an diesem Tag gilt; davor gibt es keine Berichtigung.
  let korrekturGilt = false;
  const berichtigung = berichtigungen(ereignisse, eigene, leer, ({ position, erstattet }, stand) => {
    korrekturGilt ||= korrektur !== undefined && erstattet === undefined && position >= korrektur.ab;
    const rest = korrekturGilt && !korrektur!.zahlungenMelden ? jeSchluessel.rest(stand.verrechnet) : undefined;
    const fehlt = rest && fehlbetrag(kr, rest, jeSchluessel.stand(stand.erfasst));
    if (!mitKosten) return fehlt ?? leer;
    return verrechneStand(fehlt ?? leer, umgehaengt(korrekturGilt ? jeSchluessel : jeZeile, stand, leer, bei, fehlt && rest?.gesamt), 1);
  });
  const wirkungen = ereignisse.map((e) => [e.id, verrechneStand(bringtNichts(e) ? leer : eigene.get(e.id)!, berichtigung.get(e.id)!, 1)] as const);
  if (mitKosten) for (const [id, w] of wirkungen) kosten!.set(id, w.kosten);
  return new Map(wirkungen.map(([id, w]) => [id, w.anteile]));
}
