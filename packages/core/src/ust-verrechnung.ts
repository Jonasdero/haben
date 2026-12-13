import { ACCOUNTS, type Kontenrahmen } from "./kontenplan.ts";
import { STEUER_KONTEN } from "./steuerzahlung.ts";

/*
 * Umbuchung der Steuersalden im Abschluss (#2647): Eine Kanzlei bucht zum Jahresende die Salden von Umsatzsteuer, Vorsteuer
 * und Vorauszahlungen auf „Umsatzsteuer laufendes Jahr“. Die Buchung meldet keinen Umsatz und keine Vorsteuer (die
 * Voranmeldung meldet die Umsätze und Vorsteuerbeträge des Zeitraums, § 18 Abs. 1 mit § 16 Abs. 1 und 2 UStG), und Geld
 * fließt nicht (§ 11 Abs. 1 und 2 EStG): Sie verrechnet nur, was im Jahr schon gemeldet und gezahlt ist. Voranmeldung,
 * Erklärung und Übersicht nach Zahlung lassen sie deshalb weg.
 *
 * Konten aus dem DATEV-Kontenrahmen 2026 (SKR03 Art.-Nr. 11174, SKR04 Art.-Nr. 11175).
 */

/** „Umsatzsteuer laufendes Jahr“ im Abschluss einer Kanzlei. */
const UST_LAUFENDES_JAHR = { SKR03: "1789", SKR04: "3840" } as const;

const FORDERUNGEN_VORJAHRE = { SKR03: ["1546"], SKR04: ["1422", "1425"] } as const;
const DATEV_FORDERUNGEN_VERBINDLICHKEITEN = {
  SKR03: ["1545", ...FORDERUNGEN_VORJAHRE.SKR03, "1797"],
  SKR04: ["1420", ...FORDERUNGEN_VORJAHRE.SKR04, "3860"],
} as const;

/**
 * Rechnet das Finanzamt eine Erstattung mit einer Zahlung auf, zählt beides in der EÜR (Anleitung 2025, Zeilen 18 und 58).
 * Erkennbar am Ausgleich zwischen Vorauszahlung und Vorjahren. Die Anrechnung der Sondervorauszahlung und der Abschluss
 * über „Umsatzsteuer laufendes Jahr“ bleiben außen vor (#2948).
 */
export function istUstAufrechnung(kr: Kontenrahmen, zeilen: readonly { account: string }[]): boolean {
  const vorauszahlung = ACCOUNTS[kr].ustVorauszahlung;
  const vorjahre: readonly string[] = [STEUER_KONTEN[kr].ustVorjahr, STEUER_KONTEN[kr].ustFruehereJahre, ...FORDERUNGEN_VORJAHRE[kr]];
  return (
    zeilen.some((z) => z.account === vorauszahlung) &&
    zeilen.some((z) => vorjahre.includes(z.account)) &&
    zeilen.every((z) => z.account === vorauszahlung || vorjahre.includes(z.account))
  );
}

/** Vorauszahlungen und Sondervorauszahlung, Jahresabrechnung, Umsatzsteuerforderungen und -verbindlichkeiten. */
export function ustVerrechnungskonten(kontenrahmen: Kontenrahmen): readonly string[] {
  const a = ACCOUNTS[kontenrahmen];
  const steuer = STEUER_KONTEN[kontenrahmen];
  return [
    a.ustVorauszahlung,
    a.sondervorauszahlung,
    UST_LAUFENDES_JAHR[kontenrahmen],
    steuer.ustVorjahr,
    steuer.ustFruehereJahre,
    ...DATEV_FORDERUNGEN_VERBINDLICHKEITEN[kontenrahmen],
  ];
}

/**
 * § 13b ohne Steuersatz, auf den DATEV die Leistungen nach § 13b zu 7 % bucht: SKR03 1578 „Abziehbare Vorsteuer nach § 13b
 * UStG“ und 1785 „Umsatzsteuer nach § 13b UStG“, SKR04 1408 und 3835. Haben selbst bucht § 13b auf die Konten zu 19 %
 * (ACCOUNTS vorsteuerRc und ustRc); diese kommen aus übernommenen Journalen.
 */
export const DATEV_13B_OHNE_SATZ: Readonly<Record<Kontenrahmen, { vorsteuer: string; ust: string }>> = {
  SKR03: { vorsteuer: "1578", ust: "1785" },
  SKR04: { vorsteuer: "1408", ust: "3835" },
};

/**
 * Umsatzsteuer aus inländischen Umsätzen in übernommenen Journalen, einschließlich im Inland steuerpflichtiger
 * EU-Lieferungen und noch nicht fälliger Steuer (DATEV EÜR 2026, Art. 11079 S. 8–9, Art. 11080 S. 10–11).
 * Mit der Zahlung des Kunden oder der Rückzahlung an ihn wirkt sie in der Anlage EÜR, Kennzahl 140.
 */
export const DATEV_UST_AUS_UMSAETZEN: Record<Kontenrahmen, ReadonlySet<string>> = {
  SKR03: new Set(["1760", "1762", "1764", "1770", "1777", "1778", "1798"]),
  SKR04: new Set(["3800", "3807", "3808", "3810", "3812", "3814", "3831"]),
};

