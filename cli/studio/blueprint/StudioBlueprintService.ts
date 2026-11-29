import {projectRevision} from "../../../src/optimization/internal/optimizationData.js";
import {AdvancedModelSourceValidator} from "../../../src/validation/AdvancedModelSourceValidator.js";
import {
    FormatConversionPlanner,
    BuildOutputBuilderRegistry,
    analyzeBlueprintMath,
    DEFAULT_BLUEPRINT_MATH_OUTCOME_CAP,
    BuildConflictError,
    assertPreparedOutputDestinationAvailable,
    BLUEPRINT_BUILD_CAPABILITY,
    buildGameBuildInfo,
    buildGameModelProjection,
    computeGameBlueprintHash,
    computeBlueprintHash,
    computeBuildInputHash,
    GameBlueprint,
    GameBlueprintValidating,
    GameBlueprintValidator,
    GameModelProjection,
    GamePackageGenerating,
    GamePackageGenerator,
    loadGameBlueprint,
    validateBlueprintReelSequences,
    ParSheetExporter,
    ParSheetExporting,
    ParSheetFilePublication,
    rollbackArtifactPublication,
    ParSheetImporter,
    ParSheetImporting,
    RandomGameBlueprintGenerating,
    RandomGameBlueprintGenerator,
    RandomGameBlueprintVariantStrategy,
    PROJECT_TYPE_CAPABILITIES,
    ReelStrip,
    ReelStripAnalyzer,
    ReelStripGenerationSummary,
    resolveReelStripGeneration,
    resolveGamePackageDestination,
    SlotGameNameGenerator,
} from "@fromstan/pokie";
import fs from "fs";
import os from "os";
import path from "path";
import {PokiePathResolver} from "../../paths/PokiePathResolver.js";
import {isPathWithin} from "../isPathWithin.js";
import {describeDestinationFilesystemProblem} from "../../commands/internal/describeDestinationFilesystemProblem.js";
import {previewBuildDestination} from "../previewBuildDestination.js";
import type {StudioHomeService} from "../home/StudioHomeService.js";
import type {StudioBuildPreviewView} from "../home/StudioBuildPreviewView.js";
import type {StudioBuildResult} from "../home/StudioBuildResult.js";
import {serializeGameBlueprint} from "./serializeGameBlueprint.js";
import type {StudioBlueprintCheckView} from "./StudioBlueprintCheckView.js";
import type {StudioBlueprintMathPreviewView} from "./StudioBlueprintMathPreviewView.js";
import type {StudioBlueprintLoadView} from "./StudioBlueprintLoadView.js";
import type {StudioBlueprintRandomView} from "./StudioBlueprintRandomView.js";
import type {StudioBlueprintSaveManagedView} from "./StudioBlueprintSaveManagedView.js";
import type {StudioBlueprintSaveView} from "./StudioBlueprintSaveView.js";
import type {StudioBlueprintAdvancedValidationView, StudioBlueprintValidationView} from "./StudioBlueprintValidationView.js";
import type {StudioParSheetExportView} from "./StudioParSheetExportView.js";
import type {StudioParSheetConversionEvidence, StudioParSheetImportView} from "./StudioParSheetImportView.js";
import type {StudioReelStripGenerationReelView, StudioReelStripGenerationView} from "./StudioReelStripGenerationView.js";

const outsideStudioRootMessage = (rawPath: string): string =>
    `"${rawPath}" resolves inside POKIE Studio's own internal directory and cannot be used as a blueprint path.`;

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_SYMBOL_ARTWORK_BYTES = 5 * 1024 * 1024;
const SYMBOL_ARTWORK_DIRECTORY = "assets/symbols";

function symbolArtworkReferences(blueprint: unknown): string[] {
    if (!isPlainObject(blueprint) || !isPlainObject(blueprint.symbolArtwork)) {
        return [];
    }
    return Object.values(blueprint.symbolArtwork).filter((reference): reference is string => typeof reference === "string");
}

function symbolArtwork(blueprint: unknown): Record<string, string> {
    if (!isPlainObject(blueprint) || !isPlainObject(blueprint.symbolArtwork)) return {};
    return Object.fromEntries(Object.entries(blueprint.symbolArtwork).filter((entry): entry is [string, string] => typeof entry[1] === "string" && isSafeSymbolArtworkReference(entry[1])));
}

function isSafeSymbolArtworkReference(reference: string): boolean {
    const normalized = reference.replace(/\\/g, "/");
    return normalized.startsWith(`${SYMBOL_ARTWORK_DIRECTORY}/`) && !normalized.split("/").includes("..");
}

// saveManaged()'s own directory-name policy -- the blueprint's own info.id when it's already a
// non-empty string (the same identifier GamePackageGenerator/build already treat as this game's own
// identity), falling back to the fixed literal "blueprint" for a draft that hasn't set one yet (a blank
// New-flow start, or a info.id GameBlueprintValidator would itself reject) rather than failing the
// save outright -- PokiePathResolver.resolveIndependentProjectDirectory's own "invalid-name" outcome is
// reserved for a name that's unsafe as a directory segment (contains a path separator, is "."/".."), not
// for "not yet a valid game id".
function deriveManagedBlueprintName(blueprint: unknown): string {
    if (isPlainObject(blueprint) && isPlainObject(blueprint.info) && typeof blueprint.info.id === "string") {
        const trimmedId = blueprint.info.id.trim();
        if (trimmedId.length > 0) {
            return trimmedId;
        }
    }
    return "blueprint";
}

// A brand-new guided session's first Save must never silently clobber a *different*, already-existing
// managed Blueprint Project that just happens to share its info.id -- two "New Design Game" sessions
// started from the same starter preset (or a hand-typed id collision) are exactly the case this guards.
// A numeric suffix would make the collision invisible in exports and audit evidence (two projects with
// the same Game id and different math), so this deliberately refuses the save and asks the author to
// choose a different Game id instead. Deliberately keyed off the target *file's* existence, not the
// directory's: a directory that already exists but has no blueprint.json yet (created for some other
// reason) is not a collision.
type ManagedDestination =
    | {readonly status: "valid"; readonly directory: string; readonly targetPath: string; readonly name: string}
    | {
          readonly status: "invalid-name" | "unavailable";
          readonly message: string;
          /** Set only for a Game-id collision whose Blueprint Studio can actually open. */
          readonly existingProjectPath?: string;
          /** The first free sibling Game id (for example starter-slot-2), when this was a collision. */
          readonly suggestedGameId?: string;
      };

// A Game-id collision is only useful if "Open existing project" can actually open the file. Older
// Studio versions wrote a different Blueprint shape under the same managed path; offering the open
// action for one of those led to a raw `ENOTDIR`/`package.json` failure instead of a recoverable
// choice. Validate the existing source before advertising the action, and keep the collision message
// honest when the old file is unusable.
function existingManagedBlueprintIsOpenable(
    targetPath: string,
    loadBlueprint: (filePath: string) => unknown,
    blueprintValidator: GameBlueprintValidating,
): boolean {
    try {
        const issues = blueprintValidator.validate(loadBlueprint(targetPath));
        return !issues.some((issue) => issue.severity === "error");
    } catch {
        return false;
    }
}

// Offered only when the requested managed Game id is already taken. The suggestion is a real,
// currently-unused managed destination, so accepting it cannot itself collide; the caller still has to
// change the design's own info.id (we never rewrite a deliberate id behind the author's back).
function suggestAvailableManagedGameId(pathResolver: PokiePathResolver, baseName: string): string | undefined {
    // A busy POKIE Projects folder can easily contain a long run of prior `starter-slot-N` trials
    // (the producer's own test runs). Do not give up after the first thousand and leave the author
    // with "choose an id" when a free sibling is still one number away.
    for (let suffix = 2; suffix <= 10_000; suffix++) {
        const candidate = `${baseName}-${suffix}`;
        const resolved = pathResolver.resolveIndependentProjectDirectory(candidate);
        if (resolved.status !== "valid") continue;
        // A directory that already exists is not a safe one-click suggestion, even if it has no
        // blueprint.json yet (an older/other project shape, a PAR workbook, or a half-created folder).
        // Suggesting it made the previous collision retry fail again with the very same id.
        if (!fs.existsSync(resolved.directory)) return candidate;
    }
    return undefined;
}

