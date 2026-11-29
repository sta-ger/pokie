import {Command} from "commander";
import fs from "fs";
import {
    AggregateSimulationRunner,
    analyzeBlueprintMath,
    createAuthoredPokieGame,
    DEFAULT_BLUEPRINT_MATH_OUTCOME_CAP,
    GameBlueprint,
    GameBlueprintValidating,
    GameBlueprintValidator,
    RandomGameBlueprintGenerating,
    RandomGameBlueprintGenerator,
    RandomGameBlueprintVariantStrategy,
    resolveReelStripGeneration,
    SlotGameNameGenerator,
    writeReelStrips,
    type PokieGame,
} from "@fromstan/pokie";
import {applyBlueprintNameOverride} from "../build/applyBlueprintNameOverride.js";
import {buildRandomReelStripGeneration} from "../build/buildRandomReelStripGeneration.js";
import {createBlankGameBlueprint} from "../build/createBlankGameBlueprint.js";
import {createStarterGameBlueprint} from "../build/createStarterGameBlueprint.js";
import {CliCommandHandling} from "../CliCommandHandling.js";
import {deriveManifestDefaults} from "../scaffold/deriveManifestDefaults.js";
import {GameBlueprintWizard} from "../wizard/GameBlueprintWizard.js";
import {GameBlueprintWizarding} from "../wizard/GameBlueprintWizarding.js";
import {PromptAdapting} from "../wizard/PromptAdapting.js";
import {ReadlinePromptAdapter} from "../wizard/ReadlinePromptAdapter.js";
import {createCommanderCliCommand, isCommanderHelpDisplay, translateCommanderError} from "./internal/CommanderCliAdapter.js";
import {standardInputLooksScripted} from "./internal/standardInputLooksScripted.js";
import {quoteShellArgument} from "./internal/quoteShellArgument.js";
import {BlueprintFileWriteResult, writeBlueprintFileAtomically as writeBlueprintFileAtomicallyDefault} from "./internal/writeBlueprintFileAtomically.js";
import {assertBlueprintJsonDestination} from "./internal/assertBlueprintImportDestination.js";

type RandomPreset = "default" | "variant";

// The variant preset is a shape generator first: ways and cluster paytables are not tuned by the
// strategy itself. The CLI calibrates its written blueprint with this deterministic preview so
// "pokie create --preset variant" lands near a normal slot RTP instead of the 20%..860% range the
// raw shape can produce. The strategy remains a structural-demo generator for programmatic callers.
const VARIANT_TARGET_RTP = 0.96;
const VARIANT_CALIBRATION_SPINS = 5_000;

type VariantMathCalibration = {
    readonly measuredRtp: number;
    readonly targetRtp: number;
    readonly scale: number;
    readonly basis: "exact" | "sampled";
};

const USAGE = "Usage: pokie create [name] [--out <file>]";
const BLANK_USAGE = "Usage: pokie create [name] --blank [--out <file>]";
const RANDOM_USAGE = "Usage: pokie create [name] --random [--seed <integer>] [--preset default|variant] [--out <file>]";
const RANDOM_PRESETS: readonly RandomPreset[] = ["default", "variant"];

const GUIDANCE_NOT_INTERACTIVE =
    'pokie create needs an interactive terminal (or piped/scripted answers) to run its Blueprint wizard, and this ' +
    "one has neither. Re-run inside a terminal, pipe answers into it, or use a non-interactive shortcut instead: " +
    '"pokie create --blank" (a bare-minimum blueprint) or "pokie create --random" (an always-valid randomly generated one).';

export class CreateCommand implements CliCommandHandling {
    private readonly createStarterBlueprint: () => GameBlueprint;
    private readonly createBlankBlueprint: () => GameBlueprint;
    private readonly validator: GameBlueprintValidating;
    private readonly randomBlueprintGenerator: RandomGameBlueprintGenerating;
    private readonly variantRandomBlueprintGenerator: RandomGameBlueprintGenerating;
    private readonly fileExists: (filePath: string) => boolean;
    private readonly writeBlueprintFileAtomically: (filePath: string, contents: string) => BlueprintFileWriteResult;
    private readonly wizard: GameBlueprintWizarding;
    private readonly createPrompt: () => PromptAdapting;
    private readonly isInteractiveTerminal: () => boolean;
    private readonly pokieVersion: string;

