import fs from "fs";
import os from "os";
import path from "path";
import zlib from "zlib";
import {PROJECT_TYPE_CAPABILITIES, type ProjectResolving} from "@fromstan/pokie";
import {DiffCommand} from "../../../cli/commands/DiffCommand.js";

function writeForeignStakeOutcomeDirectory(dir: string, winningPayout: number): void {
    fs.mkdirSync(dir, {recursive: true});
    fs.writeFileSync(
        path.join(dir, "index.json"),
        JSON.stringify({modes: [{name: "base", cost: 1, events: "vendor-books.zst", weights: "vendor-lookup.csv"}]}),
    );
    fs.writeFileSync(path.join(dir, "vendor-lookup.csv"), `0,900,0\n1,100,${winningPayout}\n`);
    const books = [
        {id: 0, payoutMultiplier: 0, events: [{index: 0, type: "vendorAnticipation"}]},
        {id: 1, payoutMultiplier: winningPayout, events: [{index: 0, type: "vendorMultiplier", value: 2}]},
    ]
        .map((line) => JSON.stringify(line))
        .join("\n") + "\n";
    fs.writeFileSync(path.join(dir, "vendor-books.zst"), zlib.zstdCompressSync(Buffer.from(books, "utf-8")));
}

function resolvingOnly(existing: string): ProjectResolving {
    return {
        resolve: (targetPath: string) =>
            targetPath === existing
                ? Promise.resolve({
                    type: "blueprint",
                    rootPath: targetPath,
                    capabilities: PROJECT_TYPE_CAPABILITIES.blueprint,
                    provenance: "test fixture",
                })
                : Promise.resolve(undefined),
    };
}

describe("DiffCommand", () => {
    function simulationReport(): object {
        return {
            game: {id: "game", name: "Game", version: "0.1.0"},
            requestedRounds: 10,
            rounds: 10,
            seed: "seed",
            totalBet: 10,
            totalWin: 1,
            rtp: 0.1,
            hitFrequency: 0.1,
            maxWin: 1,
            durationMs: 1,
            spinsPerSecond: 1,
        };
    }

    it("refuses to compare simulation reports as mathematical definitions", async () => {
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-diff-report-definition-"));
        const left = path.join(directory, "left.json");
        const right = path.join(directory, "right.json");
        fs.writeFileSync(left, JSON.stringify(simulationReport()));
        fs.writeFileSync(right, JSON.stringify(simulationReport()));
        try {
            await expect(new DiffCommand().run([left, right, "--comparison", "definition"])).rejects.toThrow(
                /it is a simulation report/,
            );
        } finally {
            fs.rmSync(directory, {recursive: true, force: true});
        }
    });

    it("names a missing comparison path instead of calling it a simulation report", async () => {
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-diff-missing-"));
        const existing = path.join(directory, "existing.blueprint.json");
        const missing = path.join(directory, "missing.blueprint.json");
        fs.writeFileSync(existing, JSON.stringify({info: {id: "game", name: "Game", version: "0.1.0"}}));
        try {
            const command = new DiffCommand(undefined, undefined, undefined, undefined, resolvingOnly(existing));
            const failure = await command.run([existing, missing]).catch((error: unknown) => error);
            expect(failure).toBeInstanceOf(Error);
            expect((failure as Error).message).toContain(`Cannot compare "${missing}" because it does not exist`);
            expect((failure as Error).message).not.toContain("simulation report with an outcome source");
        } finally {
            fs.rmSync(directory, {recursive: true, force: true});
        }
    });

    it("names an --out path whose parent is a file instead of printing raw ENOTDIR", async () => {
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-diff-out-"));
        const left = path.join(directory, "left.json");
        const right = path.join(directory, "right.json");
        const parent = path.join(directory, "parent.json");
        fs.writeFileSync(left, JSON.stringify(simulationReport()));
        fs.writeFileSync(right, JSON.stringify(simulationReport()));
        fs.writeFileSync(parent, "{}");
        try {
            await expect(new DiffCommand().run([left, right, "--format", "json", "--out", path.join(parent, "diff.json")]))
                .rejects.toThrow(/is inside a file, not a folder/);
        } finally {
            fs.rmSync(directory, {recursive: true, force: true});
        }
    });

    it("names an unrecognized directory instead of calling it a simulation report", async () => {
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-diff-directory-"));
        const report = path.join(directory, "report.json");
        fs.writeFileSync(report, JSON.stringify(simulationReport()));
        try {
            await expect(new DiffCommand().run([directory, report])).rejects.toThrow(
                /is a directory but not a recognized Outcome Library or Stake Engine export/,
            );
        } finally {
            fs.rmSync(directory, {recursive: true, force: true});
        }
    });

    it("compares two manifest-less foreign Stake Engine directories through the standalone reader", async () => {
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-diff-foreign-stake-"));
        const left = path.join(directory, "left");
        const right = path.join(directory, "right");
        const out = path.join(directory, "diff.json");
        writeForeignStakeOutcomeDirectory(left, 150);
        writeForeignStakeOutcomeDirectory(right, 300);
        const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);
        try {
            await new DiffCommand().run([left, right, "--format", "json", "--out", out]);

            const printed = JSON.parse(logSpy.mock.calls[0][0]) as {
                comparisonKind: string;
                left: {kind: string};
                right: {kind: string};
                perMode: Record<string, {rtp: {left: number; right: number; delta: number}}>;
            };
            const written = JSON.parse(fs.readFileSync(out, "utf-8")) as typeof printed;
            expect(printed).toEqual(written);
            expect(written.comparisonKind).toBe("aggregate-analysis");
            expect(written.left.kind).toBe("stakeEngine");
            expect(written.right.kind).toBe("stakeEngine");
            expect(written.perMode.base.rtp.left).toBeCloseTo(0.15, 10);
            expect(written.perMode.base.rtp.right).toBeCloseTo(0.3, 10);
            expect(written.perMode.base.rtp.delta).toBeCloseTo(0.15, 10);
        } finally {
            logSpy.mockRestore();
            fs.rmSync(directory, {recursive: true, force: true});
        }
    });

    it("--quiet writes the diff without printing it and requires --out", async () => {
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-diff-quiet-"));
        const left = path.join(directory, "left.json");
        const right = path.join(directory, "right.json");
        const out = path.join(directory, "diff.json");
        fs.writeFileSync(left, JSON.stringify(simulationReport()));
        fs.writeFileSync(right, JSON.stringify(simulationReport()));
        const writeFile = jest.fn();
        const command = new DiffCommand(undefined, writeFile);
        const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);
        try {
            await expect(command.run([left, right, "--quiet"])).rejects.toThrow(/--quiet requires --out/);
            expect(writeFile).not.toHaveBeenCalled();

            await command.run([left, right, "--out", out, "--quiet"]);
            expect(writeFile).toHaveBeenCalledTimes(1);
            expect(writeFile.mock.calls[0][0]).toBe(out);
            expect(logSpy).not.toHaveBeenCalled();
        } finally {
            logSpy.mockRestore();
            fs.rmSync(directory, {recursive: true, force: true});
        }
    });
});

