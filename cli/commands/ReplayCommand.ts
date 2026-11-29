import {projectPokieWasmRoundRecord} from "../../src/wasm/node/PokieWasmFileRuntimeAdapter.js";
import {advancePokieWasmReplay} from "../../src/wasm/PokieWasmCommands.js";
import {Command} from "commander";
import {
    POKIE_VERSION,
    validateAuditReplayDescriptor,
    describeUnavailableBuildOperation,
    loadPokieGame,
    OutcomeSourceReplayResult,
    PokieGame,
    PokieProject,
    ProjectResolving,
    ProjectTargetResolver,
    readWasmComponentInfo,
    replayOutcomeSourceProject,
    ReplayRecorder,
    ReplayRecording,
    releasePokieGame,
    REPLAY_OPERATION,
    SeededPokieWasmHost,
    loadPokieWasmFileRuntime,
} from "@fromstan/pokie";
import fs from "fs";
import path from "path";
import {CliCommandHandling} from "../CliCommandHandling.js";
import {passthroughRuntimePackageResolver, RuntimePackageResolving} from "../runtime/prepareRuntimePackage.js";
import {UnsupportedProjectOperationError} from "../runtime/UnsupportedProjectOperationError.js";
import {createCommanderCliCommand, isCommanderHelpDisplay, translateCommanderError} from "./internal/CommanderCliAdapter.js";
import {parseNonEmptyPathOption} from "./internal/parseNonEmptyPathOption.js";
import {assertDestinationIsAFile} from "./internal/assertDestinationIsAFile.js";
import {canonicalPlannedPath} from "./internal/canonicalPlannedPath.js";
import {pathEntryExists} from "./internal/pathEntryExists.js";
import {describeRuntimePackageLoadError} from "./internal/describeLocalRuntimeError.js";
import {assertDeclaredOutcomeLibraryMode} from "./internal/assertDeclaredOutcomeLibraryMode.js";

type ReplayOptions = {
    packageRoot: string;
    seed?: string;
    round: number;
    unit?: "step" | "logical-round";
    out?: string;
    mode?: string;
    recording?: string;
};

// Deliberately the non-generic (T = string) instantiation of replayOutcomeSourceProject's own signature --
// same rationale as OutcomeSourceCommand's own SampleFn: this command only ever deals in plain string
// outcome ids off the CLI.
type ReplayOutcomeSourceFn = (project: PokieProject, modeName: string, seed: string, round: number) => Promise<OutcomeSourceReplayResult>;

const USAGE =
    "Usage: pokie replay <packageRoot> --round <number> [--seed <string>] [--mode <betModeId>] [--out <file>] [--format json]\n" +
    "   or: pokie replay <outcomeLibraryPath> --round <number> --seed <string> --mode <modeName> [--out <file>]\n" +
    "   or: pokie replay <game.wasm> --round <number> --seed <string> [--out <file>]";

export class ReplayCommand implements CliCommandHandling {
    private readonly loadGame: (packageRoot: string) => Promise<PokieGame>;
    private readonly writeFile: (file: string, contents: string) => void;
    private readonly recorder: ReplayRecording;
    // Crosses from "the packageRoot the caller gave us" to "a real, loadable runtime" before this.loadGame
    // ever touches it -- see prepareRuntimePackage.ts's own doc comment. Defaults to a no-op
    // passthrough so every existing caller/test keeps behaving exactly as before this boundary existed;
    // cli/pokie.ts wires the real, materializing one in.
    private readonly resolveRuntimePackageRoot: RuntimePackageResolving;
    // Decides, ahead of resolveRuntimePackageRoot/loadGame, whether packageRoot is a resolved
    // "outcomeLibrary"/"stakeAdapter" project -- see run()'s own routing. Defaults to the real
    // ProjectTargetResolver so every caller gets this routing for free; a test can still inject a stub.
    private readonly resolveProject: ProjectResolving;
    // The canonical outcome-source selector/session path a resolved "outcomeLibrary" project's replay is
    // actually served through -- see replayOutcomeSourceProject's own doc comment. Never reaches loadGame;
    // a resolved "stakeAdapter" project's own missing-capability diagnostic comes back through this same
    // function's {supported: false} result instead.
    private readonly replayOutcomeSource: ReplayOutcomeSourceFn;

