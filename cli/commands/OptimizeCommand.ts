import {ProjectTargetUnsupportedError} from "../../src/project/ProjectTargetUnsupportedError.js";
import {jsonHash, projectRevision} from "../../src/optimization/internal/optimizationData.js";
import {OptimizationCancelledError} from "../../src/optimization/internal/ProjectOptimizationAdapter.js";
import {BuildCancelledError} from "../../src/project/BuildOutputOptions.js";
import fs from "fs";
import {Command} from "commander";
import type {CliCommandHandling} from "../CliCommandHandling.js";
import {ProjectTargetResolver} from "../../src/project/ProjectTargetResolver.js";
import type {PokieProject} from "../../src/project/PokieProject.js";
import type {GameBlueprint} from "../../src/generated/GameBlueprint.js";
import {resolveReelStripGeneration} from "../../src/generated/resolveReelStripGeneration.js";
import {writeReelStrips} from "../../src/generated/writeReelStrips.js";
import {
    ProjectOptimizationService,
    OPTIMIZATION_EXIT_CODES,
} from "../../src/optimization/ProjectOptimizationService.js";
import {
    OptimizationInputError,
    validateOptimizationRequest,
} from "../../src/optimization/validateOptimizationRequest.js";
import type {OptimizationEvidence, OptimizationRequest, OptimizationResult} from "../../src/optimization/OptimizationPolicy.js";
import {createCommanderCliCommand, isCommanderHelpDisplay} from "./internal/CommanderCliAdapter.js";

