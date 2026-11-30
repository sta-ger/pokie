import {
    BuildOutputBuilderRegistry,
    FormatConversionPlanner,
    type FormatConversionExecution,
    type FormatConversionExecutionResult,
    type ValidationIssue,
    BuildConflictError,
    type BuildOutputOptions,
    type FormatConversionPlan,
    OutputFormat,
    ADVERTISED_BUILD_TARGETS,
    computeFreeGamesExactRtp,
    computeGameBlueprintHash,
    describeFormatConversionPlanDiagnostic,
    buildGameBuildInfo,
    detectSourceFeatureScope,
    GameBlueprint,
    GameBlueprintValidating,
    GameBlueprintValidator,
    loadGameBlueprint,
    loadPokieGame,
    ManagedOutcomeProjectService,
    ManagedOutcomeProjectServicing,
    OutcomeLibraryFolderReader,
    PokieProject,
    ProjectResolving,
    ProjectTargetResolver,
    releasePokieGame,
    resolveReelStripGeneration,
    StakeProjectionExportService,
} from "@fromstan/pokie";
import {Command} from "commander";
import path from "path";
import fs from "fs";
import {OutcomeLibraryCommand} from "./OutcomeLibraryCommand.js";
import {StakeEngineCommand} from "./StakeEngineCommand.js";
import {ParCommand} from "./ParCommand.js";
import {CliCommandHandling} from "../CliCommandHandling.js";
import {createCommanderCliCommand, isCommanderHelpDisplay, translateCommanderError} from "./internal/CommanderCliAdapter.js";
import {parseNonEmptyPathOption} from "./internal/parseNonEmptyPathOption.js";
import {quoteShellArgument} from "./internal/quoteShellArgument.js";

// The complete product matrix: every OutputFormat is selectable through
// one registry.  WASM is deliberately not a second build command.
const TARGET_TYPES: readonly OutputFormat[] = ADVERTISED_BUILD_TARGETS;

const USAGE = "Usage: pokie build <project> --target <format> [--exact | --sample <n> --seed <string>] [--out <path>] [--dry-run] [--portable]";
const TARGET_LABELS: Record<OutputFormat, string> = {
    blueprint: "game design JSON",
    tsPackage: "TypeScript game package",
    outcomeLibrary: "outcome table / Outcome Library",
    stakeAdapter: "Stake Engine export",
    parWorkbook: "PAR workbook",
    wasm: "portable WASM build",
};
const TARGET_HINT = `--target must be one of: ${TARGET_TYPES.map(target => `${target} (${TARGET_LABELS[target]})`).join(", ")}.`;
const PROJECT_HINT =
    "<project> is the source POKIE should open: a Game design (Blueprint) JSON file, game package folder, " +
    "Outcome Library folder, PAR workbook, Stake Engine export or WASM build. It does not have to be a directory. " +
    'Run "pokie build --help" for the supported conversions.';
// parWorkbook is the one target whose artifact is a single file rather than a directory (see
// assertBuildDestinationAvailable's own "file"/"directory" split) -- its default destination needs a real
// file extension, every other target's default is just a bare directory name.
const PAR_WORKBOOK_DEFAULT_EXTENSION = ".xlsx";
const WASM_DEFAULT_EXTENSION = ".wasm";

type PokieProjectForBuild = Pick<PokieProject, "type" | "rootPath">;
type ScopeGeneratorSummary = {
    readonly strategy: string;
    readonly sampledRawCount: number | string;
    readonly totalOutcomeSpaceSize: number | string;
    readonly sourceFeatures?: readonly string[];
};
type ScopeModeSummary = {
    readonly modeName: string;
    readonly outcomeCount?: number;
    readonly analysis?: {readonly rtp?: number};
    readonly generator?: ScopeGeneratorSummary;
};
type ScopeManifestSummary = {readonly modes: readonly ScopeModeSummary[]};

type BuildOptions = {target?: OutputFormat; out?: string; dryRun?: boolean; exact?: boolean; sample?: bigint; seed?: string; portable?: boolean; details?: boolean};

function parsePositiveBigIntOption(value: string, flag: string): bigint {
    if (!(/^[0-9]+$/).test(value) || BigInt(value) <= BigInt(0)) {
        throw new Error(`${flag} must be a positive integer. ${USAGE}`);
    }
    return BigInt(value);
}

export class BuildCommand implements CliCommandHandling {
    private readonly pokieVersion: string;
    private readonly loadBlueprint: (filePath: string) => unknown;
    private readonly validator: GameBlueprintValidating;
    private readonly resolveProject: ProjectResolving;
    private readonly registry: BuildOutputBuilderRegistry;
    private readonly stakeProjection: StakeProjectionExportService;
    private readonly pokiePackageRoot: string | undefined;

    constructor(
        pokieVersion: string,
        loadBlueprint?: (filePath: string) => unknown,
        validator?: GameBlueprintValidating,
        resolveProject?: ProjectResolving,
        registry?: BuildOutputBuilderRegistry,
        managedOutcomeProjects?: ManagedOutcomeProjectServicing,
        pokiePackageRoot?: string,
    ) {
        const projectResolver = resolveProject ?? new ProjectTargetResolver();
        this.pokieVersion = pokieVersion;
        this.loadBlueprint = loadBlueprint ?? loadGameBlueprint;
        this.validator = validator ?? new GameBlueprintValidator();
        this.resolveProject = projectResolver;
        this.registry = registry ?? new BuildOutputBuilderRegistry(pokieVersion, undefined, managedOutcomeProjects ?? new ManagedOutcomeProjectService(projectResolver));
        this.stakeProjection = new StakeProjectionExportService(this.registry);
        this.pokiePackageRoot = pokiePackageRoot === undefined ? undefined : path.resolve(pokiePackageRoot);
    }

