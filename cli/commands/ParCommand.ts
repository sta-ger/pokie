import {Command} from "commander";
import fs from "fs";
import path from "path";
import {
    BuildOutputBuilderRegistry,
    FormatConversionPlanner,
    ImportOutputPlan,
    OutputDestinationCheck,
    computeBuildInputHash,
    describeUnsupportedProjectOperation,
    GameBlueprint,
    loadGameBlueprint,
    PAR_IMPORT_OPERATION,
    ParSheetExporter,
    ParSheetExporting,
    ParSheetFilePublication,
    rollbackArtifactPublication,
    ParSheetImporter,
    ParSheetImporting,
    prepareBlueprintForParSheetExport,
    ProjectResolving,
    PokieProject,
    ProjectTargetResolver,
    PROJECT_TYPE_CAPABILITIES,
    ValidationIssue,
} from "@fromstan/pokie";
import {CliCommandHandling} from "../CliCommandHandling.js";
import {ensureArtifactDestinationParent} from "../../src/project/BuildOutputOptions.js";
import {UnsupportedProjectOperationError} from "../runtime/UnsupportedProjectOperationError.js";
import {assertBlueprintImportDestination} from "./internal/assertBlueprintImportDestination.js";
import {assertParWorkbookDestination} from "./internal/assertParWorkbookDestination.js";
import {CommanderErrorMessages, createCommanderCliCommand, isCommanderHelpDisplay, translateCommanderError} from "./internal/CommanderCliAdapter.js";
import {parseNonEmptyPathOption} from "./internal/parseNonEmptyPathOption.js";
import {BlueprintFileWriteResult, writeBlueprintFileAtomically} from "./internal/writeBlueprintFileAtomically.js";

const USAGE =
    "Usage: pokie par import <input.xlsx> [--out <blueprint.json>] [--format json] [--dry-run]\n" +
    "   or: pokie par export <config.json> [--out <output.xlsx>] [--dry-run]";
const IMPORT_USAGE = "Usage: pokie par import <input.xlsx> [--out <blueprint.json>] [--format json] [--dry-run]";
const EXPORT_USAGE = "Usage: pokie par export <config.json> [--out <output.xlsx>] [--dry-run]";

type ImportFormat = "summary" | "json";
type BlueprintFileWriting = (filePath: string, contents: string) => void | BlueprintFileWriteResult;
type ParSheetDestinationChecking = (sourcePath: string, destinationPath: string) => OutputDestinationCheck;
type ParImportRegistering = (publishedPath: string) => Promise<void> | void;

function createCliImportCancellation(): {readonly signal: AbortSignal; readonly cleanup: () => void} {
    const controller = new AbortController();
    const onCancel = () => controller.abort();
    process.once("SIGINT", onCancel);
    return {signal: controller.signal, cleanup: () => process.off("SIGINT", onCancel)};
}

// One CLI verb ("pokie par <import|export>") rather than two top-level commands, matching how PAR
// sheet import/export is really one round-trip feature with a shared vocabulary (see
// src/parsheet/ParSheetImporting.ts / ParSheetExporting.ts) — unlike every other CliCommandHandling
// in cli/commands, this one owns its own subcommand dispatch instead of a flat option list.
export class ParCommand implements CliCommandHandling {
    private readonly importer: ParSheetImporting;
    private readonly exporter: ParSheetExporting;
    private readonly loadBlueprint: (filePath: string) => unknown;
    private readonly writeFile: BlueprintFileWriting;
    private readonly resolveProject: ProjectResolving;
    private readonly checkDestination: ParSheetDestinationChecking;
    private readonly registerImport: ParImportRegistering | undefined;
    private readonly planner = new FormatConversionPlanner();
    private readonly registry: BuildOutputBuilderRegistry;

