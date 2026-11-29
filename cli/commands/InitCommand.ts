import {Command} from "commander";
import fs from "fs";
import path from "path";
import {buildPackageJsonPatch, PackageJsonLike, PokieGamePackageValidating, PokieGamePackageValidator} from "@fromstan/pokie";
import {CliCommandHandling} from "../CliCommandHandling.js";
import {RuntimePreparationCancelledError} from "../runtime/RuntimePreparationCancelledError.js";
import {GamePackagePreparationError, GamePackagePreparationPhase} from "../prepare/GamePackagePreparationError.js";
import {extractNpmStderr, PackageCommandRunning, runPackageCommand} from "../prepare/PackageCommandRunner.js";
import {GamePackageMergeOverrides, GamePackageMerging} from "../scaffold/GamePackageMerging.js";
import {GamePackageMerger} from "../scaffold/GamePackageMerger.js";
import {ScaffoldResult} from "../scaffold/ScaffoldResult.js";
import {createCommanderCliCommand, isCommanderHelpDisplay, translateCommanderError} from "./internal/CommanderCliAdapter.js";
import {quoteShellArgument} from "./internal/quoteShellArgument.js";

const USAGE =
    "Usage: pokie init [directory] [--package-name <name>] [--game-id <id>] [--game-name <name>] " +
    "[--version <version>] [--yes] [--no-install] [--no-prepare]";

type ParsedInitArgs = {
    directory: string;
    packageName?: string;
    gameId?: string;
    gameName?: string;
    version?: string;
    yes: boolean;
    install: boolean;
    prepare: boolean;
};

// True for a directory this command should refuse to touch without an explicit --yes: it already
// exists, already has *something* in it, and that something isn't recognizable as this tool's own
// earlier work (a package.json this command itself has already patched -- see isCompatiblePokiePackage).
// An empty or not-yet-existing directory, and a directory this command already merged into (a retry
// after a failed install/build, or simply running "pokie init" again), both return false -- neither
// ever needs --yes.
export function defaultDirectoryNeedsConfirmation(resolvedDir: string): boolean {
    if (!fs.existsSync(resolvedDir)) {
        return false;
    }
    if (fs.readdirSync(resolvedDir).length === 0) {
        return false;
    }

    const packageJsonPath = path.join(resolvedDir, "package.json");
    if (!fs.existsSync(packageJsonPath)) {
        return true;
    }
    try {
        const pkg = JSON.parse(fs.readFileSync(packageJsonPath, "utf-8")) as PackageJsonLike;
        return !isCompatiblePokiePackage(pkg);
    } catch {
        return true;
    }
}

// Merely depending on "pokie" doesn't prove a package.json is this tool's own earlier work -- any npm
// project that uses pokie as a library would match that. "pokie.entry" is different: GamePackageMerger
// (buildPackageJsonPatch) always writes it, atomically alongside main/exports/scripts.build, to the
// exact same fixed path every time it patches package.json, and no other tool has a reason to write
// that specific field. So a package.json whose own "pokie.entry" already matches what a fresh merge
// would write there is unambiguously a package this command already merged into (or one authored to be
// resumable by it) -- safe to retry without --yes -- while one that merely lists "pokie" as a dependency
// is not.
function isCompatiblePokiePackage(pkg: PackageJsonLike): boolean {
    const requiredEntry = buildPackageJsonPatch({}, "0.0.0").pokie?.entry;
    return pkg.pokie?.entry !== undefined && pkg.pokie.entry === requiredEntry;
}

export class InitCommand implements CliCommandHandling {
    private readonly merger: GamePackageMerging;
    private readonly runCommand: PackageCommandRunning;
    private readonly validator: PokieGamePackageValidating;
    private readonly directoryNeedsConfirmation: (resolvedDir: string) => boolean;
    private readonly hasInstalledDependencies: (resolvedDir: string) => boolean;
    private readonly pokiePackageRoot: string | undefined;

