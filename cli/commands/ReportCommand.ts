import {projectOutcomeSourceSimulationReport} from "../../src/reporting/projectOutcomeSourceSimulationReport.js";
import type {OutcomeSourceSimulationReport} from "../../src/project/simulateOutcomeSourceProject.js";
import {Command} from "commander";
import {
    CERTIFICATION_PREPARATION_NOTICE, CertificationPackRenderer, CertificationPackValidator, loadCertificationPackTemplate, type CertificationPackIndex, type CertificationPackTemplate,
    HtmlSimulationReportRenderer,
    isSimulationReportSet,
    MarkdownSimulationReportRenderer,
    OutcomeSourceProjectAnalyzer,
    OutcomeSourceProjectAnalyzing,
    OutcomeSourceProjectReport,
    PokieProject,
    PROJECT_TYPE_CAPABILITIES,
    describeProjectType,
    type ProjectType,
    ProjectResolving,
    ProjectTargetResolver,
    ProjectTargetMalformedError,
    ProjectTargetUnsupportedError,
    SimulationReport,
    SimulationReportRendering,
    describeWasmUnsupportedOperation,
    SimulationReportSet,
} from "@fromstan/pokie";
import fs from "fs";
import path from "path";
import {CliCommandHandling} from "../CliCommandHandling.js";
import {assertDestinationIsAFile} from "./internal/assertDestinationIsAFile.js";
import {canonicalPlannedPath} from "./internal/canonicalPlannedPath.js";
import {createCommanderCliCommand, isCommanderHelpDisplay, translateCommanderError} from "./internal/CommanderCliAdapter.js";
import {parseNonEmptyPathOption} from "./internal/parseNonEmptyPathOption.js";
import {isSimulationReport as isCoreSimulationReport} from "./internal/isSimulationReport.js";
import {renderOutcomeSourceHtml, renderOutcomeSourceMarkdown} from "./internal/renderOutcomeSourceReport.js";
import {writeOutputFileAtomically} from "./internal/writeOutputFile.js";

type SimulationReportFormat = "markdown" | "html";
type ReportFormat = SimulationReportFormat | "json" | "console" | "pdf";

type ReportPathAlternative = {readonly error: Error};

const USAGE = "Usage: pokie report <projectOrSimulationReportJson> [--format markdown|html|json|console|pdf] [--details] [--template <json>] [--out <file>] [--quiet]";

export class ReportCommand implements CliCommandHandling {
    private readonly readFile: (file: string) => string;
    private readonly writeFile: (file: string, contents: string) => void;
    private readonly renderers: Record<SimulationReportFormat, SimulationReportRendering>;
    // Resolves project-shaped targets before attempting simulation-report JSON parsing. A resolved outcome
    // library or Stake adapter is reported through its canonical reader; all other targets retain the useful
    // simulation-report parsing diagnostic if they are not report JSON.
    private readonly resolveProject: ProjectResolving;
    // Routes a resolved "outcomeLibrary"/"stakeAdapter" project through its own canonical outcome-source
    // reader instead of ever telling its caller to "run pokie sim" first
    // -- neither project type ever gains RUNTIME_EXECUTE_CAPABILITY, so that advice would be permanently
    // wrong for them (see OutcomeSourceProjectAnalyzer's own doc comment).
    private readonly outcomeSourceAnalyzer: OutcomeSourceProjectAnalyzing;

    constructor(
        readFile: (file: string) => string = (file) => fs.readFileSync(file, "utf-8"),
        writeFile: (file: string, contents: string) => void = writeOutputFileAtomically,
        renderers: Record<SimulationReportFormat, SimulationReportRendering> = {
            markdown: new MarkdownSimulationReportRenderer(),
            html: new HtmlSimulationReportRenderer(),
        },
        resolveProject: ProjectResolving = new ProjectTargetResolver(),
        outcomeSourceAnalyzer: OutcomeSourceProjectAnalyzing = new OutcomeSourceProjectAnalyzer(),
    ) {
        this.readFile = readFile;
        this.writeFile = writeFile;
        this.renderers = renderers;
        this.resolveProject = resolveProject;
        this.outcomeSourceAnalyzer = outcomeSourceAnalyzer;
    }