    public getName(): string {
        return "build";
    }

    public getDescription(): string {
        return (
            'Build a game package or another output from a game design ("pokie build <project> --target <format>"). ' +
            "Supported formats include a TypeScript game package, an outcome library, a Stake Engine export, a PAR workbook and a WASM build. " +
            'Run "pokie build --help" for the full list. --dry-run validates and previews without writing anything.'
        );
    }

    public getCommanderCommand(): Command {
        return this.buildCommand();
    }

    public run(args: string[]): Promise<number> {
        const exitCodeRef = {value: 0};
        const command = this.buildCommand(exitCodeRef);

        return command
            .parseAsync(args, {from: "user"})
            .then(() => exitCodeRef.value)
            .catch((error: unknown) => {
                if (isCommanderHelpDisplay(error)) {
                    return 0;
                }
                throw translateCommanderError(error, {
                    missingArgument: `${USAGE}\n${PROJECT_HINT}`,
                    unknownOption: (flag) => `Unknown option "${flag}". ${USAGE}`,
                    optionMissingArgument: (flag) => {
                        if (flag === "--target") return `--target requires a value. ${TARGET_HINT}`;
                        if (flag === "--out") return `--out requires a path. ${USAGE}`;
                        if (flag === "--sample") return `--sample must be a positive integer. ${USAGE}`;
                        if (flag === "--seed") return `--seed requires a value. ${USAGE}`;
                        return `Unknown option "${flag}". ${USAGE}`;
                    },
                });
            });
    }

    // The exact Commander tree run() itself parses argv with -- see getCommanderCommand()'s own use for
    // --help coverage. A single default action (no subcommands): "build" no longer has a "random" verb --
    // first-class random generation lives on "pokie create --random" instead (see CreateCommand), which
    // writes a Blueprint Project this command can then build like any other.
    private buildCommand(exitCodeRef: {value: number} = {value: 0}): Command {
        return createCommanderCliCommand("build")
            .description(this.getDescription())
            .argument("<project>", PROJECT_HINT)
            .argument("[excess...]", "rejected if present -- this command takes no further positionals")
            .option(
                "--target <format>",
                TARGET_HINT,
                (value: string) => {
                    if (!TARGET_TYPES.includes(value as OutputFormat)) {
                        throw new Error(`Unknown --target "${value}". ${TARGET_HINT}`);
                    }
                    return value as OutputFormat;
                },
            )
            .option("--out <path>", "where to write the build output (default: a <target>-named sibling of <project>)", parseNonEmptyPathOption("--out", USAGE, "output"))
            .option(
                "--exact",
                "explicitly request full Outcome Library enumeration; large managed Blueprint/package Outcome builds otherwise use deterministic capped sampling (only valid with --target outcomeLibrary)",
            )
            .option("--sample <n>", "directly perform n deterministic Outcome Library draws (requires --seed; only valid with --target outcomeLibrary)", (value: string): bigint => parsePositiveBigIntOption(value, "--sample"))
            .option("--seed <string>", "deterministic seed for --sample")
            .option("--dry-run", "validate and preview without writing anything")
            .option("--details", "print every package-extraction field and comparison boundary; default prints a summary")
            .option("--portable", "write a portable @fromstan/pokie version range instead of a local file: link for a tsPackage")
            .action(async (projectPath: string, excess: string[], options: BuildOptions) => {
                // An empty-string positional ("pokie build ''") is present as far as Commander's own
                // required-argument check is concerned, but is treated the same as an entirely missing one --
                // same convention the old <config.json>-only grammar used.
                if (!projectPath || excess.length > 0) {
                    throw new Error(excess.length > 0 ? `Unknown option "${excess[0]}". ${USAGE}` : `${USAGE}\n${PROJECT_HINT}`);
                }
                exitCodeRef.value = await this.execute(projectPath, options);
            });
    }