    constructor(
        pokieVersion: string,
        importer: ParSheetImporting = new ParSheetImporter(),
        exporter: ParSheetExporting = new ParSheetExporter(pokieVersion),
        loadBlueprint: (filePath: string) => unknown = loadGameBlueprint,
        writeFile: BlueprintFileWriting = writeBlueprintFileAtomically,
        // Appended after every pre-existing param, same "never break an existing positional caller"
        // convention BuildCommand's own resolveProject param follows -- see executeImport()'s own doc
        // comment for what this adds on top of the importer itself.
        resolveProject: ProjectResolving = new ProjectTargetResolver(),
        // Direct PAR commands publish the same single-file artifact as `pokie build --target
        // parWorkbook`. Keep that build-owned safety policy in one place, while injecting the small
        // check for unit callers that do not use the filesystem.
        checkDestination: ParSheetDestinationChecking = (sourcePath, destinationPath) =>
            new BuildOutputBuilderRegistry(pokieVersion).checkDestination("parWorkbook", destinationPath, sourcePath),
        registerImport: ParImportRegistering | undefined = undefined,
        registry: BuildOutputBuilderRegistry = new BuildOutputBuilderRegistry(pokieVersion),
    ) {
        this.importer = importer;
        this.exporter = exporter;
        this.loadBlueprint = loadBlueprint;
        this.writeFile = writeFile;
        this.resolveProject = resolveProject;
        this.checkDestination = checkDestination;
        this.registerImport = registerImport;
        this.registry = registry;
    }

    public getName(): string {
        return "par";
    }

    public getDescription(): string {
        return 'Import or export a game design as a PAR sheet workbook ("pokie par import <input.xlsx>" / "pokie par export <design.json>").';
    }

    public getCommanderCommand(): Command {
        return this.buildCommand();
    }

    // This is deliberately the same source preflight as executeExport, without either its
    // destination check or exporter call, for `pokie build --target parWorkbook --dry-run`.
    public validateExportSource(blueprintPath: string): void {
        const blueprint = this.loadBlueprint(blueprintPath);
        const errors = prepareBlueprintForParSheetExport(blueprint).issues.filter((issue) => issue.severity === "error");
        if (errors.length > 0) {
            throw new Error(
                `The GameBlueprint source does not satisfy the PAR workbook export contract: ${errors.map((issue) => `${issue.code}: ${issue.message}`).join("; ")} ` +
                "Next: fix the listed Blueprint errors, then prepare the export again.",
            );
        }
    }

    // Two ordinary-word verbs ("import"/"export") sharing one parent Commander instance — real nested
    // subcommands (see cli/commands/internal/CommanderCliAdapter.ts), so Commander itself both
    // dispatches by exact verb name and validates each verb's own args/options. The messages passed
    // to translateCommanderError are picked per-verb (from args[0], read before parsing) since a
    // structural error caught at the shared parent.parseAsync() call doesn't otherwise say which
    // subcommand it came from; an empty/unrecognized verb falls back to the plain USAGE the original
    // hand-rolled switch's own `default` case threw.
    public run(args: string[]): Promise<number> {
        // An empty argv has no verb for Commander to dispatch on at all; rather than lean on
        // Commander's own incidental "commander.help" throw for this (still handled below via
        // noCommand, e.g. for "pokie par help"), reject it explicitly up front with the same plain
        // USAGE the original hand-rolled switch's own `default` case threw.
        if (args.length === 0) {
            return Promise.reject(new Error(USAGE));
        }

        const exitCodeRef = {value: 0};
        const parent = this.buildCommand(exitCodeRef);
        const verb = args[0];
        let verbMessages: CommanderErrorMessages = {};
        if (verb === "import") {
            verbMessages = {
                missingArgument: IMPORT_USAGE,
                unknownOption: (flag) => `Unknown option "${flag}". ${IMPORT_USAGE}`,
                optionMissingArgument: (flag) => {
                    if (flag === "--out") return `--out requires a file path. ${IMPORT_USAGE}`;
                    if (flag === "--format") return `--format only supports "json". ${IMPORT_USAGE}`;
                    return `Unknown option "${flag}". ${IMPORT_USAGE}`;
                },
            };
        } else if (verb === "export") {
            verbMessages = {
                missingArgument: EXPORT_USAGE,
                unknownOption: (flag) => `Unknown option "${flag}". ${EXPORT_USAGE}`,
                optionMissingArgument: (flag) => (flag === "--out" ? `--out requires a file path. ${EXPORT_USAGE}` : `Unknown option "${flag}". ${EXPORT_USAGE}`),
            };
        }

        return parent
            .parseAsync(args, {from: "user"})
            .then(() => exitCodeRef.value)
            .catch((error: unknown) => {
                if (isCommanderHelpDisplay(error)) {
                    return 0;
                }
                throw translateCommanderError(error, {...verbMessages, unknownCommand: USAGE, noCommand: USAGE});
            });
    }

    /** Executes the exact generic-import operation prepared by ImportCommand. */
    public runPreparedImport(
        source: PokieProject,
        plan: ImportOutputPlan,
        inputPath: string,
        outPath: string,
        format: ImportFormat = "summary",
    ): Promise<number> {
        this.planner.assertImportOutputPlanCurrent(plan, source, outPath);
        return this.executeImport(inputPath, outPath, format, {source, plan});
    }

