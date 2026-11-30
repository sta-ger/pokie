import type {
    OptimizationCandidate,
    OptimizationRequest,
    OptimizationResult,
} from "../../../src/optimization/OptimizationPolicy.js";
import {
    ProjectOptimizationService,
    type OptimizationAppliedFile,
} from "../../../src/optimization/ProjectOptimizationService.js";
import {
    OptimizationInputError,
    validateOptimizationRequest,
} from "../../../src/optimization/validateOptimizationRequest.js";
import {digest, jsonHash, projectRevision} from "../../../src/optimization/internal/optimizationData.js";
import {applyAuthoredFiles} from "../../../src/optimization/internal/applyAuthoredFiles.js";
import {writeOptimizationBackup, type OptimizationBackup} from "../../../src/optimization/internal/optimizationBackup.js";
import {ProjectTargetResolver} from "../../../src/project/ProjectTargetResolver.js";
import {randomUUID} from "crypto";
import fs from "fs";
import path from "path";
import type {StudioJobService} from "../jobs/StudioJobService.js";

const UNDO_TTL_MS = 15 * 60 * 1000;

type UndoReceipt = {
    readonly projectRoot: string;
    readonly jobId: string;
    readonly files: readonly OptimizationAppliedFile[];
    readonly expiresAt: number;
};

export type StudioOptimizationContext = {
    projectRoot: string;
    projectId: string;
    isCurrent(): boolean;
    /** Called synchronously at commit; its returned cleanup remains owned by this operation. */
    onAuthoredCommit?(): Promise<void>;
    /**
     * Save a Blueprint candidate as a separate managed project without touching the source. StudioServer
     * supplies this so the optimization service never has to know about project folders or registration.
     */
    createManagedProject?(blueprint: unknown): Promise<{statusCode: number; body: unknown}>;
};
export class StudioOptimizationService {
    private accepting = true;
    private releasing = 0;
    private refreshFailure?: Error;
    private readonly admissions = new Set<AbortController>();
    private readonly mutations = new Set<string>();
    private readonly executions = new Set<Promise<unknown>>();
    private readonly candidates = new Map<string, {candidate: OptimizationCandidate; request: OptimizationRequest}>();
    // One short-lived undo receipt per project: the previous bytes of every authored file Apply replaced.
    // Retaining only one per project bounds memory and matches the user-visible "undo until the source
    // changes or Studio restarts" contract.
    private readonly undos = new Map<string, UndoReceipt>();
    private readonly jobs: StudioJobService;
    private readonly optimizer: ProjectOptimizationService;
    public constructor(jobs: StudioJobService, optimizer = new ProjectOptimizationService()) {
        this.jobs = jobs;
        this.optimizer = optimizer;
    }
    public handle(method: string, action: "support" | "start" | "save" | "apply" | "undo" | "publish-new", body: unknown, context: StudioOptimizationContext): Promise<{status: number; body: unknown}> {
        if (!this.accepting || this.releasing) return Promise.resolve({status: 409, body: {error: "Studio optimization is shutting down or changing Project."}});
        const controller = new AbortController();
        this.admissions.add(controller);
        const ownedContext = {...context, isCurrent: () => this.accepting && !controller.signal.aborted && context.isCurrent()};
        const execution = this.handleOwned(method, action, body, ownedContext, controller.signal);
        this.executions.add(execution);
        execution.finally(() => {
            this.executions.delete(execution);
            this.admissions.delete(controller);
        }).catch(() => undefined);
        return execution;
    }
    public async drain(): Promise<void> {
        let failure: unknown;
        while (this.executions.size) {
            const results = await Promise.allSettled([...this.executions]);
            for (const result of results) if (result.status === "rejected") failure = result.reason;
        }
        if (failure) throw failure;
        if (this.refreshFailure) throw this.refreshFailure;
    }
    public async releaseCandidates(): Promise<void> {
        this.releasing++;
        this.undos.clear();
        for (const controller of this.admissions) controller.abort();
        for (const job of this.jobs.list()) if (job.operation === "optimization" && ["queued", "running"].includes(job.status)) this.jobs.cancel(job.projectId, job.id);
        try {
            const failures: unknown[] = [];
            try {
                await this.drain();
            } catch (error) {
                failures.push(error);
            }
            for (const [id, retained] of this.candidates) {
                try {
                    await this.optimizer.discard(retained.candidate);
                    this.candidates.delete(id);
                } catch (error) {
                    failures.push(error);
                }
            }
            if (failures.length) throw new Error(`Optimization lifecycle cleanup failed: ${failures.map(String).join("; ")}`);
        } finally {
            this.releasing--;
        }
    }
    public async shutdown(): Promise<void> {
        this.accepting = false;
        this.undos.clear();
        for (const job of this.jobs.list()) if (job.operation === "optimization" && ["queued", "running"].includes(job.status)) this.jobs.cancel(job.projectId, job.id);
        await this.releaseCandidates();
    }
    private rememberUndo(projectRoot: string, jobId: string, files: readonly OptimizationAppliedFile[] | undefined): string | undefined {
        if (files === undefined || files.length === 0) return undefined;
        for (const [id, receipt] of this.undos) {
            if (receipt.projectRoot === projectRoot) this.undos.delete(id);
        }
        const id = randomUUID();
        this.undos.set(id, {
            projectRoot,
            jobId,
            files: files.map((item) => ({...item, before: Buffer.from(item.before)})),
            expiresAt: Date.now() + UNDO_TTL_MS,
        });
        return id;
    }