    private async execute(projectPath: string, options: BuildOptions): Promise<number> {
        // --target is checked before ever resolving `projectPath` -- a pure argv-shape problem (like a
        // missing positional or an unknown option), so reporting it never needs the filesystem I/O resolving
        // a project requires, the same "invalid argv is always side-effect-free" contract every other
        // CLI_CONTRACT_CASES "invalid" case already relies on. --out has no such shortcut: omitting it is
        // valid argv (see resolveDestination below), so it's never checked here at all.
        if (options.target === undefined) {
            throw new Error(`--target is required. ${TARGET_HINT}\n\n${USAGE}`);
        }
        if (options.portable && options.target !== "tsPackage") {
            throw new Error(`--portable is only valid with --target tsPackage; it does not affect a ${options.target} artifact. ${USAGE}`);
        }
        const generation = this.outcomeLibraryGeneration(options);
        // The generated package defaults to a relative local runtime link so it installs and runs next
        // to the checkout that built it. --portable selects the version-range dependency instead, and
        // clears any root configured by an earlier run on a reused command instance.
        this.registry.withRuntimePackageRoot(options.portable ? undefined : this.pokiePackageRoot);

        const project = await this.resolveProject.resolve(projectPath);
        if (project === undefined) {
            // Only an ordinary non-match reaches descriptor adapters. Resolver diagnostics
            // (malformed, ambiguous, unsupported) propagate unchanged above.
            if (options.target === "outcomeLibrary" || options.target === "stakeAdapter" || options.target === "parWorkbook") {
                if (generation !== undefined) throw new Error("--exact/--sample/--seed require a recognized generation source, not a standalone descriptor.");
                const descriptorOut = options.out ?? this.resolveDestination(projectPath, options.target);
                this.assertFileTargetExtension(options.target, descriptorOut);
                return this.buildDescriptor(projectPath, options.target, descriptorOut, options.dryRun ?? false, options.details ?? false);
            }
            throw new Error(`"${projectPath}" was not recognized as a POKIE project.\n\n${PROJECT_HINT}`);
        }

        const target = options.target;
        const out = options.out ?? this.resolveDestination(project.rootPath, target);
        this.assertFileTargetExtension(target, out);
        const conversionPlan = await this.runWithArtifactLifecycle(async lifecycle => {
            const conversionPlan = target === "stakeAdapter"
                ? await this.stakeProjection.prepare(project, out, {...lifecycle, outcomeLibraryGeneration: generation})
                : await this.registry.preparePlan(project, target, {destinationPath: out, outcomeLibraryGeneration: generation, signal: lifecycle.signal});
            if (conversionPlan.status === "unavailable") {
                if (conversionPlan.packageExtraction) this.printExtraction(conversionPlan.packageExtraction, options.details ?? false);
                const compatibility = describeFormatConversionPlanDiagnostic(conversionPlan);
                const message = conversionPlan.diagnostic!.message;
                // describeFormatConversionPlanDiagnostic already expands an unsupported boundary
                // into "<message> Next: <recovery>"; appending the same pair again printed every WASM
                // conversion rejection twice.
                if (compatibility !== undefined && (compatibility.startsWith(message) || conversionPlan.diagnostic!.code === "missing-capability")) {
                    throw new Error(compatibility);
                }
                throw new Error(`${message} Next: ${conversionPlan.diagnostic!.recovery}${compatibility === undefined ? "" : `\n${compatibility}`}`);
            }
            if (conversionPlan.status === "conflict") {
                throw new Error(describeDestinationConflict(target, conversionPlan.diagnostic!.message));
            }

            if (options.dryRun) {
                // Blueprint -> tsPackage retains its richer command-owned preview below, which validates the
                // injected Blueprint reader/validator and renders the complete generated-package summary.
                // Every other supported cell must validate its own registry source/artifact contract before
                // the generic dry-run branch can claim success.
                if (!(target === "tsPackage" && project.type === "blueprint")) {
                    if (target === "stakeAdapter") await this.stakeProjection.validate(project, conversionPlan);
                    else await this.registry.validate(target, project, conversionPlan, lifecycle);
                }
            }
            return conversionPlan;
        });

        if (options.target === "tsPackage" && project.type === "blueprint") {
            return this.buildTsPackageFromBlueprint(project, out, options.dryRun ?? false, conversionPlan, options.portable === true, options.details ?? false);
        }

        return this.buildArtifact(options.target, project, out, options.dryRun ?? false, generation, conversionPlan, options.details ?? false);
    }

    // Descriptor readers remain format adapters. Build owns the prepared planner operation,
    // including dry-run source/destination validation and the same SIGINT lifecycle as projects.
    private async buildDescriptor(source: string, target: OutputFormat, destination: string, dryRun: boolean, details: boolean): Promise<number> {
        let result: {readonly published: boolean; readonly issues: readonly ValidationIssue[]};
        try {
            result = await this.runWithArtifactLifecycle(async ({signal}) => {
                if (target === "outcomeLibrary") {
                    const prepared = new OutcomeLibraryCommand(this.pokieVersion).prepareDescriptorBuildOperation(source, destination, signal);
                    const execution = await this.executeDescriptorOperation(prepared, dryRun, details);
                    return {published: execution?.published === true && execution.publication?.index !== undefined, issues: execution?.publication?.issues ?? []};
                } else if (target === "stakeAdapter") {
                    const prepared = new StakeEngineCommand(this.pokieVersion).prepareDescriptorExportOperation(source, destination, signal);
                    const execution = await this.executeDescriptorOperation(prepared, dryRun, details);
                    return {published: execution?.published === true && execution.publication?.info !== undefined, issues: execution?.publication?.issues ?? []};
                } else {
                    const prepared = new ParCommand(this.pokieVersion).prepareDescriptorExportOperation(source, destination, signal);
                    const execution = await this.executeDescriptorOperation(prepared, dryRun, details);
                    return {published: execution?.published === true, issues: execution?.publication ?? execution?.read.issues ?? []};
                }
            });
        } catch (error) {
            if (error instanceof Error && (/already exists|source itself|destination|occupied/i).test(error.message)) {
                throw new Error(describeDestinationConflict(target, error.message));
            }
            // Keep detailed descriptor drift, provenance and reader failures intact.
            throw error;
        }
        const errors = result.issues.filter((issue) => issue.severity === "error");
        for (const issue of result.issues) {
            const print = issue.severity === "error" ? console.error : console.log;
            print(`  ${issue.severity}  ${issue.code}: ${issue.message}`);
            if (issue.suggestion !== undefined) print(`    suggestion: ${issue.suggestion}`);
        }
        if (errors.length > 0 || (!dryRun && !result.published)) {
            console.error(`Could not build "${target}" from "${source}" to "${destination}": ${errors.length > 0 ? `${errors.length} validation error(s).` : "publication was declined."}`);
            return 1;
        }
        console.log(dryRun
            ? `Dry run -- would build "${target}" from "${source}" to "${destination}". No files written.`
            : `Build output "${target}" built in "${destination}".`);
        return 0;
    }

