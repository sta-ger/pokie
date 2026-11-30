// Generate the four slotgame-1 bet modes as POKIE outcome libraries, then export them with
// POKIE's StakeEngineBundleStreamingExporter. The custom projector emits the same event vocabulary
// as the original math-sdk artifact (reveal/winInfo/setWin/setTotalWin/enterBonus/bonusTrigger/
// holdAndWinInit/holdAndWinRespin/holdAndWinEnd/finalWin).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {OutcomeLibraryFolderWriter, StakeEngineBundleStreamingExporter, canonicalSequentialOutcomeIds} from "../../../dist/esm/index.js";
import {COLLECTOR_BOOST_MIDDLE_WEIGHTS, COLLECTOR_BOOST_OUTER_WEIGHTS, GAME, MODES, MODE_NAMES, buildFrontendStateFromRecord, buildRoundRecordFor, createCalculator, drawFullRound, makeRng} from "./engine.mjs";
import {PAYLINES, PAYTABLE, REELS} from "./game-data.mjs";

const here = path.dirname(new URL(import.meta.url).pathname);
const root = path.resolve(here, "..");
const pokieVersion = JSON.parse(fs.readFileSync(path.resolve(root, "../../package.json"), "utf-8")).version;

const valueOf = (name, fallback) => {
    const found = process.argv.find((arg) => arg.startsWith(`--${name}=`));
    return found === undefined ? fallback : Number(found.slice(name.length + 3));
};
const SAMPLES = valueOf("samples", 100_000);
const COUNTS = {
    base: valueOf("base-samples", SAMPLES),
    bonus: valueOf("buy-samples", SAMPLES),
    multiplier_bonus: valueOf("buy-samples", SAMPLES),
    collector_boost: valueOf("buy-samples", SAMPLES),
};
const OUT = path.resolve(root, (() => {
    const found = process.argv.find((arg) => arg.startsWith("--out="));
    return found === undefined ? "out" : found.slice("--out=".length);
})());
const REUSE_LIBRARY = process.argv.includes("--reuse-library");
const LIBRARY = path.join(OUT, "library");
const STAKE = path.join(OUT, "stake");

const CONFIG_HASH = `sha256:${crypto.createHash("sha256").update(JSON.stringify({
    reels: REELS,
    paytable: PAYTABLE,
    paylines: PAYLINES,
    collectorBoostOuter: COLLECTOR_BOOST_OUTER_WEIGHTS,
    collectorBoostMiddle: COLLECTOR_BOOST_MIDDLE_WEIGHTS,
})).digest("hex")}`;

class OriginalEventsProjector {
    project(record) {
        const events = record.steps?.[0]?.debug?.stakeEvents;
        if (!Array.isArray(events)) throw new Error(`Record ${record.roundId} has no original stakeEvents debug payload.`);
        return events.map((event, index) => ({...event, index}));
    }
}

// The original math-sdk book lines carry these game-specific top-level fields in addition to
// Stake's required {id, events, payoutMultiplier}. POKIE exposes an optional extras projector for
// exactly this; the compact `state` trace is reconstructed from the RoundRecord's screen/wins/events.
class OriginalBookExtrasProjector {
    project(record) {
        const debug = record.steps?.[0]?.debug;
        if (debug === undefined || !Array.isArray(debug.stakeEvents)) return undefined;
        return {
            criteria: debug.criteria,
            baseGameWins: debug.baseGameWins,
            freeGameWins: debug.freeGameWins,
            state: buildFrontendStateFromRecord(record),
        };
    }
}

function* generateMode(mode, count) {
    const rng = makeRng(`slotgame1-pokie-${mode.name}-${count}`);
    const calculator = createCalculator();
    let written = 0;
    // Stake ids must be canonical decimal integers and the folder writer requires canonical
    // (code-point) ascending order; the helper aligns the run so numeric and lexical order agree
    // without leading zeros or a hand-picked offset.
    for (const id of canonicalSequentialOutcomeIds(count)) {
        const round = drawFullRound(rng, mode, calculator);
        yield {id, weight: 1, record: buildRoundRecordFor(round, mode, id, pokieVersion, CONFIG_HASH)};
        written++;
        if (written % 25_000 === 0) process.stderr.write(`  ${mode.name}: ${written}/${count}\n`);
    }
}

async function main() {
    if (REUSE_LIBRARY) {
        if (!fs.existsSync(path.join(LIBRARY, "index.json"))) throw new Error(`--reuse-library requested but ${LIBRARY}/index.json does not exist.`);
        fs.rmSync(STAKE, {recursive: true, force: true});
        console.log(`Reusing the existing outcome library at ${LIBRARY}; re-exporting only.`);
    } else {
        fs.rmSync(OUT, {recursive: true, force: true});
        fs.mkdirSync(OUT, {recursive: true});
        const started = Date.now();
        console.log(`Generating outcomes into ${LIBRARY}: ${Object.entries(COUNTS).map(([name, count]) => `${name}=${count.toLocaleString()}`).join(", ")}`);
        const writer = new OutcomeLibraryFolderWriter(pokieVersion);
        const modes = MODE_NAMES.map((name) => ({
            modeName: name,
            libraryId: `slotgame1-${name}-pokie-port-v1`,
            outcomes: generateMode(MODES[name], COUNTS[name]),
        }));
        const write = await writer.writeToDirectory(modes, LIBRARY, {indexModeOrder: MODE_NAMES, generatedBy: "slotgame1-stake-port example"});
        if (write.issues.some((issue) => issue.severity === "error")) {
            console.error(write.issues.filter((issue) => issue.severity === "error"));
            throw new Error("Outcome library folder write failed.");
        }
        console.log(`Library written in ${((Date.now() - started) / 1000).toFixed(1)}s: ${write.files.join(", ")}`);
        for (const mode of write.index.modes) {
            console.log(`  ${mode.modeName}: outcomes=${mode.outcomeCount} weight=${mode.totalWeight} rtp=${mode.analysis.rtp.toFixed(6)} hit=${mode.analysis.hitFrequency.toFixed(6)} max=${mode.analysis.maxWin}`);
        }
    }

    const exporter = new StakeEngineBundleStreamingExporter(pokieVersion, new OriginalEventsProjector());
    exporter.withBookLineExtrasProjector(new OriginalBookExtrasProjector());
    const exportStarted = Date.now();
    const result = await exporter.exportToDirectory(
        MODE_NAMES.map((name) => ({modeName: name, cost: MODES[name].cost, libraryDir: LIBRARY, libraryModeName: name})),
        STAKE,
    );
    const errors = result.issues.filter((issue) => issue.severity === "error");
    if (errors.length > 0) {
        console.error(errors);
        throw new Error("Stake Engine export failed.");
    }
    console.log(`Stake export written in ${((Date.now() - exportStarted) / 1000).toFixed(1)}s: ${result.files.join(", ")}`);
    console.log(JSON.stringify({out: OUT, counts: COUNTS, configHash: CONFIG_HASH, files: result.files}, null, 2));
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
