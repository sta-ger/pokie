import {recognizesNativeStakeTuningManifest} from "../optimization/internal/NativeStakeTuningManifest.js";
import fs from "fs";
import path from "path";
import {BlueprintProjectTargetAdapter} from "./BlueprintProjectTargetAdapter.js";
import {OutcomeLibraryProjectTargetAdapter} from "./OutcomeLibraryProjectTargetAdapter.js";
import {ParWorkbookProjectTargetAdapter} from "./ParWorkbookProjectTargetAdapter.js";
import type {PokieProject} from "./PokieProject.js";
import {PROJECT_TYPE_CAPABILITIES, NATIVE_STAKE_PROJECT_CAPABILITIES, wasmProjectCapabilities} from "./ProjectCapabilities.js";
import {OUTCOME_LIBRARY_GENERATE_CAPABILITY, STAKE_ADAPTER_EXPORT_CAPABILITY} from "./ProjectCapability.js";
import {ProjectTargetAmbiguousError} from "./ProjectTargetAmbiguousError.js";
import type {ProjectResolving} from "./ProjectResolving.js";
import type {ProjectTargetTypeAdapter} from "./ProjectTargetTypeAdapter.js";
import {ProjectTargetUnsupportedError} from "./ProjectTargetUnsupportedError.js";
import {ProjectTargetMalformedError} from "./ProjectTargetMalformedError.js";
import {StakeAdapterProjectTargetAdapter} from "./StakeAdapterProjectTargetAdapter.js";
import {TsPackageProjectTargetAdapter} from "./TsPackageProjectTargetAdapter.js";
import {WasmProjectTargetAdapter, wasmComponentInfoCompanionPath} from "./WasmProjectTargetAdapter.js";
import {computeGameBlueprintHash} from "../generated/computeGameBlueprintHash.js";
import {loadGameBlueprint} from "../generated/loadGameBlueprint.js";
import {OutcomeLibraryFolderReader} from "../weightedoutcome/folder/OutcomeLibraryFolderReader.js";
import {loadPokieGame, releasePokieGame} from "../gamepackage/loadPokieGame.js";
import {readPokiePackageConfig} from "../gamepackage/readPokiePackageConfig.js";
import {computeBuildInputHash, computeProjectInputBindingHash, type OutputConfigurationOrigin} from "./FormatConversionPlanner.js";
import {recognizeParWorkbookFile} from "./internal/looksLikeParWorkbookFile.js";
import {describeWasmSidecarFailure} from "./WasmProductContract.js";

// The one file extension resolve() explicitly rejects rather than silently reporting undefined for — see its
// ProjectTargetUnsupportedError usage below.
const WASM_FILE_EXTENSION = ".wasm";

// The default, fixed set of per-ProjectType adapters ProjectTargetResolver registers when constructed without
// an explicit list — one per resolvable ProjectType, including "wasm" via WasmProjectTargetAdapter. That
// adapter only ever recognizes a ".wasm" file paired with a sidecar PokieWasmComponentInfo it can validate
// and confirm contract-compatible (see its own doc comment and docs/wasm-compatibility-boundary.md) — an
// ordinary ".wasm" file with no such sidecar is simply not recognized by it, the same as before this adapter
// existed. But unlike a genuinely unrelated unrecognized path, resolve() still special-cases that one
// extension below to throw ProjectTargetUnsupportedError instead of quietly returning `undefined` when no
// adapter recognized it, so a caller pointing POKIE at a bare ".wasm" file learns *why* it was rejected rather
// than mistaking it for "not a POKIE target at all".
// Raw `pokie generate --out` output is a weighted-outcome JSON library, not a project bundle: it has
// no package.json, index.json, or model descriptor for a project adapter to recognize. Resolving it
// silently as "nothing" made `sim` fall through to a confusing `p.json/package.json` ENOTDIR, so this
// narrow prefix probe gives every command the same actionable explanation without parsing a possibly
// huge outcomes array.
async function looksLikeRawWeightedOutcomeJson(filePath: string): Promise<boolean> {
    if (!["", ".json"].includes(path.extname(filePath).toLowerCase())) return false;
    let handle: fs.promises.FileHandle | undefined;
    try {
        handle = await fs.promises.open(filePath, "r");
        const buffer = Buffer.alloc(8192);
        const {bytesRead} = await handle.read(buffer, 0, buffer.length, 0);
        const prefix = buffer.subarray(0, bytesRead).toString("utf8");
        return (/"schemaVersion"\s*:\s*1\b/).test(prefix) && (/"libraryId"\s*:/).test(prefix) && (/"outcomes"\s*:/).test(prefix);
    } catch {
        return false;
    } finally {
        await handle?.close();
    }
}