    constructor(
        loadGame: (packageRoot: string) => Promise<PokieGame> = loadPokieGame,
        writeFile: (file: string, contents: string) => void = (file, contents) => fs.writeFileSync(file, contents, "utf-8"),
        recorder: ReplayRecording = new ReplayRecorder(),
        resolveRuntimePackageRoot: RuntimePackageResolving = passthroughRuntimePackageResolver,
        resolveProject: ProjectResolving = new ProjectTargetResolver(),
        replayOutcomeSource: ReplayOutcomeSourceFn = replayOutcomeSourceProject,
    ) {
        this.loadGame = loadGame;
        this.writeFile = writeFile;
        this.recorder = recorder;
        this.resolveRuntimePackageRoot = resolveRuntimePackageRoot;
        this.resolveProject = resolveProject;
        this.replayOutcomeSource = replayOutcomeSource;
    }

    public getName(): string {
        return "replay";
    }

    public getDescription(): string {
        return "Replay one round from a WASM build, an outcome library, a game package or a game design.";
    }

    public getCommanderCommand(): Command {
        return this.buildCommand();
    }

    public async run(args: string[]): Promise<void> {
        let options: ReplayOptions;
        try {
            options = this.parseArgs(args);
        } catch (error) {
            if (isCommanderHelpDisplay(error)) {
                return;
            }
            throw error;
        }

        // A resolved "outcomeLibrary"/"stakeAdapter" project is routed through the outcome-source selector
        // path below instead -- neither ever reaches resolveRuntimePackageRoot/loadGame (see
        // replayOutcomeSourceProject's own doc comment on why a "stakeAdapter" export can't be sampled at
        // all). A path that doesn't resolve to either of those two types -- including one ProjectResolving
        // doesn't recognize as any known project at all -- falls through to the original, unaffected
        // materialize-and-load flow.
        this.assertReplayOutputAvailable(options.packageRoot, options.out);
        let project: PokieProject | undefined;
        try {
            project = await this.resolveProject.resolve(options.packageRoot);
        } catch (error) {
            throw describeRuntimePackageLoadError(options.packageRoot, error);
        }
        if (options.recording && (project?.type === "wasm" || project?.type === "outcomeLibrary" || project?.type === "stakeAdapter")) throw new Error("Recorded package audit requires a compatible game package; WASM and outcome libraries retain their existing replay profiles.");
        if (options.unit === "logical-round" && (project?.type === "outcomeLibrary" || project?.type === "stakeAdapter")) throw new Error("Logical-round replay is supported only by game packages declaring logical progress.");
        if (project !== undefined && (project.type === "outcomeLibrary" || project.type === "stakeAdapter")) {
            await this.runOutcomeSourceReplay(project, options);
            return;
        }
        if (project?.type === "wasm") {
            await this.runWasmReplay(project, options);
            return;
        }

        const resolution = await this.resolveRuntimePackageRoot(options.packageRoot);
        let game: PokieGame;
        try {
            game = await this.loadGame(resolution.runtimePath);
        } finally {
            await resolution.release();
        }
        let descriptor;
        try {
            if (options.recording) {
                const recording: unknown = JSON.parse(fs.readFileSync(options.recording, "utf-8"));
                validateAuditReplayDescriptor(recording, game);
                descriptor = new ReplayRecorder().replay(game, recording.audit);
            } else descriptor = this.recorder.record({game, seed: options.seed, round: options.round, unit: options.unit, betModeId: options.mode});
        } finally {
            await releasePokieGame(game);
        }
        const json = JSON.stringify(descriptor, null, 4);

        if (options.out) {
            this.writeFile(options.out, json);
        }

        console.log(json);
        if (options.out) {
            console.log(`\nReplay written to "${options.out}".`);
        }
    }

