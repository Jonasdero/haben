import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// deploy/entrypoint.sh mit einem bun, das nur seine Argumente mitschreibt; statt /app/apps/web ein Temp-Ordner
describe("deploy/entrypoint.sh", () => {
  let ordner: string;
  beforeEach(() => {
    ordner = mkdtempSync(join(tmpdir(), "haben-entrypoint-"));
    writeFileSync(join(ordner, "bun"), `#!/bin/sh\necho "$*" >> "${ordner}/aufrufe"\n`);
    chmodSync(join(ordner, "bun"), 0o755);
    const skript = readFileSync(new URL("./entrypoint.sh", import.meta.url), "utf8");
    expect(skript).toContain("cd /app/apps/web\n");
    writeFileSync(join(ordner, "entrypoint.sh"), skript.replace("cd /app/apps/web\n", `cd "${ordner}"\n`));
  });
  afterEach(() => rmSync(ordner, { recursive: true, force: true }));

  const starten = (argumente: string[], umgebung: Record<string, string> = {}) => {
    const lauf = spawnSync("sh", [join(ordner, "entrypoint.sh"), ...argumente], {
      env: { PATH: `${ordner}:/usr/bin:/bin`, ...umgebung },
      encoding: "utf8",
    });
    let aufrufe: string[] = [];
    try {
      aufrufe = readFileSync(join(ordner, "aufrufe"), "utf8").trim().split("\n");
    } catch {}
    return { status: lauf.status, fehler: lauf.stderr, aufrufe };
  };

  it("migriert und startet danach den Server", () => {
    const { status, aufrufe } = starten([]);
    expect(status).toBe(0);
    expect(aufrufe[0]).toBe("src/server/db/migrate.ts");
    expect(aufrufe.at(-1)).toBe(".output/server/index.mjs");
  });

  it("migriert mit migrate nur und startet keinen Server, auch mit der Eigentümerverbindung als Datei", () => {
    const { status, aufrufe } = starten(["migrate"], { MIGRATION_DATABASE_URL_FILE: "/run/secrets/migration-database-url" });
    expect(status).toBe(0);
    expect(aufrufe).toEqual(["src/server/db/migrate.ts"]);
  });

  it("ruft migrate.ts auch mit HABEN_MIGRATION=extern auf: dort prüft es Anmeldung und Stand (roles.test.ts)", () => {
    const { status, aufrufe } = starten([], { HABEN_MIGRATION: "extern" });
    expect(status).toBe(0);
    expect(aufrufe[0]).toBe("src/server/db/migrate.ts");
    expect(aufrufe).toContain("src/server/modules/umstellung/cli.ts");
    expect(aufrufe).toContain("src/server/modules/betrieb/belegspeicher-start-cli.ts");
    expect(aufrufe.at(-1)).toBe(".output/server/index.mjs");
  });

  it("startet den Server nicht, wenn die Belegdateien nicht zu STORAGE_ENCRYPTION_KEY passen (#3434)", () => {
    // Das bun dieses Tests endet bei der Prüfung der Belegdateien mit 1, wie belegspeicher-start-cli.ts bei einem Befund
    writeFileSync(join(ordner, "bun"), `#!/bin/sh\necho "$*" >> "${ordner}/aufrufe"\ncase "$1" in *belegspeicher-start-cli.ts) exit 1;; esac\n`);
    const { status, aufrufe } = starten([]);
    expect(status).toBe(1);
    expect(aufrufe.at(-1)).toBe("src/server/modules/betrieb/belegspeicher-start-cli.ts");
    expect(aufrufe).not.toContain(".output/server/index.mjs");
  });

  it("Angriff: startet die App nicht mit der Eigentümerverbindung als Datei, die der Server lesen könnte", () => {
    const { status, fehler, aufrufe } = starten([], { MIGRATION_DATABASE_URL_FILE: "/run/secrets/migration-database-url" });
    expect(status).toBe(1);
    expect(fehler).toContain("gehören in einen eigenen Dienst mit haben-entrypoint migrate");
    expect(aufrufe).toEqual([]);
  });
});
