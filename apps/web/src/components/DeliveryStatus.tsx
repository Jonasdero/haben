import type { DeliveryStatus as State } from "@haben/core";
import { Status, type StatusLook } from "./Status.tsx";

const LOOK: Record<State, StatusLook> = {
  none: { text: "Nicht geliefert" },
  partial: { text: "Teilgeliefert", tone: "info" },
  complete: { text: "Geliefert", tone: "ok" },
};

/** Lieferstand einer Auftragsbestätigung (#2712) in Liste und Seitenkopf */
export function DeliveryStatus({ state }: { state: State }) {
  const { text, ...look } = LOOK[state];
  return <Status {...look}>{text}</Status>;
}