/** Kontenbereiche „von-bis“ oder einzelne Konten, durch Leerzeichen getrennt */
function bereiche(text: string): [number, number][] {
  return text.split(" ").map((teil) => {
    const [von, bis = von] = teil.split("-").map(Number);
    return [von!, bis!];
  });
}

/**
 * Umsatz- und Vorsteuerkonten nach dem DATEV-Kontenrahmen 2026, Grenzen einschließlich: alle Konten, deren Bezeichnung eine
 * Umsatz- oder Vorsteuer nennt, auch die, die Haben selbst nicht bebucht, eine Kanzlei aber auf „Umsatzsteuer laufendes
 * Jahr“ umbucht (Review #2786). Reservierte Nummern dazwischen gehören zum Bereich; auf einigen davon stehen ältere Buchungen
 * von Haben (SKR03 1568 und 1575, SKR04 1403 und 1405).
 * - SKR03 (Art.-Nr. 11174, S. 9–12): 1528–1529 und 1556–1559 Vorsteuer nach § 15a UStG, 1548 Vorsteuer im Folgejahr
 *   abziehbar, 1560–1569 aufzuteilende Vorsteuer, 1570–1579 abziehbare Vorsteuer, 1584–1588 Vorsteuer aus Neufahrzeugen und
 *   Umsatzsteuerlager und Einfuhrumsatzsteuer, 1725 Umsatzsteuer in Folgeperiode fällig, 1728 Umsatzsteuer aus im anderen
 *   EU-Land steuerpflichtigen elektronischen Dienstleistungen, 1760–1788 Umsatzsteuer (nicht fällig, je Satz, EU, Nachsteuer
 *   Kz 65, Kz 69, § 13b), 1794 Dreiecksgeschäft, 1798 OSS.
 * - SKR04 (Art.-Nr. 11175, S. 5 und 13–14): 1376–1377 und 1396–1399 Vorsteuer nach § 15a UStG, 1400–1409 abziehbare und
 *   1410–1419 aufzuteilende Vorsteuer, 1431–1434 Vorsteuer aus Umsatzsteuerlager und Neufahrzeugen, Einfuhrumsatzsteuer und
 *   Vorsteuer im Folgejahr abziehbar, 1436 Dreiecksgeschäft, 3798 wie SKR03 1728, 3800–3839 Umsatzsteuer, 3851 Kz 69, 3865
 *   Umsatzsteuer in Folgeperiode fällig.
 * Nicht dazu: Gegenkonten für § 4 Abs. 3 EStG (SKR03 1580–1582, SKR04 1480–1482), Steuerzahlungen an andere Länder,
 * Forderungen und Verbindlichkeiten aus Vorauszahlungen. datevAccountKind in @haben/import grenzt enger ab (nur 1570–1579
 * und 1770–1779 bzw. 1400–1409 und 3800–3809): Es teilt die Jahressummen in Netto und Steuer.
 */
const DATEV_STEUERKONTEN: Readonly<Record<Kontenrahmen, readonly (readonly [number, number])[]>> = {
  SKR03: bereiche("1528-1529 1548 1556-1579 1584-1588 1725 1728 1760-1788 1794 1798"),
  SKR04: bereiche("1376-1377 1396-1419 1431-1434 1436 3798 3800-3839 3851 3865"),
};

/** Ob ein Sachkonto ein Umsatz- oder Vorsteuerkonto des DATEV-Kontenrahmens ist (DATEV_STEUERKONTEN) */
export function istDatevSteuerkonto(kontenrahmen: Kontenrahmen, account: string): boolean {
  if (!/^\d{4}$/.test(account)) return false;
  const n = Number(account);
  return DATEV_STEUERKONTEN[kontenrahmen].some(([von, bis]) => n >= von && n <= bis);
}

/** Verrechnungskonten je Kontenrahmen */
const VERRECHNUNG: Readonly<Record<Kontenrahmen, ReadonlySet<string>>> = {
  SKR03: new Set(ustVerrechnungskonten("SKR03")),
  SKR04: new Set(ustVerrechnungskonten("SKR04")),
};

/**
 * Ob eine Buchung nur Steuersalden verrechnet: Alle Zeilen stehen auf Steuer- oder Verrechnungskonten, mindestens eine auf
 * einem Verrechnungskonto. Nicht dazu gehören die Umbuchungen, die Haben selbst zwischen Steuerkonten bucht (§ 13b
 * entstanden, Vorsteuer abziehbar, Umsatzsteuer bei Ist fällig), und Zahlungen an das Finanzamt, die eine Zeile auf der Bank
 * haben.
 */
export function istUstVerrechnung(kontenrahmen: Kontenrahmen, zeilen: readonly { account: string }[]): boolean {
  const verrechnung = VERRECHNUNG[kontenrahmen];
  return zeilen.some((z) => verrechnung.has(z.account)) && zeilen.every((z) => verrechnung.has(z.account) || istDatevSteuerkonto(kontenrahmen, z.account));
}
