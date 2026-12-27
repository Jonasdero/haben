import {
  euerKostenanteile,
  istEuerSteueranteil,
  saldierterKostenstand,
  zahlungsStand,
  type BasisPoints,
  type EuerKostenanteil,
  type Kontenrahmen,
  type TaxShare,
} from "@haben/core";
import { satzZumErloesSchluessel } from "../rechnungen/index.ts";
import { offenerPosten, type Buchung, type Zeile } from "./euer-journal-buchungen.ts";

/*
 * Wie viel von einer Rechnung ausgeglichen ist und wie sich das auf ihre Zeilen verteilt: das Rechenwerk für die Anteile je
 * Zahlung (rechnungsAnteile in euer-journal-anteile.ts).
 */

/** Was eine Buchung am offenen Posten ändert, Soll minus Haben */
export const offenerSaldo = (b: Buchung) => b.zeilen.filter((z) => offenerPosten(b.kontenrahmen, z)).reduce((s, z) => s + z.debit - z.credit, 0);

export type Kostenanteile = (EuerKostenanteil[] | undefined)[];

/** Ausgeglichener Betrag einer Rechnung und sein Anteil an ihren Zeilen, je Zeile auch nach Kostenstellen */
export interface Stand {
  betrag: number;
  anteile: number[];
  kosten: Kostenanteile;
}

/** Zeilen einer Rechnung ohne ihren offenen Posten und dieser selbst */
export interface Rahmen {
  zeilen: Zeile[];
  gesamt: number;
  /** Nach Verrechnungen: was sie je Zeile nur von einer Kostenstelle auf die andere hängen; `zeilen` haben es nicht */
  umgehaengt?: Kostenanteile;
}

export function kostenZusammen(a: EuerKostenanteil[] | undefined, b: EuerKostenanteil[] | undefined, vorzeichen: 1 | -1 = 1) {
  if (!a && !b) return undefined;
  const gruppen = new Map<string, EuerKostenanteil>();
  const add = (teil: EuerKostenanteil, faktor: number) => {
    const key = JSON.stringify([teil.kost1, teil.kost2]);
    gruppen.set(key, { ...teil, betrag: (gruppen.get(key)?.betrag ?? 0) + faktor * teil.betrag });
  };
  for (const teil of a ?? []) add(teil, 1);
  for (const teil of b ?? []) add(teil, vorzeichen);
  return [...gruppen.values()];
}

/**
 * Eine Zeile, deren Kostenstellen sich zum Teil aufheben, als zwei: was sie mindert, und leer das, was sie nur von einer
 * Kostenstelle auf die andere hängt. −100,00 € ohne und +99,99 € mit „LEHRE“ mindern um 0,01 € und hängen 99,99 € um.
 */
export function umhaengungGetrennt(z: Zeile): Zeile[] {
  const teile = kostenZusammen(z.kostenanteile, undefined) ?? [];
  const seite = (vorzeichen: 1 | -1) => teile.filter((t) => vorzeichen * t.betrag > 0);
  const umgehaengt = Math.min(...([1, -1] as const).map((v) => Math.abs(seite(v).reduce((summe, t) => summe + t.betrag, 0))));
  if (umgehaengt === 0) return [z];
  const kostenanteile = kostenZusammen(euerKostenanteile(seite(1), umgehaengt), euerKostenanteile(seite(-1), -umgehaengt));
  return [
    { ...z, kostenanteile: kostenZusammen(teile, kostenanteile, -1) },
    { ...z, debit: 0, credit: 0, kostenanteile },
  ];
}

/** Hängt mehr um, als sie mindert */
const haengtVorAllemUm = (z: Zeile) => (z.kostenanteile ?? []).reduce((summe, t) => summe + Math.abs(t.betrag), 0) > 3 * Math.abs(z.debit - z.credit);

/**
 * Die Zeilen einer Korrektur, wenn sie erstattet wird. Hängt eine vor allem um, zählt das nach dem erstatteten Teil, wie bei einer
 * Verrechnung: Nach dem gerundeten Anteil der Zeile hinge es an einem Cent, und Erstattung und Verrechnung gingen nicht auf.
 */
