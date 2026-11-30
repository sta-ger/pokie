import fs from "fs";
import os from "os";
import path from "path";
import type {OptimizationCandidate, OptimizationResult} from "../../../src/optimization/OptimizationPolicy.js";
import type {ProjectOptimizationService} from "../../../src/optimization/ProjectOptimizationService.js";
import {optimizationBlueprint, optimizationRequest} from "../../contracts/fixtures/OptimizationFixture.js";
import {StudioJobService} from "../../../cli/studio/jobs/StudioJobService.js";
import {FileStudioJobRepository} from "../../../cli/studio/jobs/FileStudioJobRepository.js";
import {StudioOptimizationService} from "../../../cli/studio/optimization/StudioOptimizationService.js";

describe("StudioOptimizationService save as new project", () => {
    let directory: string;

    beforeEach(() => {
        directory = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-optimization-new-project-"));
    });

    afterEach(() => {
        fs.rmSync(directory, {recursive: true, force: true});
    });

    it("copies a reviewed Blueprint candidate under a fresh identity without changing the source", async () => {
        const source = path.join(directory, "blueprint.json");
        const candidatePath = path.join(directory, "candidate.blueprint.json");
        const sourceBlueprint = {...optimizationBlueprint(), info: {id: "original-game", name: "Original Game", version: "1.0.0"}};
        fs.writeFileSync(source, `${JSON.stringify(sourceBlueprint, null, 2)}\n`);
        fs.writeFileSync(candidatePath, `${JSON.stringify(sourceBlueprint, null, 2)}\n`);
        const candidate = {
            path: candidatePath,
            type: "blueprint",
            revision: "candidate-revision",
            sourcePath: source,
            sourceRevision: "source-revision",
            requestRevision: "request-revision",
            workspace: directory,
        } as OptimizationCandidate;
        const optimizer = {
            support: () => Promise.resolve({supported: true, reason: "test optimizer", adapter: "blueprint:v1", writable: ["/paytable/A/2"]}),
            optimize: (): Promise<OptimizationResult> => Promise.resolve({status: "success", diagnostics: [], candidate}),
            applyWithUndo: () => Promise.reject(new Error("not used")),
            publish: () => Promise.reject(new Error("not used")),
            discard: () => Promise.resolve(),
        } as unknown as ProjectOptimizationService;
        let createdBlueprint: Record<string, unknown> | undefined;
        const jobs = new StudioJobService(new FileStudioJobRepository(path.join(directory, "jobs")));
        const service = new StudioOptimizationService(jobs, optimizer);
        const request = optimizationRequest();
        const context = {
            projectRoot: source,
            projectId: source,
            isCurrent: () => true,
            createManagedProject: (blueprint: unknown) => {
                createdBlueprint = blueprint as Record<string, unknown>;
                return Promise.resolve({
                    statusCode: 201,
                    body: {status: "ok", path: path.join(directory, "new", "blueprint.json"), name: "Variant Game", blueprintHash: "hash"},
                });
            },
        };

        const support = await service.handle("POST", "support", {expectedProjectRoot: source, request}, context);
        expect(support.status).toBe(200);
        const sourceRevision = (support.body as {sourceRevision: string}).sourceRevision;
        const started = await service.handle("POST", "start", {expectedProjectRoot: source, request, sourceRevision}, context);
        expect(started.status).toBe(202);
        const jobId = (started.body as {job: {id: string}}).job.id;
        await service.drain();
        expect(jobs.get(source, jobId)?.status).toBe("completed");

        const created = await service.handle("POST", "publish-new", {
            expectedProjectRoot: source,
            jobId,
            request,
            gameId: "variant-game",
            gameName: "Variant Game",
        }, context);

        expect(created.status).toBe(201);
        expect(createdBlueprint?.info).toMatchObject({id: "variant-game", name: "Variant Game", version: "1.0.0"});
        // The source and the candidate stay exactly as reviewed.
        expect(JSON.parse(fs.readFileSync(source, "utf8")).info.id).toBe("original-game");
        expect(JSON.parse(fs.readFileSync(candidatePath, "utf8")).info.id).toBe("original-game");
    });
});
