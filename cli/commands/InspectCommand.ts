import {Command} from "commander";
import {
    describeProjectPresentation,
    OutcomeLibraryFolderReader,
    OutcomeLibraryFolderReading,
    PokieProject,
    ProjectResolving,
    ProjectTargetAmbiguousError,
    ProjectTargetMalformedError,
    ProjectTargetResolver,
    ProjectTargetUnsupportedError,
    readWasmComponentInfo,
    WASM_RUNTIME_PLAY_CAPABILITY,
    WASM_RUNTIME_REPLAY_CAPABILITY,
} from "@fromstan/pokie";
import fs from "fs";
import {CliCommandHandling} from "../CliCommandHandling.js";
import {createCommanderCliCommand, isCommanderHelpDisplay, translateCommanderError} from "./internal/CommanderCliAdapter.js";
import {quoteShellArgument} from "./internal/quoteShellArgument.js";

const USAGE = "Usage: pokie inspect <source>";

export class InspectCommand implements CliCommandHandling {
    private readonly resolveProject: ProjectResolving;
    private readonly outcomeLibraryReader: OutcomeLibraryFolderReading;

    constructor(
        resolveProject: ProjectResolving = new ProjectTargetResolver(),
        outcomeLibraryReader: OutcomeLibraryFolderReading = new OutcomeLibraryFolderReader(),
    ) {
        this.resolveProject = resolveProject;
        this.outcomeLibraryReader = outcomeLibraryReader;
    }

    public getName(): string {
        return "inspect";
    }