    private async executeDescriptorOperation<ReadResult, PublishedResult>(
        prepared: {readonly plan: FormatConversionPlan; readonly validate: () => Promise<void> | void; readonly execution: FormatConversionExecution<ReadResult, PublishedResult>},
        dryRun: boolean,
        details = false,
    ): Promise<FormatConversionExecutionResult<ReadResult, PublishedResult> | undefined> {
        const planner = new FormatConversionPlanner();
        if (!dryRun) {
            return planner.executeConversionPlan(prepared.plan, prepared.execution);
        }
        await prepared.validate();
        await planner.executeConversionPlan<ReadResult, undefined>(prepared.plan, {
            ...prepared.execution,
            publish: () => Promise.resolve(undefined),
            rollback: () => Promise.resolve(undefined),
            register: undefined,
            cleanup: ({read, error}) => prepared.execution.cleanup?.({read, error}),
        });
        this.printPlanSummary(prepared.plan, details);
        return undefined;
    }

    // The default --out when it's omitted: a `target`-named sibling of the resolved project's own rootPath --
    // e.g. building "tsPackage" from "./blueprints/sample-slot.blueprint.json" defaults to
    // "./blueprints/tsPackage". Deterministic (same project + target always resolves to the same path) and
    // target-appropriate (the name itself says what got built there) without needing to load/inspect the
    // project's own contents (a blueprint's manifest.id, an outcome-library bundle's manifest, ...) just to
    // name a directory. Never collides with `rootPath` itself: a sibling name always differs from the resolved
    // project's own basename, so the existing conflict protections (assertBuildDestinationAvailable) are
    // the only thing standing between this default and an existing, unrelated file/directory of the same name.
    // POKIE recognizes file artifacts by their suffix (the same suffix "pokie inspect"/"validate" and
    // every later conversion use). Refuse to write a valid component/workbook under a path those
    // commands cannot recognize; the old behavior produced a file that POKIE itself rejected.
    private assertFileTargetExtension(target: OutputFormat, destination: string): void {
        const expected = ({
            parWorkbook: PAR_WORKBOOK_DEFAULT_EXTENSION,
            wasm: WASM_DEFAULT_EXTENSION,
            blueprint: ".json",
        } as Partial<Record<OutputFormat, string>>)[target];
        if (expected === undefined || path.extname(destination).toLowerCase() === expected) return;
        throw new Error(
            `--out for a ${target} artifact must be a file ending in "${expected}" (for example "result${expected}"); ` +
                `"${destination}" does not. Choose a recognized suffix so "pokie inspect" and "pokie validate" can reopen it.`,
        );
    }

    private resolveDestination(rootPath: string, target: OutputFormat): string {
        let siblingName: string = target;
        if (target === "parWorkbook") siblingName = `${target}${PAR_WORKBOOK_DEFAULT_EXTENSION}`;
        if (target === "wasm") siblingName = `game${WASM_DEFAULT_EXTENSION}`;
        if (target === "blueprint") siblingName = "blueprint.json";
        return path.join(path.dirname(rootPath), siblingName);
    }

    // The rich, well-known "pokie build" path: a GameBlueprint source built into a runnable tsPackage. The
    // actual build always goes straight through BuildOutputBuilderRegistry: TsPackageOutputBuilder owns the
    // load -> validate -> materialize reels -> generate sequence, so the CLI must not run a second, subtly
    // different copy before calling the registry. Dry runs are intentionally read-only previews and therefore
    // retain their own validation/materialization probe without producing an artifact.
    private async buildTsPackageFromBlueprint(
        project: PokieProject,
        out: string,
        dryRun: boolean,
        plan: FormatConversionPlan,
        portable = false,
        details = false,
    ): Promise<number> {
        if (dryRun) {
            const blueprint = this.loadBlueprint(project.rootPath);
            const issues = this.validator.validate(blueprint);
            const errors = issues.filter((issue) => issue.severity === "error");
            const warnings = issues.filter((issue) => issue.severity !== "error");

            for (const issue of warnings) {
                console.log(`  warning  ${issue.code}: ${issue.message}`);
            }

            if (errors.length > 0) {
                console.error(`Blueprint "${project.rootPath}" has ${errors.length} error(s):`);
                for (const issue of errors) {
                    console.error(`  - ${issue.code}: ${issue.message}`);
                }
                console.error(`\n${PROJECT_HINT}`);
                return 1;
            }

            const resolution = resolveReelStripGeneration(blueprint as GameBlueprint);
            if (!resolution.success) {
                console.error(`Blueprint "${project.rootPath}" could not generate its reel strips:`);
                for (const reel of resolution.reels.filter((candidate) => !candidate.success)) {
                    console.error(`  - reel ${reel.reelIndex} (seed ${reel.seed}): failed after ${reel.attemptsUsed} attempt(s)`);
                    const lastDiagnostic = reel.diagnostics[reel.diagnostics.length - 1];
                    for (const violation of lastDiagnostic?.violations ?? []) {
                        console.error(`      ${violation.constraintId}: ${violation.message}`);
                    }
                }
                console.error(`\n${PROJECT_HINT}`);
                return 1;
            }

            this.printDryRunSummary(blueprint as GameBlueprint, project.rootPath, out);
            this.printPlanSummary(plan, details);
            return 0;
        }

        let result: {readonly outputPath: string};
        try {
            result = await this.runWithArtifactLifecycle((lifecycle) => this.registry.executePlan(plan, project, out, lifecycle));
        } catch (error) {
            // Reel-strip constraints are an authored Blueprint condition, not an invocation failure.
            // The registry remains the only build path; this CLI boundary merely turns its structured
            // build diagnostic back into the conventional nonzero command result callers receive.
            if (isReelStripGenerationFailure(error)) {
                console.error(error.message);
                console.error(`\n${PROJECT_HINT}`);
                return 1;
            }
            if (error instanceof BuildConflictError) {
                throw new Error(describeDestinationConflict("tsPackage", error.message));
            }
            throw error;
        }

        // Reading provenance for the CLI summary happens only after the registry has produced the package;
        // it is not part of the Project -> Artifact execution path above.
        const blueprint = this.loadBlueprint(project.rootPath) as GameBlueprint;
        const info = (blueprint as GameBlueprint).info;
        const blueprintHash = computeGameBlueprintHash(blueprint);

        console.log("Build summary:");
        console.log(`  package root     ${result.outputPath}`);
        console.log(`  game             ${info.name} (id: "${info.id}", v${info.version})`);
        console.log(`  blueprint hash   ${blueprintHash}`);
        console.log(`  source           ${project.rootPath}`);

        const quotedOutputPath = quoteShellArgument(result.outputPath);
        console.log(`\nGame package "${info.name}" (id: "${info.id}") built in "${result.outputPath}".`);
        console.log(`Runnable packages execute game logic; exact outcome tables and paid-grid Stake conversion stay available from the source Blueprint.`);
        console.log(`\nNext:`);
        console.log(`  cd ${quotedOutputPath} && npm install`);
        console.log(`  pokie inspect ${quotedOutputPath}`);
        console.log(`  pokie validate ${quotedOutputPath}`);
        console.log(`  pokie sim ${quotedOutputPath} --rounds 10000 --seed demo --out sim.json`);
        console.log(`  pokie report sim.json`);
        console.log(`  pokie replay ${quotedOutputPath} --seed demo --round 1`);
        console.log(`  pokie dev ${quotedOutputPath}`);
        if (!portable) {
            console.log(`\nDependency note: package.json links to the POKIE installation that built it through a relative "file:" dependency, so the package is immediately loadable here.`);
            console.log(`  If this package will be copied or installed without that installation, rebuild with --portable (or install the fromstan-pokie tarball) before handing it off.`);
        }

        return 0;
    }

