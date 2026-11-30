import {compareMathDefinitions} from "../../src/diff/MathDefinitionSourceReader.js";
import type {MathDefinitionDiff} from "../../src/diff/MathDefinitionDiff.js";
import {mathDefinitionDiffCiExitCode, summarizeMathDefinitionDiff} from "../../src/diff/MathDefinitionDiffSummary.js";
import {Command} from "commander";
import {
    diffOutcomeSourceProjects,
    isSimulationReportSet,
    OutcomeSourceDiffResult,
    PokieProject,
    ProjectResolving,
    ProjectTargetResolver,
    SimulationReport,
    SimulationReportDiff,
    SimulationReportDiffer,
    SimulationReportDiffing,
    SimulationReportMetricDiff,
    SimulationReportSet,
    SimulationReportSetDiff,
    SimulationReportSetDiffer,
} from "@fromstan/pokie";
import fs from "fs";
import path from "path";
import {CliCommandHandling} from "../CliCommandHandling.js";
import {UnsupportedProjectOperationError} from "../runtime/UnsupportedProjectOperationError.js";
import {canonicalPlannedPath} from "./internal/canonicalPlannedPath.js";
import {createCommanderCliCommand, isCommanderHelpDisplay, translateCommanderError} from "./internal/CommanderCliAdapter.js";
import {parseNonEmptyPathOption} from "./internal/parseNonEmptyPathOption.js";
import {describeDestinationFilesystemProblem} from "./internal/describeDestinationFilesystemProblem.js";
import {isSimulationReport} from "./internal/isSimulationReport.js";
import {recognizeStandaloneStakeOutcomeDirectory} from "./internal/recognizeStandaloneStakeOutcomeDirectory.js";
import {renderOutcomeSourceProjectDiff} from "./internal/renderOutcomeSourceProjectDiff.js";

type DiffFormat = "summary" | "json";

type DiffOptions = {
    leftPath: string;
    rightPath: string;
    format: DiffFormat;
    out?: string;
    comparison: "auto" | "definition" | "statistics";
    ci: boolean;
    quiet: boolean;
    fullValues: boolean;
};

function isPlainRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

// The definition diff is intended to answer "what changed?", not "dump both documents". Arrays of
// reels and paytable objects can be many kilobytes each, so the default human summary keeps a compact
// shape and leaves complete values to --format json (or the explicit --full-values escape hatch).
function summarizeDiffValue(value: unknown): string {
    if (value === undefined) return "absent";
    if (value === null) return "null";
    if (Array.isArray(value)) {
        if (value.length === 0) return "[]";
        if (value.length <= 8 && value.every((item) => ["string", "number", "boolean"].includes(typeof item))) {
            return JSON.stringify(value);
        }
        if (value.every((item) => Array.isArray(item))) {
            const sizes = new Set(value.map((item) => item.length));
            return `[${value.length} array(s)${sizes.size === 1 ? ` of ${[...sizes][0]}` : ""}]`;
        }
        if (value.every((item) => isPlainRecord(item))) {
            const keys = [...new Set(value.flatMap((item) => Object.keys(item)))];
            return `[${value.length} object(s): ${keys.slice(0, 4).join(", ")}${keys.length > 4 ? ", …" : ""}]`;
        }
        return `[${value.length} item(s)]`;
    }
    if (isPlainRecord(value)) {
        const keys = Object.keys(value);
        const serialized = JSON.stringify(value);
        if (keys.length <= 6 && serialized.length <= 180) return serialized;
        return `{${keys.length} key(s): ${keys.slice(0, 5).join(", ")}${keys.length > 5 ? ", …" : ""}}`;
    }
    return JSON.stringify(value);
}

function summarizeDiffSide(side: unknown): string {
    if (isPlainRecord(side) && "present" in side) {
        if (side.present === false) return "absent";
        return summarizeDiffValue(side.value);
    }
    return summarizeDiffValue(side);
}

type OutcomeSourceDiffing = (left: PokieProject, right: PokieProject) => Promise<OutcomeSourceDiffResult>;

