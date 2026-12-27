import { euerKostenanteile, type EuerKostenanteil, type EuerKontoBetrag } from "@haben/core";

export interface BelegKostenEreignis {
  id: string;
  reversesId: string | null;
  konten: readonly EuerKontoBetrag[];
}

const kontoKey = ({ kontenrahmen, konto, zeile }: EuerKontoBetrag) => JSON.stringify([kontenrahmen, konto, zeile]);
const paarKey = ({ kost1, kost2 }: EuerKostenanteil) => JSON.stringify([kost1, kost2]);
/** `betrag` ohne Kostenstelle, etwa eine Zeile, deren Position keine trägt */
export const ohneKostenstelle = (betrag: number): EuerKostenanteil => ({ kost1: null, kost2: null, betrag });

function kontenJeZeile(konten: readonly EuerKontoBetrag[]) {
  const result = new Map<string, EuerKontoBetrag>();
  for (const konto of konten) {
    const key = kontoKey(konto);
    const bisher = result.get(key);
    result.set(key, {
      ...konto,
      betrag: (bisher?.betrag ?? 0) + konto.betrag,
      kostenanteile: [...(bisher?.kostenanteile ?? []), ...(konto.kostenanteile ?? [ohneKostenstelle(konto.betrag)])],
    });
  }
  return result;
}

function teileAddieren(stand: Map<string, EuerKostenanteil>, teile: readonly EuerKostenanteil[], vorzeichen: 1 | -1 = 1) {
  for (const teil of teile) {
    const key = paarKey(teil);
    const betrag = (stand.get(key)?.betrag ?? 0) + vorzeichen * teil.betrag;
    if (betrag === 0) stand.delete(key);
    else stand.set(key, { ...teil, betrag });
  }
}

/**
 * KOST-Anteile der bereits gerundeten EÜR-Kontowirkungen, je Beleg in der Reihenfolge seiner Ausgleiche.
 * Der EÜR-Betrag je Ereignis und Konto bleibt maßgeblich. Eine Aufhebung dreht die ursprüngliche Zuordnung;
 * eine abweichende amtliche Wirkung bleibt als Differenz ohne Kostenstelle sichtbar.
 */
export function belegKostenwirkungen(grundlage: readonly EuerKontoBetrag[], ereignisse: readonly BelegKostenEreignis[]): Map<string, EuerKontoBetrag[]> {
  const voll = kontenJeZeile(grundlage);
  const zugeordnet = new Map<string, { betrag: number; teile: Map<string, EuerKostenanteil> }>();
  const folge = new Map<string, EuerKontoBetrag[]>();

  for (const ereignis of ereignisse) {
    const ursprung = ereignis.reversesId ? folge.get(ereignis.reversesId) : undefined;
    const ursprungJeKonto = new Map(ursprung?.map((konto) => [kontoKey(konto), konto]));
    const aufteilung: EuerKontoBetrag[] = [];

    for (const [key, { kostenanteile: _anteile, ...konto }] of kontenJeZeile(ereignis.konten)) {
      const basis = voll.get(key)?.kostenanteile;
      if (konto.betrag === 0 || !basis?.some((teil) => teil.kost1 !== null || teil.kost2 !== null)) {
        aufteilung.push(konto);
        continue;
      }

      const stand = zugeordnet.get(key) ?? { betrag: 0, teile: new Map<string, EuerKostenanteil>() };
      stand.betrag += konto.betrag;
      const aufgehoben = ursprungJeKonto.get(key);
      const differenz = new Map<string, EuerKostenanteil>();
      if (ereignis.reversesId) {
        const teile = aufgehoben?.kostenanteile ?? [];
        teileAddieren(differenz, teile, -1);
        teileAddieren(differenz, [ohneKostenstelle(konto.betrag + teile.reduce((summe, teil) => summe + teil.betrag, 0))]);
      } else {
        const ziel = euerKostenanteile(basis, stand.betrag) ?? [ohneKostenstelle(stand.betrag)];
        teileAddieren(differenz, ziel);
        teileAddieren(differenz, [...stand.teile.values()], -1);
      }
      const kostenanteile = [...differenz.values()];
      teileAddieren(stand.teile, kostenanteile);
      zugeordnet.set(key, stand);
      aufteilung.push({ ...konto, kostenanteile });
    }
    folge.set(ereignis.id, aufteilung);
  }
  return folge;
}
