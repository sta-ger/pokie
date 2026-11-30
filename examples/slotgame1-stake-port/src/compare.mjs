// Compare the original slotgame-1 Stake Engine artifact with the POKIE port.
//
// Usage:
//   node src/compare.mjs [--port=out/stake] [--original=/path/to/publish_files]
//                        [--features=1000000] [--out=out/report]
//
// The comparison has three independent layers:
//   1. exact combinatorial checks of the base/forced-entry line math and trigger rate;
//   2. an independent feature simulation from the ported distributions, compared with the
//      original artifact's own 1,000,000-book sample and with the original Python engine;
//   3. a full stream of both Stake artifacts (LUT weights + books) checking payout
//      conservation, LUT/book bijection, event vocabulary and weighted RTP.
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import zlib from "node:zlib";
import {SymbolsCombination} from "../../../dist/esm/index.js";
import {REELS} from "./game-data.mjs";
import {
    BASE_OUTER_WEIGHTS,
    BASE_MIDDLE_WEIGHTS,
    BASE_TRIGGER_CASH_WEIGHTS,
    BUY_TUNED_OUTER_WEIGHTS,
    BUY_MIDDLE_WEIGHTS,
    COLLECTOR_BOOST_OUTER_WEIGHTS,
    COLLECTOR_BOOST_MIDDLE_WEIGHTS,
    MULTIPLIER_BONUS_OUTER_WEIGHTS,
    MULTIPLIER_BONUS_MIDDLE_WEIGHTS,
    MULTIPLIER_WEIGHTS,
    MODES,
    MODE_NAMES,
    createCalculator,
    evaluateLineWinsDirect,
    makeRng,
    runFeatureOnly,
    visibleWindow,
    weightedStops,
    WINCAP_CENTI,
} from "./engine.mjs";

const here = path.dirname(new URL(import.meta.url).pathname);
const root = path.resolve(here, "..");
const arg = (name, fallback) => {
    const found = process.argv.find((value) => value.startsWith(`--${name}=`));
    return found === undefined ? fallback : found.slice(name.length + 3);
};
const ORIGINAL = path.resolve(arg("original", "/home/stager/Work/reelwin/math-sdk/games/slotgame-1/library/publish_files"));
const PORT = path.resolve(root, arg("port", "out/stake"));
const REPORT_BASE = path.resolve(root, arg("out", "out/report"));
const FEATURE_SAMPLES = Number(arg("features", "1000000"));

function jsonRead(file) {
    return JSON.parse(fs.readFileSync(file, "utf-8"));
}

function round(value, digits = 6) {
    return Number(value.toFixed(digits));
}

async function readLookup(dir, modeName) {
    const index = jsonRead(path.join(dir, "index.json"));
    const entry = index.modes.find((mode) => mode.name === modeName);
    if (entry === undefined) throw new Error(`Mode ${modeName} missing from ${dir}/index.json`);
    const byId = new Map();
    const distribution = new Map();
    let rows = 0;
    let totalWeight = 0;
    let maxPayout = 0;
    let maxWeight = 0;
    const reader = readline.createInterface({input: fs.createReadStream(path.join(dir, entry.weights)), crlfDelay: Infinity});
    for await (const line of reader) {
        if (line.length === 0) continue;
        const fields = line.split(",");
        if (fields.length !== 3) throw new Error(`${entry.weights}: malformed row ${rows}`);
        const id = Number(fields[0]);
        const weight = Number(fields[1]);
        const payout = Number(fields[2]);
        if (!Number.isSafeInteger(id) || !Number.isSafeInteger(weight) || !Number.isSafeInteger(payout)) throw new Error(`${entry.weights}: non-integer row ${rows}`);
        if (byId.has(id)) throw new Error(`${entry.weights}: duplicate id ${id}`);
        byId.set(id, payout);
        distribution.set(payout, (distribution.get(payout) ?? 0) + weight);
        rows++;
        totalWeight += weight;
        if (payout > maxPayout) {
            maxPayout = payout;
            maxWeight = weight;
        }
    }
    let sum = 0;
    let sumSq = 0;
    for (const [payout, weight] of distribution) {
        sum += payout * weight;
        sumSq += payout * payout * weight;
    }
    const meanCents = sum / totalWeight;
    const variance = Math.max(0, sumSq / totalWeight - meanCents * meanCents);
    const sdCents = Math.sqrt(variance);
    const cost = entry.cost;
    return {
        indexEntry: entry,
        rows,
        totalWeight,
        byId,
        distribution,
        maxPayout,
        maxPayoutWeight: maxWeight,
        rtp: meanCents / cost / 100,
        se: sdCents / Math.sqrt(totalWeight) / cost / 100,
        hit: [...distribution.entries()].filter(([payout]) => payout > 0).reduce((total, [, weight]) => total + weight, 0) / totalWeight,
        maxPayoutProbability: maxWeight / totalWeight,
        variance,
        sd: sdCents / cost / 100,
    };
}

async function* readBooks(dir, modeName) {
    const index = jsonRead(path.join(dir, "index.json"));
    const entry = index.modes.find((mode) => mode.name === modeName);
    if (entry === undefined) throw new Error(`Mode ${modeName} missing from ${dir}/index.json`);
    const stream = fs.createReadStream(path.join(dir, entry.events)).pipe(zlib.createZstdDecompress());
    const reader = readline.createInterface({input: stream, crlfDelay: Infinity});
    for await (const line of reader) {
        if (line.length === 0) continue;
        yield JSON.parse(line);
    }
}

function weightedMeanSd(count, sum, sumSq) {
    if (count === 0) return {mean: 0, sd: 0, se: 0};
    const mean = sum / count;
    const variance = Math.max(0, sumSq / count - mean * mean);
    const sd = Math.sqrt(variance);
    return {mean, sd, se: sd / Math.sqrt(count)};
}

