import { useState } from "react";
import { adoptInboxOutgoingUnambiguous, checkInboxOutgoingUnambiguous } from "../server/functions/inbox.ts";
import { inPaketen } from "./in-paketen.ts";

/** Ein geprüfter Eintrag für „Alle eindeutigen übernehmen“: eindeutig mit Nummer, Kunde, Steuerbehandlung und Betrag, sonst mit Grund */
export type Geprueft = Awaited<ReturnType<typeof checkInboxOutgoingUnambiguous>>[number];

/** Was „Alle eindeutigen übernehmen“ erledigt hat und was mit welchem Grund ins Formular geht */
export type Uebernahme = { uebernommen: number; offen: { id: string; nummer: string; grund: string }[] };

const meldung = (e: unknown, sonst: string) => (e instanceof Error ? e.message : sonst);

/**
 * „Alle eindeutigen übernehmen“ auf der Karte „Zu übernehmen“ (#2628): prüfen, Rückfrage, übernehmen und die übrigen Einträge
 * danach im Formular öffnen. Liste, Ladezustand und Fehler teilt es mit usePostfachAusgang.
 */
export function useEindeutigeUebernahme({
  nummerFuer,
  setBusy,
  setError,
  danach,
}: {
  /** Die Nummer aus der E-Rechnung, sonst aus dem Dateinamen wie in der Tabelle */
  nummerFuer: (id: string, nummer: string | null) => string;
  setBusy: (busy: boolean) => void;
  setError: (error: string | null) => void;
  /** Nach dem Übernehmen: Liste neu laden und die übrigen Einträge nacheinander im Formular öffnen */
  danach: (rest: string[]) => Promise<void>;
}) {
  /** Offene Rückfrage mit allen geprüften Einträgen; null = keine */
  const [eindeutige, setEindeutige] = useState<Geprueft[] | null>(null);
  const [uebernahme, setUebernahme] = useState<Uebernahme | null>(null);

  const offenOf = (ergebnis: readonly ({ id: string; nummer: string | null } & ({ grund: string } | object))[]) =>
    ergebnis.flatMap((e) => ("grund" in e ? [{ id: e.id, nummer: nummerFuer(e.id, e.nummer), grund: e.grund }] : []));

  /** Erster Schritt: prüfen und die Rückfrage öffnen; ist nichts eindeutig, nur die Gründe nennen */
  async function eindeutigePruefen(ids: string[]) {
    setBusy(true);
    setError(null);
    setUebernahme(null);
    try {
      const geprueft = await inPaketen(ids, (teil) => checkInboxOutgoingUnambiguous({ data: { ids: teil } }));
      if (geprueft.some((g) => g.eindeutig)) setEindeutige(geprueft);
      else setUebernahme({ uebernommen: 0, offen: offenOf(geprueft) });
    } catch (e) {
      setError(meldung(e, "Die wartenden Ausgangsrechnungen lassen sich nicht prüfen."));
    } finally {
      setBusy(false);
    }
  }

  /** Übernimmt die eindeutigen und gibt die IDs zurück, die danach im Formular öffnen */
  async function uebernehmen(geprueft: Geprueft[]): Promise<string[]> {
    try {
      const eindeutig = geprueft.filter((g) => g.eindeutig).map((g) => g.id);
      const ergebnis = await inPaketen(eindeutig, (teil) => adoptInboxOutgoingUnambiguous({ data: { ids: teil } }));
      const erledigt = new Set(ergebnis.flatMap((e) => ("invoiceId" in e ? [e.id] : [])));
      const offen = [...offenOf(geprueft), ...offenOf(ergebnis)];
      setUebernahme({ uebernommen: erledigt.size, offen });
      return offen.map((e) => e.id);
    } catch (e) {
      setError(meldung(e, "Die Ausgangsrechnungen ließen sich nicht übernehmen."));
      return [];
    } finally {
      setBusy(false);
    }
  }

  /** Nach der Bestätigung: übernehmen, dann öffnen die übrigen Einträge nacheinander im Formular */
  async function eindeutigeBestaetigt() {
    const geprueft = eindeutige ?? [];
    setEindeutige(null);
    setBusy(true);
    setError(null);
    await danach(await uebernehmen(geprueft));
  }

  return { eindeutige, setEindeutige, uebernahme, eindeutigePruefen, eindeutigeBestaetigt };
}