function resolveAvailableManagedDestination(
    pathResolver: PokiePathResolver,
    baseName: string,
    loadBlueprint: (filePath: string) => unknown,
    blueprintValidator: GameBlueprintValidating,
): ManagedDestination {
    const resolved = pathResolver.resolveIndependentProjectDirectory(baseName);
    if (resolved.status === "invalid-name") {
        return {status: "invalid-name", message: resolved.message};
    }
    if (resolved.status !== "valid") {
        return {status: "unavailable", message: resolved.message};
    }

    const targetPath = path.join(resolved.directory, "blueprint.json");
    if (fs.existsSync(targetPath)) {
        const openable = existingManagedBlueprintIsOpenable(targetPath, loadBlueprint, blueprintValidator);
        const suggestedGameId = suggestAvailableManagedGameId(pathResolver, baseName);
        return {
            status: "unavailable",
            message: openable
                ? `A POKIE project with Game id "${baseName}" already exists at "${targetPath}". Choose a different Game id, or open the existing project instead.`
                : `A game design with Game id "${baseName}" already exists at "${targetPath}", but it cannot be opened as a current POKIE project. Choose a different Game id, or move or repair the old file if you still need it.`,
            // The Project-open API resolves this authored source file itself. A bare project
            // directory is not a runtime package and would be rejected looking for package.json.
            ...(openable ? {existingProjectPath: targetPath} : {}),
            ...(suggestedGameId === undefined ? {} : {suggestedGameId}),
        };
    }
    return {status: "valid", directory: resolved.directory, targetPath, name: baseName};
}

// A Blueprint is the source of truth for a managed Blueprint Project.  Do not leave a partly-written
// JSON document behind if Studio is interrupted while saving it: write a sibling temporary file and
// rename it into place, which is atomic on the one filesystem that contains both paths.
function writeBlueprintAtomically(targetPath: string, blueprint: unknown): void {
    const temporaryPath = path.join(
        path.dirname(targetPath),
        `.${path.basename(targetPath)}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`,
    );
    try {
        fs.writeFileSync(temporaryPath, serializeGameBlueprint(blueprint), {flag: "wx"});
        fs.renameSync(temporaryPath, targetPath);
    } catch (error) {
        try {
            fs.unlinkSync(temporaryPath);
        } catch {
            // The temporary file either was never created or was already renamed.  The original error
            // remains the useful one for the caller.
        }
        throw error;
    }
}

function writeJsonAtomically(targetPath: string, value: unknown): void {
    const temporaryPath = path.join(
        path.dirname(targetPath),
        `.${path.basename(targetPath)}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`,
    );
    try {
        fs.writeFileSync(temporaryPath, `${JSON.stringify(value, null, 4)}\n`, {encoding: "utf8", flag: "wx"});
        fs.renameSync(temporaryPath, targetPath);
    } catch (error) {
        try {
            fs.unlinkSync(temporaryPath);
        } catch {
            // Keep the publication failure as the useful error.
        }
        throw error;
    }
}

// Drives GameBlueprintValidating/GamePackageGenerating/loadGameBlueprint/buildGameBuildInfo/
// ParSheetImporting/ParSheetExporting — the exact same services `pokie build`/`pokie par import`/
// `pokie par export` themselves use — directly, for the Blueprint Editor's /api/home/blueprints/*
// endpoints. No CLI command is ever spawned as a subprocess, and none of their logic is reimplemented;
// this only adds the plain-data DTO conversions (never a stack trace) and the path-containment/
// overwrite-confirmation rules a GUI editor needs on top. Mirrors StudioHomeService's own "pokieVersion
// first, everything else an overridable collaborator" constructor shape; takes the already-built
// StudioHomeService as a collaborator purely so a successful build can be remembered via its own
// rememberRecentProject() — see that method's own doc comment for why that's public.
export class StudioBlueprintService {
    private readonly pokieVersion: string;
    private readonly studioRoot: string;
    private readonly homeService: StudioHomeService;
    private readonly loadBlueprint: (filePath: string) => unknown;
    private readonly blueprintValidator: GameBlueprintValidating;
    private readonly gamePackageGenerator: GamePackageGenerating;
    private runtimePackageRoot: string | undefined;
    private readonly resolveReelStripGeneration: typeof resolveReelStripGeneration;
    private readonly parSheetImporter: ParSheetImporting;
    private readonly parSheetExporter: ParSheetExporting;
    private readonly randomBlueprintGenerator: RandomGameBlueprintGenerating;
    private readonly variantRandomBlueprintGenerator: RandomGameBlueprintGenerating;
    private readonly pathResolver: PokiePathResolver;
    private readonly stagedArtwork = new Map<string, string>();
    // A PAR Apply is a two-step UI interaction.  This in-memory index is only
    // a cache of the durable server record below; it is never an authority and
    // a restarted Studio process can reload the same record.
    private readonly preparedParImports = new Map<string, StudioParSheetConversionEvidence>();
    // A managed save chooses a fresh Blueprint path.  Retain the exact files
    // it copied until registration settles, so a failed registration removes
    // only this operation's artwork rather than a pre-existing assets folder.
    private readonly managedSaveArtifacts = new Map<string, {readonly artworkPaths: readonly string[]; readonly directoryCreated: boolean}>();
    private readonly planner = new FormatConversionPlanner();
    private readonly artifactRegistry: BuildOutputBuilderRegistry;

    constructor(
        pokieVersion: string,
        studioRoot: string,
        homeService: StudioHomeService,
        loadBlueprint: (filePath: string) => unknown = filePath => loadGameBlueprint(filePath, {preserveInvalidAuthoredContent: true}),
        blueprintValidator: GameBlueprintValidating = new GameBlueprintValidator(),
        gamePackageGenerator: GamePackageGenerating = new GamePackageGenerator(pokieVersion),
        // Overridable purely so previewReelStripGeneration's per-reel isolation (see its own doc
        // comment) can be exercised against an injected failure in tests, without needing to construct
        // a genuinely crash-inducing malformed config against the real (already very defensive)
        // ReelStripGenerator -- the real resolveReelStripGeneration is always what "pokie build" itself
        // (and this service, by default) actually runs.
        resolveReelStripGenerationFn: typeof resolveReelStripGeneration = resolveReelStripGeneration,
        // Same "pokie par import/export" services the ParCommand CLI verb itself uses -- see
        // importParSheet()/exportParSheet()'s own doc comments for what this service adds on top.
        parSheetImporter: ParSheetImporting = new ParSheetImporter(),
        parSheetExporter: ParSheetExporting = new ParSheetExporter(pokieVersion),
        // Same two RandomGameBlueprintGenerator instances CreateCommand/BuildCommand's own "random"
        // preset selector wires up -- see random()'s own doc comment for why the Blueprint Editor's
        // "Generate random" reuses these rather than constructing its own strategy.
        randomBlueprintGenerator: RandomGameBlueprintGenerating = new RandomGameBlueprintGenerator(),
        variantRandomBlueprintGenerator: RandomGameBlueprintGenerating = new RandomGameBlueprintGenerator(
            new SlotGameNameGenerator(),
            new RandomGameBlueprintVariantStrategy(),
        ),
        // Same PokiePathResolver "POKIE Projects" convention pokie create/StudioHomeService.
        // resolveDefaultProjectDirectory already use for a brand-new managed project's own default
        // destination -- see saveManaged()'s own doc comment for why the guided editor's "first Save"
        // reuses it rather than growing its own placement policy.
        pathResolver: PokiePathResolver = new PokiePathResolver(),
    ) {
        this.pokieVersion = pokieVersion;
        this.studioRoot = path.resolve(studioRoot);
        this.homeService = homeService;
        this.loadBlueprint = loadBlueprint;
        this.blueprintValidator = blueprintValidator;
        this.gamePackageGenerator = gamePackageGenerator;
        this.resolveReelStripGeneration = resolveReelStripGenerationFn;
        this.parSheetImporter = parSheetImporter;
        this.parSheetExporter = parSheetExporter;
        this.randomBlueprintGenerator = randomBlueprintGenerator;
        this.variantRandomBlueprintGenerator = variantRandomBlueprintGenerator;
        this.pathResolver = pathResolver;
        this.artifactRegistry = new BuildOutputBuilderRegistry(pokieVersion);
    }

