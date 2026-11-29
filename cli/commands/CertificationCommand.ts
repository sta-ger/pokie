import {Command} from "commander";
import fs from "fs";
import path from "path";
import {
    CERTIFICATION_PREPARATION_NOTICE,
    CertificationPackInputs,
    CertificationPackOutput,
    validateCertificationPackInputs,
    validateCertificationPackOutput,
    CERTIFICATION_BUILD_OPERATION,
    CERTIFICATION_VERIFY_OPERATION,
    CertificationPackBuilder,
    CertificationPackBuildCancelledError,
    CertificationPackBuildResult,
    CertificationPackBuilding,
    CertificationPackModeSampleInput,
    CertificationPackVerifier,
    CertificationPackVerifying,
    describeUnsupportedProjectOperation,
    PokieOperation,
    ProjectResolving,
    ProjectTargetResolver,
    validateCertificationPackTemplate,
    ValidationIssue,
} from "@fromstan/pokie";
import {CliCommandHandling} from "../CliCommandHandling.js";
import {UnsupportedProjectOperationError} from "../runtime/UnsupportedProjectOperationError.js";
import {CommanderErrorMessages, createCommanderCliCommand, isCommanderHelpDisplay, translateCommanderError} from "./internal/CommanderCliAdapter.js";
import {parseNonEmptyPathOption} from "./internal/parseNonEmptyPathOption.js";
import {readJsonFileWithContext} from "./internal/readJsonFileWithContext.js";

const USAGE =
    "Usage: pokie certification build <libraryDir> <config.json> [--out <dir>]\n" +
    "   or: pokie certification verify <certDir> --source <folder>";
const BUILD_USAGE = "Usage: pokie certification build <libraryDir> <config.json> [--out <dir>]";
const VERIFY_USAGE = "Usage: pokie certification verify <certDir> --source <folder> [--trusted-sources <json>]";
const CONFIG_HINT =
    '<config.json> lists one sample source per mode of the given outcome-library bundle — {"modes": ' +
    '[{"modeName": "base", "seed": "cert-2026-07-15-base", "sampleCount": 200}, ...]} — see ' +
    "docs/certification-pack.md for the format.";

type BuildDescriptorModeEntry = {modeName: string; seed: string; sampleCount: number};
type BuildDescriptor = {modes: BuildDescriptorModeEntry[]; pack?: CertificationPackInputs; output?: CertificationPackOutput};

// Two CLI verbs ("pokie certification build"/"pokie certification verify") sharing one command, the same way
// OutcomeLibraryCommand owns "build"/"validate" and StakeEngineCommand owns "export"/"import" — cli/pokie.ts
// dispatches by exact name match, so two separate classes could never both return getName() === "certification".
export class CertificationCommand implements CliCommandHandling {
    private readonly builder: CertificationPackBuilding;
    private readonly verifier: CertificationPackVerifying;
    private readonly loadJson: (filePath: string) => unknown;
    // Consulted once per verb, on the source libraryDir only (never <config.json>/<certDir>, which never name
    // an existing outcome-library bundle themselves) -- see executeBuild/executeVerify's own comment on why a
    // resolved, non-"outcomeLibrary" source produces a capability diagnostic instead of falling through to
    // this.builder/this.verifier's own confusing "not a valid outcome library bundle" error. An unrecognized
    // path (resolve() returns undefined) is unaffected: it still reaches the builder/verifier exactly as
    // before this resolver existed.
    private readonly resolveProject: ProjectResolving;

    constructor(
        pokieVersion: string,
        builder: CertificationPackBuilding = new CertificationPackBuilder(pokieVersion),
        verifier: CertificationPackVerifying = new CertificationPackVerifier(),
        loadJson: (filePath: string) => unknown = (filePath) => JSON.parse(fs.readFileSync(filePath, "utf-8")),
        resolveProject: ProjectResolving = new ProjectTargetResolver(),
    ) {
        this.builder = builder;
        this.verifier = verifier;
        this.loadJson = loadJson;
        this.resolveProject = resolveProject;
    }

    public getName(): string {
        return "certification";
    }

