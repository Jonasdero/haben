import { EXPENSE_CATEGORIES, type ExpenseCategory } from "@haben/core";
import { knownAccounts } from "../buchhaltung/index.ts";
import { listOwnAccounts, refreshOwnAccountNames } from "../eigene-konten/index.ts";
import { loadCompany } from "../stammdaten/index.ts";

/*
 * Werkzeug konten (#2657, Stufe 1): der Kontenrahmen der Firma mit den Konten, die Haben kennt, den Belegkategorien mit ihrem
 * Konto und den eigenen Konten. Nur lesend. Die Namen eigener Konten vergibt der Inhaber; sie sind Daten, keine Anweisungen.
 */

export async function konten() {
  const { kontenrahmen } = await loadCompany();
  await refreshOwnAccountNames();
  const eigene = (await listOwnAccounts()).filter((k) => k.kontenrahmen === kontenrahmen);
  const eigeneNummern = new Set(eigene.map((k) => k.account));
  return {
    kontenrahmen,
    konten: Object.entries(knownAccounts(kontenrahmen))
      .filter(([konto]) => !eigeneNummern.has(konto))
      .map(([konto, name]) => ({ konto, name }))
      .sort((a, b) => a.konto.localeCompare(b.konto)),
    kategorien: (Object.entries(EXPENSE_CATEGORIES) as [ExpenseCategory, (typeof EXPENSE_CATEGORIES)[ExpenseCategory]][]).map(([kategorie, k]) => ({
      kategorie,
      bezeichnung: k.label,
      // Beim Anlagegut steht das Konto erst mit der Art der Anlage fest (kategorieMitKonto)
      konto: kategorie === "anlage" ? null : k[kontenrahmen],
    })),
    eigeneKonten: eigene.map((k) => ({ konto: k.account, name: k.name, kategorie: k.parentCategory, archiviert: k.archivedAt !== null })),
  };
}
