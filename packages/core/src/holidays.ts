import type { Bundesland } from "./steuernummer.ts";

/** ISO-Datum plus Tage, z. B. Fälligkeit = Rechnungsdatum + Zahlungsziel */
export function addDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().split("T", 1)[0]!;
}

/** Die ISO-Darstellung von Date füllt kurze Jahre auf und kennzeichnet erweiterte Jahre mit Vorzeichen. */
const isoYear = (year: number) =>
  year >= 0 && year <= 9999 ? String(year).padStart(4, "0") : `${year < 0 ? "-" : "+"}${String(Math.abs(year)).padStart(6, "0")}`;

/** Ostersonntag nach der Gaußschen Osterformel (Anonymer Gregorianischer Algorithmus) */
export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${isoYear(year)}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Gesetzliche Feiertage, die im ganzen Bundesland gelten. Feiertage nur einzelner Gemeinden
 * (Fronleichnam in Teilen Sachsens und Thüringens, Mariä Himmelfahrt in Bayern, Augsburger
 * Friedensfest) fehlen bewusst.
 */
export function publicHolidays(year: number, bundesland: Bundesland | null): Map<string, string> {
  const easter = easterSunday(year);
  const fixed = (mmdd: string) => `${isoYear(year)}-${mmdd}`;
  const days = new Map<string, string>([
    [fixed("01-01"), "Neujahr"],
    [addDays(easter, -2), "Karfreitag"],
    [addDays(easter, 1), "Ostermontag"],
    [fixed("05-01"), "Tag der Arbeit"],
    [addDays(easter, 39), "Christi Himmelfahrt"],
    [addDays(easter, 50), "Pfingstmontag"],
    [fixed("10-03"), "Tag der Deutschen Einheit"],
    [fixed("12-25"), "1. Weihnachtstag"],
    [fixed("12-26"), "2. Weihnachtstag"],
  ]);
  if (!bundesland) return days;
  const add = (states: Bundesland[], date: string, name: string) => {
    if (states.includes(bundesland)) days.set(date, name);
  };
  add(["BW", "BY", "ST"], fixed("01-06"), "Heilige Drei Könige");
  // Berlin seit 2019, Mecklenburg-Vorpommern seit 2023
  if (year >= 2019) add(["BE"], fixed("03-08"), "Internationaler Frauentag");
  if (year >= 2023) add(["MV"], fixed("03-08"), "Internationaler Frauentag");
  add(["BW", "BY", "HE", "NW", "RP", "SL"], addDays(easter, 60), "Fronleichnam");
  add(["SL"], fixed("08-15"), "Mariä Himmelfahrt");
  if (year >= 2019) add(["TH"], fixed("09-20"), "Weltkindertag");
  add(["BB", "HB", "HH", "MV", "NI", "SN", "ST", "SH", "TH"], fixed("10-31"), "Reformationstag");
  add(["BW", "BY", "NW", "RP", "SL"], fixed("11-01"), "Allerheiligen");
  // Buß- und Bettag: Mittwoch vor dem 23. November
  const nov23 = new Date(`${fixed("11-23")}T00:00:00Z`);
  const back = (nov23.getUTCDay() - 3 + 7) % 7 || 7;
  add(["SN"], addDays(fixed("11-23"), -back), "Buß- und Bettag");
  return days;
}

/** Samstag, Sonntag oder Feiertag im Bundesland */
export function isNonWorkingDay(isoDate: string, bundesland: Bundesland | null): boolean {
  const date = new Date(`${isoDate}T00:00:00Z`);
  const weekday = date.getUTCDay();
  if (weekday === 0 || weekday === 6) return true;
  return publicHolidays(date.getUTCFullYear(), bundesland).has(isoDate);
}

/** Das Datum selbst oder, wenn es auf Samstag, Sonntag oder einen Feiertag fällt, der nächste Werktag (§ 193 BGB, § 108 Abs. 3 AO) */
export function naechsterWerktag(isoDate: string, bundesland: Bundesland | null): string {
  // Die Rekursion bleibt flach: Wochenende und Feiertage ergeben höchstens vier freie Tage in Folge (Karfreitag bis Ostermontag)
  return isNonWorkingDay(isoDate, bundesland) ? naechsterWerktag(addDays(isoDate, 1), bundesland) : isoDate;
}

/** Das Datum selbst oder, wenn es auf Samstag, Sonntag oder einen Feiertag fällt, der Werktag davor */
export function vorigerWerktag(isoDate: string, bundesland: Bundesland | null): string {
  // Flach wie bei naechsterWerktag
  return isNonWorkingDay(isoDate, bundesland) ? vorigerWerktag(addDays(isoDate, -1), bundesland) : isoDate;
}

/** Die arbeitsfreien Tage direkt nach (`richtung` 1) oder vor (−1) dem Datum, vom Datum weg; höchstens vier in Folge */
export function freieTageInFolge(isoDate: string, bundesland: Bundesland | null, richtung: 1 | -1): string[] {
  const tag = addDays(isoDate, richtung);
  return isNonWorkingDay(tag, bundesland) ? [tag, ...freieTageInFolge(tag, bundesland, richtung)] : [];
}

/**
 * Fälligkeit: Rechnungsdatum plus Zahlungsziel. Fällt das Ende auf ein Wochenende oder einen
 * Feiertag, gilt der nächste Werktag (§ 193 BGB).
 */
export function invoiceDueDate(issueDate: string, paymentTermDays: number, bundesland: Bundesland | null): string {
  const date = addDays(issueDate, paymentTermDays);
  return paymentTermDays === 0 ? date : naechsterWerktag(date, bundesland);
}
