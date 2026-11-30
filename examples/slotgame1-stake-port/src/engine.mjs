// Faithful JavaScript port of reelwin/math-sdk games/slotgame-1 (Lightning Cash 3x3).
//
// The base-game line kernel is POKIE's own VideoSlotConfig/VideoSlotWinCalculator (same paytable,
// 5 literal lines, no wild substitution). The Hold&Win feature is implemented here because POKIE's
// built-in Lock & Spin is a reel-respin/lock mechanic: it has no per-cell coin-spawn distributions,
// no accumulating collectors, no side Grand bank and no per-bet-mode feature distributions. The
// resulting rounds are still POKIE RoundRecord/WeightedOutcomeLibrary values and are exported with
// POKIE's StakeEngineExporter.
import {
    CustomLinesDefinitions,
    LeftToRightLinesPatterns,
    Paytable,
    SeededRandomNumberGenerator,
    SymbolsCombination,
    SymbolsSequence,
    ValueWinComponent,
    VideoSlotConfig,
    VideoSlotWinCalculator,
    WinEvaluationResult,
    WinningValue,
    buildRoundRecord,
} from "../../../dist/esm/index.js";
import {PAYLINES, PAYTABLE, REELS, SYMBOLS} from "./game-data.mjs";

export const GAME = {id: "slotgame-1", name: "Lightning Cash 3x3", version: "1.0.0"};
export const WINCAP_X = 5150;
export const WINCAP_CENTI = 515000;
export const NATURAL_BONUS_FLOOR_X = 20;
export const JACKPOT_NAME_BY_SYMBOL = {J1: "mini", J2: "minor", J3: "major"};
export const JACKPOT_NAME_BY_VALUE = {25: "mini", 50: "minor", 250: "major", 5000: "grand"};
export const OUTER_TRIGGER_SYMBOLS = ["R", "J1", "J2", "J3"];
export const OUTER_REELS = [0, 2];
export const MIDDLE_REEL = 1;

export const BASE_TRIGGER_CASH_WEIGHTS = {1: 2840.47924384915, 2: 2837.038092523986, 3: 925.2873563218391, 5: 925.2873563218391, 15: 168.23406478578895};

export const BASE_OUTER_WEIGHTS = {none: 92520, 1: 2620.5, 2: 2580, 3: 845, 5: 815, 15: 142, 25: 108, 50: 82, 250: 62.2, 5000: 0.025};
export const BASE_MIDDLE_WEIGHTS = {none: 97540, accumulator: 2460};
export const BUY_OUTER_WEIGHTS = {none: 91590, 1: 2837, 2: 2734, 3: 899, 5: 868, 15: 159, 25: 125, 50: 102, 250: 5, 5000: 0.1};
export const BUY_MIDDLE_WEIGHTS = {none: 97190, accumulator: 2810};
export const BUY_TUNED_OUTER_WEIGHTS = {...BUY_OUTER_WEIGHTS, 1: 2712, 2: 2859};
export const MULTIPLIER_BONUS_OUTER_WEIGHTS = {...BUY_OUTER_WEIGHTS, none: 92330, 1: 2487, 2: 2584, 3: 749, 5: 718};
export const MULTIPLIER_BONUS_MIDDLE_WEIGHTS = {...BUY_MIDDLE_WEIGHTS};
export const MULTIPLIER_WEIGHTS = {none: 20, 2: 15, 3: 13, 4: 11, 5: 15, 8: 12, 10: 14};

function scaleNonEmpty(weights, noneWeight) {
    let nonEmptyTotal = 0;
    for (const [key, value] of Object.entries(weights)) if (key !== "none") nonEmptyTotal += value;
    const scale = (100000 - noneWeight) / nonEmptyTotal;
    const scaled = {none: noneWeight};
    for (const [key, value] of Object.entries(weights)) if (key !== "none") scaled[key] = value * scale;
    return scaled;
}
export const COLLECTOR_BOOST_OUTER_WEIGHTS = scaleNonEmpty(BUY_OUTER_WEIGHTS, 90090);
export const COLLECTOR_BOOST_MIDDLE_WEIGHTS = {none: 80500, accumulator: 19500};

export const MODES = {
    base: {name: "base", cost: 1, criteria: "basegame", buy: false, outerWeights: BASE_OUTER_WEIGHTS, middleWeights: BASE_MIDDLE_WEIGHTS, multiplierWeights: undefined},
    bonus: {name: "bonus", cost: 40, criteria: "buybonus", buy: true, outerWeights: BUY_TUNED_OUTER_WEIGHTS, middleWeights: BUY_MIDDLE_WEIGHTS, multiplierWeights: undefined},
    multiplier_bonus: {name: "multiplier_bonus", cost: 70, criteria: "multiplier_bonus", buy: true, outerWeights: MULTIPLIER_BONUS_OUTER_WEIGHTS, middleWeights: MULTIPLIER_BONUS_MIDDLE_WEIGHTS, multiplierWeights: MULTIPLIER_WEIGHTS},
    collector_boost: {name: "collector_boost", cost: 100, criteria: "collector_boost", buy: true, outerWeights: COLLECTOR_BOOST_OUTER_WEIGHTS, middleWeights: COLLECTOR_BOOST_MIDDLE_WEIGHTS, multiplierWeights: undefined},
};
export const MODE_NAMES = Object.keys(MODES);

