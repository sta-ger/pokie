import {capFreeGamesGrant, resolveFreeGamesEntry, resolveFreeGamesRound} from "../../session/videoslot/FreeGamesRoundHandler.js";
import type {FreeGamesStateDetermining} from "../../session/FreeGamesStateDetermining.js";
import {resolveLockAndSpinProgression} from "../../session/videoslot/lockandspin/LockAndSpinRoundHandler.js";
import {SymbolSetLockAndSpinCollector} from "../../session/videoslot/lockandspin/SymbolSetLockAndSpinCollector.js";
import {MinimumCountLockAndSpinTrigger} from "../../session/videoslot/lockandspin/MinimumCountLockAndSpinTrigger.js";
import {SumWithMultiplierLockAndSpinPayoutAggregator} from "../../session/videoslot/lockandspin/SumWithMultiplierLockAndSpinPayoutAggregator.js";
import type {LockedSpinSymbol} from "../../session/videoslot/lockandspin/LockedSpinSymbol.js";
import {SymbolCountJackpotTrigger} from "../../session/videoslot/jackpot/SymbolCountJackpotTrigger.js";
import {SingleTierJackpotAwarding} from "../../session/videoslot/jackpot/SingleTierJackpotAwarding.js";
import {PercentageOfBetJackpotContributor} from "../../session/videoslot/jackpot/PercentageOfBetJackpotContributor.js";
import {FixedJackpotPool} from "../../session/videoslot/jackpot/FixedJackpotPool.js";
import {AccumulatingJackpotPool} from "../../session/videoslot/jackpot/AccumulatingJackpotPool.js";
import type {JackpotPoolRepresenting} from "../../session/videoslot/jackpot/JackpotPoolRepresenting.js";
import type {VideoSlotWinCalculator} from "../../session/videoslot/wincalculator/VideoSlotWinCalculator.js";
import type {SessionFeatureAnalyticsBeforePlay} from "../../simulation/SessionFeatureAnalyticsObserver.js";
import {ValueWinComponent} from "../../session/videoslot/winevaluation/ValueWinComponent.js";
import {WinningValue} from "../../session/videoslot/WinningValue.js";
import {validateRoundRecordCoordinates} from "../../roundrecord/validateRoundRecordCoordinates.js";
import {buildRoundStepRecord} from "../../roundrecord/buildRoundStepRecord.js";
import {deriveStandardFeatureEvents} from "../../roundrecord/buildRoundRecordFromSession.js";
import {SymbolsCombinationsAnalyzer} from "../../session/videoslot/combinations/SymbolsCombinationsAnalyzer.js";
import type {WonFreeGamesNumberDetermining} from "../../session/WonFreeGamesNumberDetermining.js";
import {ScreenModifierEngine} from "../../session/videoslot/modifiers/ScreenModifierEngine.js";
import {observeVideoSlotFeatures} from "../../net/videoslot/observeVideoSlotFeatures.js";
import {projectPublicFeatureEvent} from "../../roundrecord/PublicRoundRecordProjector.js";
import {shouldSelectWeightedBonus, weightedBonusPayout, validateWeightedBonusObservation} from "../../session/videoslot/authored/WeightedBonus.js";
import type {FeatureChainSessionState} from "../../session/videoslot/authored/FeatureChainSession.js";
import {WinningWay} from "../../session/videoslot/WinningWay.js";
import {WinningCluster} from "../../session/videoslot/WinningCluster.js";
import type {PokieWasmFeatureSessionState} from "../PokieWasmRuntimeApi.js";
import type {GameBlueprint} from "../../generated/GameBlueprint.js";
import type {RoundStepRecord} from "../../roundrecord/RoundStepRecord.js";
import type {VideoSlotSessionHandling} from "../../session/videoslot/VideoSlotSessionHandling.js";
import {restoreWinEvaluation} from "../../session/videoslot/winevaluation/WinEvaluationSnapshot.js";
import {WinEvaluationResult} from "../../session/videoslot/winevaluation/WinEvaluationResult.js";
import {SymbolsCombination} from "../../session/videoslot/combinations/SymbolsCombination.js";
import {CascadeResult} from "../../session/videoslot/cascade/CascadeResult.js";
import {CascadeStep} from "../../session/videoslot/cascade/CascadeStep.js";
import {CascadeGridTransformer} from "../../session/videoslot/combinations/CascadeGridTransformer.js";
import {resolveCollectionTransition, resolveRespinTransition, type FeatureChainObservation} from "../../session/videoslot/authored/FeatureChains.js";
import type {ScreenModifierObservation, ScreenModifierState} from "../../session/videoslot/modifiers/ScreenModifiers.js";
import {stableSlotMathJson} from "../math/SharedSlotMath.js";
import {ScreenProjection} from "../../session/videoslot/coordinates/ScreenProjection.js";