    public getName(): string {
        return "report";
    }

    public getDescription(): string {
        return "Render a simulation report or outcome analysis as JSON, Markdown or HTML, or a certification pack as JSON, console, Markdown, HTML or local PDF.";
    }

    public getCommanderCommand(): Command {
        return this.buildCommand();
    }

    public async run(args: string[]): Promise<void> {
        let parsedArgs: {reportPath: string; format: ReportFormat; out?: string; template?: string; details?: boolean; quiet?: boolean};
        try {
            parsedArgs = this.parseArgs(args);
        } catch (error) {
            if (isCommanderHelpDisplay(error)) {
                return;
            }
            throw error;
        }
        const {reportPath, format, out, template, details, quiet} = parsedArgs;
        if (quiet && out === undefined) throw new Error(`--quiet requires --out <file>. ${USAGE}`);
        if (out !== undefined && canonicalPlannedPath(out) === canonicalPlannedPath(reportPath)) {
            throw new Error(`Cannot write report to "${out}" because it is also the input. Choose a different --out path.`);
        }

        // A certification pack is a directory whose index.json has a "pack" object. Recognize it before
        // generic project resolution: otherwise the standalone-Stake fallback sees any index.json and
        // analyzes the pack as an outcome source, hiding its console/PDF formats.
        const packIndexPath = this.certificationPackIndexPath(reportPath);
        const inputPath = packIndexPath ?? reportPath;
        const project = packIndexPath !== undefined
            ? undefined
            : (await this.resolveProjectSafely(reportPath)) ?? this.recognizeStandaloneStakeOutcomeDirectory(reportPath);
        if (project?.type === "outcomeLibrary" || project?.type === "stakeAdapter") {
            if (template !== undefined) throw new Error("--template is supported only for canonical pack inputs.");
            let outcomeSourceReport: OutcomeSourceProjectReport;
            try {
                outcomeSourceReport = await this.outcomeSourceAnalyzer.analyze(project);
            } catch (error) {
                throw new Error(
                    `Could not analyze outcome source at "${reportPath}": ${error instanceof Error ? error.message : String(error)}. ` +
                    `Run "pokie inspect ${reportPath}" to identify the project and its repair path.`,
                );
            }
            this.emit(this.renderOutcomeSource(format, reportPath, outcomeSourceReport), out, format === "json", quiet ?? false);
            return;
        }

        // A compatible component is a resolved inspection target, not a
        // simulation-report document.  Fail before readFile so the binary can
        // never be parsed as JSON.
        if (project?.type === "wasm") {
            throw new Error(describeWasmUnsupportedOperation("create a simulation report"));
        }

        let parsed: SimulationReport | SimulationReportSet | CertificationPackIndex;
        try {
            parsed = this.readReportJson(inputPath);
        } catch (error) {
            const alternative = this.resolveReportPathAlternative(reportPath, error instanceof Error ? error : new Error(String(error)), project);
            throw alternative.error;
        }

        if ("pack" in parsed) {
            const packDir = path.dirname(path.resolve(inputPath));
            if (out !== undefined) {
                const outputPath = path.resolve(out);
                const relative = path.relative(packDir, outputPath);
                if (relative !== "" && !relative.startsWith(".." + path.sep) && relative !== ".." && !path.isAbsolute(relative)) {
                    throw new Error(
                        `Cannot write "${out}" inside certification pack "${packDir}": a pack's file set is integrity-bound, ` +
                            "so adding the rendered report there invalidates `pokie certification verify`. Choose an --out path outside the pack.",
                    );
                }
            }
            const issues = await new CertificationPackValidator().validate(packDir);
            if (issues.some(issue => issue.severity === "error")) throw new Error(`Invalid pack: ${issues.map(issue => issue.message).join("; ")}`);
            let selectedTemplate: CertificationPackTemplate | undefined;
            if (template) {
                try {
                    selectedTemplate = loadCertificationPackTemplate(template);
                } catch (error) {
                    throw new Error(
                        `Could not read the presentation template file "${template}": ${error instanceof Error ? error.message : String(error)}. ` +
                            "Check that the file exists and contains a valid version 1 template JSON, then retry.",
                    );
                }
            }
            const result = await new CertificationPackRenderer().render(parsed, format, selectedTemplate ?? parsed.presentation.template);
            if (out) {
                assertDestinationIsAFile(out);
                try {
                    writeOutputFileAtomically(out, result, true);
                } catch (error) {
                    if ((error as NodeJS.ErrnoException | undefined)?.code === "EEXIST") {
                        throw new Error(`Cannot write report to "${out}" because that destination already exists. Choose a new unused --out path.`);
                    }
                    throw new Error(
                        `Could not write report to "${out}": ${error instanceof Error ? error.message : String(error)}. ` +
                            "Choose an existing writable directory and try --out <file> again.",
                    );
                }
            }
            if (Buffer.isBuffer(result)) {
                if (!out) throw new Error("PDF pack output requires --out <new-file>.");
                console.log(CERTIFICATION_PREPARATION_NOTICE);
                console.log(`PDF pack written to "${out}".`);
            } else if (!quiet) console.log(result);
            return;
        }
        if (format === "pdf" || format === "console" || template) throw new Error("PDF/console and template selection require a canonical pack index.json; simulation reports support json, markdown, html.");
        let rendered: string;
        if (format === "json") {
            rendered = JSON.stringify(parsed, null, 4);
        } else {
            const renderer = this.renderers[format];
            const renderingOptions = format === "markdown" ? {includeTechnicalAppendix: details ?? false} : undefined;
            rendered = isSimulationReportSet(parsed) ? this.renderSet(renderer, parsed, renderingOptions) : renderer.render(parsed, renderingOptions);
        }
        this.emit(rendered, out, format === "json", quiet ?? false);
    }