export const NATURAL_MAJOR_WINDOW_WEIGHT = 0.178;
export const NATURAL_TRIGGER_WINDOW_WEIGHT = 0.84;
export const FORCED_MAJOR_WINDOW_WEIGHT = 0.03;

function toDistribution(weights) {
    const entries = [];
    let cumulative = 0;
    for (const [key, weight] of Object.entries(weights)) {
        if (!(weight > 0)) continue;
        cumulative += weight;
        entries.push({value: key === "none" ? null : key === "accumulator" ? "accumulator" : Number(key), cumulative});
    }
    return {entries, total: cumulative};
}

function toCashDistribution(weights) {
    return toDistribution(weights);
}

export class Rng {
    constructor(seed) {
        this.core = new SeededRandomNumberGenerator(seed);
    }
    u32() {
        return this.core.getRandomInt(0, 0x100000000);
    }
    float() {
        return this.u32() / 0x100000000;
    }
    pick(distribution) {
        const x = this.float() * distribution.total;
        const entries = distribution.entries;
        let lo = 0;
        let hi = entries.length - 1;
        while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (entries[mid].cumulative <= x) lo = mid + 1;
            else hi = mid;
        }
        return entries[lo].value;
    }
    int(maxExclusive) {
        return this.core.getRandomInt(0, maxExclusive);
    }
}

const DISTRIBUTIONS = {
    baseOuter: toCashDistribution(BASE_OUTER_WEIGHTS),
    baseMiddle: toDistribution(BASE_MIDDLE_WEIGHTS),
    bonusOuter: toCashDistribution(BUY_TUNED_OUTER_WEIGHTS),
    bonusMiddle: toDistribution(BUY_MIDDLE_WEIGHTS),
    multiplierBonusOuter: toCashDistribution(MULTIPLIER_BONUS_OUTER_WEIGHTS),
    multiplierBonusMiddle: toDistribution(MULTIPLIER_BONUS_MIDDLE_WEIGHTS),
    collectorBoostOuter: toCashDistribution(COLLECTOR_BOOST_OUTER_WEIGHTS),
    collectorBoostMiddle: toDistribution(COLLECTOR_BOOST_MIDDLE_WEIGHTS),
    multiplier: toDistribution(MULTIPLIER_WEIGHTS),
    baseTriggerCash: toDistribution(BASE_TRIGGER_CASH_WEIGHTS),
};
export {DISTRIBUTIONS};

function modeDistributions(mode) {
    switch (mode.name) {
        case "base": return {outer: DISTRIBUTIONS.baseOuter, middle: DISTRIBUTIONS.baseMiddle};
        case "bonus": return {outer: DISTRIBUTIONS.bonusOuter, middle: DISTRIBUTIONS.bonusMiddle};
        case "multiplier_bonus": return {outer: DISTRIBUTIONS.multiplierBonusOuter, middle: DISTRIBUTIONS.multiplierBonusMiddle};
        case "collector_boost": return {outer: DISTRIBUTIONS.collectorBoostOuter, middle: DISTRIBUTIONS.collectorBoostMiddle};
        default: throw new Error(`Unknown mode ${mode.name}`);
    }
}

export function createWinCalculator() {
    const config = new VideoSlotConfig();
    config.setReelsNumber(3);
    config.setReelsSymbolsNumber(3);
    config.setAvailableSymbols(SYMBOLS);
    config.setWildSymbols([]);
    config.setScatterSymbols([]);
    const paytable = Paytable.explicit([1], SYMBOLS, []);
    for (const [symbol, multiplier] of Object.entries(PAYTABLE)) paytable.setPayoutForSymbol(symbol, 3, multiplier);
    config.setPaytable(paytable);
    config.setLinesDefinitions(new CustomLinesDefinitions().fromMap(Object.fromEntries(PAYLINES.map((line) => [line.id, line.rows]))));
    config.setLinesPatterns(new LeftToRightLinesPatterns(3));
    config.setSymbolsSequences(REELS.map((strip) => new SymbolsSequence().fromArray(strip)));
    return new VideoSlotWinCalculator(config);
}

function visibleWindow(strip, stop, rows = 3) {
    const window = [];
    for (let row = 0; row < rows; row++) window.push(strip[(stop + row) % strip.length]);
    return window;
}

function isTriggerEligible(reelIndex, symbols) {
    if (reelIndex === MIDDLE_REEL) return symbols.includes("A");
    return symbols.some((symbol) => OUTER_TRIGGER_SYMBOLS.includes(symbol));
}

