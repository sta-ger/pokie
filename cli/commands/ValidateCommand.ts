import {recognizesNativeStakeTuningManifest} from "../../src/optimization/internal/NativeStakeTuningManifest.js";
import {
    describeValidationSourceChanges,
    readValidationSourceSnapshot,
} from "../validation/readValidationSourceRevision.js";
import {AdvancedModelSourceValidator} from "../../src/validation/AdvancedModelSourceValidator.js";
import type {AdvancedAnalysisLimits, AdvancedModelValidationReport} from "../../src/validation/AdvancedModelValidation.js";
import {assertDestinationIsAFile} from "./internal/assertDestinationIsAFile.js";
import {pathEntryExists} from "./internal/pathEntryExists.js";
import {writeNewValidationReportAtomically} from "./internal/writeNewValidationReportAtomically.js";
import {Command} from "commander";
import {
    OutcomeLibraryFolderValidating,
    OutcomeLibraryFolderValidator,
    GameBlueprintValidator,
    loadGameBlueprint,
    PokieGamePackageValidating,
    PokieGamePackageValidationReport,
    PokieGamePackageValidator,
    ProjectTargetMalformedError,
    ProjectResolving,
    ProjectTargetUnsupportedError,
    ProjectTargetResolver,
    StakeEngineImporter,
    StakeEngineOutcomeSourceReader,
    StakeEngineImporting,
    ValidationIssue,
    describeWasmRecovery,
    readWasmComponentInfo,
} from "@fromstan/pokie";
import fs from "fs";
import path from "path";
import {CliCommandHandling} from "../CliCommandHandling.js";
import {passthroughRuntimePackageResolver, RuntimePackageResolving} from "../runtime/prepareRuntimePackage.js";
import {createCommanderCliCommand, isCommanderHelpDisplay, translateCommanderError} from "./internal/CommanderCliAdapter.js";
import {parseNonEmptyPathOption} from "./internal/parseNonEmptyPathOption.js";

class ValidationLeaseCleanupError extends Error {}

type ValidateFormat = "summary" | "json";
type ValidateProjectKind = "blueprint" | "outcome-library" | "stake-engine" | "package" | "wasm" | "unknown";
type ValidateDiagnostic = Required<Pick<ValidationIssue, "code" | "severity" | "message" | "path" | "suggestion">> &
    Pick<ValidationIssue, "details">;

type ValidateReport = {
    schemaVersion: 1;
    advanced?: AdvancedModelValidationReport;
    project: {path: string; kind: ValidateProjectKind};
    deep: boolean;
    valid: boolean;
    errors: ValidateDiagnostic[];
    warnings: ValidateDiagnostic[];
    information: ValidateDiagnostic[];
    suggestions: string[];
    packageRoot?: string;
    game?: PokieGamePackageValidationReport["game"];
    issues?: ValidateDiagnostic[];
    wasm?: {
        readonly abiVersion: string;
        readonly compatibility: "compatible";
        readonly integrity: string;
        readonly hostRequirements: {readonly rng: string; readonly services: readonly string[]};
        readonly capabilities: readonly string[];
    };
};

const USAGE =
    "Usage: pokie validate <project> [--deep] [--strict] [--allow-budget-exhausted] [--analysis-limit <n>] " +
    "[--details] [--format json] [--out <file>]";
const MAX_ANALYSIS_LIMIT = 10_000_000;

function parseAnalysisLimit(value: string): number {
    if (!(/^[0-9]+$/).test(value) || Number(value) < 1 || Number(value) > MAX_ANALYSIS_LIMIT) {
        throw new Error(`--analysis-limit must be an integer in [1, ${MAX_ANALYSIS_LIMIT}]. ${USAGE}`);
    }
    return Number(value);
}

export class ValidateCommand implements CliCommandHandling {
    private readonly validator: PokieGamePackageValidating;
    private readonly writeFile: (file: string, contents: string) => void;
    // Crosses from "the packageRoot the caller gave us" to "a real, loadable runtime" before this.validator
    // ever touches it -- see prepareRuntimePackage.ts's own doc comment. Defaults to a no-op
    // passthrough so every existing caller/test keeps behaving exactly as before this boundary existed;
    // cli/pokie.ts wires the real, materializing one in.
    private readonly resolveRuntimePackageRoot: RuntimePackageResolving;
    private readonly resolveProject: ProjectResolving;
    private readonly outcomeLibraryValidator: OutcomeLibraryFolderValidating;
    private readonly stakeEngineImporter: StakeEngineImporting;