    // Drives the Blueprint Editor's "Generate random" New-flow option via the exact same
    // RandomGameBlueprintGenerator "pokie build random"/"pokie create --random" already use (see this
    // class's own doc comment for "no business logic is duplicated") — never writes anything, purely
    // in-memory generation. "seed", when given, always reproduces the same blueprint for the same
    // preset/name (RandomGameBlueprintGenerator's own determinism contract); omitted, a fresh seed is
    // minted and echoed back in the result so "Randomize again" (a follow-up call with no seed) and an
    // exact-reproduction replay (a follow-up call with the returned seed) both work off the same DTO.
    public random(seed?: number, preset?: "default" | "variant", name?: string): StudioBlueprintRandomView {
        const resolvedPreset = preset ?? "default";
        const generator = resolvedPreset === "variant" ? this.variantRandomBlueprintGenerator : this.randomBlueprintGenerator;
        const {blueprint, seed: usedSeed, provenance} = generator.generate({seed, overrides: name ? {name} : undefined});
        return {status: "ok", blueprint, seed: usedSeed, preset: resolvedPreset, provenance};
    }

    public async validateAdvanced(blueprint: unknown, signal?: AbortSignal): Promise<StudioBlueprintAdvancedValidationView> {
        const advanced = await new AdvancedModelSourceValidator().validate({kind: "blueprint", model: blueprint}, {signal});
        const errors = advanced.issues.filter(issue => issue.severity === "error");
        const warnings = advanced.issues.filter(issue => issue.severity !== "error");
        if (advanced.structuralValid === null || advanced.status === "cancelled" || advanced.status === "failed") return {status: "inconclusive", errors, warnings, advanced};
        return advanced.structuralValid ? {status: "ok", warnings, advanced} : {status: "invalid", errors, warnings, advanced};
    }

    public validate(blueprint: unknown): StudioBlueprintValidationView {
        const issues = this.blueprintValidator.validate(blueprint);
        const errors = issues.filter((issue) => issue.severity === "error");
        const warnings = issues.filter((issue) => issue.severity !== "error");
        // A generated reel's shape can be valid while its counts, fixed positions, and constraints
        // cannot produce a strip together. The materialization boundary resolves those exact specs,
        // so make that feasibility part of Studio's save-time validation too: a guided Save must not
        // persist a model which only fails when its Project is reopened.
        if (errors.length === 0 && isPlainObject(blueprint) && blueprint.reelStripGeneration !== undefined) {
            try {
                const resolution = this.resolveReelStripGeneration(blueprint as GameBlueprint);
                if (!resolution.success) {
                    resolution.reels
                        .filter((reel) => !reel.success)
                        .forEach((reel) => {
                            const diagnostic = reel.diagnostics[reel.diagnostics.length - 1]?.violations[0]?.message;
                            errors.push({
                                code: "blueprint-reelstripgeneration-unsatisfiable",
                                severity: "error",
                                message: `"reelStripGeneration[${reel.reelIndex}]" cannot satisfy its current configuration${diagnostic === undefined ? "." : `: ${diagnostic}`}`,
                            });
                        });
                }
            } catch (error) {
                errors.push({
                    code: "blueprint-reelstripgeneration-unresolvable",
                    severity: "error",
                    message: `"reelStripGeneration" could not be resolved: ${error instanceof Error ? error.message : String(error)}`,
                });
            }
        }
        return errors.length > 0 ? {status: "invalid", errors, warnings} : {status: "ok", warnings};
    }

    public load(rawPath: string): StudioBlueprintLoadView {
        const resolved = path.resolve(process.cwd(), rawPath);
        if (isPathWithin(this.studioRoot, resolved)) {
            return {status: "load-error", error: outsideStudioRootMessage(rawPath)};
        }

        try {
            const blueprint = this.loadBlueprint(resolved);
            return {status: "ok", path: resolved, blueprint, blueprintHash: computeGameBlueprintHash(blueprint)};
        } catch (error) {
            return {status: "load-error", error: error instanceof Error ? error.message : String(error)};
        }
    }

    // The Studio boundary an already-open editor polls (see BlueprintEditorPage's own background
    // source-check) to cheaply detect a persisted Blueprint source changing *externally* — a hand edit,
    // another Studio tab, a CLI command, anything that isn't this same caller's own Load/Save round trip
    // — without that caller needing to keep re-fetching and diffing the full content itself. Reuses
    // load() as-is rather than a lighter-weight stat-only check: computeGameBlueprintHash is a pure,
    // cheap function of already-parsed JSON, so there is no meaningfully faster path than "read + parse
    // + hash" here, and reusing load() means every one of its safety checks (studioRoot containment,
    // missing file, malformed JSON) is inherited for free instead of re-implemented.
    public checkSource(rawPath: string, knownHash: string): StudioBlueprintCheckView {
        const loaded = this.load(rawPath);
        if (loaded.status === "load-error") {
            return loaded;
        }
        if (loaded.blueprintHash === knownHash) {
            return {status: "unchanged"};
        }
        return {status: "changed", blueprint: loaded.blueprint, blueprintHash: loaded.blueprintHash};
    }

    // A save from a loaded source carries that source's `expectedHash`. Before writing, compare it with
    // the current on-disk Blueprint: another tab or an external edit must never be overwritten merely
    // because this caller previously owned the path. The conflict deliberately includes both states so
    // the UI can reload, compare, or save the edit elsewhere. The legacy overwrite gate remains for a
    // fresh Save target that has no loaded-source snapshot.
    public save(rawPath: string, blueprint: unknown, overwrite: boolean, expectedHash?: string): StudioBlueprintSaveView {
        const variantErrors = isPlainObject(blueprint) ? validateBlueprintReelSequences(blueprint) : [];
        if (variantErrors.length) return {status: "error", error: variantErrors.join("; ")};
        const resolved = path.resolve(process.cwd(), rawPath);
        if (isPathWithin(this.studioRoot, resolved)) {
            return {status: "error", error: outsideStudioRootMessage(rawPath)};
        }

        try {
            if (fs.statSync(resolved).isDirectory()) {
                return {status: "error", error: `"${resolved}" is a folder, not a file. Choose a file name for the game design.`};
            }
        } catch (error) {
            // A missing destination is the ordinary new-save case. Other stat failures (a parent that is a file,
            // an overlong name, permissions) are caller input and must not surface as a raw Node error later.
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
                return {status: "error", error: describeDestinationFilesystemProblem(resolved, error) ?? (error instanceof Error ? error.message : String(error))};
            }
        }

        const editedHash = computeGameBlueprintHash(blueprint);
        if (fs.existsSync(resolved)) {
            let currentBlueprint: unknown;
            let currentHash: string | undefined;
            try {
                currentBlueprint = this.loadBlueprint(resolved);
                currentHash = computeGameBlueprintHash(currentBlueprint);
            } catch {
                if (expectedHash !== undefined) {
                    return {
                        status: "conflict",
                        reason: "stale",
                        path: resolved,
                        error: `"${resolved}" changed or can no longer be read since it was loaded. Reload it before saving.`,
                        editedBlueprint: blueprint,
                        editedHash,
                        expectedHash,
                        canSaveAs: true,
                    };
                }
                if (!overwrite) {
                    return {
                        status: "conflict",
                        reason: "existing",
                        path: resolved,
                        error: `"${resolved}" already exists. Resubmit with "overwrite": true to replace it.`,
                        editedBlueprint: blueprint,
                        editedHash,
                        canSaveAs: true,
                    };
                }
            }

            if (expectedHash !== undefined && currentHash !== expectedHash) {
                return {
                    status: "conflict",
                    reason: "stale",
                    path: resolved,
                    error: `"${resolved}" changed since it was loaded. Reload, compare, or save your edits to a new path.`,
                    currentBlueprint,
                    currentHash,
                    editedBlueprint: blueprint,
                    editedHash,
                    expectedHash,
                    canSaveAs: true,
                };
            }
            if (expectedHash === undefined && !overwrite) {
                return {
                    status: "conflict",
                    reason: "existing",
                    path: resolved,
                    error: `"${resolved}" already exists. Resubmit with "overwrite": true to replace it.`,
                    currentBlueprint,
                    currentHash,
                    editedBlueprint: blueprint,
                    editedHash,
                    canSaveAs: true,
                };
            }
        } else if (expectedHash !== undefined) {
            return {
                status: "conflict",
                reason: "stale",
                path: resolved,
                error: `"${resolved}" no longer exists at the version that was loaded. Reload or save your edits to a new path.`,
                editedBlueprint: blueprint,
                editedHash,
                expectedHash,
                canSaveAs: true,
            };
        }