/** Conversion remains `build SOURCE --target TARGET`; this command returns only same-type math candidates. */
export class OptimizeCommand implements CliCommandHandling {
    private readonly service: ProjectOptimizationService;
    public constructor(service = new ProjectOptimizationService()) {
        this.service = service;
    }
    public getName(): string {
        return "optimize";
    }
    public getDescription(): string {
        return "Search a declared math range, review the result and explicitly apply the changes or save a candidate.";
    }
    public getCommanderCommand(): Command {
        return this.command();
    }
    public async run(args: string[]): Promise<number> {
        const command = this.command();
        let result: OptimizationResult = {status: "failure", diagnostics: []};
        let request: unknown;
        let review: {sourcePath: string; sourceRevision: string; candidateRevision: string; requestRevision: string; executableRevision?: string} | undefined;
        const controller = new AbortController();
        const cancel = (): void => controller.abort();
        process.on("SIGINT", cancel);
        process.on("SIGTERM", cancel);
        try {
            try {
                await command.parseAsync(args, {from: "user"});
            } catch (error) {
                if (isCommanderHelpDisplay(error)) return 0;
                throw error;
            }
            const options = command.opts<{policy?: string; out?: string; format: string; progress?: boolean; apply?: string}>();
            if (options.out !== undefined && options.out.trim().length === 0) throw new OptimizationInputError([{path: "out", message: "--out requires a non-empty output path."}]);
            if (options.apply && options.out) throw new OptimizationInputError([{path: "apply", message: "Choose authored apply or separate output."}]);
            if (options.format !== "json") throw new OptimizationInputError([{path: "format", message: "Only json is supported."}]);
            let appliedPreview: {review?: typeof review; evidence?: {request?: unknown}} | undefined;
            if (options.apply !== undefined) {
                try {
                    appliedPreview = JSON.parse(fs.readFileSync(options.apply, "utf8"));
                } catch (error) {
                    throw new OptimizationInputError([{path: "apply", message: (error as Error).message}]);
                }
            }
            if (options.policy !== undefined) {
                try {
                    request = validateOptimizationRequest(JSON.parse(fs.readFileSync(options.policy, "utf8")));
                } catch (error) {
                    if (error instanceof OptimizationInputError) throw error;
                    throw new OptimizationInputError([{path: "policy", message: (error as Error).message}]);
                }
            } else if (appliedPreview?.evidence?.request !== undefined) {
                // `--apply` names the full reviewed optimize output, which already carries the
                // exact request it was searched with. Reusing it makes --policy optional there;
                // a bare {review} file still requires an explicit --policy.
                try {
                    request = validateOptimizationRequest(appliedPreview.evidence.request);
                } catch (error) {
                    if (error instanceof OptimizationInputError) throw error;
                    throw new OptimizationInputError([{path: "apply", message: (error as Error).message}]);
                }
            } else {
                throw new OptimizationInputError([{path: "policy", message: "--policy is required unless --apply names a review JSON that contains evidence.request."}]);
            }
            const project = await new ProjectTargetResolver().resolve(command.args[0], {readConfigurationProvenance: false});
            if (!project) result = {
                status: "unsupported",
                diagnostics: [{path: "source", message: "Not a recognized POKIE project."}],
            };
            else {
                const approved = options.apply ? appliedPreview?.review as typeof review : undefined;
                if (options.apply && (!approved || approved.sourcePath !== project.rootPath || approved.sourceRevision !== projectRevision(project) || approved.requestRevision !== jsonHash(request))) throw new Error("Reviewed source or policy changed; run a fresh preview.");
                const optimizationRequest = request as OptimizationRequest;
                const domainSize = optimizationRequest.policy.tunables.reduce(
                    (total, field) => total * BigInt(field.values.length),
                    BigInt(1),
                );
                const budget = BigInt(optimizationRequest.policy.budget);
                const exact = optimizationRequest.policy.strategy === "exact-finite-v1";
                let candidateLimit: bigint | undefined;
                if (exact) candidateLimit = domainSize < budget ? domainSize : budget;
                const startedAt = Date.now();
                let lastPrintedAt = 0;
                let lastPrintedEvaluated = -1;
                let lastEvaluated = 0;
                let lastEvaluatedAt = startedAt;
                let recentCandidateSeconds = 0;
                let lastLine = "";
                const humanProgressIntervalMs = 5_000;
                if (!options.progress) {
                    let scope: string;
                    if (exact) {
                        scope = `${candidateLimit!.toString()} candidate(s) at most (domain ${domainSize.toString()}, budget ${budget.toString()})`;
                    } else {
                        scope = `seeded search with a ${budget.toString()}-candidate budget`;
                    }
                    console.error(`Optimize plan: ${optimizationRequest.policy.strategy}, ${scope}; per-candidate population cap ${optimizationRequest.policy.maxOutcomes}. Progress is on stderr.`);
                    const maxOutcomes = BigInt(optimizationRequest.policy.maxOutcomes);
                    const rawSpace = estimateExactRawSpace(project);
                    let perCandidatePopulation = maxOutcomes;
                    if (exact && rawSpace !== undefined && rawSpace < maxOutcomes) perCandidatePopulation = rawSpace;
                    const worstCasePopulation = (candidateLimit ?? budget) * perCandidatePopulation;
                    if (worstCasePopulation > BigInt(1_000_000)) {
                        console.error(
                            `Optimize warning: this search may evaluate up to ${worstCasePopulation.toString()} reel-stop outcomes. ` +
                                "Exact enumeration can be slow; narrow the tunable values, lower maxOutcomes, or use seeded-search-v1 when an exact proof is not required.",
                        );
                    }
                }
                result = await this.service.optimize(project, request, {
                    signal: controller.signal,
                    // JSON progress remains opt-in for machine consumers; human progress is the default
                    // even on a redirected stderr, so a long exact search never looks like a hang.
                    onProgress: (evidence: OptimizationEvidence) => {
                        if (options.progress) {
                            console.error(JSON.stringify({type: "progress", evidence}));
                            return;
                        }
                        const now = Date.now();
                        const elapsedSeconds = (now - startedAt) / 1000;
                        const work = evidence.work;
                        const evaluated = evidence.evaluated ?? 0;
                        const consumed = evidence.consumedWork ?? 0;
                        if (evaluated > lastEvaluated) {
                            recentCandidateSeconds = (now - lastEvaluatedAt) / 1000 / (evaluated - lastEvaluated);
                            lastEvaluated = evaluated;
                            lastEvaluatedAt = now;
                        }
                        // A candidate emits several lifecycle events (preparing, enumerating, generating,
                        // search). Printing every stage change turns a one-second run into a wall of
                        // near-identical lines, so human progress is time-bounded; the JSON --progress
                        // stream remains lossless for tooling. The first two measured candidates print
                        // early so the estimate can correct after the slower first candidate.
                        const firstCandidates = evaluated > lastPrintedEvaluated && evaluated > 0 && evaluated <= 2;
                        if (lastPrintedAt !== 0 && !firstCandidates && now - lastPrintedAt < humanProgressIntervalMs) return;
                        let line = `Optimize: ${evaluated} measured · ${consumed} evaluated · ${formatOptimizeDuration(elapsedSeconds)} elapsed`;
                        if (exact && candidateLimit !== undefined) line = `Optimize: ${evaluated}/${candidateLimit.toString()} candidate(s) measured · ${formatOptimizeDuration(elapsedSeconds)} elapsed`;
                        if (work) {
                            line += ` · ${work.stage} ${work.current}${work.total === undefined ? "" : `/${work.total}`} ${work.unit}`;
                        }
                        if (exact && candidateLimit !== undefined && evaluated > 0 && BigInt(evaluated) < candidateLimit) {
                            const remaining = Number(candidateLimit - BigInt(evaluated));
                            const perCandidate = recentCandidateSeconds > 0 ? recentCandidateSeconds : elapsedSeconds / evaluated;
                            line += ` · ~${formatOptimizeDuration(perCandidate * remaining)} remaining`;
                        }
                        if (line === lastLine) return;
                        lastLine = line;
                        lastPrintedAt = now;
                        lastPrintedEvaluated = evaluated;
                        console.error(line);
                    },
                });
                if (result.candidate) {
                    const candidate = result.candidate;
                    review = {sourcePath: candidate.sourcePath, sourceRevision: candidate.sourceRevision, candidateRevision: candidate.revision, requestRevision: candidate.requestRevision, ...(candidate.executableRevision ? {executableRevision: candidate.executableRevision} : {})};
                    try {
                        if (options.apply) {
                            if (approved?.candidateRevision !== candidate.revision || approved?.executableRevision !== candidate.executableRevision) throw new Error("Candidate or executable dependencies differ from reviewed preview; review again.");
                            const output = await this.service["apply"](candidate, request, {signal: controller.signal});
                            result = {...result, candidate: undefined, output: {path: output, type: candidate.type, revision: projectRevision({type: candidate.type, rootPath: output})}};
                        } else if (options.out) {
                            const output = await this.service.publish(candidate, request, options.out, {
                                signal: controller.signal,
                            });
                            result = {...result, candidate: undefined, output: {path: output, revision: projectRevision({type: candidate.type, rootPath: output}), type: candidate.type}};
                        } else {
                            // A CLI review exposes evidence/diff; only explicit --out retains an artifact.
                            result = {...result, candidate: undefined};
                        }
                    } finally {
                        await this.service.discard(candidate);
                    }
                }
            }
        } catch (error) {
            result = {
                ...result,
                candidate: undefined,
                status: classifyCommandError(error),
                diagnostics:
                    error instanceof OptimizationInputError
                        ? error.diagnostics
                        : [{path: "$", message: (error as Error).message}],
                evidence: result.evidence,
            };
        } finally {
            process.off("SIGINT", cancel);
            process.off("SIGTERM", cancel);
        }
        if ((result.status === "infeasible" || result.status === "exhausted") && result.evidence?.evaluations !== undefined) {
            const target = (request as OptimizationRequest | undefined)?.targets[0];
            const measured = result.evidence.evaluations
                .map((evaluation) => ({evaluation, value: evaluation.measured?.[0]}))
                .filter((entry): entry is {evaluation: typeof entry.evaluation; value: number} => typeof entry.value === "number" && Number.isFinite(entry.value));
            if (target !== undefined && measured.length > 0) {
                const nearest = measured.reduce((best, entry) => Math.abs(entry.value - target.value) < Math.abs(best.value - target.value) ? entry : best);
                const delta = nearest.value - target.value;
                const unit = target.unit === "ratio" ? " (ratio; ×100 for percentage points)" : ` (${target.unit})`;
                const parameters = Object.entries(nearest.evaluation.parameters).map(([path, value]) => `${path}=${value}`).join(", ");
                result = {
                    ...result,
                    diagnostics: [...result.diagnostics, {
                        path: "$",
                        message: `No candidate met ${target.metric}=${target.value}${unit}. Nearest evaluated candidate: ${nearest.value}${unit} (${delta >= 0 ? "+" : ""}${delta}), at ${parameters || "the baseline"}. Widen the tunable values around that point, or relax the target/tolerance.`,
                    }],
                };
            }
        }
        if ((result.status === "infeasible" || result.status === "exhausted") && result.evidence?.contributions !== undefined) {
            const top = result.evidence.contributions.symbol.entries
                .filter((entry) => entry.rtpContribution > 0)
                .slice(0, 3)
                .map((entry) => `${entry.label} ${(entry.rtpContribution * 100).toFixed(2)} pp`);
            if (top.length > 0) {
                result = {
                    ...result,
                    diagnostics: [...result.diagnostics, {
                        path: "$",
                        message: `Largest paid-entry RTP contributors in the baseline measured population: ${top.join(", ")}. Tune a path that changes one of these wins, or widen the target/tunable domain.`,
                    }],
                };
            }
        }
        console.log(JSON.stringify({...result, ...(review ? {review} : {})}));
        return OPTIMIZATION_EXIT_CODES[result.status];
    }
    private command(): Command {
        return createCommanderCliCommand("optimize")
            .description(this.getDescription())
            .argument("<source>", "existing project")
            .option("--policy <file>", "JSON {targets, policy} request (optional when --apply names a reviewed output with evidence.request)")
            .option("--apply <review.json>", "rerun and explicitly apply an unchanged reviewed JSON preview to authored source")
            .option("--out <path>", "explicitly save candidate to a new/empty destination")
            .option("--format <format>", "structured output (json)", "json")
            .option("--progress", "write machine-readable JSON progress to stderr (human progress is shown by default)");
    }
}