    constructor(
        validator: PokieGamePackageValidating = new PokieGamePackageValidator(),
        writeFile: (file: string, contents: string) => void = writeNewValidationReportAtomically,
        resolveRuntimePackageRoot: RuntimePackageResolving = passthroughRuntimePackageResolver,
        resolveProject: ProjectResolving = new ProjectTargetResolver(),
        outcomeLibraryValidator: OutcomeLibraryFolderValidating = new OutcomeLibraryFolderValidator(),
        stakeEngineImporter: StakeEngineImporting = new StakeEngineImporter(),
    ) {
        this.validator = validator;
        this.writeFile = writeFile;
        this.resolveRuntimePackageRoot = resolveRuntimePackageRoot;
        this.resolveProject = resolveProject;
        this.outcomeLibraryValidator = outcomeLibraryValidator;
        this.stakeEngineImporter = stakeEngineImporter;
    }

    public getName(): string {
        return "validate";
    }

    public getDescription(): string {
        return "Validate a POKIE project without running it.";
    }

    public getCommanderCommand(): Command {
        return this.buildCommand();
    }

    public async run(args: string[]): Promise<number> {
        const resultRef: {
            packageRoot?: string;
            format?: ValidateFormat;
            out?: string;
            deep?: boolean;
            strict?: boolean;
            allowBudgetExhausted?: boolean;
            analysisLimit?: number;
            details?: boolean;
        } = {};
        const command = this.buildCommand(resultRef);

        try {
            command.parse(args, {from: "user"});
        } catch (error) {
            if (isCommanderHelpDisplay(error)) {
                return 0;
            }
            throw translateCommanderError(error, {
                missingArgument: USAGE,
                unknownOption: (flag) => `Unknown option "${flag}". ${USAGE}`,
                optionMissingArgument: (flag) =>
                    flag === "--format" ? `--format only supports "json". ${USAGE}` : `--out requires a file path. ${USAGE}`,
            });
        }

        const packageRoot = resultRef.packageRoot!;
        const format = resultRef.format!;
        const out = resultRef.out;
        if (out && fs.existsSync(packageRoot) && fs.statSync(packageRoot).isDirectory()) {
            let ancestor = path.resolve(path.dirname(out));
            const suffix: string[] = [path.basename(out)];
            while (!fs.existsSync(ancestor) && path.dirname(ancestor) !== ancestor) {
                suffix.unshift(path.basename(ancestor));
                ancestor = path.dirname(ancestor);
            }
            const output = path.join(fs.realpathSync(ancestor), ...suffix);
            const relative = path.relative(fs.realpathSync(packageRoot), output);
            if (!relative.startsWith(".." + path.sep) && relative !== ".." && !path.isAbsolute(relative)) throw new Error("Validation output must be outside the source directory.");
        }
        if (out && pathEntryExists(out)) throw new Error(`Cannot write validation to "${out}" because that destination already exists. Choose a new unused --out path.`);
        const controller = new AbortController();
        const cancel = (): void => controller.abort();
        process.on("SIGINT", cancel);
        let report: ValidateReport;
        const stdoutWrite = process.stdout.write;
        if (format === "json") process.stdout.write = process.stderr.write.bind(process.stderr);
        const restoreStdout = (): void => {
            process.stdout.write = stdoutWrite;
        };
        try {
            const sourceBefore = readValidationSourceSnapshot(packageRoot);
            const limits = this.advancedLimits(resultRef.analysisLimit);
            report = await this.validateProject(packageRoot, resultRef.deep ?? false, controller.signal, limits);
            report.advanced ??= await new AdvancedModelSourceValidator().validate(packageRoot, {
                signal: controller.signal,
                ...(limits === undefined ? {} : {limits}),
            });
            const sourceAfter = readValidationSourceSnapshot(packageRoot);
            if (sourceAfter.revision !== sourceBefore.revision) {
                const changes = describeValidationSourceChanges(sourceBefore, sourceAfter, packageRoot);
                throw new Error(
                    `Source changed during validation${changes.length ? `: ${changes.slice(0, 5).join(", ")}` : ""}. Retry against the current source.`,
                );
            }
        } catch (error) {
            let message = `POKIE could not inspect "${packageRoot}" as a supported project.`;
            if (error instanceof Error && error.message.startsWith("Source changed")) message = error.message;
            if (error instanceof ProjectTargetUnsupportedError) message = error.message;
            if (error instanceof ValidationLeaseCleanupError) message = "Runtime validation lease cleanup failed; validation did not complete successfully.";
            report = this.failedReport(
                packageRoot,
                "unknown",
                error instanceof ValidationLeaseCleanupError ? "validate-lease-release-failed" : "validate-project-unavailable",
                message,
                "Check that the path exists and points to a POKIE package, Blueprint JSON file, or outcome-library bundle, then run validate again.",
            );
        } finally {
            restoreStdout();
            process.off("SIGINT", cancel);
        }
        const advancedUnresolved = report.advanced !== undefined && report.advanced.verdict !== "proved-within-assumptions";
        const budgetOnlyInconclusive = report.advanced?.status === "budget-exhausted" && report.advanced.verdict === "inconclusive";
        const strictRequested = resultRef.strict ?? false;
        const strictAcceptedBudget = strictRequested && (resultRef.allowBudgetExhausted ?? false) && budgetOnlyInconclusive;
        const strictFailure = strictRequested && advancedUnresolved && !strictAcceptedBudget;
        this.writeAndPrint(report, format, out, resultRef.details ?? false, strictFailure, strictAcceptedBudget);
        if (report.errors.some(issue => ["pokie-package-release-failed", "validate-lease-release-failed"].includes(issue.code))) return 1;
        if (report.advanced?.status === "cancelled") return 130;
        // A structural answer that could not be obtained at all remains inconclusive even in the
        // default mode; there is nothing safe to call "valid" yet.
        if (report.advanced?.status === "budget-exhausted" && report.advanced.structuralValid === null) return 2;
        // Structural validity remains the default gate, exactly as documented: a structurally valid
        // design with an advanced counterexample is still reported as "valid yes (structural)" and only
        // fails when the caller explicitly opts into --strict. Returning 1 for that counterexample made
        // the summary and the process exit code disagree.
        if (!report.valid) return 1;
        if (report.advanced?.status === "failed") return 3;
        return strictFailure ? 2 : 0;
    }

