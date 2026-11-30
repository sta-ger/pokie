import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {compareMathDefinitions} from "../../src/diff/MathDefinitionSourceReader.js";

function blueprint(payout: number): string {
    return JSON.stringify({
        info: {id: "backup-compare", name: "Backup Compare", version: "0.1.0"},
        reels: 5,
        rows: 3,
        symbols: ["A"],
        paytable: {A: {"3": payout, "4": payout * 2, "5": payout * 4}},
        reelStrips: [["A", "A", "A", "A", "A"], ["A", "A", "A", "A", "A"], ["A", "A", "A", "A", "A"], ["A", "A", "A", "A", "A"], ["A", "A", "A", "A", "A"]],
        availableBets: [1],
    });
}

describe("MathDefinitionSourceReader previous-save comparisons", () => {
    it("reads a Studio .json.bak file as the previous saved blueprint", async () => {
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-backup-diff-"));
        try {
            const current = path.join(directory, "game.json");
            const previous = `${current}.bak`;
            fs.writeFileSync(current, blueprint(4));
            fs.writeFileSync(previous, blueprint(5));

            const diff = await compareMathDefinitions(current, previous);

            expect(diff.left.identity.kind).toBe("blueprint");
            expect(diff.right.identity.kind).toBe("blueprint");
            expect(diff.right.identity.location).toBe(previous);
            const payout = diff.changes.find((change) => change.path === "/paytable/A/3");
            expect(payout).toBeDefined();
            expect(payout?.before).toMatchObject({present: true, value: 4});
            expect(payout?.after).toMatchObject({present: true, value: 5});
        } finally {
            fs.rmSync(directory, {recursive: true, force: true});
        }
    });
});