    public getDescription(): string {
        return "Identify a POKIE project and show its available next actions without running it.";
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
                    missingArgument: USAGE,
                    unknownOption: (flag) => `Unknown option "${flag}". ${USAGE}`,
                });
            });
    }

    // Builds the exact Commander tree run() itself parses argv with -- the same object graph both
    // getCommanderCommand() (for help-coverage introspection) and run() (for real parsing) use, so the
    // two can never drift apart. `exitCodeRef` is written by the action; run() supplies its own real
    // box and reads it back once parsing resolves, while getCommanderCommand() never parses this tree
    // at all, so its own default box is never read.
    private buildCommand(exitCodeRef: {value: number} = {value: 0}): Command {
        return createCommanderCliCommand("inspect")
            .description(this.getDescription())
            .argument("<source>", "a POKIE source: Game design (Blueprint) file, game package folder, Outcome Library folder, Stake Engine export, PAR workbook, or compatible WASM component")
            .argument("[excess...]", "rejected if present -- this command takes no further positionals")
            .action(async (source: string, excess: string[]) => {
                // An empty-string positional is "present" as far as Commander's own required-argument
                // check is concerned, but the pre-Commander behavior this preserves treated it the same
                // as an entirely missing one.
                if (!source || excess.length > 0) {
                    throw new Error(excess.length > 0 ? `Unknown option "${excess[0]}". ${USAGE}` : USAGE);
                }
                exitCodeRef.value = await this.inspect(source);
            });
    }

    private async inspect(projectPath: string): Promise<number> {
        let project: PokieProject | undefined;
        try {
            project = await this.resolveProject.resolve(projectPath);
        } catch (error) {
            console.error(this.describeInspectionFailure(projectPath, error));
            return 1;
        }

        if (project === undefined) {
            console.error(
                fs.existsSync(projectPath)
                    ? `"${projectPath}" is not a supported POKIE project. Choose a Game Blueprint, POKIE game package, Outcome Library, Stake Engine export, PAR workbook, or compatible WASM component.`
                    : `"${projectPath}" does not exist. Check the path, then run "pokie inspect <path>" again.`,
            );
            return 1;
        }

        try {
            await this.print(project);
            return 0;
        } catch (error) {
            if (project.type === "wasm" && error instanceof Error) {
                console.error(`POKIE could not inspect "${projectPath}". ${error.message}`);
                return 1;
            }
            throw error;
        }
    }

    private async print(project: PokieProject): Promise<void> {
        const presentation = describeProjectPresentation(project);
        const kind = presentation.kind === "Game Blueprint" ? "Game design (Blueprint)" : presentation.kind;
        console.log(`Inspecting ${kind} at "${project.rootPath}"\n`);
        console.log(`  kind             ${kind}`);
        console.log(`  purpose          ${presentation.purpose}`);

        const wasmManifest = project.type === "wasm" ? await this.printWasmManifest(project) : undefined;
        if (project.type === "outcomeLibrary") await this.printOutcomeLibraryModes(project);

        // Legacy components never have executable guidance. Canonical guidance itself is already
        // narrowed in describeProjectPresentation() from the resolved per-operation capabilities;
        // preserve that result rather than treating every artifact block as generically runnable.
        const nextActions = project.type === "wasm" && wasmManifest?.artifact === undefined ? [] : presentation.nextActions;
        if (nextActions.length > 0) {
            console.log("\nAvailable next actions:");
            for (const action of nextActions) {
                console.log(`  ${action.label}:\n    ${action.command.replace("<path>", quoteShellArgument(project.rootPath))}`);
            }
        }

        if (presentation.prerequisites.length > 0) {
            console.log("\nBefore you continue:");
            for (const prerequisite of presentation.prerequisites) {
                console.log(`  - ${prerequisite}`);
            }
        }
    }

    private async printOutcomeLibraryModes(project: Extract<PokieProject, {type: "outcomeLibrary"}>): Promise<void> {
        try {
            const index = await this.outcomeLibraryReader.readIndex(project.rootPath);
            if (index.modes.length === 0) return;
            console.log("\nAvailable modes:");
            for (const mode of index.modes) {
                const outcomes = `${mode.outcomeCount} outcome${mode.outcomeCount === 1 ? "" : "s"}`;
                const features = mode.generator?.sourceFeatures ?? [];
                const scope = features.length === 0 ? "" : `, paid-spin only — excludes ${features.join(", ")}`;
                const rtp = typeof mode.analysis?.rtp === "number" ? `, RTP ${(mode.analysis.rtp * 100).toFixed(2)}%` : "";
                console.log(`  ${mode.modeName}  (${outcomes}, stake ${mode.stake}${rtp}${scope})`);
                if (features.length > 0) {
                    console.log(
                        `    scope: these weights cover one paid entry spin; ${features.join(", ")} settle later, ` +
                        "so whole-round RTP is not established by this source.",
                    );
                    console.log('    next: use "pokie sim" for a whole-round estimate, or Studio exact math for an authored additive free-games total.');
                }
            }
            console.log(`\nUse --mode <modeName> with sim, sample, serve or replay.`);
        } catch (error) {
            // A structurally resolved Outcome Library whose index cannot be read is still a valid
            // inspection target; keep the ordinary presentation and add a short diagnostic instead
            // of failing the whole command.
            console.log(`\nAvailable modes: unavailable (${error instanceof Error ? error.message : String(error)}).`);
        }
    }

    private async printWasmManifest(project: PokieProject): Promise<import("@fromstan/pokie").PokieWasmComponentInfo> {
        const manifestRead = await readWasmComponentInfo(project);
        if (!manifestRead.supported) {
            throw new Error(manifestRead.diagnostic.message);
        }

        const {manifest} = manifestRead;
        console.log("\nDeclared component info:");
        console.log(`  component id     ${manifest.component.id}`);
        if (manifest.component.name !== undefined) console.log(`  component name   ${manifest.component.name}`);
        console.log(`  component version ${manifest.component.version}`);
        console.log(`  schema version   ${manifest.schemaVersion}`);
        console.log(`  serialization    session=${manifest.serialization.session}, play=${manifest.serialization.play}, state=${manifest.serialization.state}`);
        console.log(`  host requires    rng=${manifest.host.rng}, services=${manifest.host.services.length === 0 ? "none" : manifest.host.services.join(", ")}`);
        console.log(`  supported actions ${manifest.capabilities.length === 0 ? "none" : manifest.capabilities.join(", ")}`);
        if (manifest.artifact === undefined) {
            console.log("  runtime          legacy sidecar-only component (inspection-only)");
        } else {
            const declaredOperations = [
                ...(project.capabilities.includes(WASM_RUNTIME_PLAY_CAPABILITY) ? ["play"] : []),
                ...(project.capabilities.includes(WASM_RUNTIME_REPLAY_CAPABILITY) ? ["replay"] : []),
            ];
            console.log(`  runtime          ABI ${manifest.artifact.abiVersion}; ABI operations: ${declaredOperations.length === 0 ? "metadata only" : declaredOperations.join(", ")}`);
            console.log("  compatibility    compatible with this POKIE WASM runtime");
            console.log(`  integrity        ${manifest.artifact.sha256} (${manifest.artifact.bytes} bytes)`);
            console.log(`  connector        ${manifest.artifact.adapter}`);
        }
        return manifest;
    }

    private describeInspectionFailure(projectPath: string, error: unknown): string {
        if (error instanceof ProjectTargetMalformedError) {
            if (error.targetType === "wasm") {
                return `POKIE could not inspect "${projectPath}". ${error.message}`;
            }
            return `POKIE could not inspect "${projectPath}" because its project metadata is malformed. Fix the project metadata, then run "pokie inspect ${projectPath}" again.`;
        }
        if (error instanceof ProjectTargetUnsupportedError) {
            return `POKIE could not inspect "${projectPath}". ${error.message}`;
        }
        if (error instanceof ProjectTargetAmbiguousError) {
            return `POKIE could not identify one project kind for "${projectPath}". Keep one POKIE project format at this location, then inspect it again.`;
        }
        return `POKIE could not inspect "${projectPath}". Check that the path is readable and points to a supported POKIE project.`;
    }
}