export const zeilenDerKorrektur = (zeilen: readonly Zeile[]): Zeile[] => zeilen.flatMap((z) => (haengtVorAllemUm(z) ? umhaengungGetrennt(z) : [z]));

/** `anteile` je Zeile nach deren Kostenstellen, wenn `betrag` ausgeglichen ist */
const kostenBei = (rahmen: Rahmen, betrag: number, anteile: readonly number[]): Kostenanteile =>
  rahmen.zeilen.map(
    (z, i) =>
      euerKostenanteile(z.kostenanteile, anteile[i]!) ??
      saldierterKostenstand(z.kostenanteile, rahmen.gesamt, betrag) ?? [{ kost1: null, kost2: null, betrag: anteile[i]! }],
  );

/** Anteil an den Zeilen, wenn `betrag` ausgeglichen ist */
export function standBei(kr: Kontenrahmen, rahmen: Rahmen, betrag: number, herkunft: "importZahlung" | "sonst", mitKosten: boolean): Stand {
  const anteile = zahlungsStand(kr, rahmen.zeilen, rahmen.gesamt, betrag, herkunft);
  return { betrag, anteile, kosten: mitKosten ? kostenBei(rahmen, betrag, anteile) : [] };
}

/** `a` plus oder minus `b`; die Länge gibt `a` vor */
export const verrechneStand = (a: Stand, b: Stand, vorzeichen: 1 | -1): Stand => ({
  betrag: a.betrag + vorzeichen * b.betrag,
  anteile: a.anteile.map((v, i) => v + vorzeichen * b.anteile[i]!),
  kosten: a.kosten.map((k, i) => kostenZusammen(k, b.kosten[i], vorzeichen)),
});

/**
 * Stellt die Umsatzsteuer je Steuerschlüssel auf eine Zeile, die übrigen bleiben leer stehen. Mit Leistungsdatum steht sie zuerst
 * auf „nicht fällig“, und jede Umbuchung hängt der Rechnung weitere Steuerzeilen an. Einzeln verteilt, trüge eine Ausbuchung
 * Steuer einer Kostenstelle, die eine Korrektur zurückgenommen hat, und jede spätere Umbuchung änderte die Anteile davor (#3907).
 */
export function steuerJeSchluessel(kr: Kontenrahmen, zeilen: readonly Zeile[]) {
  const istSteuer = zeilen.map((z) => Boolean(z.taxCode) && istEuerSteueranteil(kr, z, "sonst"));
  // Auf dem Konto, auf dem das meiste davon steht: nach den Umbuchungen „fällig“, nach einem Storno wieder „nicht fällig“ wie das
  // Storno selbst. Sonst bliebe nach der Erstattung auf beiden Konten etwas stehen.
  const aufKonto = ({ account, taxCode }: Zeile) =>
    Math.abs(zeilen.reduce((s, z) => (z.account === account && z.taxCode === taxCode ? s + z.debit - z.credit : s), 0));
  const ziel = new Map<string, number>();
  zeilen.forEach((z, i) => {
    const bisher = ziel.get(z.taxCode ?? "");
    if (istSteuer[i] && (bisher === undefined || aufKonto(z) > aufKonto(zeilen[bisher]!))) ziel.set(z.taxCode ?? "", i);
  });
  /** Je Zeile die Zeilen, die auf ihr zusammenkommen; keine, wenn sie selbst auf einer anderen steht */
  const quellen = zeilen.map((_, i) => zeilen.flatMap((z, q) => ((istSteuer[q] ? ziel.get(z.taxCode ?? "") : q) === i ? [q] : [])));
  const summe = (werte: readonly number[]) => quellen.map((q) => q.reduce((s, i) => s + werte[i]!, 0));
  const kosten = (werte: Kostenanteile): Kostenanteile =>
    quellen.map((q) => (q.length > 0 ? q.reduce<Kostenanteile[number]>((s, i) => kostenZusammen(s, werte[i]), undefined) : []));

  const saldo = zeilen.map((z) => z.debit - z.credit);
  const kostenJeZeile = kosten(zeilen.map((z, i) => z.kostenanteile ?? [{ kost1: null, kost2: null, betrag: saldo[i]! }]));
  return {
    zeilen: summe(saldo).map((betrag, i) => ({
      ...zeilen[i]!,
      debit: Math.max(betrag, 0),
      credit: Math.max(-betrag, 0),
      kostenanteile: kostenJeZeile[i],
    })),
    /** Stellen der Zeilen, die nicht auf einer anderen stehen */
    besetzt: quellen.flatMap((q, i) => (q.length > 0 ? [i] : [])),
    stand: (s: Stand): Stand => ({ betrag: s.betrag, anteile: summe(s.anteile), kosten: s.kosten.length > 0 ? kosten(s.kosten) : [] }),
  };
}