    private advancedLimits(limit: number | undefined): Partial<AdvancedAnalysisLimits> | undefined {
        if (limit === undefined) return undefined;
        const scale = (base: number, factor: number): number => Math.min(MAX_ANALYSIS_LIMIT, Math.max(base, Math.floor(limit * factor)));
        return {
            outcomes: limit,
            outcomeCells: scale(1_000_000, 10),
            inputNodes: scale(100_000, 4),
            states: scale(100_000, 2),
            evidenceNodes: scale(10_000, 1),
        };
    }

    private async validateProject(
        packageRoot: string,
        deep: boolean,
        signal?: AbortSignal,
        limits?: Partial<AdvancedAnalysisLimits>,
    ): Promise<ValidateReport> {
        let project;
        try {
            project = await this.resolveProject.resolve(packageRoot, {readConfigurationProvenance: false});
        } catch (error) {
            if (this.isWasmPath(packageRoot) && this.isWasmResolutionFailure(error)) {
                return this.wasmValidationFailure(packageRoot, error.message);
            }
            if (error instanceof ProjectTargetUnsupportedError) {
                return this.failedReport(
                    packageRoot,
                    "unknown",
                    "validate-project-unavailable",
                    error.message,
                    "Use the conversion command named in the message, then validate the resulting POKIE project.",
                );
            }
            // A deliberately Blueprint-shaped malformed file still earns field-level diagnostics.
            if (this.looksLikeBlueprintIntent(packageRoot)) return this.validateBlueprint(packageRoot, signal, limits);
            // A non-empty package directory gets the package validator's own actionable entry/build
            // diagnostics even when a deeper recognition failed.
            if (this.isPackageDirectory(packageRoot)) return this.validatePackage(packageRoot, signal, limits);
            if (this.isOutcomeLibraryCandidate(packageRoot)) return this.validateOutcomeLibrary(packageRoot, deep);
            if (this.isStakeEngineCandidate(packageRoot)) return this.validateStakeEngineExport(packageRoot);
            if (!fs.existsSync(packageRoot)) {
                return this.usesDefaultValidationServices() ? this.missingProjectReport(packageRoot) : this.validatePackage(packageRoot, signal, limits);
            }
            return this.notRecognizedReport(packageRoot);
        }

        if (project === undefined) {
            if (this.looksLikeBlueprintIntent(packageRoot)) return this.validateBlueprint(packageRoot, signal, limits);
            if (this.isPackageDirectory(packageRoot)) return this.validatePackage(packageRoot, signal, limits);
            if (this.isOutcomeLibraryCandidate(packageRoot)) return this.validateOutcomeLibrary(packageRoot, deep);
            if (this.isStakeEngineCandidate(packageRoot)) return this.validateStakeEngineExport(packageRoot);
            if (!fs.existsSync(packageRoot)) {
                return this.usesDefaultValidationServices() ? this.missingProjectReport(packageRoot) : this.validatePackage(packageRoot, signal, limits);
            }
            if (path.extname(packageRoot).toLowerCase() === ".xlsx") return this.validatePackage(packageRoot, signal, limits);
            return this.notRecognizedReport(packageRoot);
        }
        switch (project.type) {
            case "blueprint": return this.validateBlueprint(packageRoot, signal, limits);
            case "tsPackage": return this.validatePackage(packageRoot, signal, limits);
            case "outcomeLibrary": return this.validateOutcomeLibrary(packageRoot, deep);
            case "stakeAdapter": return this.validateStakeEngineExport(packageRoot);
            case "wasm": return this.validateWasm(project);
            // PAR workbooks are validated through their owned runtime/intermediate, exactly as before.
            case "parWorkbook": return this.validatePackage(packageRoot, signal, limits);
            default: return this.notRecognizedReport(packageRoot);
        }
    }

