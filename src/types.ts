export interface RawModuleEvent {
  readonly id: string;
  readonly parentId?: string;
  readonly kind: "cjs" | "esm";
  readonly packageName: string;
  readonly totalMs: number;
  readonly selfMs: number;
  readonly order: number;
}

export interface PackageSummary {
  readonly name: string;
  readonly files: number;
  readonly selfMs: number;
  readonly totalMs: number;
  readonly sharePct: number;
}

export interface ModuleNode {
  readonly id: string;
  readonly packageName: string;
  readonly kind: "cjs" | "esm";
  readonly totalMs: number;
  readonly selfMs: number;
  readonly depth: number;
}

export interface FlameProfile {
  readonly entry: string;
  readonly nodeVersion: string;
  readonly totalWallMs: number;
  readonly trackedSelfMs: number;
  readonly moduleCount: number;
  readonly packages: ReadonlyArray<PackageSummary>;
  readonly slowestModules: ReadonlyArray<ModuleNode>;
  readonly events: ReadonlyArray<RawModuleEvent>;
}