const satzDer = (z: Zeile) => (z.taxCode ? satzZumErloesSchluessel(z.taxCode) : 0);

/** Zeilen mit dem, was `stand` davon trägt */
const alsRahmen = (zeilen: readonly Zeile[], stand: Stand): Rahmen => ({
  zeilen: zeilen.map((z, i) => ({
    ...z,
    debit: Math.max(stand.anteile[i]!, 0),
    credit: Math.max(-stand.anteile[i]!, 0),
    kostenanteile: stand.kosten[i],
  })),
  gesamt: stand.betrag,
});

/**
 * Wonach sich ein gebuchter Anteil auf die Zeilen und deren Kostenstellen verteilt: nach dem Rest der Rechnung. Was der nicht
 * mehr hat, verteilt sich wie in der vollen Rechnung, und fehlt es auch dort, wie bisher erfasst.
 */
type Vorlagen = [rest: Rahmen, voll: Rahmen, erfasst: Rahmen];
export const vorlagenFuer = (rest: Rahmen, voll: Rahmen, erfasst: Stand): Vorlagen => [rest, voll, alsRahmen(voll.zeilen, erfasst)];

/** Die Kostenstellen zu `anteile`, wenn `betrag` ausgeglichen ist; anders als bei kostenBei ergeben sie immer den Anteil */
export const kostenNachVorlagen = (vorlagen: Vorlagen, betrag: number, anteile: readonly number[]): Kostenanteile =>
  anteile.map((anteil, i) => {
    const [ausRest, ...sonst] = vorlagen.map(({ zeilen }) => euerKostenanteile(zeilen[i]!.kostenanteile, anteil));
    // Heben sich die Kostenstellen einer Zeile im Rest auf, kommt zu deren Verschiebung, was die Zeile noch trägt
    const verschoben = saldierterKostenstand(vorlagen[0].zeilen[i]!.kostenanteile, vorlagen[0].gesamt, betrag);
    return ausRest ?? kostenZusammen(verschoben, sonst.find(Boolean) ?? [{ kost1: null, kost2: null, betrag: anteil }]);
  });

type Gebucht = Pick<Buchung, "kontenrahmen" | "zeilen">;

/** Je Satz die Umsatzsteuer der Buchungen nach Kostenstellen, oder deren Entgelt */
function jeSatzUndKost1(buchungen: readonly Gebucht[], art: "steuer" | "entgelt" = "steuer"): Map<BasisPoints, EuerKostenanteil[]> {
  const jeSatz = new Map<BasisPoints, EuerKostenanteil[]>();
  for (const { kontenrahmen, zeilen } of buchungen)
    for (const z of zeilen) {
      if (!z.taxCode || istEuerSteueranteil(kontenrahmen, z, "sonst") !== (art === "steuer")) continue;
      const teile = z.kostenanteile ?? [{ kost1: null, kost2: null, betrag: z.debit - z.credit }];
      jeSatz.set(satzDer(z), [...(jeSatz.get(satzDer(z)) ?? []), ...teile]);
    }
  return jeSatz;
}

