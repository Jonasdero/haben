import { formatEuro } from "@haben/core";
import type { OwnAccountChoice } from "../../../components/EigenesKontoWahl.tsx";
import { Icon } from "../../../components/Icon.tsx";
import type { NeuerBetrag } from "../../../lib/dauerbeleg-neuer-betrag.ts";
import { mitFremdemKonto } from "../../../lib/dauerbeleg-werte.ts";
import type { getDauerbelegDetail } from "../../../server/functions/dauerbelege.ts";

type Vorlage = Awaited<ReturnType<typeof getDauerbelegDetail>>["vorlage"];

/** Hinweise über dem Formular; eine beendete Vorlage zeigt keins und braucht sie nicht */
export function DauerbelegHinweise({
  vorlage,
  ownAccounts,
  neuerBetrag,
}: {
  vorlage: Vorlage;
  ownAccounts: readonly OwnAccountChoice[];
  neuerBetrag: NeuerBetrag | null;
}) {
  if (vorlage.status === "beendet") return null;
  return (
    <>
      {neuerBetrag && (
        <div className="banner banner-info" role="status">
          <span>
            Betrag aus dem Link zu dieser Seite: {formatEuro(neuerBetrag.neu)} statt {formatEuro(neuerBetrag.bisher)}. Vergleiche ihn vor dem Speichern mit der
            Abbuchung auf der Seite Bank.{" "}
            {neuerBetrag.eingetragen
              ? "Er ist eingetragen, aber noch nicht gespeichert."
              : "Der Dauerbeleg hat mehrere Positionen: Trag die neuen Beträge selbst ein und speichere."}{" "}
            Die Änderung gilt nur für künftige Belege, den schon angelegten prüfst du einzeln. Zum neuen Preis gehört in der Regel eine neue Rechnung: Lade sie
            unter „Neuer Vertrag oder Nachtrag“ hoch.
          </span>
        </div>
      )}
      {vorlage.amounts.some((a) => mitFremdemKonto(a, ownAccounts)) && (
        <div className="banner" role="status">
          <Icon name="alert" />
          <span>
            Ein eigenes Konto dieses Dauerbelegs gehört zu einem anderen Kontenrahmen. Es gilt nur noch die Kategorie: Reicht sie, speichere den Dauerbeleg.
            Sonst wähle an der Position ein neues Konto. Positionen mit gleicher Kategorie und gleichem Satz fasst du zusammen.
          </span>
        </div>
      )}
    </>
  );
}