type DiffFileWriting = (file: string, contents: string) => void;

const USAGE = "Usage: pokie diff <leftProjectOrReportJson> <rightProjectOrReportJson> [--format json] [--out <file>] [--quiet] [--full-values]";

// A diff is an analysis artifact: replacing a prior result (or, worse, an input) would make recovery
// needlessly difficult. Stage it next to its requested destination, then atomically publish it with a
// hard link, which fails rather than replacing a destination another process created after preflight.
function writeNewDiffFileAtomically(file: string, contents: string): void {
    const directory = path.dirname(file);
    let temporaryDirectory: string | undefined;
    try {
        temporaryDirectory = fs.mkdtempSync(path.join(directory, ".pokie-diff-"));
        const temporaryFile = path.join(temporaryDirectory, path.basename(file));
        fs.writeFileSync(temporaryFile, contents, "utf-8");
        fs.linkSync(temporaryFile, file);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") {
            throw new Error(
                `Cannot write diff to "${file}" because that destination already exists. ` +
                "Choose a new unused --out path, or inspect and remove the destination yourself before retrying.",
            );
        }
        throw new Error(
            describeDestinationFilesystemProblem(file, error) ??
                `Could not write diff to "${file}": ${error instanceof Error ? error.message : String(error)}. ` +
                    "Choose an existing writable directory and try --out <file> again.",
        );
    } finally {
        if (temporaryDirectory !== undefined) {
            fs.rmSync(temporaryDirectory, {recursive: true, force: true});
        }
    }
}

export class DiffCommand implements CliCommandHandling {
    private readonly readFile: (file: string) => string;
    private readonly writeFile: DiffFileWriting;
    private readonly differ: SimulationReportDiffing;
    private readonly setDiffer: SimulationReportSetDiffer;
    private readonly resolveProject: ProjectResolving;
    private readonly diffOutcomeSources: OutcomeSourceDiffing;
    private quiet = false;

    constructor(
        readFile: (file: string) => string = (file) => fs.readFileSync(file, "utf-8"),
        writeFile: DiffFileWriting = writeNewDiffFileAtomically,
        differ: SimulationReportDiffing = new SimulationReportDiffer(),
        setDiffer: SimulationReportSetDiffer = new SimulationReportSetDiffer(differ),
        resolveProject: ProjectResolving = new ProjectTargetResolver(),
        diffOutcomeSources: OutcomeSourceDiffing = diffOutcomeSourceProjects,
    ) {
        this.readFile = readFile;
        this.writeFile = writeFile;
        this.differ = differ;
        this.setDiffer = setDiffer;
        this.resolveProject = resolveProject;
        this.diffOutcomeSources = diffOutcomeSources;
    }

    public getName(): string {
        return "diff";
    }

    public getDescription(): string {
        return "Compare game definitions, simulation statistics or outcome analyses.";
    }

    public getCommanderCommand(): Command {
        return this.buildCommand();
    }

    public async run(args: string[]): Promise<void | number> {
        try {
            const options = this.parseArgs(args);
            this.quiet = options.quiet;
            if (this.quiet && options.out === undefined) {
                throw new Error(`--quiet requires --out <file> so the diff is still available. ${USAGE}`);
            }
            this.preflightOutput(options);
            if (options.comparison === "definition") {
                this.assertNotSimulationReport(options.leftPath);
                this.assertNotSimulationReport(options.rightPath);
            }
            const projectResult = await this.tryDiffOutcomeSourceProjects(options);
            if (projectResult !== false) return projectResult === 0 ? undefined : projectResult;
            if (options.ci) throw new Error("--ci applies to definition comparisons; select --comparison definition.");
            const left = this.readReportJson(options.leftPath);
            const right = this.readReportJson(options.rightPath);

            const leftIsSet = isSimulationReportSet(left);
            const rightIsSet = isSimulationReportSet(right);
            if (leftIsSet !== rightIsSet) {
                throw new Error(
                    "Cannot diff a single-mode pokie sim report against a multi-mode report set " +
                        '(see "pokie sim --mode all") -- compare like with like.',
                );
            }

            const json = leftIsSet
                ? this.buildSetDiffJsonAndPrint(left as SimulationReportSet, right as SimulationReportSet, options)
                : this.buildDiffJsonAndPrint(left as SimulationReport, right as SimulationReport, options);

            if (options.out) {
                this.writeFile(options.out, json);
                if (options.format !== "json") {
                    this.log(`\nDiff written to "${options.out}".`);
                }
            }
            return undefined;

        } catch (error) {
            if (isCommanderHelpDisplay(error)) {
                return undefined;
            }
            if (args.includes("--ci")) {
                console.error(error instanceof Error ? error.message : String(error));
                return 2;
            }
            throw error;
        }
    }