const STOP_CACHE = new Map();
function weightedStops(reelIndex, {forced, triggerOnly = false}) {
    const key = `${forced ? "forced" : "natural"}:${triggerOnly ? "eligible" : "all"}:${reelIndex}`;
    const cached = STOP_CACHE.get(key);
    if (cached) return cached;
    const strip = REELS[reelIndex];
    const stops = [];
    const weights = [];
    let total = 0;
    for (let stop = 0; stop < strip.length; stop++) {
        const window = visibleWindow(strip, stop);
        const eligible = isTriggerEligible(reelIndex, window);
        if ((forced || triggerOnly) && !eligible) continue;
        let weight = window.includes("J3") ? (forced ? FORCED_MAJOR_WINDOW_WEIGHT : NATURAL_MAJOR_WINDOW_WEIGHT) : 1;
        if (!forced && eligible) weight *= NATURAL_TRIGGER_WINDOW_WEIGHT;
        stops.push(stop);
        total += weight;
        weights.push(total);
    }
    const result = {stops, cumulative: weights, total};
    STOP_CACHE.set(key, result);
    return result;
}

export {weightedStops, visibleWindow, isTriggerEligible};

function pickStop(rng, reelIndex, {forced, triggerOnly = false}) {
    const table = weightedStops(reelIndex, {forced, triggerOnly});
    const x = rng.float() * table.total;
    let lo = 0;
    let hi = table.stops.length - 1;
    while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (table.cumulative[mid] <= x) lo = mid + 1;
        else hi = mid;
    }
    return table.stops[lo];
}

export function drawStops(rng, mode) {
    const forced = mode.buy;
    return [0, 1, 2].map((reelIndex) => pickStop(rng, reelIndex, {forced}));
}

export function drawConditionalNaturalStop(rng, reelIndex) {
    return pickStop(rng, reelIndex, {forced: false, triggerOnly: true});
}

export function buildBoard(stops) {
    const visible = [];
    const top = [];
    const bottom = [];
    const reveal = [];
    for (let reelIndex = 0; reelIndex < 3; reelIndex++) {
        const strip = REELS[reelIndex];
        const stop = stops[reelIndex];
        const window = visibleWindow(strip, stop);
        visible.push(window);
        const topSymbol = strip[(stop - 1 + strip.length) % strip.length];
        const bottomSymbol = strip[(stop + 3) % strip.length];
        top.push(topSymbol);
        bottom.push(bottomSymbol);
        reveal.push([topSymbol, ...window, bottomSymbol]);
    }
    const special = (name) => {
        if (name === "R") return {name, scatter: true};
        if (name === "A") return {name, collector: true};
        if (name === "J1" || name === "J2" || name === "J3") return {name, jackpot: true};
        return {name};
    };
    const revealBoard = reveal.map((reel) => reel.map(special));
    return {stops: [...stops], visible, top, bottom, revealBoard};
}

function drawBaseCashValue(rng) {
    return rng.pick(DISTRIBUTIONS.baseTriggerCash);
}

export function assignTriggerValues(rng, visible) {
    const landings = [];
    const values = new Map();
    for (let reelIndex = 0; reelIndex < 3; reelIndex++) {
        for (let row = 0; row < 3; row++) {
            const symbol = visible[reelIndex][row];
            if (OUTER_REELS.includes(reelIndex) && OUTER_TRIGGER_SYMBOLS.includes(symbol)) {
                const value = symbol === "R" ? drawBaseCashValue(rng) : symbol === "J1" ? 25 : symbol === "J2" ? 50 : 250;
                values.set(`${reelIndex}:${row}`, value);
                const jackpot = JACKPOT_NAME_BY_SYMBOL[symbol];
                landings.push(jackpot === undefined
                    ? {pos: [reelIndex, row], kind: "cash", value}
                    : {pos: [reelIndex, row], kind: "jackpot", jackpot, value});
            } else if (reelIndex === MIDDLE_REEL && symbol === "A") {
                values.set(`${reelIndex}:${row}`, 0);
                landings.push({pos: [reelIndex, row], kind: "accumulator", value: 0});
            }
        }
    }
    return {landings, values};
}

export function hasTrigger(visible) {
    const outer0 = visible[0].some((symbol) => OUTER_TRIGGER_SYMBOLS.includes(symbol));
    const outer2 = visible[2].some((symbol) => OUTER_TRIGGER_SYMBOLS.includes(symbol));
    const middle = visible[1].includes("A");
    return outer0 && middle && outer2;
}

export function triggerPositions(visible) {
    const positions = [];
    for (let reelIndex = 0; reelIndex < 3; reelIndex++) {
        for (let row = 0; row < 3; row++) {
            const symbol = visible[reelIndex][row];
            if (OUTER_REELS.includes(reelIndex) && OUTER_TRIGGER_SYMBOLS.includes(symbol)) positions.push({reel: reelIndex, row: row + 1});
            if (reelIndex === MIDDLE_REEL && symbol === "A") positions.push({reel: reelIndex, row: row + 1});
        }
    }
    return positions.sort((a, b) => a.reel - b.reel || a.row - b.row);
}