    // Every remaining target is dispatched to the shared registry. A Blueprint -> Outcome request is the one
    // managed lifecycle exception: the requested destination is generated, verified, registered and reopened as
    // the canonical Outcome Project before this method reports it; Blueprint -> Stake then reuses that record.
    private async buildArtifact(
        target: OutputFormat,
        project: PokieProject,
        out: string,
        dryRun: boolean,
        generation: BuildOutputOptions["outcomeLibraryGeneration"],
        plan: FormatConversionPlan,
        details = false,
    ): Promise<number> {
        if (dryRun) {
            console.log(`Dry run -- would build "${target}" from "${project.rootPath}" (${project.provenance}) to "${out}". No files written.`);
            this.printPlanSummary(plan, details);
            return 0;
        }

        let result;
        try {
            result = await this.runWithArtifactLifecycle((lifecycle) => target === "stakeAdapter"
                ? this.stakeProjection.execute(project, out, plan, {...lifecycle, ...(generation !== undefined ? {outcomeLibraryGeneration: generation} : {})})
                : this.registry.executePlan(plan, project, out, {...lifecycle, ...(generation !== undefined ? {outcomeLibraryGeneration: generation} : {})}));
        } catch (error) {
            if (error instanceof BuildConflictError) {
                throw new Error(describeDestinationConflict(target, error.message));
            }
            throw error;
        }

        console.log("Build summary:");
        const outputLabel = target === "blueprint" || target === "parWorkbook" || target === "wasm" ? "output file" : "output folder";
        console.log(`  ${outputLabel.padEnd(17)}${result.outputPath}`);
        console.log(`  target           ${target}`);
        console.log(`  source           ${project.rootPath}`);
        if (result.parConversion) this.printParConversion(result.parConversion);
        if (result.importedBlueprintPath !== undefined) console.log(`  imported Blueprint ${result.importedBlueprintPath}`);
        if (result.packageExtraction) this.printExtraction(result.packageExtraction, details);
        if (result.conversionEvidencePath !== undefined) console.log(`  conversion evidence ${result.conversionEvidencePath}`);
        const manifest = target === "outcomeLibrary"
            ? result.outcomeLibraryManifest ?? this.readOutcomeLibraryManifest(result.outputPath)
            : undefined;
        this.printOutcomeScope({...result, ...(manifest === undefined ? {} : {outcomeLibraryManifest: manifest})}, await this.sourceFeatureNames(project));
        await this.printExactFreeGamesRtp(target, project, {
            outputPath: result.outputPath,
            prerequisiteProjectRoots: result.prerequisiteProjectRoots,
        });

        const reusedElsewhere = result.reusedCompatibleProject === true &&
            result.requestedDestinationPath !== undefined &&
            path.resolve(result.outputPath) !== path.resolve(result.requestedDestinationPath);
        if (result.reusedCompatibleProject) {
            console.log(`  requested root   ${result.requestedDestinationPath}`);
            console.log(
                reusedElsewhere
                    ? "  outcome project  reused compatible registered project"
                    : "  outcome project  compatible registered outcome data republished at the requested root",
            );
        }

        console.log(
            reusedElsewhere
                ? `\nBuild output "${target}" reused compatible Outcome Project "${result.outputPath}" instead of writing "${result.requestedDestinationPath}".`
                : `\nBuild output "${target}" built in "${result.outputPath}".`,
        );

        return 0;
    }