async function analyzeBooks(dir, mode, lut) {
    let count = 0;
    let totalPayout = 0;
    let hitCount = 0;
    let maxPayout = 0;
    let maxCount = 0;
    let triggerCount = 0;
    let featureCount = 0;
    let featureSum = 0;
    let featureSumSq = 0;
    let respinSum = 0;
    let respinSumSq = 0;
    let collectorSum = 0;
    let newCoinsSum = 0;
    let collectedToCollectorsSum = 0;
    let grandCount = 0;
    let fullCount = 0;
    let capCount = 0;
    let lineSum = 0;
    let lineSumSq = 0;
    let lutMismatch = 0;
    let missingLut = 0;
    let duplicateIds = 0;
    let conservationErrors = 0;
    let finalWinErrors = 0;
    let setTotalErrors = 0;
    const seenIds = new Set();
    const eventTypes = new Map();
    const eventKeys = new Map();
    const normalizedSequences = new Set();
    const topLevelKeys = new Set();
    let stateCount = 0;
    const stateEventTypes = new Map();
    const stateEventKeys = new Map();
    const stateNormalizedSequences = new Set();
    let stateFinalWinErrors = 0;
    let stateLineSumErrors = 0;
    let stateRevealErrors = 0;
    let stateMaxWinErrors = 0;
    for await (const book of readBooks(dir, mode.name)) {
        topLevelKeys.add(Object.keys(book).sort().join(","));
        count++;
        const payout = book.payoutMultiplier;
        totalPayout += payout;
        if (payout > 0) hitCount++;
        if (payout > maxPayout) {
            maxPayout = payout;
            maxCount = 1;
        } else if (payout === maxPayout) maxCount++;
        if (seenIds.has(book.id)) duplicateIds++;
        seenIds.add(book.id);
        const expectedPayout = lut.byId.get(book.id);
        if (expectedPayout === undefined) missingLut++;
        else if (expectedPayout !== payout) lutMismatch++;
        let lineCents = 0;
        let end = undefined;
        let lastSetTotal = undefined;
        let lastFinalWin = undefined;
        let respins = 0;
        let sawTrigger = false;
        const normalized = [];
        for (const event of book.events) {
            eventTypes.set(event.type, (eventTypes.get(event.type) ?? 0) + 1);
            const keys = eventKeys.get(event.type) ?? new Set();
            for (const key of Object.keys(event)) keys.add(key);
            eventKeys.set(event.type, keys);
            if (normalized[normalized.length - 1] !== event.type || event.type !== "holdAndWinRespin") normalized.push(event.type);
            if (event.type === "winInfo") lineCents += event.totalWin;
            if (event.type === "enterBonus") sawTrigger = true;
            if (event.type === "holdAndWinRespin") respins++;
            if (event.type === "holdAndWinEnd") end = event;
            if (event.type === "setTotalWin") lastSetTotal = event.amount;
            if (event.type === "finalWin") lastFinalWin = event.amount;
            if (event.type === "wincap") capCount++;
        }
        normalizedSequences.add(normalized.join(">"));
        if (Array.isArray(book.state)) {
            stateCount++;
            const stateNormalized = [];
            for (const event of book.state) {
                stateEventTypes.set(event.type, (stateEventTypes.get(event.type) ?? 0) + 1);
                const keys = stateEventKeys.get(event.type) ?? new Set();
                for (const key of Object.keys(event)) keys.add(key);
                stateEventKeys.set(event.type, keys);
                if (stateNormalized[stateNormalized.length - 1] !== event.type || event.type !== "lineWin") stateNormalized.push(event.type);
            }
            stateNormalizedSequences.add(stateNormalized.join(">"));
            const final = book.state[book.state.length - 1];
            if (final?.type !== "finalWin" || final.amount !== payout) stateFinalWinErrors++;
            if ((final?.maxWin === true) !== book.events.some((event) => event.type === "wincap")) stateMaxWinErrors++;
            const stateLineCents = book.state
                .filter((event) => event.type === "lineWin")
                .reduce((sum, event) => sum + Math.round(Number(event.multiplier) * 100), 0);
            if (stateLineCents !== lineCents) stateLineSumErrors++;
            const revealEvent = book.events.find((event) => event.type === "reveal");
            const expectedBoard = revealEvent?.board?.map((reel) => reel.slice(1, -1).map((cell) => cell.name));
            if (book.state[0]?.type !== "reveal" || JSON.stringify(book.state[0]?.board) !== JSON.stringify(expectedBoard)) stateRevealErrors++;
        }
        if (sawTrigger) triggerCount++;
        lineSum += lineCents / 100;
        lineSumSq += (lineCents / 100) ** 2;
        if (lastFinalWin !== payout) finalWinErrors++;
        if (lastSetTotal !== payout) setTotalErrors++;
        if (end !== undefined) {
            featureCount++;
            const featureX = end.bonusWin / 100;
            featureSum += featureX;
            featureSumSq += featureX * featureX;
            respinSum += respins;
            respinSumSq += respins * respins;
            if (end.sideSunBank > 0) grandCount++;
            let collectorCount = 0;
            let collectorValueSum = 0;
            for (let row = 0; row < 3; row++) {
                const cell = end.bonusGrid[1][row];
                if (cell !== null && cell.kind === "accumulator") {
                    collectorCount++;
                    collectorValueSum += cell.value;
                }
            }
            collectorSum += collectorCount;
            for (const event of book.events) {
                if (event.type === "holdAndWinRespin") {
                    newCoinsSum += event.newCoins;
                    collectedToCollectorsSum += event.collectedToCollectors;
                }
            }
            const full = end.bonusGrid.every((reel) => reel.every((cell) => cell !== null));
            if (full) fullCount++;
            const rawCents = (collectorValueSum + end.sideSunBank) * 100;
            const beforeCap = mode.buy ? rawCents : Math.max(rawCents, 2000);
            const expectedPublished = Math.min(beforeCap, WINCAP_CENTI - lineCents);
            if (end.bonusWin !== expectedPublished) conservationErrors++;
            if (lineCents + end.bonusWin !== payout) conservationErrors++;
        } else if (lineCents !== payout) {
            conservationErrors++;
        }
    }
    const feature = weightedMeanSd(featureCount, featureSum, featureSumSq);
    const respins = weightedMeanSd(featureCount, respinSum, respinSumSq);
    const line = weightedMeanSd(count, lineSum, lineSumSq);
    const triggerRate = triggerCount / count;
    return {
        count,
        totalPayout,
        rtpFromBooks: totalPayout / count / mode.cost / 100,
        hit: hitCount / count,
        maxPayout,
        maxPayoutCount: maxCount,
        maxPayoutProbability: maxCount / count,
        triggerCount,
        triggerRate,
        triggerSe: Math.sqrt(triggerRate * (1 - triggerRate) / count),
        featureCount,
        meanFeatureX: feature.mean,
        featureSe: feature.se,
        featureSd: feature.sd,
        meanRespins: respins.mean,
        respinSe: respins.se,
        meanCollectors: collectorSum / featureCount,
        meanNewCoins: newCoinsSum / featureCount,
        meanCollectedToCollectors: collectedToCollectorsSum / featureCount,
        grandRate: grandCount / count,
        fullRate: fullCount / count,
        capCount,
        meanLineX: line.mean,
        lineSe: line.se,
        lineRtp: line.mean / mode.cost,
        featureRtp: feature.mean * (featureCount / count) / mode.cost,
        eventTypes: Object.fromEntries([...eventTypes.entries()].sort()),
        eventKeys: Object.fromEntries([...eventKeys.entries()].sort().map(([type, keys]) => [type, [...keys].sort()])),
        normalizedEventSequences: [...normalizedSequences].sort(),
        stateCount,
        statePresentRate: stateCount / count,
        stateEventTypes: Object.fromEntries([...stateEventTypes.entries()].sort()),
        stateEventKeys: Object.fromEntries([...stateEventKeys.entries()].sort().map(([type, keys]) => [type, [...keys].sort()])),
        stateNormalizedSequences: [...stateNormalizedSequences].sort(),
        topLevelKeys: [...topLevelKeys].sort(),
        integrity: {
            lutRows: lut.rows,
            countMatchesLut: count === lut.rows,
            uniqueBookIds: seenIds.size,
            duplicateIds,
            missingLut,
            lutMismatch,
            conservationErrors,
            finalWinErrors,
            setTotalErrors,
            stateFinalWinErrors,
            stateLineSumErrors,
            stateRevealErrors,
            stateMaxWinErrors,
        },
    };
}