    // Builds the exact Commander tree parseArgs() itself parses argv with -- the same object graph both
    // getCommanderCommand() (for help-coverage introspection) and parseArgs() (for real parsing) use, so
    // the two can never drift apart. `resultRef` is written by the action; parseArgs() supplies its own
    // real box and reads it back once parsing resolves, while getCommanderCommand() never parses this
    // tree at all, so its own default box is never read.
    private buildCommand(resultRef: {reportPath?: string; format?: ReportFormat; out?: string; template?: string; details?: boolean; quiet?: boolean} = {}): Command {
        return createCommanderCliCommand("report")
            .description(this.getDescription())
            .argument("<projectOrSimulationReportJson>", "a supported outcome project or pokie sim JSON report")
            .argument("[excess...]", "rejected if present -- this command takes no further positionals")
            .option("--format <value>", '"markdown", "html", "json", "console" or "pdf" (pack only for console/pdf; default: "markdown")', (value: string) => {
                if (value !== "markdown" && value !== "html" && value !== "json" && value !== "pdf" && value !== "console") {
                    throw new Error(`--format must be "markdown", "html", "json", "console", or "pdf". ${USAGE}`);
                }
                return value as ReportFormat;
            })
            .option("--details", "include the full technical/audit appendix in Markdown reports")
            .option("--template <json>", "version 1 pack presentation template (local JSON, no resources)")
            .option("--out <file>", "file path to write the rendered report to", parseNonEmptyPathOption("--out", USAGE))
            .option("--quiet", "with --out, write the report without echoing it to stdout")
            .action((path: string, excess: string[], options: {format?: ReportFormat; out?: string; template?: string; details?: boolean; quiet?: boolean}) => {
                // An empty-string positional is "present" as far as Commander's own required-argument
                // check is concerned, but the pre-Commander behavior this preserves treated it the same
                // as an entirely missing one.
                if (!path || excess.length > 0) {
                    throw new Error(excess.length > 0 ? `Unknown option "${excess[0]}". ${USAGE}` : USAGE);
                }
                resultRef.reportPath = path;
                resultRef.format = options.format ?? "markdown";
                resultRef.out = options.out;
                resultRef.template = options.template;
                resultRef.details = options.details;
                resultRef.quiet = options.quiet ?? false;
            });
    }