    private async sourceFeatureNames(project: PokieProjectForBuild): Promise<readonly string[] | undefined> {
        if (project.type === "blueprint") {
            try {
                const blueprint = this.loadBlueprint(project.rootPath) as GameBlueprint;
                const laterSettling = new Set(["freeGames"]);
                const features = Object.keys(blueprint.mechanics ?? {})
                    .filter((key) => laterSettling.has(key) && Reflect.get(blueprint.mechanics as object, key) !== undefined)
                    .sort();
                return features.length === 0 ? undefined : features;
            } catch {
                return undefined;
            }
        }
        if (project.type === "tsPackage") {
            let game: Awaited<ReturnType<typeof loadPokieGame>> | undefined;
            try {
                game = await loadPokieGame(project.rootPath);
                return detectSourceFeatureScope(game, project.rootPath);
            } catch {
                return undefined;
            } finally {
                if (game !== undefined) await releasePokieGame(game).catch(() => undefined);
            }
        }
        return undefined;
    }

    private readOutcomeLibraryManifest(outputPath: string): ScopeManifestSummary | undefined {
        try {
            const parsed = JSON.parse(fs.readFileSync(path.join(outputPath, "index.json"), "utf-8")) as {modes?: unknown};
            if (!Array.isArray(parsed.modes)) return undefined;
            return {modes: parsed.modes as readonly ScopeModeSummary[]};
        } catch {
            return undefined;
        }
    }

    private printOutcomeScope(result: {
        readonly outcomeLibraryManifest?: {readonly modes: readonly {readonly modeName: string; readonly generator?: ScopeGeneratorSummary}[]};
        readonly stakeManifest?: {readonly modes: readonly {readonly name: string; readonly generator?: ScopeGeneratorSummary}[]};
    }, fallbackFeatures?: readonly string[]): void {
        const entries = result.stakeManifest?.modes.map((mode) => ({modeName: mode.name, generator: mode.generator}))
            ?? result.outcomeLibraryManifest?.modes.map((mode) => ({modeName: mode.modeName, generator: mode.generator}))
            ?? [];
        if (entries.length === 0) return;
        let sampled = false;
        let featureScope = false;
        for (const entry of entries) {
            const generator = entry.generator;
            const features = generator?.sourceFeatures ?? fallbackFeatures;
            if (generator === undefined) {
                console.log(`  coverage         ${entry.modeName}: coverage metadata unavailable`);
            } else if (generator.strategy === "exact") {
                console.log(`  coverage         ${entry.modeName}: exact enumeration (${generator.totalOutcomeSpaceSize} raw outcome(s))`);
            } else {
                sampled = true;
                console.log(`  coverage         ${entry.modeName}: sampled (${generator.sampledRawCount} deterministic draws from ${generator.totalOutcomeSpaceSize}); not exact`);
            }
            if ((features?.length ?? 0) > 0) {
                featureScope = true;
                console.log(`  feature scope    ${entry.modeName}: paid-spin only; later-settling feature(s) ${features!.join(", ")} are not included in these weights`);
            }
        }
        if (sampled) {
            console.log("  warning          a sampled Outcome Library is an estimate, not exact game RTP; build an exact Outcome Library first when the full space fits.");
        }
        if (featureScope) {
            console.log("  warning          whole-round RTP (including feature payouts) is not established by this source; use Simulation or exact feature derivation.");
        }
    }