// Direct literal-line evaluation, used for exhaustive/feature-only analysis. It must agree with
// POKIE's VideoSlotWinCalculator (cross-checked by compare.mjs) — no wild substitution, 5 fixed lines,
// only literal 3-of-a-kind wins.
export function evaluateLineWinsDirect(visible) {
    const wins = [];
    let totalWin = 0;
    for (const line of PAYLINES) {
        const symbols = line.rows.map((row, reelIndex) => visible[reelIndex][row]);
        if (symbols[0] !== symbols[1] || symbols[1] !== symbols[2]) continue;
        const multiplier = PAYTABLE[symbols[0]];
        if (multiplier === undefined || multiplier <= 0) continue;
        wins.push({
            symbol: symbols[0],
            lineId: line.id,
            lineIndex: Number(line.id),
            definition: [...line.rows],
            winAmount: multiplier,
            positions: line.rows.map((row, reelIndex) => [reelIndex, row]),
        });
        totalWin += multiplier;
    }
    return {wins, totalWin};
}

export function evaluateLines(calculator, visible) {
    calculator.calculateWin(1, new SymbolsCombination().fromMatrix(visible));
    const result = calculator.getWinEvaluationResult();
    const wins = result.getLineWins().map((component) => {
        const line = component.getWinningLine();
        const definition = line.getDefinition();
        return {
            symbol: line.getSymbolId(),
            lineId: line.getLineId(),
            lineIndex: Number(line.getLineId()),
            definition,
            winAmount: component.getWinAmount(),
            positions: definition.map((row, reelIndex) => [reelIndex, row]),
        };
    });
    return {result, wins, totalWin: result.getTotalWin()};
}

export function drawFullRound(rng, mode, calculator) {
    const forced = mode.buy;
    const stops = forced
        ? [0, 1, 2].map((reelIndex) => pickStop(rng, reelIndex, {forced: true}))
        : [0, 1, 2].map((reelIndex) => pickStop(rng, reelIndex, {forced: false}));
    const board = buildBoard(stops);
    const trigger = hasTrigger(board.visible);
    const values = assignTriggerValues(rng, board.visible);
    const lines = evaluateLines(calculator, board.visible);
    let feature = null;
    if (forced || trigger) {
        feature = runHoldAndWin(rng, mode, {visible: board.visible, stops: board.stops, values: values.values, landings: values.landings});
    }
    const round = {
        mode: mode.name,
        buy: forced,
        stops: board.stops,
        visible: board.visible,
        top: board.top,
        bottom: board.bottom,
        revealBoard: board.revealBoard,
        landings: values.landings,
        trigger,
        lines,
        feature,
        lineCenti: Math.round(lines.totalWin * 100),
        featureCenti: 0,
        totalCenti: 0,
        wincap: false,
    };
    return finishRound(round);
}

function emptyGrid() {
    return [[null, null, null], [null, null, null], [null, null, null]];
}

function cloneGrid(grid) {
    return grid.map((reel) => reel.map((cell) => (cell === null ? null : {...cell})));
}

function gridFull(grid) {
    for (let reelIndex = 0; reelIndex < 3; reelIndex++) for (let row = 0; row < 3; row++) if (grid[reelIndex][row] === null) return false;
    return true;
}

function collectSunValues(grid, sideGrandBank) {
    const collectorPositions = [];
    for (let row = 0; row < 3; row++) {
        const cell = grid[MIDDLE_REEL][row];
        if (cell !== null && cell.kind === "accumulator") collectorPositions.push([MIDDLE_REEL, row]);
    }
    const sunValues = [];
    for (const reelIndex of OUTER_REELS) {
        for (let row = 0; row < 3; row++) {
            const cell = grid[reelIndex][row];
            if (cell !== null && (cell.kind === "number" || cell.kind === "jackpot")) sunValues.push(cell.value);
        }
    }
    let megaTotal = 0;
    let collectorSunTotal = 0;
    for (const value of sunValues) {
        if (value === 5000) megaTotal += value;
        else collectorSunTotal += value;
    }
    let collectedToCollectors = 0;
    if (collectorPositions.length > 0 && collectorSunTotal > 0) {
        for (const [reelIndex, row] of collectorPositions) grid[reelIndex][row].value += collectorSunTotal;
        collectedToCollectors = collectorSunTotal * collectorPositions.length;
    }
    sideGrandBank += megaTotal;
    return {
        sunTotal: collectorSunTotal,
        collectorCount: collectorPositions.length,
        collectedToCollectors,
        collectedToSideSun: megaTotal,
        sideSunBank: sideGrandBank,
    };
}

function drawBonusCoin(rng, distribution, grandSeen) {
    for (;;) {
        const outcome = rng.pick(distribution);
        if (outcome === 5000 && grandSeen) continue;
        if (outcome === null) return null;
        if (outcome === "accumulator") return {kind: "accumulator", value: 0};
        return {kind: "number", value: outcome};
    }
}

