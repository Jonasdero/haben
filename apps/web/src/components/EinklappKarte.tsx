import { useLocation, useNavigate } from "@tanstack/react-router";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Icon } from "./Icon.tsx";

/**
 * Erklärung als Toggletip neben einer Überschrift: Das Fragezeichen zeigt sie beim Überfahren, Antippen oder per Tastatur.
 * Ein Klick hält sie offen, Escape oder ein Klick daneben schließt sie. Sie darf Links und Text zum Kopieren enthalten,
 * weil sie offen bleibt, solange der Zeiger über Knopf oder Blase steht.
 */
export function HilfeTipp({ name, children }: { name: string; children: ReactNode }) {
  const [offen, setOffen] = useState<"zeiger" | "fest" | null>(null);
  const ref = useRef<HTMLSpanElement>(null);
  const id = useId();
  useEffect(() => {
    if (!offen) return;
    const daneben = (event: PointerEvent) => {
      if (offen === "fest" && !ref.current?.contains(event.target as Node)) setOffen(null);
    };
    // Auch ohne Fokus im Tipp, etwa nur per Zeiger geöffnet (WCAG 1.4.13); mit Fokus darin schließt schon onKeyDown
    const taste = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOffen(null);
    };
    document.addEventListener("pointerdown", daneben);
    document.addEventListener("keydown", taste);
    return () => {
      document.removeEventListener("pointerdown", daneben);
      document.removeEventListener("keydown", taste);
    };
  }, [offen]);
  return (
    <span
      ref={ref}
      className="hilfe-tipp"
      onPointerEnter={(event) => event.pointerType === "mouse" && setOffen((o) => o ?? "zeiger")}
      onPointerLeave={(event) => event.pointerType === "mouse" && setOffen((o) => (o === "zeiger" ? null : o))}
      onKeyDown={(event) => {
        if (event.key === "Escape" && offen) {
          event.stopPropagation();
          setOffen(null);
        }
      }}
    >
      <button
        type="button"
        className="btn btn-ghost btn-icon btn-sm"
        aria-label={name}
        aria-expanded={offen !== null}
        aria-controls={id}
        onClick={() => setOffen((o) => (o === "fest" ? null : "fest"))}
      >
        <Icon name="help" size={18} />
      </button>
      <span id={id} className="hilfe-tipp-blase small" role="note" hidden={offen === null}>
        {children}
      </span>
    </span>
  );
}

/**
 * Kopf und Inhalt einer Karte, die eingeklappt beginnt (Disclosure nach WAI-ARIA APG): Der Knopf in der Überschrift klappt
 * auf, daneben steht die Erklärung als `HilfeTipp`, rechts `kurz` mit dem Stand, damit man ihn auch zugeklappt sieht. Die
 * Karte selbst (`form` oder `section` mit `aria-labelledby` auf `id`) bleibt beim Aufrufer. Führt ein Link mit `#anker` her
 * (etwa der Grund im Dialog „Wie verbinden?“), klappt sie auf, rollt ins Bild und trägt einen Rahmen in der Akzentfarbe,
 * der nach etwa drei Sekunden verblasst (styles.css); danach nimmt sie den Anker aus der Adresse, damit derselbe Link wieder wirkt. Erst im Browser: Der Server kennt den Anker nicht.
 */
export function EinklappKarte({
  id,
  anker,
  titel,
  kurz,
  hilfe,
  hilfeName,
  children,
}: {
  id: string;
  anker?: string;
  titel: string;
  kurz?: string;
  hilfe: ReactNode;
  hilfeName: string;
  children: ReactNode;
}) {
  const [offen, setOffen] = useState(false);
  const inhalt = `${id}-inhalt`;
  const kopf = useRef<HTMLDivElement>(null);
  const hervor = useLocation({ select: (l) => anker !== undefined && l.hash === anker });
  const navigate = useNavigate();
  useEffect(() => {
    const karte = kopf.current?.parentElement;
    if (!hervor || !karte) return;
    setOffen(true);
    karte.setAttribute("data-hervorgehoben", "");
    // Ist der Rahmen verblasst, verschwindet der Anker aus der Adresse, damit derselbe Link die Karte wieder hervorhebt
    const verblasst = (event: AnimationEvent) => {
      if (event.target === karte) void navigate({ to: ".", search: true, hash: "", replace: true, resetScroll: false });
    };
    karte.addEventListener("animationend", verblasst);
    // Nach dem Schließen eines Dialogs, der den Fokus zurückgibt; sonst rollte der Fokus die Seite wieder weg
    const bild = requestAnimationFrame(() => {
      karte.scrollIntoView({ block: "start", behavior: "smooth" });
      kopf.current?.querySelector("button")?.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(bild);
      karte.removeEventListener("animationend", verblasst);
      karte.removeAttribute("data-hervorgehoben");
    };
  }, [hervor, navigate]);
  return (
    <>
      <div ref={kopf} className="einklapp-karte-kopf">
        <h2 id={id}>
          <button type="button" className="einklapp-karte-knopf" aria-expanded={offen} aria-controls={inhalt} onClick={() => setOffen(!offen)}>
            <Icon name={offen ? "chevron-down" : "chevron-right"} size={16} />
            {titel}
          </button>
        </h2>
        <HilfeTipp name={hilfeName}>{hilfe}</HilfeTipp>
        {kurz && <span className="einklapp-karte-kurz small muted">{kurz}</span>}
      </div>
      <div id={inhalt} className="einklapp-karte-inhalt" hidden={!offen}>
        {children}
      </div>
    </>
  );
}
