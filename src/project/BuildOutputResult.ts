// What a future BuildOutputBuilder.build() resolves to on success: where the produced output now lives.
// Deliberately interface-only here, same as ProjectPreparationResult -- no
// implementation wires a concrete builder to this shape yet (see BuildOutputBuilder's own doc comment); this type
// only fixes what a future implementation must report.
/**
 * Describes whether a managed Outcome root belongs to this publication.  A
 * Studio registration rollback must not infer this from a plan-wide reuse
 * decision: a reused library can still be republished into a newly managed
 * root, while a PAR execution allocation can be deliberately transient.
 */
export type ManagedOutcomeProjectOwnership = {
    readonly rootPath: string;
    readonly sourceRootPath: string;
    readonly disposition: "owned" | "borrowed" | "transient";
};

export function requireManagedOutcomeProjectOwnership(result: BuildOutputResult): readonly ManagedOutcomeProjectOwnership[] {
    if (result.managedOutcomeProjectOwnership !== undefined) return result.managedOutcomeProjectOwnership;
    if ((result.prerequisiteProjectRoots?.length ?? 0) === 0 && (result.managedProjectRoots?.length ?? 0) === 0) return [];
    throw new Error("Build result reports managed Outcome roots without per-root managedOutcomeProjectOwnership.");
}

export type BuildOutputResult = {
    readonly outputPath: string;
    /** Atomic Stake publisher identity; pathname-only cleanup is never authorized. */
    readonly publishedStakeDirectoryOwnership?: import("../stakeengine/internal/publishDirectoryAtomically.js").PublishedDirectoryOwnership & {readonly restoreEmptyOnRollback?: boolean};
    readonly parConversion?: import("../parsheet/ParSheetConversionReport.js").ParSheetConversionReport;
    /** Identities of exclusively published files, retained for registration rollback. */
    readonly publishedFileOwnership?: readonly {readonly path: string; readonly dev: number; readonly ino: number}[];
    /** Directory identities guard file rollback; only operation-created empty directories are removed. */
    readonly publishedDirectoryOwnership?: readonly {readonly path: string; readonly dev: number; readonly ino: number; readonly removeOnRollback: boolean}[];
    readonly packageExtraction?: import("../generated/PackageBlueprintExtraction.js").PackageBlueprintExtractionResult;
    // A direct Blueprint -> Outcome request may reuse an already registered compatible project instead of
    // producing a second bundle at its requested destination. Both values make that different destination
    // explicit to CLI and Studio callers; outputPath is always the actual opened project root.
    readonly requestedDestinationPath?: string;
    readonly reusedCompatibleProject?: boolean;
    // Registry-owned prerequisite Projects created or opened while producing this output.  Consumers
    // that maintain a Project registry (Studio) use this to register/open the actual Outcome Project,
    // instead of trying to rediscover a private path index after the Stake export has completed.
    readonly prerequisiteProjectRoots?: readonly string[];
    // Managed projects created or reopened as this output's actual result.  A direct Blueprint -> Outcome
    // request returns its registered Outcome Project here; Stake keeps using prerequisiteProjectRoots for
    // backward-compatible callers that display its generated prerequisite separately.
    readonly managedProjectRoots?: readonly string[];
    /** Per-root publication ownership for managedProjectRoots/prerequisites. */
    readonly managedOutcomeProjectOwnership?: readonly ManagedOutcomeProjectOwnership[];
    // A completed build repeats its up-front estimate so callers can retain an honest job summary after the
    // transient progress callback has gone away.
    readonly preflight?: import("./BuildOutputOptions.js").BuildCheck;
    /** Durable PAR import record retained beside this output, when it was derived from a workbook. */
    readonly conversionEvidencePath?: string;
    /** Durable imported Blueprint retained with a PAR-derived downstream output. */
    readonly importedBlueprintPath?: string;
    /** Native Outcome Library index, present for a successful managed Outcome Library build. */
    readonly outcomeLibraryManifest?: import("../weightedoutcome/folder/OutcomeLibraryFolderIndex.js").OutcomeLibraryFolderIndex;
    /** Stake publication evidence, present only for a successful Stake export. */
    readonly stakeManifest?: import("../stakeengine/StakeEngineInfo.js").StakeEngineInfo;
    readonly stakeFiles?: readonly string[];
};