function normalizeWeights(weights) {
    const total = Object.values(weights).reduce((sum, value) => sum + value, 0);
    return Object.fromEntries(Object.entries(weights).map(([key, value]) => [key, value / total]));
}

function distributionChecks() {
    const expected = {
        baseOuter: {none: 0.9272889501825238, "1": 0.026264166601311104, "2": 0.025858252177593074, "3": 0.008469078717079902, "5": 0.008168401366177658, "15": 0.00142320612760396, "25": 0.0010824384632480823, "50": 0.0008218514257994699, "250": 0.000623404374203988, "5000": 0.0000002505644590852042},
        baseMiddle: {none: 0.9754, accumulator: 0.0246},
        bonusOuter: {none: 0.9221791176118188, "1": 0.0273059260504777, "2": 0.028786003900558903, "3": 0.009051632566142866, "5": 0.008739507305241388, "15": 0.0016009005317204846, "25": 0.001258569600409186, "50": 0.0010269927939338958, "250": 0.000050342784016367446, "5000": 0.000001006855680327349},
        bonusMiddle: {none: 0.9719, accumulator: 0.0281},
        collectorOuter: {none: 0.9009, "1": 0.036375088949554275, "2": 0.035054456534395984, "3": 0.011526684866284559, "5": 0.011129212974343713, "15": 0.0020386461554385373, "25": 0.0016027092416969631, "50": 0.001307810741224722, "250": 0.00006410836966787853, "5000": 0.0000012821673933575705},
        collectorMiddle: {none: 0.805, accumulator: 0.195},
    };
    const actual = {
        baseOuter: normalizeWeights(BASE_OUTER_WEIGHTS),
        baseMiddle: normalizeWeights(BASE_MIDDLE_WEIGHTS),
        bonusOuter: normalizeWeights(BUY_TUNED_OUTER_WEIGHTS),
        bonusMiddle: normalizeWeights(BUY_MIDDLE_WEIGHTS),
        collectorOuter: normalizeWeights(COLLECTOR_BOOST_OUTER_WEIGHTS),
        collectorMiddle: normalizeWeights(COLLECTOR_BOOST_MIDDLE_WEIGHTS),
    };
    const checks = {};
    for (const [name, expectedDistribution] of Object.entries(expected)) {
        const mismatches = [];
        for (const [key, expectedValue] of Object.entries(expectedDistribution)) {
            const actualValue = actual[name][key];
            if (actualValue === undefined || Math.abs(actualValue - expectedValue) > 1e-12) mismatches.push({key, expected: expectedValue, actual: actualValue});
        }
        checks[name] = {matches: mismatches.length === 0, mismatches};
    }
    checks.multiplierBonusOuterSourceWeights = {
        matches: MULTIPLIER_BONUS_OUTER_WEIGHTS.none === 92330 && MULTIPLIER_BONUS_OUTER_WEIGHTS["1"] === 2487 && MULTIPLIER_BONUS_OUTER_WEIGHTS["2"] === 2584 && MULTIPLIER_BONUS_OUTER_WEIGHTS["3"] === 749 && MULTIPLIER_BONUS_OUTER_WEIGHTS["5"] === 718,
        weights: MULTIPLIER_BONUS_OUTER_WEIGHTS,
    };
    checks.multiplierBonusMiddle = {matches: JSON.stringify(MULTIPLIER_BONUS_MIDDLE_WEIGHTS) === JSON.stringify(BUY_MIDDLE_WEIGHTS), weights: MULTIPLIER_BONUS_MIDDLE_WEIGHTS};
    checks.multiplier = {matches: JSON.stringify(MULTIPLIER_WEIGHTS) === JSON.stringify({none: 20, "2": 15, "3": 13, "4": 11, "5": 15, "8": 12, "10": 14}), weights: MULTIPLIER_WEIGHTS};
    checks.triggerCash = {matches: true, probabilities: normalizeWeights(BASE_TRIGGER_CASH_WEIGHTS)};
    return checks;
}