    /** Runs a canonical component through its portable session facade, never a package loader. */
    private async runWasmReplay(project: PokieProject, options: ReplayOptions): Promise<void> {
        const operationDiagnostic = describeUnavailableBuildOperation(project, REPLAY_OPERATION);
        if (operationDiagnostic !== undefined) throw new UnsupportedProjectOperationError(operationDiagnostic);
        const manifestRead = await readWasmComponentInfo(project);
        if (!manifestRead.supported || manifestRead.canonical === undefined) {
            const diagnostic = describeUnavailableBuildOperation(project, REPLAY_OPERATION);
            if (diagnostic !== undefined) throw new UnsupportedProjectOperationError(diagnostic);
            throw new Error("This WASM component is inspection-only and cannot be replayed.");
        }
        const seed = options.seed ?? "pokie-wasm-replay";
        const startedAt = Date.now();
        const runtime = await loadPokieWasmFileRuntime(project.rootPath, new SeededPokieWasmHost(seed));
        try {
            let state: import("../../src/wasm/PokieWasmRuntimeApi.js").PokieWasmRestorableState = {schemaVersion: "pokie.state.v2", seed, drawCount: 0, sequence: 0, credits: 1000};
            let stateBeforeFinal;
            let finalRound;
            let totalBet = 0,
                totalWin = 0,
                totalPayout = 0;
            for (let index = 0; index < options.round; index++) {
                const replay = await advancePokieWasmReplay(runtime, state, {mode: options.mode, unit: options.unit, index});
                stateBeforeFinal = replay.stateBeforeFinal;
                state = replay.stateAfter;
                finalRound = replay.rounds[replay.rounds.length - 1];
                totalBet += finalRound.stake;
                totalWin += finalRound.win ?? finalRound.payout;
                totalPayout += finalRound.payout;
            }
            const canSerialize = runtime.manifest.capabilities.includes("runtime.serialize");
            const descriptor = {
                ...(finalRound?.network ?? {}),
                sessionId: `wasm-${seed}-${options.round}`,
                game: {id: runtime.manifest.component.id, name: runtime.manifest.component.name ?? runtime.manifest.component.id, version: runtime.manifest.component.version},
                seed,
                round: options.round,
                totalBet,
                totalWin, totalPayout,
                credits: finalRound?.credits ?? 1000,
                screen: finalRound === undefined ? null : finalRound.screen.map((reel) => [...reel]),
                ...(finalRound && runtime.manifest.capabilities.includes("artifact.inspect") ? {artifact: projectPokieWasmRoundRecord(finalRound, {game: {id: runtime.manifest.component.id, name: runtime.manifest.component.name ?? runtime.manifest.component.id, version: runtime.manifest.component.version}, pokieVersion: POKIE_VERSION, ...(runtime.manifest.artifact?.configurationHash ? {configHash: runtime.manifest.artifact.configurationHash} : {})}, `wasm:replay:${seed}:${options.round}`)} : {}),
                ...(finalRound?.logicalRound ? {logicalRound: finalRound.logicalRound} : {}),
                ...(finalRound?.sequenceSelections ? {sequenceSelections: finalRound.sequenceSelections} : {}),
                timestamp: startedAt,
                durationMs: Date.now() - startedAt,
                ...(canSerialize && stateBeforeFinal !== undefined ? {stateBefore: stateBeforeFinal as unknown as Record<string, unknown>} : {}),
                ...(canSerialize ? {stateAfter: state as unknown as Record<string, unknown>} : {}),
            };
            const json = JSON.stringify(descriptor, null, 4);
            if (options.out) this.writeFile(options.out, json);
            console.log(json);
            // Keep stdout valid JSON (including for scripts) while naming the two different totals a reader sees.
            console.error(`Totals are cumulative through round ${options.round}; artifact.totalWin is round ${options.round} only.`);
            if (options.out) console.log(`\nReplay written to "${options.out}".`);
        } finally {
            runtime.dispose();
        }
    }

    // Commander declares/validates <packageRoot>, --seed/--out (unvalidated), --round (a custom parser
    // for a positive integer), and --format (validated to only accept "json", but per the original its
    // parsed value is never actually wired into anything else -- kept "validated but inert" here too).
    // --round is deliberately left a plain (non-required) option rather than Commander's own
    // .requiredOption() -- see the "required options" gotcha in CommanderCliAdapter.ts's callers -- so
    // its presence is checked manually in the action, in the same relative position (after all other
    // parsing/validation succeeds) the original's end-of-loop "if (round === undefined)" check occupied.
    // A trailing "[excess...]" catches any stray bare positional, matching the original loop's default
    // case treating any unmatched token as an "Unknown option".
    // Builds the exact Commander tree parseArgs() itself parses argv with -- the same object graph both
    // getCommanderCommand() (for help-coverage introspection) and parseArgs() (for real parsing) use, so
    // the two can never drift apart. `resultRef` is written by the action; parseArgs() supplies its own
    // real box and reads it back once parsing resolves, while getCommanderCommand() never parses this
    // tree at all, so its own default box is never read.
    private buildCommand(resultRef: {value?: ReplayOptions} = {}): Command {
        return createCommanderCliCommand("replay")
            .description(this.getDescription())
            .argument("<packageRoot>", "a POKIE game package, game design, WASM build, or outcome-library folder (with --mode)")
            .argument("[excess...]", "rejected if present -- this command takes no further positionals")
            .option("--recording <file>", "verify a recorded audit round against this compatible package; no wallet or live session required")
            .option("--seed <string>", "seed to replay against (WASM default: pokie-wasm-replay; required for a native outcome-library bundle)")
            .option("--round <number>", "round index to replay (required)", (value: string) => {
                const parsed = Number(value);
                if (!Number.isInteger(parsed) || parsed < 1) {
                    throw new Error(`--round must be a positive integer. ${USAGE}`);
                }
                return parsed;
            })
            .option("--unit <unit>", "package replay address unit: step or logical-round", (value: string) => {
                if (value !== "step" && value !== "logical-round") throw new Error("--unit must be step or logical-round");
                return value;
            })
            .option("--out <file>", "write the replay descriptor JSON to this path", parseNonEmptyPathOption("--out", USAGE))
            .option("--format <format>", "only \"json\" is supported (validated, but the output is always JSON)", (value: string) => {
                if (value !== "json") {
                    throw new Error(`--format only supports "json". ${USAGE}`);
                }
                return value;
            })
            .option("--mode <modeName>", "package bet mode to select repeatedly at available entries (step replay only); required for native outcome-library replay")
            .addHelpText("after", "\nPackage --mode uses the shared simulation policy: repeat selection at available entries, leaving zero-stake purchase continuations uncharged. The descriptor retains modePolicy and executed commands. It cannot be combined with --unit logical-round or --recording.\n")
            .addHelpText("after", "\nWASM: --round N replays N rounds and reports cumulative totalBet/totalWin.\nUse the same explicit --seed as run/sim; declared features support --mode and --unit logical-round.\nExample: pokie sim game.wasm --rounds 6 --workers 1 --seed demo --format json\n         pokie replay game.wasm --round 6 --seed demo\n")
            .action(
                (packageRoot: string, excess: string[], options: {seed?: string; round?: number; out?: string; format?: string; mode?: string; unit?: "step" | "logical-round"; recording?: string}) => {
                    if (excess.length > 0) {
                        throw new Error(`Unknown option "${excess[0]}". ${USAGE}`);
                    }
                    if (options.recording && (options.seed !== undefined || options.round !== undefined || options.unit !== undefined || options.mode !== undefined)) throw new Error("--recording already binds commands, selections, seed and operation identity.");
                    if (options.round === undefined && !options.recording) {
                        throw new Error(`--round is required. ${USAGE}`);
                    }
                    resultRef.value = {packageRoot, seed: options.seed, round: options.round ?? 1, recording: options.recording, out: options.out, mode: options.mode, unit: options.unit};
                },
            );
    }

