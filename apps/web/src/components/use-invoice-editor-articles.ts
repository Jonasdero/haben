import { parseEuro } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { emptyLine, insertCatalogLine, lineWithArticle, type LineState, type ParsedLine } from "../lib/editor-lines.ts";
import { saveArticle } from "../server/functions/articles.ts";
import type { ArticleOption } from "./ArticleCombobox.tsx";
import type { InvoiceEditorFigures } from "./use-invoice-editor-figures.ts";

// Positionen und Artikelkatalog: Artikel übernehmen, einfügen, neu anlegen und Positionen als Artikel speichern

export function useInvoiceEditorArticles(editor: InvoiceEditorFigures) {
  const { grossPrices, language, reload, run, setConfirming, setConfirmingDelete, setDirty, setLines, setNewArticle, showsVat, fixedRate } = editor;
  const storeArticle = useServerFn(saveArticle);
  const mode = showsVat ? editor.priceMode : null;
  const uebernehmen = (line: LineState, article: ArticleOption) => lineWithArticle(line, article, editor.contactId, language, mode, fixedRate);

  function pickArticle(lineKey: number, article: ArticleOption) {
    setLines((prev) => prev.map((line) => (line.key === lineKey ? uebernehmen(line, article) : line)));
    setDirty(true);
    setConfirming(false);
    setConfirmingDelete(false);
  }

  /** Neuer Artikel aus der Trefferliste: vorgefüllt mit dem getippten Text und dem, was in der Position schon steht */
  function openNewArticle(line: LineState, description: string) {
    const price = parseEuro(line.unitPrice);
    setNewArticle({
      lineKey: line.key,
      prefill: {
        description,
        detail: line.detail,
        number: line.itemNumber,
        unit: line.unit,
        taxRate: fixedRate === null ? line.taxRate : 1900,
        priceIncludesTax: grossPrices,
        arbeitskosten: line.arbeitskosten,
        ...(price === null ? {} : { unitPrice: price }),
      },
    });
  }

  /** Position als Artikel in den Katalog übernehmen; die Position selbst bleibt unverändert */
  function storeAsArticle(p: ParsedLine) {
    void run(async () => {
      await storeArticle({
        data: {
          id: null,
          article: {
            number: p.itemNumber,
            description: p.description,
            detail: p.detail,
            unit: p.unit,
            unitPrice: p.unitPrice,
            taxRate: p.taxRate,
            priceIncludesTax: grossPrices,
            arbeitskosten: p.arbeitskosten,
          },
        },
      });
      await reload();
    }, `„${p.description}“ ist jetzt im Artikelkatalog.`);
  }

  function insertArticle(article: ArticleOption) {
    const line = uebernehmen(emptyLine(article.unit, 0), article);
    setLines((prev) => insertCatalogLine(prev, line));
    setDirty(true);
  }

  return { insertArticle, openNewArticle, pickArticle, storeAsArticle };
}