    // A caller that injected its own resolver/validator may deliberately be exercising package-entry
    // diagnostics against a virtual path (the unit suite does). Only the production pair can safely
    // short-circuit a nonexistent path to "does not exist".
    private usesDefaultValidationServices(): boolean {
        return this.validator instanceof PokieGamePackageValidator && this.resolveProject instanceof ProjectTargetResolver;
    }

    private missingProjectReport(projectPath: string): ValidateReport {
        return this.failedReport(
            projectPath,
            "unknown",
            "validate-project-unavailable",
            `"${projectPath}" does not exist.`,
            "Check the path, then run validate again against an existing POKIE project.",
        );
    }

    private notRecognizedReport(projectPath: string): ValidateReport {
        const malformedJson = this.malformedJsonFileError(projectPath);
        if (malformedJson !== undefined) {
            return this.failedReport(
                projectPath,
                "unknown",
                "json-file-malformed",
                `The JSON file at "${projectPath}" could not be parsed: ${malformedJson}`,
                "Fix the JSON syntax and save the file, then run validate again.",
            );
        }
        return this.failedReport(
            projectPath,
            "unknown",
            "project-not-recognized",
            `"${projectPath}" is not a supported POKIE project.`,
            "Choose a Game Blueprint (game design), POKIE game package, Outcome Library, Stake Engine export, PAR workbook, or compatible WASM component.",
        );
    }

    private malformedJsonFileError(projectPath: string): string | undefined {
        try {
            if (!fs.existsSync(projectPath) || !fs.statSync(projectPath).isFile()) return undefined;
            if (path.extname(projectPath).toLowerCase() !== ".json") return undefined;
            JSON.parse(fs.readFileSync(projectPath, "utf-8"));
            return undefined;
        } catch (error) {
            return error instanceof Error ? error.message : String(error);
        }
    }

    // True only for an explicit Blueprint-shaped path or an already parsed object carrying the
    // identifying Blueprint fields. A random JSON file (including a pokie sim report) is therefore
    // reported as "not a supported project", not as a broken Blueprint with five missing fields.
    private looksLikeBlueprintIntent(projectPath: string): boolean {
        if (!this.isBlueprintFile(projectPath)) return false;
        if (path.basename(projectPath).toLowerCase().endsWith(".blueprint.json")) return true;
        try {
            const parsed = JSON.parse(fs.readFileSync(projectPath, "utf-8")) as unknown;
            if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return false;
            const candidate = parsed as Record<string, unknown>;
            return typeof candidate.info === "object" && candidate.info !== null &&
                (typeof candidate.reels === "number" || typeof candidate.rows === "number" ||
                    Array.isArray(candidate.symbols) || typeof candidate.paytable === "object");
        } catch {
            return false;
        }
    }

    private isWasmPath(projectPath: string): boolean {
        return path.extname(projectPath).toLowerCase() === ".wasm";
    }

    private isWasmResolutionFailure(error: unknown): error is ProjectTargetMalformedError | ProjectTargetUnsupportedError {
        return (error instanceof ProjectTargetMalformedError || error instanceof ProjectTargetUnsupportedError) && error.targetType === "wasm";
    }

    private wasmValidationFailure(wasmPath: string, message: string): ValidateReport {
        return this.failedReport(
            wasmPath,
            "wasm",
            "wasm-component-validation-unavailable",
            message,
            describeWasmRecovery(),
        );
    }

    private async validateWasm(project: import("@fromstan/pokie").PokieProject): Promise<ValidateReport> {
        try {
            const result = await readWasmComponentInfo(project);
            if (!result.supported) return this.wasmValidationFailure(project.rootPath, result.diagnostic.message);
            if (result.manifest.artifact === undefined) {
                return this.wasmValidationFailure(project.rootPath, "This legacy WASM component with a companion file cannot validate WASM game logic because it is inspectable but not runnable. Rebuild it with `pokie build <blueprint> --target wasm`.");
            }
            const {manifest} = result;
            const artifact = manifest.artifact;
            if (artifact === undefined) return this.wasmValidationFailure(project.rootPath, "This legacy WASM component is inspection-only.");
            return {
                schemaVersion: 1,
                project: {path: project.rootPath, kind: "wasm"},
                deep: false,
                valid: true,
                errors: [],
                warnings: [],
                information: [],
                suggestions: [],
                wasm: {
                    abiVersion: artifact.abiVersion,
                    compatibility: "compatible",
                    integrity: `${artifact.sha256} (${artifact.bytes} bytes)`,
                    hostRequirements: {rng: manifest.host.rng, services: manifest.host.services},
                    capabilities: manifest.capabilities,
                },
            };
        } catch (error) {
            return this.wasmValidationFailure(project.rootPath, error instanceof Error ? error.message : String(error));
        }
    }

    private isBlueprintFile(projectPath: string): boolean {
        return fs.existsSync(projectPath) && fs.statSync(projectPath).isFile() && path.extname(projectPath).toLowerCase() === ".json";
    }

    private isPackageDirectory(projectPath: string): boolean {
        return fs.existsSync(projectPath) && fs.statSync(projectPath).isDirectory() && fs.existsSync(path.join(projectPath, "package.json"));
    }

