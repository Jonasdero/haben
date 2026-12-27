import { personenkontoAusNummer } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage, fehlerFelder } from "../lib/format.ts";
import { getNaechstePersonenkonten, getPersonenkontoInhaber } from "../server/functions/contacts.ts";
import type { ContactInput } from "../server/modules/stammdaten/index.ts";
import type { Kontaktrollen } from "./ContactFormTeile.tsx";
import type { PersonenkontenStand, PersonenkontoFehler } from "./ContactPersonenkonten.tsx";

/**
 * Rollen, Vorschlag und Fehler der DATEV-Personenkonten im Kontaktformular (#1439). Das Formular holt die nächsten freien
 * Nummern selbst, sobald „Weitere Angaben“ offen steht: So sind sie frisch, und die Seiten und Dialoge mit dem Formular
 * brauchen sie nicht zu laden. Ohne Antwort nennt der Platzhalter den Bereich. `neu`: Der Kontakt entsteht erst, ohne
 * eigene Kundennummer kann Haben ihm eine geben.
 */
export function usePersonenkonten(initial: ContactInput, offen: boolean, neu: boolean) {
  const [rollen, setRollen] = useState<Kontaktrollen>({ isCustomer: initial.isCustomer ?? true, isSupplier: initial.isSupplier ?? false });
  const naechsteLaden = useServerFn(getNaechstePersonenkonten);
  const inhaberLaden = useServerFn(getPersonenkontoInhaber);
  const [naechste, setNaechste] = useState<PersonenkontenStand["naechste"]>(null);
  const [fehler, setFehler] = useState<PersonenkontoFehler | null>(null);

  // Aus ihnen kommt der Vorschlag, wenn der Schalter in den Einstellungen an ist (#4174); was nie passt, zählt als leer
  const [eigene, setEigene] = useState(() => kontaktNummern(neu, initial.kundennummer, initial.lieferantennummer));
  const { kundennummer, lieferantennummer, kundennummerVergeben } = eigene;
  const anfrage = useRef(0);

  const laden = useCallback(() => {
    const nummer = ++anfrage.current;
    // Nur die Antwort auf die letzte Anfrage zählt
    const uebernehmen = (werte: PersonenkontenStand["naechste"]) => nummer === anfrage.current && setNaechste(werte);
    naechsteLaden({ data: { kundennummer, lieferantennummer, kundennummerVergeben } }).then(uebernehmen, () => uebernehmen(null));
  }, [naechsteLaden, kundennummer, lieferantennummer, kundennummerVergeben]);

  function nummernLesen(form: HTMLFormElement) {
    const daten = new FormData(form);
    const feld = (name: string) => String(daten.get(name) ?? "").trim();
    const jetzt = kontaktNummern(neu, feld("kundennummer"), feld("lieferantennummer"));
    if (jetzt.kundennummer !== kundennummer || jetzt.lieferantennummer !== lieferantennummer || jetzt.kundennummerVergeben !== kundennummerVergeben)
      setEigene(jetzt);
  }
  // Einmal geöffnet, lädt auch zugeklappt nach: Die Überschrift nennt die gewählte Nummer
  const geoeffnet = useRef(offen);
  useEffect(() => {
    geoeffnet.current ||= offen;
    if (geoeffnet.current) laden();
  }, [offen, laden]);

  /**
   * Zeigt einen Fehler an einer der Nummern am Feld statt unter dem Formular (DESIGN.md, Felder); false = er gehört nicht
   * hierher. Hat ein Kontakt die Nummer schon, kommt der Link zu ihm nach.
   */
  function zeigen(error: unknown, eingaben?: ContactInput): boolean {
    const rolle = (["debitor", "kreditor"] as const).find((r) => fehlerFelder(error).includes(`${r}Nr`));
    if (!rolle) return false;
    const aktiv = document.activeElement;
    const neu = { rolle, text: errorMessage(error), kontaktId: null, ansagen: aktiv instanceof HTMLInputElement && aktiv.name === `${rolle}Nr` };
    setFehler(neu);
    const nummer = eingaben?.[`${rolle}Nr`];
    if (nummer != null) {
      laden();
      inhaberLaden({ data: { rolle, nummer } }).then(
        // Nur solange dieselbe Meldung steht
        (kontaktId) => setFehler((jetzt) => (jetzt === neu ? { ...neu, kontaktId } : jetzt)),
        () => {},
      );
    }
    return true;
  }

  const zuruecksetzen = () => setFehler(null);
  const stand: PersonenkontenStand = {
    rollen: { debitor: rollen.isCustomer, kreditor: rollen.isSupplier },
    naechste,
    fehler,
    eigene: { debitor: kundennummer, kreditor: lieferantennummer },
    onBearbeitet: zuruecksetzen,
  };
  return { rollen, setRollen, stand, zeigen, zuruecksetzen, nummernLesen };
}

/** Was der Server für den Vorschlag braucht (getNaechstePersonenkonten); eine Kundennummer von Haben bekommt nur ein neuer Kontakt */
export const kontaktNummern = (neu: boolean, kundennummer: string | null | undefined, lieferantennummer: string | null | undefined) => ({
  kundennummer: String(personenkontoAusNummer("debitor", kundennummer) ?? ""),
  lieferantennummer: String(personenkontoAusNummer("kreditor", lieferantennummer) ?? ""),
  kundennummerVergeben: neu && !kundennummer,
});