/** Only the immediately preceding balances needed by non-invertible reset transitions. */
export type DeclarativeTransitionBalances = {collectionValue?: number; jackpotValue?: number; freeGamesBank?: number};

export function captureDeclarativeTransitionBalances(session: VideoSlotSessionHandling, blueprint: GameBlueprint): DeclarativeTransitionBalances {
    const balances: DeclarativeTransitionBalances = {};
    if (blueprint.mechanics?.freeGames) balances.freeGamesBank = (session as VideoSlotSessionHandling & FreeGamesStateDetermining).getFreeGamesBank();
    if (blueprint.mechanics?.collection) balances.collectionValue = (session as VideoSlotSessionHandling & {toSessionState(): FeatureChainSessionState}).toSessionState().value;
    if (blueprint.mechanics?.jackpot) balances.jackpotValue = (session as VideoSlotSessionHandling & {getJackpotPools(): readonly JackpotPoolRepresenting[]}).getJackpotPools()[0].getValue();
    return balances;
}

/** Rehydrate accepted observations for the existing serializers/analytics observer.
 * Existing stateless math validates retained screens; no RNG, wallet effect or prefix replay.
 */
export function restoreDeclarativeObservation(session: VideoSlotSessionHandling, blueprint: GameBlueprint, artifacts: readonly RoundStepRecord[], finalScreen: string[][], win: number, componentAmounts: PokieWasmFeatureSessionState["feature"]["componentAmounts"], calculator: VideoSlotWinCalculator, before?: SessionFeatureAnalyticsBeforePlay, balances?: DeclarativeTransitionBalances, stake?: number, payout?: number): VideoSlotSessionHandling {
    const last = artifacts[artifacts.length - 1];
    if (!last) throw new Error("Missing retained mathematical observation.");
    const event = (type: string) => last.featureEvents?.find(event => event.type === type)?.data;
    const bounded = event("featureChains") as FeatureChainObservation | undefined;
    const modifiers = event("screenModifiers") as ScreenModifierObservation<string> | undefined;
    const mechanics = blueprint.mechanics;
    const boundedModel = !!(mechanics?.cascade || mechanics?.respins || mechanics?.collection || mechanics?.weightedBonus);
    if (boundedModel !== !!bounded || bounded && (typeof bounded !== "object" || Array.isArray(bounded))) throw new Error("Missing or unexpected retained featureChains observation for artifact model.");
    if (!!mechanics?.modifiers !== !!modifiers || modifiers && (typeof modifiers !== "object" || Array.isArray(modifiers))) throw new Error("Missing or unexpected retained screenModifiers observation for artifact model.");
    for (const retained of last.featureEvents ?? []) {
        if (["featureChains", "screenModifiers", "lockAndSpin", "jackpot", "chargedBetMode"].includes(retained.type) &&
            stableSlotMathJson(retained.data ?? {}) !== stableSlotMathJson(projectPublicFeatureEvent(retained).data ?? {})) throw new Error(`Invalid retained ${retained.type} observation fields.`);
    }
    const current = observeVideoSlotFeatures(session);
    const free = mechanics?.freeGames;
    const evaluated = blueprint.screenGeometry ? new ScreenProjection(blueprint.screenGeometry).project(finalScreen, "evaluated") : finalScreen;
    const rawGrant = free ? free.awardsByCount[SymbolsCombinationsAnalyzer.getScatterSymbolsPositions(evaluated, free.scatterSymbol).length] ?? 0 : 0;
    const grant = capFreeGamesGrant(free?.maxFreeGames, before?.freeSum ?? 0, rawGrant);
    // Components are checked against the domain calculator below. Sum the bankable
    // components directly: subtracting a large outer jackpot can erase a small win.
    const bankableWin = artifacts.flatMap(step => step.wins).filter(component => component.type !== "jackpot").reduce((sum, component) => sum + component.winAmount, 0);
    validateNativeFeatureTransition(session, blueprint, finalScreen, before, balances, stake ?? 0, bankableWin, grant, payout);
    const nativeGrant = (session as Partial<WonFreeGamesNumberDetermining>).getWonFreeGamesNumber?.() ?? 0;
    if (nativeGrant !== grant) throw new Error("Retained freeGamesTriggered grant contradicts its model and evaluated screen.");
    for (const [type, expected] of [["lockAndSpin", current.lockAndSpin], ["jackpot", current.jackpot],
        ["chargedBetMode", current.chargedBetModeId ? {id: current.chargedBetModeId} : undefined]] as const) {
        const retained = artifacts.flatMap(step => step.featureEvents ?? []).filter(event => event.type === type);
        if (retained.length !== (expected ? 1 : 0) || stableSlotMathJson(event(type)) !== stableSlotMathJson(expected)) throw new Error(`Retained ${type} event contradicts its executable observation.`);
    }
    for (const type of ["featureChains", "screenModifiers"]) {
        if (artifacts.flatMap(step => step.featureEvents ?? []).filter(event => event.type === type).length !== (event(type) ? 1 : 0)) throw new Error(`Duplicate or misplaced retained ${type} event.`);
    }
    if (mechanics?.modifiers) {
        let native = (session as VideoSlotSessionHandling & {toSessionState(): {base?: unknown; modifierState?: ScreenModifierState}}).toSessionState();
        while (native.base) native = native.base as typeof native;
        new ScreenModifierEngine({modifiers: mechanics.modifiers, symbols: blueprint.symbols, wilds: blueprint.wilds ?? [],
            reels: blueprint.reels, rows: blueprint.rows, screenGeometry: blueprint.screenGeometry}).validateObservation(modifiers, native.modifierState!);
    }
    if (bounded) {
        const state = (session as VideoSlotSessionHandling & {toSessionState(): FeatureChainSessionState}).toSessionState();
        const keys = ["cascade", "respins", "collection"].filter(key => !!Reflect.get(mechanics!, key));
        if (state.entryBet !== session.getBet()) throw new Error("Bounded bonus/collection/respins observation contradicts its accepted entry denomination.");
        const table = mechanics?.weightedBonus;
        const selectionRequired = table && (before?.bonus || shouldSelectWeightedBonus(table, false, finalScreen));
        if (selectionRequired) keys.push("weightedBonus");
        if (table && !!state.bonus?.selection !== !!selectionRequired) throw new Error("Weighted bonus selection presence contradicts its accepted model transition.");
        if (Object.keys(bounded).sort().join(",") !== keys.sort().join(",")) throw new Error("Missing or unexpected required bounded feature observation.");
        validateWeightedBonusObservation(state, bounded.weightedBonus);
        if (bounded.weightedBonus) {
            const observed = bounded.weightedBonus;
            const table = mechanics!.weightedBonus!;
            const outcome = table.outcomes.find(outcome => outcome.id === state.bonus!.selection!.outcomeId)!;
            const selectedNow = shouldSelectWeightedBonus(table, before?.bonus === true, finalScreen);
            if (observed.selectedNow !== selectedNow || observed.payout !== (selectedNow ? weightedBonusPayout(outcome, state.entryBet) : 0)) throw new Error("Weighted bonus observation contradicts its model award and accepted transition.");
        }
        if (mechanics?.respins) {
            const priorRemaining = before?.respinsRemaining;
            if (!Number.isSafeInteger(priorRemaining) || before!.respins !== (priorRemaining! > 0)) throw new Error("Missing accepted respins prior transition.");
            const priorExecuted = priorRemaining! > 0 ? state.executed - 1 : 0;
            const expected = resolveRespinTransition(mechanics.respins, priorRemaining!, priorExecuted,
                finalScreen.flat().filter(symbol => symbol === mechanics.respins!.trigger.symbolId).length);
            if (expected.remaining !== state.remaining || expected.executed !== state.executed ||
                stableSlotMathJson(bounded.respins) !== stableSlotMathJson(expected)) throw new Error("Respins observation contradicts its accepted model transition.");
        }
        if (mechanics?.collection) {
            const observed = bounded.collection!;
            const rule = mechanics.collection;
            const payout = last.wins.filter(win => win.type === "value" && win.symbolId === rule.symbolId).reduce((sum, win) => sum + win.winAmount, 0);
            const expected = resolveCollectionTransition(rule, balances!.collectionValue!, finalScreen.flat().filter(symbol => symbol === rule.symbolId).length);
            if (observed.value !== state.value || observed.payout !== payout || stableSlotMathJson(observed) !== stableSlotMathJson(expected)) throw new Error("Collection observation contradicts its accepted model transition.");
        }
        if (bounded.cascade && bounded.cascade.evaluatedSteps !== artifacts.length) throw new Error("Cascade observation contradicts its accepted mathematical steps.");
    }
    const pipelineMetadata = {aggregationPolicy: "sum-all-enabled", evaluators: ["shared-slot-math"]};
    const evaluation = (steps: readonly RoundStepRecord[], metadata: Record<string, unknown> = pipelineMetadata) => restoreWinEvaluation({
        components: steps.flatMap(step => step.wins.map(win => ({type: win.type, id: win.id, symbolId: win.symbolId as string, amount: win.winAmount,
            positions: win.winningPositions.map(position => [...position]), multipliers: win.multiplierBreakdown.map(item => ({...item, positions: item.positions.map(position => [...position]), values: [...item.values]})), metadata: win.metadata}))), metadata,
    });
    const restored = evaluation(artifacts);
    const hold = session as VideoSlotSessionHandling & {getLockAndSpinLastRoundOutcome?: () => {kind: string}; getJackpotLastRoundOutcome?: () => {kind: string; baseWinEvaluationResult?: WinEvaluationResult}};
    const retainedOutcome = hold.getJackpotLastRoundOutcome?.().kind === "awarded" || hold.getLockAndSpinLastRoundOutcome?.().kind === "completed" || hold.getLockAndSpinLastRoundOutcome?.().kind === "suppressed";
    const expectedAmounts = validateRetainedWins(session, blueprint, artifacts, retainedOutcome, calculator, bounded, before);
    const wrapped = !!blueprint.mechanics?.cascade || bounded?.weightedBonus?.selectedNow || bounded?.collection?.triggered;
    let result = restored;
    if (wrapped) result = new WinEvaluationResult({winComponents: restored.getWinComponents()});
    if (retainedOutcome) result = session.getWinEvaluationResult();
    const legacy = retainedOutcome ? session : undefined;
    const jackpot = hold.getJackpotLastRoundOutcome?.();
    // Jackpot keeps the wrapped legacy display independently of its component-only
    // award evaluation. Its existing executable snapshot already owns that base result.
    const legacyResult = jackpot?.kind === "awarded" ? jackpot.baseWinEvaluationResult! : result;
    const holdOutcome = hold.getLockAndSpinLastRoundOutcome?.();
    const holdLegacy = holdOutcome?.kind === "completed" || holdOutcome?.kind === "suppressed";
    // The legacy fallback displays the underlying ways/cluster amount, whereas the
    // evaluation DTO reports its multiplied component. Zero factors are not invertible:
    // retain those display amounts only after comparison with the model calculation.
    if (mechanics?.modifiers) {
        if (!componentAmounts || Object.keys(componentAmounts).sort().join(",") !== "clusters,ways") throw new Error("Missing accepted component presentation amounts.");
        if (stableSlotMathJson(componentAmounts) !== stableSlotMathJson(expectedAmounts)) throw new Error("Component presentation amounts contradict their model award before multiplication.");
    } else if (componentAmounts) throw new Error("Unexpected component presentation amounts.");
    let cascade: CascadeResult | undefined;
    if (blueprint.mechanics?.cascade) {
        const count = bounded?.cascade?.winningCascades;
        if (!Number.isSafeInteger(count) || count! < 0 || count! > blueprint.mechanics.cascade.maxCascades || artifacts.length !== count! + 1) throw new Error("Invalid retained cascade observation.");
        const stages = artifacts.slice(0, count).map((step, index) => {
            const result = evaluation([step]);
            const removed = result.getWinningPositions();
            const next = artifacts[index + 1].screen as string[][];
            const refill = next.map((reel, index) => reel.slice(0, removed.filter(position => position[0] === index).length));
            if (stableSlotMathJson(new CascadeGridTransformer().collapseAndRefill(step.screen as string[][], removed, refill)) !== stableSlotMathJson(next)) throw new Error("Retained cascade refill contradicts its mathematical screens.");
            return new CascadeStep(step.screen as string[][], result, removed, refill, {cascadeStepIndex: index});
        });
        // Collection replaces the cascade terminal result and its outer metadata.
        const collection = bounded?.collection?.triggered === true;
        const total = stages.reduce((sum, stage) => sum + stage.getWinEvaluationResult().getTotalWin(), 0);
        cascade = new CascadeResult(artifacts[0].screen as string[][], finalScreen, stages, {totalSteps: stages.length}, collection ? {} : {cascadeStepCount: stages.length}, collection ? {} : {totalCascadeWin: total}, evaluation([last]));
    }
    const overrides: Record<string, unknown> = {
        getWinEvaluationResult: () => result,
        getWinAmount: () => win,
        getWinningLines: () => holdLegacy ? session.getWinningLines() : Object.fromEntries(legacyResult.getLineWins().map(c => [c.getId(), c.getWinningLine()])),
        getWinningScatters: () => holdLegacy ? session.getWinningScatters() : Object.fromEntries(legacyResult.getScatterWins().map(c => [c.getSymbolId(), c.getWinningScatter()])),
        getWinningClusters: () => legacy?.getWinningClusters?.() ?? Object.fromEntries(result.getClusterWins().map((c, index) => [c.getId(), componentAmounts ? new WinningCluster(c.getSymbolId()!, c.getWinningPositions(), componentAmounts.clusters[index]) : c.getWinningCluster()])),
        getWinningValues: () => legacy?.getWinningValues?.() ?? Object.fromEntries(result.getValueWins().map(c => [c.getSymbolId(), c.getWinningValue()])),
        getWinningWays: () => legacy?.getWinningWays?.() ?? Object.fromEntries(result.getWaysWins().map((c, index) => [c.getSymbolId(), componentAmounts ? new WinningWay(c.getSymbolId()!, c.getWinningPositions(), c.getWinningWay().getWaysCount(), componentAmounts.ways[index]) : c.getWinningWay()])),
        getSymbolsCombination: () => new SymbolsCombination().fromMatrix(finalScreen),
        getVisibleSymbolsCombination: () => new SymbolsCombination().fromMatrix(last.screen as string[][]),
        getScreenGeometry: () => blueprint.screenGeometry,
        getFeatureChainObservation: () => bounded,
        getModifierObservation: () => modifiers,
        ...(cascade ? {getCascadeResult: () => cascade} : {}),
    };
    const observation = new Proxy({} as VideoSlotSessionHandling, {get: (_target, key) => {
        if (typeof key === "string" && key in overrides) return overrides[key];
        const value: unknown = Reflect.get(session, key);
        return typeof value === "function" ? value.bind(session) : value;
    }});
    // Reuse the capture contract only after each observation has its own semantic
    // validation. Generic artifacts allow custom events; canonical portable models
    // can emit exactly this set, on the last mathematical step, in generation order.
    const expectedEvents = deriveStandardFeatureEvents(observation);
    for (const step of artifacts) {
        if (stableSlotMathJson(step.featureEvents ?? []) !== stableSlotMathJson(step === last ? expectedEvents : [])) {
            throw new Error("Retained canonical feature events contradict their executable observations or placement.");
        }
    }
    return observation;
}

