import { type ReactNode, useEffect, useRef, useState } from "react";
import { saveBlob } from "../lib/download.ts";
import { errorMessage } from "../lib/format.ts";
import { ladeDateien, teileDateien, useKannTeilen } from "../lib/teilen.ts";
import { nichtErreichbar } from "../lib/vorschau-render.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";

/** So lange lädt die Datei ohne Dialog; danach fragt er mit der fertigen Datei, denn der Tipp gilt im Browser nur fünf Sekunden */
const OHNE_DIALOG_MS = 1000;

type Stand = { art: "laedt" } | { art: "bereit" | "gesperrt"; dateien: File[] } | { art: "fehler"; text: string };

/**
 * „Teilen“ für gespeicherte Dateien (#4054): lädt sie beim Tippen und öffnet das Teilen-Menü des Geräts. Der Dialog kommt
 * nur, wenn es länger dauert oder nicht geht. Ohne `pfade` oder ohne Unterstützung im Browser ist `teilen` undefined, dann
 * fehlt der Eintrag.
 */
export function useTeilen(pfade: readonly string[] | undefined): { teilen: (() => void) | undefined; dialog: ReactNode } {
  const kann = useKannTeilen();
  const [stand, setStand] = useState<Stand | null>(null);
  const laden = useRef<AbortController | null>(null);
  // Verlässt man die Seite beim Laden, soll sich das Menü nicht auf der nächsten öffnen
  useEffect(() => () => laden.current?.abort(), []);

  function schliessen() {
    laden.current?.abort();
    setStand(null);
  }

  const fehler = (error: unknown) =>
    setStand({ art: "fehler", text: error instanceof Error && nichtErreichbar(error) ? "Haben ist gerade nicht erreichbar." : errorMessage(error) });

  async function teile(dateien: File[], erneut: boolean) {
    const art = await teileDateien(dateien, erneut);
    if (art !== "fertig") setStand({ art, dateien });
  }

  async function starten() {
    // Ein zweiter Tipp, während die Datei lädt
    laden.current?.abort();
    const abbruch = new AbortController();
    laden.current = abbruch;
    try {
      const geladen = ladeDateien(pfade ?? [], abbruch.signal);
      const gleich = await Promise.race([geladen, new Promise<null>((weiter) => setTimeout(weiter, OHNE_DIALOG_MS, null))]);
      if (abbruch.signal.aborted) return;
      if (gleich) return await teile(gleich, false);
      setStand({ art: "laedt" });
      const dateien = await geladen;
      if (!abbruch.signal.aborted) setStand({ art: "bereit", dateien });
    } catch (error) {
      if (!abbruch.signal.aborted) fehler(error);
    }
  }

  return {
    teilen: kann && pfade ? () => void starten() : undefined,
    dialog: stand && (
      <TeilenDialog stand={stand} onClose={schliessen} onTeilen={(dateien) => void teile(dateien, true).catch(fehler)} onErneut={() => void starten()} />
    ),
  };
}

function TeilenDialog({
  stand,
  onClose,
  onTeilen,
  onErneut,
}: {
  stand: Stand;
  onClose: () => void;
  onTeilen: (dateien: File[]) => void;
  onErneut: () => void;
}) {
  if (stand.art === "fehler") {
    return (
      <ConfirmDialog open title="Teilen hat nicht geklappt" confirmLabel="Erneut versuchen" onConfirm={onErneut} onClose={onClose}>
        {/* Eigener Absatz, nicht der umbenannte vom Laden: Nur ein neuer Alert wird angesagt */}
        <p key="fehler" role="alert">
          {stand.text}
        </p>
      </ConfirmDialog>
    );
  }
  if (stand.art === "gesperrt") {
    const { dateien } = stand;
    return (
      <ConfirmDialog
        open
        title="Dieser Browser kann das nicht teilen"
        confirmLabel="Herunterladen"
        onConfirm={() => {
          for (const datei of dateien) saveBlob(datei, datei.name);
        }}
        onClose={onClose}
      >
        <p>
          {dateien.some(({ name }) => name.endsWith(".xml"))
            ? "Er nimmt keine XML-Dateien an, und bei einer XRechnung ist das XML die Rechnung. Lade PDF und XML herunter und verschicke beide von dort. Fragt er dabei nach mehreren Dateien, erlaube es."
            : "Lade die Datei herunter und teile sie von dort."}
        </p>
      </ConfirmDialog>
    );
  }
  const dateien = stand.art === "bereit" ? stand.dateien : null;
  return (
    <ConfirmDialog
      open
      title={dateien ? "Jetzt teilen?" : "Lädt …"}
      confirmLabel="Teilen"
      gesperrt={!dateien}
      onConfirm={() => dateien && onTeilen(dateien)}
      onClose={onClose}
    >
      <p role="status" style={{ overflowWrap: "anywhere" }}>
        {dateien ? `${dateien.map(({ name }) => name).join(" und ")} ${dateien.length > 1 ? "sind" : "ist"} geladen.` : "Das dauert gerade etwas länger."}
      </p>
    </ConfirmDialog>
  );
}

/** Knopf „Teilen“ neben „PDF herunterladen“; `name` nennt die Datei, wo mehrere Knöpfe gleich heißen */
export function TeilenKnopf({ pfade, className = "btn", name }: { pfade: readonly string[]; className?: string; name?: string }) {
  const { teilen, dialog } = useTeilen(pfade);
  if (!teilen) return null;
  return (
    <>
      <button type="button" className={className} aria-label={name && `Teilen: ${name}`} onClick={teilen}>
        Teilen
      </button>
      {dialog}
    </>
  );
}