    private isOutcomeLibraryCandidate(projectPath: string): boolean {
        return fs.existsSync(projectPath) && fs.statSync(projectPath).isDirectory() && fs.existsSync(path.join(projectPath, "index.json"));
    }

    private isStakeEngineCandidate(projectPath: string): boolean {
        return fs.existsSync(projectPath) && fs.statSync(projectPath).isDirectory() && fs.existsSync(path.join(projectPath, "pokie-info.json"));
    }

    private async validateBlueprint(
        blueprintPath: string,
        signal?: AbortSignal,
        limits?: Partial<AdvancedAnalysisLimits>,
    ): Promise<ValidateReport> {
        const advanced = await new AdvancedModelSourceValidator().validate(blueprintPath, {
            signal,
            ...(limits === undefined ? {} : {limits}),
        });
        if (advanced.structuralValid === null || advanced.status === "cancelled") return {
            ...this.reportFromIssues(blueprintPath, "blueprint", advanced.issues), valid: false, advanced,
        };
        let source: unknown;
        try {
            source = loadGameBlueprint(blueprintPath, {preserveInvalidAuthoredContent: true, maxBytes: 400000});
        } catch {
            return this.failedReport(
                blueprintPath,
                "blueprint",
                "blueprint-file-malformed",
                `The Blueprint JSON at "${blueprintPath}" could not be read as JSON.`,
                "Fix the JSON syntax and save a JSON object describing the Blueprint, then run validate again.",
                blueprintPath,
            );
        }

        return {...this.reportFromIssues(blueprintPath, "blueprint", new GameBlueprintValidator().validate(source)), advanced};
    }

    private async validatePackage(
        packageRoot: string,
        signal?: AbortSignal,
        limits?: Partial<AdvancedAnalysisLimits>,
    ): Promise<ValidateReport> {
        let resolution: {runtimePath: string; release(): Promise<void>} | undefined;
        let result: ValidateReport;
        try {
            resolution = await this.resolveRuntimePackageRoot(packageRoot, signal ? {signal} : undefined);
            const report = await this.validator.validate(resolution.runtimePath);
            result = this.packageReport(packageRoot, report);
            result.advanced = await new AdvancedModelSourceValidator().validate(packageRoot, {
                signal,
                ...(limits === undefined ? {} : {limits}),
            });
        } catch {
            result = this.failedReport(
                packageRoot, "package", "pokie-package-unavailable",
                `The POKIE package at "${packageRoot}" could not be loaded for validation.`,
                'Check package.json and its "pokie.entry" setting, install its dependencies, then run validate again.',
                "package.json",
            );
        }
        try {
            await resolution?.release();
        } catch {
            throw new ValidationLeaseCleanupError("Runtime validation lease cleanup failed.");
        }
        return result;
    }

    private packageReport(packageRoot: string, report: PokieGamePackageValidationReport): ValidateReport {
        const issues = [...report.errors, ...report.warnings, ...(report.information ?? [])].map((issue) =>
            issue.code === "pokie-package-load-failed"
                ? {
                    ...issue,
                    message: 'The package entry selected by "package.json#pokie.entry" could not be loaded.',
                    path: "package.json#pokie.entry",
                    suggestion: 'Check "pokie.entry", its target file, and installed dependencies, then run validate again.',
                }
                : issue,
        );
        // Package-validator suggestions are copied from its raw diagnostics. Rebuild this public list from
        // the normalized issues below so implementation-facing suggestion text cannot cross the CLI boundary.
        return this.reportFromIssues(packageRoot, "package", issues, report.game);
    }

    private async validateOutcomeLibrary(libraryDir: string, deep: boolean): Promise<ValidateReport> {
        const issues = await this.outcomeLibraryValidator.validate(libraryDir, {deep});
        return {...this.reportFromIssues(libraryDir, "outcome-library", issues), deep};
    }

    private async validateStakeEngineExport(stakeDir: string): Promise<ValidateReport> {
        try {
            if (recognizesNativeStakeTuningManifest(stakeDir)) {
                const result = await new StakeEngineOutcomeSourceReader().analyzeFromDirectory(stakeDir);
                return this.reportFromIssues(stakeDir, "stake-engine", result.issues);
            }
            const result = await this.stakeEngineImporter.importFromDirectory(stakeDir);
            return this.reportFromIssues(stakeDir, "stake-engine", result.issues);
        } catch {
            return this.failedReport(
                stakeDir,
                "stake-engine",
                "stakeengine-export-unavailable",
                `The Stake Engine export at "${stakeDir}" could not be read for validation.`,
                "Check its index.json, pokie-info.json, and mode files, then run validate again.",
            );
        }
    }

    private failedReport(
        projectPath: string,
        kind: ValidateProjectKind,
        code: string,
        message: string,
        suggestion: string,
        diagnosticPath = projectPath,
    ): ValidateReport {
        return this.reportFromIssues(projectPath, kind, [{code, severity: "error", message, path: diagnosticPath, suggestion}]);
    }