    private emit(rendered: string, out?: string, machineReadable = false, quiet = false): void {
        if (rendered.trim().length === 0) {
            throw new Error("Report rendering produced no output; try regenerating the simulation with \"pokie sim <packageRoot> --out <file>\".");
        }
        if (out) {
            assertDestinationIsAFile(out);
            try {
                this.writeFile(out, rendered);
            } catch (error) {
                throw new Error(
                    `Could not write report to "${out}": ${error instanceof Error ? error.message : String(error)}. ` +
                    "Choose an existing writable directory and try --out <file> again.",
                );
            }
        }
        if (!quiet) console.log(rendered);
        if (out) {
            // Keep --format json stdout directly parseable even when an artifact was also requested.
            (machineReadable ? console.error : console.log)(`Report written to "${out}".`);
        }
    }

    private renderOutcomeSource(format: ReportFormat, targetPath: string, report: OutcomeSourceProjectReport): string {
        switch (format) {
            case "json":
                return JSON.stringify(report, null, 4);
            case "markdown":
                return renderOutcomeSourceMarkdown(targetPath, report);
            case "html":
                return renderOutcomeSourceHtml(targetPath, report);
            default:
                throw new Error(`Unsupported report format "${format}". ${USAGE}`);
        }
    }

    // A renderer that doesn't implement renderSet() (an optional, feature-detected capability -- see
    // SimulationReportRendering's own doc comment) can't render a "pokie sim --mode all" bundle at
    // all -- failing clearly here beats silently rendering only one mode or throwing a confusing
    // TypeError deep inside the renderer.
    private renderSet(renderer: SimulationReportRendering, reportSet: SimulationReportSet, options?: {includeTechnicalAppendix?: boolean}): string {
        if (!renderer.renderSet) {
            throw new Error("This renderer does not support multi-mode report sets (see \"pokie sim --mode all\").");
        }
        return renderer.renderSet(reportSet, options);
    }


