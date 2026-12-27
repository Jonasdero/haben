import { formatQuantityWithUnit } from "@haben/core";

interface Line {
  position: number;
  description: string;
  unit: string;
  confirmed: number;
  delivered: number;
  open: number;
}

/** Je Position der Auftragsbestätigung, was geliefert und was offen ist (#2712); am Handy je Position gestapelt */
export function DeliveryStateCard({ lines }: { lines: Line[] }) {
  return (
    <section className="card" aria-labelledby="delivery-state-heading">
      <h2 id="delivery-state-heading">Lieferstand</h2>
      <table className="report-table stack-table" aria-labelledby="delivery-state-heading">
        <thead>
          <tr>
            <th scope="col">Position</th>
            <th scope="col" className="num">
              Bestätigt
            </th>
            <th scope="col" className="num">
              Geliefert
            </th>
            <th scope="col" className="num">
              Offen
            </th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <tr key={line.position}>
              {/* Lange Bezeichnungen ohne Trennstelle schieben die Tabelle sonst aus der Karte */}
              <th scope="row" style={{ overflowWrap: "anywhere" }}>
                {line.description}
              </th>
              <td className="num" data-label="Bestätigt">
                {formatQuantityWithUnit(line.confirmed, line.unit)}
              </td>
              <td className="num" data-label="Geliefert">
                {formatQuantityWithUnit(line.delivered, line.unit)}
              </td>
              <td className="num" data-label="Offen">
                {formatQuantityWithUnit(line.open, line.unit)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