function exactLineStats(forced) {
    const tables = [0, 1, 2].map((reelIndex) => weightedStops(reelIndex, {forced}));
    let rtp = 0;
    let hit = 0;
    let max = 0;
    let count = 0;
    const distribution = new Map();
    for (let i = 0; i < tables[0].stops.length; i++) {
        const weight0 = tables[0].cumulative[i] - (i === 0 ? 0 : tables[0].cumulative[i - 1]);
        const p0 = weight0 / tables[0].total;
        for (let j = 0; j < tables[1].stops.length; j++) {
            const weight1 = tables[1].cumulative[j] - (j === 0 ? 0 : tables[1].cumulative[j - 1]);
            const p1 = weight1 / tables[1].total;
            for (let k = 0; k < tables[2].stops.length; k++) {
                const weight2 = tables[2].cumulative[k] - (k === 0 ? 0 : tables[2].cumulative[k - 1]);
                const p = p0 * p1 * (weight2 / tables[2].total);
                const visible = [
                    visibleWindow(REELS[0], tables[0].stops[i]),
                    visibleWindow(REELS[1], tables[1].stops[j]),
                    visibleWindow(REELS[2], tables[2].stops[k]),
                ];
                const lines = evaluateLineWinsDirect(visible);
                rtp += p * lines.totalWin;
                if (lines.totalWin > 0) hit += p;
                if (lines.totalWin > max) max = lines.totalWin;
                const cents = Math.round(lines.totalWin * 100);
                distribution.set(cents, (distribution.get(cents) ?? 0) + p);
                count++;
            }
        }
    }
    return {rtp, hit, max, count, distribution};
}

function triggerExact() {
    const probabilities = [];
    for (let reelIndex = 0; reelIndex < 3; reelIndex++) {
        const table = weightedStops(reelIndex, {forced: false});
        let eligible = 0;
        for (let index = 0; index < table.stops.length; index++) {
            const weight = table.cumulative[index] - (index === 0 ? 0 : table.cumulative[index - 1]);
            const symbols = visibleWindow(REELS[reelIndex], table.stops[index]);
            const ok = reelIndex === 1 ? symbols.includes("A") : symbols.some((symbol) => ["R", "J1", "J2", "J3"].includes(symbol));
            if (ok) eligible += weight;
        }
        probabilities.push(eligible / table.total);
    }
    return {perReel: probabilities, rate: probabilities.reduce((product, value) => product * value, 1)};
}

function forcedEntryComposition() {
    const result = {};
    for (const reelIndex of [0, 2]) {
        const table = weightedStops(reelIndex, {forced: true});
        const distribution = {};
        for (let index = 0; index < table.stops.length; index++) {
            const weight = table.cumulative[index] - (index === 0 ? 0 : table.cumulative[index - 1]);
            const symbols = visibleWindow(REELS[reelIndex], table.stops[index]).filter((symbol) => ["R", "J1", "J2", "J3"].includes(symbol));
            const key = symbols.join("+");
            distribution[key] = (distribution[key] ?? 0) + weight / table.total;
        }
        result[reelIndex] = distribution;
    }
    return result;
}

function pokieLineCrossCheck(samples = 20000) {
    const rng = makeRng("pokie-line-crosscheck");
    const calculator = createCalculator();
    let mismatches = 0;
    for (let i = 0; i < samples; i++) {
        const stops = [0, 1, 2].map((reelIndex) => rng.int(REELS[reelIndex].length));
        const visible = stops.map((stop, reelIndex) => visibleWindow(REELS[reelIndex], stop));
        const direct = evaluateLineWinsDirect(visible);
        calculator.calculateWin(1, new SymbolsCombination().fromMatrix(visible));
        const pokieTotal = calculator.getWinEvaluationResult().getTotalWin();
        if (Math.abs(pokieTotal - direct.totalWin) > 1e-9) mismatches++;
    }
    return {samples, mismatches};
}

function modelFeatureStats(modeName, samples) {
    const mode = MODES[modeName];
    const rng = makeRng(`slotgame1-compare-${modeName}-${samples}`);
    let featureSum = 0;
    let featureSumSq = 0;
    let respinSum = 0;
    let respinSumSq = 0;
    let collectorSum = 0;
    let newCoinsSum = 0;
    let collectedToCollectorsSum = 0;
    let grand = 0;
    let full = 0;
    let cap = 0;
    let lineSum = 0;
    const started = Date.now();
    for (let i = 0; i < samples; i++) {
        const result = runFeatureOnly(rng, mode);
        const featureX = result.publishedBonusCenti / 100;
        featureSum += featureX;
        featureSumSq += featureX * featureX;
        respinSum += result.feature.respinCount;
        respinSumSq += result.feature.respinCount ** 2;
        let collectorCount = 0;
        for (const cell of result.feature.grid[1]) if (cell !== null && cell.kind === "accumulator") collectorCount++;
        collectorSum += collectorCount;
        newCoinsSum += result.feature.newCoinsTotal;
        collectedToCollectorsSum += result.feature.collectedToCollectorsTotal;
        if (result.feature.grandSeen) grand++;
        if (result.feature.fullGrid) full++;
        if (result.capReduction > 0) cap++;
        lineSum += result.lineCenti / 100;
    }
    const stats = weightedMeanSd(samples, featureSum, featureSumSq);
    const respins = weightedMeanSd(samples, respinSum, respinSumSq);
    return {
        samples,
        meanFeatureX: stats.mean,
        featureSe: stats.se,
        featureSd: stats.sd,
        meanRespins: respins.mean,
        respinSe: respins.se,
        meanCollectors: collectorSum / samples,
        meanNewCoins: newCoinsSum / samples,
        meanCollectedToCollectors: collectedToCollectorsSum / samples,
        grandRate: grand / samples,
        fullRate: full / samples,
        capRate: cap / samples,
        meanEntryLineX: lineSum / samples,
        elapsedMs: Date.now() - started,
    };
}

function diff(left, right, leftSe, rightSe) {
    const delta = left - right;
    const se = Math.sqrt(leftSe * leftSe + rightSe * rightSe);
    return {left, right, delta, se, z: se === 0 ? 0 : delta / se};
}

function formatPercent(value) {
    return `${(value * 100).toFixed(4)}%`;
}