    // Builds the exact Commander tree run() itself parses argv with -- the same object graph both
    // getCommanderCommand() (for help-coverage introspection) and run() (for real parsing) use, so the
    // two can never drift apart. `exitCodeRef` is written by whichever verb's action actually runs;
    // run() supplies its own real box and reads it back once parsing resolves, while
    // getCommanderCommand() never parses this tree at all, so its own default box is never read.
    private buildCommand(exitCodeRef: {value: number} = {value: 0}): Command {
        const parent = createCommanderCliCommand("par").description(this.getDescription());

        parent
            .command("import")
            .description("Import a PAR sheet XLSX workbook into a GameBlueprint JSON file.")
            .argument("<input.xlsx>", "an existing PAR sheet workbook")
            .argument("[excess...]", "rejected if present -- this verb takes no further positionals")
            .option("--out <blueprint.json>", "output path (default: <input.xlsx> with a .blueprint.json extension)", parseNonEmptyPathOption("--out", IMPORT_USAGE))
            .option("--format <value>", "only \"json\" is supported (default: a human-readable summary)", (value: string): ImportFormat => {
                if (value !== "json") {
                    throw new Error(`--format only supports "json". ${IMPORT_USAGE}`);
                }
                return "json";
            }, "summary" as ImportFormat)
            .option("--dry-run", "preview the prepared import without writing anything")
            .action(async (inputPath: string, excess: string[], options: {out?: string; format: ImportFormat; dryRun?: boolean}) => {
                if (excess.length > 0) {
                    throw new Error(`Unknown option "${excess[0]}". ${IMPORT_USAGE}`);
                }
                const outPath = options.out ?? defaultBlueprintPath(inputPath);
                if (options.dryRun && this.usesDefaultRegistryLifecycle()) {
                    assertBlueprintImportDestination(outPath);
                    const source = await this.prepareImportSource(inputPath);
                    const plan = await this.registry.preparePlan(source, "blueprint", {destinationPath: outPath});
                    await this.registry.validate("blueprint", source, plan);
                    console.log(`Dry run -- would import PAR workbook "${source.rootPath}" to "${outPath}" (file destination). No files written.`);
                    this.printPreparedPlan(plan);
                    console.log(`Evidence: generated beside the imported Blueprint at "${outPath}.conversion-evidence.json"; lossless eligibility is determined from the workbook's Meta/hash and explicit import facts.`);
                    exitCodeRef.value = 0;
                    return;
                }
                exitCodeRef.value = await this.executeImport(inputPath, outPath, options.format);
            });

        parent
            .command("export")
            .description("Export a GameBlueprint JSON config to a PAR sheet XLSX workbook.")
            .argument("<config.json>", "an existing GameBlueprint JSON config")
            .argument("[excess...]", "rejected if present -- this verb takes no further positionals")
            .option("--out <output.xlsx>", "output path (default: <config.json> with a .par.xlsx extension)", parseNonEmptyPathOption("--out", EXPORT_USAGE))
            .option("--dry-run", "preview the prepared export without writing anything")
            .action(async (blueprintPath: string, excess: string[], options: {out?: string; dryRun?: boolean}) => {
                if (excess.length > 0) {
                    throw new Error(`Unknown option "${excess[0]}". ${EXPORT_USAGE}`);
                }
                const outPath = options.out ?? defaultParSheetPath(blueprintPath);
                assertParWorkbookDestination(outPath);
                if (options.dryRun) {
                    const prepared = this.prepareDescriptorExportOperation(blueprintPath, outPath);
                    await prepared.validate();
                    const materialization = prepareBlueprintForParSheetExport(this.loadBlueprint(blueprintPath));
                    console.log(`Dry run -- would export PAR workbook "${blueprintPath}" to "${outPath}" (file destination). No files written.`);
                    this.printPreparedPlan(prepared.plan);
                    for (const issue of materialization.issues.filter((issue) => issue.severity !== "error")) {
                        console.log(`Write boundary: ${issue.code}: ${issue.message}`);
                    }
                    return;
                }
                exitCodeRef.value = await this.executeExport(blueprintPath, outPath);
            });

        return parent;
    }