    // Builds the exact Commander tree parseArgs() itself parses argv with -- the same object graph both
    // getCommanderCommand() (for help-coverage introspection) and parseArgs() (for real parsing) use, so
    // the two can never drift apart. `resultRef` is written by the action; parseArgs() supplies its own
    // real box and reads it back once parsing resolves, while getCommanderCommand() never parses this
    // tree at all, so its own default box is never read. Commander declares/validates
    // <leftReportJson> <rightReportJson>, --format (a custom parser that only accepts the literal
    // "json", same as the original), and --out (unvalidated). A trailing "[excess...]" catches any
    // stray bare positional (the original loop's default case treated any unmatched token as an
    // "Unknown option", including a non-flag one). --format's structurally *missing* value (flag given
    // with nothing after it) maps to the same message as an invalid provided value, matching the
    // original's single "value !== 'json'" check (undefined !== "json").
    private buildCommand(resultRef: {value?: DiffOptions} = {}): Command {
        return createCommanderCliCommand("diff")
            .description(this.getDescription())
            .argument("<leftProjectOrReportJson>", "a definition source, pokie sim JSON report or Outcome Library/Stake Engine export")
            .argument("<rightProjectOrReportJson>", "a definition source, pokie sim JSON report or Outcome Library/Stake Engine export")
            .argument("[excess...]", "rejected if present -- this command takes no further positionals")
            .option("--format <format>", "only \"json\" is supported (default: a human-readable summary)", (value: string) => {
                if (value !== "json") {
                    throw new Error(`--format only supports "json". ${USAGE}`);
                }
                return "json" as DiffFormat;
            })
            .option("--comparison <kind>", "auto, definition or statistics", (value: string) => {
                if (!["auto", "definition", "statistics"].includes(value)) throw new Error("--comparison expects auto, definition or statistics");
                return value as DiffOptions["comparison"];
            })
            .option("--ci", "definition exit policy: 0 unchanged/representation, 1 math change, 2 incomplete/error")
            .option("--out <file>", "write the diff JSON to this path", parseNonEmptyPathOption("--out", USAGE))
            .option("--quiet", "suppress normal stdout; requires --out so the result is still available")
            .option("--full-values", "print complete before/after values in the human summary (default: summarize large arrays and objects)")
            .action((leftPath: string, rightPath: string, excess: string[], options: {format?: DiffFormat; out?: string; comparison?: DiffOptions["comparison"]; ci?: boolean; quiet?: boolean; fullValues?: boolean}) => {
                if (excess.length > 0) {
                    throw new Error(`Unknown option "${excess[0]}". ${USAGE}`);
                }
                resultRef.value = {
                    leftPath,
                    rightPath,
                    format: options.format ?? "summary",
                    out: options.out,
                    comparison: options.comparison ?? "auto",
                    ci: options.ci ?? false,
                    quiet: options.quiet ?? false,
                    fullValues: options.fullValues ?? false,
                };
            });
    }

    private buildDiffJsonAndPrint(left: SimulationReport, right: SimulationReport, options: DiffOptions): string {
        const diff = this.differ.diff(left, right);
        const json = JSON.stringify(diff, null, 4);

        if (options.format === "json") {
            this.log(json);
        } else {
            this.printSummary(diff);
        }
        return json;
    }

