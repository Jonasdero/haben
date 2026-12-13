/**
 * Der Teil von Bun, den die Skripte und die importierten Dateien von @firsttris/checks nutzen. Nicht @types/bun in der
 * Wurzel, aus demselben Grund wie in deploy/instanzen/bun.d.ts: Mit dem isolierten Linker sähen sonst auch die Typen
 * von apps/web Bun. Quelle: bun-types 1.4.5 (Bun.build, Bun.resolveSync, Bun.spawnSync, Bun.Transpiler, Bun.Glob, Bun.YAML, Bun.JSON5)
 */
declare namespace Bun {
  interface BuildArtifact extends Blob {
    readonly path: string;
  }
  interface BuildOutput {
    readonly outputs: BuildArtifact[];
    readonly success: boolean;
    readonly logs: unknown[];
  }
  function build(config: {
    entrypoints: string[];
    target?: "browser" | "bun" | "node";
    external?: string[];
    define?: Record<string, string>;
    banner?: string;
    /** false: Fehler stehen in `success` und `logs`, statt dass das Promise abgelehnt wird */
    throw?: boolean;
  }): Promise<BuildOutput>;

  /** Pfad, den `import` von `parent` aus lädt; wirft, wenn es das Modul nicht gibt */
  function resolveSync(moduleId: string, parent: string): string;

  interface SyncSubprocess {
    readonly stdout: Buffer;
    readonly stderr: Buffer;
    readonly exitCode: number;
    readonly success: boolean;
  }
  function spawnSync(befehl: string[], optionen?: { cwd?: string; env?: Record<string, string | undefined> }): SyncSubprocess;

  class Transpiler {
    constructor(optionen?: { loader?: "js" | "jsx" | "ts" | "tsx" });
    scanImports(code: string): { path: string; kind: string }[];
  }

  class Glob {
    constructor(pattern: string);
    match(path: string): boolean;
  }

  const YAML: { parse(text: string): unknown };
  const JSON5: { parse(text: string): unknown };
}
