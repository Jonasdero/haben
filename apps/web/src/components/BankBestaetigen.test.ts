import { afterEach, describe, expect, it, vi } from "vitest";
import { angemeldeteKuerzel } from "../lib/tastenkuerzel.ts";

/*
 * Leertaste im Bankabgleich (#2453) ohne Browser: React führt jeden Effekt sofort aus, `window` sammelt die Listener
 * (wie lib/use-tastenkuerzel.test.ts). Die Übersicht zeigt nur, was auf der Seite wirkt.
 */
const react = vi.hoisted(() => ({ aufraeumen: [] as (() => void)[] }));
vi.mock("react", () => ({
  useRef: <T>(wert: T) => ({ current: wert }),
  useState: <T>(wert: T) => [wert, () => {}],
  useEffect: (effekt: () => undefined | (() => void)) => {
    const ende = effekt();
    if (ende) react.aufraeumen.push(ende);
  },
}));
vi.mock("@tanstack/react-router", () => ({ useRouter: () => ({}) }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: () => () => {} }));
vi.mock("../server/functions/bank-bestaetigen.ts", () => ({ confirmProposalsFn: {} }));
vi.mock("../lib/use-action.ts", () => ({ useAction: () => ({}) }));
vi.mock("./Icon.tsx", () => ({ Icon: () => null }));
vi.mock("./NoticeBanner.tsx", () => ({ NoticeBanner: () => null }));
vi.mock("./ConfirmDialog.tsx", () => ({ INPUT_SELECTOR: "input", isDialogOpen: () => false }));

class Attrappe {
  constructor(readonly id = "") {}
  closest() {
    return null;
  }
}
const hoerer: ((event: KeyboardEvent) => void)[] = [];
vi.stubGlobal("Element", Attrappe);
vi.stubGlobal("window", {
  addEventListener: (_art: string, fn: (event: KeyboardEvent) => void) => hoerer.push(fn),
  removeEventListener: (_art: string, fn: (event: KeyboardEvent) => void) => hoerer.splice(hoerer.indexOf(fn), 1),
});

const { useLeertasteMarkiert } = await import("./BankBestaetigen.tsx");
type Bestaetigen = Parameters<typeof useLeertasteMarkiert>[0];
const mit = (markierbar: string[], toggle = vi.fn()) => ({ markierbar, toggle }) as unknown as Bestaetigen;
const texte = () => angemeldeteKuerzel.lesen().flatMap((abschnitt) => abschnitt.kuerzel.map((k) => k.text));

function leertaste(id: string) {
  const event = {
    key: " ",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    target: new Attrappe(id),
    defaultPrevented: false,
    preventDefault() {
      event.defaultPrevented = true;
    },
  };
  for (const fn of [...hoerer]) fn(event as unknown as KeyboardEvent);
  return event;
}

afterEach(() => {
  for (const ende of react.aufraeumen.splice(0)) ende();
});

describe("Leertaste im Bankabgleich (#2453)", () => {
  it("markiert den Umsatz mit Fokus, wenn er einen bestätigbaren Vorschlag hat, sonst scrollt die Leertaste wie üblich", () => {
    const toggle = vi.fn();
    useLeertasteMarkiert(mit(["a7"], toggle));
    expect(texte()).toHaveLength(1);
    expect(leertaste("tx-a7").defaultPrevented).toBe(true);
    expect(toggle).toHaveBeenCalledWith("a7");
    expect(leertaste("tx-b9").defaultPrevented).toBe(false);
    expect(toggle).toHaveBeenCalledTimes(1);
  });

  it("steht nicht in der Übersicht, wenn kein Umsatz der Liste einen bestätigbaren Vorschlag hat", () => {
    useLeertasteMarkiert(mit([]));
    expect(texte()).toEqual([]);
  });
});
