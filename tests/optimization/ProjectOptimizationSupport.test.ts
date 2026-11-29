import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {ProjectOptimizationService} from "../../src/optimization/ProjectOptimizationService.js";
import {ProjectTargetResolver} from "../../src/project/ProjectTargetResolver.js";
import {optimizationBlueprint, optimizationRequest} from "../contracts/fixtures/OptimizationFixture.js";
import type {GameBlueprint} from "../../src/generated/GameBlueprint.js";

function freeGamesOptimizationBlueprint(): GameBlueprint {
    return {
        info: {id: "opt-free-games", name: "Optimization Free Games", version: "1.0.0"},
        reels: 3,
        rows: 3,
        symbols: ["A", "K", "Q", "J", "S"],
        scatters: ["S"],
        paytable: {A: {3: 8}, K: {3: 6}, Q: {3: 4}, J: {3: 1}},
        reelStrips: [
            ["A", "K", "Q", "J", "J", "S", "A"],
            ["K", "Q", "A", "J", "J", "S", "K"],
            ["Q", "K", "J", "A", "J", "S", "Q"],
        ],
        paylines: [[0, 0, 0], [1, 1, 1], [2, 2, 2]],
        availableBets: [1],
        mechanics: {freeGames: {scatterSymbol: "S", awardsByCount: {3: 8}}},
    };
}

