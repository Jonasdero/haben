/** KI-Auslesung läuft nach der Antwort weiter; Fehler landen am Beleg. */
export const inBackground = (work: Promise<void>) => void work.catch((error) => console.error("Belegauslesung", error));