        try {
            fs.mkdirSync(path.dirname(resolved), {recursive: true});
            // A source overwrite is the one destructive action on the producer's authored file. Keep
            // the immediately previous version next to it as `<file>.bak`; this is deliberately a
            // single, discoverable one-level undo, not a hidden revision database. A backup failure
            // must never turn a committed Save into a reported failure.
            const previousContents = fs.existsSync(resolved) ? fs.readFileSync(resolved) : undefined;
            this.materializeSymbolArtwork(resolved, blueprint);
            writeBlueprintAtomically(resolved, blueprint);
            if (previousContents !== undefined) {
                try {
                    fs.writeFileSync(`${resolved}.bak`, previousContents);
                } catch {
                    // Best-effort backup; the authored save itself already succeeded.
                }
            }
            // A model hash and an optimizer authored-byte revision are different identities.
            // Unsupported optimizer paths (for example aliases) must not turn a committed Save
            // into an error; the client then invalidates retained results conservatively.
            let sourceRevision: string | undefined;
            try {
                sourceRevision = projectRevision({type: "blueprint", rootPath: resolved});
            } catch {
                // The Blueprint write succeeded even when no optimizer identity is available.
            }
            return {status: "ok", path: resolved, blueprintHash: editedHash, sourceRevision};
        } catch (error) {
            return {status: "error", error: describeDestinationFilesystemProblem(resolved, error) ?? (error instanceof Error ? error.message : String(error))};
        }
    }

    // The guided Design Game editor's own "first Save" -- unlike save() above, the caller never picks a
    // path: this resolves one itself (the same platform "POKIE Projects/<name>" convention pokie create
    // and StudioHomeService.resolveDefaultProjectDirectory already use, via PokiePathResolver), creates
    // the directory if needed, and writes `blueprint.json` inside it. `<name>` starts from the blueprint's
    // own info.id when it's a non-empty string, falling back to "blueprint" otherwise -- never
    // caller-supplied, since the whole point is the editor never has to ask. Never overwrites an existing
    // managed blueprint.json it did not itself just create in this call -- see
    // resolveAvailableManagedDestination's own doc comment for why a Game id collision is reported back
    // with an actionable "choose a different Game id" message instead of creating a suffixed duplicate.
    // The caller
    // (StudioServer's own route handler) is expected to register the returned path in StudioProjectRegistry
    // on "ok" -- this method only ever writes the file, the same "one concern per service" split
    // StudioBlueprintService.build()/homeService.rememberRecentProject() already follow. Only ever called
    // for a session's first Save -- every Save after that reuses the exact path this returned via the
    // ordinary save() above, so a later collision-avoidance re-walk here never happens for the same
    // session (see BlueprintEditorPage.tsx's own handleGuidedSave).
    //
    // `sourceWorkbookPath`, when given, is the .xlsx workbook this blueprint was Applied from (see
    // ParSheetImportExportPanel/handleApplyImportedBlueprint's own doc comments) -- the guided editor's
    // own "first Save" right after a PAR sheet Apply, the moment a freshly imported workbook actually
    // becomes a real managed Blueprint Project. Never written into the blueprint file itself (the managed
    // Blueprint stays the one, unpolluted editable source -- see this method's own doc comment above for
    // why saveManaged never asks the caller for anything blueprint-shape-related beyond the blueprint
    // itself) -- only echoed back on "ok" so the caller can record it as this project's own provenance
    // (see StudioServer's own handleBlueprintSaveManaged, which forwards it to
    // StudioProjectRegistrationService.registerManaged). Omitted entirely for an ordinary "first Save" with
    // no PAR import behind it.
    public saveManaged(blueprint: unknown): StudioBlueprintSaveManagedView;
    public saveManaged(blueprint: unknown, sourceWorkbookPath: string, _conversionEvidence?: StudioParSheetConversionEvidence): Promise<StudioBlueprintSaveManagedView>;
    public saveManaged(blueprint: unknown, sourceWorkbookPath?: string, _conversionEvidence?: StudioParSheetConversionEvidence): StudioBlueprintSaveManagedView | Promise<StudioBlueprintSaveManagedView>;
    public saveManaged(blueprint: unknown, sourceWorkbookPath?: string, _conversionEvidence?: StudioParSheetConversionEvidence): StudioBlueprintSaveManagedView | Promise<StudioBlueprintSaveManagedView> {
        const variantErrors = isPlainObject(blueprint) ? validateBlueprintReelSequences(blueprint) : [];
        if (variantErrors.length) {
            const result: StudioBlueprintSaveManagedView = {status: "error", error: variantErrors.join("; ")};
            return sourceWorkbookPath === undefined ? result : Promise.resolve(result);
        }
        // PAR-backed first saves are a real artifact publication, not an
        // editor-local JSON write with copied diagnostics.  The async branch
        // below prepares and executes the same byte/destination-bound
        // Blueprint plan that the CLI uses.  Ordinary draft saves retain the
        // synchronous editor contract.
        if (sourceWorkbookPath !== undefined) return this.saveManagedParImport(blueprint, sourceWorkbookPath);
        return this.saveManagedDraft(blueprint);
    }

    /** @internal Split out so ordinary editor saves keep their synchronous contract. */
    public saveManagedDraft(blueprint: unknown): StudioBlueprintSaveManagedView {
        const baseName = deriveManagedBlueprintName(blueprint);
        const destination = resolveAvailableManagedDestination(this.pathResolver, baseName, this.loadBlueprint, this.blueprintValidator);
        if (destination.status === "invalid-name") {
            return {status: "invalid-name", error: destination.message};
        }
        if (destination.status !== "valid") {
            return {
                status: "unavailable",
                error: destination.message,
                ...(destination.existingProjectPath === undefined ? {} : {existingProjectPath: destination.existingProjectPath}),
                ...(destination.suggestedGameId === undefined ? {} : {suggestedGameId: destination.suggestedGameId}),
            };
        }

        const directoryCreated = !fs.existsSync(destination.directory);
        const artworkPaths: string[] = [];
        try {
            fs.mkdirSync(destination.directory, {recursive: true});
            artworkPaths.push(...this.materializeSymbolArtwork(destination.targetPath, blueprint));
            writeBlueprintAtomically(destination.targetPath, blueprint);
            this.managedSaveArtifacts.set(destination.targetPath, {artworkPaths, directoryCreated});
            return {
                status: "ok",
                path: destination.targetPath,
                name: destination.name,
                blueprintHash: computeGameBlueprintHash(blueprint),
            };
        } catch (error) {
            this.cleanupManagedSaveArtifacts(destination.targetPath, artworkPaths, directoryCreated);
            return {status: "error", error: error instanceof Error ? error.message : String(error)};
        }
    }

    /**
     * Publish a PAR Apply through the registry at the final managed path.
     * The persisted Apply record authorizes the workbook only after its byte
     * binding still matches; executePlan then independently binds that same
     * workbook and this newly allocated destination before either file is
     * published.  Browser evidence is intentionally not an input here.
     */
    /** @internal Shared registry publication used by the managed PAR save route. */
    public async saveManagedParImport(blueprint: unknown, sourceWorkbookPath: string): Promise<StudioBlueprintSaveManagedView> {
        const trusted = this.loadPreparedParImport(sourceWorkbookPath);
        if (trusted === undefined) {
            return {status: "error", error: "The PAR import preparation is unavailable or the workbook changed. Import the workbook again before saving."};
        }
        const baseName = deriveManagedBlueprintName(blueprint);
        const destination = resolveAvailableManagedDestination(this.pathResolver, baseName, this.loadBlueprint, this.blueprintValidator);
        if (destination.status === "invalid-name") return {status: "invalid-name", error: destination.message};
        if (destination.status !== "valid") {
            return {
                status: "unavailable",
                error: destination.message,
                ...(destination.existingProjectPath === undefined ? {} : {existingProjectPath: destination.existingProjectPath}),
                ...(destination.suggestedGameId === undefined ? {} : {suggestedGameId: destination.suggestedGameId}),
            };
        }

        const directoryCreated = !fs.existsSync(destination.directory);
        const artworkPaths: string[] = [];
        const source = {
            type: "parWorkbook" as const,
            rootPath: path.resolve(sourceWorkbookPath),
            capabilities: PROJECT_TYPE_CAPABILITIES.parWorkbook,
            provenance: "Studio PAR Apply workbook",
        };
        try {
            await fs.promises.mkdir(destination.directory, {recursive: true});
            const plan = await this.artifactRegistry.preparePlan(source, "blueprint", {destinationPath: destination.targetPath});
            if (plan.status !== "planned") throw new Error(plan.diagnostic?.message ?? "PAR import could not be prepared.");
            const publication = await this.artifactRegistry.executePlan(plan, source, destination.targetPath);
            const importedBlueprint = JSON.parse(await fs.promises.readFile(publication.outputPath, "utf8"));
            const publishedEvidence = JSON.parse(await fs.promises.readFile(publication.conversionEvidencePath!, "utf8")) as {
                provenance?: StudioParSheetConversionEvidence["provenance"];
                metaSheet?: StudioParSheetConversionEvidence["metaSheet"];
                facts?: StudioParSheetConversionEvidence["facts"];
                losslessEligible?: boolean;
                importedBlueprintHash?: string;
                provenanceHashMatches?: boolean;
            };
            // The editor may have made legitimate changes after Apply.  Keep
            // the server-authored PAR provenance, but never retain its
            // lossless claim once the exact imported model differs.
            artworkPaths.push(...this.materializeSymbolArtwork(destination.targetPath, blueprint));
            writeBlueprintAtomically(destination.targetPath, blueprint);
            writeJsonAtomically(publication.conversionEvidencePath!, {
                schemaVersion: 1,
                sourceWorkbook: source.rootPath,
                provenance: publishedEvidence.provenance ?? trusted.provenance,
                metaSheet: publishedEvidence.metaSheet ?? trusted.metaSheet,
                facts: publishedEvidence.facts ?? trusted.facts,
                losslessEligible: (publishedEvidence.losslessEligible ?? trusted.losslessEligible) &&
                    computeGameBlueprintHash(importedBlueprint) === computeGameBlueprintHash(blueprint),
                importedBlueprintHash: publishedEvidence.importedBlueprintHash ?? trusted.importedBlueprintHash,
                provenanceHashMatches: publishedEvidence.provenanceHashMatches ?? trusted.provenanceHashMatches,
            });
            this.managedSaveArtifacts.set(destination.targetPath, {artworkPaths, directoryCreated});
            return {
                status: "ok",
                path: destination.targetPath,
                name: destination.name,
                blueprintHash: computeGameBlueprintHash(blueprint),
                sourceWorkbookPath,
                conversionEvidencePath: publication.conversionEvidencePath,
            };
        } catch (error) {
            this.cleanupManagedSaveArtifacts(destination.targetPath, artworkPaths, directoryCreated);
            return {status: "error", error: error instanceof Error ? error.message : String(error)};
        }
    }

    // Called only by StudioServer when registering the just-created managed project fails.  This is
    // deliberately narrower than a general delete API: the path came from this saveManaged() call, so
    // rolling it back cannot remove a user-selected or pre-existing Blueprint.
    public discardManagedSave(targetPath: string): void {
        const allocated = this.managedSaveArtifacts.get(targetPath);
        this.managedSaveArtifacts.delete(targetPath);
        this.cleanupManagedSaveArtifacts(targetPath, allocated?.artworkPaths ?? [], allocated?.directoryCreated ?? false);
    }

    // Imports are deliberately staged outside the Blueprint: the document records only this stable,
    // project-relative reference.  The next save copies the staged PNG beside that document, so moving
    // the project keeps the artwork portable and no absolute picker path leaks into game data.
    public importSymbolArtwork(sourcePath: string): {status: "ok"; reference: string} | {status: "error"; error: string} {
        try {
            const source = path.resolve(sourcePath);
            const stat = fs.statSync(source);
            if (!stat.isFile()) {
                return {status: "error", error: "Selected artwork is not a file."};
            }
            if (stat.size > MAX_SYMBOL_ARTWORK_BYTES) {
                return {status: "error", error: `PNG artwork must be ${MAX_SYMBOL_ARTWORK_BYTES / (1024 * 1024)} MB or smaller.`};
            }
            const image = fs.readFileSync(source);
            if (path.extname(source).toLowerCase() !== ".png" || !image.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
                return {status: "error", error: "Selected artwork must be a valid PNG file."};
            }
            const safeName = path.basename(source, path.extname(source)).replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "symbol";
            const reference = `${SYMBOL_ARTWORK_DIRECTORY}/${safeName}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.png`;
            const staged = path.join(os.tmpdir(), "pokie-studio-symbol-artwork", path.basename(reference));
            fs.mkdirSync(path.dirname(staged), {recursive: true});
            fs.copyFileSync(source, staged);
            this.stagedArtwork.set(reference, staged);
            return {status: "ok", reference};
        } catch (error) {
            return {status: "error", error: error instanceof Error ? error.message : String(error)};
        }
    }

    public resolveSymbolArtwork(blueprintPath: string, reference: string): string | undefined {
        if (!isSafeSymbolArtworkReference(reference)) {
            return undefined;
        }
        const resolved = path.resolve(path.dirname(blueprintPath), reference);
        if (!isPathWithin(path.dirname(blueprintPath), resolved)) {
            return undefined;
        }
        try {
            const stat = fs.statSync(resolved);
            return stat.isFile() && stat.size <= MAX_SYMBOL_ARTWORK_BYTES && fs.readFileSync(resolved).subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)
                ? resolved
                : undefined;
        } catch {
            return undefined;
        }
    }

    // The image route exposes references only from the active Blueprint document, never a generally
    // browsable project asset directory.  A missing/unreadable source is deliberately represented by
    // an empty map so every Studio surface can retain its symbol-id fallback.
    public getSymbolArtwork(blueprintPath: string): Record<string, string> {
        const loaded = this.load(blueprintPath);
        return loaded.status === "ok" ? symbolArtwork(loaded.blueprint) : {};
    }

    public materializeSymbolArtwork(blueprintPath: string, blueprint: unknown): string[] {
        const materialized: string[] = [];
        for (const reference of symbolArtworkReferences(blueprint)) {
            if (!isSafeSymbolArtworkReference(reference)) {
                continue;
            }
            const staged = this.stagedArtwork.get(reference);
            if (staged === undefined || !fs.existsSync(staged)) {
                continue;
            }
            const destination = path.resolve(path.dirname(blueprintPath), reference);
            if (!isPathWithin(path.dirname(blueprintPath), destination)) {
                continue;
            }
            fs.mkdirSync(path.dirname(destination), {recursive: true});
            fs.copyFileSync(staged, destination);
            this.stagedArtwork.delete(reference);
            materialized.push(destination);
        }
        return materialized;
    }

    // Reads and maps a PAR sheet .xlsx workbook via ParSheetImporting (the exact same service "pokie par
    // import" itself uses) — every diagnostic here (unknown/missing sheets or columns, blank required
    // cells, provenance checks, the blueprint's own GameBlueprintValidator issues) comes straight from
    // ParSheetImportResult.issues, split by severity the same way validate() splits GameBlueprintValidator's
    // own issues; none of that mapping/validation logic is reimplemented here. Unlike load() (a JSON
    // blueprint file, parsed as-is), "ok" here never means the result is error-free — the PAR Sheet
    // Import/Export panel's own Diagnose & map step is what actually shows errors/warnings to the user,
    // exactly like previewReelStripGeneration()'s own "surfaced alongside, never instead of" contract.
    public async importParSheet(rawPath: string, signal?: AbortSignal): Promise<StudioParSheetImportView> {
        if (signal?.aborted) return {status: "load-error", error: "PAR import was cancelled before the workbook was read."};
        const resolved = path.resolve(process.cwd(), rawPath);
        if (isPathWithin(this.studioRoot, resolved)) {
            return {status: "load-error", error: outsideStudioRootMessage(rawPath)};
        }

        try {
            // The diagnostic preview retains the importer result (including a
            // malformed workbook's actionable mapping facts). A valid Apply
            // is then published through the same registry-owned Blueprint
            // contract as CLI, rather than treating Studio as a parallel
            // importer/writer authority.
            let result = await this.parSheetImporter.importFromFile(resolved);
            if (signal?.aborted) return {status: "load-error", error: "PAR import was cancelled after the workbook was read; no output was published."};
            const initialErrors = result.issues.filter((issue) => issue.severity === "error");
            if (initialErrors.length === 0 && this.parSheetImporter instanceof ParSheetImporter) {
                result = await this.prepareParApplyThroughRegistry(resolved);
                if (signal?.aborted) return {status: "load-error", error: "PAR import was cancelled after its safe publication boundary."};
            }
            // The registry preparation above is authoritative for the durable
            // conversion record, so partition its final diagnostics rather
            // than retaining a stale pre-publication classification.
            const errors = result.issues.filter((issue) => issue.severity === "error");
            const warnings = result.issues.filter((issue) => issue.severity === "warning");
            const information = result.issues.filter((issue) => issue.severity === "info");
            const conversionEvidence: StudioParSheetConversionEvidence = {...(result.conversionEvidence ?? {
                metaSheet: undefined,
                facts: result.issues.map((issue) => ({kind: "diagnostic" as const, code: issue.code, message: issue.message, ...(issue.details === undefined ? {} : {details: issue.details})})),
                losslessEligible: false,
                importedBlueprintHash: computeGameBlueprintHash(result.blueprint),
                provenanceHashMatches: false,
            }), ...(result.provenance === undefined ? {} : {provenance: result.provenance})};
            this.storePreparedParImport(resolved, conversionEvidence);
            return {
                status: "ok",
                path: resolved,
                blueprint: result.blueprint,
                provenance: result.provenance,
                conversionEvidence,
                errors,
                warnings,
                information,
            };
        } catch (error) {
            return {status: "load-error", error: error instanceof Error ? error.message : String(error)};
        }
    }

    // Writes a PAR sheet .xlsx workbook via ParSheetExporting (the exact same service "pokie par export"
    // itself uses). A conflict is reported, never a write: no request flag can replace an explicit output.
    // The prepared operation runs the shared registry destination check before exportToFile can allocate a
    // workbook. Every validation/export diagnostic in the "ok"/"invalid" result comes straight from
    // exportToFile's own returned issues (which already includes
    // running the exact same GameBlueprintValidator every other Studio DTO uses, plus PAR export's own
    // reel-source checks) — none of that is reimplemented or re-derived here.
    public async exportParSheet(blueprint: unknown, rawOutPath: string, _overwrite: boolean, sourcePath?: string, signal?: AbortSignal): Promise<StudioParSheetExportView> {
        // The Studio request still accepts this legacy confirmation field, but
        // prepared artifact publication never overwrites an explicit output.
        // Keeping it in the request shape avoids a protocol break while
        // ensuring it cannot bypass the registry's destination policy.
        const resolved = path.resolve(process.cwd(), rawOutPath);
        if (isPathWithin(this.studioRoot, resolved)) {
            return {status: "error", error: outsideStudioRootMessage(rawOutPath)};
        }
        try {
            if (fs.statSync(resolved).isDirectory()) {
                return {status: "error", error: `"${resolved}" is a folder, not a file. Choose a workbook file name for the PAR export.`};
            }
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
                return {status: "error", error: describeDestinationFilesystemProblem(resolved, error) ?? (error instanceof Error ? error.message : String(error))};
            }
        }
        const source = this.blueprintSourceIdentity(blueprint, sourcePath);
        const plan = this.planner.planIdentity(source, "parWorkbook", {destinationPath: resolved});
        if (plan.status !== "planned") {
            return {status: "error", error: plan.diagnostic?.message ?? "PAR export is unavailable."};
        }
        let terminalFailure: unknown;
        let publication: ParSheetFilePublication | undefined;
        const rollback = () => rollbackArtifactPublication({publishedFileOwnership: publication === undefined ? [] : [publication]});
        try {
            const execution = await this.planner.executeConversionPlan(plan, {
                currentSource: () => this.blueprintSourceIdentity(blueprint, sourcePath),
                currentDestination: () => resolved,
                // Use the same source-alias and occupied-output boundary as
                // BuildOutputBuilderRegistry.  It intentionally runs inside the
                // prepared operation, after source/destination rebinding and
                // before the writer can allocate a workbook.
                assertDestinationAvailable: () =>
                    assertPreparedOutputDestinationAvailable(source.canonicalLocation, resolved, "file"),
                // The format writer validates its generated-reel details as
                // it publishes, but the stable Blueprint validation belongs
                // in the operation's read phase so destination policy is
                // always checked before a workbook writer is invoked.
                read: () => this.validate(blueprint),
                // ParSheetExporter owns additional generated-reel preflight
                // diagnostics that GameBlueprintValidator deliberately does
                // not duplicate.  It is atomic and returns those failures
                // without creating a workbook, so let that format boundary
                // run after planner destination checks even for a draft that
                // is already structurally invalid.
                canPublish: () => true,
                // PAR export performs its own atomic publication. The
                // operation owns its ordering and terminal boundary; the
                // shared policy has already ruled out a borrowed target.
                publish: () => this.parSheetExporter.exportToFile(blueprint, resolved, sourcePath, {signal, includeMath: true, losslessEligible: this.parDraftLosslessEligible(blueprint, sourcePath), onPublication: owned => {
                    publication = owned;
                }}),
                rollback,
                cleanup: ({error}) => error === undefined ? undefined : rollback(),
                signal,
                onTerminalFailure: (error) => {
                    terminalFailure = error;
                },
            });
            if (!execution.published) {
                const validation = execution.read;
                return validation.status === "invalid"
                    ? {status: "invalid", errors: validation.errors, warnings: validation.warnings}
                    : {status: "error", error: "The prepared PAR export did not produce a publication."};
            }
            const issues = execution.publication!;
            const errors = issues.filter((issue) => issue.severity === "error");
            if (errors.length > 0) {
                return {status: "invalid", errors, warnings: issues.filter((issue) => issue.severity !== "error")};
            }
            return {status: "ok", path: resolved, warnings: issues};
        } catch (error) {
            const message = terminalFailure ?? error;
            const rendered = message instanceof Error ? message.message : String(message);
            return message instanceof BuildConflictError
                ? {status: "conflict", path: resolved, error: rendered}
                : {status: "error", error: describeDestinationFilesystemProblem(resolved, message) ?? rendered};
        }
    }

    // Never writes anything — same technique as StudioHomeService.previewBuild()/BuildCommand's own
    // --dry-run: validate, then compute the same blueprintHash/expected-files preview
    // buildGameBuildInfo() already produces, purely in memory.
    public previewBuild(blueprint: unknown, outDir?: string, sourcePath?: string): StudioBuildPreviewView {
        const validated = this.validate(blueprint);
        if (validated.status === "invalid") {
            return validated;
        }

        const b = blueprint as GameBlueprint;
        const buildInfo = buildGameBuildInfo(b, this.pokieVersion, sourcePath);
        return {
            status: "ok",
            warnings: validated.warnings,
            info: b.info,
            reels: b.reels,
            rows: b.rows,
            symbolsCount: b.symbols.length,
            blueprintHash: buildInfo.blueprintHash,
            expectedFiles: buildInfo.files ?? [],
            ...previewBuildDestination(b.info.id, process.cwd(), outDir, sourcePath, this.studioRoot),
        };
    }

    // Runs the same generation/analysis pipeline "pokie build" itself would (resolveReelStripGeneration
    // for every "generated" reel, ReelStripAnalyzer for the resulting symbol counts/distances of every
    // reel, literal or generated) purely in memory, for the Reel Strip Modeler's live preview -- never
    // writes anything, and never reimplements ReelStripGenerator's own constraint-satisfaction logic.
    //
    // Deliberately never blocks the whole preview on validate()'s errors -- a blueprint-level problem
    // unrelated to reelStripGeneration (a broken paytable, an invalid availableBets, ...) shouldn't hide
    // every other, perfectly resolvable reel's result; `errors`/`warnings` are surfaced *alongside*
    // `reels`, not instead of them. A reelStripGeneration entry that isn't even a well-formed object
    // (realistic for a hand-edited JSON blueprint) is simply left out of `reels` rather than crashing
    // the request.
    //
    // Every "generated" reel is resolved via its own, isolated resolveReelStripGeneration() call --
    // a single-entry reelStripGeneration array containing just that reel's own spec -- rather than one
    // shared call over the whole array. Generation is already fully independent per reel (own
    // seed/rng), so this produces identical results either way, but it also means a malformed or
    // pathological config in ONE generated reel (however badly it fails, even a thrown exception) can
    // never affect any OTHER reel's own result -- a shared call would otherwise let one reel's crash
    // wipe out every other generated reel's summary too. A "generated" reel that can't satisfy its own
    // constraints is reported inline (success: false, with ReelStripGenerator's own
    // diagnostics/violations) rather than failing the whole preview.
    public previewReelStripGeneration(blueprint: unknown): StudioReelStripGenerationView {
        const validated = this.validate(blueprint);
        const errors = validated.status === "invalid" ? validated.errors : [];
        const warnings = validated.warnings;

        if (!isPlainObject(blueprint)) {
            return {status: "ok", errors, warnings, reels: []};
        }

        if (Array.isArray(blueprint.reelSequences) && errors.length === 0) {
            const definitions = (blueprint as GameBlueprint).reelSequences!;
            return {status: "ok", errors, warnings,
                weightedReels: definitions.flatMap((definition, reelIndex) => definition.type === "weighted" ? [{reelIndex, variants: definition.variants.map(variant => ({...variant, symbols: [...variant.symbols]}))}] : []),
                reels: definitions.flatMap((definition, reelIndex) => definition.type === "exact" ? [{reelIndex, type: "literal" as const, strip: [...definition.symbols], analysis: ReelStripAnalyzer.analyze(new ReelStrip(definition.symbols))}] : [])};
        }
        const rawSpecs: unknown[] = Array.isArray(blueprint.reelStripGeneration) ? blueprint.reelStripGeneration : [];
        if (rawSpecs.length === 0) {
            return {status: "ok", errors, warnings, reels: []};
        }

        const reels: StudioReelStripGenerationReelView[] = [];
        rawSpecs.forEach((rawSpec, reelIndex) => {
            if (!isPlainObject(rawSpec)) {
                return;
            }

            if (rawSpec.type === "literal") {
                const strip = rawSpec.strip;
                if (!Array.isArray(strip) || strip.length === 0 || !strip.every((s): s is string => typeof s === "string")) {
                    return;
                }
                reels.push({reelIndex, type: "literal", strip, analysis: ReelStripAnalyzer.analyze(new ReelStrip(strip))});
                return;
            }

            let summary: ReelStripGenerationSummary | undefined;
            try {
                const resolution = this.resolveReelStripGeneration({...blueprint, reelStripGeneration: [rawSpec]} as GameBlueprint);
                summary = (resolution.success ? resolution.reelStripGeneration?.reels : resolution.reels)?.[0];
            } catch {
                summary = undefined;
            }

            if (summary === undefined || !summary.success || summary.strip === undefined) {
                reels.push({
                    reelIndex,
                    type: "generated",
                    seed: typeof rawSpec.seed === "number" ? rawSpec.seed : (summary?.seed ?? 0),
                    success: false,
                    attemptsUsed: summary?.attemptsUsed ?? 0,
                    diagnostics: summary?.diagnostics ?? [],
                });
                return;
            }

            reels.push({
                reelIndex,
                type: "generated",
                seed: summary.seed,
                success: true,
                attemptsUsed: summary.attemptsUsed,
                diagnostics: summary.diagnostics,
                strip: summary.strip,
                analysis: ReelStripAnalyzer.analyze(new ReelStrip(summary.strip)),
            });
        });

        return {status: "ok", errors, warnings, reels};
    }

    // The guided Design Game editor's own live "Game Model" preview -- runs the exact same
    // buildGameModelProjection() the opened-Blueprint-project branch of GET /api/project/gameModel calls
    // (see buildProjectGameModel.ts), directly against whatever blueprint value the editor currently
    // holds, so Design Game/saved Blueprint/the Project Workspace's own Game Model tab all ever compute a
    // game model exactly one way. Never writes anything, and — unlike validate()/previewBuild() — never
    // blocks on GameBlueprintValidator's own errors first: an in-progress draft is exactly when a live
    // preview is most useful, so this tolerates a structurally incomplete draft (a required field
    // temporarily missing mid-edit). The shared projection marks malformed mechanics "invalid" while
    // retaining unrelated sections; other structural failures fall back to "unavailable" instead of
    // throwing back to the caller. `sharedWeightsSampleSeed` re-rolls a "symbolWeights"/"default"
    // blueprint's own dynamic inspection sample (see BuildGameModelReelsOptions) -- undefined keeps the
    // default, reproducible one.
    public previewGameModel(blueprint: unknown, sharedWeightsSampleSeed?: number): GameModelProjection {
        try {
            return buildGameModelProjection(blueprint as GameBlueprint, undefined, {sharedWeightsSampleSeed});
        } catch (error) {
            return buildGameModelProjection(undefined, {
                reason: `This draft can't be projected into a game model yet: ${error instanceof Error ? error.message : String(error)}`,
            });
        }
    }

    // Design Game's exact math preview: runs one complete in-memory enumeration against the current
    // draft, never saving a project or writing an Outcome Library. Kept separate from
    // previewGameModel() (which is synchronous and structural) because exact analysis is the expensive
    // "show me the math" action and gets its own explicit request from the editor.
    public async previewMath(blueprint: unknown, signal?: AbortSignal, onProgress?: (processedRawIndex: bigint, progressTotal: bigint) => void): Promise<StudioBlueprintMathPreviewView> {
        const result = await analyzeBlueprintMath(blueprint, {
            pokieVersion: this.pokieVersion,
            maxOutcomes: DEFAULT_BLUEPRINT_MATH_OUTCOME_CAP,
            ...(signal === undefined ? {} : {signal}),
            ...(onProgress === undefined ? {} : {onProgress}),
        });
        if (result.status === "unavailable") {
            return {
                status: "unavailable",
                message: result.reason,
                ...(result.outcomeSpaceSize === undefined ? {} : {outcomeSpaceSize: result.outcomeSpaceSize.toString()}),
            };
        }
        return {
            status: "ok",
            outcomeCount: result.outcomeCount,
            totalWeight: result.totalWeight,
            stake: result.stake,
            analysis: result.analysis,
            featureBreakdown: result.featureBreakdown,
            freeGamesRtp: result.freeGamesRtp,
            generatedAt: result.generatedAt,
            maxOutcomes: DEFAULT_BLUEPRINT_MATH_OUTCOME_CAP,
            ...(result.note === undefined ? {} : {note: result.note}),
        };
    }

    public withRuntimePackageRoot(runtimePackageRoot: string): this {
        this.runtimePackageRoot = path.resolve(runtimePackageRoot);
        return this;
    }

    public async build(blueprint: unknown, outDir?: string, sourcePath?: string, signal?: AbortSignal): Promise<StudioBuildResult> {
        const runtimePackageRoot = this.runtimePackageRoot;
        const validated = this.validate(blueprint);
        if (validated.status === "invalid") {
            return validated;
        }

        let destination: string;
        try {
            destination = resolveGamePackageDestination((blueprint as GameBlueprint).info.id, process.cwd(), outDir);
        } catch (error) {
            return {status: "error", error: error instanceof Error ? error.message : String(error)};
        }
        try {
            assertPreparedOutputDestinationAvailable(this.studioRoot, destination, "directory");
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            return {status: "error", error: (/source itself|inside source/).test(message)
                ? `"${destination}" resolves inside POKIE Studio's own internal directory. Choose a separate output directory.` : message};
        }
        const destinationExisted = fs.existsSync(destination);
        const source = this.blueprintSourceIdentity(blueprint, sourcePath);
        const plan = this.planner.planIdentity(source, "tsPackage", {destinationPath: destination});
        if (plan.status !== "planned") {
            return {status: "error", error: plan.diagnostic?.message ?? "Package build is unavailable."};
        }
        let terminalFailure: unknown;
        try {
            const execution = await this.planner.executeConversionPlan(plan, {
                currentSource: () => this.blueprintSourceIdentity(blueprint, sourcePath),
                currentDestination: () => destination,
                // Do not let an empty source alias or an occupied output
                // reach GamePackageGenerator.  This is the registry's exact
                // prepared publication policy, including realpath-based
                // source/self/descendant checks for symlink aliases.
                assertDestinationAvailable: () =>
                    assertPreparedOutputDestinationAvailable(source.canonicalLocation, destination, "directory"),
                // validate() above has established the immutable draft's
                // structural read result.  Keep the actual generator in the
                // publication phase so the prepared operation applies its
                // destination and cancellation checks before it can allocate
                // the package directory.
                read: () => blueprint as GameBlueprint,
                canPublish: () => true,
                publish: () => this.gamePackageGenerator.generate(blueprint as GameBlueprint, process.cwd(), outDir, undefined, {signal, runtimePackageRoot}),
                register: (generated) => this.homeService.rememberRecentProject(generated.projectRoot, generated.info.name),
                // Ownership starts after generation returns. Rollback releases
                // that publication while retaining caller-owned directories.
                rollback: async (generated) => {
                    // Remove only published files. A borrowed empty directory stays;
                    // unrelated content introduced after publication makes cleanup
                    // fail observably rather than being recursively deleted.
                    const directories = new Set<string>();
                    for (const file of generated.createdFiles) {
                        await fs.promises.rm(path.join(generated.projectRoot, file), {force: true});
                        let directory = path.dirname(file);
                        while (directory !== ".") {
                            directories.add(directory);
                            directory = path.dirname(directory);
                        }
                    }
                    for (const directory of [...directories].sort((left, right) => right.length - left.length)) {
                        await fs.promises.rmdir(path.join(generated.projectRoot, directory));
                    }
                    if (!destinationExisted) await fs.promises.rmdir(generated.projectRoot);
                },
                cleanup: () => undefined,
                signal,
                onTerminalFailure: (error) => {
                    terminalFailure = error;
                },
            });
            if (!execution.published) return {status: "error", error: "The prepared package build did not produce a publication."};
            const generated = execution.publication!;
            return {
                status: "ok",
                projectRoot: generated.projectRoot,
                info: generated.info,
                createdFiles: generated.createdFiles,
                buildInfo: buildGameBuildInfo(blueprint as GameBlueprint, this.pokieVersion, sourcePath, undefined, generated.createdFiles),
                warnings: validated.warnings,
            };
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            const cause = terminalFailure instanceof Error ? terminalFailure.message : String(terminalFailure);
            return {status: "error", error: terminalFailure !== undefined && terminalFailure !== error
                ? `${cause} Cleanup/rollback failed: ${message}` : message};
        }
    }

    private blueprintSourceIdentity(blueprint: unknown, sourcePath?: string) {
        return {
            kind: "blueprint" as const,
            ...(sourcePath === undefined ? {} : {canonicalLocation: path.resolve(process.cwd(), sourcePath)}),
            recognitionProvenance: "Studio Blueprint editor draft",
            capabilities: [BLUEPRINT_BUILD_CAPABILITY],
            configurationProvenance: {configurationHash: computeGameBlueprintHash(blueprint)},
        };
    }

    private async prepareParApplyThroughRegistry(sourceWorkbookPath: string): Promise<Awaited<ReturnType<ParSheetImporting["importFromFile"]>>> {
        const temporaryDirectory = path.join(this.studioRoot, "prepared-par-imports");
        const temporaryBlueprint = path.join(temporaryDirectory, `.apply-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.blueprint.json`);
        const source = {
            type: "parWorkbook" as const,
            rootPath: sourceWorkbookPath,
            capabilities: PROJECT_TYPE_CAPABILITIES.parWorkbook,
            provenance: "Studio PAR Apply workbook",
        };
        fs.mkdirSync(temporaryDirectory, {recursive: true});
        const plan = await this.artifactRegistry.preparePlan(source, "blueprint", {destinationPath: temporaryBlueprint});
        if (plan.status !== "planned") throw new Error(plan.diagnostic?.message ?? "PAR import could not be prepared.");
        let result;
        try {
            result = await this.artifactRegistry.executePlan(plan, source, temporaryBlueprint);
            const evidence = JSON.parse(await fs.promises.readFile(result.conversionEvidencePath!, "utf8")) as {
                provenance?: StudioParSheetConversionEvidence["provenance"];
                metaSheet?: StudioParSheetConversionEvidence["metaSheet"];
                facts?: StudioParSheetConversionEvidence["facts"];
                losslessEligible?: boolean;
                importedBlueprintHash?: string;
                provenanceHashMatches?: boolean;
                issues?: Awaited<ReturnType<ParSheetImporting["importFromFile"]>>["issues"];
            };
            return {
                blueprint: JSON.parse(await fs.promises.readFile(result.outputPath, "utf8")),
                provenance: evidence.provenance,
                issues: evidence.issues ?? [],
                conversionEvidence: {
                    metaSheet: evidence.metaSheet,
                    facts: evidence.facts ?? [],
                    losslessEligible: evidence.losslessEligible ?? false,
                    importedBlueprintHash: evidence.importedBlueprintHash ?? "",
                    provenanceHashMatches: evidence.provenanceHashMatches ?? false,
                },
            };
        } finally {
            await Promise.all([
                fs.promises.rm(temporaryBlueprint, {force: true}),
                fs.promises.rm(`${temporaryBlueprint}.conversion-evidence.json`, {force: true}),
            ]);
        }
    }

    private parDraftLosslessEligible(blueprint: unknown, sourcePath?: string): boolean | undefined {
        if (sourcePath === undefined || path.extname(sourcePath).toLowerCase() !== ".xlsx") return undefined;
        // The browser supplies a draft and source path, never authority to erase
        // the workbook's losses. Reuse the byte-bound, restart-safe import record.
        try {
            const trusted = this.loadPreparedParImport(sourcePath);
            return trusted?.losslessEligible === true && trusted.importedBlueprintHash === computeBlueprintHash(blueprint as GameBlueprint);
        } catch {
            return false;
        }
    }

    private preparedParImportPath(sourceWorkbookPath: string): string {
        // Do not use the workbook's basename as an identifier: two distinct
        // workbooks with the same name must never share trust state.
        const binding = computeBuildInputHash([path.resolve(sourceWorkbookPath)]).replace(/^sha256:/, "");
        return path.join(this.studioRoot, "prepared-par-imports", `${binding}.json`);
    }

    private storePreparedParImport(sourceWorkbookPath: string, evidence: StudioParSheetConversionEvidence): void {
        const resolved = path.resolve(sourceWorkbookPath);
        const recordPath = this.preparedParImportPath(resolved);
        fs.mkdirSync(path.dirname(recordPath), {recursive: true});
        writeJsonAtomically(recordPath, {
            schemaVersion: 1,
            sourceWorkbookPath: resolved,
            sourceBindingHash: computeBuildInputHash([resolved]),
            conversionEvidence: evidence,
        });
        this.preparedParImports.set(resolved, evidence);
    }

    private loadPreparedParImport(sourceWorkbookPath: string): StudioParSheetConversionEvidence | undefined {
        const resolved = path.resolve(sourceWorkbookPath);
        const cached = this.preparedParImports.get(resolved);
        const binding = computeBuildInputHash([resolved]);
        if (cached !== undefined) {
            // The durable file below is still read on a restart, but keeping a
            // cache avoids parsing it for the normal Apply -> Save path.
            try {
                const record = JSON.parse(fs.readFileSync(this.preparedParImportPath(resolved), "utf8")) as {sourceBindingHash?: unknown};
                if (record.sourceBindingHash === binding) return cached;
            } catch {
                return undefined;
            }
        }
        try {
            const record = JSON.parse(fs.readFileSync(this.preparedParImportPath(resolved), "utf8")) as {
                sourceWorkbookPath?: unknown;
                sourceBindingHash?: unknown;
                conversionEvidence?: StudioParSheetConversionEvidence;
            };
            if (record.sourceWorkbookPath !== resolved || record.sourceBindingHash !== binding || record.conversionEvidence === undefined) return undefined;
            this.preparedParImports.set(resolved, record.conversionEvidence);
            return record.conversionEvidence;
        } catch {
            return undefined;
        }
    }

    private cleanupManagedSaveArtifacts(targetPath: string, artworkPaths: readonly string[], directoryCreated: boolean): void {
        try {
            fs.rmSync(targetPath, {force: true});
            fs.rmSync(`${targetPath}.conversion-evidence.json`, {force: true});
            for (const artworkPath of artworkPaths) {
                fs.rmSync(artworkPath, {force: true});
                this.removeEmptyArtworkParents(path.dirname(artworkPath), path.dirname(targetPath));
            }
            if (directoryCreated) {
                fs.rmSync(path.dirname(targetPath), {recursive: true, force: true});
            }
        } catch {
            // Rollback is best effort. The caller still reports registration
            // failure rather than presenting an orphan as a saved project.
        }
    }

    private removeEmptyArtworkParents(candidate: string, stopAt: string): void {
        let current = candidate;
        while (isPathWithin(stopAt, current) && current !== stopAt) {
            try {
                fs.rmdirSync(current);
                current = path.dirname(current);
            } catch {
                return;
            }
        }
    }
}
