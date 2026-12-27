import { beforeEach, expect, it, vi } from "vitest";
import { getBankVerbindungen } from "./bank-verbindungen.ts";

/*
 * Stores schreiben in ihr ältestes Konto, auch wenn es stillgelegt ist (stores/import.ts). Die Seite Verbindungen zeigt
 * stillgelegte Konten nicht in der Liste, darf deshalb aber kein jüngeres Konto für das älteste halten (#3940).
 */

const mocks = vi.hoisted(() => ({ listAccounts: vi.fn(), storeConnectionsSummary: vi.fn(), testkonten: vi.fn() }));

// Der Test führt die registrierten Handler aus und ersetzt die HTTP-Laufzeit.
vi.mock("@tanstack/react-start", () => {
  const kette = { middleware: () => kette, validator: () => kette, handler: (handler: unknown) => handler };
  return { createServerFn: () => kette };
});
vi.mock("../middleware.ts", () => ({ authMiddleware: {} }));
vi.mock("../today.ts", () => ({ today: () => "2026-12-25" }));
vi.mock("../modules/bank/index.ts", () => {
  const leer = async () => [];
  return {
    listAccounts: mocks.listAccounts,
    closeAccountSchema: {},
    defaultAccountSchema: {},
    closeState: vi.fn(),
    excludeBlocker: vi.fn(),
    listClosedAccounts: leer,
    listExcludedAccounts: leer,
    callbackUrl: () => "",
    cutoverDates: async () => ({}),
    enableBankingConfigured: async () => false,
    externalSources: leer,
    fintsConfigured: () => false,
    listConnections: leer,
    listFintsConnections: leer,
    openConflicts: leer,
    RENEW_WARNING_DAYS: 14,
    sachkontoAuswahl: async () => ({}),
    testkonten: mocks.testkonten,
  };
});
vi.mock("../modules/amazon/index.ts", () => ({ loadAmazonZeitplan: async () => null }));
vi.mock("../modules/etsy/index.ts", () => ({ etsyAbrufStand: async () => null }));
vi.mock("../modules/stores/index.ts", () => ({ storeConnectionsSummary: mocks.storeConnectionsSummary }));
vi.mock("../modules/zahlungsdienstleister/index.ts", () => ({
  verbindungenUebersicht: async () => ({ verbindungen: [], anbieter: [] }),
}));
vi.mock("../modules/kostenstellen/index.ts", () => ({ kostenstellenZurWahl: async () => [] }));
vi.mock("./bank-karten.ts", async (original) => ({ ...(await original<object>()), kontenAngaben: async () => ({}) }));

const konto = (id: string, jahr: number, closedOn: string | null) => ({
  id,
  name: id,
  purpose: "zahlungsdienstleister",
  provider: "googleplay",
  createdAt: new Date(`${jahr}-01-01`),
  closedOn,
  openCount: 0,
  providerBalance: 0,
  providerBalanceSince: null,
  lastImport: null,
});

const karten = async () => (await (getBankVerbindungen as unknown as () => Promise<Awaited<ReturnType<typeof getBankVerbindungen>>>)()).karten.karten;

beforeEach(() => {
  mocks.listAccounts.mockResolvedValue([konto("alt", 2024, "2026-01-31"), konto("neu", 2025, null)]);
  mocks.testkonten.mockResolvedValue([]);
});

it("bietet am jüngeren Konto keine Einrichtung an, wenn das älteste stillgelegt ist", async () => {
  mocks.storeConnectionsSummary.mockResolvedValue([]);
  expect(await karten()).toMatchObject([{ id: "neu", einrichten: null }]);
});

it("ordnet die Store-Verbindung nicht dem jüngeren Konto zu, der Abruf schreibt in das stillgelegte", async () => {
  mocks.storeConnectionsSummary.mockResolvedValue([{ store: "googleplay", label: "Google Play", lastSyncAt: new Date(), lastError: null }]);
  expect(await karten()).toMatchObject([{ id: "neu", zugang: null, einrichten: null }]);
});

it("kennzeichnet ein Konto mit Testdaten an seiner Karte (#4175)", async () => {
  mocks.storeConnectionsSummary.mockResolvedValue([]);
  expect(await karten()).toMatchObject([{ id: "neu", testdaten: false }]);
  mocks.testkonten.mockResolvedValue(["neu"]);
  expect(await karten()).toMatchObject([{ id: "neu", testdaten: true }]);
});
