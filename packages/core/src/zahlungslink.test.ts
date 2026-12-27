import { describe, expect, it } from "vitest";
import { zahlungslinkAdresse, zahlungslinkProblem } from "./zahlungslink.ts";

const PAYPAL = "https://paypal.me/musterfoto/{betrag}{waehrung}";
const werte = { betrag: 123_450, nummer: "2026-034", waehrung: "EUR" };

describe("zahlungslinkAdresse", () => {
  it("setzt den Betrag mit Punkt und zwei Stellen, ohne Tausenderpunkt ein", () => {
    expect(zahlungslinkAdresse(PAYPAL, werte)).toBe("https://paypal.me/musterfoto/1234.50EUR");
    expect(zahlungslinkAdresse(PAYPAL, { ...werte, betrag: 5 })).toBe("https://paypal.me/musterfoto/0.05EUR");
    expect(zahlungslinkAdresse(PAYPAL, { ...werte, betrag: 123_456_789 })).toBe("https://paypal.me/musterfoto/1234567.89EUR");
  });

  it("kodiert die Nummer, damit sie weder Pfad noch Abfrage verändert", () => {
    const vorlage = "https://zahlen.example/r/{nummer}?ref={nummer}";
    expect(zahlungslinkAdresse(vorlage, { ...werte, nummer: "RE/2026&x=1#a?b ä" })).toBe(
      "https://zahlen.example/r/RE%2F2026%26x%3D1%23a%3Fb%20%C3%A4?ref=RE%2F2026%26x%3D1%23a%3Fb%20%C3%A4",
    );
  });

  it("setzt eingesetzte Werte nicht noch einmal ein und deutet $ nicht", () => {
    expect(zahlungslinkAdresse("https://zahlen.example/?n={nummer}&b={betrag}", { ...werte, nummer: "{betrag}$&" })).toBe(
      "https://zahlen.example/?n=%7Bbetrag%7D%24%26&b=1234.50",
    );
  });

  it.each([
    ["..", "https://zahlen.example/haendler/muster/{nummer}/{betrag}"],
    [".", "https://zahlen.example/haendler/muster/{nummer}"],
    [".", "https://zahlen.example/haendler/muster/.{nummer}?b={betrag}"],
    ["", "https://zahlen.example/haendler/muster/..{nummer}/x"],
  ])("Nummer „%s“ in %s: kein Link, statt den Pfad davor aufzulösen", (nummer, vorlage) => {
    expect(zahlungslinkAdresse(vorlage, { ...werte, nummer })).toBeNull();
  });

  it("Punkte in einer Nummer und in der Abfrage bleiben erlaubt", () => {
    expect(zahlungslinkAdresse("https://zahlen.example/r/{nummer}", { ...werte, nummer: "RE.2026..7" })).toBe("https://zahlen.example/r/RE.2026..7");
    expect(zahlungslinkAdresse("https://zahlen.example/r?n={nummer}", { ...werte, nummer: ".." })).toBe("https://zahlen.example/r?n=..");
  });

  it("ohne Zahlbetrag, ohne Vorlage und mit ungültiger Vorlage gibt es keinen Link", () => {
    expect(zahlungslinkAdresse(PAYPAL, { ...werte, betrag: 0 })).toBeNull();
    expect(zahlungslinkAdresse(PAYPAL, { ...werte, betrag: -100 })).toBeNull();
    expect(zahlungslinkAdresse("", werte)).toBeNull();
    expect(zahlungslinkAdresse("javascript:alert({betrag})", werte)).toBeNull();
  });

  it("in Fremdwährung nur, wenn neben dem Betrag auch die Währung im Link steht", () => {
    const usd = { ...werte, waehrung: "USD" };
    expect(zahlungslinkAdresse(PAYPAL, usd)).toBe("https://paypal.me/musterfoto/1234.50USD");
    expect(zahlungslinkAdresse("https://paypal.me/musterfoto/{betrag}", usd)).toBeNull();
    expect(zahlungslinkAdresse("https://zahlen.example/musterfoto", usd)).toBe("https://zahlen.example/musterfoto");
  });

  it("wird die Adresse zu lang für einen lesbaren Code, entfällt der Link", () => {
    expect(zahlungslinkAdresse(`https://zahlen.example/${"{nummer}".repeat(20)}`, { ...werte, nummer: "ä".repeat(100) })).toBeNull();
  });
});

describe("zahlungslinkProblem", () => {
  it.each([PAYPAL, "https://zahlen.example/?b={betrag}&n={nummer}#jetzt", "https://zahlen.example:8443/pay", "", "HTTPS://paypal.me/x"])(
    "nimmt %s an",
    (vorlage) => {
      expect(zahlungslinkProblem(vorlage)).toBeNull();
    },
  );

  it.each([
    "http://paypal.me/x/{betrag}",
    "javascript:alert(1)",
    "data:text/html,x",
    "//paypal.me/x",
    "paypal.me/x",
    "https:paypal.me/x",
    "https:///paypal.me/x",
    "https://",
  ])("lehnt %s ohne vollständiges https:// ab", (vorlage) => {
    expect(zahlungslinkProblem(vorlage)).toMatch(/https:\/\//);
  });

  it.each([
    "https://paypal.me@boese.example/{betrag}",
    "https://nutzer:geheim@zahlen.example/",
    "https://{nummer}.example/",
    "https://zahlen.example{betrag}/",
    "https://zahlen.example\\@boese.example/",
    "https://zahlen.example/a/../b",
    "https://zahlen.example/a/%2E%2e/b",
  ])("lehnt %s ab: der Host steht fest", (vorlage) => {
    expect(zahlungslinkProblem(vorlage)).not.toBeNull();
  });

  it("lehnt Leerzeichen, Steuerzeichen und übrige Klammern ab", () => {
    for (const vorlage of [
      "https://a.example/x y",
      "https://a.example/\nx",
      "https://a.example/\u202Ex",
      "https://a.example/{betrag",
      'https://a.example/"x',
      "https://a.example/<x>",
    ]) {
      expect(zahlungslinkProblem(vorlage), vorlage).not.toBeNull();
    }
  });

  it("nennt unbekannte Platzhalter und die Länge", () => {
    expect(zahlungslinkProblem("https://a.example/{kunde}/{betrag}")).toContain("{kunde}");
    expect(zahlungslinkProblem(`https://a.example/${"x".repeat(300)}`)).toContain("300 Zeichen");
  });
});
