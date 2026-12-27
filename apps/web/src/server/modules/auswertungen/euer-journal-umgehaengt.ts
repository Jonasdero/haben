import { istAusbuchung, saldierterKostenstand, type BasisPoints } from "@haben/core";
import type { Verrechnung } from "./euer-journal-ausgleiche.ts";
import type { Buchung, Zeile } from "./euer-journal-buchungen.ts";
import { kostenZusammen, offenerSaldo, type Kostenanteile, type Rahmen, type Stand } from "./euer-journal-stand.ts";
import { bringtNichts, gemessenAn, type Zwischenstand } from "./euer-journal-zwischenstand.ts";

/*
 * Was verrechnete Korrekturen nur auf andere Kostenstellen hängen (#3907), neben der Aufteilung der Zahlungen in rechnungsAnteile
 * (euer-journal-anteile.ts).
 */

/** Was nach Verrechnungen von der Rechnung bleibt, und das Erfasste (`stand`) an denselben Zeilen */
export interface Sicht {
  rest: (weg: readonly Verrechnung[], traegt?: (satz: BasisPoints) => boolean) => Rahmen;
  stand: (stand: Stand) => Stand;
}

/**
 * Was galt, nachdem eine Buchung gebucht war: die Verrechnungen, und Zahlungen und Ausbuchungen mit dem Betrag je Zeile, nach dem sie
 * Umgehängtes mitziehen
 */
export interface Damals {
  verrechnet: readonly Verrechnung[];
  gebucht: ReadonlyMap<string, readonly number[]>;
}

/**
 * Was die Verrechnungen nur auf andere Kostenstellen hängen, so weit die Rechnung bezahlt ist; je Zeile zusammen null.
 *
 * Eine Zahlung nach der Verrechnung verteilt sich so, dass mit ihr alles bis dahin Gebuchte zum Rest der Rechnung passt; die
 * Berichtigung einer erledigten Rechnung (`erledigt`, ihr offener Posten) tut dasselbe. Also zieht mit ihr der ganze gebuchte Teil
 * um, bis auf das, was Ausbuchungen und inzwischen aufgehobene Zahlungen davon tragen. Deren Teil misst sich an dem, was bei ihnen
 * offen war: Eine spätere Korrektur ändert ihn nicht mehr. Kam nach der Verrechnung keine Zahlung, zählt das Bezahlte gegen den
 * Rest bei ihr. Nach Datum kann das mehr als offen sein, wenn sie vor die Aufhebung einer Zahlung datiert ist.
 *
 * Eine Ausbuchung, die ihrer gebuchten Umsatzsteuer folgt (kostenDerAusbuchung), steht schon bei der neuen Kostenstelle. Sie zieht
 * nichts mit (`gebucht` ist 0), die Zahlung, die sie nachholt, dafür deren Teil.
 */
export function umgehaengt(sicht: Sicht, stand: Zwischenstand, leer: Stand, bei: ReadonlyMap<string, Damals>, erledigt?: number): Stand {
  const gebucht = stand.gelten.filter((e) => e.zahlung);
  const gezahlt = gebucht.filter((e) => !bringtNichts(e)).map((e) => e.id);
  const zieht = (id: string) => bei.get(id)!.gebucht.get(id)!;
  const summe = (ids: readonly string[]) => leer.anteile.map((_, i) => ids.reduce((s, id) => s + zieht(id)[i]!, 0));
  const teile = stand.verrechnet.flatMap((v) => {
    const { umgehaengt: kosten } = sicht.rest([v]);
    const teil = (offen: number, betraege: readonly number[], vorzeichen: 1 | -1 = 1) => ({ kosten, offen, betraege, vorzeichen });
    const letzte = gemessenAn(stand, v.gegen ?? v.id);
    const offen = erledigt ?? sicht.rest(bei.get(letzte.id)!.verrechnet).gesamt;
    const bezahlt = summe(gezahlt).map((betrag) => Math.min(betrag, offen));
    if (erledigt === undefined && !letzte.zahlung) return [teil(offen, bezahlt)];
    const nachgeholt = erledigt === undefined ? [...bei.get(letzte.id)!.gebucht.keys()] : gebucht.map((e) => e.id);
    // Als hätte `v` bei der Buchung schon gegolten wie jetzt
    const offenBei = (id: string) => sicht.rest([...bei.get(id)!.verrechnet.filter((d) => (d.gegen ?? d.id) !== (v.gegen ?? v.id)), v]).gesamt;
    return [
      teil(offen, erledigt === undefined ? summe(nachgeholt) : leer.anteile.map(() => erledigt)),
      ...nachgeholt.filter((id) => !gezahlt.includes(id)).map((id) => teil(offenBei(id), zieht(id), -1)),
      ...gezahlt.filter((id) => !nachgeholt.includes(id)).map((id) => teil(offenBei(id), zieht(id))),
    ];
  });
  const kostenDer = (i: number) =>
    teile.reduce<Kostenanteile[number]>(
      (summe, t) => kostenZusammen(summe, saldierterKostenstand(t.kosten?.[i], t.offen, t.betraege[i]!), t.vorzeichen),
      undefined,
    );
  return { ...leer, kosten: leer.kosten.map((_, i) => kostenDer(i) ?? []) };
}

/** Was mitgezogen neben der Buchung braucht */
interface Bisher extends Pick<Damals, "gebucht"> {
  erfasst: Stand;
  folgtSteuer: (ausbuchung: Buchung) => (z: Zeile) => boolean;
  danach?: Buchung | undefined;
}

/**
 * Nach welchem Betrag `b` je Zeile Umgehängtes mitzieht (Damals), wenn mit ihr `erfasst` ausgeglichen ist. `folgtSteuer` sagt, ob
 * eine Ausbuchung an einer Zeile ihrer gebuchten Umsatzsteuer folgt, `danach` ist der Rest, den der Schritt der Zahlung ausbucht.
 */
export function mitgezogen(b: Buchung, zeilen: readonly Zeile[], { erfasst, gebucht, folgtSteuer, danach }: Bisher): number[] {
  if (istAusbuchung(b.kontenrahmen, b.zeilen)) {
    const steht = folgtSteuer(b);
    return zeilen.map((z) => (steht(z) ? 0 : -offenerSaldo(b)));
  }
  const nimmtMit = danach ? folgtSteuer(danach) : () => false;
  const zuvor = (i: number) => [...gebucht.values()].reduce((summe, betraege) => summe + betraege[i]!, 0);
  return zeilen.map((z, i) => erfasst.betrag + (nimmtMit(z) ? -offenerSaldo(danach!) : 0) - zuvor(i));
}