    private buildSetDiffJsonAndPrint(left: SimulationReportSet, right: SimulationReportSet, options: DiffOptions): string {
        const setDiff = this.setDiffer.diff(left, right);
        const json = JSON.stringify(setDiff, null, 4);

        if (options.format === "json") {
            this.log(json);
        } else {
            this.printSetSummary(setDiff);
        }
        return json;
    }

    // Project-aware comparison is tried before treating either input as report JSON. Both sides must
    // be the same broad input family: two resolved projects use their canonical readers, while two
    // JSON files use the simulation-report path. A project/report mix is a user mistake, not a
    // filesystem failure (for example, an opaque EISDIR from trying to read a bundle as JSON).
    private async tryDiffOutcomeSourceProjects(options: DiffOptions): Promise<number | false> {
        if (options.comparison === "definition") return this.diffDefinitions(options, options.leftPath, options.rightPath);
        const [resolvedLeft, resolvedRight] = await Promise.all([this.resolveProject.resolve(options.leftPath, {readConfigurationProvenance: false}), this.resolveProject.resolve(options.rightPath, {readConfigurationProvenance: false})]);
        // A foreign Stake Engine outcome directory has no pokie-info.json, so the project resolver deliberately
        // does not classify it as a reconstructable project. Aggregate analysis/diff is read-only, though, and
        // the standalone reader is exactly the supported path for such a directory -- use the same fallback
        // report already uses instead of rejecting a comparison the canonical differ can perform.
        const left = resolvedLeft ?? recognizeStandaloneStakeOutcomeDirectory(options.leftPath);
        const right = resolvedRight ?? recognizeStandaloneStakeOutcomeDirectory(options.rightPath);
        const definition = (project: PokieProject | undefined): boolean => project !== undefined && !["outcomeLibrary", "stakeAdapter"].includes(project.type);
        if (options.comparison === "auto" && definition(left) && definition(right)) return this.diffDefinitions(options, left!, right!);
        if (options.ci) throw new Error("--ci requires two definition sources (or explicit --comparison definition).");
        if (left === undefined || right === undefined) {
            const unresolvedPath = left === undefined ? options.leftPath : options.rightPath;
            if (!fs.existsSync(unresolvedPath)) {
                throw new Error(
                    `Cannot compare "${unresolvedPath}" because it does not exist. Check the path, then retry ` +
                        "with two simulation reports or two Outcome Library bundles / Stake Engine exports.",
                );
            }
            if (this.isDirectory(unresolvedPath)) {
                throw new Error(
                    `Cannot compare "${unresolvedPath}" because it is a directory but not a recognized Outcome Library or Stake Engine export. ` +
                        "A Stake Engine export must contain index.json; a POKIE-produced export must also contain a valid pokie-info.json. " +
                        'Run "pokie inspect <path>" to identify it.',
                );
            }
            if (left !== undefined || right !== undefined) {
                throw new Error(
                    "Cannot compare a simulation report with an outcome source. Compare two simulation reports, " +
                        "or two Outcome Library bundles / Stake Engine exports.",
                );
            }
            return false;
        }

        const result = await this.diffOutcomeSources(left, right);
        if (!result.supported) {
            throw new UnsupportedProjectOperationError(result.diagnostic);
        }

        const json = JSON.stringify(result.diff, null, 4);
        if (options.out) {
            this.writeFile(options.out, json);
        }
        if (options.format === "json") {
            this.log(json);
        } else {
            this.log(renderOutcomeSourceProjectDiff(result.diff));
            if (options.out) {
                this.log(`\nDiff written to "${options.out}".`);
            }
        }
        return 0;
    }