    public getDescription(): string {
        return (
            "Build a certification pack from an outcome library, or verify one " +
            '("pokie certification build <libraryDir> <config.json>" / "pokie certification verify <certDir> --source <folder>").'
        );
    }

    public getCommanderCommand(): Command {
        return this.buildCommand();
    }

    // Two ordinary-word verbs ("build"/"verify") sharing one parent Commander instance — real nested
    // subcommands (see cli/commands/internal/CommanderCliAdapter.ts), so Commander itself both
    // dispatches by exact verb name and validates each verb's own args/options. The messages passed
    // to translateCommanderError are picked per-verb (from args[0], read before parsing) since a
    // structural error caught at the shared parent.parseAsync() call doesn't otherwise say which
    // subcommand it came from; an empty/unrecognized verb falls back to the combined USAGE+hint the
    // original hand-rolled switch's own `default` case threw.
    public run(args: string[]): Promise<number> {
        // Keep a missing verb's combined usage+hint failure separate from explicit
        // help requests, which Commander renders and the shared adapter accepts.
        if (args.length === 0) {
            return Promise.reject(new Error(`${USAGE}\n${CONFIG_HINT}`));
        }

        const exitCodeRef = {value: 0};
        const parent = this.buildCommand(exitCodeRef);
        const verb = args[0];
        let verbMessages: CommanderErrorMessages = {};
        if (verb === "build") {
            verbMessages = {
                missingArgument: `${BUILD_USAGE}\n${CONFIG_HINT}`,
                unknownOption: (flag) => `Unknown option "${flag}". ${BUILD_USAGE}`,
                optionMissingArgument: (flag) => (flag === "--out" ? `--out requires a directory path. ${BUILD_USAGE}` : `Unknown option "${flag}". ${BUILD_USAGE}`),
            };
        } else if (verb === "verify") {
            verbMessages = {
                missingArgument: VERIFY_USAGE,
                unknownOption: (flag) => `Unknown option "${flag}". ${VERIFY_USAGE}`,
                optionMissingArgument: (flag) => (flag === "--source" ? `--source requires a directory path. ${VERIFY_USAGE}` : `Unknown option "${flag}". ${VERIFY_USAGE}`),
            };
        }

        return parent
            .parseAsync(args, {from: "user"})
            .then(() => exitCodeRef.value)
            .catch((error: unknown) => {
                if (isCommanderHelpDisplay(error)) {
                    return 0;
                }
                throw translateCommanderError(error, {
                    ...verbMessages,
                    unknownCommand: `${USAGE}\n${CONFIG_HINT}`,
                    noCommand: `${USAGE}\n${CONFIG_HINT}`,
                });
            });
    }

    // Builds the exact Commander tree run() itself parses argv with -- the same object graph both
    // getCommanderCommand() (for help-coverage introspection) and run() (for real parsing) use, so the
    // two can never drift apart. `exitCodeRef` is written by whichever verb's action actually runs;
    // run() supplies its own real box and reads it back once parsing resolves, while
    // getCommanderCommand() never parses this tree at all, so its own default box is never read.
    private buildCommand(exitCodeRef: {value: number} = {value: 0}): Command {
        const parent = createCommanderCliCommand("certification").description(this.getDescription());

        parent
            .command("build")
            .description("Build a certification pack from an outcome library.")
            .argument("<libraryDir>", "an existing outcome-library bundle directory (create one with \"pokie build <config.json> --target outcomeLibrary --out <libraryDir>\")")
            .argument("<config.json>", "lists one sample source per mode -- see docs/certification-pack.md")
            .argument("[excess...]", "rejected if present -- this verb takes no further positionals")
            .option("--out <dir>", "output directory (default: a \"certification\" sibling of <config.json>)", parseNonEmptyPathOption("--out", BUILD_USAGE, "directory"))
            .action(async (libraryDir: string, configPath: string, excess: string[], options: {out?: string}) => {
                if (excess.length > 0) {
                    throw new Error(`Unknown option "${excess[0]}". ${BUILD_USAGE}`);
                }
                const outDir = options.out ?? path.join(path.dirname(configPath), "certification");
                const controller = new AbortController();
                const onCancel = () => controller.abort();
                process.once("SIGINT", onCancel);
                try {
                    exitCodeRef.value = await this.executeBuild(libraryDir, configPath, outDir, controller.signal);
                } finally {
                    process.off("SIGINT", onCancel);
                }
            });

        parent
            .command("verify")
            .description("Verify a certification pack against its outcome library folder.")
            .argument("<certDir>", "an existing certification pack directory built by \"pokie certification build\"")
            .argument("[excess...]", "rejected if present -- this verb takes no further positionals")
            .option("--source <folder>", "the outcome library folder the certification pack was built from (required)")
            .option("--template <json>", "explicit custom presentation template file")
            .option("--trusted-sources <json>", "explicit relocated model/report/replay/revision trusted sources JSON")
            .action(async (certDir: string, excess: string[], options: {source?: string; trustedSources?: string; template?: string}) => {
                if (excess.length > 0) {
                    throw new Error(`Unknown option "${excess[0]}". ${VERIFY_USAGE}`);
                }
                if (options.source === undefined) {
                    throw new Error(`--source <folder> is required. ${VERIFY_USAGE}`);
                }
                const controller = new AbortController();
                const onCancel = () => controller.abort();
                process.once("SIGINT", onCancel);
                try {
                    exitCodeRef.value = await this.executeVerify(certDir, options.source, options.trustedSources, controller.signal, options.template);
                } finally {
                    process.off("SIGINT", onCancel);
                }
            });

        return parent;
    }

