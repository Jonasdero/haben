import { STEUER_POSTEN, STEUER_POSTEN_KEYS, DARLEHEN_TEILE, DARLEHEN_TEIL_KEYS, formatEuro, STEUERARTEN, steuerartenFor, vorauswahlUmsatz } from "@haben/core";
import { gbrPartnerNumberSchema, listGbrPartners, loadCompany } from "../modules/stammdaten/index.ts";
import { umsatzZuordnung } from "./bank-zuordnung.ts";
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
  gemeldeteUstJahre,
  createAccount,
  createProviderAccount,
  providerAccountSchema,
  listAccounts,
  hebePrivatAuf,
  kontoDesUmsatzes,
  markierePrivat,
  excludeBlocker,
  listExcludedAccounts,
  listLoans,
  offeneUeberzahlungen,
  SORTIERRICHTUNGEN,
  UMSATZ_SORTIERFELDER,
  umsatzauswahl,
  listVormerkungen,
  listenGrenze,
  postenJeAufruf,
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
  neutralizeSchema,
  neutralizeTransactions,
  reverseNeutralization,
} from "../modules/bank/index.ts";
import { deleteEnableBankingSettings, enableBankingSettingsSchema, enableBankingSettingsSummary, saveEnableBankingSettings } from "../modules/bank/index.ts";
import { chooseConnectionAccounts, kontenwahlLaden, listBanks, removeConnection, startConnection, syncConnection } from "../modules/bank/index.ts";
import { fintsConfigured } from "../modules/bank/index.ts";
import { noteSchema, resolveConflict, resolveConflictSchema, saveAllocationNote } from "../modules/bank/index.ts";
import { vonHandKonten, vonHandVorlage } from "../modules/bank/index.ts";
import { abrufUndKarten, kontenAngaben } from "./bank-karten.ts";
import { kontowahl } from "../../lib/bank-kontowahl.ts";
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
      /** Nur Umsätze, die auf keinem Kontoauszug stehen (#2546) */
      ohneauszug: z.literal(true).optional(),
      /** „Zahlung von Hand eintragen“ von einer Rechnung oder einem Beleg aus (#1867) */
      rechnung: z.uuid().optional(),
      beleg: z.uuid().optional(),
    }),
  )
  .handler(async ({ data }) => {
    const suche = { text: data.suche, von: data.von, bis: data.bis, richtung: data.bewegung, dublette: data.dublette, ohneAuszug: data.ohneauszug };
    const [accounts, company] = await Promise.all([listAccounts(), loadCompany()]);
    const { shown, allAccounts, adresseAlle } = kontowahl(accounts, data.konto, data.umsatz && (await kontoDesUmsatzes(data.umsatz)));
    // Liste und Details teilen sich die offenen Posten, die Liste zuerst (#4129)
    const jeAufruf = postenJeAufruf();
    const transactions = shown.length > 0 ? await umsatzauswahl(shown, data.filter, suche, { feld: data.sort, richtung: data.dir }, jeAufruf) : [];
    const dienstleister = new Set(accounts.filter((a) => a.purpose === "zahlungsdienstleister").map((a) => a.id));
    const vorauswahlId = vorauswahlUmsatz(transactions, dienstleister)?.id;
    const umsatzId = data.umsatz ?? vorauswahlId;
    const [found, grenze] = await Promise.all([
      umsatzId ? transactionDetail(umsatzId, jeAufruf) : null,
      listenGrenze(
        shown.map((a) => a.id),
        data.filter,
        suche,
        transactions.length,
      ),
    ]);
    const detail = found && shown.some((a) => a.id === found.transaction.bankAccountId) ? found : null;
    // Das gewählte Konto; in „Alle Konten“ das des gewählten Umsatzes, nach dessen Zweck sich die Buchungsarten richten
    const account = allAccounts ? (accounts.find((a) => a.id === detail?.transaction.bankAccountId) ?? null) : (shown[0] ?? null);
    const excludeBlockedBy = account && !allAccounts ? await excludeBlocker(account.id) : null;
    return {
      accounts,
      gbrPartners: company.rechtsform === "gbr" ? await listGbrPartners() : null,
      /** Monate mit abgegebener Voranmeldung: danach ist der Tag der Aufhebung vorbelegt (#782) */
      gemeldeteMonate: await gemeldeteVoranmeldungen(),
      gemeldeteUstJahre: await gemeldeteUstJahre(),
      accountId: allAccounts ? null : (account?.id ?? null),
      allAccounts,
      /** Die Adresse soll „alle“ nennen: Ihr Umsatz liegt außerhalb des Standardkontos */
      adresseAlle,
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
      /** Von der Bank angekündigt, noch nicht gebucht (#1394) */
      vormerkungen: await listVormerkungen(
        shown.map((a) => a.id),
        data.filter,
        suche,
      ),
      vorauswahlId,
      /** Steht die Liste an ihrer Grenze von 500, die Zahl aller Treffer (#1974) */
      grenze,
      ...(await umsatzZuordnung(detail, account ?? { purpose: "geschaeft" }, company.rechtsform)),
      /** Steuerzahlung: Steuerarten der Rechtsform und Teile (Steuer, Zinsen, Zuschläge) */
      steuerarten: steuerartenFor(company.rechtsform).map((value) => ({ value, label: STEUERARTEN[value] })),
      steuerPosten: STEUER_POSTEN_KEYS.map((value) => ({ value, label: STEUER_POSTEN[value] })),
      ...(({ kleinunternehmer, kontenrahmen }) => ({ kleinunternehmer, kontenrahmen }))(company),
      /** Darlehen mit Bestand und die Teile einer Rate */
      loans: (await listLoans()).map((l) => ({
        value: l.id,
        label: `${l.name} · Bestand ${formatEuro(l.balance)}`,
        defaultKost1Id: l.defaultKost1Id,
        defaultKost2Id: l.defaultKost2Id,
      })),
      loanParts: DARLEHEN_TEIL_KEYS.map((value) => ({ value, label: DARLEHEN_TEILE[value] })),
      /** Überzahlungen von Kunden mit offenem Rest, für die Rückzahlung (#2333) */
      ueberzahlungen: await offeneUeberzahlungen(),
      ...(await kontenAngaben(accounts)),
      /** Kontoabruf (Enable Banking, FinTS) und die Karten der Konten mit ihrem Stand (#1951) */
      ...(await abrufUndKarten(accounts)),
    };
  });