function applyRespinMultiplier(rng, grid, multiplier) {
    if (multiplier === null) return [];
    const eligible = [];
    for (const reelIndex of OUTER_REELS) {
        for (let row = 0; row < 3; row++) {
            const cell = grid[reelIndex][row];
            if (cell !== null && cell.kind === "number" && JACKPOT_NAME_BY_VALUE[cell.value] === undefined) eligible.push([reelIndex, row]);
        }
    }
    if (eligible.length === 0) return [];
    const [reelIndex, row] = eligible[rng.int(eligible.length)];
    const cell = grid[reelIndex][row];
    cell.baseValue = cell.value;
    cell.multiplier = multiplier;
    cell.value *= multiplier;
    return [[reelIndex, row]];
}

function serializeGrid(grid) {
    return grid.map((reel) => reel.map((cell) => (cell === null ? null : {...cell})));
}

export function runHoldAndWin(rng, mode, entry, options = {}) {
    const captureEvents = options.captureEvents !== false;
    const distributions = modeDistributions(mode);
    const grid = emptyGrid();
    const events = [];
    let sideGrandBank = 0;
    let grandSeen = false;
    let respins = 3;

    for (let reelIndex = 0; reelIndex < 3; reelIndex++) {
        for (let row = 0; row < 3; row++) {
            const symbol = entry.visible[reelIndex][row];
            if (OUTER_REELS.includes(reelIndex) && OUTER_TRIGGER_SYMBOLS.includes(symbol)) {
                const value = entry.values.get(`${reelIndex}:${row}`);
                const jackpot = JACKPOT_NAME_BY_SYMBOL[symbol];
                grid[reelIndex][row] = jackpot === undefined ? {kind: "number", value} : {kind: "jackpot", jackpot, value};
            } else if (reelIndex === MIDDLE_REEL && symbol === "A") {
                grid[MIDDLE_REEL][row] = {kind: "accumulator", value: 0};
            }
        }
    }

    const initialCollect = collectSunValues(grid, sideGrandBank);
    sideGrandBank = initialCollect.sideSunBank;
    if (captureEvents) {
        events.push({
            type: "holdAndWinInit",
            bonusGrid: serializeGrid(grid),
            respinsLeft: 3,
            collectedToCollectors: initialCollect.collectedToCollectors,
            collectedToSideSun: initialCollect.collectedToSideSun,
            sideSunBank: initialCollect.sideSunBank,
        });
    }

    let respinCount = 0;
    let multiplierDrawnCount = 0;
    let multipliedCount = 0;
    let newCoinsTotal = 0;
    let collectedToCollectorsTotal = 0;
    let collectedToSideSunTotal = 0;
    for (;;) {
        if (respins <= 0 || gridFull(grid)) break;
        for (const reelIndex of OUTER_REELS) for (let row = 0; row < 3; row++) grid[reelIndex][row] = null;
        let multiplier = null;
        if (mode.multiplierWeights !== undefined) {
            multiplier = rng.pick(DISTRIBUTIONS.multiplier);
            multiplierDrawnCount++;
        }
        let newCoins = 0;
        for (let reelIndex = 0; reelIndex < 3; reelIndex++) {
            const distribution = reelIndex === MIDDLE_REEL ? distributions.middle : distributions.outer;
            for (let row = 0; row < 3; row++) {
                if (grid[reelIndex][row] !== null) continue;
                const coin = drawBonusCoin(rng, distribution, grandSeen);
                if (coin === null) continue;
                grid[reelIndex][row] = coin;
                if (coin.kind === "number" && coin.value === 5000) grandSeen = true;
                newCoins++;
            }
        }
        const multipliedPositions = mode.multiplierWeights === undefined ? [] : applyRespinMultiplier(rng, grid, multiplier);
        if (multipliedPositions.length > 0) multipliedCount++;
        const collect = collectSunValues(grid, sideGrandBank);
        sideGrandBank = collect.sideSunBank;
        respinCount++;
        newCoinsTotal += newCoins;
        collectedToCollectorsTotal += collect.collectedToCollectors;
        collectedToSideSunTotal += collect.collectedToSideSun;
        const full = gridFull(grid);
        if (captureEvents) {
            const event = {
                type: "holdAndWinRespin",
                bonusGrid: serializeGrid(grid),
                respinsLeft: respins,
                newCoins,
                collectedToCollectors: collect.collectedToCollectors,
                collectedToSideSun: collect.collectedToSideSun,
                sideSunBank: collect.sideSunBank,
            };
            if (mode.multiplierWeights !== undefined) {
                event.multiplier = multiplier;
                event.multipliedPositions = multipliedPositions;
            }
            events.push(event);
        }
        if (full) break;
        if (newCoins > 0) respins = 3;
        else respins -= 1;
        if (captureEvents) {
            // The event above was recorded before the countdown update (mirrors the Python source,
            // which only updates respins_left after emitting a non-full respin). Rebuild that field.
            events[events.length - 1].respinsLeft = respins;
        }
    }

    let rawBonusWin = sideGrandBank;
    for (let row = 0; row < 3; row++) {
        const cell = grid[MIDDLE_REEL][row];
        if (cell !== null && cell.kind === "accumulator") rawBonusWin += cell.value;
    }
    const rawBonusCenti = rawBonusWin * 100;
    const naturalFloorTopUpCenti = mode.buy ? 0 : Math.max(0, NATURAL_BONUS_FLOOR_X * 100 - rawBonusCenti);
    const featureWinBeforeCapCenti = rawBonusCenti + naturalFloorTopUpCenti;
    // The round-level cap is applied by the caller (line win + remaining headroom). Here we only
    // report the feature's own pre-cap value and raw components.
    return {
        events,
        grid,
        sideGrandBank,
        rawBonusWin,
        rawBonusCenti,
        naturalFloorTopUpCenti,
        featureWinBeforeCapCenti,
        featureWinBeforeCapX: featureWinBeforeCapCenti / 100,
        respinCount,
        newCoinsTotal,
        collectedToCollectorsTotal,
        collectedToSideSunTotal,
        grandSeen,
        fullGrid: gridFull(grid),
        multiplierDrawnCount,
        multipliedCount,
        openingCollectedToCollectors: initialCollect.collectedToCollectors,
        openingCollectorValue: initialCollect.collectedToCollectors / Math.max(1, initialCollect.collectorCount),
    };
}

