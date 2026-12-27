import { gruppe, verteileErloesabzug, type InvoiceRevenuePosition } from "./invoice-revenue.ts";
import { roundHalfAwayFromZero, type BasisPoints, type Cents } from "./money.ts";

/*
 * Korrektur einer Schlussrechnung je Kostenstelle (#4140). Bei EÜR steht der Erlös einer Anzahlung ohne Kostenstelle, und die
 * Schlussrechnung bucht je Kostenstelle entsprechend weniger, als sie berechnet (#4020). Nähme eine Korrektur dort zurück, was sie
 * berechnet, bliebe ein Erlös unter null stehen. Sie nimmt darum je Kostenstelle nur den gebuchten Teil zurück und den Rest dort,
 * wo er steht.
 */

/** Erlöse der Schlussrechnung samt Abschlägen und früheren Korrekturen; beide Seiten ergeben je Satz dieselbe Summe */
export interface Schlussstand {
  /** Leistungen je Kostenstelle, nach Rabatt */
  berechnet: readonly InvoiceRevenuePosition[];
  /** Wo ihr Erlös gebucht ist, eine Anzahlung bei EÜR ohne Kostenstelle */
  gebucht: readonly InvoiceRevenuePosition[];
}

type Gruppe = Omit<InvoiceRevenuePosition, "net"> & { berechnet: Cents; gebucht: Cents; korrektur: Cents };

function gruppen({ berechnet, gebucht }: Schlussstand, korrektur: readonly InvoiceRevenuePosition[], satz: BasisPoints): Gruppe[] {
  const alle = new Map<string, Gruppe>();
  for (const [art, positionen] of Object.entries({ berechnet, gebucht, korrektur })) {
    for (const { taxRate, net, kost1, kost2 } of positionen) {
      if (taxRate !== satz) continue;
      const key = gruppe({ kost1, kost2 });
      const teil = alle.get(key) ?? { taxRate, ...(kost1 ? { kost1 } : {}), ...(kost2 ? { kost2 } : {}), berechnet: 0, gebucht: 0, korrektur: 0 };
      teil[art as "berechnet" | "gebucht" | "korrektur"] += net;
      alle.set(key, teil);
    }
  }
  return [...alle.values()];
}

/** Der Teil der Minderung, der bei dieser Kostenstelle nicht gebucht ist; über das Berechnete hinaus gilt sie wie eingegeben */
function nichtGebucht({ berechnet, gebucht, korrektur }: Gruppe): Cents {
  if (berechnet <= 0 || korrektur >= 0) return 0;
  const minderung = Math.min(-korrektur, berechnet);
  return minderung - roundHalfAwayFromZero((minderung * Math.min(Math.max(gebucht, 0), berechnet)) / berechnet);
}

/**
 * Die Positionen der Korrektur, wie sie zu buchen sind. Was bei einer Kostenstelle nicht gebucht ist, geht dort ab, wo mehr
 * gebucht als berechnet ist: bei einer Anzahlung ohne Kostenstelle.
 */
export function korrekturNachStand(korrektur: readonly InvoiceRevenuePosition[], stand: Schlussstand): InvoiceRevenuePosition[] {
  return [...new Set(korrektur.map(({ taxRate }) => taxRate))].flatMap((satz) => {
    const teile = gruppen(stand, korrektur, satz);
    const fehlt = teile.map(nichtGebucht);
    const woanders = verteileErloesabzug(
      fehlt.reduce((summe, betrag) => summe + betrag, 0),
      teile.map(({ berechnet, gebucht }) => Math.max(gebucht - berechnet, 0)),
    );
    return teile.flatMap(({ berechnet: _b, gebucht: _g, korrektur: eingegeben, ...position }, i) => {
      const net = eingegeben + fehlt[i]! - woanders[i]!;
      return net === 0 ? [] : [{ ...position, net }];
    });
  });
}
