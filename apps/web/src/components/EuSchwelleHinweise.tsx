import { EU_SCHWELLE, type EuSchwellenStand, formatEuro, ossFrist, periodKey, type VatPeriod } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { euHinweisNoetig, laenderListe, laenderOhneSchwelle } from "../lib/eu-kunde.ts";
import { formatDate, formatLongDate } from "../lib/format.ts";
import { NewTabLink } from "./NewTabLink.tsx";
import { EU_SCHWELLE_ID } from "./umsatzsteuer/EuSchwelleAbschnitt.tsx";

/** Anmeldung zum One-Stop-Shop beim BZSt (§ 18j UStG) */
const OSS_BZST = "https://www.bzst.de/DE/Unternehmen/Umsatzsteuer/One-Stop-Shop_EU/one_stop_shop_eu_node.html";

/**
 * Übersicht: Umsätze an Privatkunden im EU-Ausland ab vier Fünfteln der Schwelle, beim Überschreiten mit dem nächsten Schritt
 * und Leistungen ohne Schwelle (#3656). Ungeklärte Rechnungen allein lösen nichts aus, sie stehen auf der Seite Umsatzsteuer.
 */
export function EuSchwelleHinweise({ stand, zeitraum, heute }: { stand: EuSchwellenStand; zeitraum: VatPeriod; heute: string }) {
  if (!euHinweisNoetig(stand)) return null;
  const { jahr, laufend, stufe } = stand;
  const ohneSchwelle = laenderOhneSchwelle(stand);
  return (
    <section className="banner banner-warn" aria-label="Privatkunden in anderen EU-Ländern">
      <div>
        <strong>Privatkunden in anderen EU-Ländern</strong>
        <ul className="banner-list">
          {stufe === "ueberschritten" && <Ueberschritten stand={stand} heute={heute} />}
          {stufe === "vorjahr" && <Vorjahr stand={stand} heute={heute} />}
          {stufe === "darunter" && stand.nahe && (
            <li>
              {jahr} zählen {formatEuro(laufend.schwelle)} zur Schwelle von {formatEuro(EU_SCHWELLE)}. Ab der Rechnung, die darüber führt, gilt die Umsatzsteuer
              im Land des Kunden.
            </li>
          )}
          {ohneSchwelle.length > 0 && (
            <li>
              Live online in {laenderListe(ohneSchwelle)}: {formatEuro(laufend.ohne_schwelle)} im Jahr {jahr}. Hier gilt ohne Schwelle die Umsatzsteuer im Land
              des Kunden.
              {(stufe === "darunter" || stufe === "keine") && (
                <>
                  {" "}
                  Melden kannst du sie über den <OssLink />. Er gilt ab der ersten Leistung, wenn du dich bis zum 10. des Folgemonats anmeldest, sonst ab dem
                  nächsten Quartal. Das BZSt wertet die Anmeldung als Verzicht auf die Schwelle.
                </>
              )}
            </li>
          )}
          {(stufe === "ueberschritten" || stufe === "vorjahr" || ohneSchwelle.length > 0) && (
            <li>Haben rechnet ausländische Steuersätze noch nicht aus. Kläre die betroffenen Rechnungen mit deiner Steuerberatung.</li>
          )}
          {laufend.ungeklaert !== 0 && (
            <li>Dazu kommen {formatEuro(laufend.ungeklaert)} aus Rechnungen, bei denen Privatkunde oder Leistung nicht geklärt sind.</li>
          )}
          <li>
            <Link to="/umsatzsteuer/$zeitraum" params={{ zeitraum: periodKey(zeitraum) }} hash={EU_SCHWELLE_ID}>
              Summen und Rechnungen ansehen
            </Link>
          </li>
        </ul>
      </div>
    </section>
  );
}

const OssLink = () => <NewTabLink href={OSS_BZST}>One-Stop-Shop beim BZSt</NewTabLink>;

/** Danach wirkt eine Anmeldung erst ab dem nächsten Kalendervierteljahr (§ 18j Abs. 1 Satz 3, § 16 Abs. 1d UStG) */
const AB_NAECHSTEM_QUARTAL = "Eine neue Anmeldung gilt ab dem nächsten Quartal; bis dahin meldest du die Steuer im Land des Kunden.";

function Ueberschritten({ stand, heute }: { stand: EuSchwellenStand; heute: string }) {
  const rechnung = stand.ueberschreitend;
  if (!rechnung) return null;
  const frist = ossFrist(rechnung.leistungstag);
  return (
    <>
      <li>
        Mit Rechnung {rechnung.nummer} (Leistung am {formatDate(rechnung.leistungstag)}) liegst du {stand.jahr} über {formatEuro(EU_SCHWELLE)}. Ab dieser
        Rechnung gilt die Umsatzsteuer im Land des Kunden.
      </li>
      <li>
        {heute <= frist ? (
          <>
            Nächster Schritt: Melde dich bis zum {formatLongDate(frist)} zum <OssLink /> an. Dann gilt er schon ab dieser Rechnung.
          </>
        ) : (
          <>
            Die Anmeldung zum <OssLink /> ab dieser Rechnung war bis zum {formatLongDate(frist)} möglich. {AB_NAECHSTEM_QUARTAL}
          </>
        )}
      </li>
    </>
  );
}

function Vorjahr({ stand: { jahr, vorjahr }, heute }: { stand: EuSchwellenStand; heute: string }) {
  // Eine Überschreitung im Dezember lässt sich noch im Januar anmelden
  const fristDezember = ossFrist(`${jahr - 1}-12-01`);
  return (
    <>
      <li>
        {jahr - 1} waren es {formatEuro(vorjahr.schwelle)}, mehr als {formatEuro(EU_SCHWELLE)}. Deshalb gilt {jahr} von der ersten Rechnung an die Umsatzsteuer
        im Land des Kunden.
      </li>
      <li>
        Bist du noch nicht angemeldet, melde dich zum <OssLink /> an.{" "}
        {heute <= fristDezember &&
          `Hast du die Schwelle erst im Dezember überschritten, wirkt die Anmeldung bis zum ${formatLongDate(fristDezember)} noch zurück. `}
        {AB_NAECHSTEM_QUARTAL}
      </li>
    </>
  );
}