const mitKost1 = (teile: readonly EuerKostenanteil[] | undefined) => Boolean(teile?.some(({ kost1 }) => kost1));

const jeKost1 = (teile: readonly EuerKostenanteil[] = []) => {
  const summen = new Map<string | null, number>();
  for (const { kost1, betrag } of teile) summen.set(kost1, (summen.get(kost1) ?? 0) + betrag);
  return summen;
};

/**
 * Ob Zahlung und Ausbuchung eines Schritts nach einer erstatteten Korrektur bei Ist noch wie vor #4180 gebucht sind. Seitdem teilen
 * sich alle `ausbuchungen` der Rechnung bis dahin zusammen je KOST1 nach den Erlösen, die in ihren `belegen` nach den Korrekturen
 * bleiben (ausbuchungKost1), bis auf die Rundung. Davor ging die Zahlung nach den Vorlagen, und die Ausbuchung räumte je KOST1, was
 * danach offen war.
 */
export function gebuchtVor4180(ausbuchungen: readonly Gebucht[], belege: readonly Gebucht[]): boolean {
  const erloeseJeSatz = jeSatzUndKost1(belege, "entgelt");
  const summe = (je: ReadonlyMap<string | null, number>) => [...je.values()].reduce((s, betrag) => s + betrag, 0);
  return [...jeSatzUndKost1(ausbuchungen)].some(([satz, teile]) => {
    const [steuer, erloese] = [jeKost1(teile), jeKost1(erloeseJeSatz.get(satz))];
    const [ausgebucht, gesamt] = [summe(steuer), summe(erloese)];
    // Je ein Cent aus der Steuer des Belegs und aus der Teilung
    const folgt = (kost1: string | null) => Math.abs((steuer.get(kost1) ?? 0) * gesamt - ausgebucht * (erloese.get(kost1) ?? 0)) <= 2 * Math.abs(gesamt);
    return gesamt !== 0 && ![...steuer.keys(), ...erloese.keys()].every(folgt);
  });
}

/** Ob die KOST1 der Umsatzsteuer, die `ausbuchung` zum Satz einer Zeile gebucht hat, ihren Anteil daran verteilt (kostenDerAusbuchung) */
export function nachSteuerVerteilt(kr: Kontenrahmen, ausbuchung: Gebucht, rechnung: readonly Zeile[]): (z: Zeile) => boolean {
  const [gebucht, berechnet] = [jeSatzUndKost1([ausbuchung]), jeSatzUndKost1([{ kontenrahmen: kr, zeilen: [...rechnung] }])];
  return (z) => {
    const teile = gebucht.get(satzDer(z)) ?? [];
    return teile.reduce((summe, t) => summe + t.betrag, 0) !== 0 && (mitKost1(teile) || mitKost1(berechnet.get(satzDer(z))));
  };
}

/**
 * Die Kostenstellen zu `anteile`, dem eigenen Anteil einer Ausbuchung: je Satz auf den KOST1, die ihre Umsatzsteuer trägt, denn so
 * steht sie auch in der Voranmeldung je Betrieb (#4180). KOST2 trägt die Steuer nicht, sie folgt je KOST1 den `vorlagen`; ebenso
 * alles, wozu weder Ausbuchung noch Rechnung Steuer mit KOST1 gebucht haben, etwa 0 %.
 */
export function kostenDerAusbuchung(
  kr: Kontenrahmen,
  ausbuchung: Buchung,
  vorlagen: Vorlagen,
  { betrag, anteile }: Pick<Stand, "betrag" | "anteile">,
): Kostenanteile {
  const nachVorlagen = kostenNachVorlagen(vorlagen, betrag, anteile);
  const [gebucht, nachSteuer] = [jeSatzUndKost1([ausbuchung]), nachSteuerVerteilt(kr, ausbuchung, vorlagen[1].zeilen)];
  return anteile.map((anteil, i) => {
    const zeile = vorlagen[0].zeilen[i]!;
    if (!nachSteuer(zeile)) return nachVorlagen[i];
    const mitKost2 = (teil: EuerKostenanteil) =>
      vorlagen
        .map(({ zeilen }) =>
          euerKostenanteile(
            zeilen[i]!.kostenanteile?.filter(({ kost1 }) => kost1 === teil.kost1),
            teil.betrag,
          ),
        )
        .find(Boolean) ?? [teil];
    return euerKostenanteile(gebucht.get(satzDer(zeile)), anteil)?.flatMap(mitKost2) ?? nachVorlagen[i];
  });
}