    // An exact paid-spin library with the authored additive free-games shape carries enough information to
    // derive the whole-round RTP exactly. The build already owns that library and the source Blueprint, so
    // this is the natural place to show it; inspect/report stay lightweight and only point to the scope gap.
    private async printExactFreeGamesRtp(
        target: OutputFormat,
        project: PokieProject,
        result: {readonly outputPath: string; readonly prerequisiteProjectRoots?: readonly string[]},
    ): Promise<void> {
        if ((target !== "outcomeLibrary" && target !== "stakeAdapter") || project.type !== "blueprint") return;
        const libraryDir = target === "outcomeLibrary"
            ? result.outputPath
            : result.prerequisiteProjectRoots?.find((root) => fs.existsSync(path.join(root, "index.json")));
        if (libraryDir === undefined) return;
        const manifest = this.readOutcomeLibraryManifest(libraryDir);
        if (manifest === undefined) return;
        const mode = manifest.modes.find((candidate) =>
            (candidate.generator?.sourceFeatures ?? []).some((feature) => feature === "freeGames"));
        if (mode === undefined) return;

        if (mode.generator?.strategy !== "exact") {
            console.log("  feature math      whole-round RTP needs an exact paid-spin library; this build is sampled.");
            console.log('  feature next      rebuild with --exact, or use "pokie sim" / Studio exact math for a whole-round estimate.');
            return;
        }
        if ((mode.outcomeCount ?? 0) > 250_000) {
            console.log(`  feature math      exact whole-round derivation skipped for ${mode.outcomeCount} outcomes to avoid loading the full library; use Studio exact math or "pokie sim".`);
            return;
        }
        const baseRtp = mode.analysis?.rtp;
        if (typeof baseRtp !== "number" || !Number.isFinite(baseRtp)) {
            console.log("  feature math      exact whole-round RTP unavailable: the library index has no finite paid-spin RTP.");
            return;
        }

        let blueprint: GameBlueprint;
        try {
            blueprint = this.loadBlueprint(project.rootPath) as GameBlueprint;
        } catch {
            console.log("  feature math      exact whole-round RTP unavailable: the source Blueprint could not be read again.");
            return;
        }
        const maxFreeGames = blueprint.mechanics?.freeGames?.maxFreeGames;
        try {
            const library = await new OutcomeLibraryFolderReader().readLibrary(libraryDir, mode.modeName);
            const derived = computeFreeGamesExactRtp(library, baseRtp, maxFreeGames);
            const percent = (value: number): string => `${(value * 100).toFixed(4)}%`;
            if (derived.status === "available") {
                console.log(
                    `  feature math      ${mode.modeName}: exact whole-round RTP ${percent(derived.totalRtp)} ` +
                    `(paid-spin ${percent(derived.baseRtp)} + free games ${percent(derived.featureRtp)})`,
                );
                console.log(
                    `  feature details   trigger ${percent(derived.triggerProbability)}, ` +
                    `expected ${derived.expectedAward.toFixed(2)} free games / ${derived.expectedFreeSpins.toFixed(2)} incl. retriggers` +
                    `${derived.maxFreeGames === undefined ? ", additive retriggers" : `, capped at ${derived.maxFreeGames}`}`,
                );
            } else if (derived.status === "infinite") {
                console.log(`  feature math      ${mode.modeName}: exact whole-round RTP is unbounded — ${derived.reason}`);
            } else {
                console.log(`  feature math      ${mode.modeName}: exact whole-round RTP unavailable — ${derived.reason}`);
            }
        } catch (error) {
            console.log(`  feature math      exact whole-round RTP unavailable: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    // This is intentionally checked before resolving/loading a project: malformed sampled invocations are
    // argv errors, and a valid direct sample is threaded into the one registry-owned generation lifecycle.
    private outcomeLibraryGeneration(options: BuildOptions): BuildOutputOptions["outcomeLibraryGeneration"] {
        const hasGenerationOption = options.exact || options.sample !== undefined || options.seed !== undefined;
        if (!hasGenerationOption) return undefined;
        if (options.target !== "outcomeLibrary") {
            throw new Error(`--exact, --sample, and --seed are only valid with --target outcomeLibrary. ${USAGE}`);
        }
        if (options.exact && (options.sample !== undefined || options.seed !== undefined)) {
            throw new Error(`--exact cannot be combined with --sample or --seed. ${USAGE}`);
        }
        if (options.exact) return {exact: true};
        if (options.sample === undefined) {
            if (options.seed !== undefined) throw new Error(`--seed requires --sample <n>. ${USAGE}`);
            return undefined;
        }
        if (options.seed === undefined) throw new Error(`--sample requires --seed. ${USAGE}`);
        return {sampled: {sampleSize: options.sample, seed: options.seed}};
    }

    // The CLI's interactive cancellation surface is Ctrl+C.  It feeds the same AbortSignal as Studio
    // into the registry, so large Outcome/Stake publishes stop at their next cooperative progress boundary
    // instead of merely terminating the process after a final directory swap.  Progress is intentionally
    // throttled by message: outcome streaming may report every record, while the terminal only needs a
    // truthful phase/count update.
    private async runWithArtifactLifecycle<T>(run: (options: BuildOutputOptions) => Promise<T>): Promise<T> {
        const controller = new AbortController();
        let lastPhaseKey: string | undefined;
        let lastProgressAt = 0;
        let cancellationPrinted = false;
        const cancel = (): void => {
            if (!controller.signal.aborted) {
                console.log("Cancelling build…");
                controller.abort();
            }
        };
        process.once("SIGINT", cancel);
        // SIGTERM (a CI timeout, a supervisor, `kill`) is just as much a cancellation boundary as Ctrl+C;
        // let the registry remove its owned staging output instead of leaving a multi-hundred-MB partial.
        process.once("SIGTERM", cancel);
        try {
            return await run({
                signal: controller.signal,
                onProgress: (progress) => {
                    if (progress.status === "preflight") {
                        const count = progress.preflight?.estimatedItemCount;
                        const bytes = progress.preflight?.estimatedBytes;
                        console.log(
                            `Build check: ${count !== undefined ? `${count} estimated item(s)` : "item count unavailable"}` +
                                `${bytes !== undefined ? `, ${bytes} estimated bytes` : ""}` +
                                `${progress.preflight?.complexityWarning ? `. Warning: ${progress.preflight.complexityWarning}` : ""}`,
                        );
                    }
                    if (progress.message !== undefined) {
                        const now = Date.now();
                        const phaseKey = `${progress.status}|${progress.message}`;
                        // Phase changes are printed immediately; a long exact enumeration otherwise emits
                        // progress for every raw tuple. Keep the terminal readable while still showing that
                        // work is moving, instead of freezing on the first "5000/614656" line.
                        const phaseChanged = phaseKey !== lastPhaseKey;
                        const countDue = progress.completed !== undefined && now - lastProgressAt >= 2_000;
                        if (phaseChanged || countDue) {
                            lastPhaseKey = phaseKey;
                            lastProgressAt = now;
                            console.log(
                                `Build ${progress.status}: ${progress.message}` +
                                    `${progress.completed !== undefined ? ` (${progress.completed}${progress.total !== undefined ? `/${progress.total}` : ""}${progress.unit === undefined ? "" : ` ${progress.unit}`})` : ""}`,
                            );
                        }
                    }
                    if (progress.status === "cancelled" && !cancellationPrinted) {
                        cancellationPrinted = true;
                        console.log("Build cancelled.");
                    }
                },
            });
        } finally {
            process.off("SIGINT", cancel);
            process.off("SIGTERM", cancel);
        }
    }

    // Previews what "pokie build" would generate without touching the filesystem: same validation, same
    // blueprintHash computation (buildGameBuildInfo is a pure function -- no file I/O), just no
    // BuildOutputBuilderRegistry.build() call. `destination` is still the exact --out (explicit or resolved
    // default) a real build would use -- printed here so a dry run previews the same resolved destination a
    // real build would write to, even though nothing is created at it.
    private printDryRunSummary(blueprint: GameBlueprint, sourcePath: string, destination: string): void {
        const buildInfo = buildGameBuildInfo(blueprint, this.pokieVersion, sourcePath);
        const paylines = blueprint.paylines ? String(blueprint.paylines.length) : "default (one horizontal line per row)";
        const bets = blueprint.availableBets ? blueprint.availableBets.join(", ") : "default";

        console.log("Dry run — blueprint is valid, no files written.\n");
        console.log("Blueprint summary:");
        console.log(`  game             ${blueprint.info.name} (id: "${blueprint.info.id}", v${blueprint.info.version})`);
        console.log(`  reels x rows     ${blueprint.reels} x ${blueprint.rows}`);
        console.log(`  symbols          ${blueprint.symbols.length}`);
        console.log(`  paylines         ${paylines}`);
        console.log(`  bets             ${bets}`);
        console.log(`  blueprint hash   ${buildInfo.blueprintHash}`);
        console.log(`  would generate   ${buildInfo.files!.join(", ")}`);
        console.log(`  destination      ${destination}`);
    }

    // The planner is the dry-run contract.  Keep the established human
    // summary, but expose the selected executable steps, reuse choice and
    // irreversible boundary instead of making a user infer them from target
    // names or a command-specific branch.
    private printParConversion(report: NonNullable<import("@fromstan/pokie").BuildOutputResult["parConversion"]>): void {
        console.log(`  PAR lossless eligible ${report.losslessEligible}`);
        for (const issue of report.issues) console.log(`  ${issue.severity} ${issue.code}: ${issue.message}`);
        for (const fact of report.facts) console.log(`  ${fact.kind} ${fact.code}: ${fact.message}`);
    }

    private printPlanSummary(plan: FormatConversionPlan, details = false): void {
        if (plan.parConversion) this.printParConversion(plan.parConversion);
        console.log("Conversion plan:");
        console.log(`  steps            ${plan.steps.map((step) => step.choice === step.kind ? step.kind : `${step.choice} ${step.kind}`).join(" → ") || "no executable steps"}`);
        console.log(`  estimated work   ${plan.preflight.estimatedWork}`);
        console.log(`  destination kind ${plan.preflight.destinationKind}`);
        console.log(`  final destination ${plan.target.canonicalLocation ?? "selected destination"}`);
        for (const step of plan.steps) {
            console.log(`  intermediate     ${step.choice} ${step.output.kind}${step.output.canonicalLocation ? ` at ${step.output.canonicalLocation}` : ""}`);
            if (step.conversionEvidencePath !== undefined) console.log(`  conversion evidence ${step.conversionEvidencePath}`);
        }
        if (plan.steps.some((step) => step.kind === "importParWorkbook")) {
            console.log("  evidence eligibility determined by durable PAR conversion facts and Meta/hash origin");
        }
        if (plan.packageExtraction) {
            this.printExtraction(plan.packageExtraction, details);
            if (plan.source.configurationProvenance?.inputBindingHash) console.log(`  source binding ${plan.source.configurationProvenance.inputBindingHash}`);
            if (plan.target.kind === "blueprint") console.log(`  conversion evidence ${plan.target.canonicalLocation}.conversion-evidence.json`);
        }
        const parImportLosses = plan.steps.filter((step) => step.kind === "importParWorkbook").flatMap((step) => step.losses ?? []);
        if (parImportLosses.length > 0) console.log(`  PAR import boundary ${parImportLosses.join(" ")}`);
        if (plan.preflight.losses.length > 0) console.log(`  data boundary    ${plan.preflight.losses.join(" ")}`);
    }
    private printExtraction(extraction: import("@fromstan/pokie").PackageBlueprintExtractionResult, details = false): void {
        console.log(`  package model ${extraction.status} (${extraction.source.kind})`);
        console.log(`  extraction source ${extraction.source.location ?? "caller-owned game"} (${extraction.source.gameId ?? "unknown id"}, v${extraction.source.gameVersion ?? "unknown"})`);
        if (extraction.blueprintHash) console.log(`  extracted Blueprint hash ${extraction.blueprintHash}`);
        for (const issue of extraction.diagnostics) console.log(`  ${issue.path}: ${issue.code}: ${issue.message}`);
        if (details) {
            for (const field of extraction.fields) console.log(`  ${field.path}: ${field.status}: ${field.authority}`);
            for (const limit of extraction.comparisonLimits) console.log(`  comparison boundary ${limit}`);
            return;
        }
        if (extraction.fields.length > 0) {
            const counts = new Map<string, number>();
            for (const field of extraction.fields) counts.set(field.status, (counts.get(field.status) ?? 0) + 1);
            console.log(`  model fields     ${extraction.fields.length} (${[...counts].map(([status, count]) => `${status} ${count}`).join(", ")})`);
        }
        if (extraction.comparisonLimits.length > 0) {
            console.log(`  comparison limits ${extraction.comparisonLimits.length} declared (use --details to print them)`);
        }
    }
}

function isReelStripGenerationFailure(error: unknown): error is Error {
    return error instanceof Error && error.message.includes("could not generate its reel strips:");
}

function describeDestinationConflict(target: OutputFormat, detail: string): string {
    return `Cannot build target "${target}" because its destination is unavailable. ${detail} Next: choose a different --out path or remove the existing destination, then retry.`;
}