const DEFAULT_PROJECT_TARGET_ADAPTERS: readonly ProjectTargetTypeAdapter[] = [
    new TsPackageProjectTargetAdapter(),
    new StakeAdapterProjectTargetAdapter(),
    new OutcomeLibraryProjectTargetAdapter(),
    new BlueprintProjectTargetAdapter(),
    new ParWorkbookProjectTargetAdapter(),
    new WasmProjectTargetAdapter(),
];

type ProjectTargetMatch = {readonly adapter: ProjectTargetTypeAdapter; readonly provenance: string};

// Runtime capability probing is the one part of package recognition that used to load and snapshot the
// whole executable graph. Every resolver instance (Studio creates several) paid that cost again for the
// same unchanged package. Key on the package manifest + declared entry identity, and share the probe
// across resolvers; a rebuild that changes the entry gets a new key, while a dependency-only change is
// picked up by restarting the host (the same lifetime the isolated runtime snapshot has).
const PACKAGE_CAPABILITY_CACHE_LIMIT = 100;
const packageCapabilityCache = new Map<string, Promise<readonly string[]>>();
const failedPackageCapabilityKeys = new Set<string>();
// The full DTO is also immutable for unchanged manifest/entry bytes. Cache the provenance-free form
// (the one every Studio validation/Play path requests) so a second resolver does not repeat the
// capability probe or re-read the package manifest at all.
const tsPackageResolutionCache = new Map<string, PokieProject>();

function fileFingerprint(filePath: string): string {
    try {
        const stats = fs.statSync(filePath);
        return `${stats.dev}:${stats.ino}:${stats.size}:${stats.mtimeMs}:${stats.ctimeMs}`;
    } catch {
        return "missing";
    }
}

function packageCapabilityKey(rootPath: string): string {
    let entry = "dist/index.js";
    try {
        entry = readPokiePackageConfig(rootPath).entry;
    } catch {
        // The ordinary resolver/loader path will report a missing entry; the fallback only keys the
        // cache and keeps repeated failures from re-probing the same bytes.
    }
    return [
        path.resolve(rootPath),
        fileFingerprint(path.join(rootPath, "package.json")),
        entry,
        fileFingerprint(path.resolve(rootPath, entry)),
    ].join("|");
}

// The concrete ProjectResolving: resolves a single given path by checking it against every registered
// per-type adapter matching its own file/directory kind, and stamping the one adapter that recognizes it (see
// PokieProject's own "capabilities"/"provenance" fields) — the only format-detection entry point migrated
// POKIE operations should use, rather than each command/service re-deriving its own "what kind of thing is
// this path" answer (see ProjectResolving's own doc comment). Deliberately resolves exactly `targetPath` — it
// does not walk up looking for an ancestor project root the way findPokieProjectRoot does; that remains
// findPokieProjectRoot's own, narrower job, layered on top of this resolver rather than duplicated into it.
//
// Registration order is fixed (see DEFAULT_PROJECT_TARGET_ADAPTERS) but doesn't affect which type a target
// resolves to: every adapter matching a target's own kind (file/directory) is checked, deterministically, and
// resolution depends only on how many of them recognize the target — zero (undefined), exactly one (that
// type), or more than one (ProjectTargetAmbiguousError; see that class's own doc comment). Two adapters can
// only collide in the first place if the underlying on-disk shapes themselves genuinely overlap — a real
// recognition conflict, not a matter of which adapter happened to run first. An adapter's own recognize() can
// also throw ProjectTargetMalformedError when a target's manifest already signals intent to be that adapter's
// type but fails a deeper read (see that class's own doc comment) — recognizeAll() below lets that propagate
// rather than swallowing it the way an ordinary non-match is swallowed.
export class ProjectTargetResolver implements ProjectResolving {
    private readonly directoryAdapters: readonly ProjectTargetTypeAdapter[];
    private readonly fileAdapters: readonly ProjectTargetTypeAdapter[];