/**
 * Der Stand nach einem Ausgleich, der so zählt, wie er gebucht ist: `erfasst` und dazu sein gespeicherter Anteil, je Satz das
 * Entgelt auf den Erlöszeilen und die Steuer auf den Steuerzeilen, nach deren Beträgen in den `vorlagen`. Nichts, wenn der
 * Anteil nicht den Betrag ergibt oder keine Zeile seinen Satz trägt.
 */
export function standWieGebucht(
  kr: Kontenrahmen,
  vorlagen: Vorlagen,
  erfasst: Stand,
  betrag: number,
  gebucht: readonly TaxShare[] | undefined,
): Stand | undefined {
  if (!gebucht || gebucht.reduce((summe, s) => summe + s.base + s.tax, 0) !== betrag) return undefined;
  const gruppe = ({ zeilen }: Rahmen, satz: BasisPoints, steuer: boolean) => {
    const teil = zeilen.flatMap((z, i) => (satzDer(z) === satz && istEuerSteueranteil(kr, z, "sonst") === steuer ? [{ z, i }] : []));
    return { teil, gesamt: teil.reduce((summe, { z }) => summe + z.credit - z.debit, 0) };
  };
  const anteile = [...erfasst.anteile];
  for (const { rate, base, tax } of gebucht)
    for (const [steuer, ziel] of [
      [false, base],
      [true, tax],
    ] as const) {
      if (ziel === 0) continue;
      const { teil, gesamt } = vorlagen.map((rahmen) => gruppe(rahmen, rate, steuer)).find((g) => g.gesamt !== 0) ?? { teil: [], gesamt: 0 };
      if (gesamt === 0) return undefined;
      const verteilt = zahlungsStand(
        kr,
        teil.map(({ z }) => z),
        gesamt,
        ziel,
      );
      teil.forEach(({ i }, k) => {
        anteile[i] = anteile[i]! + verteilt[k]!;
      });
    }
  const danach = erfasst.betrag + betrag;
  return { betrag: danach, anteile, kosten: erfasst.kosten.length > 0 ? kostenNachVorlagen(vorlagen, danach, anteile) : [] };
}

/** Wie weit der Anteil je Steuersatz vom gespeicherten abweicht, am Entgelt gemessen */
function abstand(kr: Kontenrahmen, zeilen: readonly Zeile[], anteile: readonly number[], gebucht: readonly TaxShare[]): number {
  const entgelt = new Map<BasisPoints, number>();
  zeilen.forEach((z, i) => {
    if (!z.taxCode || istEuerSteueranteil(kr, z, "sonst")) return;
    const satz = satzDer(z);
    entgelt.set(satz, (entgelt.get(satz) ?? 0) - anteile[i]!);
  });
  return [...entgelt].reduce((summe, [satz, betrag]) => summe + Math.abs(betrag - (gebucht.find((g) => g.rate === satz)?.base ?? 0)), 0);
}

/** Der Stand, der am besten zum gespeicherten Anteil passt; bei Gleichstand und ohne gespeicherten der erste */
export function naechster(kr: Kontenrahmen, zeilen: readonly Zeile[], moeglich: readonly Stand[], gebucht: readonly TaxShare[] | undefined): Stand {
  if (!gebucht) return moeglich[0]!;
  const weite = (stand: Stand) => abstand(kr, zeilen, stand.anteile, gebucht);
  return moeglich.reduce((bester, stand) => (weite(stand) < weite(bester) ? stand : bester));
}