export function applyRoundCap(lineCenti, featureWinBeforeCapCenti) {
    const remainingHeadroom = Math.max(0, WINCAP_CENTI - lineCenti);
    const capReduction = Math.max(0, featureWinBeforeCapCenti - remainingHeadroom);
    const publishedBonusCenti = featureWinBeforeCapCenti - capReduction;
    return {remainingHeadroom, capReduction, publishedBonusCenti, totalCenti: lineCenti + publishedBonusCenti};
}

export function finishRound(round) {
    if (round.feature === null) {
        round.featureCenti = 0;
        round.totalCenti = round.lineCenti;
        round.wincap = round.totalCenti >= WINCAP_CENTI;
        return round;
    }
    const feature = round.feature;
    const cap = applyRoundCap(round.lineCenti, feature.featureWinBeforeCapCenti);
    round.feature = {...feature, ...cap, publishedBonusX: cap.publishedBonusCenti / 100};
    round.featureCenti = cap.publishedBonusCenti;
    round.totalCenti = round.lineCenti + cap.publishedBonusCenti;
    round.wincap = round.totalCenti >= WINCAP_CENTI;
    return round;
}

export function runFeatureOnly(rng, mode) {
    const conditional = mode.buy
        ? [0, 1, 2].map((reelIndex) => pickStop(rng, reelIndex, {forced: true}))
        : [0, 1, 2].map((reelIndex) => drawConditionalNaturalStop(rng, reelIndex));
    const board = buildBoard(conditional);
    const values = assignTriggerValues(rng, board.visible);
    const feature = runHoldAndWin(rng, mode, {visible: board.visible, stops: board.stops, values: values.values, landings: values.landings}, {captureEvents: false});
    const lines = evaluateLineWinsDirect(board.visible);
    const lineCenti = Math.round(lines.totalWin * 100);
    const cap = applyRoundCap(lineCenti, feature.featureWinBeforeCapCenti);
    return {
        stops: conditional,
        visible: board.visible,
        landings: values.landings,
        lineCenti,
        feature,
        featureWinBeforeCapCenti: feature.featureWinBeforeCapCenti,
        publishedBonusCenti: cap.publishedBonusCenti,
        totalCenti: cap.totalCenti,
        capReduction: cap.capReduction,
    };
}

export function getWinLevel(winX, key = "standard") {
    const levels = key === "standard"
        ? [[1, [0, 0.1]], [2, [0.1, 1]], [3, [1, 2]], [4, [2, 5]], [5, [5, 15]], [6, [15, 30]], [7, [30, 50]], [8, [50, 100]], [9, [100, WINCAP_X]], [10, [WINCAP_X, Infinity]]]
        : [[1, [0, 1]], [2, [1, 5]], [3, [5, 10]], [4, [10, 20]], [5, [20, 50]], [6, [50, 100]], [7, [100, 500]], [8, [500, 2000]], [9, [2000, WINCAP_X]], [10, [WINCAP_X, Infinity]]];
    for (const [level, [min, max]] of levels) if (winX >= min && winX < max) return level;
    return 10;
}