    constructor(
        pokieVersion: string,
        merger: GamePackageMerging = new GamePackageMerger(pokieVersion),
        runCommand: PackageCommandRunning = runPackageCommand,
        validator: PokieGamePackageValidating = new PokieGamePackageValidator(),
        directoryNeedsConfirmation: (resolvedDir: string) => boolean = defaultDirectoryNeedsConfirmation,
        pokiePackageRoot?: string,
        hasInstalledDependencies: (resolvedDir: string) => boolean = (resolvedDir) => fs.existsSync(path.join(resolvedDir, "node_modules")),
    ) {
        this.merger = merger;
        this.runCommand = runCommand;
        this.validator = validator;
        this.directoryNeedsConfirmation = directoryNeedsConfirmation;
        this.pokiePackageRoot = pokiePackageRoot === undefined ? undefined : path.resolve(pokiePackageRoot);
        this.hasInstalledDependencies = hasInstalledDependencies;
    }

    public getName(): string {
        return "init";
    }

    public getDescription(): string {
        return (
            "Turn the current or given [directory] into a ready-to-run POKIE game package in place: patch " +
            "package.json, add the TypeScript config, README and editable source entry where missing, then " +
            "install dependencies, build and verify. Use --package-name/--game-id/--game-name/--version to " +
            "override the directory-derived defaults. It never asks game-design questions; use \"pokie create\" " +
            "and \"pokie build\" for those."
        );
    }

    public getCommanderCommand(): Command {
        return this.buildCommand();
    }

    public run(args: string[]): Promise<number> {
        let parsed: ParsedInitArgs;
        try {
            parsed = this.parseArgs(args);
        } catch (error) {
            if (isCommanderHelpDisplay(error)) {
                return Promise.resolve(0);
            }
            // Rethrown synchronously (never Promise.reject) -- parseArgs() itself always throws
            // synchronously, same as before --help existed, and this command's own contract (see
            // InitCommand.test.ts) expects run() to throw synchronously here too, not return a
            // rejected promise.
            throw error;
        }
        try {
            return this.runInit(parsed);
        } catch (error) {
            return Promise.reject(error);
        }
    }

    // Builds the exact Commander tree parseArgs() itself parses argv with -- the same object graph both
    // getCommanderCommand() (for help-coverage introspection) and parseArgs() (for real parsing) use, so
    // the two can never drift apart. `resultRef` is written by the action; parseArgs() supplies its own
    // real box and reads it back once parsing resolves, while getCommanderCommand() never parses this
    // tree at all, so its own default box is never read.
    private buildCommand(resultRef: {value?: ParsedInitArgs} = {}): Command {
        return createCommanderCliCommand("init")
            .description(this.getDescription())
            .argument("[directory]", "directory to initialize in place (default: the current directory)")
            .argument("[excess...]", "rejected if present -- this command takes no further positionals")
            .option("--package-name <name>", "override the package.json \"name\" (default: derived from the directory)")
            .option("--game-id <id>", "override the game package id (default: derived from the directory)")
            .option("--game-name <name>", "override the game package name (default: derived from the directory)")
            .option("--version <version>", "override the initial package/game version (default: \"0.1.0\")")
            .option("--yes", "confirm merging into a non-empty directory that doesn't look like a POKIE package yet")
            .option("--no-install", "skip \"npm install\"; keeps an existing dependency tree (refuses before writing when none exists)")
            .option("--no-prepare", "scaffold files only -- skip installing dependencies, building, and verifying")
            .action(
                (
                    directory: string | null,
                    excess: string[],
                    options: {
                        packageName?: string;
                        gameId?: string;
                        gameName?: string;
                        version?: string;
                        yes?: boolean;
                        install: boolean;
                        prepare: boolean;
                    },
                ) => {
                    if (excess.length > 0) {
                        throw new Error(`Unexpected extra argument "${excess[0]}". ${USAGE}`);
                    }
                    resultRef.value = {
                        directory: directory ?? ".",
                        packageName: options.packageName,
                        gameId: options.gameId,
                        gameName: options.gameName,
                        version: options.version,
                        yes: options.yes ?? false,
                        install: options.install,
                        prepare: options.prepare,
                    };
                },
            );
    }


