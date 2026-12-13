import {
  aufKontoAngeboten,
  direktBuchungenFuerKonto,
  directBookingLabel,
  STEUER_POSTEN,
  STEUER_POSTEN_KEYS,
  DARLEHEN_TEILE,
  DARLEHEN_TEIL_KEYS,
  formatEuro,
  STEUERARTEN,
  steuerartenFor,
  vorauswahlUmsatz,
} from "@haben/core";
import { gbrPartnerNumberSchema, listGbrPartners, loadCompany } from "../modules/stammdaten/index.ts";
import { storePayoutView } from "../modules/stores/index.ts";
import { zuordnungAuswahl } from "./bank-zuordnung.ts";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  accountSchema,
  accountSettingsSchema,
  allocate,
  allocateTransfer,
  allocateDirectDebitBatch,
  allocateDirectDebitReturn,
  allocateSplit,
  allocationSchema,
  gemeldeteVoranmeldungen,
  createAccount,
  createProviderAccount,
  providerAccountSchema,
  listAccounts,
  hebePrivatAuf,
  markierePrivat,
  excludeAccount,
  excludeBlocker,
  includeAccount,
  listExcludedAccounts,
  listLoans,
  offeneUeberzahlungen,
  SORTIERRICHTUNGEN,
  UMSATZ_SORTIERFELDER,
  umsatzauswahl,
  listenGrenze,
  updateAccount,
  reverseAllocation,
  splitSchema,
  transactionDetail,
  transferSchema,
  allocateWithRest,
  allocateFeesToDocument,
  feesSchema,
  restSchema,
  reverseWriteOff,
  writeOff,
  writeOffSchema,
  neutralizationView,
  neutralizeSchema,
  neutralizeTransactions,
  reverseNeutralization,
} from "../modules/bank/index.ts";
import { deleteEnableBankingSettings, enableBankingSettingsSchema, enableBankingSettingsSummary, saveEnableBankingSettings } from "../modules/bank/index.ts";
import { chooseConnectionAccounts, kontenwahlLaden, listBanks, removeConnection, startConnection, syncConnection } from "../modules/bank/index.ts";
import { fintsConfigured } from "../modules/bank/index.ts";
import { klaerungView, resolveConflict, resolveConflictSchema } from "../modules/bank/index.ts";
import { vonHand, vonHandKonten, vonHandVorlage } from "../modules/bank/index.ts";
import { abrufUndKarten, kontenAngaben } from "./bank-karten.ts";
import { authMiddleware } from "../middleware.ts";
import { today } from "../today.ts";
import { zeitraumFelder } from "../../lib/listen-zeitraum.ts";