    private async executeBuild(libraryDir: string, configPath: string, outDir: string, signal?: AbortSignal): Promise<number> {
        await this.checkOutcomeLibrarySource(libraryDir, CERTIFICATION_BUILD_OPERATION);

        const descriptor = this.loadDescriptor(configPath);

        const modes: CertificationPackModeSampleInput[] = descriptor.modes.map((entry) => ({
            modeName: entry.modeName,
            seed: entry.seed,
            sampleCount: entry.sampleCount,
        }));

        let result: CertificationPackBuildResult;
        try {
            result = await this.builder.buildFromBundle(libraryDir, modes, outDir, {signal, ...(descriptor.pack ? {pack: descriptor.pack} : {}), ...(descriptor.output ? {output: descriptor.output} : {})});
        } catch (error) {
            if (error instanceof CertificationPackBuildCancelledError) {
                console.error("Certification/evidence build was cancelled. No incomplete evidence was published; retry the same command when ready.");
                return 130;
            }
            throw error;
        }
        const errors = result.issues.filter((issue) => issue.severity === "error");
        const warnings = result.issues.filter((issue) => issue.severity !== "error");

        if (errors.length > 0) {
            console.error(`Could not build a certification pack from "${libraryDir}" to "${outDir}" (${errors.length} error(s)):`);
            this.printIssues(errors);
            return 1;
        }

        console.log(CERTIFICATION_PREPARATION_NOTICE);
        if (result.index) console.log(`Model coverage: ${result.index.pack.support.coverage}. ${result.index.pack.support.limitations.join(" ")}`);
        console.log(`Built a certification pack from "${libraryDir}" to "${outDir}":`);
        for (const file of result.files) {
            console.log(`  wrote  ${file}`);
        }
        for (const issue of warnings) {
            console.log(`  warning  ${issue.code}: ${issue.message}`);
        }

        return 0;
    }

    private async executeVerify(certDir: string, sourceLibraryDir: string, trustedSourcesPath?: string, signal?: AbortSignal, templateFile?: string): Promise<number> {
        await this.checkOutcomeLibrarySource(sourceLibraryDir, CERTIFICATION_VERIFY_OPERATION);

        let pack: CertificationPackInputs | undefined;
        if (trustedSourcesPath) {
            const raw = readJsonFileWithContext(this.loadJson, trustedSourcesPath, "the trusted-sources file");
            validateCertificationPackInputs(raw);
            pack = this.resolveTrustedSources(raw, trustedSourcesPath);
        }
        if (templateFile !== undefined) {
            // Validate the caller's explicit authority before verification so a missing, directory-shaped or
            // malformed template names itself instead of surfacing as a raw ENOENT/EISDIR/JSON error.
            validateCertificationPackTemplate(readJsonFileWithContext(this.loadJson, templateFile, "the presentation template file"));
        }
        const issues = await this.verifier.verify(certDir, {sourceLibraryDir, ...(pack ? {pack} : {}), ...(signal ? {signal} : {}), ...(templateFile ? {templateFile} : {})});
        const errors = issues.filter((issue) => issue.severity === "error");
        const rest = issues.filter((issue) => issue.severity !== "error");

        if (errors.length > 0) {
            console.error(`"${certDir}" did not verify as a valid certification pack (${errors.length} error(s)):`);
            this.printIssues(errors);
            return 1;
        }

        console.log(CERTIFICATION_PREPARATION_NOTICE);
        console.log(`"${certDir}" verified successfully as a certification pack.`);
        for (const issue of rest) {
            console.log(`  ${issue.severity}  ${issue.code}: ${issue.message}`);
        }

        return 0;
    }