    private reportFromIssues(
        projectPath: string,
        kind: ValidateProjectKind,
        issues: readonly ValidationIssue[],
        game?: PokieGamePackageValidationReport["game"],
        inheritedSuggestions: readonly string[] = [],
    ): ValidateReport {
        const diagnostics = issues.map((issue) => this.describeIssue(issue, projectPath));
        const errors = diagnostics.filter((issue) => issue.severity === "error");
        const warnings = diagnostics.filter((issue) => issue.severity === "warning");
        const information = diagnostics.filter((issue) => issue.severity === "info");
        const suggestions = [...new Set([
            ...inheritedSuggestions,
            ...diagnostics.filter((issue) => issue.severity !== "info").map((issue) => issue.suggestion),
        ].filter((suggestion) => suggestion.length > 0))];
        return {
            schemaVersion: 1,
            project: {path: projectPath, kind},
            deep: false,
            valid: errors.length === 0,
            errors,
            warnings,
            information,
            suggestions,
            ...(kind === "package" ? {packageRoot: projectPath} : {}),
            ...(game !== undefined ? {game} : {}),
            ...(kind === "outcome-library" ? {issues: diagnostics} : {}),
        };
    }

    private describeIssue(issue: ValidationIssue, projectPath: string): ValidateDiagnostic {
        const safeIssue = this.safeIssue(issue);
        return {
            ...safeIssue,
            path: safeIssue.path ?? projectPath,
            suggestion: safeIssue.suggestion ?? (safeIssue.severity === "info"
                ? ""
                : "Fix this issue at the indicated location, then run `pokie validate <path>` again."),
        };
    }

    private safeIssue(issue: ValidationIssue): ValidationIssue {
        if (issue.code.startsWith("outcome-library-folder-")) {
            return this.safeOutcomeLibraryIssue(issue);
        }
        const packageIssue = this.safePackageIssue(issue);
        if (packageIssue !== undefined) {
            return packageIssue;
        }
        return issue;
    }

    private safePackageIssue(issue: ValidationIssue): ValidationIssue | undefined {
        const entryPath = "package.json#pokie.entry";
        if (issue.code === "pokie-game-missing-contract-methods") {
            return {
                ...issue,
                message: "The package entry does not export a usable POKIE game.",
                path: entryPath,
                suggestion: 'Update "package.json#pokie.entry" so it identifies the module that exports your POKIE game, then run validate again.',
            };
        }
        if (issue.code === "pokie-game-info-threw") {
            return {
                ...issue,
                message: "The game info provided by this package could not be read.",
                path: `${entryPath}#manifest`,
                suggestion: "Ensure the package entry provides game info with a non-empty id, name and version, then run validate again.",
            };
        }
        if (issue.code === "pokie-game-info-missing") {
            return {
                ...issue,
                message: "The package entry does not provide game info.",
                path: `${entryPath}#manifest`,
                suggestion: "Add game info with a non-empty id, name and version to the package entry, then run validate again.",
            };
        }

        const infoField = (/^pokie-game-info-invalid-(id|name|version)$/).exec(issue.code)?.[1];
        if (infoField !== undefined) {
            return {
                ...issue,
                message: `The game info field "${infoField}" must be a non-empty string.`,
                path: `${entryPath}#manifest.${infoField}`,
                suggestion: `Set the game info field "${infoField}" to a non-empty string, then run validate again.`,
            };
        }
        return undefined;
    }

    // The bundle validator intentionally retains low-level causes for library authors. The CLI is a public
    // boundary, though: never expose parser, filesystem, or implementation text from any of its diagnostics.
    private safeOutcomeLibraryIssue(issue: ValidationIssue): ValidationIssue {
        const location = this.outcomeLibraryLocation(issue);
        const code = issue.code;
        let problem = "contains inconsistent outcome-library data.";

        if (code.includes("-missing")) {
            problem = "is missing.";
        } else if (code.includes("-unreadable")) {
            problem = "could not be read.";
        } else if (code.includes("-invalid-json")) {
            problem = "is not valid JSON.";
        } else if (code.includes("-unsafe")) {
            problem = "contains an unsafe file reference.";
        } else if (code.includes("-schema-version-unsupported")) {
            problem = "uses an unsupported schema version.";
        } else if (code.includes("-malformed") || code.includes("-invalid")) {
            problem = "does not match the required outcome-library format.";
        } else if (code.includes("-mismatch")) {
            problem = "does not match the related outcome-library data.";
        } else if (code.includes("-duplicate")) {
            problem = "contains a duplicate value where values must be unique.";
        } else if (code.includes("-not-sorted")) {
            problem = "is not in the required canonical order.";
        } else if (code.includes("byte-range") || code.includes("newline-terminated") || code.includes("too-small") || code.includes("trailing-bytes")) {
            problem = "does not have the byte layout recorded by its index.";
        }

        return {
            code: issue.code,
            severity: issue.severity,
            message: `The outcome-library build output at "${location}" ${problem}`,
            path: location,
            suggestion: `Repair ${location} to match the outcome-library bundle format, then run validate again.`,
        };
    }