function classifyCommandError(error: unknown): OptimizationResult["status"] {
    if (error instanceof ProjectTargetUnsupportedError) return "unsupported";
    if (error instanceof OptimizationInputError || (error as {code?: string}).code?.startsWith("commander.")) return "invalid";
    if (error instanceof OptimizationCancelledError || error instanceof BuildCancelledError) return "cancelled";
    return "failure";
}

function formatOptimizeDuration(seconds: number): string {
    if (!Number.isFinite(seconds) || seconds < 0) return "unknown";
    if (seconds < 60) return `${Math.ceil(seconds)}s`;
    const minutes = Math.floor(seconds / 60);
    const remainder = Math.ceil(seconds % 60);
    if (minutes < 60) return `${minutes}m ${remainder.toString().padStart(2, "0")}s`;
    const hours = Math.floor(minutes / 60);
    return `${hours}h ${(minutes % 60).toString().padStart(2, "0")}m`;
}

/** Blueprint sources can price their exact reel-stop population before the first candidate runs. */
function estimateExactRawSpace(project: PokieProject): bigint | undefined {
    if (project.type !== "blueprint") return undefined;
    try {
        const blueprint = JSON.parse(fs.readFileSync(project.rootPath, "utf8")) as GameBlueprint;
        if (blueprint.reelSequences !== undefined) return undefined;
        const resolution = resolveReelStripGeneration(blueprint);
        if (!resolution.success) return undefined;
        const materialized = writeReelStrips(blueprint, resolution.reelStripGeneration);
        if (materialized.reelStrips === undefined) return undefined;
        return materialized.reelStrips.reduce((total, strip) => total * BigInt(strip.length), BigInt(1));
    } catch {
        return undefined;
    }
}
