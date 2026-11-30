// Focused checks against the executable scenarios in reelwin/math-sdk
// tests/slotgame1/test_slotgame1_spec.py. These cover the parts of the feature that POKIE's
// built-in Lock & Spin does not model: opening collect, accumulating collectors, side Grand bank,
// one-Grand-per-bonus rerolls, remaining-wincap capping and the compact frontend state trace.
import {MODES, Rng, WINCAP_CENTI, buildFrontendState, buildStakeEvents, finishRound, runHoldAndWin} from "./engine.mjs";

class QueueRng extends Rng {
    constructor(queue) {
        super(1);
        this.queue = [...queue];
    }
    pick() {
        return this.queue.length === 0 ? null : this.queue.shift();
    }
    int() {
        return 0;
    }
}

function entryFrom(board, values) {
    return {visible: board.map((reel) => [...reel]), values: new Map(values), landings: []};
}

function assertEqual(actual, expected, label) {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    if (a !== e) throw new Error(`${label}: expected ${e}, got ${a}`);
}

function run(board, values, queue, mode = MODES.base, lineCenti = 0) {
    const rng = new QueueRng(queue);
    const feature = runHoldAndWin(rng, mode, entryFrom(board, values), {captureEvents: true});
    const round = {mode: mode.name, buy: mode.buy, visible: board, stops: [0, 0, 0], revealBoard: board.map((r) => r.map((name) => ({name}))), landings: [], lines: {wins: [], totalWin: lineCenti / 100}, feature, lineCenti, featureCenti: 0, totalCenti: 0, wincap: false};
    return finishRound(round);
}

const BASE = [["R", "C", "C"], ["C", "A", "C"], ["C", "C", "R"]];
const JACKPOTS = [["J1", "C", "C"], ["C", "A", "C"], ["C", "C", "J2"]];

{
    // test_bonus_initial_collects_visible_trigger_cash_before_respins
    const round = run(BASE, [["0:0", 2], ["2:2", 5]], Array(200).fill(null));
    const init = round.feature.events.find((event) => event.type === "holdAndWinInit");
    assertEqual(init.bonusGrid[0][0], {kind: "number", value: 2}, "opening cash 1");
    assertEqual(init.bonusGrid[1][1], {kind: "accumulator", value: 7}, "opening collector");
    assertEqual(init.bonusGrid[2][2], {kind: "number", value: 5}, "opening cash 2");
    assertEqual(init.collectedToCollectors, 7, "opening collected");
    assertEqual(init.collectedToSideSun, 0, "opening side sun");
    assertEqual(round.featureCenti, 2000, "natural 20x floor");
}

{
    // test_bonus_initial_carries_trigger_jackpots_into_bonus_state
    const round = run(JACKPOTS, [["0:0", 25], ["2:2", 50]], Array(200).fill(null));
    const init = round.feature.events.find((event) => event.type === "holdAndWinInit");
    assertEqual(init.bonusGrid[0][0], {kind: "jackpot", jackpot: "mini", value: 25}, "mini cell");
    assertEqual(init.bonusGrid[1][1], {kind: "accumulator", value: 75}, "jackpot collector");
    assertEqual(init.bonusGrid[2][2], {kind: "jackpot", jackpot: "minor", value: 50}, "minor cell");
    assertEqual(init.collectedToCollectors, 75, "jackpot collected");
    assertEqual(round.featureCenti, 7500, "jackpot feature win");
}

{
    // test_multiple_collectors_each_collect_full_side_cash_sum
    const board = [["R", "C", "C"], ["A", "C", "A"], ["C", "C", "R"]];
    const round = run(board, [["0:0", 2], ["2:2", 5]], Array(200).fill(null));
    const init = round.feature.events.find((event) => event.type === "holdAndWinInit");
    const end = buildStakeEvents(round).find((event) => event.type === "holdAndWinEnd");
    const collectors = end.bonusGrid[1].filter((cell) => cell !== null && cell.kind === "accumulator").map((cell) => cell.value);
    assertEqual(collectors.sort((a, b) => a - b), [7, 7], "two collectors");
    assertEqual(init.collectedToCollectors, 14, "two collectors collected");
    assertEqual(round.featureCenti, 2000, "two collectors floor");
}

{
    // test_three_collectors_each_collect_full_side_cash_sum
    const board = [["R", "R", "R"], ["A", "A", "A"], ["R", "R", "R"]];
    const values = [];
    const left = [1, 2, 3];
    const right = [5, 5, 5];
    for (let row = 0; row < 3; row++) {
        values.push([`0:${row}`, left[row]]);
        values.push([`2:${row}`, right[row]]);
    }
    const round = run(board, values, Array(400).fill(null));
    const init = round.feature.events.find((event) => event.type === "holdAndWinInit");
    const end = buildStakeEvents(round).find((event) => event.type === "holdAndWinEnd");
    const collectors = end.bonusGrid[1].filter((cell) => cell !== null && cell.kind === "accumulator").map((cell) => cell.value);
    assertEqual(collectors.sort((a, b) => a - b), [21, 21, 21], "three collectors");
    assertEqual(init.collectedToCollectors, 63, "three collectors collected");
    assertEqual(round.featureCenti, 6300, "three collectors win");
}

{
    // test_grand_can_land_only_during_respins_and_routes_to_side_sun_bank
    const round = run(BASE, [["0:0", 2], ["2:2", 3]], [5000, ...Array(200).fill(null)]);
    const end = buildStakeEvents(round).find((event) => event.type === "holdAndWinEnd");
    const collectors = end.bonusGrid[1].filter((cell) => cell !== null && cell.kind === "accumulator").map((cell) => cell.value);
    assertEqual(collectors, [5], "grand collector");
    assertEqual(end.sideSunBank, 5000, "grand side bank");
    assertEqual(round.featureCenti, 500500, "grand bonus win");
}