export function buildFrontendStep(bonusGrid, shadowBoard) {
    const freshAccumulators = [];
    const consumed = [];
    const grands = [];
    for (let reelIndex = 0; reelIndex < 3; reelIndex++) {
        for (let row = 0; row < 3; row++) {
            const cell = bonusGrid[reelIndex][row];
            if (cell === null) continue;
            const key = `${reelIndex}:${row}`;
            if (cell.kind === "accumulator") {
                if (!shadowBoard.has(key)) {
                    shadowBoard.set(key, {kind: "accumulator", value: 0});
                    freshAccumulators.push({pos: [reelIndex, row]});
                }
                continue;
            }
            const value = cell.value;
            if (value === 5000) {
                grands.push({pos: [reelIndex, row], value});
                continue;
            }
            if (cell.multiplier !== undefined) {
                consumed.push({pos: [reelIndex, row], kind: "cash", value, baseValue: cell.baseValue, multiplier: cell.multiplier});
            } else {
                const tier = JACKPOT_NAME_BY_VALUE[value];
                consumed.push(tier === undefined
                    ? {pos: [reelIndex, row], kind: "cash", value}
                    : {pos: [reelIndex, row], kind: "jackpot", value, tier: tier === "major" ? "mega" : tier});
            }
        }
    }
    for (const grand of grands) shadowBoard.set(`${grand.pos[0]}:${grand.pos[1]}`, {kind: "jackpot", tier: "grand", value: 5000});
    const accumulatorPositions = [...shadowBoard.entries()]
        .filter(([, cell]) => cell.kind === "accumulator")
        .map(([key]) => key.split(":").map(Number))
        .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const accumulatorUpdates = [];
    for (const coin of consumed) {
        for (const pos of accumulatorPositions) {
            const cell = shadowBoard.get(`${pos[0]}:${pos[1]}`);
            cell.value += coin.value;
            accumulatorUpdates.push({pos: [...pos], coinPos: [...coin.pos], value: cell.value});
        }
    }
    return {freshAccumulators, consumed, grands: grands.map((grand) => ({pos: grand.pos, kind: "jackpot", value: 5000, tier: "grand"})), accumulatorUpdates};
}

export function buildFrontendState(round, events) {
    const reveal = {type: "reveal", board: round.visible.map((reel) => [...reel]), landings: []};
    const init = events.find((event) => event.type === "holdAndWinInit");
    let holdAndWin = null;
    if (init !== undefined) {
        const shadow = new Map();
        const triggerStep = buildFrontendStep(init.bonusGrid, shadow);
        reveal.landings = [];
        for (const accumulator of triggerStep.freshAccumulators) {
            const cell = shadow.get(`${accumulator.pos[0]}:${accumulator.pos[1]}`);
            reveal.landings.push({pos: [...accumulator.pos], kind: "accumulator", value: cell.value});
        }
        for (const entry of triggerStep.consumed) reveal.landings.push({...entry});
        for (const entry of triggerStep.grands) reveal.landings.push({...entry});
        reveal.landings.sort((a, b) => a.pos[0] - b.pos[0] || a.pos[1] - b.pos[1]);
        holdAndWin = {
            type: "holdAndWin",
            trigger: {accumulatorUpdates: triggerStep.accumulatorUpdates.map((entry) => ({...entry, pos: [...entry.pos], coinPos: [...entry.coinPos]}))},
            respins: [],
            endReason: gridFullFromSerialized(round.feature.grid) ? "gridFull" : "noSpinsLeft",
            totalWin: {items: []},
        };
        for (const respin of events.filter((event) => event.type === "holdAndWinRespin")) {
            const step = buildFrontendStep(respin.bonusGrid, shadow);
            const newLandings = [];
            for (const accumulator of step.freshAccumulators) newLandings.push({pos: [...accumulator.pos], kind: "accumulator"});
            for (const entry of step.consumed) newLandings.push({...entry});
            for (const entry of step.grands) newLandings.push({...entry});
            newLandings.sort((a, b) => a.pos[0] - b.pos[0] || a.pos[1] - b.pos[1]);
            let screenTotal = 0;
            for (const cell of shadow.values()) screenTotal += cell.value;
            const item = {
                newLandings,
                accumulatorUpdates: step.accumulatorUpdates.map((entry) => ({...entry, pos: [...entry.pos], coinPos: [...entry.coinPos]})),
                spinsLeft: respin.respinsLeft,
                screenTotal,
            };
            if (newLandings.length > 0) item.spinsLeftReset = true;
            if (round.mode === "multiplier_bonus") {
                item.multiplier = respin.multiplier;
                item.multipliedPositions = respin.multipliedPositions ?? [];
            }
            holdAndWin.respins.push(item);
        }
        let runningTotal = 0;
        for (let reelIndex = 0; reelIndex < 3; reelIndex++) {
            for (let row = 0; row < 3; row++) {
                const cell = shadow.get(`${reelIndex}:${row}`);
                if (cell === undefined || cell.value === 0) continue;
                runningTotal += cell.value;
                const item = {pos: [reelIndex, row], kind: cell.kind, value: cell.value, runningTotal};
                if (cell.kind === "jackpot") item.tier = cell.tier;
                holdAndWin.totalWin.items.push(item);
            }
        }
    } else {
        reveal.landings = round.landings.map((landing) => ({pos: [...landing.pos], kind: landing.kind}));
    }
    const state = [reveal];
    for (const win of round.lines.wins) {
        state.push({type: "lineWin", symbol: win.symbol, line: win.lineIndex, multiplier: win.winAmount, positions: win.positions.map((pos) => [...pos])});
    }
    if (holdAndWin !== null) state.push(holdAndWin);
    const finalWin = {type: "finalWin", amount: round.totalCenti};
    if (round.wincap) finalWin.maxWin = true;
    state.push(finalWin);
    return state;
}

function gridFullFromSerialized(grid) {
    for (let reelIndex = 0; reelIndex < 3; reelIndex++) for (let row = 0; row < 3; row++) if (grid[reelIndex][row] === null) return false;
    return true;
}