describe("ProjectOptimizationService.support", () => {
    let directory: string;
    let service: ProjectOptimizationService;

    beforeEach(() => {
        directory = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-optimization-support-"));
        service = new ProjectOptimizationService(path.join(directory, "scratch"));
    });

    afterEach(() => {
        fs.rmSync(directory, {recursive: true, force: true});
    });

    async function blueprintProject() {
        const source = path.join(directory, "game.blueprint.json");
        fs.writeFileSync(source, JSON.stringify(optimizationBlueprint()));
        const project = await new ProjectTargetResolver().resolve(source);
        if (project === undefined) throw new Error("Failed to resolve the optimization fixture project.");
        return project;
    }

    it("returns writable fields even when the submitted tunable path is unsupported", async () => {
        const project = await blueprintProject();
        const request = optimizationRequest();
        request.policy.tunables = [{path: "/paytable/NOT_A_SYMBOL/2", values: [1, 2]}];

        const support = await service.support(project, request);

        expect(support.supported).toBe(false);
        expect(support.reason).toMatch(/Unknown policy path/);
        expect(support.writable).toContain("/paytable/A/2");
        expect(support.writable).toContain("/paytable/B/2");
    });

    it("explains that symbolWeights is authoring shorthand, not an optimization path", async () => {
        const project = await blueprintProject();
        const request = optimizationRequest();
        request.policy.locks = ["/symbolWeights"];

        const support = await service.support(project, request);

        expect(support.supported).toBe(false);
        expect(support.reason).toContain("authoring shorthand");
        expect(support.reason).toContain('"/reelStrips"');
    });

    it("still reports writable fields for a supported request", async () => {
        const project = await blueprintProject();
        const support = await service.support(project, optimizationRequest());

        expect(support.supported).toBe(true);
        expect(support.writable).toContain("/paytable/A/2");
    });

    it("reports exact paid-entry RTP contributions for the selected candidate", async () => {
        const project = await blueprintProject();
        const result = await service.optimize(project, optimizationRequest());

        expect(result.status).toBe("success");
        expect(result.evidence?.contributions?.scope).toBe("paid-entry");
        expect(result.evidence?.contributions?.paidEntryRtp).toBeCloseTo(0.75, 10);
        expect(result.evidence?.contributions?.symbol.entries.find(entry => entry.symbolId === "A")?.rtpContribution).toBeCloseTo(0.75, 10);
        expect(result.evidence?.contributions?.truncated).toBe(false);
    });

    it("supports an authored symbolWeights blueprint by resolving its effective literal reels", async () => {
        const source = path.join(directory, "weighted.blueprint.json");
        fs.writeFileSync(source, JSON.stringify({
            info: {id: "opt-weighted", name: "Optimization Weighted", version: "1.0.0"},
            reels: 3,
            rows: 3,
            symbols: ["A", "K", "Q"],
            symbolWeights: {A: 4, K: 6, Q: 8},
            paytable: {A: {3: 5}, K: {3: 3}, Q: {3: 1}},
            paylines: [[0, 0, 0], [1, 1, 1], [2, 2, 2]],
            availableBets: [1],
        }));
        const project = await new ProjectTargetResolver().resolve(source);
        if (project === undefined) throw new Error("Failed to resolve the weighted fixture project.");
        const request = {
            targets: [{metric: "rtp" as const, unit: "ratio" as const, value: 0.6, tolerance: {kind: "absolute" as const, value: 0.5}}],
            policy: {
                strategy: "exact-finite-v1" as const,
                seed: "weighted",
                budget: 3,
                maxOutcomes: 10_000,
                mode: "base",
                stake: 1,
                scope: "paid-entry" as const,
                tunables: [{path: "/paytable/A/3", values: [5, 6, 7]}],
                locks: ["/reelStrips"],
            },
        };

        const support = await service.support(project, request);
        expect(support.supported).toBe(true);
        expect(support.reason).not.toMatch(/literal reels|generated per-reel/i);
        const result = await service.optimize(project, request);
        expect(result.status).toBe("success");
        expect(result.candidate).toBeDefined();
    });

    it("caps exact payouts at the authored max-win multiplier", async () => {
        const source = path.join(directory, "capped.blueprint.json");
        fs.writeFileSync(source, JSON.stringify({...optimizationBlueprint(), maxWin: {value: 1.5, unit: "betMultiple"}}));
        const project = await new ProjectTargetResolver().resolve(source);
        if (project === undefined) throw new Error("Failed to resolve the capped fixture project.");
        const request = {
            targets: [{metric: "maxWin" as const, unit: "betMultiple" as const, value: 1.5, tolerance: {kind: "absolute" as const, value: 0.001}}],
            policy: {
                strategy: "exact-finite-v1" as const,
                seed: "max-win-cap",
                budget: 1,
                maxOutcomes: 100,
                mode: "base",
                stake: 1,
                scope: "paid-entry" as const,
                tunables: [{path: "/paytable/A/2", values: [2]}],
                locks: [],
            },
        };

        const result = await service.optimize(project, request);

        expect(result.status).toBe("success");
        expect(result.evidence?.measured?.[0]).toBeCloseTo(1.5, 12);
    });

    it("measures exactly capped volatility and feature frequency", async () => {
        const source = path.join(directory, "free-games-targets.blueprint.json");
        fs.writeFileSync(source, JSON.stringify(freeGamesOptimizationBlueprint()));
        const project = await new ProjectTargetResolver().resolve(source);
        if (project === undefined) throw new Error("Failed to resolve the free-games fixture project.");
        const awardPath = "/mechanics/freeGames/awardsByCount/3";
        const featureRequest = {
            targets: [{metric: "featureFrequency" as const, unit: "ratio" as const, value: 0.1, tolerance: {kind: "absolute" as const, value: 1}, event: "freeGamesTriggered"}],
            policy: {
                strategy: "exact-finite-v1" as const,
                seed: "feature-frequency",
                budget: 1,
                maxOutcomes: 1000,
                mode: "base",
                stake: 1,
                scope: "paid-entry" as const,
                tunables: [{path: awardPath, values: [8]}],
                locks: [],
            },
        };
        const featureSupport = await service.support(project, featureRequest);
        expect(featureSupport.supported).toBe(true);
        const featureResult = await service.optimize(project, featureRequest);
        expect(featureResult.status).toBe("success");
        expect(featureResult.evidence?.measured?.[0]).toBeGreaterThan(0);

        const volatilityRequest = {
            ...featureRequest,
            targets: [{metric: "volatility" as const, unit: "standardDeviation" as const, value: 1, tolerance: {kind: "absolute" as const, value: 10}}],
        };
        const volatilityResult = await service.optimize(project, volatilityRequest);
        expect(volatilityResult.status).toBe("success");
        expect(volatilityResult.evidence?.measured?.[0]).toBeGreaterThanOrEqual(0);
    });

    it("offers free-game awards as writable fields and tunes total RTP on a whole paid round", async () => {
        const source = path.join(directory, "free-games.blueprint.json");
        fs.writeFileSync(source, JSON.stringify(freeGamesOptimizationBlueprint()));
        const project = await new ProjectTargetResolver().resolve(source);
        if (project === undefined) throw new Error("Failed to resolve the free-games fixture project.");
        const awardPath = "/mechanics/freeGames/awardsByCount/3";
        const request = {
            targets: [{metric: "rtp" as const, unit: "ratio" as const, value: 10, tolerance: {kind: "absolute" as const, value: 10}}],
            policy: {
                strategy: "exact-finite-v1" as const,
                seed: "free-games-total",
                budget: 3,
                maxOutcomes: 1000,
                mode: "base",
                stake: 1,
                scope: "logical-round" as const,
                tunables: [{path: awardPath, values: [8, 9, 10]}],
                locks: [],
            },
        };

        const support = await service.support(project, request);
        expect(support.supported).toBe(true);
        expect(support.writable).toContain(awardPath);

        const totalResult = await service.optimize(project, request);
        expect(totalResult.status).toBe("success");
        const totalRtp = totalResult.evidence?.measured?.[0];
        expect(typeof totalRtp).toBe("number");

        const paidResult = await service.optimize(project, {...request, policy: {...request.policy, scope: "paid-entry"}});
        expect(paidResult.status).toBe("success");
        const paidRtp = paidResult.evidence?.measured?.[0];
        expect(typeof paidRtp).toBe("number");
        expect(totalRtp as number).toBeGreaterThan(paidRtp as number);

        const changeRequest = {
            ...request,
            targets: [{metric: "rtp" as const, unit: "ratio" as const, value: 1.32, tolerance: {kind: "absolute" as const, value: 0.0001}}],
            policy: {...request.policy, budget: 1, tunables: [{path: awardPath, values: [9]}]},
        };
        const changeResult = await service.optimize(project, changeRequest);
        expect(changeResult.status).toBe("success");
        expect(changeResult.candidate).toBeDefined();
        await service.applyWithUndo(changeResult.candidate!, changeRequest);
        const saved = JSON.parse(fs.readFileSync(source, "utf8")) as GameBlueprint;
        expect(saved.mechanics?.freeGames?.awardsByCount["3"]).toBe(9);
    });
});
