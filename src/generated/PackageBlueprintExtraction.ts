import {appendModelFieldPath} from "./internal/modelFieldPath.js";
import {detachPackageModelData} from "./internal/detachPackageModelData.js";
export {detachPackageModelData} from "./internal/detachPackageModelData.js";
import {validateMathDefinitionMaxWinPolicy} from "../diff/validateMathDefinitionMaxWinPolicy.js";
import {isPromise} from "util/types";
import type {ValidationIssueSeverity} from "../validation/ValidationIssueSeverity.js";
import type {PokieGame} from "../gamepackage/PokieGame.js";
import {loadPokieGameRuntime} from "../gamepackage/loadPokieGame.js";
import {computeGameBlueprintHash} from "./computeGameBlueprintHash.js";
import {GAME_BLUEPRINT_SCHEMA_VERSION, type GameBlueprint} from "./GameBlueprint.js";
import {GameBlueprintValidator} from "./GameBlueprintValidator.js";
import {PACKAGE_MODEL_DESCRIPTOR_VERSION} from "./PackageModelDescriptor.js";

export type PackageExtractionDiagnostic = {path: string; code: string; message: string; severity?: ValidationIssueSeverity};
export type PackageExtractionField = {
    /** Dotted/numeric paths retain their spelling; literal property names use JSON-string brackets. */
    path: string;
    status: "exact" | "inferred" | "defaulted" | "unsupported";
    authority: string;
};
export interface PackageBlueprintExtractionResult {
    schemaVersion: 1;
    status: "complete" | "partial" | "unsupported" | "malformed" | "cancelled";
    source: {
        kind: "generated" | "custom" | "legacy";
        location?: string;
        descriptorVersion?: number;
        blueprintSchemaVersion?: number;
        gameId?: string;
        gameVersion?: string;
    };
    /** Partial known data is inspectable, never eligible for automatic generation. */
    model?: Partial<GameBlueprint>;
    /** Present only when converting the declaration would preserve its policy. */
    blueprint?: GameBlueprint;
    conversionDiagnostics?: PackageExtractionDiagnostic[];
    blueprintHash?: string;
    fields: PackageExtractionField[];
    diagnostics: PackageExtractionDiagnostic[];
    comparisonLimits: string[];
    maxWinPolicy?: import("../diff/MathDefinitionDiff.js").MathDefinitionMaxWinPolicy;
}
export interface PackageBlueprintExtracting {
    extract(source: string | PokieGame, options?: {signal?: AbortSignal}): Promise<PackageBlueprintExtractionResult>;
}

const LIMITS = [
    "Descriptor fidelity preserves declared representable data; it does not prove that custom executable code obeys that declaration.",
    "Effective reel distributions are preserved; discarded authoring-time generation instructions are not recovered.",
    "Finite seeded comparisons cover only the exercised traces and cannot prove arbitrary TypeScript losslessness.",
];
const OPTIONAL_DEFAULTS: Record<string, string> = {
    wilds: "generated runtime: no wild symbols",
    scatters: "generated runtime: no scatter symbols",
    paylines: "generated runtime: horizontal evaluated rows",
    availableBets: "VideoSlotConfig default stakes",
    winModel: "generated runtime: lines",
    maxWin: "generated runtime: no authored payout cap",
    mechanics: "generated runtime: no features",
    betModes: "generated runtime: no modes",
    screenGeometry: "VideoSlotConfig: visible/evaluated grid equals reels x rows",
};

/** One executable read boundary. Path inputs own a loader snapshot; supplied games remain caller-owned.
 * No session is created or advanced, so opaque legacy mechanics remain explicitly unavailable.
 */