    constructor(
        pokieVersion: string,
        createStarterBlueprint: () => GameBlueprint = createStarterGameBlueprint,
        createBlankBlueprint: () => GameBlueprint = createBlankGameBlueprint,
        validator: GameBlueprintValidating = new GameBlueprintValidator(),
        randomBlueprintGenerator: RandomGameBlueprintGenerating = new RandomGameBlueprintGenerator(),
        fileExists: (filePath: string) => boolean = (filePath) => fs.existsSync(filePath),
        // Atomic and create-only by default (see writeBlueprintFileAtomically's own doc): every save
        // path below (the confirmed interactive wizard, --blank, --random) routes through this same
        // abstraction, so none of them can ever leave a partial destination behind, or silently clobber
        // a destination that was created by something else after an earlier fileExists() check ran.
        writeBlueprintFileAtomically: (filePath: string, contents: string) => BlueprintFileWriteResult = writeBlueprintFileAtomicallyDefault,
        variantRandomBlueprintGenerator: RandomGameBlueprintGenerating = new RandomGameBlueprintGenerator(
            new SlotGameNameGenerator(),
            new RandomGameBlueprintVariantStrategy(),
        ),
        // Defaults to a GameBlueprintWizard seeded with this same "createStarterBlueprint" -- so an
        // Enter-only interactive run offers exactly the caller's own configured starter template as
        // its defaults, the same way the non-interactive paths above already do.
        wizard: GameBlueprintWizarding = new GameBlueprintWizard(undefined, createStarterBlueprint),
        createPrompt: () => PromptAdapting = () => new ReadlinePromptAdapter(),
        // A real terminal (both stdin and stdout are TTYs), or scripted answers piped/redirected into
        // stdin (documented in docs/cli.md). ReadlinePromptAdapter buffers piped lines deliberately, so
        // the wizard itself needs no separate code path.
        isInteractiveTerminal: () => boolean = () =>
            (Boolean(process.stdin.isTTY) && Boolean(process.stdout.isTTY)) ||
            (!process.stdin.isTTY && standardInputLooksScripted()),
    ) {
        this.pokieVersion = pokieVersion;
        this.createStarterBlueprint = createStarterBlueprint;
        this.createBlankBlueprint = createBlankBlueprint;
        this.validator = validator;
        this.randomBlueprintGenerator = randomBlueprintGenerator;
        this.fileExists = fileExists;
        this.writeBlueprintFileAtomically = writeBlueprintFileAtomically;
        this.variantRandomBlueprintGenerator = variantRandomBlueprintGenerator;
        this.wizard = wizard;
        this.createPrompt = createPrompt;
        this.isInteractiveTerminal = isInteractiveTerminal;
    }

    public getName(): string {
        return "create";
    }

    public getDescription(): string {
        return (
            "Design a game (a Game design/Blueprint) in one JSON file (reels, symbols, paytable and reel weighting) that feeds into " +
            '"pokie build". Run it in a terminal with no flags for the interactive wizard; use --blank for a ' +
            "bare-minimum starter or --random for an always-valid random design (--seed reproduces it, --preset " +
            'default|variant picks the generation strategy). For a ready-to-run package instead, use "pokie init".'
        );
    }

    public getCommanderCommand(): Command {
        return this.buildCommand();
    }

    public run(args: string[]): Promise<number> {
        const resultRef: {value?: number} = {};
        const command = this.buildCommand(resultRef);

        // Which usage string a PARSE-time failure (an unrecognized option, a missing option value) gets
        // reported against -- picked the same way the action itself resolves --random/--blank precedence,
        // but from the raw argv rather than Commander's own parsed options, since a parse failure can
        // happen before the action ever runs.
        let usage = USAGE;
        if (args.includes("--random")) {
            usage = RANDOM_USAGE;
        } else if (args.includes("--blank")) {
            usage = BLANK_USAGE;
        }

        return command
            .parseAsync(args, {from: "user"})
            .then(() => resultRef.value!)
            .catch((error: unknown) => {
                if (isCommanderHelpDisplay(error)) {
                    return 0;
                }
                throw translateCommanderError(error, {
                    unknownOption: (flag) => `Unknown option "${flag}". ${usage}`,
                    optionMissingArgument: (flag) => {
                        if (flag === "--seed") return `--seed requires a safe integer value. ${RANDOM_USAGE}`;
                        if (flag === "--preset") return `--preset must be one of: ${RANDOM_PRESETS.join(", ")}. ${RANDOM_USAGE}`;
                        if (flag === "--out") return `--out requires a file path. ${usage}`;
                        return `Unknown option "${flag}". ${usage}`;
                    },
                });
            });
    }