    private outcomeLibraryLocation(issue: ValidationIssue): string {
        const modeName = typeof issue.details?.modeName === "string" && (/^[A-Za-z0-9_-]+$/).test(issue.details.modeName)
            ? issue.details.modeName
            : undefined;

        if (issue.code.includes("-manifest-")) {
            return "index.json";
        }
        if (issue.code.includes("-mode-index-")) {
            return modeName === undefined ? "index.json" : `index_${modeName}.json`;
        }
        if (issue.code.includes("-outcomes-") || issue.code.endsWith("-hash-mismatch") || issue.code.endsWith("-analysis-mismatch")) {
            return modeName === undefined ? "index.json" : `outcomes_${modeName}.jsonl`;
        }
        return "index.json";
    }

    private writeAndPrint(
        report: ValidateReport,
        format: ValidateFormat,
        out: string | undefined,
        details: boolean,
        strictFailure: boolean,
        strictAcceptedBudget = false,
    ): void {
        const json = JSON.stringify(report, null, 4);
        if (out) {
            assertDestinationIsAFile(out);
            try {
                this.writeFile(out, json);
            } catch {
                throw new Error(`Could not write the validation report to "${out}". Check the path and write permissions, then run validate again.`);
            }
        }
        const strictReason = report.advanced === undefined ? "inconclusive" : this.describeAdvancedStatus(report.advanced.status);
        if (format === "json") {
            console.log(json);
            if (strictFailure) console.error(`Strict check failed: the optional advanced declaration check did not reach a proof: ${strictReason}.`);
            if (strictAcceptedBudget) console.error(`Strict check accepted: the advanced check stopped at the analysis limit (${strictReason}) and reported no counterexample; --allow-budget-exhausted treats that as CI-usable.`);
            return;
        }
        this.printSummary(report, details);
        if (strictFailure) {
            console.log(`\nStrict check failed: the optional advanced declaration check did not reach a proof: ${strictReason}.`);
        } else if (strictAcceptedBudget) {
            console.log(`\nStrict check accepted: the advanced check stopped at the analysis limit (${strictReason}) and reported no counterexample.`);
            console.log("Use --analysis-limit <n> for a larger proof attempt; --allow-budget-exhausted keeps budget-only gaps green in CI.");
        }
        if (out) {
            console.log(`\nReport written to "${out}".`);
        }
    }

    // Builds the exact Commander tree run() itself parses argv with -- the same object graph both
    // getCommanderCommand() (for help-coverage introspection) and run() (for real parsing) use, so the
    // two can never drift apart. `resultRef` is written by the action; run() supplies its own real box
    // and reads it back once parsing resolves, while getCommanderCommand() never parses this tree at
    // all, so its own default box is never read.
    private buildCommand(resultRef: {
        packageRoot?: string;
        format?: ValidateFormat;
        out?: string;
        deep?: boolean;
        strict?: boolean;
        allowBudgetExhausted?: boolean;
        analysisLimit?: number;
        details?: boolean;
    } = {}): Command {
        return createCommanderCliCommand("validate")
            .description(this.getDescription())
            .argument("<project>", "an existing POKIE project")
            .argument("[excess...]", "rejected if present -- this command takes no further positionals")
            .option("--format <value>", 'only "json" is supported (default: a human-readable summary)', (value: string) => {
                if (value !== "json") {
                    throw new Error(`--format only supports "json". ${USAGE}`);
                }
                return "json" as ValidateFormat;
            })
            .option("--out <file>", "file path to write the report to", parseNonEmptyPathOption("--out", USAGE))
            .option("--deep", "also validate every outcome in an outcome-library project")
            .option("--strict", "exit 2 when the optional advanced declaration check is inconclusive")
            .option(
                "--allow-budget-exhausted",
                "with --strict, accept an inconclusive check that stopped only at the analysis limit; counterexamples and failures still fail",
            )
            .option(
                "--analysis-limit <n>",
                `raise the advanced analysis outcome budget (default 100000; max ${MAX_ANALYSIS_LIMIT}); related budgets scale up to their own cap`,
                parseAnalysisLimit,
            )
            .option("--details", "print every advanced check, assumption and limit")
            .action((root: string, excess: string[], options: {format?: ValidateFormat; out?: string; deep?: boolean; strict?: boolean; allowBudgetExhausted?: boolean; analysisLimit?: number; details?: boolean}) => {
                // An empty-string positional is "present" as far as Commander's own required-argument
                // check is concerned, but the pre-Commander behavior this preserves treated it the same
                // as an entirely missing one.
                if (!root || excess.length > 0) {
                    throw new Error(excess.length > 0 ? `Unknown option "${excess[0]}". ${USAGE}` : USAGE);
                }
                resultRef.packageRoot = root;
                resultRef.format = options.format ?? "summary";
                resultRef.out = options.out;
                resultRef.deep = options.deep ?? false;
                resultRef.strict = options.strict ?? false;
                resultRef.allowBudgetExhausted = options.allowBudgetExhausted ?? false;
                resultRef.analysisLimit = options.analysisLimit;
                resultRef.details = options.details ?? false;
            });
    }