/** Umsatzwechsel lädt weder die Umsatzliste noch die Kontoabrufe neu. Sitzung und Kontobereich gelten weiterhin. */
export const getBankTransaction = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ konto: z.union([z.uuid(), z.literal("alle")]).optional(), umsatz: z.uuid() }))
  .handler(async ({ data }) => {
    const [accounts, company] = await Promise.all([listAccounts(), loadCompany()]);
    const found = await transactionDetail(data.umsatz);
    const { shown, allAccounts } = kontowahl(accounts, data.konto, found?.transaction.bankAccountId);
    const detail = found && shown.some((a) => a.id === found.transaction.bankAccountId) ? found : null;
    const account = allAccounts ? accounts.find((a) => a.id === detail?.transaction.bankAccountId) : shown[0];
    return umsatzZuordnung(detail, account ?? { purpose: "geschaeft" }, company.rechtsform);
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

/** Notiz zu einer Direktbuchung ergänzen oder ändern (#2438) */
export const saveAllocationNoteFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), note: noteSchema }))
  .handler(async ({ data, context }) => {
    await saveAllocationNote(context.user.id, data.id, data.note);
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
      /** Erster Abruf neuer Konten ab diesem Tag; fehlt = Tag der erneuerten Verbindung, sonst ab Jahresbeginn */
      fetchFrom: z.iso.date().nullish(),
      /** „Neu anmelden“: die Verbindung, die erneuert wird */
      renewedConnectionId: z.uuid().optional(),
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