    // One real Commander command owns every option/argument this class recognizes at all -- --blank and
    // --random are ordinary boolean options here (not subcommands: Commander subcommands are positional
    // words, but these are genuinely flags that may appear anywhere alongside an optional [name], the
    // same grammar every other option on this command already has), so "pokie create --help" (with
    // neither given) renders the COMPLETE grammar -- --blank, --random, --seed, --preset, --out -- not
    // just whichever subset the bare/named path happens to declare. `resultRef` is written by the
    // action; run() supplies its own real box and reads it back once parsing resolves, while
    // getCommanderCommand() never parses this tree at all, so its own default box is never read.
    // --random takes precedence over --blank when both are given (matching this class's own historical
    // precedence, from when each was parsed by a separate, hand-picked Command instance); --seed/
    // --preset are only meaningful together with --random, but are declared unconditionally rather than
    // behind a second parse, so Commander's own --help renders them in the one place a caller would
    // look for them.
    private buildCommand(resultRef: {value?: number} = {}): Command {
        return createCommanderCliCommand("create")
            .description(this.getDescription())
            .argument("[name]", "optional preset name -- pre-fills the wizard, or names the --blank/--random output")
            .argument("[excess...]", "rejected if present -- this command takes no further positionals")
            .option("--blank", "write a bare-minimum blueprint straight from the starter template, no wizard")
            .option("--random", "write an always-valid, randomly generated blueprint directly, no wizard")
            .option("--seed <integer>", "reproduce a specific random blueprint (requires --random)", (value: string) => {
                if (!Number.isSafeInteger(Number(value))) {
                    throw new Error(`--seed requires a safe integer value. ${RANDOM_USAGE}`);
                }
                return Number(value);
            })
            .option(
                "--preset <preset>",
                "which random generation strategy to use (requires --random)",
                (value: string) => {
                    if (!RANDOM_PRESETS.includes(value as RandomPreset)) {
                        throw new Error(`--preset must be one of: ${RANDOM_PRESETS.join(", ")}. ${RANDOM_USAGE}`);
                    }
                    return value as RandomPreset;
                },
            )
            .option("--out <file>", "output path (default: derived from the written design's own package id)")
            .action(
                async (
                    name: string | null,
                    excess: string[],
                    options: {blank?: boolean; random?: boolean; seed?: number; preset?: RandomPreset; out?: string},
                ) => {
                    const normalizedName = name ?? undefined;
                    if (normalizedName !== undefined) {
                        this.assertValidName(normalizedName);
                    }
                    if (options.out !== undefined && options.out.trim().length === 0) {
                        throw new Error(`--out requires a non-empty file path. ${USAGE}`);
                    }
                    if (!options.random && options.seed !== undefined) {
                        throw new Error(`--seed can only be used with --random. ${RANDOM_USAGE}`);
                    }
                    if (!options.random && options.preset !== undefined) {
                        throw new Error(`--preset can only be used with --random. ${RANDOM_USAGE}`);
                    }
                    if (options.random) {
                        if (excess.length > 0) {
                            throw new Error(`Unexpected extra argument "${excess[0]}". ${RANDOM_USAGE}`);
                        }
                        resultRef.value = await this.executeRandom(normalizedName, options.seed, options.preset ?? "default", options.out);
                    } else if (options.blank) {
                        if (excess.length > 0) {
                            throw new Error(`Unexpected extra argument "${excess[0]}". ${BLANK_USAGE}`);
                        }
                        resultRef.value = this.executeBlank(normalizedName, options.out);
                    } else {
                        if (excess.length > 0) {
                            throw new Error(`Unexpected extra argument "${excess[0]}". ${USAGE}`);
                        }
                        resultRef.value = await this.executeDefault(normalizedName, options.out);
                    }
                },
            );
    }

    private assertValidName(name: string): void {
        if (name.includes("/") || name.includes("\\") || name === "." || name === "..") {
            throw new Error(`"${name}" is not a valid project name. Use a plain name, e.g. "sample-slot".`);
        }
    }

    // The restored interactive wizard: without a real terminal to run it in, there is nowhere to read
    // answers from, so this exits immediately with guidance toward the two non-interactive shortcuts
    // instead of ever touching stdin (see ReadlinePromptAdapter's own doc comment on how it behaves
    // against a non-interactive stream -- this check exists so that behavior, an immediate silent
    // cancellation, is never what a scripted/CI "pokie create" actually sees). With a terminal, the
    // wizard designs the same GameBlueprint fields ("pokie init"'s own wizard, and Studio's guided
    // Design Game editor, both use the exact same canonical model/validation), previews the result,
    // and only writes it once the user confirms -- a destination conflict, Ctrl+C, EOF, or "n" at the
    // confirmation all leave no file behind, since commitBlueprintFile() is the only thing that ever
    // writes into the filesystem here, and it only runs after every one of those has already passed (and
    // is itself the atomic, create-only commit -- see writeBlueprintFileAtomically's own doc comment).
    private async executeDefault(name: string | undefined, out: string | undefined): Promise<number> {
        if (!this.isInteractiveTerminal()) {
            console.error(GUIDANCE_NOT_INTERACTIVE);
            return 1;
        }

        const prompt = this.createPrompt();
        try {
            const result = await this.wizard.run(prompt, {
                presetName: name,
                destination: {
                    label: "Blueprint file",
                    defaultPathFor: (id) => out ?? this.defaultBlueprintPath(id),
                },
            });
            if (result === null) {
                console.log("\nCreate cancelled.");
                return 1;
            }

            const {blueprint} = result;
            // --out names a concrete CLI destination, not merely a suggested answer in the wizard.
            // The wizard still shows it as its default, but an explicit flag must not be redirected by
            // a later prompt answer (the same Save As contract EditCommand applies).
            const filePath = out ?? (result.outDir as string); // always concrete -- see GameBlueprintWizardOptions.destination

            const issues = this.validator.validate(blueprint);
            const errors = issues.filter((issue) => issue.severity === "error");
            for (const issue of issues.filter((issue) => issue.severity !== "error")) {
                console.log(`  warning  ${issue.code}: ${issue.message}`);
            }
            if (errors.length > 0) {
                console.error(`Blueprint has ${errors.length} error(s):`);
                for (const issue of errors) {
                    console.error(`  - ${issue.code}: ${issue.message}`);
                }
                return 1;
            }
            if (this.fileExists(filePath)) {
                console.error(this.alreadyExistsMessage(filePath));
                return 1;
            }

            await this.printPreview(blueprint, filePath);
            const confirmed = await this.confirmSave(prompt);
            if (!confirmed) {
                console.log("\nCreate cancelled.");
                return 1;
            }

            // The fileExists() check above is only a best-effort "don't bother asking to confirm a save
            // that's already doomed" -- it can still race against something else creating filePath in the
            // window between that check and this commit (or between confirmation and this commit, while
            // waiting on the user). commitBlueprintFile() is the authoritative check: it never overwrites
            // an existing destination, however/whenever it appeared.
            if (this.commitBlueprintFile(filePath, blueprint).status === "conflict") {
                console.error(this.alreadyExistsMessage(filePath));
                return 1;
            }
            this.printCreated(blueprint, filePath);
            return 0;
        } finally {
            prompt.close();
        }
    }

