import { useSyncExternalStore } from "react";
import { holeDatei } from "./download.ts";

/*
 * Dateien über das Teilen-Menü des Geräts weitergeben (Web Share API, #4054). Haben erfährt nicht, an wen und ob es
 * ankommt, und schreibt deshalb nichts ins E-Mail-Protokoll.
 */

type NavigatorWie = {
  canShare?: (data: ShareData) => boolean;
  share?: (data: ShareData) => Promise<void>;
  userActivation?: { isActive: boolean };
};

/** Dateien einer festgeschriebenen Rechnung wie in der E-Mail: das PDF, bei einer XRechnung dazu das XML, denn das ist die Rechnung */
export function rechnungsdateien({ id, format }: { id: string; format: string }): string[] {
  const pdf = `/api/rechnung/${id}/pdf`;
  return format === "zugferd" ? [pdf] : [pdf, `/api/rechnung/${id}/xml`];
}

/** Ob der Browser Dateien teilen kann; manche teilen nur Text und Links */
export function kannTeilen(nav: NavigatorWie | undefined = globalThis.navigator): boolean {
  return nav?.canShare?.({ files: [new File([], "probe.pdf", { type: "application/pdf" })] }) ?? false;
}

const nieAendern = () => () => {};

/** Beim Rendern auf dem Server und beim Hydrieren false, danach `kannTeilen` */
export function useKannTeilen(): boolean {
  return useSyncExternalStore(nieAendern, kannTeilen, () => false);
}

/** Lädt die Dateien mit dem Namen, den sie auch beim Herunterladen haben */
export function ladeDateien(pfade: readonly string[], signal: AbortSignal): Promise<File[]> {
  return Promise.all(
    pfade.map(async (pfad) => {
      const { blob, filename } = await holeDatei(`${pfad}?download`, "Dokument.pdf", signal);
      // XML liefert Haben als Text aus, damit kein Browser es ausführt
      return new File([blob], filename, { type: filename.endsWith(".xml") ? "application/xml" : blob.type });
    }),
  );
}

/**
 * Öffnet das Teilen-Menü. Der Browser verlangt dafür einen Tipp, der höchstens fünf Sekunden her ist, und lehnt mit
 * demselben Fehler auch Dateiarten ab, die er nicht teilt (Chrome: XML). Zurück kommt
 * - `fertig`: geteilt, abgebrochen oder ein zweiter Tipp bei offenem Menü,
 * - `bereit`: Der Tipp ist zu lange her, ein neuer (`erneut`) genügt,
 * - `gesperrt`: Der Browser teilt diese Dateien nicht.
 */
export async function teileDateien(files: File[], erneut: boolean, nav: NavigatorWie = navigator): Promise<"fertig" | "bereit" | "gesperrt"> {
  const getippt = erneut || nav.userActivation?.isActive === true;
  try {
    await nav.share?.({ files });
    return "fertig";
  } catch (error) {
    const name = error instanceof DOMException ? error.name : "";
    if (name === "AbortError" || name === "InvalidStateError") return "fertig";
    if (name === "NotAllowedError") return getippt ? "gesperrt" : "bereit";
    throw new Error("Das Teilen-Menü ließ sich nicht öffnen.", { cause: error });
  }
}
