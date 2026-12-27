import { createHash } from "node:crypto";
import { mkdtemp, open, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadDkSchemas, loadVerifiedSchema } from "./sepa-test-schema.ts";

const URL_SCHEMA = "https://example.test/schema.xsd";
const schema = "<schema>DK</schema>";
const hash = createHash("sha256").update(schema).digest("hex");

const ohnePause = async () => {};
const ohneNetz = async (): Promise<Response> => {
  throw new Error("network unreachable");
};

let ordner = "";
beforeEach(async () => {
  ordner = await mkdtemp(join(tmpdir(), "haben-dk-schemas-"));
});
afterEach(() => rm(ordner, { recursive: true, force: true }));

describe("loadVerifiedSchema", () => {
  it("retries a transient network failure and still verifies the schema hash", async () => {
    const responses: (Response | Error)[] = [new Error("temporary network failure"), new Response(schema, { status: 200 })];
    let calls = 0;
    const fetcher = async () => {
      calls++;
      const response = responses.shift()!;
      if (response instanceof Error) throw response;
      return response;
    };

    await expect(loadVerifiedSchema(URL_SCHEMA, hash, fetcher, ohnePause, ordner)).resolves.toBe(schema);
    expect(calls).toBe(2);
  });

  it("does not retry, accept or store a schema with a different hash", async () => {
    let calls = 0;
    const fetcher = async () => {
      calls++;
      return new Response("<schema>changed</schema>", { status: 200 });
    };

    await expect(loadVerifiedSchema(URL_SCHEMA, hash, fetcher, ohnePause, ordner)).rejects.toThrow("falsche Prüfsumme");
    expect(calls).toBe(1);
    expect(await readdir(ordner)).toEqual([]);
  });

  it.each([
    { status: 429, pausen: [2_000, 5_000] },
    { status: 503, pausen: [2_000, 5_000] },
    { status: 404, pausen: [] },
  ])("names HTTP $status as the reason after pauses of $pausen ms", async ({ status, pausen }) => {
    const pause = vi.fn(ohnePause);

    await expect(loadVerifiedSchema(URL_SCHEMA, hash, async () => new Response("", { status }), pause, ordner)).rejects.toThrow(
      `Schema der DK nicht geladen (HTTP ${status}): ${URL_SCHEMA}`,
    );
    expect(pause.mock.calls.flat()).toEqual(pausen);
  });

  it("needs no network once the schema is stored", async () => {
    await loadVerifiedSchema(URL_SCHEMA, hash, async () => new Response(schema), ohnePause, ordner);

    await expect(loadVerifiedSchema(URL_SCHEMA, hash, ohneNetz, ohnePause, ordner)).resolves.toBe(schema);
    // Nur die fertige Datei, kein Rest vom Schreiben
    expect(await readdir(ordner)).toEqual([`${hash}.xsd`]);
  });

  it("rejects a stored schema with different content and replaces it from the network", async () => {
    const datei = join(ordner, `${hash}.xsd`);
    await writeFile(datei, "<schema>changed</schema>");

    await expect(loadVerifiedSchema(URL_SCHEMA, hash, ohneNetz, ohnePause, ordner)).rejects.toThrow("network unreachable");
    await expect(loadVerifiedSchema(URL_SCHEMA, hash, async () => new Response(schema), ohnePause, ordner)).resolves.toBe(schema);
    expect(await readFile(datei, "utf8")).toBe(schema);
  });

  it("creates the folder, which a fresh checkout does not have", async () => {
    const neu = join(ordner, ".cache", "dk-schemas");
    await loadVerifiedSchema(URL_SCHEMA, hash, async () => new Response(schema), ohnePause, neu);

    expect(await readdir(neu)).toEqual([`${hash}.xsd`]);
  });

  it("does not touch the stored file while another run is reading it", async () => {
    const datei = join(ordner, `${hash}.xsd`);
    await writeFile(datei, "<schema>changed</schema>");
    const leser = await open(datei);
    await loadVerifiedSchema(URL_SCHEMA, hash, async () => new Response(schema), ohnePause, ordner);
    const gelesen = await leser.readFile("utf8");
    await leser.close();

    expect(gelesen).toBe("<schema>changed</schema>");
  });

  it("returns the schema even if it cannot be stored", async () => {
    const keinOrdner = join(ordner, "datei");
    await writeFile(keinOrdner, "");

    await expect(loadVerifiedSchema(URL_SCHEMA, hash, async () => new Response(schema), ohnePause, keinOrdner)).resolves.toBe(schema);
  });
});

describe("loadDkSchemas", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  const nurUeberweisung = async (url: string) => {
    if (url.includes("pain.008")) throw new Error("HTTP 429");
    return schema;
  };

  // Sonst speicherte die CI einen Ordner mit nur einem Schema, und den ergänzt GitHub nicht mehr
  it("loads both schemas for every caller", async () => {
    await expect(loadDkSchemas(async (url) => url.split("/").at(-1)!)).resolves.toEqual({
      ueberweisung: "pain.001.001.09_GBIC_5.xsd",
      lastschrift: "pain.008.001.08_GBIC_5.xsd",
    });
  });

  it("fails in the CI if one schema is missing", async () => {
    vi.stubEnv("CI", "true");
    await expect(loadDkSchemas(nurUeberweisung)).rejects.toThrow("HTTP 429");
  });

  it("returns null outside the CI, so the tests skip the check", async () => {
    vi.stubEnv("CI", "");
    await expect(loadDkSchemas(nurUeberweisung)).resolves.toBeNull();
  });
});