    private async printPreview(blueprint: GameBlueprint, filePath: string): Promise<void> {
        console.log("Calculating math preview…");
        const math = await this.previewMath(blueprint, filePath);
        const roles: string[] = [];
        if (blueprint.wilds && blueprint.wilds.length > 0) {
            roles.push(`wild: ${blueprint.wilds.join(", ")}`);
        }
        if (blueprint.scatters && blueprint.scatters.length > 0) {
            roles.push(`scatter: ${blueprint.scatters.join(", ")}`);
        }

        console.log("\nPreview:");
        console.log(`  Game:        ${blueprint.info.name} (id: "${blueprint.info.id}", v${blueprint.info.version})`);
        console.log(`  Layout:      ${blueprint.reels} reels x ${blueprint.rows} rows`);
        console.log(`  Symbols:     ${blueprint.symbols.join(", ")}${roles.length > 0 ? ` (${roles.join("; ")})` : ""}`);
        console.log(`  Paytable:    ${Object.keys(blueprint.paytable).length} symbol(s) with payouts`);
        console.log(`  Bets:        ${blueprint.availableBets && blueprint.availableBets.length > 0 ? blueprint.availableBets.join(", ") : "(engine default)"}`);
        console.log(`  Mechanics:   ${blueprint.mechanics?.freeGames ? `free games via "${blueprint.mechanics.freeGames.scatterSymbol}"` : "(none)"}`);
        console.log(`  Math:        ${math.lines[0]}`);
        for (const line of math.lines.slice(1)) console.log(`               ${line}`);
        for (const warning of math.warnings) console.log(`  warning      ${warning}`);
        console.log(`  Destination: ${filePath}`);
        console.log("");
    }

    private async previewMath(blueprint: GameBlueprint, filePath: string): Promise<{lines: string[]; warnings: string[]}> {
        const exact = await analyzeBlueprintMath(blueprint, {
            pokieVersion: this.pokieVersion,
            maxOutcomes: DEFAULT_BLUEPRINT_MATH_OUTCOME_CAP,
        });
        if (exact.status === "ok") {
            const hasFreeGames = blueprint.mechanics?.freeGames !== undefined;
            const percent = (value: number): string => `${(value * 100).toFixed(2)}%`;
            const lines: string[] = [];
            const warnings: string[] = [];
            const totalRtp = hasFreeGames && exact.freeGamesRtp.status === "available"
                ? exact.freeGamesRtp.totalRtp
                : exact.analysis.rtp;
            if (hasFreeGames && exact.freeGamesRtp.status === "available") {
                lines.push(`exact — total RTP ${percent(exact.freeGamesRtp.totalRtp)} (paid-spin ${percent(exact.freeGamesRtp.baseRtp)} + free games ${percent(exact.freeGamesRtp.featureRtp)})`);
            } else if (hasFreeGames && exact.freeGamesRtp.status === "infinite") {
                lines.push(`exact paid-spin RTP ${percent(exact.analysis.rtp)}; free-games total RTP is unbounded without maxFreeGames`);
                warnings.push("free games can retrigger without a maxFreeGames cap, so total RTP is unbounded in this preview; add a cap or verify the whole-round RTP by simulation before release.");
            } else if (hasFreeGames) {
                lines.push(`exact paid-spin RTP ${percent(exact.analysis.rtp)}; total RTP is unavailable`);
                warnings.push("whole-round RTP is unavailable because free-games settlement could not be derived exactly; use \"pokie sim\" before treating this design as balanced.");
            } else {
                lines.push(`exact RTP ${percent(exact.analysis.rtp)}`);
            }
            lines.push(
                `${exact.outcomeCount.toLocaleString("en-US")} paid-spin outcome(s) · ` +
                    `${hasFreeGames ? "paid-spin " : ""}hit ${percent(exact.analysis.hitFrequency)} · ` +
                    `${hasFreeGames ? "paid-spin " : ""}volatility ${exact.analysis.standardDeviation.toFixed(4)}`,
            );
            lines.push(`exact preview only; not certification — run "pokie sim ${quoteShellArgument(filePath)} --plays 10000" for a reproducible report`);
            if (totalRtp > 1) {
                warnings.push(`RTP is above 100% (${percent(totalRtp)}) — over the long run players would profit. Lower payouts or feature awards before release.`);
            }
            if ((!hasFreeGames || exact.freeGamesRtp.status === "available") && totalRtp < 0.9) {
                warnings.push(`RTP is below 90% (${percent(totalRtp)}) — unusually low for a slot game. Check the paytable, reel weights and feature awards before release.`);
            }
            if (exact.analysis.hitFrequency < 0.1) {
                warnings.push(`hit frequency is below 10% (${percent(exact.analysis.hitFrequency)}) — verify this matches the intended play rhythm.`);
            }
            return {lines, warnings};
        }

        const sampled = await this.sampleMathPreview(blueprint);
        if (sampled !== undefined) {
            const percent = (value: number): string => `${(value * 100).toFixed(2)}%`;
            const warnings: string[] = [];
            const halfWidth = (sampled.ci.high - sampled.ci.low) / 2;
            if (sampled.rtp > 1) {
                warnings.push(`RTP is above 100% (${percent(sampled.rtp)}) — over the long run players would profit. Lower payouts or feature awards before release.`);
            }
            if (sampled.rtp < 0.9) {
                warnings.push(`RTP is below 90% (${percent(sampled.rtp)}) — unusually low for a slot game. Check the paytable, reel weights and feature awards before release.`);
            }
            if (sampled.hitFrequency < 0.1) {
                warnings.push(`hit frequency is below 10% (${percent(sampled.hitFrequency)}) — verify this matches the intended play rhythm.`);
            }
            if (sampled.paidRounds < 100) {
                warnings.push(
                    `only ${sampled.paidRounds.toLocaleString("en-US")} completed paid round(s) finished inside the 5,000-spin preview — ` +
                        "the RTP headline is too noisy to judge; run \"pokie sim\" with a larger spin budget before release.",
                );
            }
            if (halfWidth > 0.1) {
                warnings.push(`the sampled 95% interval is wider than ±10 pp (${percent(sampled.ci.low)}–${percent(sampled.ci.high)}); run more spins or use exact math before treating this estimate as balanced.`);
            }
            return {
                lines: [
                    `sampled RTP estimate ${percent(sampled.rtp)} (95% CI ${percent(sampled.ci.low)}–${percent(sampled.ci.high)}) over ` +
                        `${sampled.paidRounds.toLocaleString("en-US")} completed paid round(s) ` +
                        `(${sampled.acceptedSpins.toLocaleString("en-US")} accepted spins incl. free)`,
                    `hit ${percent(sampled.hitFrequency)} · volatility ${sampled.volatility.toFixed(4)} · not exact`,
                    `run "pokie sim ${quoteShellArgument(filePath)} --plays 10000" for a reproducible report`,
                ],
                warnings,
            };
        }
        return {
            lines: [
                `not available — ${exact.reason}`,
                `run "pokie sim ${quoteShellArgument(filePath)} --plays 10000" before treating this as balanced`,
            ],
            warnings: ["math preview is unavailable; treat this design as unverified until simulation or exact math succeeds."],
        };
    }

