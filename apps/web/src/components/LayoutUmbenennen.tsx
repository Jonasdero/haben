import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type RefObject, useRef } from "react";
import { nachPruefung } from "../lib/felder-pruefen.ts";
import { fokusWoanders } from "../lib/fokus-woanders.ts";
import type { useAction } from "../lib/use-action.ts";
import { renameLayoutFn } from "../server/functions/layouts.ts";
import type { LayoutRow } from "./LayoutsCard.tsx";

/** Feld zum Umbenennen in der Zeile eines eigenen Layouts; Esc schließt es wie „Abbrechen“ */
export function LayoutUmbenennen({
  layout,
  action: { busy, run, setNotice },
  name,
  setName,
  feld,
  knopf,
}: {
  layout: LayoutRow;
  action: Pick<ReturnType<typeof useAction>, "busy" | "run" | "setNotice">;
  name: string;
  /** null schließt das Feld */
  setName: (name: string | null) => void;
  feld: RefObject<HTMLInputElement | null>;
  /** „Umbenennen“; bekommt den Fokus zurück, wenn man nicht schon woanders ist */
  knopf: RefObject<HTMLButtonElement | null>;
}) {
  const router = useRouter();
  const rename = useServerFn(renameLayoutFn);
  const formular = useRef<HTMLFormElement>(null);

  const feldZu = () => {
    if (!fokusWoanders(formular.current)) knopf.current?.focus();
    setName(null);
  };
  const abbrechen = () => {
    feldZu();
    // Nur die Ablehnung des Namens: Ein Hinweis vom Ersetzen gilt weiter
    setNotice((notice) => (notice?.tone === "danger" ? null : notice));
  };

  return (
    <form
      ref={formular}
      noValidate
      className="own-layout-rename"
      onSubmit={nachPruefung((event) => {
        event.preventDefault();
        void run(async () => {
          await rename({ data: { id: layout.id, name } });
          // Nach Esc ist dieses Feld schon zu, und ein neu geöffnetes gehört nicht zu diesem Speichern
          if (formular.current) feldZu();
          await router.invalidate();
          // Ruhig: Den neuen Namen zeigt die Zeile, und der Knopf mit dem Fokus bleibt im Bild
          setNotice({ tone: "ok", text: "Umbenannt.", ruhig: true });
        });
      })}
    >
      <input
        ref={feld}
        aria-label={`Neuer Name für ${layout.name}`}
        value={name}
        maxLength={60}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          abbrechen();
        }}
      />
      <button type="submit" className="btn btn-sm" disabled={busy}>
        Speichern
      </button>
      <button type="button" className="btn btn-sm" onClick={abbrechen}>
        Abbrechen
      </button>
    </form>
  );
}
