import type { computeUstva, ReverseChargeIn } from "@haben/core";
import { KZ_TEXT } from "./-kennzahl-texte.ts";
import type { PageData } from "./-zeitraum-quellen.tsx";

export type Ustva = ReturnType<typeof computeUstva>;

/** Zeilen der Umsätze, des § 13b und des innergemeinschaftlichen Erwerbs, je mit den Buchungen dahinter */
export function kennzahlZeilen(data: PageData, shown: Ustva, computed: Ustva, editable: boolean) {
  // Die Kennzahl folgt der Behandlung: Kz 81/86 gehört zu „regulaer“, jede andere Behandlung hat ihre eigene Zeile (#2557)
  const revenue = (rate: number) => data.figures.revenue.filter((r) => r.treatment === "regulaer" && r.rate === rate);
  const treated = (treatment: string) => data.figures.revenue.filter((r) => r.treatment === treatment);
  const kz48 = [...treated("steuerfrei"), ...data.figures.kleinunternehmerUmsaetze]; // samt Umsätzen als Kleinunternehmer (#1268)
  const rows = [
    { kz: "81", field: "kz81" as const, label: KZ_TEXT["81"], base: shown.kz81, tax: shown.tax81 as number | null, sources: revenue(1900) },
    { kz: "86", field: "kz86" as const, label: KZ_TEXT["86"], base: shown.kz86, tax: shown.tax86 as number | null, sources: revenue(700) },
    // 0 % nach § 12 Abs. 3 UStG (Photovoltaik, #3407); ohne die Quellen, die das Journal ohne Kennzahl trägt
    {
      kz: "87",
      field: "kz87" as const,
      label: KZ_TEXT["87"],
      base: shown.kz87,
      tax: null,
      sources: revenue(0).filter((r) => !r.ohneKennzahl),
    },
    {
      kz: "21",
      field: "kz21" as const,
      label: KZ_TEXT["21"],
      base: shown.kz21,
      tax: null,
      sources: treated("reverse_charge"),
    },
    {
      kz: "60",
      field: "kz60" as const,
      label: KZ_TEXT["60"],
      base: shown.kz60,
      tax: null,
      sources: treated("bauleistung_13b"),
    },
    {
      kz: "45",
      field: "kz45" as const,
      label: KZ_TEXT["45"],
      base: shown.kz45,
      tax: null,
      sources: treated("drittland"),
    },
    {
      kz: "50",
      field: "kz50" as const,
      label: KZ_TEXT["50"],
      base: shown.kz50,
      tax: null,
      // Wie Kz 87 ohne 0 %, die das Journal ohne Kennzahl trägt: Sie zählen auch nicht in Kz 50
      sources: data.figures.revenue.filter((r) => r.writeOffKind === "forderungsausfall" && r.treatment === "regulaer" && !r.ohneKennzahl),
    },
    { kz: "48", field: "kz48" as const, label: KZ_TEXT["48"], base: shown.kz48, tax: null, sources: kz48 },
    {
      kz: "41",
      field: "kz41" as const,
      label: KZ_TEXT["41"],
      base: shown.kz41,
      tax: null,
      sources: treated("ig_lieferung"),
    },
    {
      kz: "43",
      field: "kz43" as const,
      label: KZ_TEXT["43"],
      base: shown.kz43,
      tax: null,
      sources: [...treated("ausfuhr"), ...treated("steuerfrei_vorsteuer")],
    },
    // Kz 87, 21, 45, 50, 48, 41 und 43 nur zeigen, wenn es dort etwas gibt oder von Hand eingetragen wird
  ].filter((row) => ["81", "86"].includes(row.kz) || editable || row.base !== 0 || computed[row.field] !== 0);
  // § 13b als Leistungsempfänger: Bemessungsgrundlage und Steuer, nur wenn belegt oder von Hand
  const rcSources = (...kinds: ReverseChargeIn[]) => data.figures.reverseCharge.filter((r) => kinds.includes(r.reverseCharge));
  const rcRows = [
    {
      kz: "46",
      taxKz: "47",
      base: "kz46" as const,
      tax: "kz47" as const,
      label: KZ_TEXT["46"],
      sources: rcSources("eu"),
    },
    {
      kz: "84",
      taxKz: "85",
      base: "kz84" as const,
      tax: "kz85" as const,
      label: KZ_TEXT["84"],
      // Zeile 32: Drittland (Abs. 2 Nr. 1) und Bauleistungen im Inland (Abs. 2 Nr. 4, #1934)
      sources: rcSources("drittland", "bau"),
    },
  ].filter((row) => editable || shown[row.base] !== 0 || shown[row.tax] !== 0 || computed[row.base] !== 0 || computed[row.tax] !== 0);
  // Innergemeinschaftlicher Erwerb: Bemessungsgrundlage 89/93, die Steuer rechnet das Formular daraus; Vorsteuer in Kz 61
  const igeSources = (rate: number) => data.figures.igErwerb.filter((r) => r.rate === rate);
  const igeRows = [
    { kz: "89", field: "kz89" as const, label: KZ_TEXT["89"], tax: shown.tax89, sources: igeSources(1900) },
    { kz: "93", field: "kz93" as const, label: KZ_TEXT["93"], tax: shown.tax93, sources: igeSources(700) },
  ].filter((row) => editable || shown[row.field] !== 0 || computed[row.field] !== 0);
  return { rows, rcRows, igeRows };
}
