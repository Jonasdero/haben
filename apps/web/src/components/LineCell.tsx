import type { ReactNode } from "react";

/** Der berechnete Betrag einer Position, am Handy mit Namen wie die Felder daneben */
export function LineAmount({ label, children, offen = false }: { label: string; children: ReactNode; offen?: boolean }) {
  return (
    // `offen`: Die Position ist noch unvollständig und zählt nicht zur Summe, ihr Betrag steht gedämpft
    <div className={offen ? "line-cell line-net line-net-offen" : "line-cell line-net"}>
      <span className="line-cell-label">{label}</span>
      <span className="line-net-value">{children}</span>
    </div>
  );
}