    // Only ever rejects a *recognized*-but-wrong-type source (a tsPackage/blueprint/stakeAdapter/
    // parWorkbook/wasm path) with a capability diagnostic explaining exactly why certification can't run
    // against it -- the same "only reject a recognized mismatch, never an unrecognized path" discipline
    // BuildCommand's own runDefault() already follows. An unrecognized path -- resolve() returns undefined,
    // e.g. an arbitrary or malformed directory this resolver can't classify at all -- falls straight through
    // to this.builder/this.verifier exactly as it always has, so an ordinary "not a valid outcome library
    // bundle" error is unaffected.
    private async checkOutcomeLibrarySource(libraryDir: string, operation: PokieOperation): Promise<void> {
        const project = await this.resolveProject.resolve(libraryDir);
        if (project === undefined || project.type === "outcomeLibrary") {
            return;
        }

        const diagnostic = describeUnsupportedProjectOperation(project, operation);
        if (diagnostic !== undefined) {
            throw new UnsupportedProjectOperationError(diagnostic);
        }
    }

    private printIssues(issues: ValidationIssue[]): void {
        for (const issue of issues) {
            console.error(`  - ${issue.code}: ${issue.message}`);
        }
    }

    private resolveTrustedSources(input: CertificationPackInputs, configPath: string): CertificationPackInputs {
        const resolve = (file: string) => path.resolve(path.dirname(configPath), file);
        return {...input, ...(input.modelSource ? {modelSource: resolve(input.modelSource)} : {}), ...(input.reportFiles ? {reportFiles: input.reportFiles.map(resolve)} : {}), ...(input.replayFiles ? {replayFiles: input.replayFiles.map(resolve)} : {})};
    }

    private loadDescriptor(configPath: string): BuildDescriptor {
        const parsed = readJsonFileWithContext(this.loadJson, configPath, "the certification config");
        if (typeof parsed !== "object" || parsed === null || !Array.isArray((parsed as {modes?: unknown}).modes)) {
            throw new Error(`"${configPath}" is not a valid certification bundle config. ${CONFIG_HINT}`);
        }

        const modes = (parsed as {modes: unknown[]}).modes.map((entry, position) => {
            if (
                typeof entry !== "object" ||
                entry === null ||
                typeof (entry as {modeName?: unknown}).modeName !== "string" ||
                typeof (entry as {seed?: unknown}).seed !== "string" ||
                typeof (entry as {sampleCount?: unknown}).sampleCount !== "number"
            ) {
                throw new Error(`"${configPath}": modes[${position}] must be an object with a string "modeName"/"seed" and a number "sampleCount". ${CONFIG_HINT}`);
            }
            const e = entry as BuildDescriptorModeEntry;
            return {modeName: e.modeName, seed: e.seed, sampleCount: e.sampleCount};
        });

        const extra = parsed as {pack?: unknown; output?: unknown};
        if (extra.pack !== undefined) validateCertificationPackInputs(extra.pack);
        if (extra.output !== undefined) validateCertificationPackOutput(extra.output);
        const output = extra.output as CertificationPackOutput | undefined;
        return {modes, ...(extra.pack ? {pack: this.resolveTrustedSources(extra.pack as CertificationPackInputs, configPath)} : {}), ...(output ? {output: {...output, ...(output.templateFile ? {templateFile: path.resolve(path.dirname(configPath), output.templateFile)} : {})}} : {})};
    }

}