    private async sampleMathPreview(blueprint: GameBlueprint): Promise<{
        readonly rtp: number;
        readonly ci: {readonly low: number; readonly high: number};
        readonly paidRounds: number;
        readonly acceptedSpins: number;
        readonly hitFrequency: number;
        readonly volatility: number;
    } | undefined> {
        let game: PokieGame;
        try {
            game = createAuthoredPokieGame(blueprint);
        } catch {
            return undefined;
        }
        try {
            const session = game.createSession?.({seed: "create-preview"});
            if (session === undefined) return undefined;
            // Do not inject PlayFreeGamesStrategy here: that strategy is a scenario search that stops
            // at the first free-games trigger. Using it for math preview sampled only the paid spins up
            // to that trigger, so the "RTP" excluded every free-game payout and the tiny paid-round
            // sample was reported as if it were an accepted-spin sample. The session itself already
            // plays free games as zero-stake continuations, so the runner's whole spin budget covers
            // the feature and its payout.
            const statistics = new AggregateSimulationRunner(session, 5_000).run().getStatistics();
            const paidRounds = statistics.logicalRoundMetrics?.rounds ?? statistics.rounds;
            return {
                rtp: statistics.rtp,
                ci: statistics.rtpConfidenceInterval95,
                paidRounds,
                acceptedSpins: statistics.rounds,
                hitFrequency: statistics.rounds === 0 ? 0 : statistics.hitCount / statistics.rounds,
                volatility: statistics.volatility,
            };
        } catch {
            return undefined;
        } finally {
            await game.release?.();
        }
    }

    private async confirmSave(prompt: PromptAdapting): Promise<boolean> {
        for (;;) {
            const raw = await prompt.ask("Save this blueprint? [Y/n]: ");
            if (raw === null) {
                return false;
            }
            const answer = raw.trim().toLowerCase();
            if (answer === "" || answer === "y" || answer === "yes") {
                return true;
            }
            if (answer === "n" || answer === "no") {
                return false;
            }
            console.log('  Enter "y" or "n".');
        }
    }

    private printCreated(blueprint: GameBlueprint, filePath: string): void {
        const quotedFilePath = quoteShellArgument(filePath);
        console.log(`  created  ${filePath}`);
        console.log(`\nGame design (Blueprint) "${blueprint.info.name}" (id: "${blueprint.info.id}") created at "${filePath}".`);
        console.log(`\nBuild it:`);
        console.log(`  pokie build ${quotedFilePath} --target tsPackage --out <dir> --dry-run`);
        console.log(`  pokie build ${quotedFilePath} --target tsPackage --out <dir>`);
    }

