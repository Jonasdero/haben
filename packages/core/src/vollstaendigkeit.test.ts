import { describe, expect, it } from "vitest";
import { kontenNurBis, stichtag, unvollstaendig, unvollstaendigText, type OffeneVorgaenge } from "./vollstaendigkeit.ts";

/* Hinweis auf Unvollständiges in der BWA (#1635); Ostern 2026 ist am 5. April */

const april = { von: "2026-04-01", bis: "2026-04-30" };
const maerz = { von: "2026-03-01", bis: "2026-03-31" };
const nichts: OffeneVorgaenge = { ausgaben: 0, eingaenge: 0, belege: 0, rechnungsentwuerfe: 0 };

describe("stichtag", () => {
  it("geht nicht über einen Feiertag nur einzelner Länder zurück: Bankarbeitstag (TDD-Review #2966)", () => {
    // 06.01.2027 ist ein Mittwoch, Heilige Drei Könige nur in BW, BY und ST
    expect(stichtag({ von: "2027-01-01", bis: "2027-01-31" }, "2027-01-07")).toBe("2027-01-06");
  });

  it("ist das Ende eines vergangenen Zeitraums, an einem Bankarbeitstag", () => {
    expect(stichtag(maerz, "2026-11-28")).toBe("2026-03-31");
  });

  it("geht vom Wochenende am Ende des Zeitraums auf den Freitag zurück", () => {
    // 31.10.2026 ist ein Samstag
    expect(stichtag({ von: "2026-10-01", bis: "2026-10-31" }, "2026-11-28")).toBe("2026-10-30");
  });

  it("ist im laufenden Zeitraum gestern, über Ostermontag, Wochenende und Karfreitag zurück auf Gründonnerstag", () => {
    expect(stichtag(april, "2026-04-15")).toBe("2026-04-14");
    expect(stichtag(april, "2026-04-07")).toBe("2026-04-02");
  });

  it("ist null, solange noch kein Bankarbeitstag des Zeitraums vorbei ist", () => {
    expect(stichtag(april, "2026-04-01")).toBeNull();
    expect(stichtag(april, "2026-04-02")).toBe("2026-04-01");
    // Neujahr ist kein Bankarbeitstag
    expect(stichtag({ von: "2026-01-01", bis: "2026-01-31" }, "2026-01-02")).toBeNull();
    expect(stichtag({ von: "2027-01-01", bis: "2027-12-31" }, "2026-11-28")).toBeNull();
  });
});

describe("kontenNurBis", () => {
  const konto = (bis: string | null) => ({ id: "k", name: "Girokonto", bis });

  it("meldet ein Konto, dessen Umsätze im Zeitraum vor dem Stichtag aufhören", () => {
    expect(kontenNurBis([konto("2026-03-20")], maerz, "2026-11-28")).toEqual([{ id: "k", name: "Girokonto", bis: "2026-03-20" }]);
    expect(kontenNurBis([konto("2026-03-01")], maerz, "2026-11-28")).toHaveLength(1);
  });

  it("schweigt bis zum Stichtag und ohne Import", () => {
    expect(kontenNurBis([konto("2026-03-31")], maerz, "2026-11-28")).toEqual([]);
    expect(kontenNurBis([konto("2026-05-10")], maerz, "2026-11-28")).toEqual([]);
    expect(kontenNurBis([konto(null)], maerz, "2026-11-28")).toEqual([]);
  });

  it("meldet auch ein Konto, dessen Umsätze bis 3 Monate vor dem Zeitraum aufhören", () => {
    expect(kontenNurBis([konto("2026-02-27")], maerz, "2026-11-28")).toEqual([{ id: "k", name: "Girokonto", bis: "2026-02-27" }]);
    // Grenze für März 2026: 01.12.2025
    expect(kontenNurBis([konto("2025-12-02")], maerz, "2026-11-28")).toHaveLength(1);
    expect(kontenNurBis([konto("2025-12-01")], maerz, "2026-11-28")).toHaveLength(1);
    expect(kontenNurBis([konto("2025-11-30")], maerz, "2026-11-28")).toEqual([]);
  });

  it("schweigt bei einem Konto, das früher aufhört: es gilt als stillgelegt", () => {
    expect(kontenNurBis([konto("2025-11-15")], maerz, "2026-11-28")).toEqual([]);
    // Ein freier Zeitraum ab 31.05.: Die Grenze ist der 28.02., den 31.02. gibt es nicht
    const ab31 = { von: "2026-05-31", bis: "2026-06-30" };
    expect(kontenNurBis([konto("2026-02-28")], ab31, "2026-11-28")).toHaveLength(1);
    expect(kontenNurBis([konto("2026-02-27")], ab31, "2026-11-28")).toEqual([]);
  });

  it("verlangt im laufenden Monat nur bis zum letzten Bankarbeitstag vor heute", () => {
    // Montag, 30.11.2026: Der Auszug bis Freitag reicht
    const november = { von: "2026-11-01", bis: "2026-11-30" };
    expect(kontenNurBis([konto("2026-11-27")], november, "2026-11-30")).toEqual([]);
    expect(kontenNurBis([konto("2026-11-26")], november, "2026-11-30")).toHaveLength(1);
    // Nach Ostern reicht der Gründonnerstag
    expect(kontenNurBis([konto("2026-04-02")], april, "2026-04-07")).toEqual([]);
  });
});