    private async handleOwned(
        method: string,
        action: "support" | "start" | "save" | "apply" | "undo" | "publish-new",
        body: unknown,
        context: StudioOptimizationContext,
        signal: AbortSignal,
    ): Promise<{status: number; body: unknown}> {
        try {
            if (method !== "POST") return {status: 405, body: {error: "Use POST."}};
            const submitted = body as {
                expectedProjectRoot?: unknown;
                request?: unknown;
                sourceRevision?: unknown;
                jobId?: unknown;
                undoId?: unknown;
                destination?: unknown;
                gameId?: unknown;
                gameName?: unknown;
            };
            if (!submitted || typeof submitted !== "object") throw new Error("Expected an optimization request.");
            if (submitted.expectedProjectRoot !== context.projectRoot || !context.isCurrent()) return {status: 409, body: {error: "Project changed. Reopen the intended Project before optimizing or saving."}};
            if (action === "undo") {
                if (typeof submitted.undoId !== "string" || !submitted.undoId.trim()) throw new Error("undoId is required.");
                const receipt = this.undos.get(submitted.undoId);
                if (receipt === undefined || receipt.projectRoot !== context.projectRoot || Date.now() > receipt.expiresAt) {
                    this.undos.delete(submitted.undoId);
                    return {status: 409, body: {error: "Undo is no longer available. It expires after 15 minutes, after the source changes, or after Studio restarts."}};
                }
                const mutationKey = `undo:${submitted.undoId}`;
                if (this.mutations.has(mutationKey)) throw new Error("Undo is already in progress.");
                this.mutations.add(mutationKey);
                try {
                    const plans = receipt.files.map((item) => {
                        const current = fs.readFileSync(item.file);
                        if (digest(current) !== item.afterHash) {
                            throw new Error(`Source changed since the optimization was applied at ${item.file}; undo would overwrite a newer edit. Review the current source instead.`);
                        }
                        return {file: item.file, before: current, after: item.before};
                    });
                    const staging = new Set<string>();
                    applyAuthoredFiles(
                        plans,
                        () => {
                            if (!context.isCurrent()) throw new Error("Project changed during undo.");
                            if (signal.aborted) throw new Error("Undo cancelled.");
                        },
                        path.dirname(receipt.files[0].file),
                        staging,
                        () => {
                            for (const item of receipt.files) {
                                if (digest(fs.readFileSync(item.file)) !== digest(item.before)) {
                                    throw new Error(`Undo readback failed at ${item.file}.`);
                                }
                            }
                        },
                    );
                    this.undos.delete(submitted.undoId);
                    let warning: string | undefined;
                    try {
                        this.jobs.recordOptimizationUndo(context.projectId, receipt.jobId);
                    } catch (error) {
                        warning = `The previous values were restored, but the durable apply marker could not be updated: ${String(error)}`;
                    }
                    try {
                        await context.onAuthoredCommit?.();
                    } catch (error) {
                        this.refreshFailure = new Error(`Undo committed but runtime refresh failed: ${String(error)}`);
                        warning = [warning, `The previous values were restored, but the runtime refresh failed. Reopen the Project before playing: ${String(error)}`].filter(Boolean).join(" ");
                    }
                    return {status: 200, body: {outputPath: receipt.files[0].file, restored: true, ...(warning ? {warning} : {})}};
                } finally {
                    this.mutations.delete(mutationKey);
                }
            }
            if (action === "publish-new") {
                if (typeof submitted.jobId !== "string" || submitted.jobId.trim().length === 0) {
                    throw new Error("jobId is required.");
                }
                if (typeof submitted.gameId !== "string" || submitted.gameId.trim().length === 0) {
                    throw new Error("A Game id is required for the new project.");
                }
                if (typeof submitted.gameName !== "string" || submitted.gameName.trim().length === 0) {
                    throw new Error("A Game name is required for the new project.");
                }
                if (context.createManagedProject === undefined) {
                    throw new Error("Creating a managed project is unavailable in this Studio session.");
                }
                const job = this.jobs.get(context.projectId, submitted.jobId);
                const retained = this.candidates.get(submitted.jobId);
                if (!job || job.operation !== "optimization" || job.status !== "completed" || !retained || !context.isCurrent()) {
                    return {status: 409, body: {error: "Candidate unavailable or Project changed. Optimize again."}};
                }
                const resultDetail = job.result?.detail as {status?: unknown} | undefined;
                if (resultDetail === undefined || (resultDetail.status !== "success" && resultDetail.status !== "attained")) {
                    throw new Error("Only a successful reviewed candidate can be saved as a new project.");
                }
                const request = validateOptimizationRequest(submitted.request);
                if (jsonHash(retained.request) !== jsonHash(request)) {
                    throw new Error("The reviewed policy does not match this candidate. Run the optimization again.");
                }
                if (retained.candidate.type !== "blueprint") {
                    throw new Error("Saving a reviewed candidate as a new Studio project is supported for a game design only.");
                }
                // A Blueprint candidate can be the authored file itself (`candidate.blueprint.json`) or a
                // directory containing it, depending on the adapter's prepare() contract.
                const candidatePath = retained.candidate.path;
                const candidateIsFile = fs.existsSync(candidatePath) && fs.statSync(candidatePath).isFile();
                const blueprintPath = candidateIsFile
                    ? candidatePath
                    : [
                        path.join(candidatePath, "candidate.blueprint.json"),
                        path.join(candidatePath, "blueprint.json"),
                    ].find((entry) => fs.existsSync(entry));
                if (blueprintPath === undefined) {
                    throw new Error("The reviewed candidate has no game-design source to save.");
                }
                const blueprint = JSON.parse(fs.readFileSync(blueprintPath, "utf8")) as unknown;
                if (!blueprint || typeof blueprint !== "object" || Array.isArray(blueprint)) {
                    throw new Error("The reviewed candidate is not a game design.");
                }
                const info = (blueprint as Record<string, unknown>).info;
                if (!info || typeof info !== "object" || Array.isArray(info)) {
                    throw new Error("The reviewed candidate has no game identity.");
                }
                (blueprint as Record<string, unknown>).info = {
                    ...(info as Record<string, unknown>),
                    id: submitted.gameId.trim(),
                    name: submitted.gameName.trim(),
                };
                const created = await context.createManagedProject(blueprint);
                return {status: created.statusCode, body: created.body};
            }
            if (action === "save" || action === "apply") {
                if (
                    typeof submitted.jobId !== "string" ||
                    (action === "save" && (typeof submitted.destination !== "string" || !submitted.destination.trim()))
                ) throw new Error("jobId and destination are required.");
                const job = this.jobs.get(context.projectId, submitted.jobId);
                const retained = this.candidates.get(submitted.jobId);
                if (
                    !job ||
                    job.operation !== "optimization" ||
                    job.status !== "completed" ||
                    !retained ||
                    !context.isCurrent()
                ) return {status: 409, body: {error: "Candidate unavailable or Project changed. Optimize again."}};
                const request = validateOptimizationRequest(submitted.request);
                if (this.mutations.has(submitted.jobId)) throw new Error("Candidate save/apply is already in progress.");
                this.mutations.add(submitted.jobId);
                try {
                    let refresh: Promise<void> | undefined;
                    let backup: OptimizationBackup | undefined;
                    const onAuthoredCommit = (): void => {
                        // Start invalidation in the commit's call stack, before any old preparation
                        // can resume. A later lifecycle cancellation cannot undo a completed commit.
                        try {
                            refresh = context.onAuthoredCommit?.();
                        } catch (error) {
                            refresh = Promise.reject(error);
                        }
                        refresh?.catch(() => undefined);
                    };
                    const applied = action === "apply"
                        ? await this.optimizer.applyWithUndo(retained.candidate, request, {
                            isCurrent: context.isCurrent,
                            signal,
                            onAuthoredCommit,
                            onBeforeApply: (files) => {
                                backup = writeOptimizationBackup(context.projectRoot, submitted.jobId as string, files);
                            },
                        })
                        : undefined;
                    const outputPath = applied?.outputPath
                        ?? await this.optimizer.publish(retained.candidate, request, submitted.destination as string, {isCurrent: context.isCurrent, signal});
                    let warning: string | undefined;
                    try {
                        await refresh;
                    } catch (error) {
                        this.refreshFailure = new Error(`Committed optimization runtime cleanup failed: ${String(error)}`);
                        warning = `Source was applied and its preview consumed, but runtime refresh failed. Reopen the Project before playing: ${String(error)}`;
                    }
                    // The source revision after the write is what lets the client distinguish "this
                    // result is the current applied state" from "the design changed again later". The
                    // optimizer's own pre-apply revision always differs immediately after Apply, so
                    // preserving only that revision would force us to suppress staleness forever.
                    let appliedSourceRevision: string | undefined;
                    if (action === "apply") {
                        try {
                            appliedSourceRevision = projectRevision({type: retained.candidate.type, rootPath: retained.candidate.sourcePath});
                        } catch (error) {
                            warning = [warning, `Source was applied, but its post-apply revision could not be recorded: ${String(error)}`].filter(Boolean).join(" ");
                        }
                    }
                    if (action === "apply") {
                        try {
                            this.jobs.recordOptimizationApply(context.projectId, submitted.jobId, outputPath, appliedSourceRevision);
                        } catch (error) {
                            warning = [warning, `Source was applied, but its durable apply marker could not be saved. The old preview is consumed; inspect the source before retrying: ${String(error)}`].filter(Boolean).join(" ");
                        }
                    }
                    const undoId = action === "apply" ? this.rememberUndo(context.projectRoot, submitted.jobId, applied?.undoFiles) : undefined;
                    return {status: 200, body: {outputPath, ...(undoId === undefined ? {} : {undoId}), ...(appliedSourceRevision === undefined ? {} : {appliedSourceRevision}), ...(backup === undefined ? {} : {backup: {filename: backup.filename, path: backup.path, content: backup.content, sha256: backup.sha256}}), ...(warning ? {warning} : {})}};
                } finally {
                    this.mutations.delete(submitted.jobId);
                }
            }
            const request = validateOptimizationRequest(submitted.request);
            const project = await new ProjectTargetResolver().resolve(context.projectRoot, {readConfigurationProvenance: false});
            if (!project) return {status: 400, body: {error: "Unsupported Project."}};
            const revision = projectRevision(project);
            if (!context.isCurrent()) return {status: 409, body: {error: "Project changed."}};
            if (action === "support") {
                const support = await this.optimizer.support(project, request);
                if (!context.isCurrent()) return {status: 409, body: {error: "Project changed."}};
                return {status: 200, body: {...support, sourceRevision: revision}};
            }
            if (submitted.sourceRevision !== revision) return {
                status: 409,
                body: {error: "Source changed or no support preview. Refresh support before optimizing.", request},
            };
            const launched = this.jobs.launch(
                {
                    projectId: context.projectId,
                    operation: "optimization",
                    request: {request, sourceRevision: revision},
                    conflictKey: `optimization:${context.projectId}`,
                },
                async (executor) => {
                    const result = await this.optimizer.optimize(project, request, {
                        signal: executor.signal,
                        isCurrent: context.isCurrent,
                        onProgress: (evidence) => {
                            const assessing = evidence.phase === "assessment";
                            const candidateTotal = String(BigInt(request.policy.budget) < BigInt(evidence.domainSize) ? request.policy.budget : evidence.domainSize);
                            let total: string | number = assessing ? request.policy.sampling?.assessmentSamples ?? 0 : candidateTotal;
                            if (evidence.work) total = evidence.work.total ?? "indeterminate";
                            executor.progress({
                                // Work counts restart for every measured candidate. A poll can
                                // skip the intervening phases, so each stored stage must identify
                                // its candidate even when the next observed count is smaller.
                                stage: evidence.work
                                    ? `${evidence.work.stage} (candidate ${evidence.consumedWork} of ${candidateTotal})`
                                    : evidence.phase ?? "Finite search",
                                current: evidence.work?.current ?? (assessing ? evidence.stochastic?.assessmentSamples ?? 0 : evidence.evaluated + evidence.rejected),
                                total,
                                unit: evidence.work?.unit ?? (assessing ? "held-out observations" : "candidates"),
                                message: [
                                    `${evidence.evaluated} candidate${evidence.evaluated === 1 ? "" : "s"} evaluated`,
                                    `${evidence.rejected} rejected`,
                                    ...(evidence.stochastic === undefined
                                        ? []
                                        : [`${evidence.stochastic.searchSamples} sampled observation${evidence.stochastic.searchSamples === 1 ? "" : "s"}`]),
                                ].join("; "),
                            });
                        },
                    });
                    if (result.candidate && (!context.isCurrent() || executor.signal.aborted)) {
                        await this.optimizer.discard(result.candidate);
                        return {
                            ...result,
                            status: executor.signal.aborted ? "cancelled" : "failure",
                            candidate: undefined,
                            diagnostics: [
                                {
                                    path: "project",
                                    message: "Project changed or operation cancelled; candidate discarded.",
                                },
                            ],
                        } as OptimizationResult;
                    }
                    if (result.candidate) this.candidates.set(executor.job.id, {candidate: result.candidate, request});
                    return result;
                },
                (result) => {
                    const retained = {
                        summary: `Optimization ${result.status}`,
                        detail: result as unknown as Record<string, unknown>,
                    };
                    if (result.diagnostics.some((item) => item.path === "cleanup")) return {
                        status: "recovery-required",
                        recovery: {
                            action: "retry",
                            reason: "Optimization cleanup failed. Inspect saved temporary output before retrying.",
                        },
                        result: retained,
                    };
                    if (result.status === "failure") return {
                        status: "failed",
                        error: result.diagnostics.map((item) => item.message).join("; "),
                        result: retained,
                    };
                    return result.status === "cancelled"
                        ? {
                            status: "cancelled",
                            result: retained,
                            recovery: {action: "retry", reason: "Review the captured optimization policy, refresh support and explicitly start a new optimization."},
                        }
                        : {status: "completed", result: retained};
                },
            );
            if (launched.started.status === "conflict") return {status: 409, body: {error: launched.started.reason, activeJobId: launched.started.activeJobId}};
            const execution = launched.completion;
            if (execution) {
                this.executions.add(execution);
                execution.catch(() => undefined).finally(() => this.executions.delete(execution));
            }
            return {status: 202, body: {job: launched.started.job}};
        } catch (error) {
            return {
                status: error instanceof OptimizationInputError ? 400 : 409,
                body: {
                    error: (error as Error).message,
                    diagnostics: error instanceof OptimizationInputError ? error.diagnostics : undefined,
                    submitted: body,
                },
            };
        }
    }
}