export const getBankOverview = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      /** Ein Konto oder „alle“: Umsätze aller Konten, wohin „Alle anzeigen“ der Schnellsuche führt (#617) */
      konto: z.union([z.uuid(), z.literal("alle")]).optional(),
      filter: z.enum(["offen", "zugeordnet", "alle", "vorschlag"]).default("offen"),
      suche: z.string().max(100).default(""),
      umsatz: z.uuid().optional(),
      sort: z.enum(UMSATZ_SORTIERFELDER).default("datum"),
      dir: z.enum(SORTIERRICHTUNGEN).default("ab"),
      ...zeitraumFelder,
      /** Nur Zugänge oder nur Abgänge (#2589) */
      bewegung: z.enum(["zugang", "abgang"]).optional(),
      /** Nur Umsätze mit offenem Duplikatsverdacht (#2589) */
      dublette: z.literal(true).optional(),
      /** „Zahlung von Hand eintragen“ von einer Rechnung oder einem Beleg aus (#1867) */
      rechnung: z.uuid().optional(),
      beleg: z.uuid().optional(),
    }),
  )
  .handler(async ({ data }) => {
    const suche = { text: data.suche, von: data.von, bis: data.bis, richtung: data.bewegung, dublette: data.dublette };
    const [accounts, company] = await Promise.all([listAccounts(), loadCompany()]);
    // „Alle Konten“ erst ab zwei Konten; mit einem zeigt die Seite dieses
    const allAccounts = data.konto === "alle" && accounts.length > 1;
    const shown = allAccounts ? accounts : [accounts.find((a) => a.id === data.konto) ?? accounts[0]].filter((a) => a !== undefined);
    const transactions = shown.length > 0 ? await umsatzauswahl(shown, data.filter, suche, { feld: data.sort, richtung: data.dir }) : [];
    const dienstleister = new Set(accounts.filter((a) => a.purpose === "zahlungsdienstleister").map((a) => a.id));
    const selectedId = data.umsatz ?? vorauswahlUmsatz(transactions, dienstleister)?.id;
    const found = selectedId ? await transactionDetail(selectedId) : null;
    const detail = found && shown.some((a) => a.id === found.transaction.bankAccountId) ? found : null;
    // Das gewählte Konto; in „Alle Konten“ das des gewählten Umsatzes, nach dessen Zweck sich die Buchungsarten richten
    const account = allAccounts ? (accounts.find((a) => a.id === detail?.transaction.bankAccountId) ?? null) : (shown[0] ?? null);
    const excludeBlockedBy = account && !allAccounts ? await excludeBlocker(account.id) : null;
    return {
      accounts,
      gbrPartners: company.rechtsform === "gbr" ? await listGbrPartners() : null,
      /** Monate mit abgegebener Voranmeldung: danach ist der Tag der Aufhebung vorbelegt (#782) */
      gemeldeteMonate: await gemeldeteVoranmeldungen(),
      accountId: allAccounts ? null : (account?.id ?? null),
      allAccounts,
      excludeBlockedBy,
      /** Konten, auf denen sich Umsätze von Hand eintragen lassen (#1867) */
      vonHandKonten: await vonHandKonten(accounts),
      /** Vorbelegung für „Zahlung von Hand eintragen“; null, wenn der Posten nicht (mehr) über das Konto offen ist */
      vonHandVorlage: data.rechnung
        ? await vonHandVorlage({ kind: "invoice", invoiceId: data.rechnung })
        : data.beleg
          ? await vonHandVorlage({ kind: "document", documentId: data.beleg })
          : null,
      excludedAccounts: (await listExcludedAccounts()).map((a) => ({ ...a, excludedAt: a.excludedAt?.toISOString() ?? null })),
      transactions,
      /** Steht die Liste an ihrer Grenze von 500, die Zahl aller Treffer (#1974) */
      grenze: await listenGrenze(
        shown.map((a) => a.id),
        data.filter,
        suche,
        transactions.length,
      ),
      detail: detail
        ? {
            ...detail,
            neutralization: await neutralizationView(detail.transaction.id),
            storePayout: detail.duplicateReviews.every((review) => review.decision === "distinct") ? await storePayoutView(detail.transaction.id) : null,
            /** Bezug zu einem Umsatz aus der Klärung eines Konflikts im Abruf (#306) */
            klaerung: await klaerungView(detail.transaction.id),
            /** Von Hand eingetragen (#1867): Fundstelle und Storno */
            vonHand: await vonHand(detail.transaction.id),
          }
        : null,
      // Auf einem privaten Konto entfallen vier Angebote (#873)
      directKinds: direktBuchungenFuerKonto(company.rechtsform, account?.purpose ?? "geschaeft").map((value) => ({
        value,
        label: directBookingLabel(value, company.rechtsform),
      })),
      /** Steuerzahlung: Steuerarten der Rechtsform und Teile (Steuer, Zinsen, Zuschläge) */
      steuerarten: steuerartenFor(company.rechtsform).map((value) => ({ value, label: STEUERARTEN[value] })),
      steuerPosten: STEUER_POSTEN_KEYS.map((value) => ({ value, label: STEUER_POSTEN[value] })),
      ...(await zuordnungAuswahl(account?.purpose ?? "geschaeft")),
      ...(({ kleinunternehmer, kontenrahmen }) => ({ kleinunternehmer, kontenrahmen }))(company),
      /** Darlehen mit Bestand und die Teile einer Rate */
      loans: (await listLoans()).map((l) => ({ value: l.id, label: `${l.name} · Bestand ${formatEuro(l.balance)}` })),
      loanParts: DARLEHEN_TEIL_KEYS.map((value) => ({ value, label: DARLEHEN_TEILE[value] })),
      /** Überzahlungen von Kunden mit offenem Rest, für die Rückzahlung (#2333) */
      ueberzahlungen: await offeneUeberzahlungen(),
      ueberzahlungAngeboten: aufKontoAngeboten("ueberzahlung", account?.purpose ?? "geschaeft"),
      ...(await kontenAngaben(accounts)),
      /** Kontoabruf (Enable Banking, FinTS) und die Karten der Konten mit ihrem Stand (#1951) */
      ...(await abrufUndKarten(accounts)),
    };
  });

export const addBankAccount = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(accountSchema)
  .handler(async ({ data, context }) => {
    const account = await createAccount(context.user.id, data);
    return { id: account.id };
  });

export const addProviderAccount = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(providerAccountSchema)
  .handler(async ({ data, context }) => {
    const account = await createProviderAccount(context.user.id, data);
    return { id: account.id };
  });

export const excludeBankAccount = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid() }))
  .handler(async ({ data, context }) => {
    await excludeAccount(context.user.id, data.id);
    return { ok: true };
  });

export const includeBankAccount = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid() }))
  .handler(async ({ data, context }) => {
    await includeAccount(context.user.id, data.id);
    return { ok: true };
  });

export const updateBankAccount = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(accountSettingsSchema)
  .handler(async ({ data, context }) => {
    await updateAccount(context.user.id, data);
    return { ok: true };
  });

export const markBankTransactionPrivate = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ transactionId: z.uuid(), note: z.string().max(500).optional() }))
  .handler(async ({ data, context }) => {
    await markierePrivat(context.user.id, data.transactionId, data.note ?? "");
    return { ok: true };
  });

export const unmarkBankTransactionPrivate = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ transactionId: z.uuid() }))
  .handler(async ({ data, context }) => {
    await hebePrivatAuf(context.user.id, data.transactionId);
    return { ok: true };
  });