    private async executeImport(
        inputPath: string,
        outPath: string,
        format: ImportFormat,
        prepared?: {readonly source: PokieProject; readonly plan: ImportOutputPlan},
    ): Promise<number> {
        assertBlueprintImportDestination(outPath);
        if (prepared === undefined) {
            // `par import` is a public import entry point in its own right.  Do
            // not let its legacy spelling take a separate read/write path from
            // `pokie import`: bind the reader and atomic writer to one prepared
            // exchange-import operation before either can run.
            const source = await this.prepareImportSource(inputPath);
            if (this.usesDefaultRegistryLifecycle()) {
                const plan = await this.registry.preparePlan(source, "blueprint", {destinationPath: outPath});
                const cancellation = createCliImportCancellation();
                let result;
                try {
                    result = await this.registry.executePlan(plan, source, outPath, {signal: cancellation.signal});
                } finally {
                    cancellation.cleanup();
                }
                const evidence = JSON.parse(await fs.promises.readFile(result.conversionEvidencePath!, "utf8")) as {
                    provenance?: unknown;
                    metaSheet?: unknown;
                    issues?: ValidationIssue[];
                    facts?: unknown;
                    losslessEligible?: boolean;
                    importedBlueprintHash?: string;
                    provenanceHashMatches?: boolean;
                };
                if (format === "json") {
                    // Keep the documented importer JSON shape even though the
                    // shared registry owns durable publication.  Read only
                    // the just-published operation-owned records; do not
                    // re-import the workbook after the prepared plan ran.
                    console.log(JSON.stringify({
                        blueprint: JSON.parse(await fs.promises.readFile(result.outputPath, "utf8")),
                        provenance: evidence.provenance,
                        issues: evidence.issues ?? [],
                        conversionEvidence: {
                            metaSheet: evidence.metaSheet,
                            facts: evidence.facts ?? [],
                            losslessEligible: evidence.losslessEligible ?? false,
                            importedBlueprintHash: evidence.importedBlueprintHash,
                            provenanceHashMatches: evidence.provenanceHashMatches ?? false,
                        },
                    }, null, 4));
                    return 0;
                }
                const printedIssues = new Set<string>();
                for (const issue of evidence.issues ?? []) {
                    const key = JSON.stringify([issue.severity, issue.code, issue.path, issue.message]);
                    if (printedIssues.has(key)) continue;
                    printedIssues.add(key);
                    console.log(`  ${issue.severity}  ${issue.code}: ${issue.message}`);
                }
                console.log(`Imported "${source.rootPath}" to "${result.outputPath}" with conversion evidence "${result.conversionEvidencePath}".`);
                return 0;
            }
            const plan = this.planner.planImportOutput(source, "blueprint", outPath);
            return this.executeImport(inputPath, outPath, format, {source, plan});
        }
        const cancellation = createCliImportCancellation();
        const execution = await this.planner.executeImportOutputPlan(prepared.plan, prepared.source, outPath, {
            read: () => this.importer.importFromFile(inputPath),
            canPublish: (result) => result.issues.every((issue) => issue.severity !== "error"),
            assertDestinationAvailable: () => this.assertDestinationIsAvailable(inputPath, outPath),
            // Return the allocated path, not merely the writer's diagnostic,
            // so the prepared import has an unambiguous rollback target if a
            // later lifecycle phase is cancelled or fails.
            publish: (result) => {
                this.writeFile(outPath, `${JSON.stringify(result.blueprint, null, 4)}\n`);
                return outPath;
            },
            signal: cancellation.signal,
            register: this.registerImport,
            rollback: (publishedPath) => fs.rmSync(publishedPath, {force: true}),
            cleanup: () => cancellation.cleanup(),
        });
        return this.reportAndPublishImport(inputPath, outPath, format, execution.read, execution.published, undefined);
    }

    private usesDefaultRegistryLifecycle(): boolean {
        return this.importer instanceof ParSheetImporter && this.writeFile === writeBlueprintFileAtomically;
    }

    private printPreparedPlan(plan: import("@fromstan/pokie").FormatConversionPlan): void {
        console.log(`Conversion plan: ${plan.steps.map((step) => `${step.choice} ${step.kind}`).join(" → ") || "no executable steps"}.`);
        console.log(`Final destination: ${plan.target.canonicalLocation ?? "selected destination"} (${plan.preflight.destinationKind}).`);
        for (const step of plan.steps) {
            console.log(`Intermediate: ${step.choice} ${step.output.kind}${step.output.canonicalLocation === undefined ? "" : ` at ${step.output.canonicalLocation}`}.`);
        }
        const parImportLosses = plan.steps.filter((step) => step.kind === "importParWorkbook").flatMap((step) => step.losses ?? []);
        if (parImportLosses.length > 0) console.log(`PAR import boundary: ${parImportLosses.join(" ")}`);
        if (plan.preflight.losses.length > 0) console.log(`Data boundary: ${plan.preflight.losses.join(" ")}`);
    }

