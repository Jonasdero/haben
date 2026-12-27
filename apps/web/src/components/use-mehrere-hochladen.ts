import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { HOECHSTENS_AUSGANGSRECHNUNGEN } from "../lib/ausgang-hochladen.ts";
import { errorMessage } from "../lib/format.ts";
import { uploadInboxOutgoing } from "../server/functions/inbox.ts";
import type { Hochgeladen } from "../server/modules/belege/index.ts";
import { inPaketen } from "./in-paketen.ts";

/** Dateien je Aufruf: So bleibt jede Anfrage kurz und die Liste wächst sichtbar */
const JE_PAKET = 10;

export type MehrereStand = { gesamt: number; liste: Hochgeladen[]; busy: boolean; error: string | null };

/** Lädt mehrere Ausgangsrechnungen nacheinander in Paketen hoch (#4170); `stand` ist null, solange es keine Auswahl gibt */
export function useMehrereHochladen(onEingeliefert: (() => void) | undefined) {
  const upload = useServerFn(uploadInboxOutgoing);
  const [stand, setStand] = useState<MehrereStand | null>(null);

  async function starten(files: File[]) {
    const gesamt = files.length;
    if (gesamt > HOECHSTENS_AUSGANGSRECHNUNGEN) {
      const error = `Höchstens ${HOECHSTENS_AUSGANGSRECHNUNGEN} Dateien auf einmal; gewählt sind ${gesamt}.`;
      return setStand({ gesamt, liste: [], busy: false, error });
    }
    setStand({ gesamt, liste: [], busy: true, error: null });
    const error = await hochladen(files);
    setStand((alt) => alt && { ...alt, busy: false, error });
    onEingeliefert?.();
  }

  /** Lädt Paket für Paket hoch und hängt jedes an die Liste; gibt den Fehler zurück, an dem es anhielt */
  async function hochladen(files: File[]): Promise<string | null> {
    try {
      await inPaketen(
        files,
        (teil) => {
          const form = new FormData();
          for (const file of teil) form.append("files", file);
          return upload({ data: form });
        },
        JE_PAKET,
        (teil) => {
          setStand((alt) => alt && { ...alt, liste: [...alt.liste, ...teil] });
          return true;
        },
      );
      return null;
    } catch (e) {
      return errorMessage(e);
    }
  }

  return { stand, starten, leeren: () => setStand(null) };
}