/** Compare the complete canonical winning set, using the execution calculator.
 * Native decorators retain authority over their special terminal/suppressed results.
 */
function validateRetainedWins(session: VideoSlotSessionHandling, blueprint: GameBlueprint, steps: readonly RoundStepRecord[], nativeOutcome: boolean,
    calculator: VideoSlotWinCalculator, bounded: FeatureChainObservation | undefined, before?: SessionFeatureAnalyticsBeforePlay): {ways: number[]; clusters: number[]} {
    const amounts = {ways: [] as number[], clusters: [] as number[]};
    for (const [index, step] of steps.entries()) {
        validateRoundRecordCoordinates(step);
        const combination = new SymbolsCombination().fromMatrix((step.generatedScreen ?? step.screen) as string[][]);
        calculator.calculateWin(session.getBet(), step.geometry ? combination.withCoordinates(step.geometry) : combination);
        let result = calculator.getWinEvaluationResult();
        if (nativeOutcome) {
            const native = session.getWinEvaluationResult();
            const expected = buildRoundStepRecord(step.index, {screen: step.screen, winEvaluationResult: native,
                ...(step.geometry ? {geometry: step.geometry, generatedScreen: step.generatedScreen} : {})});
            if (stableSlotMathJson(step.wins) !== stableSlotMathJson(expected.wins)) throw new Error("Retained winning set contradicts its native award.");
            // Hold respins deliberately suppress ordinary math, including on completion.
            // Paid entry (even immediate completion) retains its full ordinary winning set.
            const ordinary = blueprint.mechanics?.lockAndSpin && before?.hold ? [] : result.getWinComponents();
            result = new WinEvaluationResult({winComponents: [...ordinary, ...native.getWinComponents().filter(component => ["value", "jackpot"].includes(component.getType()))]});
        } else {
            const special: ValueWinComponent[] = [];
            if (index === steps.length - 1) {
                if (bounded?.collection?.triggered) special.push(new ValueWinComponent(new WinningValue(blueprint.mechanics!.collection!.symbolId, [], bounded.collection.payout)));
                if (bounded?.weightedBonus?.selectedNow) special.push(new ValueWinComponent(new WinningValue(blueprint.mechanics!.weightedBonus!.feature.id, [], bounded.weightedBonus.payout)));
            }
            if (special.length) result = new WinEvaluationResult({winComponents: [...result.getWinComponents(), ...special]});
        }
        const expected = buildRoundStepRecord(step.index, {screen: step.screen, winEvaluationResult: result,
            ...(step.geometry ? {geometry: step.geometry, generatedScreen: step.generatedScreen} : {})});
        if (stableSlotMathJson(step.wins) !== stableSlotMathJson(expected.wins)) throw new Error("Retained winning set or component award contradicts its model, screen, denomination or multipliers.");
        amounts.ways.push(...result.getWaysWins().map(component => component.getWinningWay().getWinAmount()));
        amounts.clusters.push(...result.getClusterWins().map(component => component.getWinningCluster().getWinAmount()));
    }
    return amounts;
}