    private parseArgs(args: string[]): ParsedInitArgs {
        const resultRef: {value?: ParsedInitArgs} = {};
        const command = this.buildCommand(resultRef);

        try {
            command.parse(args, {from: "user"});
        } catch (error) {
            if (isCommanderHelpDisplay(error)) {
                throw error;
            }
            throw translateCommanderError(error, {
                unknownOption: (flag) => `Unknown option "${flag}". ${USAGE}`,
                optionMissingArgument: (flag) => `Unknown option "${flag}". ${USAGE}`,
            });
        }
        return resultRef.value!;
    }

    private async runInit(parsed: ParsedInitArgs): Promise<number> {
        const projectRoot = path.resolve(parsed.directory);

        if (fs.existsSync(projectRoot) && !fs.statSync(projectRoot).isDirectory()) {
            console.error(`"${projectRoot}" is not a directory. Choose a directory to initialize.`);
            return 1;
        }

        if (this.directoryNeedsConfirmation(projectRoot) && !parsed.yes) {
            console.error(
                `"${projectRoot}" already has files in it and doesn't look like a POKIE package yet.\n` +
                    `Re-run with --yes to merge POKIE's package files into it -- existing files are only ever ` +
                    "added to, never overwritten.",
            );
            return 1;
        }

        // --no-install is a "keep the dependency tree I already have" promise, never a "create one"
        // promise. On a fresh directory there is nothing to keep, so preparation would always fail on
        // the first `npm run build` after this command had already written its scaffold. Refuse before
        // writing anything instead, and point at the two commands that can actually work.
        if (!parsed.install && parsed.prepare && !this.hasInstalledDependencies(projectRoot)) {
            console.error(
                `"${projectRoot}" has no installed dependency tree for --no-install to keep.\n` +
                    "Use --no-prepare to scaffold the files only, or run \"pokie init\" without --no-install to install " +
                    "and verify automatically.",
            );
            return 1;
        }

        const overrides: GamePackageMergeOverrides = {
            packageName: parsed.packageName,
            id: parsed.gameId,
            name: parsed.gameName,
            version: parsed.version,
        };
        const scaffold = this.merger.merge(projectRoot, overrides);

        for (const file of scaffold.createdFiles) {
            console.log(`  created  ${file}`);
        }
        for (const file of scaffold.updatedFiles) {
            console.log(`  updated  ${file}`);
        }
        for (const file of scaffold.skippedFiles) {
            console.log(`  skipped  ${file} (already exists)`);
        }

        if (!parsed.prepare) {
            const quotedProjectRoot = quoteShellArgument(projectRoot);
            console.log(`\nGame package "${scaffold.info.name}" (id: "${scaffold.info.id}") scaffolded in "${projectRoot}".`);
            console.log(`Next: run "pokie init ${quotedProjectRoot}" again without --no-prepare to install and verify it automatically.`);
            if (this.pokiePackageRoot !== undefined) {
                console.log(`Or, to prepare it manually against this POKIE installation:`);
                console.log(`  npm install ${quoteShellArgument(this.pokiePackageRoot)}`);
                console.log(`  npm run build`);
                console.log(`Note: @fromstan/pokie is not published at a matching version yet; a bare "npm install" against the registry will fail until it is.`);
            } else {
                console.log(`Or run "npm install" then "npm run build" in "${projectRoot}" once its @fromstan/pokie dependency is resolvable.`);
            }
            return 0;
        }

        const controller = new AbortController();
        const cancel = (): void => {
            if (!controller.signal.aborted) {
                console.log("Cancelling package preparation…");
                controller.abort(new RuntimePreparationCancelledError("Package preparation was cancelled."));
            }
        };
        // Keep handling interrupts until the runner has drained its owned process tree and the
        // local dependency wrapper has restored portable metadata, including repeated Ctrl+C.
        process.on("SIGINT", cancel);
        process.on("SIGTERM", cancel);
        try {
            if (parsed.install) {
                await this.runManagedCommand("dependencies", ["install"], projectRoot, controller.signal, extractNpmStderr);
            }
            try {
                await this.runManagedCommand("build", ["run", "build"], projectRoot, controller.signal);
            } catch (error) {
                if (!parsed.install && error instanceof GamePackagePreparationError && (/exited with 127\b/).test(error.message)) {
                    throw new GamePackagePreparationError(
                        "build",
                        `"npm run build" failed in "${projectRoot}" because its development dependencies are not installed. ` +
                            `--no-install keeps an existing dependency tree but cannot create one. Run "pokie init ${quoteShellArgument(projectRoot)}" ` +
                            `without --no-install, or install dependencies first, then retry.`,
                        error.details,
                    );
                }
                throw error;
            }
            await this.runVerifyPhase(projectRoot);
            controller.signal.throwIfAborted();

            this.printPrepared(scaffold, projectRoot);
            return 0;
        } finally {
            process.off("SIGINT", cancel);
            process.off("SIGTERM", cancel);
        }
    }

