import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {BlueprintStakeOutcomeLibraryWorkflow} from "../../src/project/BlueprintStakeOutcomeLibraryWorkflow.js";
import type {PokieGame} from "../../src/gamepackage/PokieGame.js";
import type {PokieProject} from "../../src/project/PokieProject.js";
import {PROJECT_TYPE_CAPABILITIES} from "../../src/project/ProjectCapabilities.js";
import {createStarterGameBlueprint} from "../../cli/build/createStarterGameBlueprint.js";

function tsPackageProject(rootPath: string): PokieProject {
    return {
        type: "tsPackage",
        rootPath,
        capabilities: PROJECT_TYPE_CAPABILITIES.tsPackage,
        provenance: "test fixture",
    } as PokieProject;
}

function fakeGame(withFreeGames: boolean, createSessionThrows = false): PokieGame {
    return {
        getInfo: () => ({id: "package-game", name: "Package Game", version: "0.1.0"}),
        getConfigHash: () => `sha256:${"a".repeat(64)}`,
        createSession: () => {
            if (createSessionThrows) throw new Error("opaque package");
            return withFreeGames
                ? {getWonFreeGamesNumber: () => 0}
                : {};
        },
    } as unknown as PokieGame;
}

describe("BlueprintStakeOutcomeLibraryWorkflow feature scope", () => {
    let directory: string;

    beforeEach(() => {
        directory = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-stake-feature-scope-"));
    });

    afterEach(() => {
        fs.rmSync(directory, {recursive: true, force: true});
    });

    it("detects free games in a tsPackage through the public session capability", async () => {
        const workflow = new BlueprintStakeOutcomeLibraryWorkflow("2.0.0", () => ({}), () => Promise.resolve(fakeGame(true)));
        const prepared = await workflow.prepare(tsPackageProject(directory), {outcomeLibraryGeneration: {exact: true}});

        expect(prepared.sourceFeatures).toEqual(["freeGames"]);
    });

    it("does not claim free games for a tsPackage whose public session has no free-games capability", async () => {
        const workflow = new BlueprintStakeOutcomeLibraryWorkflow("2.0.0", () => ({}), () => Promise.resolve(fakeGame(false)));
        const prepared = await workflow.prepare(tsPackageProject(directory), {outcomeLibraryGeneration: {exact: true}});

        expect(prepared.sourceFeatures).toBeUndefined();
    });

    it("falls back to the declared entry module when a tsPackage cannot create a session", async () => {
        fs.writeFileSync(path.join(directory, "package.json"), JSON.stringify({pokie: {entry: "./dist/index.js"}}));
        fs.mkdirSync(path.join(directory, "dist"));
        fs.writeFileSync(path.join(directory, "dist/index.js"), "const config = new VideoSlotWithFreeGamesConfig();\n");
        const workflow = new BlueprintStakeOutcomeLibraryWorkflow("2.0.0", () => ({}), () => Promise.resolve(fakeGame(true, true)));
        const prepared = await workflow.prepare(tsPackageProject(directory), {outcomeLibraryGeneration: {exact: true}});

        expect(prepared.sourceFeatures).toEqual(["freeGames"]);
    });

    it("loads a Blueprint with an authored max-win cap through the generated runtime", async () => {
        const blueprint = createStarterGameBlueprint();
        blueprint.info.id = "maxwin-outcome-library";
        blueprint.info.name = "Max Win Outcome Library";
        blueprint.maxWin = {value: 10, unit: "betMultiple"};
        const blueprintPath = path.join(directory, "blueprint.json");
        fs.writeFileSync(blueprintPath, JSON.stringify(blueprint));
        const workflow = new BlueprintStakeOutcomeLibraryWorkflow(
            "2.0.0",
            (filePath) => JSON.parse(fs.readFileSync(filePath, "utf8")),
        );
        const prepared = await workflow.prepare(
            {type: "blueprint", rootPath: blueprintPath, capabilities: PROJECT_TYPE_CAPABILITIES.blueprint, provenance: "test fixture"} as PokieProject,
            {outcomeLibraryGeneration: {exact: true}},
        );

        // Before the generated-runtime namespace exposed VideoSlotWithMaxWinSession, loading this
        // same Blueprint threw "VideoSlotWithMaxWinSession is not a constructor" and the Studio
        // Outcome-table target became unavailable even though exact math and Simulation honored the cap.
        expect(prepared.game.getConfigHash?.()).toMatch(/^sha256:/);
        expect(prepared.game.getInfo().id).toBe("maxwin-outcome-library");
        const session = prepared.game.createSession?.();
        expect(session).toBeDefined();
    });
});
