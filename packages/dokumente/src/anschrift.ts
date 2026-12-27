import { countryName } from "./format.ts";
import { TEXTS, type Texts } from "./i18n.ts";
import type { MetaZeile } from "./format.ts";
import type { Address, Buyer, DeliveryAddress, Seller } from "./types.ts";

/** Anschriften auf den Belegen: Zeilen einer Anschrift, Absenderzeile und Empfängerblock */

/** `inland`: Land des Ausstellers (BT-40); eine Anschrift dort bekommt keine Länderzeile */
export function addressLines(address: Address, inland: string, t: Texts = TEXTS.de): string[] {
  // Der Adresszusatz (Abteilung, c/o) steht vor der Straße (#914). Leere Felder ergeben keine Zeile: Eine Kleinbetragsrechnung
  // kommt ohne Anschrift des Kunden aus, auf dem Beleg steht dann nur, was am Kontakt steht (#3639)
  const lines = [address.adresszusatz, address.strasse, `${address.plz} ${address.ort}`.trim()].filter((zeile): zeile is string => !!zeile?.trim());
  if (address.land.toUpperCase() !== inland.toUpperCase()) lines.push(countryName(address.land, t.countryLocale).toUpperCase());
  return lines;
}

/** Name der Firma für den Briefkopf der Vorlagen; den Namenszusatz (#1361) setzen Layouts klein darunter, die den Namen groß zeigen */
export const authorData = (seller: Seller): { author: string; authorAddition?: string } => ({
  author: seller.name,
  ...(seller.namenszusatz ? { authorAddition: seller.namenszusatz } : {}),
});

/** Absender als Zeilen für den Fuß: Name, Namenszusatz (#1361), dann die Anschrift */
export const sellerLines = (seller: Seller, t: Texts = TEXTS.de): string[] => [
  seller.name,
  ...(seller.namenszusatz ? [seller.namenszusatz] : []),
  ...addressLines(seller, seller.land, t),
];

/**
 * Kleine Absenderzeile über dem Anschriftfeld; der Adresszusatz der Firma (c/o) steht zwischen Name und Straße (#923). Der
 * Namenszusatz fehlt hier: Die Zeile muss ins Fenster des Umschlags passen (#1361)
 */
export function senderLine(seller: Seller): string {
  return [seller.name, ...(seller.adresszusatz ? [seller.adresszusatz] : []), seller.strasse, `${seller.plz} ${seller.ort}`].join(" · ");
}

/** Absender für eigene Layouts (Feld sender): Firmenname, Marke und Kontaktangaben des Markenprofils (#245) */
export function senderData(seller: Seller) {
  const oder = (wert: string | undefined) => wert?.trim() || null;
  return { name: seller.name, brand: oder(seller.marke), email: seller.email, phone: oder(seller.telefon), website: oder(seller.website) };
}

/**
 * Empfängerblock aller Belege, eine Zeile je Eintrag: Name des Käufers, bei einem Ansprechpartner dessen Abteilung
 * (#3958) und Name (#424), englisch mit „FAO“, dann die Anschrift. Jede Zeile kommt als Eintrag im Feld `recipient` bei
 * jeder Vorlage an, auch bei eigenen. Die Anschriftzone hat nach DIN 5008 sechs Zeilen: Wären es sieben, steht der
 * Adresszusatz hinter der Straße, getrennt mit „//“. Ein c/o bleibt vor der Straße, es nennt einen weiteren Empfänger.
 */
export function recipientLines(buyer: Buyer, inland: string, t: Texts = TEXTS.de): string[] {
  const person = buyer.ansprechpartner;
  const zeilen = (anschrift: Address) => [
    buyer.name,
    ...(person?.abteilung ? [person.abteilung] : []),
    ...(person ? [t.attention(person.name)] : []),
    ...addressLines(anschrift, inland, t),
  ];
  const alle = zeilen(buyer);
  const zusatz = buyer.adresszusatz?.trim();
  if (alle.length <= 6 || !zusatz || !buyer.strasse.trim() || /\bc\/o\b/i.test(zusatz)) return alle;
  return zeilen({ ...buyer, strasse: `${buyer.strasse} // ${zusatz}`, adresszusatz: undefined });
}

/**
 * Abweichende Lieferanschrift (#913) auf Rechnung, Angebot, Auftragsbestätigung und Lieferschein: als Zeile im Kopfblock
 * (meta, Gruppe „referenz“), die jedes Layout schon setzt, und als Block für eigene Layouts, die sie neben die Anschrift
 * stellen wollen. Ohne abweichende Anschrift nichts.
 */
export function deliveryAddressData(address: DeliveryAddress | undefined, inland: string, t: Texts = TEXTS.de) {
  if (!address) return { meta: [] as MetaZeile[], deliveryAddress: null };
  const lines = [address.name, ...addressLines(address, inland, t)];
  return {
    meta: [{ label: t.deliveryAddress, value: lines.join(", "), group: "referenz" as const }],
    deliveryAddress: { label: t.deliveryAddress, lines },
  };
}
