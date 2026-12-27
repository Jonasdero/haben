/**
 * Kennung der Quellenbindung für Testdaten von Stripe (#4175). Eine Sandbox hat eine eigene `acct_…`, der ältere Testmodus gehört
 * zum selben Konto wie der Livemodus und kann dieselbe melden. Mit dem Zusatz sind es für Haben immer zwei Konten, und die
 * Kennzeichnung bleibt an der Quelle, auch wenn die Verbindung entfernt ist.
 */
export const STRIPE_TESTKONTO = ":test";

/** Schlüssel des Testmodus, auch aus einer Sandbox (https://docs.stripe.com/keys) */
export const istStripeTestschluessel = (apiKey: string) => /^(rk|sk)_test_/.test(apiKey);

export const stripeKontokennung = (accountId: string, apiKey: string) => (istStripeTestschluessel(apiKey) ? `${accountId}${STRIPE_TESTKONTO}` : accountId);

export const istStripeTestkonto = (kennung: string) => kennung.endsWith(STRIPE_TESTKONTO);