export const transferBetweenAccounts = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(transferSchema)
  .handler(async ({ data, context }) => {
    await allocateTransfer(context.user.id, data);
    return { ok: true };
  });

export const allocateTransaction = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(allocationSchema)
  .handler(async ({ data, context }) => {
    await allocate(context.user.id, data);
    return { ok: true };
  });

export const splitTransaction = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(splitSchema)
  .handler(async ({ data, context }) => {
    await allocateSplit(context.user.id, data);
    return { ok: true };
  });

export const allocateTransactionWithRest = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(restSchema)
  .handler(async ({ data, context }) => {
    await allocateWithRest(context.user.id, data);
    return { ok: true };
  });

export const allocateProviderFees = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(feesSchema)
  .handler(async ({ data, context }) => ({ count: await allocateFeesToDocument(context.user.id, data) }));

export const writeOffRest = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(writeOffSchema)
  .handler(async ({ data, context }) => {
    await writeOff(context.user.id, data);
    return { ok: true };
  });

export const reverseWriteOffFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => {
    await reverseWriteOff(context.user.id, data, today());
    return { ok: true };
  });

/** Aufhebung einer Zuordnung: Pflicht ist der Tag, an dem sie erklärt wird (#782); er ist nicht rückdatiert */
export const reverseAllocationSchema = z.object({
  id: z.uuid(),
  // In der Zukunft aufheben kann niemand; den Rückfall auf das Buchungsdatum verhindert der Tag selbst
  date: z.iso.date().refine((d) => d <= today(), "Das Datum der Aufhebung liegt in der Zukunft."),
});

export const reverseTransactionAllocation = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(reverseAllocationSchema)
  .handler(async ({ data, context }) => {
    await reverseAllocation(context.user.id, data.id, data.date);
    return { ok: true };
  });

/** Zwei gegenläufige Umsätze, die sich aufheben, miteinander verrechnen (#457); keine Buchung */
export const neutralizeBankTransactions = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(neutralizeSchema)
  .handler(async ({ data, context }) => {
    await neutralizeTransactions(context.user.id, data);
    return { ok: true };
  });

export const reverseBankNeutralization = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => {
    await reverseNeutralization(context.user.id, data);
    return { ok: true };
  });

export const getEnableBanks = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => listBanks("DE"));

export const connectBank = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      aspspName: z.string().min(1).max(200),
      psuType: z.enum(["personal", "business"]),
      /** Erster Abruf neuer Konten ab diesem Tag; fehlt = ab Jahresbeginn */
      fetchFrom: z.iso.date().nullish(),
    }),
  )
  .handler(async ({ data, context }) => startConnection(context.user.id, { ...data, country: "DE" }));

/** Freigegebene Konten einer Zustimmung mit Vorwahl, für „Konten wählen“ (#2168) */
export const getBankKontenwahl = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data }) => kontenwahlLaden(data));

/** Übernimmt die gewählten Konten einer Zustimmung und ruft sie gleich ab (#2168) */
export const chooseBankAccounts = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), uids: z.array(z.string().min(1).max(200)).min(1).max(100) }))
  .handler(async ({ data, context }) => chooseConnectionAccounts(context.user.id, data.id, data.uids));

export const syncBankConnection = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => {
    const result = await syncConnection(context.user.id, data);
    return { added: result.added, error: result.error, gaps: result.accounts.flatMap((a) => (a.gap ? [a.gap] : [])) };
  });

/** Konflikt im Abruf klären (#306): bisherigen Umsatz behalten oder den gelieferten als weiteren übernehmen */
export const resolveBankConflict = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(resolveConflictSchema)
  .handler(async ({ data, context }) => resolveConflict(context.user.id, data));

export const disconnectBank = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => {
    await removeConnection(context.user.id, data);
    return { ok: true };
  });

/** Zugang zu Enable Banking und, ob FinTS eingerichtet ist (#654); nie die Registrierungsnummer */
export const getEnableBankingSettings = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => ({ ...(await enableBankingSettingsSummary()), fints: fintsConfigured() }));

export const saveEnableBanking = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(enableBankingSettingsSchema)
  .handler(async ({ data, context }) => {
    await saveEnableBankingSettings(context.user.id, data);
    return { ok: true };
  });

export const removeEnableBanking = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await deleteEnableBankingSettings(context.user.id);
    return { ok: true };
  });

/** Sammelgutschrift einer Lastschriftdatei auf ihre Rechnungen aufteilen (#445) */
export const allocateDirectDebitBatchFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ transactionId: z.uuid(), partnerNumber: gbrPartnerNumberSchema.optional() }))
  .handler(async ({ data, context }) => {
    await allocateDirectDebitBatch(context.user.id, data.transactionId, data.partnerNumber);
    return { ok: true };
  });

/** Rücklastschrift ihrer Lastschrift zuordnen, Entgelt als Bankgebühr (#445) */
export const allocateDirectDebitReturnFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ transactionId: z.uuid(), partnerNumber: gbrPartnerNumberSchema.optional() }))
  .handler(async ({ data, context }) => {
    await allocateDirectDebitReturn(context.user.id, data.transactionId, data.partnerNumber);
    return { ok: true };
  });