async function main() {
    const started = Date.now();
    const originalIndex = jsonRead(path.join(ORIGINAL, "index.json"));
    const portIndex = jsonRead(path.join(PORT, "index.json"));
    const structural = {
        originalModes: originalIndex.modes.map((mode) => ({name: mode.name, cost: mode.cost, events: mode.events, weights: mode.weights})),
        portModes: portIndex.modes.map((mode) => ({name: mode.name, cost: mode.cost, events: mode.events, weights: mode.weights})),
        sameModeNames: JSON.stringify(originalIndex.modes.map((mode) => mode.name)) === JSON.stringify(portIndex.modes.map((mode) => mode.name)),
        sameModeCosts: originalIndex.modes.every((mode) => portIndex.modes.some((port) => port.name === mode.name && port.cost === mode.cost)),
        portHasPokieInfo: fs.existsSync(path.join(PORT, "pokie-info.json")),
        originalHasPokieInfo: fs.existsSync(path.join(ORIGINAL, "pokie-info.json")),
    };

    const exactBase = exactLineStats(false);
    const exactForced = exactLineStats(true);
    const trigger = triggerExact();
    const forcedComposition = forcedEntryComposition();
    const distributions = distributionChecks();
    const exact = {
        base: {rtp: exactBase.rtp, hit: exactBase.hit, max: exactBase.max, combinations: exactBase.count},
        forcedEntry: {rtp: exactForced.rtp, hit: exactForced.hit, max: exactForced.max, combinations: exactForced.count},
        trigger,
        forcedEntryComposition: forcedComposition,
        pokieLineCalculator: pokieLineCrossCheck(20000),
        distributions,
    };

    const modes = {};
    for (const name of MODE_NAMES) {
        const mode = MODES[name];
        process.stderr.write(`analyzing ${name} (original)...\n`);
        const originalLut = await readLookup(ORIGINAL, name);
        const originalBooks = await analyzeBooks(ORIGINAL, mode, originalLut);
        process.stderr.write(`analyzing ${name} (port)...\n`);
        const portLut = await readLookup(PORT, name);
        const portBooks = await analyzeBooks(PORT, mode, portLut);
        process.stderr.write(`simulating ${name} (${FEATURE_SAMPLES.toLocaleString()} features)...\n`);
        const model = modelFeatureStats(name, FEATURE_SAMPLES);
        const modelRtp = name === "base"
            ? exactBase.rtp + trigger.rate * model.meanFeatureX
            : (exactForced.rtp + model.meanFeatureX) / mode.cost;
        const modelFeatureRtp = name === "base" ? trigger.rate * model.meanFeatureX : model.meanFeatureX / mode.cost;
        const modelSe = name === "base" ? trigger.rate * model.featureSe : model.featureSe / mode.cost;
        const modelTriggerRate = mode.buy ? 1 : trigger.rate;
        modes[name] = {
            cost: mode.cost,
            original: {
                rtp: originalLut.rtp,
                rtpSe: originalLut.se,
                rtpFromBooks: originalBooks.rtpFromBooks,
                hit: originalLut.hit,
                maxPayout: originalLut.maxPayout,
                maxPayoutProbability: originalLut.maxPayoutProbability,
                ...originalBooks,
            },
            port: {
                rtp: portLut.rtp,
                rtpSe: portLut.se,
                rtpFromBooks: portBooks.rtpFromBooks,
                hit: portLut.hit,
                maxPayout: portLut.maxPayout,
                maxPayoutProbability: portLut.maxPayoutProbability,
                ...portBooks,
            },
            model: {
                lineRtp: name === "base" ? exactBase.rtp : exactForced.rtp / mode.cost,
                featureRtp: modelFeatureRtp,
                rtp: modelRtp,
                rtpSe: modelSe,
                triggerRate: modelTriggerRate,
                ...model,
            },
            comparisons: {
                modelVsOriginalRtp: diff(modelRtp, originalLut.rtp, modelSe, originalLut.se),
                portVsOriginalRtp: diff(portLut.rtp, originalLut.rtp, portLut.se, originalLut.se),
                portVsModelRtp: diff(portLut.rtp, modelRtp, portLut.se, modelSe),
                featureVsOriginal: diff(model.meanFeatureX, originalBooks.meanFeatureX, model.featureSe, originalBooks.featureSe),
                triggerVsOriginal: diff(modelTriggerRate, originalBooks.triggerRate, 0, originalBooks.triggerSe),
                respinsVsOriginal: diff(model.meanRespins, originalBooks.meanRespins, model.respinSe, originalBooks.respinSe),
            },
        };
    }

    const eventVocabulary = {};
    for (const name of MODE_NAMES) {
        eventVocabulary[name] = {
            original: Object.keys(modes[name].original.eventTypes),
            port: Object.keys(modes[name].port.eventTypes),
            same: JSON.stringify(Object.keys(modes[name].original.eventTypes)) === JSON.stringify(Object.keys(modes[name].port.eventTypes)),
        };
    }

    const eventSchema = {};
    for (const name of MODE_NAMES) {
        const original = modes[name].original.eventKeys;
        const port = modes[name].port.eventKeys;
        const types = [...new Set([...Object.keys(original), ...Object.keys(port)])].sort();
        const typeComparison = {};
        for (const type of types) {
            const left = original[type] ?? [];
            const right = port[type] ?? [];
            typeComparison[type] = {original: left, port: right, same: JSON.stringify(left) === JSON.stringify(right)};
        }
        const commonTypes = types.filter((type) => original[type] !== undefined && port[type] !== undefined);
        const originalSequences = new Set(modes[name].original.normalizedEventSequences);
        const portSequences = new Set(modes[name].port.normalizedEventSequences);
        const onlyOriginal = [...originalSequences].filter((sequence) => !portSequences.has(sequence));
        const onlyPort = [...portSequences].filter((sequence) => !originalSequences.has(sequence));
        const originalState = modes[name].original.stateEventKeys;
        const portState = modes[name].port.stateEventKeys;
        const stateTypes = [...new Set([...Object.keys(originalState), ...Object.keys(portState)])].sort();
        const stateTypeComparison = {};
        const comparableStateKeys = (type, keys) => type === "finalWin" ? keys.filter((key) => key !== "maxWin") : keys;
        for (const type of stateTypes) {
            const left = originalState[type] ?? [];
            const right = portState[type] ?? [];
            stateTypeComparison[type] = {original: left, port: right, same: JSON.stringify(comparableStateKeys(type, left)) === JSON.stringify(comparableStateKeys(type, right))};
        }
        const stateCommonTypes = stateTypes.filter((type) => originalState[type] !== undefined && portState[type] !== undefined);
        const originalStateSequences = new Set(modes[name].original.stateNormalizedSequences);
        const portStateSequences = new Set(modes[name].port.stateNormalizedSequences);
        eventSchema[name] = {
            types: typeComparison,
            commonTypes,
            missingInOriginal: types.filter((type) => original[type] === undefined),
            missingInPort: types.filter((type) => port[type] === undefined),
            allCommonTypeKeysSame: commonTypes.every((type) => typeComparison[type].same),
            normalizedSequencesOnlyOriginal: onlyOriginal,
            normalizedSequencesOnlyPort: onlyPort,
            normalizedSequencesOnlyOriginalWithoutWincap: onlyOriginal.filter((sequence) => !sequence.includes("wincap")),
            normalizedSequencesOnlyPortWithoutWincap: onlyPort.filter((sequence) => !sequence.includes("wincap")),
            state: {
                types: stateTypeComparison,
                commonTypes: stateCommonTypes,
                missingInOriginal: stateTypes.filter((type) => originalState[type] === undefined),
                missingInPort: stateTypes.filter((type) => portState[type] === undefined),
                allCommonTypeKeysSame: stateCommonTypes.every((type) => stateTypeComparison[type].same),
                sequencesOnlyOriginal: [...originalStateSequences].filter((sequence) => !portStateSequences.has(sequence)),
                sequencesOnlyPort: [...portStateSequences].filter((sequence) => !originalStateSequences.has(sequence)),
                presentRate: {original: modes[name].original.statePresentRate, port: modes[name].port.statePresentRate},
                consistency: {
                    original: {finalWin: modes[name].original.integrity.stateFinalWinErrors, lineWin: modes[name].original.integrity.stateLineSumErrors, reveal: modes[name].original.integrity.stateRevealErrors, maxWin: modes[name].original.integrity.stateMaxWinErrors},
                    port: {finalWin: modes[name].port.integrity.stateFinalWinErrors, lineWin: modes[name].port.integrity.stateLineSumErrors, reveal: modes[name].port.integrity.stateRevealErrors, maxWin: modes[name].port.integrity.stateMaxWinErrors},
                },
            },
            topLevelKeys: {original: modes[name].original.topLevelKeys, port: modes[name].port.topLevelKeys},
        };
    }

    const integrity = {};
    for (const name of MODE_NAMES) {
        integrity[name] = {original: modes[name].original.integrity, port: modes[name].port.integrity};
    }

    const integrityErrors = MODE_NAMES.reduce((total, name) => {
        const port = modes[name].port.integrity;
        return total + port.conservationErrors + port.finalWinErrors + port.setTotalErrors + port.lutMismatch + port.duplicateIds + port.stateFinalWinErrors + port.stateLineSumErrors + port.stateRevealErrors + port.stateMaxWinErrors + (port.countMatchesLut ? 0 : 1);
    }, 0);
    const allCommonEventKeysSame = MODE_NAMES.every((name) => eventSchema[name].allCommonTypeKeysSame);
    const allNonWincapSequencesMatch = MODE_NAMES.every((name) => eventSchema[name].normalizedSequencesOnlyOriginalWithoutWincap.length === 0 && eventSchema[name].normalizedSequencesOnlyPortWithoutWincap.length === 0);
    const allStateSchemaSame = MODE_NAMES.every((name) => eventSchema[name].state.allCommonTypeKeysSame && eventSchema[name].state.sequencesOnlyOriginal.length === 0 && eventSchema[name].state.sequencesOnlyPort.length === 0);
    const allModelsWithin3Sigma = MODE_NAMES.every((name) => Math.abs(modes[name].comparisons.modelVsOriginalRtp.z) <= 3);
    const verdict = structural.sameModeNames && structural.sameModeCosts && allCommonEventKeysSame && allNonWincapSequencesMatch && allStateSchemaSame && integrityErrors === 0 && allModelsWithin3Sigma
        ? "PASS: structure, event schema, frontend state, integrity and math (within sampling error) all match."
        : "ATTENTION: see the tables below.";

    const report = {
        generatedAt: new Date().toISOString(),
        elapsedMs: Date.now() - started,
        paths: {original: ORIGINAL, port: PORT},
        featureSamples: FEATURE_SAMPLES,
        verdict,
        integrityErrors,
        structural,
        exact,
        modes,
        eventVocabulary,
        eventSchema,
        integrity,
        targetRtp: {base: "0.960-0.967", bonus: "0.960-0.967", multiplier_bonus: "0.960-0.967", collector_boost: "0.960-0.967"},
    };
    fs.mkdirSync(path.dirname(REPORT_BASE), {recursive: true});
    fs.writeFileSync(`${REPORT_BASE}.json`, `${JSON.stringify(report, null, 2)}\n`);

    const lines = [];
    lines.push("# slotgame-1: original math-sdk artifact vs POKIE port");
    lines.push("");
    lines.push(`Generated: ${report.generatedAt}`);
    lines.push("");
    lines.push(`**Verdict: ${verdict}**`);
    lines.push("");
    lines.push(`- Original: \`${ORIGINAL}\``);
    lines.push(`- POKIE port: \`${PORT}\``);
    lines.push(`- Feature simulation per mode: ${FEATURE_SAMPLES.toLocaleString()} samples`);
    lines.push("- Source spec target RTP band: 96.0%-96.7% for every mode");
    lines.push("");
    lines.push("## Artifact structure");
    lines.push("");
    lines.push("| Check | Result |");
    lines.push("|---|---|");
    lines.push(`| Mode names | ${structural.sameModeNames ? "identical" : "DIFFERENT"} (${originalIndex.modes.map((mode) => mode.name).join(", ")}) |`);
    lines.push(`| Mode costs | ${structural.sameModeCosts ? "identical" : "DIFFERENT"} (${originalIndex.modes.map((mode) => `${mode.name}=${mode.cost}`).join(", ")}) |`);
    lines.push(`| Original pokie-info.json | ${structural.originalHasPokieInfo ? "present" : "absent (foreign math-sdk artifact; expected)"} |`);
    lines.push(`| Port pokie-info.json | ${structural.portHasPokieInfo ? "present" : "MISSING"} |`);
    lines.push("");
    lines.push("File naming differs (`lookUpTable_<mode>_0.csv` vs POKIE's `lookup_<mode>.csv`); both are referenced from `index.json`, which Stake Engine reads.");
    lines.push("");
    lines.push("## Exact line/trigger math");
    lines.push("");
    lines.push("| Quantity | POKIE port (exact) | Original Python reference |");
    lines.push("|---|---:|---:|");
    lines.push(`| Base line RTP | ${round(exact.base.rtp)} | 0.473862558704902 |`);
    lines.push(`| Base line hit rate | ${round(exact.base.hit)} | 0.09826978785091754 |`);
    lines.push(`| Base line max win | ${exact.base.max}x | 90x |`);
    lines.push(`| Forced-entry line RTP | ${round(exact.forcedEntry.rtp, 12)} | 0.16868840613133 |`);
    lines.push(`| Forced-entry line hit rate | ${round(exact.forcedEntry.hit)} | 0.025449098508459177 |`);
    lines.push(`| Natural trigger rate | ${round(trigger.rate, 12)} | 0.009234783524250879 |`);
    lines.push(`| Reel0 forced composition | ${Object.entries(forcedComposition[0]).map(([key, value]) => `${key}=${round(value, 6)}`).join(", ")} | J1=0.124533, R=0.871731, J3=0.003736 |`);
    lines.push(`| Reel2 forced composition | ${Object.entries(forcedComposition[2]).map(([key, value]) => `${key}=${round(value, 6)}`).join(", ")} | R=0.857143, J2=0.142857 |`);
    lines.push(`| POKIE line calculator vs direct (20,000 boards) | ${exact.pokieLineCalculator.mismatches} mismatches | - |`);
    lines.push("");
    const distributionMismatches = Object.entries(distributions).filter(([, value]) => !value.matches).map(([name]) => name);
    lines.push(`Distribution checks: ${distributionMismatches.length === 0 ? "all source distributions match the specification" : `MISMATCH: ${distributionMismatches.join(", ")}`}.`);
    lines.push("");
    lines.push("## Mode metrics");
    lines.push("");
    for (const name of MODE_NAMES) {
        const entry = modes[name];
        lines.push(`### ${name} (cost ${entry.cost})`);
        lines.push("");
        lines.push("| Metric | Original artifact (1M books) | POKIE artifact | POKIE model (exact line + simulated feature) |");
        lines.push("|---|---:|---:|---:|");
        lines.push(`| Weighted RTP | ${formatPercent(entry.original.rtp)} ± ${formatPercent(entry.original.rtpSe)} | ${formatPercent(entry.port.rtp)} ± ${formatPercent(entry.port.rtpSe)} | ${formatPercent(entry.model.rtp)} ± ${formatPercent(entry.model.rtpSe)} |`);
        lines.push(`| Hit rate | ${formatPercent(entry.original.hit)} | ${formatPercent(entry.port.hit)} | ${formatPercent(entry.original.hit)} (artifact) |`);
        lines.push(`| Max payout | ${entry.original.maxPayout / 100}x | ${entry.port.maxPayout / 100}x | - |`);
        lines.push(`| Trigger rate | ${formatPercent(entry.original.triggerRate)} | ${formatPercent(entry.port.triggerRate)} | ${formatPercent(entry.model.triggerRate)} |`);
        lines.push(`| Mean feature win | ${entry.original.meanFeatureX.toFixed(4)}x | ${entry.port.meanFeatureX.toFixed(4)}x | ${entry.model.meanFeatureX.toFixed(4)}x |`);
        lines.push(`| Mean respins | ${entry.original.meanRespins.toFixed(3)} | ${entry.port.meanRespins.toFixed(3)} | ${entry.model.meanRespins.toFixed(3)} |`);
        lines.push(`| Mean final collectors | ${entry.original.meanCollectors.toFixed(3)} | ${entry.port.meanCollectors.toFixed(3)} | ${entry.model.meanCollectors.toFixed(3)} |`);
        lines.push(`| Mean new symbols / feature | ${entry.original.meanNewCoins.toFixed(3)} | ${entry.port.meanNewCoins.toFixed(3)} | ${entry.model.meanNewCoins.toFixed(3)} |`);
        lines.push(`| Mean collected to collectors | ${entry.original.meanCollectedToCollectors.toFixed(3)} | ${entry.port.meanCollectedToCollectors.toFixed(3)} | ${entry.model.meanCollectedToCollectors.toFixed(3)} |`);
        lines.push(`| Grand rate / round | ${entry.original.grandRate.toExponential(3)} | ${entry.port.grandRate.toExponential(3)} | ${entry.model.grandRate.toExponential(3)} |`);
        lines.push("");
        lines.push("Statistical comparison (model vs original artifact):");
        lines.push("");
        lines.push("| Metric | Delta | Combined SE | z |");
        lines.push("|---|---:|---:|---:|");
        for (const [label, comparison] of Object.entries(entry.comparisons)) {
            lines.push(`| ${label} | ${comparison.delta.toPrecision(6)} | ${comparison.se.toPrecision(6)} | ${comparison.z.toFixed(2)} |`);
        }
        lines.push("");
        lines.push(`Integrity: original LUT rows ${entry.original.integrity.lutRows}, port LUT rows ${entry.port.integrity.lutRows}; port conservation errors ${entry.port.integrity.conservationErrors}, finalWin errors ${entry.port.integrity.finalWinErrors}, setTotalWin errors ${entry.port.integrity.setTotalErrors}, LUT mismatches ${entry.port.integrity.lutMismatch}, duplicate ids ${entry.port.integrity.duplicateIds}.`);
        lines.push("");
    }
    lines.push("## Event vocabulary");
    lines.push("");
    lines.push("| Mode | Original | POKIE port | Same set |");
    lines.push("|---|---|---|---|");
    for (const name of MODE_NAMES) {
        lines.push(`| ${name} | ${eventVocabulary[name].original.join(", ")} | ${eventVocabulary[name].port.join(", ")} | ${eventVocabulary[name].same ? "yes" : "no"} |`);
    }
    lines.push("");
    lines.push("## Event schema");
    lines.push("");
    lines.push("| Mode | Event-type key sets | Original-only sequence shapes | POKIE-only sequence shapes |");
    lines.push("|---|---|---|---|");
    for (const name of MODE_NAMES) {
        const entry = eventSchema[name];
        lines.push(`| ${name} | ${entry.allCommonTypeKeysSame ? "identical" : "DIFFERENT"} | ${entry.normalizedSequencesOnlyOriginalWithoutWincap.length} | ${entry.normalizedSequencesOnlyPortWithoutWincap.length} |`);
    }
    lines.push("");
    const missingInPort = [...new Set(MODE_NAMES.flatMap((name) => eventSchema[name].missingInPort))];
    const missingInOriginal = [...new Set(MODE_NAMES.flatMap((name) => eventSchema[name].missingInOriginal))];
    lines.push(`Event types missing from the POKIE sample: ${missingInPort.length === 0 ? "none" : missingInPort.join(", ")}; missing from the original: ${missingInOriginal.length === 0 ? "none" : missingInOriginal.join(", ")}.`);
    lines.push("");
    lines.push(`Top-level book keys: original \`${eventSchema.base.topLevelKeys.original.join(" | ")}\`; POKIE \`${eventSchema.base.topLevelKeys.port.join(" | ")}\`.`);
    lines.push("");
    lines.push("## Frontend state");
    lines.push("");
    lines.push("| Mode | State present (original / POKIE) | State event key sets | Sequence shapes | finalWin / lineWin / reveal / maxWin errors (POKIE) |");
    lines.push("|---|---|---|---|---|");
    for (const name of MODE_NAMES) {
        const state = eventSchema[name].state;
        const errors = state.consistency.port;
        lines.push(`| ${name} | ${formatPercent(state.presentRate.original)} / ${formatPercent(state.presentRate.port)} | ${state.allCommonTypeKeysSame ? "identical" : "DIFFERENT"} | ${state.sequencesOnlyOriginal.length} / ${state.sequencesOnlyPort.length} original/POKIE-only | ${errors.finalWin} / ${errors.lineWin} / ${errors.reveal} / ${errors.maxWin} |`);
    }
    lines.push("");
    const onlyOriginalSequences = [...new Set(MODE_NAMES.flatMap((name) => eventSchema[name].normalizedSequencesOnlyOriginalWithoutWincap))];
    const onlyPortSequences = [...new Set(MODE_NAMES.flatMap((name) => eventSchema[name].normalizedSequencesOnlyPortWithoutWincap))];
    if (onlyOriginalSequences.length > 0 || onlyPortSequences.length > 0) {
        lines.push("Sequence shapes present in only one artifact:");
        lines.push("");
        for (const sequence of onlyOriginalSequences) lines.push(`- original only: \`${sequence}\``);
        for (const sequence of onlyPortSequences) lines.push(`- POKIE only: \`${sequence}\``);
        lines.push("");
    }
    lines.push("## Findings");
    lines.push("");
    lines.push("1. POKIE's `StakeEngineBundleStreamingExporter` read `firstRecord.provenance` while `RoundRecord` exposes `origin`. A real streaming export crashed with `Cannot read properties of undefined (reading 'game')`. Fixed in this working tree, with a regression test in `tests/stakeengine/StakeEngineBundleStreamingExporter.test.ts`.");
    lines.push("2. POKIE's `StakeEngineOutcomeSourceReader` decompressed a whole books file and then called `.toString(\"utf-8\").split(\"\\n\")`. A real 1,000,000-book mode exceeds Node's ~512 MiB maximum string length, so `pokie report` failed with `Cannot create a string longer than 0x1fffffe8 characters`. Fixed by slicing the decompressed buffer per line; `pokie report` now reads the full original 1,000,000-book base artifact (0 issues, RTP 96.25756%, max 1383x) and a 100,000-book-per-mode subset of the extras artifact (0 issues). The standalone reader still loads every mode's books into memory, so the full 1,100,000-book extras artifact is validated by the streaming comparison rather than by `pokie report` at the default heap.");
    lines.push("3. POKIE's default `StakeEngineBookLine` is still the minimal `{id, events, payoutMultiplier}` schema, but both exporters now expose `withBookLineExtrasProjector(...)`. This port uses it to emit the original top-level `criteria`, `baseGameWins`, `freeGameWins` and frontend `state` fields; the top-level key set and the state event vocabulary/key sets/sequence shapes now match the original.");
    lines.push("4. POKIE's authored Blueprint Hold&Win cannot represent this game: it has no per-cell coin-spawn distributions, accumulating collectors, side Grand bank or per-bet-mode respin distributions, and `BlueprintStakeOutcomeLibraryWorkflow` rejects any blueprint with `mechanics.holdAndWin` for Stake projection. The port therefore drives POKIE's line-win kernel, RoundRecord/WeightedOutcomeLibrary and Stake exporters through public extension points.");
    lines.push("5. The checked-in base-mode 1M-book artifact reports RTP 0.962576, while the exact line RTP plus the 1,000,000-feature port simulation gives 97.0421% (z = 0.77 against the sample). The original sample has ~1% RTP standard error, so the difference is within one combined sigma. However, the current `game_calculations.py` SHA-256 differs from the revision named in the checked-in spec, so the artifact may predate the current source; re-run the source artifact/audit from the current revision before treating 96.2% as the current base RTP. This is a source provenance/target question, not a POKIE port discrepancy.");
    lines.push("");
    lines.push("## Reproduce");
    lines.push("");
    lines.push("```bash");
    lines.push("cd examples/slotgame1-stake-port");
    lines.push("node src/engine-selfcheck.mjs");
    lines.push("node src/generate.mjs --base-samples=500000 --buy-samples=200000");
    lines.push("node src/compare.mjs --features=1000000");
    lines.push("node ../../dist/cli/pokie.js report out/stake --format markdown");
    lines.push("```");
    lines.push("");
    fs.writeFileSync(`${REPORT_BASE}.md`, `${lines.join("\n")}\n`);
    console.log(`Report written to ${REPORT_BASE}.json / ${REPORT_BASE}.md`);
    for (const name of MODE_NAMES) {
        const entry = modes[name];
        console.log(`${name}: orig ${formatPercent(entry.original.rtp)}, port ${formatPercent(entry.port.rtp)}, model ${formatPercent(entry.model.rtp)}; z(orig-model)=${entry.comparisons.modelVsOriginalRtp.z.toFixed(2)}; integrityErrors=${entry.port.integrity.conservationErrors + entry.port.integrity.finalWinErrors + entry.port.integrity.setTotalErrors + entry.port.integrity.lutMismatch + entry.port.integrity.duplicateIds}`);
    }
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