describe("DiffCommand definition summary", () => {
    function blueprint(id: string, reels: string[][]): object {
        return {
            info: {id, name: id, version: "0.1.0"},
            reels: 3,
            rows: 3,
            symbols: ["A", "B", "C"],
            paytable: {A: {"3": 5}, B: {"3": 3}, C: {"3": 1}},
            paylines: [[0, 0, 0], [1, 1, 1], [2, 2, 2]],
            availableBets: [1],
            reelStrips: reels,
        };
    }

    it("summarizes large arrays by default and prints them with --full-values", async () => {
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-diff-summary-"));
        const left = path.join(directory, "left.blueprint.json");
        const right = path.join(directory, "right.blueprint.json");
        const reels = [
            ["A", "B", "C", "A", "B", "C", "A", "B", "C"],
            ["B", "C", "A", "B", "C", "A", "B", "C", "A"],
            ["C", "A", "B", "C", "A", "B", "C", "A", "B"],
        ];
        const changed = [["C", "B", "A", "C", "B", "A", "C", "B", "A"], reels[1]!, reels[2]!];
        fs.writeFileSync(left, JSON.stringify(blueprint("left", reels)));
        fs.writeFileSync(right, JSON.stringify(blueprint("left", changed)));
        const log = jest.spyOn(console, "log").mockImplementation(() => undefined);
        try {
            await new DiffCommand().run([left, right, "--comparison", "definition"]);
            const compact = log.mock.calls.map((call) => call[0]).join("\n");
            expect(compact).toContain("/reelStrips/0");
            expect(compact).toContain("[9 item(s)]");
            expect(compact).not.toContain('"A","B","C","A","B","C"');

            log.mockClear();
            await new DiffCommand().run([left, right, "--comparison", "definition", "--full-values"]);
            const full = log.mock.calls.map((call) => call[0]).join("\n");
            expect(full).toContain('"A","B","C","A","B","C"');
        } finally {
            log.mockRestore();
            fs.rmSync(directory, {recursive: true, force: true});
        }
    });
});