    // --blank: writes the filled-in starter template directly, no wizard.
    private executeBlank(name: string | undefined, out: string | undefined): number {
        const blueprint = applyBlueprintNameOverride(this.createBlankBlueprint(), name);
        const filePath = out ?? this.defaultBlueprintPath(blueprint.info.id);

        this.writeBlueprintFile(filePath, blueprint);
        this.printCreated(blueprint, filePath);
        return 0;
    }

    // --random: a data-driven GameBlueprint (see RandomGameBlueprintGenerator) generated on the fly and
    // written straight to disk -- never builds or smoke-simulates a package itself; "pokie build
    // <file> --target tsPackage" is the one place any written blueprint (random or hand-authored)
    // becomes a real package. Its reel weighting is expressed as a
    // per-reel reelStripGeneration array (see buildRandomReelStripGeneration.ts) rather than a single
    // flat symbolWeights map, so the file already demonstrates "valid per-reel generation" -- every reel
    // has its own independent, reproducible generation config -- instead of leaving all of them to share
    // one implicit engine-wide weighting.
    private async executeRandom(name: string | undefined, seed: number | undefined, preset: RandomPreset, out: string | undefined): Promise<number> {
        const generator = preset === "variant" ? this.variantRandomBlueprintGenerator : this.randomBlueprintGenerator;
        const nameDefaults = name === undefined ? undefined : deriveManifestDefaults(name);
        const {blueprint, seed: usedSeed, provenance} = generator.generate({
            seed,
            // A positional create name names the artifact, consistently with --blank. Passing both
            // fields prevents the generator's random id from leaking into the default filename.
            overrides: nameDefaults === undefined ? undefined : {id: nameDefaults.id, name: nameDefaults.name},
        });

        console.log(`Generated random game "${blueprint.info.name}" (id: "${blueprint.info.id}") from seed ${usedSeed}.`);
        console.log(
            `Reproduce this exact game with: pokie create ${name === undefined ? "" : `${quoteShellArgument(name)} `}--random --seed ${usedSeed} --preset ${preset}`,
        );
        console.log(`Origin: generator ${provenance.generatorVersion}, strategy "${provenance.strategy}".`);

        let shapeBlueprint = this.applyPerReelGeneration(blueprint, usedSeed);
        let calibration: VariantMathCalibration | undefined;
        if (preset === "variant") {
            // Calibrate the exact shape that will be written, after the symbolWeights -> per-reel
            // generation conversion. Converting a weight map into literal per-reel strips preserves the
            // marginal symbol ratio but not every within-reel window correlation; calibrating the raw
            // map and then converting it made the written RTP drift by tens of percentage points.
            console.log("Calibrating variant math…");
            const calibrated = await this.calibrateVariantMath(shapeBlueprint);
            shapeBlueprint = calibrated.blueprint;
            calibration = calibrated.calibration;
        }

        const perReelBlueprint = shapeBlueprint;

        const issues = this.validator.validate(perReelBlueprint);
        const errors = issues.filter((issue) => issue.severity === "error");
        for (const issue of issues.filter((issue) => issue.severity !== "error")) {
            console.log(`  warning  ${issue.code}: ${issue.message}`);
        }
        if (preset === "variant" && calibration !== undefined && issues.some((issue) => issue.code === "blueprint-paytable-generous-entry-payout")) {
            console.log("  note     generous entry-tier warnings are expected after RTP calibration; review the paytable before release.");
        }
        if (errors.length > 0) {
            console.error(`Generated blueprint has ${errors.length} error(s):`);
            for (const issue of errors) {
                console.error(`  - ${issue.code}: ${issue.message}`);
            }
            return 1;
        }

        const filePath = out ?? this.defaultBlueprintPath(blueprint.info.id);
        this.writeBlueprintFile(filePath, perReelBlueprint);
        this.printCreated(blueprint, filePath);
        // Random generation promises structural validity, never production-tuned RTP. Make that visible at the
        // moment the file is written instead of leaving it only in the reference documentation.
        if (preset === "variant") {
            if (calibration !== undefined) {
                console.log(
                    `\nRTP note: the variant shape measured ${(calibration.measuredRtp * 100).toFixed(2)}% ` +
                        `(${calibration.basis === "exact" ? "exact model calculation" : "two-pass 1,000 + 5,000-spin preview"}) and its paytable was scaled ` +
                        `${calibration.scale.toFixed(3)}× to target ~${(calibration.targetRtp * 100).toFixed(0)}%.`,
                );
                console.log(`  Confirm with "pokie sim" before shipping; calibration is not a release verification.`);
            } else {
                console.log(`\nRTP note: the "variant" preset is a structural demo. Its line paytable is combined with`);
                console.log(`  randomly chosen ways/clusters or paylines, so RTP can be far from a normal slot range.`);
                console.log(`  Treat it as a shape to retune, not as balanced math.`);
            }
        } else {
            console.log(`\nRTP note: the default preset now generates paylines and a payout scale targeting ~96% RTP,`);
            console.log(`  but no random seed is guaranteed to hit a release target. Verify before shipping.`);
        }
        console.log(`  Check it before building a release package: pokie sim ${quoteShellArgument(filePath)} --plays 10000 --seed ${quoteShellArgument(String(usedSeed))}`);

        return 0;
    }

