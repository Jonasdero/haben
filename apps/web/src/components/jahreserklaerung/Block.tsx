import { type ReactNode, useState } from "react";
import { Accordion } from "../Accordion.tsx";
import { EinklappAbschnitt } from "../firma/EinklappAbschnitt.tsx";

/**
 * Zuklappbarer Teil einer Jahreserklärung als Zeile eines Accordions in der Karte (#355); hinter dem Titel steht, was darin
 * liegt oder gespeichert ist. Steht zu, bis jemand ihn aufklappt.
 */
export function Block({ id, title, summary, children }: { id: string; title: string; summary: string; children: ReactNode }) {
  const [offen, setOffen] = useState(false);
  return (
    <Accordion inKarte>
      <EinklappAbschnitt id={id} titel={title} kurz={summary} offen={offen} onOffen={setOffen}>
        {children}
      </EinklappAbschnitt>
    </Accordion>
  );
}