    private async prepareImportSource(inputPath: string): Promise<PokieProject> {
        const project = await this.resolveProject.resolve(inputPath);
        if (project === undefined) {
            // The importer remains the authority for workbook-format diagnostics.
            // Model that legacy exchange input explicitly, rather than allowing
            // an unplanned reader/writer fallback outside the planner lifecycle.
            return {
                type: "parWorkbook",
                rootPath: path.resolve(inputPath),
                capabilities: PROJECT_TYPE_CAPABILITIES.parWorkbook,
                provenance: "legacy PAR exchange input",
            };
        }
        if (project.type === "parWorkbook") return project;
        const diagnostic = describeUnsupportedProjectOperation(project, PAR_IMPORT_OPERATION);
        if (diagnostic !== undefined) throw new UnsupportedProjectOperationError(diagnostic);
        throw new Error(`"${inputPath}" is not a recognized PAR workbook.`);
    }

    /** Presents the terminal result only; prepared imports have already run their reader/publisher lifecycle. */
    private reportAndPublishImport(
        inputPath: string,
        outPath: string,
        format: ImportFormat,
        result: Awaited<ReturnType<ParSheetImporting["importFromFile"]>>,
        published?: boolean,
        writeResult?: void | BlueprintFileWriteResult,
    ): number {
        const errors = result.issues.filter((issue) => issue.severity === "error");
        const warnings = result.issues.filter((issue) => issue.severity === "warning");
        const information = result.issues.filter((issue) => issue.severity === "info");

        if (format === "json") {
            console.log(JSON.stringify(result, null, 4));
        } else {
            this.printImportSummary(inputPath, result.blueprint, errors, warnings, information);
        }

        if (errors.length > 0) {
            return 1;
        }

        // Import diagnostics take precedence over output conflicts: a malformed workbook must still
        // explain what to repair, and it has not attempted any output write at this point. Once the
        // workbook is valid, enforce the exact source-alias/no-overwrite policy artifact builds use.
        if (published === undefined) {
            this.assertDestinationIsAvailable(inputPath, outPath);
            writeResult = this.writeFile(outPath, `${JSON.stringify(result.blueprint, null, 4)}\n`);
        }
        if (writeResult?.status === "conflict") {
            // writeBlueprintFileAtomically closes the small race after the preflight check. Re-read
            // the shared policy for the same actionable diagnostic a non-racing conflict receives.
            this.assertDestinationIsAvailable(inputPath, outPath);
            throw new Error(`"${outPath}" became occupied while importing; choose a different --out path and try again.`);
        }
        if (format !== "json") {
            console.log(`\nWrote blueprint to "${outPath}".`);
        }
        return 0;
    }

    private async executeExport(blueprintPath: string, outPath: string): Promise<number> {
        const cancellation = createCliImportCancellation();
        const prepared = this.prepareDescriptorExportOperation(blueprintPath, outPath, cancellation.signal);
        const execution = await this.planner.executeConversionPlan(prepared.plan, prepared.execution).finally(cancellation.cleanup);
        const issues = execution.published ? execution.publication! : execution.read.issues;
        const errors = issues.filter((issue) => issue.severity === "error");
        const warnings = issues.filter((issue) => issue.severity === "warning");
        const information = issues.filter((issue) => issue.severity === "info");

        if (errors.length > 0) {
            this.printExportErrors(blueprintPath, outPath, errors);
            return 1;
        }

        console.log(`Exported "${blueprintPath}" to "${outPath}".`);
        for (const issue of warnings) {
            console.log(`  warning  ${issue.code}: ${issue.message}`);
            if (issue.suggestion) {
                console.log(`    suggestion: ${issue.suggestion}`);
            }
        }
        for (const issue of information) {
            console.log(`  info     ${issue.code}: ${issue.message}`);
            if (issue.suggestion) {
                console.log(`    suggestion: ${issue.suggestion}`);
            }
        }

        return 0;
    }

