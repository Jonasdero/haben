import type { BasisPoints, Cents, Prozent } from "@haben/core";
import type { Tx } from "../../db/index.ts";
import type { CostCenterAssignment } from "../kostenstellen/index.ts";
import {
  istEntnahme,
  loadPositionen,
  schreibePositionen,
  schreibePositionenAusBeleg,
  schreibePositionenAusZeilen,
  sperreKostenstellen,
  type Belegposition,
  type Belegzeile,
  type NeuePosition,
} from "./positionen.ts";

/*
 * Kostenstellen als Vorgabe für den ganzen Beleg (#3501): Die REST-API nimmt sie beim Hochladen an, Positionen gibt es
 * aber erst nach der Auslesung. Bis dahin stehen sie an einer leeren Position ohne Kategorie und Betrag, danach an jeder
 * betrieblichen Position. Erneutes Auslesen übernimmt, was alle betrieblichen Positionen gemeinsam haben.
 */

type Vorgabe = Required<CostCenterAssignment>;

const OHNE_VORGABE: Vorgabe = { kost1Id: null, kost2Id: null };

/** Ein Bescheid über Einfuhrumsatzsteuer trägt keine Kostenstelle (pruefeBelegKostenstellen) */
const ohneKostenstelle = (category: string | null) => category === "einfuhrumsatzsteuer";

/** Die leere Position mit der Vorgabe; ohne Vorgabe keine. Bei Fremdwährung trägt jede Position ihr Netto laut Beleg */
export function vorgabePosition({ kost1Id = null, kost2Id = null }: CostCenterAssignment, fremd = false): NeuePosition[] {
  if (!kost1Id && !kost2Id) return [];
  return [{ category: null, ownAccountId: null, kost1Id, kost2Id, taxRate: 1900, net: 0, tax: 0, originalNet: fremd ? 0 : null, description: "" }];
}

type Vergleichsposition = Pick<Belegposition, "category" | "ownAccountId" | "kost1Id" | "kost2Id" | "net" | "description"> & { originalNet?: Cents | null };

/** Ob die Position nur die Vorgabe trägt. Sie steht für keinen Betrag, ihr Steuersatz zählt deshalb nicht zum Beleg. */
export const istVorgabePosition = (p: Vergleichsposition): boolean =>
  Boolean(p.kost1Id || p.kost2Id) && p.category === null && !p.ownAccountId && p.net === 0 && !p.originalNet && p.description === "";

/** Je Feld die Kostenstelle, die alle betrieblichen Positionen tragen; verschiedene lassen sich neuen nicht zuordnen */
export function gemeinsameKostenstellen(positionen: readonly Pick<Belegposition, "category" | "kost1Id" | "kost2Id">[]): Vorgabe {
  const betrieblich = positionen.filter((p) => !istEntnahme(p) && !ohneKostenstelle(p.category));
  const gemeinsam = (feld: keyof Vorgabe) => {
    const id = betrieblich[0]?.[feld] ?? null;
    return betrieblich.every((p) => (p[feld] ?? null) === id) ? id : null;
  };
  return { kost1Id: gemeinsam("kost1Id"), kost2Id: gemeinsam("kost2Id") };
}

/** Die Vorgabe eines Belegs vor dem Ersetzen seiner Positionen, gesperrt vor dem ersten Eintrag ins Audit-Log */
export async function ladeVorgabe(tx: Tx, documentId: string): Promise<Vorgabe> {
  const vorgabe = gemeinsameKostenstellen(await loadPositionen(documentId, tx));
  await sperreKostenstellen(tx, [vorgabe]);
  return vorgabe;
}

type Kontierung = Pick<Belegposition, "category"> & { privateShare: Prozent; fremd: boolean; abrechnung?: boolean };
type Betrag = { taxRate: BasisPoints; net: Cents; tax: Cents; originalNet?: Cents | null; originalTax?: Cents | null };

/**
 * Positionen nach der Auslesung mit der Vorgabe: Erkannte Belegzeilen gehen vor, sie ergeben eine Position je Zeile statt
 * einer je Steuersatz (#1975); eine Zeile mit eigener Kategorie (#3636) nimmt die Vorgabe nach dieser. Ohne Beträge bleibt nur die leere Position, damit die Vorgabe nicht verloren geht.
 */
export async function schreibePositionenMitVorgabe(
  tx: Tx,
  documentId: string,
  vorgabe: Vorgabe,
  kontierung: Kontierung,
  amounts: readonly Betrag[],
  zeilen: readonly Belegzeile[] = [],
): Promise<void> {
  const mitVorgabe = <K extends Pick<Belegposition, "category">>(k: K) => ({ ...k, ...(ohneKostenstelle(k.category) ? OHNE_VORGABE : vorgabe) });
  const beleg = { ...mitVorgabe(kontierung), ownAccountId: null };
  const eigene = zeilen.map((zeile) => (zeile.kontierung ? { ...zeile, kontierung: mitVorgabe(zeile.kontierung) } : zeile));
  if (eigene.length > 0) await schreibePositionenAusZeilen(tx, documentId, eigene, beleg, amounts);
  else if (amounts.length > 0) await schreibePositionenAusBeleg(tx, documentId, beleg, amounts);
  else await schreibePositionen(tx, documentId, vorgabePosition(vorgabe, kontierung.fremd));
}