describe("unvollstaendig", () => {
  const offen: OffeneVorgaenge = { ausgaben: 2, eingaenge: 1, belege: 3, rechnungsentwuerfe: 4 };
  const konten = [
    { id: "k", name: "Visa", bis: "2026-03-20" },
    { id: "g", name: "Girokonto", bis: "2026-03-05" },
  ];
  const kurz = (form: "form43" | "form01") => unvollstaendig(offen, konten, form).map((h) => [h.art, h.ton, h.anzahl, h.link]);

  it("Form 43 nach Zahlung: offene Umsätze, Belege und Konten warnen, Entwürfe fehlen", () => {
    expect(kurz("form43")).toEqual([
      ["ausgaben", "warn", 2, "/bank"],
      ["eingaenge", "warn", 1, "/bank"],
      ["belege", "warn", 3, "/belege"],
      ["konto", "warn", 2, "/bank"],
    ]);
  });

  it("Form 01 periodengerecht: offene Umsätze, Entwürfe und Konten nur als Hinweis, ungebuchte Belege warnen", () => {
    // Rechnungen und Belege sind schon gebucht; nach dem letzten Umsatz fehlt nur, was erst die Bank bucht (Gebühren, Zinsen)
    expect(kurz("form01")).toEqual([
      ["ausgaben", "info", 2, "/bank"],
      ["eingaenge", "info", 1, "/bank"],
      ["belege", "warn", 3, "/belege"],
      ["rechnungsentwuerfe", "info", 4, "/rechnungen"],
      ["konto", "info", 2, "/bank"],
    ]);
  });

  it("alle Konten, die zu früh aufhören, in einem Hinweis", () => {
    expect(unvollstaendig(nichts, konten, "form43")).toEqual([{ art: "konto", ton: "warn", anzahl: 2, konten, link: "/bank" }]);
  });

  it("ohne Offenes keine Hinweise", () => {
    expect(unvollstaendig(nichts, [], "form43")).toEqual([]);
    expect(unvollstaendig(nichts, [], "form01")).toEqual([]);
  });
});

