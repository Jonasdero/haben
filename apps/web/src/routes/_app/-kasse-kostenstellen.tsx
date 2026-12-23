import type { KostenstellenWahlwert } from "../../components/KostenstelleWahl.tsx";
import { BankKostenstellenWahl, type BankKostenwahl } from "./-bank-kostenstellen.tsx";

/** KOST1 und KOST2 einer Bareinnahme (#3770); bei bar bezahlter Rechnung gelten sie nur der weiteren Einnahme */
export function KasseKostenstellen(props: {
  art: string;
  kostenstellen: readonly KostenstellenWahlwert[];
  wert: BankKostenwahl;
  onChange: (wahl: BankKostenwahl) => void;
}) {
  const { art, ...wahl } = props;
  return (
    <BankKostenstellenWahl
      {...wahl}
      label={art === "rechnung" ? " der weiteren Einnahme" : ""}
      // Nur mit eingeschalteten Sphären sagt eine KOST1, wohin sie zählt
      kost1Pflicht={wahl.kostenstellen.some((k) => k.sphaerenText)}
    />
  );
}