    private parseArgs(args: string[]): {reportPath: string; format: ReportFormat; out?: string; template?: string; details?: boolean; quiet?: boolean} {
        const resultRef: {reportPath?: string; format?: ReportFormat; out?: string; template?: string; details?: boolean; quiet?: boolean} = {};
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
                optionMissingArgument: (flag) =>
                    flag === "--format" ? `--format must be "markdown", "html", "json", "console", or "pdf". ${USAGE}` : `--out requires a file path. ${USAGE}`,
            });
        }

        return {reportPath: resultRef.reportPath!, format: resultRef.format!, out: resultRef.out, template: resultRef.template, details: resultRef.details, quiet: resultRef.quiet};
    }

    private readReportJson(reportPath: string): SimulationReport | SimulationReportSet | CertificationPackIndex {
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

        if (parsed && typeof parsed === "object" && "pack" in parsed) return parsed as CertificationPackIndex;

        // Historical sampled outcome reports are not static outcome-source analyses.
        if (typeof parsed === "object" && parsed !== null && "libraryId" in parsed && !("rounds" in parsed)) {
            const source = parsed as OutcomeSourceSimulationReport;
            if (typeof source.libraryId !== "string" || typeof source.libraryHash !== "string" || typeof source.modeName !== "string" ||
                !Number.isFinite(source.durationMs) || source.durationMs < 0 || !Number.isSafeInteger(source.requestedRounds) || source.requestedRounds < 0) throw new Error("Invalid sampled outcome simulation report; regenerate it with pokie sim.");
            parsed = projectOutcomeSourceSimulationReport(source);
        }
        if (isSimulationReportSet(parsed) && Object.values(parsed.modes).every((report) => this.isSimulationReport(report))) {
            return parsed;
        }

        if (!this.isSimulationReport(parsed)) {
            throw new Error(
                `"${reportPath}" does not look like a pokie sim report (expected fields like "game", "rtp", "rounds"). ` +
                    `Generate one with "pokie sim <packageRoot> --out ${reportPath}".`,
            );
        }

        return parsed;
    }

    /** Returns "<dir>/index.json" when reportPath is a canonical certification pack directory. */
    private certificationPackIndexPath(reportPath: string): string | undefined {
        const rootPath = path.resolve(reportPath);
        try {
            if (!fs.statSync(rootPath).isDirectory()) return undefined;
            const indexPath = path.join(rootPath, "index.json");
            if (!fs.statSync(indexPath).isFile()) return undefined;
            const parsed: unknown = JSON.parse(fs.readFileSync(indexPath, "utf-8"));
            return typeof parsed === "object" && parsed !== null && "pack" in parsed ? indexPath : undefined;
        } catch {
            return undefined;
        }
    }

    private async resolveProjectSafely(reportPath: string) {
        try {
            return await this.resolveProject.resolve(reportPath);
        } catch (error) {
            if (error instanceof ProjectTargetUnsupportedError) throw new Error(error.message);
            if (path.extname(reportPath).toLowerCase() === ".wasm" &&
                (error instanceof ProjectTargetMalformedError || error instanceof ProjectTargetUnsupportedError)) {
                throw new Error(error.message);
            }
            return undefined;
        }
    }

    // ProjectTargetResolver intentionally recognizes only POKIE-produced Stake exports: its result feeds
    // reconstruction and other project operations that require pokie-info.json provenance. Reporting is
    // different: the standalone Stake reader is explicitly designed for a compatible foreign directory, so
    // recognize the minimal on-disk intent signal here and route it through that same canonical reader. Merely
    // finding index.json is deliberate -- malformed contents must reach the reader to produce its actionable
    // structural diagnostics rather than falling through to readReportJson() and exposing EISDIR.
    private recognizeStandaloneStakeOutcomeDirectory(reportPath: string): PokieProject | undefined {
        const rootPath = path.resolve(reportPath);
        try {
            if (!fs.statSync(rootPath).isDirectory() || !fs.statSync(path.join(rootPath, "index.json")).isFile()) {
                return undefined;
            }
        } catch {
            return undefined;
        }

        return {
            type: "stakeAdapter",
            rootPath,
            capabilities: PROJECT_TYPE_CAPABILITIES.stakeAdapter,
            provenance: 'recognized compatible Stake Engine outcome directory ("index.json"; no pokie-info.json required)',
        };
    }

    // A source's canonical analysis is attempted before JSON parsing in run(). If it failed, retain the
    // original parsing/read error rather than disguising the underlying source-reader failure as a result.
    // Other recognized project types still receive a precise wrong-target diagnostic.
    private resolveReportPathAlternative(reportPath: string, fallbackError: Error, project: Awaited<ReturnType<ProjectResolving["resolve"]>>): ReportPathAlternative {
        if (project === undefined) {
            // A directory is never a simulation report. Name the recognizable directory inputs instead of leaking
            // the EISDIR a JSON read produces for an unrecognized/malformed outcome bundle.
            try {
                if (fs.statSync(reportPath).isDirectory()) {
                    return {
                        error: new Error(
                            `"${reportPath}" is a directory, not a simulation report. A compatible Stake Engine outcome directory must contain index.json; ` +
                                'a POKIE-produced export must also contain a valid pokie-info.json. Run "pokie inspect <path>" to identify it, or pass a report file.',
                        ),
                    };
                }
            } catch {
                // Fall through to the original read diagnostic; nonexistent paths keep their existing message.
            }
            return {error: fallbackError};
        }
        if (project.type === "outcomeLibrary" || project.type === "stakeAdapter") {
            return {error: fallbackError};
        }

        return {
            error: new Error(
                `"${reportPath}" is a ${describeProjectType(project.type)}, not a simulation report. ` +
                    `${this.describeSimulationReportRoute(project.type)} ` +
                    'Run "pokie inspect <path>" to see compatible next actions.',
            ),
        };
    }

    private describeSimulationReportRoute(projectType: ProjectType): string {
        switch (projectType) {
            case "blueprint":
                return 'To create a simulation report, first build a POKIE game package, then run "pokie sim <packagePath> --out <file>".';
            case "tsPackage":
                return 'To create a simulation report, run "pokie sim <packagePath> --out <file>".';
            case "parWorkbook":
                return 'To create a simulation report, first import the workbook into a Game Blueprint and build a POKIE game package, then run "pokie sim <packagePath> --out <file>".';
            case "wasm":
                return describeWasmUnsupportedOperation("create a simulation report");
            case "outcomeLibrary":
            case "stakeAdapter":
                return "This outcome source should be analyzed directly by the report command.";
            default:
                return 'To create a simulation report, use a POKIE game package with "pokie sim <packagePath> --out <file>".';
        }
    }

    private isSimulationReport(value: unknown): value is SimulationReport {
        return isCoreSimulationReport(value) &&
            this.hasStringList(value.warnings) &&
            this.hasStringList(value.recommendations) &&
            this.hasReproducibility(value.reproducibility) &&
            this.hasNumericOption(value.workers) &&
            this.hasStringOption(value.betMode) &&
            this.hasNumericOption(value.targetRtp) &&
            this.hasNumericOption(value.rtpDeviation) &&
            this.hasNumericOption(value.averageBet) &&
            this.hasNumericOption(value.averagePayout) &&
            this.hasNumericOption(value.volatility) &&
            this.hasNumericOption(value.maxWinFrequency) &&
            this.hasStringOption(value.stopReason) &&
            this.hasPayoutHistogram(value.payoutHistogram) &&
            this.hasBreakdown(value.breakdown) &&
            this.hasJackpot(value.jackpot) &&
            this.hasConvergence(value.convergence);
    }

    private hasStringList(value: unknown): boolean {
        return value === undefined || (Array.isArray(value) && value.every((item) => typeof item === "string"));
    }

    private hasStringOption(value: unknown): boolean {
        return value === undefined || typeof value === "string";
    }

    private hasNumericOption(value: unknown): boolean {
        return value === undefined || typeof value === "number";
    }

    private hasReproducibility(value: unknown): boolean {
        if (value === undefined) {
            return true;
        }
        if (typeof value !== "object" || value === null) {
            return false;
        }
        const reproducibility = value as Partial<NonNullable<SimulationReport["reproducibility"]>>;
        const game = reproducibility.game;
        return (
            typeof game === "object" &&
            game !== null &&
            typeof game.id === "string" &&
            typeof game.name === "string" &&
            typeof game.version === "string" &&
            (reproducibility.seed === null || typeof reproducibility.seed === "string") &&
            typeof reproducibility.requestedRounds === "number" &&
            typeof reproducibility.actualRounds === "number" &&
            typeof reproducibility.command === "string" &&
            (reproducibility.workerSeedStrategy === undefined || typeof reproducibility.workerSeedStrategy === "string")
        );
    }

    private hasPayoutHistogram(value: unknown): boolean {
        return value === undefined || (typeof value === "object" && value !== null && Object.values(value).every((count) => typeof count === "number"));
    }

    private hasBreakdown(value: unknown): boolean {
        if (value === undefined) {
            return true;
        }
        if (typeof value !== "object" || value === null || typeof (value as {components?: unknown}).components !== "object" || (value as {components?: unknown}).components === null) {
            return false;
        }
        return Object.values((value as {components: Record<string, unknown>}).components).every((component) =>
            this.hasNumbers(component, ["rounds", "totalBet", "totalWin", "rtp", "contribution", "hitFrequency", "maxWin"]),
        );
    }

    private hasJackpot(value: unknown): boolean {
        if (value === undefined) {
            return true;
        }
        if (!this.hasNumbers(value, ["awardCount", "totalAwarded", "totalContributed", "contribution"])) {
            return false;
        }
        const pools = (value as {pools?: unknown}).pools;
        return typeof pools === "object" && pools !== null && Object.values(pools).every((pool) =>
            this.hasNumbers(pool, ["awardCount", "totalAwarded", "totalContributed", "contribution"]),
        );
    }

    private hasConvergence(value: unknown): boolean {
        if (value === undefined) return true;
        if (!this.hasNumbers(value, ["minRounds", "rtpTolerance", "checkIntervalRounds", "stableChecks", "checksPerformed", "consecutiveStableChecks"])) return false;
        const halfWidth = (value as {achievedRtpHalfWidth?: unknown}).achievedRtpHalfWidth;
        return halfWidth === null || typeof halfWidth === "number" && Number.isFinite(halfWidth);
    }

    private hasNumbers(value: unknown, keys: string[]): boolean {
        return typeof value === "object" && value !== null && keys.every((key) => typeof (value as Record<string, unknown>)[key] === "number");
    }
}