{
    // test_grand_only_once_and_rerolls_when_drawn_again
    const round = run(BASE, [["0:0", 2], ["2:2", 3]], [5000, ...Array(7).fill(null), 5000, 4, ...Array(200).fill(null)]);
    const end = buildStakeEvents(round).find((event) => event.type === "holdAndWinEnd");
    const collectors = end.bonusGrid[1].filter((cell) => cell !== null && cell.kind === "accumulator").map((cell) => cell.value);
    assertEqual(collectors, [9], "reroll collector");
    assertEqual(end.sideSunBank, 5000, "reroll side bank");
    assertEqual(round.featureCenti, 500900, "reroll bonus win");
}

{
    // test_bonus_end_amount_uses_remaining_wincap_after_base_win
    const board = [["7", "J2", "C"], ["7", "A", "O"], ["7", "J2", "B"]];
    const round = run(board, [["0:1", 50], ["2:1", 50]], [5000, 250, ...Array(200).fill(null)], MODES.base, 4000);
    assertEqual(round.feature.featureWinBeforeCapCenti, 535000, "pre-cap feature");
    assertEqual(round.featureCenti, 511000, "remaining headroom feature");
    assertEqual(round.totalCenti, WINCAP_CENTI, "capped round");
    const end = buildStakeEvents(round).find((event) => event.type === "holdAndWinEnd");
    assertEqual(end.bonusWin, 511000, "end event amount");
    const stakeEvents = buildStakeEvents(round);
    const wincap = stakeEvents.find((event) => event.type === "wincap");
    assertEqual(wincap.amount, 515000, "wincap event");
    const wincapIndex = stakeEvents.findIndex((event) => event.type === "wincap");
    const finalSetTotalIndex = stakeEvents.reduce((last, event, index) => event.type === "setTotalWin" ? index : last, -1);
    if (!(wincapIndex < finalSetTotalIndex)) throw new Error(`wincap must precede the final setTotalWin (${wincapIndex} !< ${finalSetTotalIndex})`);
    const state = buildFrontendState(round, round.feature.events);
    assertEqual(state[state.length - 1], {type: "finalWin", amount: 515000, maxWin: true}, "frontend max win");
}

{
    // test_multiplier_bonus_multiplies_cash_once_and_never_jackpot
    const board = [["R", "C", "C"], ["C", "A", "C"], ["C", "C", "R"]];
    const round = run(board, [["0:0", 2], ["2:2", 5]], [2, 3, null, null, null, null, null, null, 4, ...Array(200).fill(null)], MODES.multiplier_bonus);
    const respin = buildStakeEvents(round).find((event) => event.type === "holdAndWinRespin");
    assertEqual(respin.multiplier, 2, "multiplier drawn");
    assertEqual(respin.multipliedPositions, [[0, 0]], "multiplied position");
    assertEqual(respin.bonusGrid[0][0], {kind: "number", value: 6, baseValue: 3, multiplier: 2}, "multiplied cell");
    assertEqual(respin.collectedToCollectors, 10, "multiplied collect");
    assertEqual(round.featureCenti, 1700, "multiplied feature win");
}

{
    // A 25x value drawn during respins is a jackpot tier, so it is never multiplied.
    const board = [["J1", "C", "C"], ["C", "A", "C"], ["C", "C", "J2"]];
    const round = run(board, [["0:0", 25], ["2:2", 50]], [2, 25, null, null, null, null, null, null, null, ...Array(200).fill(null)], MODES.multiplier_bonus);
    const respin = buildStakeEvents(round).find((event) => event.type === "holdAndWinRespin");
    assertEqual(respin.multipliedPositions, [], "jackpot not multiplied");
    assertEqual(respin.bonusGrid[0][0], {kind: "number", value: 25}, "jackpot-tier cell unchanged");
}

{
    // test_frontend_state_collapses_hold_and_win_flow
    const board = [["R", "C", "C"], ["C", "A", "C"], ["C", "C", "R"]];
    const queue = [3, null, null, null, null, null, null, 4, ...Array(200).fill(null)];
    const round = run(board, [["0:0", 2], ["2:2", 5]], queue);
    const state = buildFrontendState(round, round.feature.events);
    assertEqual(state.map((event) => event.type), ["reveal", "holdAndWin", "finalWin"], "frontend types");
    const holdAndWin = state[1];
    assertEqual(holdAndWin.trigger.accumulatorUpdates, [
        {pos: [1, 1], coinPos: [0, 0], value: 2},
        {pos: [1, 1], coinPos: [2, 2], value: 7},
    ], "frontend trigger updates");
    assertEqual(holdAndWin.respins[0].newLandings, [
        {pos: [0, 0], kind: "cash", value: 3},
        {pos: [2, 2], kind: "cash", value: 4},
    ], "frontend respin landings");
    assertEqual(holdAndWin.respins[0].accumulatorUpdates, [
        {pos: [1, 1], coinPos: [0, 0], value: 10},
        {pos: [1, 1], coinPos: [2, 2], value: 14},
    ], "frontend respin updates");
    assertEqual(holdAndWin.respins[0].spinsLeft, 3, "frontend spins left");
    assertEqual(holdAndWin.respins[0].screenTotal, 14, "frontend screen total");
    assertEqual(holdAndWin.respins[0].spinsLeftReset, true, "frontend reset");
    assertEqual(holdAndWin.totalWin.items, [{pos: [1, 1], kind: "accumulator", value: 14, runningTotal: 14}], "frontend total items");
}

console.log("engine-selfcheck: all Python regression scenarios matched");