    private async diffDefinitions(options: DiffOptions, left: string | PokieProject, right: string | PokieProject): Promise<number> {
        const controller = new AbortController();
        const onCancel = (): void => controller.abort();
        process.on("SIGINT", onCancel);
        let diff: MathDefinitionDiff;
        const stdoutWrite = process.stdout.write;
        // Executable descriptors can log while being acquired; reserve machine stdout for JSON.
        if (options.format === "json") process.stdout.write = process.stderr.write.bind(process.stderr);
        const restoreStdout = (): void => {
            process.stdout.write = stdoutWrite;
        };
        try {
            diff = await compareMathDefinitions(left, right, {signal: controller.signal});
        } finally {
            restoreStdout();
            process.off("SIGINT", onCancel);
        }
        const json = JSON.stringify(diff, null, 4);
        if (options.out) this.writeFile(options.out, json);
        const summary = summarizeMathDefinitionDiff(diff);
        if (options.format === "json") this.log(json);
        else {
            const scopeLabel = diff.scope === "declared-effective-model" ? "declared and effective model" : diff.scope;
            this.log(
                `Math definition diff: ${summary.label} (${scopeLabel})` +
                (summary.advancedInconclusive ? " — optional advanced check not completed" : ""),
            );
            this.log(`${JSON.stringify(diff.left.identity)} -> ${JSON.stringify(diff.right.identity)}`);
            const visibleChanges = diff.changes.filter(
                (change) => change.classification !== "validation" && change.classification !== "provenance",
            );
            for (const change of visibleChanges) {
                const before = options.fullValues ? JSON.stringify(change.before) : summarizeDiffSide(change.before);
                const after = options.fullValues ? JSON.stringify(change.after) : summarizeDiffSide(change.after);
                const context = change.context === undefined || Object.keys(change.context).length === 0
                    ? ""
                    : ` context=${options.fullValues ? JSON.stringify(change.context) : summarizeDiffValue(change.context)}`;
                this.log(`${change.path} [${change.classification}${change.seededTraceImpact ? "; seeded trace may change" : ""}] ${before} -> ${after}${context}`);
            }
            if (summary.provenanceChanges > 0) {
                this.log(`${summary.provenanceChanges} provenance-only change(s) are present in the JSON result and do not affect the declared math.`);
            }
            if (summary.validationChanges > 0) {
                this.log(`${summary.validationChanges} validation/diagnostic change(s) are present in the JSON result; use --format json or --ci for the full listing.`);
            }
            for (const [side, source] of [["left", diff.left], ["right", diff.right]] as const) {
                this.log(`${side}: ${source.support}`);
                if (source.advanced) {
                    this.log(`Advanced ${source.advanced.status}: ${source.advanced.verdict}`);
                    if (options.ci) for (const check of source.advanced.checks) this.log(`${check.status} ${check.id} [${check.path}]: ${check.message} ${JSON.stringify(check.evidence ?? {})}`);
                }
                if (options.ci) {
                    for (const issue of source.diagnostics) this.log(`${issue.severity} ${issue.code} ${issue.path}: ${issue.message}`);
                    for (const limit of source.limits) this.log(`Limit: ${limit}`);
                }
            }
        }
        if (options.ci) return mathDefinitionDiffCiExitCode(diff);
        return ["identical", "different"].includes(diff.status) ? 0 : 1;
    }

    private log(...args: unknown[]): void {
        if (!this.quiet) console.log(...args);
    }

    private parseArgs(args: string[]): DiffOptions {
        const resultRef: {value?: DiffOptions} = {};
        const command = this.buildCommand(resultRef);

        try {
            command.parse(args, {from: "user"});
        } catch (error) {
            if (isCommanderHelpDisplay(error)) {
                throw error;
            }
            throw translateCommanderError(error, {
                missingArgument: USAGE,
                unknownOption: (flag) => `Unknown option "${flag}". ${USAGE}`,
                optionMissingArgument: (flag) => {
                    if (flag === "--format") {
                        return `--format only supports "json". ${USAGE}`;
                    }
                    if (flag === "--out") {
                        return `--out requires a file path. ${USAGE}`;
                    }
                    return `Unknown option "${flag}". ${USAGE}`;
                },
            });
        }
        return resultRef.value!;
    }