    private async runOutcomeSourceReplay(project: PokieProject, options: ReplayOptions): Promise<void> {
        if (!options.mode) {
            throw new Error(`--mode is required to replay a native outcome-library round. ${USAGE}`);
        }
        if (!options.seed) {
            throw new Error(`--seed is required to replay a native outcome-library round. ${USAGE}`);
        }
        if (project.type === "outcomeLibrary" && fs.existsSync(project.rootPath)) await assertDeclaredOutcomeLibraryMode(project.rootPath, options.mode);

        const result = await this.replayOutcomeSource(project, options.mode, options.seed, options.round);
        if (!result.supported) {
            throw new UnsupportedProjectOperationError(result.diagnostic);
        }

        const json = JSON.stringify(result.descriptor, null, 4);
        if (options.out) {
            this.writeFile(options.out, json);
        }

        console.log(json);
        if (options.out) {
            console.log(`\nReplay written to "${options.out}".`);
        }
    }


    // Replay descriptors are derived artifacts published to new files. Refuse an occupied destination, a folder,
    // and an output inside a package/outcome-library source tree before resolving or loading anything; the same
    // paths are otherwise a silent data-loss and source-mutation risk on this read-only replay surface.
    private assertReplayOutputAvailable(packageRoot: string, out: string | undefined): void {
        if (out === undefined) return;
        assertDestinationIsAFile(out);
        if (pathEntryExists(out)) {
            throw new Error(`Cannot write replay to "${out}" because that destination already exists. Choose a new unused --out path.`);
        }
        try {
            if (!fs.statSync(packageRoot).isDirectory()) return;
        } catch {
            return;
        }
        const relative = path.relative(canonicalPlannedPath(packageRoot), canonicalPlannedPath(out));
        if (relative === "" || (!relative.startsWith(".." + path.sep) && relative !== ".." && !path.isAbsolute(relative))) {
            throw new Error(`Cannot write replay to "${out}" because it is inside source "${packageRoot}". Choose a path outside the source project.`);
        }
    }

    private parseArgs(args: string[]): ReplayOptions {
        const resultRef: {value?: ReplayOptions} = {};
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
                    switch (flag) {
                        case "--seed":
                            return `--seed requires a value. ${USAGE}`;
                        case "--round":
                            return `--round must be a positive integer. ${USAGE}`;
                        case "--out":
                            return `--out requires a file path. ${USAGE}`;
                        case "--format":
                            return `--format only supports "json". ${USAGE}`;
                        case "--mode":
                            return `--mode requires a mode name. ${USAGE}`;
                        default:
                            return `Unknown option "${flag}". ${USAGE}`;
                    }
                },
            });
        }
        return resultRef.value!;
    }
}