    private async runManagedCommand(
        phase: GamePackagePreparationPhase,
        npmArgs: string[],
        projectRoot: string,
        signal: AbortSignal,
        extractDetails?: (error: unknown) => string | undefined,
    ): Promise<void> {
        const npmCommand = `npm ${npmArgs.join(" ")}`;
        try {
            signal.throwIfAborted();
            await this.runCommand("npm", npmArgs, projectRoot, {signal});
            signal.throwIfAborted();
        } catch (error) {
            const detail = error instanceof Error ? error.message : String(error);
            throw new GamePackagePreparationError(
                phase,
                `"${npmCommand}" failed in "${projectRoot}": ${detail}\n` +
                    `Run "${npmCommand}" manually in "${projectRoot}" to see the full output, fix the underlying ` +
                    `issue, then re-run "pokie init ${quoteShellArgument(projectRoot)}" to retry.`,
                extractDetails?.(error),
            );
        }
    }

    private async runVerifyPhase(projectRoot: string): Promise<void> {
        const report = await this.validator.validate(projectRoot);
        if (report.valid) {
            return;
        }

        const details = report.errors.map((issue) => `  - ${issue.code}: ${issue.message}`).join("\n");
        throw new GamePackagePreparationError(
            "verify",
            `Prepared package "${projectRoot}" is not a valid POKIE game:\n${details}\n` +
                `If this is a missing/stale build, run "npm run build" in "${projectRoot}" so "dist/index.js" ` +
                `matches the current source, then re-run "pokie init ${quoteShellArgument(projectRoot)}".`,
        );
    }

    private printPrepared(scaffold: ScaffoldResult, projectRoot: string): void {
        const quotedProjectRoot = quoteShellArgument(projectRoot);
        console.log(`\nGame package "${scaffold.info.name}" (id: "${scaffold.info.id}") prepared and verified in "${projectRoot}".`);
        console.log(`Starter math is a balanced five-line demo, not a production-certified model; tune it before real-money use.`);
        console.log(`Load it anywhere with: loadPokieGame(${JSON.stringify(projectRoot)}) from "@fromstan/pokie".`);
        console.log(`Studio opens this code-first package read-only; use a Game Blueprint when you want to edit math visually.`);
        console.log(`\nNext:`);
        console.log(`  npx --no-install pokie validate ${quotedProjectRoot}`);
        console.log(`  npx --no-install pokie sim ${quotedProjectRoot} --rounds 10000 --seed demo --out sim.json`);
        console.log(`  npx --no-install pokie dev ${quotedProjectRoot}`);
        console.log(`  npm start`);
        console.log(`\nNote: while @fromstan/pokie 2.0.0 is unpublished, a bare "npm install" or "npm ci" in a fresh copy needs a published 2.0.0, a local tarball, or another "pokie init" run; the package.json itself stays portable.`);
    }
}