    /** Returns format hooks for one immutable Blueprint-to-PAR operation. */
    // eslint-disable-next-line @typescript-eslint/member-ordering -- exposed as a format adapter for BuildCommand
    public prepareDescriptorExportOperation(blueprintPath: string, outPath: string, signal?: AbortSignal) {
        const currentSource = () => this.exportDescriptorSource(blueprintPath);
        let publication: ParSheetFilePublication | undefined;
        const rollback = () => rollbackArtifactPublication({publishedFileOwnership: publication === undefined ? [] : [publication]});
        return {plan: this.planner.planIdentity(currentSource(), "parWorkbook", {destinationPath: outPath}), validate: () => this.validateExportSource(blueprintPath), execution: {
            currentSource,
            read: () => {
                const blueprint = this.loadBlueprint(blueprintPath);
                return {blueprint, issues: prepareBlueprintForParSheetExport(blueprint).issues};
            },
            canPublish: (read) => read.issues.every((issue) => issue.severity !== "error"),
            assertDestinationAvailable: () => this.assertDestinationIsAvailable(blueprintPath, outPath),
            publish: async (read) => {
                publication = undefined;
                ensureArtifactDestinationParent(outPath);
                const issues = await this.exporter.exportToFile(read.blueprint, outPath, blueprintPath, {signal, includeMath: true, onPublication: owned => {
                    publication = owned;
                }});
                return issues;
            },
            rollback,
            cleanup: ({error}: {error?: unknown}) => error === undefined ? undefined : rollback(),
            ...(signal === undefined ? {} : {signal}),
        }};
    }

    private assertDestinationIsAvailable(sourcePath: string, destinationPath: string): void {
        const destination = this.checkDestination(sourcePath, destinationPath);
        if (!destination.available) {
            throw new Error(destination.message);
        }
    }

    private exportDescriptorSource(blueprintPath: string): import("@fromstan/pokie").OutputIdentity {
        const canonicalLocation = path.resolve(blueprintPath);
        return {
            kind: "blueprint",
            canonicalLocation,
            recognitionProvenance: "verified CLI Blueprint export descriptor",
            capabilities: PROJECT_TYPE_CAPABILITIES.blueprint,
            configurationProvenance: {configurationHash: computeBuildInputHash([canonicalLocation])},
        };
    }

    private printExportErrors(blueprintPath: string, outPath: string, errors: ValidationIssue[]): void {
        console.error(`Could not export "${blueprintPath}" to "${outPath}" (${errors.length} error(s)):`);
        for (const issue of errors) {
            console.error(`  - ${issue.code}: ${issue.message}`);
            if (issue.suggestion) {
                console.error(`    suggestion: ${issue.suggestion}`);
            }
        }
    }

    private printImportSummary(
        inputPath: string,
        blueprint: GameBlueprint,
        errors: ValidationIssue[],
        warnings: ValidationIssue[],
        information: ValidationIssue[],
    ): void {
        console.log(`Imported "${inputPath}"`);
        console.log(`  game             ${blueprint.info.name} (id: "${blueprint.info.id}", v${blueprint.info.version})`);
        console.log(`  reels x rows     ${blueprint.reels} x ${blueprint.rows}`);
        console.log(`  symbols          ${blueprint.symbols.length}`);

        if (warnings.length > 0) {
            console.log(`\nWarnings (${warnings.length}):`);
            for (const issue of warnings) {
                console.log(`  - ${issue.code}: ${issue.message}`);
                if (issue.suggestion) {
                    console.log(`    suggestion: ${issue.suggestion}`);
                }
            }
        }
        if (information.length > 0) {
            console.log("\nIntegrity information:");
            for (const issue of information) {
                console.log(`  - ${issue.code}: ${issue.message}`);
                if (issue.suggestion) {
                    console.log(`    suggestion: ${issue.suggestion}`);
                }
            }
        }
        if (errors.length > 0) {
            console.log(`\nErrors (${errors.length}):`);
            for (const issue of errors) {
                console.log(`  - ${issue.code}: ${issue.message}`);
                if (issue.suggestion) {
                    console.log(`    suggestion: ${issue.suggestion}`);
                }
            }
        }
    }

}

function defaultBlueprintPath(inputPath: string): string {
    const base = path.basename(inputPath, path.extname(inputPath));
    return path.join(path.dirname(inputPath), `${base}.blueprint.json`);
}

function defaultParSheetPath(blueprintPath: string): string {
    const base = path.basename(blueprintPath).replace(/\.blueprint\.json$/i, "").replace(/\.json$/i, "");
    return path.join(path.dirname(blueprintPath), `${base}.par.xlsx`);
}