    // The variant strategy deliberately explores ways/clusters/paylines, but its rank-only paytable is
    // not RTP-targeted -- a raw seed can land near 19% or 858%. Exact line/payline/ways pricing where
    // possible, plus a two-pass sampled estimate for clusters, scales the paytable linearly to the same
    // ~96% target the default preset already aims for. The calibration is part of
    // `pokie create --preset variant`, not the standalone strategy: programmatic users still get the raw
    // structural shape and its documented retuning boundary.
    private async calibrateVariantMath(blueprint: GameBlueprint): Promise<{blueprint: GameBlueprint; calibration?: VariantMathCalibration}> {
        let measuredRtp = this.expectedVariantRtp(blueprint);
        let basis: "exact" | "sampled" = "exact";
        if (measuredRtp === undefined) {
            // Two-pass sampled calibration: a low-RTP cluster shape needs a large scale-up, and scaling
            // the sampling error itself by ~5 made a 5,000-spin estimate drift by 10+ percentage points.
            // Pilot at the authored payout, pre-scale the paytable to roughly target RTP, then refine the
            // estimate near 96% where the same absolute sampling error is no longer amplified.
            const pilot = await this.sampleVariantRtp(blueprint, 1_000, "create-variant-pilot");
            if (pilot === undefined || !Number.isFinite(pilot) || pilot <= 0) return {blueprint};
            const preScale = VARIANT_TARGET_RTP / pilot;
            const preScaled = this.scaleVariantPaytable(blueprint, preScale);
            const refined = await this.sampleVariantRtp(preScaled, VARIANT_CALIBRATION_SPINS, "create-variant-refine");
            measuredRtp = refined === undefined || !Number.isFinite(refined) || refined <= 0 ? pilot : refined / preScale;
            basis = "sampled";
        }
        if (measuredRtp === undefined || !Number.isFinite(measuredRtp) || measuredRtp <= 0) return {blueprint};
        const scale = VARIANT_TARGET_RTP / measuredRtp;
        if (!Number.isFinite(scale) || scale <= 0) return {blueprint};
        const calibrated = this.scaleVariantPaytable(blueprint, scale);
        return {
            blueprint: {
                ...calibrated,
                info: {
                    ...calibrated.info,
                    description:
                        `${calibrated.info.description ?? "Randomly generated video slot"}; ` +
                        `variant RTP calibrated to ~96% from a ${basis === "exact" ? "exact model calculation" : "two-pass 1,000 + 5,000-spin preview"} — verify before release.`,
                },
            },
            calibration: {measuredRtp, targetRtp: VARIANT_TARGET_RTP, scale, basis},
        };
    }

    private scaleVariantPaytable(blueprint: GameBlueprint, scale: number): GameBlueprint {
        const paytable: GameBlueprint["paytable"] = {};
        for (const [symbolId, payouts] of Object.entries(blueprint.paytable)) {
            paytable[symbolId] = {};
            for (const [matchCount, multiplier] of Object.entries(payouts)) {
                const scaled = multiplier * scale;
                paytable[symbolId]![matchCount] = scaled <= 0 ? 0 : Math.max(0.01, Math.round(scaled * 100) / 100);
            }
        }
        return {...blueprint, paytable};
    }

    private async sampleVariantRtp(blueprint: GameBlueprint, spins: number, seed: string): Promise<number | undefined> {
        let game: PokieGame | undefined;
        try {
            game = createAuthoredPokieGame(blueprint);
            const session = game.createSession?.({seed});
            if (session === undefined) return undefined;
            return new AggregateSimulationRunner(session, spins).run().getStatistics().rtp;
        } catch {
            return undefined;
        } finally {
            await game?.release?.();
        }
    }

    // Lines/paylines/ways are small enough to price exactly from the materialized reels: a line sees
    // each strip position uniformly, and ways wins are a product of per-reel window counts. Clusters are
    // adjacency-dependent, so they keep the deterministic two-pass sampled calibration. Returning
    // undefined means "use the sampled path".
    private expectedVariantRtp(blueprint: GameBlueprint): number | undefined {
        const winModel = blueprint.winModel?.type ?? (blueprint.paylines === undefined ? "lines" : "paylines");
        if (winModel === "clusters") return undefined;
        const resolution = resolveReelStripGeneration(blueprint);
        if (!resolution.success) return undefined;
        let materialized: GameBlueprint;
        try {
            materialized = writeReelStrips(blueprint, resolution.reelStripGeneration);
        } catch {
            return undefined;
        }
        const strips = materialized.reelStrips;
        if (strips === undefined || strips.length !== blueprint.reels) return undefined;
        return winModel === "ways"
            ? this.expectedWaysRtp(materialized.paytable, strips, blueprint.rows)
            : this.expectedLineRtp(materialized.paytable, strips, winModel === "paylines" ? blueprint.paylines?.length ?? blueprint.rows : blueprint.rows);
    }