    // --comparison definition compares authored/effective models, never sampled analytics. A saved
    // simulation report is structured JSON too, so without this guard it was parsed as a definition
    // and every sampled histogram/component difference was reported as a "mathematical" change.
    private assertNotSimulationReport(file: string): void {
        let parsed: unknown;
        try {
            parsed = JSON.parse(this.readFile(file));
        } catch {
            return;
        }
        if (isSimulationReport(parsed) || isSimulationReportSet(parsed)) {
            throw new Error(
                `Cannot compare "${file}" as a definition source: it is a simulation report. ` +
                    'Use the default comparison (or "--comparison statistics") for two simulation reports, ' +
                    'or compare two Game Blueprints/packages with "--comparison definition".',
            );
        }
    }

    private preflightOutput(options: DiffOptions): void {
        if (options.out === undefined) {
            return;
        }

        const outputPath = canonicalPlannedPath(options.out);
        const inputPath = [options.leftPath, options.rightPath]
            .map((input) => canonicalPlannedPath(input))
            .find((input) => input === outputPath);
        if (inputPath !== undefined) {
            throw new Error(
                `Cannot write diff to "${options.out}" because it is also an input. ` +
                "Choose a new unused --out path to keep both inputs unchanged.",
            );
        }

        const inputDirectory = [options.leftPath, options.rightPath].find((input) => this.isDirectory(input) && this.isPathInside(
            outputPath,
            canonicalPlannedPath(input),
        ));
        if (inputDirectory !== undefined) {
            throw new Error(
                `Cannot write diff to "${options.out}" because it is inside input directory "${inputDirectory}". ` +
                "Choose a new unused --out path, or inspect and remove the destination yourself before retrying.",
            );
        }

        try {
            fs.lstatSync(options.out);
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "ENOENT") {
                return;
            }
            const problem = describeDestinationFilesystemProblem(options.out, error);
            throw new Error(problem ?? `Cannot prepare diff output at "${options.out}": ${error instanceof Error ? error.message : String(error)}`);
        }
        throw new Error(
            `Cannot write diff to "${options.out}" because that destination already exists. ` +
            "Choose a new unused --out path, or inspect and remove the destination yourself before retrying.",
        );
    }

    private isDirectory(file: string): boolean {
        try {
            return fs.statSync(file).isDirectory();
        } catch {
            return false;
        }
    }

    private isPathInside(candidate: string, directory: string): boolean {
        const relative = path.relative(directory, candidate);
        return relative !== "" && !relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative);
    }

    private readReportJson(reportPath: string): SimulationReport | SimulationReportSet {
        let contents: string;
        try {
            contents = this.readFile(reportPath);
        } catch (error) {
            throw new Error(`Could not read simulation report at "${reportPath}": ${error instanceof Error ? error.message : String(error)}`);
        }

        let parsed: unknown;
        try {
            parsed = JSON.parse(contents);
        } catch (error) {
            throw new Error(`"${reportPath}" is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
        }

        if (isSimulationReportSet(parsed) && Object.values(parsed.modes).every(isSimulationReport)) {
            return parsed;
        }

        if (!isSimulationReport(parsed)) {
            throw new Error(
                `"${reportPath}" does not look like a pokie sim report (expected fields like "game", "rtp", "rounds"). ` +
                    `Generate one with "pokie sim <packageRoot> --out ${reportPath}".`,
            );
        }

        return parsed;
    }

    private printSetSummary(setDiff: SimulationReportSetDiff): void {
        if (!setDiff.game.changed) {
            this.log(`Statistical Diff (all modes): ${setDiff.game.right.name} (id: "${setDiff.game.right.id}")`);
        } else {
            this.log(
                `Statistical Diff (all modes): ${setDiff.game.left.name} (id: "${setDiff.game.left.id}") -> ` +
                    `${setDiff.game.right.name} (id: "${setDiff.game.right.id}")`,
            );
        }
        if (setDiff.game.left.version !== setDiff.game.right.version) {
            this.log(`  version         ${setDiff.game.left.version} -> ${setDiff.game.right.version}`);
        }
        if (!setDiff.changed) {
            this.log("  No changes detected.");
        }

        Object.entries(setDiff.perMode).forEach(([modeId, diff]) => {
            this.log(`\n=== Mode: ${modeId} ===`);
            this.printSummary(diff);
        });

        if (setDiff.onlyInLeft.length > 0) {
            this.log(`\nModes only in the left report: ${setDiff.onlyInLeft.join(", ")}`);
        }
        if (setDiff.onlyInRight.length > 0) {
            this.log(`Modes only in the right report: ${setDiff.onlyInRight.join(", ")}`);
        }
    }

    private printSummary(diff: SimulationReportDiff): void {
        if (!diff.game.changed) {
            this.log(`Statistical Diff: ${diff.game.right.name} (id: "${diff.game.right.id}")`);
        } else {
            this.log(`Statistical Diff: ${diff.game.left.name} (id: "${diff.game.left.id}") -> ${diff.game.right.name} (id: "${diff.game.right.id}")`);
        }
        if (diff.game.left.version !== diff.game.right.version) {
            this.log(`  version         ${diff.game.left.version} -> ${diff.game.right.version}`);
        }
        if (diff.seed.changed) {
            this.log(`  seed            ${diff.seed.left ?? "none"} -> ${diff.seed.right ?? "none"}`);
        }
        if (!diff.changed) {
            this.log("  No changes detected.");
        }
        this.log(`  requested rounds ${this.formatMetric(diff.requestedRounds, 0)}`);
        this.log(`  rounds          ${this.formatMetric(diff.rounds, 0)}`);
        this.log(`  total bet       ${this.formatMetric(diff.totalBet, 2)}`);
        this.log(`  total win       ${this.formatMetric(diff.totalWin, 2)}`);
        this.log(`  rtp             ${this.formatPercentMetric(diff.rtp)}`);
        this.log(`  hit frequency   ${this.formatPercentMetric(diff.hitFrequency)}`);
        this.log(`  max win         ${this.formatMetric(diff.maxWin, 2)}`);
        this.log(`  duration        ${this.formatMetric(diff.durationMs, 0, "ms")}`);
        this.log(`  spins/s         ${this.formatMetric(diff.spinsPerSecond, 0)}`);

        if (diff.breakdown) {
            this.log("\nBreakdown:");
            Object.entries(diff.breakdown.components).forEach(([category, componentDiff]) => {
                this.log(`  ${category}`);
                this.log(`    rounds          ${this.formatMetric(componentDiff.rounds, 0)}`);
                this.log(`    total win       ${this.formatMetric(componentDiff.totalWin, 2)}`);
                this.log(`    rtp             ${this.formatPercentMetric(componentDiff.rtp)}`);
                this.log(`    contribution    ${this.formatPercentMetric(componentDiff.contribution)}`);
                this.log(`    hit frequency   ${this.formatPercentMetric(componentDiff.hitFrequency)}`);
            });
        }

        if (diff.warnings.length > 0) {
            this.log("\nWarnings:");
            for (const warning of diff.warnings) {
                this.log(`  - ${warning}`);
            }
        }
    }

    private formatMetric(metric: SimulationReportMetricDiff, decimals: number, unit = ""): string {
        const left = metric.left.toFixed(decimals);
        const right = metric.right.toFixed(decimals);
        const delta = this.formatSigned(metric.delta, decimals);
        const percent = metric.percentDelta === null ? "n/a" : `${this.formatSigned(metric.percentDelta, 2)}%`;
        return `${left}${unit} -> ${right}${unit} (${delta}${unit}, ${percent})`;
    }

    private formatPercentMetric(metric: SimulationReportMetricDiff): string {
        const left = (metric.left * 100).toFixed(2);
        const right = (metric.right * 100).toFixed(2);
        const deltaPp = this.formatSigned(metric.delta * 100, 2);
        const percent = metric.percentDelta === null ? "n/a" : `${this.formatSigned(metric.percentDelta, 2)}%`;
        return `${left}% -> ${right}% (${deltaPp} pp, ${percent})`;
    }

    private formatSigned(value: number, decimals: number): string {
        const rounded = value.toFixed(decimals);
        return value > 0 ? `+${rounded}` : rounded;
    }
}