/** Validate native result authority before using native components in any projection. */
function validateNativeFeatureTransition(session: VideoSlotSessionHandling, blueprint: GameBlueprint, screen: string[][],
    before: SessionFeatureAnalyticsBeforePlay | undefined, balances: DeclarativeTransitionBalances | undefined, stake: number, bankableWin: number, grant: number, payout?: number): void {
    const mechanics = blueprint.mechanics;
    const expectedKeys = [mechanics?.freeGames ? "freeGamesBank" : undefined, mechanics?.collection ? "collectionValue" : undefined, mechanics?.jackpot ? "jackpotValue" : undefined].filter(Boolean).sort();
    if (balances === undefined ? expectedKeys.length > 0 : !balances || typeof balances !== "object" || Array.isArray(balances) || Object.keys(balances).sort().join(",") !== expectedKeys.join(",")) throw new Error("Missing or invalid free-games bank/collection/jackpot/bonus observation transition balances.");
    if (mechanics?.freeGames) {
        const priorBank = balances!.freeGamesBank;
        if (!before || !Number.isSafeInteger(before.freeNum) || !Number.isSafeInteger(before.freeSum) || before.freeNum < 0 || before.freeSum < before.freeNum || before.free !== (before.freeSum > before.freeNum) || typeof priorBank !== "number" || !Number.isFinite(priorBank) || priorBank < 0) throw new Error("Invalid free-games accepted bank transition.");
        const modeId = observeVideoSlotFeatures(session).chargedBetModeId;
        const mode = blueprint.betModes?.find(mode => mode.id === modeId);
        const purchasedGrant = mode?.runtimeType === "buyFeature" ? mode.forcedFreeGames ?? 0 : 0;
        const maxFreeGames = mechanics.freeGames.maxFreeGames;
        const startingSum = before.freeNum === before.freeSum ? 0 : before.freeSum;
        const forcedGrant = stake > 0 ? capFreeGamesGrant(maxFreeGames, startingSum, purchasedGrant) : 0;
        // Prior counters must be reachable even when both sides of their transition
        // are edited. Each executed free spin can grant at most the authored maximum;
        // natural entry has one additional paid opportunity to acquire its grant.
        const maximumGrant = Math.max(0, ...Object.values(mechanics.freeGames.awardsByCount));
        const purchasedReach = capFreeGamesGrant(maxFreeGames, 0, purchasedGrant);
        const upperReach = Math.min(maxFreeGames ?? Number.POSITIVE_INFINITY,
            purchasedReach + maximumGrant * (before.freeNum + (purchasedGrant > 0 ? 0 : 1)));
        if (maxFreeGames !== undefined && before.freeSum > maxFreeGames) throw new Error("Free-games prior counters exceed the authored cap.");
        if (before.free && (before.freeSum < purchasedReach || before.freeSum > upperReach)) throw new Error("Free-games prior counters contradict reachable authored grants.");
        const entry = resolveFreeGamesEntry(before.freeNum, before.freeSum, priorBank, forcedGrant);
        const jackpot = observeVideoSlotFeatures(session).jackpot?.award?.amount ?? 0;
        const next = resolveFreeGamesRound(entry.num, entry.sum, entry.bank, bankableWin, grant);
        const native = session as VideoSlotSessionHandling & FreeGamesStateDetermining;
        if (native.getFreeGamesNum() !== next.num || native.getFreeGamesSum() !== next.sum || Math.abs(native.getFreeGamesBank() - next.bank) > 32 * Number.EPSILON * Math.max(1, native.getFreeGamesBank(), next.bank)) throw new Error("Free-games counters or bank contradict their accepted entry, grant or continuation transition.");
        if (payout !== undefined && Math.abs(payout - next.payout - jackpot) > 32 * Number.EPSILON * Math.max(1, session.getCreditsAmount(), next.payout, payout)) throw new Error("Free-games bank release contradicts its accepted wallet payout.");
    }
    const hold = mechanics?.lockAndSpin;
    if (hold) {
        const native = session as VideoSlotSessionHandling & {
            isLockAndSpinActive(): boolean; getLockedSpinSymbols(): readonly LockedSpinSymbol[];
            getLockAndSpinLastRoundOutcome(): {kind: string; payout?: number}; getLockAndSpinEntryBet(): number; getLockAndSpinRespinsRemaining(): number;
        };
        const locks = native.getLockedSpinSymbols();
        const outcome = native.getLockAndSpinLastRoundOutcome();
        const candidates = new SymbolSetLockAndSpinCollector(hold.symbolEffects).collect(screen, []);
        const triggered = new MinimumCountLockAndSpinTrigger(hold.minimumCount).isTriggered(candidates);
        if (!before || !before.hold && (native.isLockAndSpinActive() || outcome.kind === "completed") !== triggered ||
            (before.hold || triggered) && stableSlotMathJson([...locks].sort((a, b) => a.position[0] - b.position[0] || a.position[1] - b.position[1])) !== stableSlotMathJson(candidates)) throw new Error("LockAndSpin entry or locks contradict its accepted screen and model trigger.");
        if (before.hold || triggered) {
            if (!Number.isSafeInteger(before.locks) || before.locks < 0 || !Number.isSafeInteger(before.holdRemaining) ||
                before.hold && (before.locks > locks.length || before.holdRemaining < 1 || before.holdRemaining > hold.initialRespins)) throw new Error("LockAndSpin prior locks or respins contradict its accepted transition.");
            const next = resolveLockAndSpinProgression(hold.initialRespins, before.holdRemaining, locks.length - (before.hold ? before.locks : 0),
                locks.length >= blueprint.reels * blueprint.rows, !before.hold);
            let kind = before.hold ? "suppressed" : "ordinary";
            if (next.completed) kind = "completed";
            if (native.isLockAndSpinActive() !== !next.completed || native.getLockAndSpinRespinsRemaining() !== (next.completed ? 0 : next.remaining) || outcome.kind !== kind) throw new Error("LockAndSpin completion contradicts its accepted lock and respin transition.");
        }
        if ((before.hold || triggered) && native.getLockAndSpinEntryBet() !== session.getBet()) throw new Error("LockAndSpin entry denomination contradicts its accepted play.");
        if (outcome.kind === "completed" && outcome.payout !== new SumWithMultiplierLockAndSpinPayoutAggregator(hold.payout.amountsAreBetMultiples).aggregate(locks, session.getBet())) throw new Error("LockAndSpin payout contradicts its authored payout contract.");
    }
    const jackpot = mechanics?.jackpot;
    if (jackpot) {
        const native = session as VideoSlotSessionHandling & {
            getJackpotLastRoundOutcome(): {kind: string; poolId?: string; amount?: number}; getJackpotPools(): readonly JackpotPoolRepresenting[];
        };
        const rule = jackpot.pool;
        const prior = balances!.jackpotValue;
        if (typeof prior !== "number" || !Number.isFinite(prior) || (rule.type === "fixed" ? prior !== rule.amount : prior < rule.seedValue)) throw new Error("Invalid jackpot prior pool balance.");
        const pool = rule.type === "fixed" ? new FixedJackpotPool(rule.id, rule.amount) : new AccumulatingJackpotPool(rule.id, rule.seedValue).fromSessionState({value: prior});
        if (stake > 0) pool.contribute(new PercentageOfBetJackpotContributor(jackpot.contribution.percentage).computeContribution(rule.id, stake));
        const context = {bet: session.getBet(), stake, symbols: screen};
        const triggered = new SymbolCountJackpotTrigger(jackpot.trigger.symbolId, jackpot.trigger.minimumCount).isTriggered(context);
        const outcome = native.getJackpotLastRoundOutcome();
        if ((outcome.kind === "awarded") !== triggered) throw new Error("Jackpot award presence contradicts its accepted screen and model trigger.");
        if (triggered) {
            const award = new SingleTierJackpotAwarding().resolveAward([pool], context);
            if (outcome.poolId !== award.poolId || outcome.amount !== award.amount) throw new Error("Jackpot award contradicts its authored payout contract.");
        }
        if (native.getJackpotPools()[0].getValue() !== pool.getValue()) throw new Error("Jackpot pool contradicts its accepted contribution/award/reset transition.");
    }
}