export class PackageBlueprintExtraction implements PackageBlueprintExtracting {
    public async extract(
        input: string | PokieGame,
        options?: {signal?: AbortSignal},
    ): Promise<PackageBlueprintExtractionResult> {
        const result: PackageBlueprintExtractionResult = {
            schemaVersion: 1,
            status: "unsupported",
            source: {kind: "legacy", ...(typeof input === "string" ? {location: input} : {})},
            fields: [],
            diagnostics: [],
            comparisonLimits: [...LIMITS],
        };
        let release: (() => Promise<void>) | undefined;
        const cancelled = (): boolean => {
            if (!options?.signal?.aborted) return false;
            result.status = "cancelled";
            result.diagnostics.push({
                path: "$",
                code: "extraction-cancelled",
                message: "Package extraction was cancelled.",
            });
            return true;
        };
        try {
            if (cancelled()) return result;
            const loaded = typeof input === "string" ? await loadPokieGameRuntime(input, undefined, {detachInfoData: detachPackageModelData}) : undefined;
            release = loaded?.release;
            if (cancelled()) return result;
            const game = loaded?.game ?? (input as PokieGame);
            const info = detachPackageModelData(game.getInfo()) as GameBlueprint["info"];
            if (
                new GameBlueprintValidator()
                    .validate({info})
                    .some((issue) => issue.severity === "error" && issue.code.startsWith("blueprint-info"))
            ) throw new Error("Malformed game info");
            if (cancelled()) return result;
            if (
                [info.description, info.author].some(
                    (value) => value !== undefined && typeof value !== "string",
                )
            ) throw new Error("Game info optional metadata must be strings");
            result.source.gameId = info.id;
            result.source.gameVersion = info.version;
            if (!game.getModelDescriptor) {
                result.model = {info};
                this.recordFields(info, "info", "getInfo", result.fields);
                if (game.getSessionCommandCapabilities) {
                    const capabilities = detachPackageModelData(game.getSessionCommandCapabilities()) as {
                        bets: number[];
                    };
                    if (
                        Array.isArray(capabilities.bets) &&
                        capabilities.bets.every((bet) => typeof bet === "number" && Number.isFinite(bet) && bet > 0)
                    ) {
                        result.model.availableBets = capabilities.bets;
                        this.recordFields(
                            capabilities.bets,
                            "availableBets",
                            "getSessionCommandCapabilities",
                            result.fields,
                        );
                    } else throw new Error("getSessionCommandCapabilities.bets: expected positive numeric stakes");
                }
                if (game.getBetModes) {
                    const modes = detachPackageModelData(game.getBetModes());
                    if (!Array.isArray(modes) || modes.some(mode => !mode || typeof mode !== "object" || typeof mode.id !== "string" ||
                        (mode.label !== undefined && typeof mode.label !== "string") ||
                        (mode.isDefault !== undefined && typeof mode.isDefault !== "boolean") ||
                        [mode.costMultiplier, mode.targetRtp].some(value => value !== undefined && (typeof value !== "number" || !Number.isFinite(value) || value <= 0)))) throw new Error("getBetModes: malformed public mode declarations");
                    result.model.betModes = modes as GameBlueprint["betModes"];
                    this.recordBetModeOmissions(result.model.betModes, result.fields);
                    this.recordFields(
                        result.model.betModes,
                        "betModes",
                        "getBetModes: declarations only, executable semantics unknown",
                        result.fields,
                    );
                }
                for (const field of [
                    "reels",
                    "rows",
                    "symbols",
                    "paytable",
                    "reelSequences",
                    "mechanics",
                    "winModel",
                    "paylines",
                ]) {
                    result.fields.push({
                        path: field,
                        status: "unsupported",
                        authority: "No public effective-model descriptor",
                    });
                }
                if (cancelled()) return result;
                result.status = "partial";
                result.diagnostics.push({
                    path: "$",
                    code: "legacy-model-unavailable",
                    message:
                        "Game info and declared command data are available. Runtime getters cannot establish authored missing/zero payouts, custom calculators, wild restrictions or feature equivalence. Supply a versioned public effective-model descriptor.",
                });
                return result;
            }
            // Only native Promises belong to the asynchronous descriptor contract.
            // Detach synchronous data before any await can read its `then` property.
            let descriptorData: unknown = game.getModelDescriptor();
            if (isPromise(descriptorData)) descriptorData = await descriptorData;
            const descriptor = detachPackageModelData(descriptorData) as Record<string, unknown>;
            if (cancelled()) return result;
            for (const key of Object.keys(descriptor)) if (
                !["descriptorVersion", "blueprintSchemaVersion", "sourceKind", "model", "unsupported", "maxWinPolicy"].includes(key)
            ) throw new Error(`Descriptor field ${key} is outside version 1`);
            result.source = {
                ...result.source,
                ...(descriptor.sourceKind === "generated" || descriptor.sourceKind === "custom"
                    ? {kind: descriptor.sourceKind}
                    : {}),
                ...(typeof descriptor.descriptorVersion === "number"
                    ? {descriptorVersion: descriptor.descriptorVersion}
                    : {}),
                ...(typeof descriptor.blueprintSchemaVersion === "number"
                    ? {blueprintSchemaVersion: descriptor.blueprintSchemaVersion}
                    : {}),
            };
            if (
                descriptor.descriptorVersion !== PACKAGE_MODEL_DESCRIPTOR_VERSION ||
                descriptor.blueprintSchemaVersion !== GAME_BLUEPRINT_SCHEMA_VERSION
            ) {
                Reflect.set(result, "status", "malformed");
                result.diagnostics.push({
                    path: "descriptorVersion",
                    code: "incompatible-model-version",
                    message:
                        "Supported descriptorVersion and blueprintSchemaVersion are both 1; game info version is independent.",
                });
                return result;
            }
            if (descriptor.sourceKind !== "generated" && descriptor.sourceKind !== "custom") throw new Error("sourceKind: expected generated or custom");
            if (typeof descriptor.model !== "object" || descriptor.model === null || Array.isArray(descriptor.model)) throw new Error("model: expected an object");
            result.source = {
                ...result.source,
                kind: descriptor.sourceKind,
                descriptorVersion: 1,
                blueprintSchemaVersion: 1,
            };
            if (descriptor.maxWinPolicy !== undefined) result.maxWinPolicy = validateMathDefinitionMaxWinPolicy(descriptor.maxWinPolicy);
            const model = descriptor.model as Partial<GameBlueprint>;
            if (
                (model.reels ?? 0) > 1000 ||
                (model.rows ?? 0) > 10000 ||
                (model.reels ?? 0) * (model.rows ?? 0) > 1000000
            ) throw new Error("Model geometry exceeds extraction limits");
            if (hasOwn(model, "info")) {
                const manifestErrors = new GameBlueprintValidator().validate({info: model.info})
                    .filter(issue => issue.severity === "error" && issue.code.startsWith("blueprint-info"));
                if (manifestErrors.length > 0) throw new Error(`info: ${manifestErrors.map(issue => issue.message).join("; ")}`);
                if (computeGameBlueprintHash({info: model.info} as GameBlueprint) !==
                    computeGameBlueprintHash({info} as GameBlueprint)) throw new Error("info: descriptor differs from getInfo identity/data");
            }
            model.info = info;
            result.model = model;
            this.recordFields(model, "", "public model descriptor", result.fields);
            for (const field of result.fields) if (field.path === "info" || field.path.startsWith("info.")) field.authority = "getInfo";
            const known = new Set([
                "info",
                "reels",
                "rows",
                "screenGeometry",
                "symbols",
                "wilds",
                "scatters",
                "paylines",
                "paytable",
                "reelStrips",
                "reelSequences",
                "availableBets",
                "winModel",
                "maxWin",
                "mechanics",
                "betModes",
            ]);
            for (const key of Object.keys(model)) if (!known.has(key)) result.diagnostics.push({
                path: appendModelFieldPath("", key),
                code: "unsupported-model-field",
                message: "This field is outside the effective Blueprint model contract.",
            });
            const unsupportedPaths = new Map<string, string>();
            const checkKeys = (value: unknown, field: string, allowed: string[]): void => {
                if (value && typeof value === "object" && !Array.isArray(value)) for (const key of Object.keys(value)) {
                    if (!allowed.includes(key)) {
                        const path = appendModelFieldPath(field, key);
                        // The validator's legacy unknown-key path is lossy. Retain the actual key
                        // from this source-aware inspection, without treating it as nested authority.
                        unsupportedPaths.set(`${field}.${key}`, path);
                        result.diagnostics.push({
                            path,
                            code: "unsupported-model-field",
                            message: "Custom model behavior is outside the Blueprint representation.",
                        });
                    }
                }
            };
            checkKeys(model.info, "info", ["id", "name", "version", "description", "author"]);
            checkKeys(model.winModel, "winModel", ["type", "minimumClusterSize"]);
            checkKeys(model.maxWin, "maxWin", ["value", "unit"]);
            checkKeys(model.mechanics, "mechanics", ["freeGames", "lockAndSpin", "jackpot", "modifiers", "cascade", "respins", "collection", "weightedBonus"]);
            checkKeys(model.mechanics?.cascade, "mechanics.cascade", ["maxCascades"]);
            checkKeys(model.mechanics?.respins, "mechanics.respins", ["trigger", "grant", "retrigger", "maxRespins"]);
            checkKeys(model.mechanics?.respins?.trigger, "mechanics.respins.trigger", ["symbolId", "minimumCount"]);
            checkKeys(model.mechanics?.collection, "mechanics.collection", ["symbolId", "contribution", "threshold", "cap", "reset", "payout"]);
            checkKeys(model.mechanics?.lockAndSpin, "mechanics.lockAndSpin", ["minimumCount", "initialRespins", "retriggerPolicy", "symbolEffects", "payout"]);
            checkKeys(model.mechanics?.lockAndSpin?.payout, "mechanics.lockAndSpin.payout", ["type", "amountsAreBetMultiples"]);
            checkKeys(model.mechanics?.jackpot, "mechanics.jackpot", ["pool", "contribution", "trigger", "award"]);
            checkKeys(model.mechanics?.jackpot?.pool, "mechanics.jackpot.pool", ["id", "type", "amount", "seedValue"]);
            checkKeys(model.mechanics?.jackpot?.contribution, "mechanics.jackpot.contribution", ["type", "percentage"]);
            checkKeys(model.mechanics?.jackpot?.trigger, "mechanics.jackpot.trigger", ["type", "symbolId", "minimumCount"]);
            checkKeys(model.screenGeometry, "screenGeometry", ["generated", "visible", "evaluated", "paylineSpace"]);
            checkKeys(model.screenGeometry?.generated, "screenGeometry.generated", ["reels", "rows"]);
            checkKeys(model.screenGeometry?.visible, "screenGeometry.visible", ["rowOffset", "rows"]);
            checkKeys(model.screenGeometry?.evaluated, "screenGeometry.evaluated", ["rowOffset", "rows"]);
            if (Array.isArray(model.betModes)) model.betModes.forEach((mode, index) =>
                checkKeys(mode, `betModes.${index}`, [
                    "id",
                    "label",
                    "costMultiplier",
                    "runtimeType",
                    "isDefault",
                    "forcedFreeGames",
                    "targetRtp",
                ]),
            );
            checkKeys(model.mechanics?.freeGames, "mechanics.freeGames", ["scatterSymbol", "awardsByCount", "retriggerPolicy", "maxFreeGames"]);
            if (descriptor.unsupported !== undefined) {
                if (!Array.isArray(descriptor.unsupported)) throw new Error("unsupported: expected diagnostic array");
                for (const boundary of descriptor.unsupported as PackageExtractionDiagnostic[]) {
                    if (
                        !boundary ||
                        typeof boundary.path !== "string" ||
                        typeof boundary.code !== "string" ||
                        typeof boundary.message !== "string"
                    ) throw new Error("unsupported: malformed diagnostic");
                    if (Object.keys(boundary).some((key) => !["path", "code", "message"].includes(key))) throw new Error("unsupported: unexpected diagnostic metadata");
                    result.diagnostics.push({
                        path: boundary.path,
                        code: boundary.code,
                        message: boundary.message,
                        severity: "error",
                    });
                }
            }
            // Absence is recorded separately, never padded into authored tables/grants.
            for (const [field, authority] of Object.entries(OPTIONAL_DEFAULTS)) if (!hasOwn(model, field)) result.fields.push({path: field, status: "defaulted", authority});
            const omitted = (field: string, authority: string): void => {
                result.fields.push({path: field, status: "defaulted", authority});
            };
            for (const field of ["description", "author"]) if (!hasOwn(info, field)) omitted(`info.${field}`, "info: optional metadata absent");
            if (!model.winModel) omitted("winModel.type", "generated runtime: lines");
            if (!model.mechanics?.freeGames) omitted("mechanics.freeGames", "generated runtime: no free-game feature");
            if (!model.screenGeometry) for (const field of [
                "generated.reels",
                "generated.rows",
                "visible.rowOffset",
                "visible.rows",
                "evaluated.rowOffset",
                "evaluated.rows",
                "paylineSpace",
            ]) omitted(`screenGeometry.${field}`, "VideoSlotConfig default geometry");
            this.recordBetModeOmissions(model.betModes, result.fields);
            if (model.winModel?.type === "clusters" && model.winModel.minimumClusterSize === undefined) result.fields.push({
                path: "winModel.minimumClusterSize",
                status: "defaulted",
                authority: "ClusterWinCalculator: 5",
            });
            if (!model.reelStrips && !model.reelSequences) result.diagnostics.push({
                path: "reelSequences",
                code: "effective-reels-unavailable",
                message:
                        "Extraction requires the effective complete reel distribution; generation instructions or selected variants cannot replace it.",
            });
            if (model.symbols && model.paytable && Number.isInteger(model.reels) && Number.isInteger(model.rows)) {
                const maximum = Math.min(
                    10000,
                    model.winModel?.type === "clusters" || model.scatters?.length
                        ? model.reels! * model.rows!
                        : model.reels!,
                );
                if (maximum * model.symbols.length > 1000000) throw new Error("Field evidence exceeds extraction limits");
                for (const symbol of model.symbols) {
                    if (!hasOwn(model.paytable, symbol)) result.fields.push({
                        path: appendModelFieldPath("paytable", symbol),
                        status: "exact",
                        authority: "descriptor: authored symbol table absent; no payouts",
                    });
                    else for (let count = 1; count <= maximum; count++) if (!hasOwn(model.paytable[symbol], String(count))) result.fields.push({
                        path: appendModelFieldPath(appendModelFieldPath("paytable", symbol), String(count)),
                        status: "exact",
                        authority: "descriptor: authored payout absent; effective zero",
                    });
                }
                const free = model.mechanics?.freeGames;
                if (free && free.awardsByCount) for (let count = 0; count <= maximum; count++) if (!hasOwn(free.awardsByCount, String(count))) result.fields.push({
                    path: `mechanics.freeGames.awardsByCount.${count}`,
                    status: "exact",
                    authority: "descriptor: authored grant absent; effective zero",
                });
            }
            if (result.fields.length > 1000000) throw new Error("Field evidence exceeds extraction limits");
            const validation = new GameBlueprintValidator().validate(model);
            for (const issue of validation) if (issue.code === "blueprint-mechanics-unknown-field" && issue.path) {
                issue.path = unsupportedPaths.get(issue.path) ?? issue.path;
            }
            if (
                model.winModel?.type === "clusters" &&
                (model.winModel.minimumClusterSize ?? 5) >
                    model.reels! * (model.screenGeometry?.evaluated.rows ?? model.rows!)
            ) validation.push({
                code: "blueprint-cluster-grid-incompatible",
                severity: "error",
                path: "winModel.minimumClusterSize",
                message: "The cluster minimum exceeds the effective evaluation grid.",
            });
            const missing = validation.filter((issue) => issue.severity === "error" && !(issue.code === "blueprint-mechanics-unknown-field" && result.diagnostics.some(diagnostic => diagnostic.code === "unsupported-model-field" && diagnostic.path === issue.path)));
            for (const issue of validation) result.diagnostics.push({
                path: issue.path ?? requiredFieldPath(issue.code),
                code: issue.code,
                message: issue.message,
                severity: issue.severity,
            });
            for (const diagnostic of result.diagnostics.filter((issue) => issue.severity === undefined || issue.severity === "error")) result.fields.push({path: diagnostic.path, status: "unsupported", authority: diagnostic.code});
            const required = ["reels", "rows", "symbols", "paytable"];
            const invalidPresentField = missing.some(issue => {
                const field = (issue.path ?? requiredFieldPath(issue.code)).split(/[.[]/)[0];
                return field !== "$" && hasOwn(model, field);
            });
            if (missing.length > 0) result.status = !invalidPresentField && required.some((field) => !hasOwn(model, field)) ? "partial" : "malformed";
            else if (result.diagnostics.some((issue) => issue.severity === undefined || issue.severity === "error")) result.status = "unsupported";
            else {
                result.status = "complete";
                const declaredCap = result.maxWinPolicy;
                const representableCap = declaredCap?.type === "declared" &&
                    model.maxWin !== undefined &&
                    declaredCap.scope === "logical-round" &&
                    declaredCap.unit === "bet-multiple" &&
                    declaredCap.value === model.maxWin.value;
                if (declaredCap && declaredCap.type !== "none" && !representableCap) {
                    result.conversionDiagnostics = [{
                        path: "maxWinPolicy",
                        code: "max-win-policy-not-representable",
                        message: "Blueprint conversion can preserve a whole-round bet-multiple cap only when model.maxWin carries the same value. Keep the original package for any other declared or explicitly unknown max-win policy.",
                    }];
                } else {
                    result.blueprint = model as GameBlueprint;
                    result.blueprintHash = computeGameBlueprintHash(result.blueprint);
                }
            }
            if (cancelled()) {
                Reflect.deleteProperty(result, "blueprint");
                Reflect.deleteProperty(result, "blueprintHash");
            }
            return result;
        } catch (error) {
            result.status = options?.signal?.aborted ? "cancelled" : "malformed";
            Reflect.deleteProperty(result, "model");
            Reflect.deleteProperty(result, "blueprint");
            Reflect.deleteProperty(result, "blueprintHash");
            result.diagnostics.push({
                path: "$",
                code: "package-model-read-failed",
                message: (error instanceof Error ? error.message : "Package/model read failed").slice(0, 2000),
            });
            return result;
        } finally {
            try {
                await release?.();
            } catch {
                Reflect.set(result, "status", "malformed");
                Reflect.deleteProperty(result, "blueprint");
                Reflect.deleteProperty(result, "blueprintHash");
                result.diagnostics.push({
                    path: "$",
                    code: "snapshot-release-failed",
                    message: "Could not release the extraction-owned runtime snapshot.",
                });
            }
        }
    }

    private recordBetModeOmissions(modes: GameBlueprint["betModes"], fields: PackageExtractionField[]): void {
        const optionalFields = {
            label: "BetModeDefinition: mode ID",
            costMultiplier: "base/metadata mode: 1",
            runtimeType: "no declared runtime wiring; custom executable semantics are not established",
            isDefault: "no preferred/default mode declaration; runtime marker defaults to false",
            targetRtp: "no declared RTP target",
            forcedFreeGames: "no forced free-game grant declaration",
        };
        if (Array.isArray(modes)) modes.forEach((mode, index) => {
            for (const [field, authority] of Object.entries(optionalFields)) if (mode && !hasOwn(mode, field)) fields.push({
                path: `betModes.${index}.${field}`,
                status: "defaulted",
                authority,
            });
        });
    }

    private recordFields(value: unknown, field: string, authority: string, fields: PackageExtractionField[]): void {
        if (field) fields.push({path: field, status: "exact", authority});
        if (typeof value === "object" && value !== null) for (const [key, child] of Object.entries(value)) this.recordFields(child, appendModelFieldPath(field, key), authority, fields);
    }
}

function requiredFieldPath(code: string): string {
    for (const field of [
        "availablebets",
        "screengeometry",
        "paytable",
        "reelstrips",
        "info",
        "symbols",
        "wilds",
        "scatters",
        "reels",
        "rows",
        "paylines",
        "mechanics",
        "winmodel",
        "betmodes",
    ]) {
        if (code.startsWith(`blueprint-${field}`)) return (
            ({availablebets: "availableBets", screengeometry: "screenGeometry", winmodel: "winModel", betmodes: "betModes", reelstrips: "reelStrips"} as Record<string, string>)[
                field
            ] ?? field
        );
    }
    return "$";
}

function hasOwn(value: object, key: PropertyKey): boolean {
    return Reflect.apply(Object.prototype.hasOwnProperty, value, [key]) as boolean;
}