describe("unvollstaendigText", () => {
  const texte = (offen: OffeneVorgaenge, form: "form43" | "form01") => unvollstaendig(offen, [], form).map((h) => unvollstaendigText(h, maerz));

  it("Einzahl und Mehrzahl", () => {
    expect(texte({ ausgaben: 1, eingaenge: 1, belege: 1, rechnungsentwuerfe: 1 }, "form01")).toEqual([
      "1 Ausgabe im Zeitraum ohne Beleg oder Zuordnung; fehlt im Aufwand, wenn kein gebuchter Beleg dazugehört.",
      "1 Zahlungseingang im Zeitraum noch nicht zugeordnet; fehlt in den Erlösen, wenn keine festgeschriebene Rechnung dazugehört.",
      "1 Beleg im Zeitraum oder ohne Datum noch nicht gebucht; fehlt in den Kosten.",
      "1 Rechnungsentwurf mit Datum im Zeitraum; Erlöse zählen erst festgeschrieben.",
    ]);
    expect(texte({ ausgaben: 2, eingaenge: 3, belege: 4, rechnungsentwuerfe: 5 }, "form43")).toEqual([
      "2 Ausgaben im Zeitraum ohne Beleg oder Zuordnung; fehlen in den Kosten, soweit es Betriebsausgaben sind.",
      "3 Zahlungseingänge im Zeitraum noch nicht zugeordnet; fehlen in den Erlösen, soweit es Einnahmen sind.",
      "4 Belege im Zeitraum oder ohne Datum noch nicht gebucht; fehlen in den Kosten.",
    ]);
    expect(texte({ ...nichts, eingaenge: 1, ausgaben: 1 }, "form43")).toEqual([
      "1 Ausgabe im Zeitraum ohne Beleg oder Zuordnung; fehlt in den Kosten, wenn es eine Betriebsausgabe ist.",
      "1 Zahlungseingang im Zeitraum noch nicht zugeordnet; fehlt in den Erlösen, wenn es eine Einnahme ist.",
    ]);
    expect(texte({ ...nichts, ausgaben: 2, eingaenge: 3 }, "form01")).toEqual([
      "2 Ausgaben im Zeitraum ohne Beleg oder Zuordnung; fehlen im Aufwand, wenn kein gebuchter Beleg dazugehört.",
      "3 Zahlungseingänge im Zeitraum noch nicht zugeordnet; fehlen in den Erlösen, wenn keine festgeschriebene Rechnung dazugehört.",
    ]);
  });

  const bis = (datum: string, zeitraum: { von: string; bis: string }) =>
    unvollstaendigText(unvollstaendig(nichts, [{ id: "k", name: "Visa", bis: datum }], "form43")[0]!, zeitraum);

  it("nennt Konto und letzten Tag, ohne Jahr, wenn Zeitraum und Tag im selben Jahr liegen", () => {
    expect(bis("2026-03-05", maerz)).toBe("Umsätze vom Konto „Visa“ nur bis 05.03.; was danach kam, fehlt in Erlösen und Kosten.");
    expect(bis("2026-02-27", maerz)).toBe("Umsätze vom Konto „Visa“ nur bis 27.02.; was danach kam, fehlt in Erlösen und Kosten.");
  });

  it("nennt das Jahr, sobald der Tag in einem anderen Jahr liegt oder der Zeitraum über den Jahreswechsel geht", () => {
    expect(bis("2025-10-20", maerz)).toBe("Umsätze vom Konto „Visa“ nur bis 20.10.2025; was danach kam, fehlt in Erlösen und Kosten.");
    const winter = { von: "2025-12-01", bis: "2026-01-31" };
    expect(bis("2025-12-19", winter)).toBe("Umsätze vom Konto „Visa“ nur bis 19.12.2025; was danach kam, fehlt in Erlösen und Kosten.");
    expect(bis("2026-01-09", winter)).toBe("Umsätze vom Konto „Visa“ nur bis 09.01.2026; was danach kam, fehlt in Erlösen und Kosten.");
  });

  it("nennt mehrere Konten in einem Satz, das Jahr auch mitten im Satz ohne Punkt", () => {
    const zwei = unvollstaendig(
      nichts,
      [
        { id: "k", name: "Visa", bis: "2025-10-20" },
        { id: "g", name: "Girokonto", bis: "2026-03-05" },
      ],
      "form43",
    );
    expect(unvollstaendigText(zwei[0]!, maerz)).toBe(
      "Umsätze der Konten „Visa“ nur bis 20.10.2025, „Girokonto“ nur bis 05.03.; was danach kam, fehlt in Erlösen und Kosten.",
    );
  });

  it("in Form 01 ruhiger: nach dem letzten Umsatz fehlt nur, was erst die Bank bucht", () => {
    const [h] = unvollstaendig(nichts, [{ id: "k", name: "Visa", bis: "2026-03-05" }], "form01");
    expect(unvollstaendigText(h!, maerz)).toBe("Umsätze vom Konto „Visa“ nur bis 05.03.; Gebühren und Zinsen danach können fehlen.");
  });
});
