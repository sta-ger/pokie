import {GameBlueprint} from "@fromstan/pokie";
import {GameBlueprintWizard} from "../../../cli/wizard/GameBlueprintWizard.js";
import type {PromptAdapting} from "../../../cli/wizard/PromptAdapting.js";

function defaultsPrompt(override: (question: string) => string | undefined = () => undefined): PromptAdapting & {questions: string[]} {
    const prompt = {
        questions: [] as string[],
        ask(question: string): Promise<string | null> {
            prompt.questions.push(question);
            return Promise.resolve(override(question) ?? "");
        },
        close(): void {
            // no resources in this test double
        },
    };
    return prompt;
}

const destination = {label: "Save to", defaultPathFor: () => "edited.blueprint.json"};

describe("GameBlueprintWizard edit round trip", () => {
    let logSpy: jest.SpyInstance;

    beforeEach(() => {
        logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);
    });

    afterEach(() => {
        logSpy.mockRestore();
    });

    it("preserves metadata, bet modes and mechanics the wizard does not ask about", async () => {
        const blueprint = {
            info: {
                id: "cascade-fixture",
                name: "Cascade Fixture",
                version: "0.1.0",
                description: "Preserve me",
                author: "Test Author",
            },
            reels: 3,
            rows: 3,
            symbols: ["A", "B", "C"],
            paytable: {A: {3: 5}, B: {3: 3}, C: {3: 1}},
            reelStrips: [
                ["A", "B", "C", "A", "B", "C", "A", "B", "C", "A"],
                ["A", "B", "C", "A", "B", "C", "A", "B", "C", "B"],
                ["A", "B", "C", "A", "B", "C", "A", "B", "C", "C"],
            ],
            mechanics: {cascade: {maxCascades: 10}},
            betModes: [{id: "base", isDefault: true}],
        } satisfies GameBlueprint & {betModes: {id: string; isDefault: boolean}[]};

        const wizard = new GameBlueprintWizard(undefined, () => blueprint);
        const result = await wizard.run(defaultsPrompt(), {editing: true, destination});

        expect(result).not.toBeNull();
        expect(result!.blueprint.info).toEqual(blueprint.info);
        expect(result!.blueprint.mechanics).toEqual({cascade: {maxCascades: 10}});
        expect((result!.blueprint as typeof blueprint).betModes).toEqual(blueprint.betModes);
        expect(result!.blueprint.reelStrips).toEqual(blueprint.reelStrips);
    });

    it("preserves optional free-games fields and merges edited awards", async () => {
        const blueprint: GameBlueprint = {
            info: {
                id: "free-games-fixture",
                name: "Free Games Fixture",
                version: "0.1.0",
                description: "Keep the cap",
                author: "Test Author",
            },
            reels: 3,
            rows: 3,
            symbols: ["A", "B", "S"],
            scatters: ["S"],
            paytable: {A: {3: 5}, B: {3: 3}, S: {3: 1}},
            reelStrips: [
                ["A", "B", "S", "A", "B", "S", "A", "B", "S", "A"],
                ["A", "B", "S", "A", "B", "S", "A", "B", "S", "B"],
                ["A", "B", "S", "A", "B", "S", "A", "B", "S", "C"],
            ],
            mechanics: {
                freeGames: {
                    scatterSymbol: "S",
                    awardsByCount: {"3": 8, "4": 15, "5": 25},
                    retriggerPolicy: "additive",
                    maxFreeGames: 100,
                },
            },
        };

        const wizard = new GameBlueprintWizard(undefined, () => blueprint);
        const result = await wizard.run(defaultsPrompt(), {editing: true, destination});

        expect(result).not.toBeNull();
        expect(result!.blueprint.info).toEqual(blueprint.info);
        expect(result!.blueprint.mechanics).toEqual(blueprint.mechanics);
    });

    it("keeps maxFreeGames/retriggerPolicy when the awards are deliberately edited", async () => {
        const blueprint: GameBlueprint = {
            info: {id: "free-games-edit", name: "Free Games Edit", version: "0.1.0"},
            reels: 3,
            rows: 3,
            symbols: ["A", "B", "S"],
            scatters: ["S"],
            paytable: {A: {3: 5}, B: {3: 3}, S: {3: 1}},
            mechanics: {
                freeGames: {
                    scatterSymbol: "S",
                    awardsByCount: {"3": 8, "4": 15, "5": 25},
                    retriggerPolicy: "additive",
                    maxFreeGames: 100,
                },
            },
        };

        const wizard = new GameBlueprintWizard(undefined, () => blueprint);
        const prompt = defaultsPrompt((question) => question.includes("Free games awards") ? "3:10,4:20" : undefined);
        const result = await wizard.run(prompt, {editing: true, destination});

        expect(result).not.toBeNull();
        expect(result!.blueprint.mechanics).toEqual({
            freeGames: {
                scatterSymbol: "S",
                awardsByCount: {"3": 10, "4": 20},
                retriggerPolicy: "additive",
                maxFreeGames: 100,
            },
        });
    });

    it("removes only freeGames when the user explicitly opts out, keeping other mechanics", async () => {
        const blueprint: GameBlueprint = {
            info: {id: "mixed-mechanics", name: "Mixed Mechanics", version: "0.1.0"},
            reels: 3,
            rows: 3,
            symbols: ["A", "B", "S"],
            scatters: ["S"],
            paytable: {A: {3: 5}, B: {3: 3}, S: {3: 1}},
            mechanics: {
                freeGames: {scatterSymbol: "S", awardsByCount: {"3": 8}},
                cascade: {maxCascades: 6},
            },
        };

        const wizard = new GameBlueprintWizard(undefined, () => blueprint);
        const prompt = defaultsPrompt((question) => question.includes("Free games — trigger") ? "-" : undefined);
        const result = await wizard.run(prompt, {editing: true, destination});

        expect(result).not.toBeNull();
        expect(result!.blueprint.mechanics).toEqual({cascade: {maxCascades: 6}});
    });
});
