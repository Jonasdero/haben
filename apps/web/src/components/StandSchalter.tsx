/**
 * Schalter „Heute“ / „31.12.“ über den offenen Posten der Auswertungen (#1110), in der Form von `Segmented` (#2112), aber
 * als Links mit aria-current, weil er wie das Jahr die Adresse wechselt. Absichtlich zwei <a> statt Link: Der
 * Router setzt an einem Link, dessen Suche in der aktuellen enthalten ist, selbst aria-current, dann bliebe „Heute“
 * neben „31.12.“ als aktiv markiert. Der Stand ist ein Zustand in der Adresse; so setzt ihn die Seite, und der
 * Schalter funktioniert ohne JavaScript.
 */
/** `ende`: letzter Tag des Jahres als TT.MM.JJJJ (Wirtschaftsjahr, #2881); „31.12.“ in der Adresse bleibt der Schlüssel */
export function StandSchalter({ year, stichtag, ende }: { year: number; stichtag: string | null; ende: string }) {
  return (
    <div className="segmented" role="group" aria-label="Stand der offenen Posten">
      <a href={`/auswertungen?jahr=${year}`} className="btn" aria-current={stichtag ? undefined : "page"}>
        Heute
      </a>
      <a href={`/auswertungen?jahr=${year}&stichtag=31.12.`} className="btn" aria-current={stichtag ? "page" : undefined}>
        {ende}
      </a>
    </div>
  );
}

/** Hinweis unter der Kopfzeile, solange der Abschlussstand gilt */
export function StandHinweis({ ende }: { ende: string }) {
  return (
    <p className="small muted stand-hinweis">
      Stand {ende}: Die offenen Posten aller drei Tabellen rechnen zum Jahresende; Zahlungen und Belege danach zählen nicht.
    </p>
  );
}