    constructor(adapters: readonly ProjectTargetTypeAdapter[] = DEFAULT_PROJECT_TARGET_ADAPTERS) {
        const seenTypes = new Set<string>();
        for (const adapter of adapters) {
            if (seenTypes.has(adapter.type)) {
                throw new Error(`ProjectTargetResolver was given more than one adapter for project type "${adapter.type}".`);
            }
            seenTypes.add(adapter.type);
        }

        this.directoryAdapters = adapters.filter((adapter) => adapter.targetKind === "directory");
        this.fileAdapters = adapters.filter((adapter) => adapter.targetKind === "file");
    }

    public async resolve(targetPath: string, options?: {readConfigurationProvenance?: boolean}): Promise<PokieProject | undefined> {
        const resolvedPath = path.resolve(targetPath);

        let stat: fs.Stats;
        try {
            stat = await fs.promises.stat(resolvedPath);
        } catch (error) {
            if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
                return undefined;
            }
            throw error;
        }

        let candidateAdapters: readonly ProjectTargetTypeAdapter[] = [];
        if (stat.isDirectory()) {
            candidateAdapters = this.directoryAdapters;
        } else if (stat.isFile()) {
            candidateAdapters = this.fileAdapters;
        }
        const matches = await this.recognizeAll(candidateAdapters, resolvedPath);

        if (matches.length === 0) {
            if (stat.isFile() && await looksLikeRawWeightedOutcomeJson(resolvedPath)) {
                throw new ProjectTargetUnsupportedError(
                    `"${resolvedPath}" is a raw weighted-outcome JSON library, not a POKIE project. ` +
                        'Use "pokie outcomelibrary build <config.json> --out <dir>" to bundle it, or ' +
                        '"pokie build <packageRoot> --target outcomeLibrary --out <dir>" to generate an inspectable Outcome Library. ' +
                        "Raw --out JSON from \"pokie generate\" is an API/batch artifact.",
                );
            }
            if (stat.isFile() && path.extname(resolvedPath).toLowerCase() === ".xlsx") {
                const parRecognition = await recognizeParWorkbookFile(resolvedPath);
                if (parRecognition.status === "unreadable") {
                    throw new ProjectTargetMalformedError(
                        `PAR workbook recognition could not read ${JSON.stringify(resolvedPath)} as an XLSX workbook.`,
                        {
                            targetType: "parWorkbook",
                            stage: "PAR workbook recognition",
                            recovery: "Restore a readable PAR workbook with the required Info (or legacy Manifest), Symbols, and Paytable sheets, then retry.",
                        },
                    );
                }
                if (parRecognition.status === "incomplete") {
                    throw new ProjectTargetMalformedError(
                        `PAR workbook recognition found ${JSON.stringify(resolvedPath)} but it is missing required sheet${parRecognition.missingSheets.length === 1 ? "" : "s"}: ${parRecognition.missingSheets.map((sheet) => JSON.stringify(sheet)).join(", ")}.`,
                        {
                            targetType: "parWorkbook",
                            stage: "PAR workbook recognition",
                            recovery: "Restore the missing required PAR sheets, then retry.",
                        },
                    );
                }
            }
            if (stat.isFile() && path.extname(resolvedPath).toLowerCase() === WASM_FILE_EXTENSION) {
                throw new ProjectTargetUnsupportedError(
                    describeWasmSidecarFailure(resolvedPath, wasmComponentInfoCompanionPath(resolvedPath), "missing"),
                    {targetType: "wasm"},
                );
            }
            return undefined;
        }
        if (matches.length > 1) {
            const matchedTypes = matches.map((match) => match.adapter.type).join(", ");
            throw new ProjectTargetAmbiguousError(
                `"${resolvedPath}" matches more than one project type (${matchedTypes}); refusing to guess which one it is.`,
            );
        }