// Reconstruct the original compact frontend `state` trace from a POKIE RoundRecord. This is what the
// Stake book-line extras projector uses when re-exporting an existing library: the record already
// carries the screen, line wins, the original event stream and the final win, which is everything
// buildFrontendState() needs.
export function buildFrontendStateFromRecord(record) {
    const step = record.steps?.[0];
    const events = step?.debug?.stakeEvents;
    if (step === undefined || !Array.isArray(events)) return [];
    const reveal = events.find((event) => event.type === "reveal");
    const finalWin = [...events].reverse().find((event) => event.type === "finalWin");
    const end = events.find((event) => event.type === "holdAndWinEnd");
    const featureEvents = events.filter((event) => event.type === "holdAndWinInit" || event.type === "holdAndWinRespin");
    const lines = step.wins
        .filter((win) => win.type === "line")
        .map((win) => ({
            symbol: win.symbolId,
            lineIndex: Number(win.id),
            winAmount: win.winAmount,
            positions: win.winningPositions.map((position) => [...position]),
        }));
    const round = {
        mode: record.betMode,
        visible: step.screen,
        lines: {wins: lines},
        feature: featureEvents.length === 0 ? null : {events: featureEvents, grid: end?.bonusGrid ?? []},
        landings: reveal?.landings ?? [],
        totalCenti: finalWin?.amount ?? 0,
        wincap: events.some((event) => event.type === "wincap"),
    };
    return buildFrontendState(round, featureEvents);
}

export function buildStakeEvents(round) {
    const events = [];
    const reveal = {
        type: "reveal",
        board: round.revealBoard,
        paddingPositions: round.stops,
        gameType: "basegame",
        anticipation: [0, 0, 0],
        landings: round.landings.map((landing) => ({...landing, pos: [...landing.pos]})),
    };
    events.push(reveal);
    if (round.lines.wins.length > 0) {
        const wins = round.lines.wins.map((win) => ({
            symbol: win.symbol,
            kind: 3,
            win: Math.round(win.winAmount * 100),
            positions: win.positions.map(([reelIndex, row]) => ({reel: reelIndex, row: row + 1})),
            meta: {
                lineIndex: win.lineIndex,
                multiplier: 1,
                winWithoutMult: Math.round(win.winAmount * 100),
                globalMult: 1,
                lineMultiplier: 1,
            },
        }));
        events.push({type: "winInfo", totalWin: round.lineCenti, wins});
        events.push({type: "setWin", amount: round.lineCenti, winLevel: getWinLevel(round.lineCenti / 100, "standard")});
    }
    events.push({type: "setTotalWin", amount: Math.min(round.lineCenti, WINCAP_CENTI)});
    if (round.feature !== null) {
        events.push({type: "enterBonus", reason: "holdAndWin"});
        events.push({type: "bonusTrigger", positions: triggerPositions(round.visible)});
        for (const event of round.feature.events) {
            if (event.type === "holdAndWinInit") {
                events.push({...event, bonusGrid: cloneGrid(event.bonusGrid)});
            } else {
                events.push({...event, bonusGrid: cloneGrid(event.bonusGrid)});
            }
        }
        events.push({
            type: "holdAndWinEnd",
            bonusGrid: cloneGrid(round.feature.grid),
            sideSunBank: round.feature.sideGrandBank,
            bonusWin: round.feature.publishedBonusCenti,
        });
        // The Python source calls evaluate_wincap() before set_total_event(): wincap must precede
        // the final setTotalWin, not follow it.
        if (round.wincap) events.push({type: "wincap", amount: round.totalCenti});
        events.push({type: "setTotalWin", amount: round.totalCenti});
    }
    events.push({type: "finalWin", amount: round.totalCenti});
    return events.map((event, index) => ({index, ...event}));
}

export function buildRoundRecordFor(round, mode, id, pokieVersion, configHash) {
    const lineComponents = round.lines.result.getLineWins();
    const valueComponents = [];
    const featureX = round.featureCenti / 100;
    if (featureX > 0) valueComponents.push(new ValueWinComponent(new WinningValue("R", [], featureX)));
    const winEvaluationResult = new WinEvaluationResult({lineWins: [...lineComponents], valueWins: valueComponents});
    const totalWin = winEvaluationResult.getTotalWin();
    const expected = round.totalCenti / 100;
    if (Math.abs(totalWin - expected) > 1e-9) throw new Error(`Record win mismatch: ${totalWin} != ${expected}`);
    const stakeEvents = buildStakeEvents(round);
    return buildRoundRecord({
        roundId: `slotgame1-${mode.name}-${id}`,
        origin: {game: GAME, pokieVersion, ...(configHash === undefined ? {} : {configHash})},
        stake: mode.cost,
        betMode: mode.name,
        steps: [{
            screen: round.visible.map((reel) => [...reel]),
            winEvaluationResult,
            debug: {stakeEvents, criteria: mode.criteria, baseGameWins: expected, freeGameWins: 0},
        }],
    });
}

export function createCalculator() {
    return createWinCalculator();
}

export function makeRng(seed) {
    return new Rng(seed);
}
