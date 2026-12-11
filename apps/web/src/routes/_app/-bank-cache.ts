import type { getBankTransaction } from "../../server/functions/bank.ts";
import type { Data } from "./-bank-daten.ts";

type BankStand = Data & { amazonAbruf: boolean };
type UmsatzDetails = Awaited<ReturnType<typeof getBankTransaction>>;
type DetailsLaden = (data: { konto?: string; umsatz: string }) => Promise<UmsatzDetails>;

/** Suchparameter ohne Umsatz: Nur die Auswahl darf die angezeigte Liste wiederverwenden. */
export function bankListenSchluessel({ umsatz: _, ...liste }: { umsatz?: string }, userId: string) {
  return JSON.stringify([userId, liste]);
}

/** Nur Arbeitsspeicher der angezeigten Bankseite; kein localStorage, keine Daten zwischen Sitzungen oder am Server. */
export function umsatzSpeicher(laden: DetailsLaden) {
  let angezeigt: { key: string; data: BankStand; details: Map<string, Promise<UmsatzDetails>> } | undefined;

  function merkbar(data: BankStand, id: string) {
    return data.transactions.some((tx) => tx.id === id && tx.open !== 0);
  }

  function merkenDetails(stand: NonNullable<typeof angezeigt>, id: string, details: Promise<UmsatzDetails>) {
    stand.details.delete(id);
    stand.details.set(id, details);
    // Auch laufende Abfragen zählen zur Grenze. Verdrängt wird der am längsten nicht verwendete Eintrag.
    if (stand.details.size > 50) stand.details.delete(stand.details.keys().next().value!);
  }

  function holen(stand: NonNullable<typeof angezeigt>, id: string) {
    const bekannt = stand.details.get(id);
    if (bekannt) {
      merkenDetails(stand, id, bekannt);
      return bekannt;
    }
    const anfrage = laden({ konto: stand.data.allAccounts ? "alle" : (stand.data.accountId ?? undefined), umsatz: id }).then(
      (details) => {
        // Inzwischen zugeordnet oder nicht mehr im Kontobereich: auch bei noch alter Liste nicht behalten.
        if (!details.detail || details.detail.transaction.open === 0) stand.details.delete(id);
        return details;
      },
      (error: unknown) => {
        stand.details.delete(id);
        throw error;
      },
    );
    if (merkbar(stand.data, id)) merkenDetails(stand, id, anfrage);
    return anfrage;
  }

  return {
    /** Ausschließlich nach dem Rendern merken: SSR und nicht angezeigte Vorladeergebnisse befüllen den Speicher nie. */
    merken(key: string, data: BankStand) {
      if (typeof document === "undefined") return;
      if (angezeigt?.key !== key || angezeigt.data.transactions !== data.transactions) {
        angezeigt = { key, data: { ...data, detail: null }, details: new Map() };
      }
      const id = data.detail?.transaction.id;
      if (id && data.detail?.transaction.open !== 0 && merkbar(data, id)) {
        const { detail, directKinds, kategorien, ownAccounts } = data;
        merkenDetails(angezeigt, id, Promise.resolve({ detail, directKinds, kategorien, ownAccounts }));
      }
    },
    fuer(key: string, umsatz?: string): Promise<BankStand> | undefined {
      if (typeof document === "undefined" || angezeigt?.key !== key || !umsatz) return undefined;
      const stand = angezeigt;
      return holen(stand, umsatz).then((details) => ({ ...stand.data, ...details }));
    },
    /** Höchstens zwei benachbarte offene Umsätze vorladen; Fehler erst bei bewusster Auswahl anzeigen. */
    vorladen(id?: string) {
      if (!angezeigt || !id) return;
      const stand = angezeigt;
      const index = stand.data.transactions.findIndex((tx) => tx.id === id);
      if (index < 0) return;
      for (const tx of [stand.data.transactions[index + 1], stand.data.transactions[index - 1]]) {
        if (tx && merkbar(stand.data, tx.id)) void holen(stand, tx.id).catch(() => {});
      }
    },
    vergessen() {
      angezeigt = undefined;
    },
  };
}
