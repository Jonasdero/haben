import type { Page } from "@playwright/test";

/** Ein zusätzliches Stylesheet wie die regulären App-Stile von derselben Herkunft laden. */
export async function testStylesheet(page: Page, css: string): Promise<void> {
  const url = new URL("/e2e-teststil.css", page.url()).href;
  await page.route(url, (route) => route.fulfill({ contentType: "text/css", body: css }), { times: 1 });
  await page.addStyleTag({ url });
}
