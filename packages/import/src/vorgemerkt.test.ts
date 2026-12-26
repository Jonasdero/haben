import { describe, expect, it } from "vitest";
import type { EbTransaction } from "./enablebanking/client.ts";
import type { VividTransaction } from "./vivid/client.ts";
import { enableBankingVormerkungen, fintsVormerkungen, vividVormerkungen } from "./vorgemerkt.ts";

describe("enableBankingVormerkungen", () => {
  const karte: EbTransaction = {
    entry_reference: "ref-1",
    status: "PDNG",
    transaction_amount: { currency: "EUR", amount: "49.99" },
    credit_debit_indicator: "DBIT",
    booking_date: null,
    value_date: "2026-10-19",
    creditor: { name: "Telefon  Beispiel GmbH" },
    creditor_account: { iban: "DE89 3704 0044 0532 0130 00" },
    remittance_information: ["Mobilfunk", "10/2026"],
    bank_transaction_code: { description: "Kartenzahlung" },
  };

  it("nimmt nur PDNG, mit Vorzeichen, Gegenseite und dem Tag, den die Bank nennt", () => {
    const uebrige = ["BOOK", "CNCL", "RJCT", "HOLD", undefined].map((status) => ({ ...karte, status }));
    expect(enableBankingVormerkungen([...uebrige, karte])).toEqual([
      {
        date: "2026-10-19",
        amount: -4999,
        counterpartyName: "Telefon Beispiel GmbH",
        counterpartyIban: "DE89370400440532013000",
        purpose: "Mobilfunk 10/2026",
      },
    ]);
  });

  it("zeigt eine Vormerkung ohne Kennung und ohne Tag, statt einen Tag zu erfinden", () => {
    const [ohne] = enableBankingVormerkungen([{ ...karte, entry_reference: null, value_date: null }]);
    expect(ohne).toMatchObject({ date: null, amount: -4999 });
  });

  it("lässt eine Vormerkung in Fremdwährung oder ohne lesbaren Betrag weg", () => {
    const betrag = (currency: string, amount: string) => ({ ...karte, transaction_amount: { currency, amount } });
    expect(enableBankingVormerkungen([betrag("USD", "10.00"), betrag("EUR", "zehn")])).toEqual([]);
  });

  it("nimmt einen Tag, den es nicht gibt, als keine Angabe und lässt NUL-Zeichen weg, die PostgreSQL ablehnt", () => {
    const krumm = { ...karte, value_date: "2026-02-31", creditor: { name: "Telefon\u0000 GmbH" }, remittance_information: ["Mobil\u0000funk"] };
    expect(enableBankingVormerkungen([krumm])).toMatchObject([{ date: null, counterpartyName: "Telefon GmbH", purpose: "Mobilfunk" }]);
  });
});

describe("vividVormerkungen", () => {
  const karte: VividTransaction = {
    id: "u-1",
    account_id: "k-1",
    type: "card_payment",
    state: "pending",
    amount: "-8.00",
    currency: "EUR",
    show_at: "2026-10-19T22:30:00Z",
    created_at: "2026-10-19T22:30:05Z",
    merchant: { name: "Kaffee Beispiel", city: "Leipzig", country: "DE" },
    card: { last_4: "4242" },
  };

  it("nimmt nur pending in Euro, mit dem Tag in Deutschland, und eine id auf zwei Seiten einmal", () => {
    const uebrige = ["completed", "declined", "unbekannt"].map((state) => ({ ...karte, id: state, state }));
    expect(vividVormerkungen([karte, ...uebrige, { ...karte, id: "usd", currency: "USD" }, karte])).toEqual([
      { date: "2026-10-20", amount: -800, counterpartyName: "Kaffee Beispiel", purpose: "Kartenzahlung, Karte …4242, Leipzig, DE" },
    ]);
  });
});

describe("fintsVormerkungen", () => {
  const umsatz = { amount: -49.99, remoteName: "Telekom", purpose: "Telefon", bookingText: "Lastschrift" };

  it("nimmt aus den Auszügen nur, was als vorgemerkt dasteht", () => {
    const vorgemerkt = [{ ...umsatz, valueDate: new Date("2026-10-19T12:00:00") }, umsatz];
    const statements = [{ transactions: [{ ...umsatz, amount: 1, entryDate: new Date("2026-10-18T12:00:00") }], vorgemerkt }, { transactions: [] }];
    const zeile = { amount: -4999, counterpartyName: "Telekom", purpose: "Telefon" };
    expect(fintsVormerkungen(statements as unknown as Parameters<typeof fintsVormerkungen>[0])).toEqual([
      { date: "2026-10-19", ...zeile },
      { date: null, ...zeile },
    ]);
  });
});