    private expectedLineRtp(
        paytable: GameBlueprint["paytable"],
        strips: readonly (readonly string[])[],
        lineCount: number,
    ): number {
        const reelProbabilities = strips.map((strip) => {
            const counts = new Map<string, number>();
            for (const symbolId of strip) counts.set(symbolId, (counts.get(symbolId) ?? 0) + 1);
            return new Map([...counts].map(([symbolId, count]) => [symbolId, count / strip.length]));
        });
        let perLine = 0;
        for (const [symbolId, payouts] of Object.entries(paytable)) {
            const probability = reelProbabilities.map((reel) => reel.get(symbolId) ?? 0);
            for (let matchCount = 3; matchCount <= strips.length; matchCount++) {
                const payout = payouts[String(matchCount)] ?? 0;
                if (payout <= 0) continue;
                let probabilityOfRun = 1;
                for (let reel = 0; reel < matchCount; reel++) probabilityOfRun *= probability[reel]!;
                if (matchCount < strips.length) probabilityOfRun *= 1 - probability[matchCount]!;
                perLine += payout * probabilityOfRun;
            }
        }
        // A line pays for the first 3..reels matching symbols; window rows does not change the marginal
        // symbol probability of one chosen row, so the same formula covers 3x3 through 6x5.
        return perLine * lineCount;
    }

    private expectedWaysRtp(
        paytable: GameBlueprint["paytable"],
        strips: readonly (readonly string[])[],
        rows: number,
    ): number {
        let rtp = 0;
        for (const [symbolId, payouts] of Object.entries(paytable)) {
            const distributions = strips.map((strip) => {
                const counts = new Array<number>(rows + 1).fill(0);
                for (let start = 0; start < strip.length; start++) {
                    let occurrences = 0;
                    for (let row = 0; row < rows; row++) {
                        if (strip[(start + row) % strip.length] === symbolId) occurrences++;
                    }
                    counts[occurrences] = (counts[occurrences] ?? 0) + 1;
                }
                return counts.map((count) => count / strip.length);
            });
            let waysState = new Map<number, number>([[1, 1]]);
            for (let reel = 0; reel < strips.length; reel++) {
                const next = new Map<number, number>();
                for (const [ways, probability] of waysState) {
                    for (let occurrences = 1; occurrences <= rows; occurrences++) {
                        const countProbability = distributions[reel]![occurrences] ?? 0;
                        if (countProbability <= 0) continue;
                        const key = ways * occurrences;
                        next.set(key, (next.get(key) ?? 0) + probability * countProbability);
                    }
                }
                const zeroProbability = distributions[reel]![0] ?? 0;
                const payout = payouts[String(reel + 1)] ?? 0;
                if (payout > 0) {
                    for (const [ways, probability] of next) {
                        const exactProbability = reel + 1 < strips.length ? probability * zeroProbability : probability;
                        rtp += payout * ways * exactProbability;
                    }
                }
                if (reel + 1 < strips.length) {
                    // Keep only runs that continue into the next reel; a zero at this reel is a settled win.
                    waysState = next;
                }
            }
        }
        return rtp;
    }

    // Bakes the seeded generator's flat symbolWeights ratio into an equivalent per-reel
    // reelStripGeneration array instead -- see buildRandomReelStripGeneration.ts. A blueprint that
    // already carries its own reelStrips/reelStripGeneration is left untouched: there is no flat
    // symbolWeights ratio to convert, and it already expresses its reel content per-reel (or literally)
    // on its own. In practice this now only ever fires for "--preset variant", when it happens to pick
    // symbolWeights -- "--preset default" (DefaultRandomGameBlueprintStrategy) already generates its
    // reel weighting as reelStripGeneration by itself.
    private applyPerReelGeneration(blueprint: GameBlueprint, seed: number): GameBlueprint {
        if (blueprint.symbolWeights === undefined || blueprint.reelStrips !== undefined || blueprint.reelStripGeneration !== undefined) {
            return blueprint;
        }

        const reelStripGeneration = buildRandomReelStripGeneration(blueprint.symbolWeights, blueprint.reels, seed);
        const materialized = {...blueprint, reelStripGeneration};
        Reflect.deleteProperty(materialized, "symbolWeights");
        return materialized;
    }

    private defaultBlueprintPath(id: string): string {
        return `./${id}.blueprint.json`;
    }

    // --blank/--random's own synchronous save: same atomic, create-only commit executeDefault's
    // confirmed wizard save uses (see commitBlueprintFile), just thrown as an Error instead of a
    // console.error + exit code -- matching how a usage error on either of these two paths has always
    // surfaced.
    private writeBlueprintFile(filePath: string, blueprint: GameBlueprint): void {
        if (this.commitBlueprintFile(filePath, blueprint).status === "conflict") {
            throw new Error(this.alreadyExistsMessage(filePath));
        }
    }

    private commitBlueprintFile(filePath: string, blueprint: GameBlueprint): BlueprintFileWriteResult {
        assertBlueprintJsonDestination(filePath, "a Blueprint");
        return this.writeBlueprintFileAtomically(filePath, `${JSON.stringify(blueprint, null, 4)}\n`);
    }

    private alreadyExistsMessage(filePath: string): string {
        return `"${filePath}" already exists. Choose a different path, or remove/edit the existing file first.`;
    }
}