    private describeAdvancedStatus(status: AdvancedModelValidationReport["status"]): string {
        switch (status) {
            case "budget-exhausted": return "inconclusive (analysis limit reached)";
            case "unsupported": return "not available for this source";
            case "invalid": return "failed";
            case "complete": return "complete";
            default: return status;
        }
    }

    private describeAdvancedVerdict(verdict: AdvancedModelValidationReport["verdict"]): string {
        switch (verdict) {
            case "proved-within-assumptions": return "proved under stated assumptions";
            case "violated": return "counterexamples found";
            default: return "optional deep check not completed";
        }
    }

    private printSummary(report: ValidateReport, details = false): void {
        if (report.project.kind === "unknown") {
            for (const issue of report.errors) this.printIssue(issue);
            return;
        }
        if (report.game) {
            console.log(`Validating "${report.game.name}" (id: "${report.game.id}", v${report.game.version}) at "${report.project.path}"`);
        } else {
            const kind = report.project.kind === "blueprint" ? "Game design (Blueprint)" : report.project.kind;
            console.log(`Validating ${kind}${report.deep ? " (deep check)" : ""} at "${report.project.path}"`);
        }
        console.log(`  valid           ${report.valid ? "yes" : "no"} (structural/contract validation)`);
        if (report.advanced) {
            const advancedStatus = this.describeAdvancedStatus(report.advanced.status);
            const advancedVerdict = this.describeAdvancedVerdict(report.advanced.verdict);
            let advancedSummary: string;
            if (report.advanced.status === "unsupported") {
                advancedSummary = advancedStatus;
            } else if (report.advanced.status === "budget-exhausted") {
                advancedSummary = `inconclusive (analysis limit reached${report.advanced.verdict === "violated" ? "; counterexamples found before the limit" : ""})`;
            } else if (report.advanced.status === "counterexample") {
                advancedSummary = "counterexample found";
            } else {
                advancedSummary = `${advancedStatus}: ${advancedVerdict}`;
            }
            const optional = report.advanced.verdict === "proved-within-assumptions" ? "" : " — optional check; it does not change structural validity";
            const scope = report.advanced.scope === "declared-model" ? "the saved game design" : report.advanced.scope;
            console.log(`  advanced check  ${advancedSummary} (${scope})${optional}`);
            if (details) {
                for (const check of report.advanced.checks) {
                    console.log(`  ${check.status} ${check.id} [${check.path}]: ${check.message}`);
                    if (check.evidence !== undefined) console.log(`    Witness: ${JSON.stringify(check.evidence)}`);
                }
                for (const assumption of report.advanced.assumptions) console.log(`  Assumption: ${assumption}`);
                for (const limitation of report.advanced.limitations) console.log(`  Limit: ${limitation}`);
            } else {
                console.log("  (run with --details to print every advanced check, assumption and limit)");
            }
        }
        if (report.wasm !== undefined) {
            console.log(`  wasm ABI        ${report.wasm.abiVersion} (${report.wasm.compatibility})`);
            console.log(`  integrity       ${report.wasm.integrity}`);
            console.log(`  host requires   rng=${report.wasm.hostRequirements.rng}, services=${report.wasm.hostRequirements.services.length === 0 ? "none" : report.wasm.hostRequirements.services.join(", ")}`);
            console.log(`  supported actions ${report.wasm.capabilities.length === 0 ? "none" : report.wasm.capabilities.join(", ")}`);
        }

        if (report.errors.length > 0) {
            console.log(`\nErrors (${report.errors.length}):`);
            for (const issue of report.errors) {
                this.printIssue(issue);
            }
        }

        if (report.warnings.length > 0) {
            console.log(`\nWarnings (${report.warnings.length}):`);
            for (const issue of report.warnings) {
                this.printIssue(issue);
            }
        }

        if (report.information.length > 0) {
            console.log(`\nInformation (${report.information.length}):`);
            for (const issue of report.information) {
                this.printIssue(issue);
            }
        }

        if (report.suggestions.length > 0) {
            console.log("\nSuggestions:");
            for (const suggestion of report.suggestions) {
                console.log(`  - ${suggestion}`);
            }
        }

        if (report.valid && report.warnings.length === 0 && report.information.length === 0) {
            console.log("\nNo structural issues found.");
        }
    }

    private printIssue(issue: ValidateDiagnostic): void {
        console.log(`  - [${issue.path}] ${issue.code}: ${issue.message}`);
        if (issue.suggestion.length > 0) console.log(`    Next: ${issue.suggestion}`);
    }
}