        const [{adapter, provenance}] = matches;
        const cacheKey = adapter.type === "tsPackage" && options?.readConfigurationProvenance === false ? packageCapabilityKey(resolvedPath) : undefined;
        if (cacheKey !== undefined) {
            const cached = tsPackageResolutionCache.get(cacheKey);
            // Return a fresh DTO shell so a caller mutating its own project object cannot poison the
            // cache; the capability list itself is the same read-only constant every caller already got.
            if (cached !== undefined) return {...cached};
        }
        // Definition readers must not invoke arbitrary getConfigHash implementations during recognition.
        const configurationProvenance = options?.readConfigurationProvenance === false ? undefined : await this.configurationProvenance(adapter.type, resolvedPath);
        const project = {
            type: adapter.type,
            rootPath: resolvedPath,
            capabilities: await this.capabilitiesFor(adapter.type, resolvedPath),
            provenance,
        } as PokieProject;
        if (cacheKey !== undefined && configurationProvenance === undefined && !failedPackageCapabilityKeys.has(cacheKey)) {
            tsPackageResolutionCache.set(cacheKey, project);
            if (tsPackageResolutionCache.size > PACKAGE_CAPABILITY_CACHE_LIMIT) {
                const oldest = tsPackageResolutionCache.keys().next().value;
                if (oldest !== undefined) tsPackageResolutionCache.delete(oldest);
            }
        }
        // Keep the established enumerable project DTO stable for older command consumers while making
        // verified configuration facts available to the planner. Public planner/API payloads explicitly
        // project this field, so it is never accidentally lost at the conversion boundary.
        if (configurationProvenance !== undefined) {
            Reflect.defineProperty(project, "configurationProvenance", {value: configurationProvenance, enumerable: false});
        }
        return project;
    }

    private async capabilitiesFor(type: PokieProject["type"], rootPath: string) {
        if (type === "stakeAdapter" && recognizesNativeStakeTuningManifest(rootPath)) return NATIVE_STAKE_PROJECT_CAPABILITIES;
        if (type === "tsPackage") {
            // A package without createExactEnumerationSession has no paid-spin outcome space to
            // enumerate, so it cannot honestly advertise either downstream paid-grid conversion.
            // Probe the loaded game once per unchanged manifest/entry and share it across resolvers;
            // a failed load retains the full capability set for the package validator to diagnose with
            // its own entry-module error.
            const key = packageCapabilityKey(rootPath);
            const cached = packageCapabilityCache.get(key);
            if (cached !== undefined) return cached;

            const probing = (async (): Promise<readonly string[]> => {
                let game: Awaited<ReturnType<typeof loadPokieGame>> | undefined;
                try {
                    game = await loadPokieGame(rootPath);
                    if (typeof game.createExactEnumerationSession === "function") return PROJECT_TYPE_CAPABILITIES.tsPackage;
                } catch {
                    // Do not pin a failed probe: installing a dependency can make an unchanged
                    // manifest/entry loadable later.
                    packageCapabilityCache.delete(key);
                    failedPackageCapabilityKeys.add(key);
                    return PROJECT_TYPE_CAPABILITIES.tsPackage;
                } finally {
                    if (game !== undefined) await releasePokieGame(game);
                }
                failedPackageCapabilityKeys.delete(key);
                return PROJECT_TYPE_CAPABILITIES.tsPackage.filter(
                    (capability) => capability !== OUTCOME_LIBRARY_GENERATE_CAPABILITY && capability !== STAKE_ADAPTER_EXPORT_CAPABILITY,
                );
            })();
            packageCapabilityCache.set(key, probing);
            if (packageCapabilityCache.size > PACKAGE_CAPABILITY_CACHE_LIMIT) {
                const oldest = packageCapabilityCache.keys().next().value;
                if (oldest !== undefined) packageCapabilityCache.delete(oldest);
            }
            return probing;
        }
        if (type !== "wasm") return PROJECT_TYPE_CAPABILITIES[type];
        const raw = await fs.promises.readFile(wasmComponentInfoCompanionPath(rootPath), "utf-8");
        return wasmProjectCapabilities(JSON.parse(raw) as Parameters<typeof wasmProjectCapabilities>[0]);
    }

    private async recognizeAll(
        adapters: readonly ProjectTargetTypeAdapter[],
        resolvedPath: string,
    ): Promise<readonly ProjectTargetMatch[]> {
        const results = await Promise.all(
            adapters.map(async (adapter): Promise<ProjectTargetMatch | undefined> => {
                const provenance = await adapter.recognize(resolvedPath);
                return provenance === undefined ? undefined : {adapter, provenance};
            }),
        );
        return results.filter((match): match is ProjectTargetMatch => match !== undefined);
    }

    // Recognition proves an on-disk shape; this second, read-only extraction records the immutable facts
    // a conversion planner needs for reuse decisions.  A malformed optional provenance payload never makes a
    // project unrecognizable, but it also never becomes evidence that a generated output is reusable.
    private async configurationProvenance(type: PokieProject["type"], rootPath: string): Promise<OutputConfigurationOrigin | undefined> {
        try {
            if (type === "blueprint") {
                const blueprint = loadGameBlueprint(rootPath) as {info: {id: string; version: string}};
                return {
                    configurationHash: computeGameBlueprintHash(blueprint as never),
                    inputBindingHash: computeProjectInputBindingHash({type, rootPath}),
                    gameId: blueprint.info.id,
                    gameVersion: blueprint.info.version,
                    gameIdentity: `${blueprint.info.id}@${blueprint.info.version}`,
                };
            }
            if (type === "outcomeLibrary") {
                const manifest = await new OutcomeLibraryFolderReader().readIndex(rootPath);
                return {
                    configurationHash: manifest.configHash,
                    inputBindingHash: computeBuildInputHash([rootPath]),
                    pokieVersion: manifest.recordPokieVersion,
                    gameId: manifest.game.id,
                    gameVersion: manifest.game.version,
                    gameIdentity: `${manifest.game.id}@${manifest.game.version}`,
                };
            }
            if (type === "tsPackage") {
                const game = await loadPokieGame(rootPath);
                try {
                    const manifest = game.getInfo();
                    const configurationHash = game.getConfigHash?.();
                    return {
                        ...(configurationHash === undefined ? {} : {configurationHash}),
                        inputBindingHash: computeProjectInputBindingHash({type, rootPath}),
                        gameId: manifest.id,
                        gameVersion: manifest.version,
                        gameIdentity: `${manifest.id}@${manifest.version}`,
                    };
                } finally {
                    await releasePokieGame(game);
                }
            }
            if (type === "stakeAdapter") return {inputBindingHash: computeProjectInputBindingHash({type, rootPath})};
            if (type === "parWorkbook") {
                const inputBindingHash = computeBuildInputHash([rootPath]);
                return {configurationHash: inputBindingHash, inputBindingHash};
            }
        } catch {
            // The type adapter has already supplied the authoritative recognition outcome. Missing or
            // malformed optional provenance must fail closed for reuse, not turn into invented metadata.
        }
        return undefined;
    }
}
