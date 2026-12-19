import { BILANZ_POSTEN, formatEuro, GUV_POSTEN, type Abschluss, type BilanzPosten, type BilanzVermerk, type GuvPosten, type Posten } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { Fragment, useId, useState } from "react";
import { ScrollTable } from "./ScrollTable.tsx";

const AKTIVA: BilanzPosten[] = ["aktiva.A", "aktiva.B", "aktiva.C", "aktiva.D", "aktiva.E"];
const PASSIVA: BilanzPosten[] = ["passiva.A", "passiva.B", "passiva.C", "passiva.D", "passiva.E"];
const ERTRAEGE: GuvPosten[] = ["umsatzerloese", "sonstigeErtraege"];
const AUFWAND: GuvPosten[] = ["materialaufwand", "personalaufwand", "abschreibungen", "sonstigeAufwendungen", "steuern"];

interface Props {
  year: number;
  report: Abschluss;
  names: Record<string, string>;
  /** Konten auf ihr Kontenblatt verlinken; nur für Buchungen aus dem Journal */
  kontoLinks: boolean;
  /** Davon-Vermerke unter den Posten (§ 268 Abs. 4 und 5 HGB, § 42 Abs. 3 GmbHG) */
  vermerke?: readonly BilanzVermerk[];
  /** Bilanzstichtag als TT.MM.JJJJ; ohne Angabe der 31.12. des Jahres (Wirtschaftsjahr, #2881) */
  stichtag?: string;
  /** Das Jahr als Text („2025/26“); ohne Angabe die Jahreszahl */
  jahrName?: string;
}

/** Die Vermerke eines Postens, eingerückt unter ihm */
function VermerkRows({ vermerke, posten }: { vermerke: readonly BilanzVermerk[] | undefined; posten: BilanzPosten }) {
  return (
    <>
      {(vermerke ?? [])
        .filter((v) => v.posten === posten)
        .map((v) => (
          <tr key={v.label} className="subtotal-row">
            <th scope="row" style={{ paddingLeft: 24 }}>
              {v.label}
            </th>
            <td className="num">{formatEuro(v.betrag)}</td>
          </tr>
        ))}
    </>
  );
}

/** Ein Posten mit aufklappbaren Konten */
function PostenRow({ year, report, names, kontoLinks, posten, label, amount }: Props & { posten: Posten; label: string; amount: number }) {
  const konten = report.konten[posten] ?? [];
  const [open, setOpen] = useState(false);
  const sign = posten.startsWith("aktiva.") || AUFWAND.includes(posten as GuvPosten) ? 1 : -1;
  return (
    <>
      <tr>
        <th scope="row">
          {konten.length > 0 ? (
            <button type="button" className="expand-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
              <span className={`chevron${open ? " open" : ""}`} aria-hidden="true">
                ›
              </span>{" "}
              {label}
            </button>
          ) : (
            label
          )}
        </th>
        <td className="num">{formatEuro(amount)}</td>
      </tr>
      {open &&
        konten.map((k) => (
          <tr key={k.account} className="lines-row">
            <td className="small">
              {kontoLinks ? (
                <Link to="/konten/$konto" params={{ konto: k.account }} search={{ jahr: year }} className="mono">
                  {k.account}
                </Link>
              ) : (
                <span className="mono">{k.account}</span>
              )}{" "}
              {names[k.account] ?? ""}
            </td>
            <td className="num small">{formatEuro(sign * k.saldo)}</td>
          </tr>
        ))}
    </>
  );
}

/** Bilanz und GuV der Kleinstkapitalgesellschaft (§ 266, § 275 Abs. 5 HGB) mit den Konten je Posten */
export function BilanzGuv(props: Props) {
  const { year, report } = props;
  const stichtag = props.stichtag ?? `31.12.${year}`;
  const id = useId();
  const ergebnis = report.jahresergebnis >= 0 ? "8. Jahresüberschuss" : "8. Jahresfehlbetrag";
  return (
    <>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 24 }}>
        <section className="card" aria-labelledby={`${id}-aktiva`}>
          <h2 id={`${id}-aktiva`} style={{ marginTop: 0 }}>
            Aktiva zum {stichtag}
          </h2>
          <ScrollTable className="report-table">
            <tbody>
              {AKTIVA.filter((p) => report.bilanz[p] !== 0 || p === "aktiva.A" || p === "aktiva.B").map((p) => (
                <Fragment key={p}>
                  <PostenRow {...props} posten={p} label={BILANZ_POSTEN[p]} amount={report.bilanz[p]} />
                  <VermerkRows vermerke={props.vermerke} posten={p} />
                </Fragment>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Summe Aktiva</th>
                <td className="num">{formatEuro(report.aktiva)}</td>
              </tr>
            </tfoot>
          </ScrollTable>
        </section>
        <section className="card" aria-labelledby={`${id}-passiva`}>
          <h2 id={`${id}-passiva`} style={{ marginTop: 0 }}>
            Passiva zum {stichtag}
          </h2>
          <ScrollTable className="report-table">
            <tbody>
              {PASSIVA.filter((p) => report.bilanz[p] !== 0 || p === "passiva.A" || p === "passiva.C").map((p) => (
                <Fragment key={p}>
                  <PostenRow {...props} posten={p} label={BILANZ_POSTEN[p]} amount={report.bilanz[p]} />
                  <VermerkRows vermerke={props.vermerke} posten={p} />
                </Fragment>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Summe Passiva</th>
                <td className="num">{formatEuro(report.passiva)}</td>
              </tr>
            </tfoot>
          </ScrollTable>
          <p className="small muted" style={{ marginBottom: 0 }}>
            Das Eigenkapital enthält den {report.jahresergebnis >= 0 ? "Jahresüberschuss" : "Jahresfehlbetrag"} von{" "}
            {formatEuro(Math.abs(report.jahresergebnis))}.
          </p>
        </section>
      </div>

      <section className="card" aria-labelledby={`${id}-guv`}>
        <h2 id={`${id}-guv`} style={{ marginTop: 0 }}>
          Gewinn- und Verlustrechnung {props.jahrName ?? year} (§ 275 Abs. 5 HGB)
        </h2>
        <ScrollTable className="report-table">
          <tbody>
            {[...ERTRAEGE, ...AUFWAND].map((p) => (
              <PostenRow key={p} {...props} posten={p} label={GUV_POSTEN[p]} amount={AUFWAND.includes(p) ? -report.guv[p] : report.guv[p]} />
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">{ergebnis}</th>
              <td className="num">{formatEuro(report.jahresergebnis)}</td>
            </tr>
          </tfoot>
        </ScrollTable>
      </section>
    </>
  );
}
