import {SharedSlotMath, stableSlotMathJson} from "../../../wasm/math/SharedSlotMath.js";
import {assertConfiguredSharedSlotMathStructure, assertSharedSlotMathConfig, resolveConfiguredSharedSlotMath, resolveImmutableSharedSlotMathForBet} from "./internal/resolveConfiguredSharedSlotMath.js";
import {SharedSlotMathWinEvaluator} from "./SharedSlotMathWinEvaluator.js";
import type {ScreenModifiers} from "../modifiers/ScreenModifiers.js";
import {MultiplierResolver} from "../winevaluation/MultiplierResolver.js";
import {VideoSlotConfig} from "../VideoSlotConfig.js";
import {VideoSlotWithFreeGamesConfig} from "../VideoSlotWithFreeGamesConfig.js";
import {ClusterWinCalculator} from "./ClusterWinCalculator.js";
import {WaysWinCalculator} from "./WaysWinCalculator.js";
import {SumAllEnabledWinAggregationPolicy} from "../winevaluation/SumAllEnabledWinAggregationPolicy.js";
import {SelectedEvaluatorGroupWinAggregationPolicy} from "../winevaluation/SelectedEvaluatorGroupWinAggregationPolicy.js";
import {HighestWinOnlyAggregationPolicy} from "../winevaluation/HighestWinOnlyAggregationPolicy.js";
import type {ClusterWinCalculating} from "./ClusterWinCalculating.js";
import type {LineWinCalculating} from "./LineWinCalculating.js";
import {LineWinCalculator} from "./LineWinCalculator.js";
import type {ScatterWinCalculating} from "./ScatterWinCalculating.js";
import {ScatterWinCalculator} from "./ScatterWinCalculator.js";
import type {SymbolsCombinationDescribing} from "../combinations/SymbolsCombinationDescribing.js";
import {ValidationResult} from "../../../validation/ValidationResult.js";
import type {ValueWinCalculating} from "./ValueWinCalculating.js";
import type {VideoSlotConfigDescribing} from "../VideoSlotConfigDescribing.js";
import type {VideoSlotWinCalculating} from "./VideoSlotWinCalculating.js";
import type {WaysWinCalculating} from "./WaysWinCalculating.js";
import type {WinningClusterDescribing} from "../WinningClusterDescribing.js";
import {WinningCluster} from "../WinningCluster.js";
import type {WinningLineDescribing} from "../WinningLineDescribing.js";
import {WinningLine} from "../WinningLine.js";
import {WinningScatter} from "../WinningScatter.js";
import type {WinningScatterDescribing} from "../WinningScatterDescribing.js";
import {WinningValue} from "../WinningValue.js";
import type {WinningValueDescribing} from "../WinningValueDescribing.js";
import {WinningWay} from "../WinningWay.js";
import type {WinningWayDescribing} from "../WinningWayDescribing.js";
import {ClusterWinComponent} from "../winevaluation/ClusterWinComponent.js";
import {ClusterWinEvaluator} from "../winevaluation/ClusterWinEvaluator.js";
import {ErrorOnIncompatibleWinAggregationPolicy} from "../winevaluation/ErrorOnIncompatibleWinAggregationPolicy.js";
import {LineWinComponent} from "../winevaluation/LineWinComponent.js";
import {LineWinEvaluator} from "../winevaluation/LineWinEvaluator.js";
import {ScatterWinComponent} from "../winevaluation/ScatterWinComponent.js";
import {ScatterWinEvaluator} from "../winevaluation/ScatterWinEvaluator.js";
import {ValueWinComponent} from "../winevaluation/ValueWinComponent.js";
import {ValueWinEvaluator} from "../winevaluation/ValueWinEvaluator.js";
import {WaysWinComponent} from "../winevaluation/WaysWinComponent.js";
import {WaysWinEvaluator} from "../winevaluation/WaysWinEvaluator.js";
import {WinEvaluationContext} from "../winevaluation/WinEvaluationContext.js";
import {WinEvaluationPipeline} from "../winevaluation/WinEvaluationPipeline.js";
import {WinEvaluationResult} from "../winevaluation/WinEvaluationResult.js";
import {WinEvaluator} from "../winevaluation/WinEvaluator.js";
import {VideoSlotWinCalculatorOptions} from "./VideoSlotWinCalculatorOptions.js";
import {SharedSlotMathPool, type OwnedSharedSlotMath} from "../../../wasm/math/internal/SharedSlotMathPool.js";

export class VideoSlotWinCalculator<T extends string | number | symbol = string> implements VideoSlotWinCalculating<T> {
    private readonly sharedMath?: OwnedSharedSlotMath;
    private readonly configuredSharedMath = new Map<number, {key: string; math: OwnedSharedSlotMath}>();
    private readonly config: VideoSlotConfigDescribing<T>;
    private readonly lineWinCalculator: LineWinCalculating<T>;
    private readonly scatterWinCalculator: ScatterWinCalculating<T>;
    private readonly clusterWinCalculator?: ClusterWinCalculating<T>;
    private readonly valueWinCalculator?: ValueWinCalculating<T>;
    private readonly waysWinCalculator?: WaysWinCalculating<T>;
    private readonly options: VideoSlotWinCalculatorOptions<T>;

    private winEvaluationResult: WinEvaluationResult<T> = new WinEvaluationResult<T>();

    constructor(
        conf: VideoSlotConfigDescribing<T>,
        lineWinCalculator: LineWinCalculating<T> = new LineWinCalculator<T>(conf),
        scatterWinCalculator: ScatterWinCalculating<T> = new ScatterWinCalculator<T>(conf),
        // Left undefined by default (rather than defaulting to a ClusterWinCalculator
        // instance) so calculateWin() below only computes cluster wins when a caller opts in —
        // existing callers that never pass this argument see no change in behavior or winAmount.
        clusterWinCalculator: ClusterWinCalculating<T> | undefined = undefined,
        // Same reasoning as clusterWinCalculator above — no default instance, opt-in only.
        valueWinCalculator: ValueWinCalculating<T> | undefined = undefined,
        // Same reasoning again — opt-in only.
        waysWinCalculator: WaysWinCalculating<T> | undefined = undefined,
        options: VideoSlotWinCalculatorOptions<T> = {},
    ) {
        if (conf.getScreenModifiers?.() && valueWinCalculator) throw new Error("Authored screen modifiers do not support value evaluators.");
        this.config = conf;
        this.lineWinCalculator = lineWinCalculator;
        this.scatterWinCalculator = scatterWinCalculator;
        this.clusterWinCalculator = clusterWinCalculator;
        this.valueWinCalculator = valueWinCalculator;
        this.waysWinCalculator = waysWinCalculator;
        this.options = {...options};
        const pool = options.sharedMathPool;
        if (pool !== undefined && (!options.sharedMathModel || !(pool instanceof SharedSlotMathPool) ||
            pool.constructor !== SharedSlotMathPool || pool.create !== SharedSlotMathPool.prototype.create)) {
            throw new Error("sharedMathPool requires a concrete SharedSlotMathPool and sharedMathModel; custom math factories cannot be lowered.");
        }
        if (options.sharedMathModel) {
            if (!(conf instanceof VideoSlotConfig || conf instanceof VideoSlotWithFreeGamesConfig) || !conf.isResolvedForSessionRestoration() || !(lineWinCalculator instanceof LineWinCalculator) || lineWinCalculator.constructor !== LineWinCalculator || !lineWinCalculator.usesConfig(conf) || !(scatterWinCalculator instanceof ScatterWinCalculator) || scatterWinCalculator.constructor !== ScatterWinCalculator || !scatterWinCalculator.usesConfig(conf) || clusterWinCalculator || waysWinCalculator || valueWinCalculator || options.aggregationPolicy || options.multiplierResolver) {
                throw new Error("Shared math cannot lower custom evaluators or aggregation policies.");
            }
            if (options.sharedMathConfigIsImmutable !== true) assertSharedSlotMathConfig(conf, options.sharedMathModel);
            if (options.minimumClusterSize !== undefined && (options.sharedMathModel.winModel.type !== "clusters" ||
                options.minimumClusterSize !== (options.sharedMathModel.winModel.minimumClusterSize ?? 5))) {
                throw new Error("Shared math minimumClusterSize does not match the declared win model.");
            }
            this.sharedMath = options.sharedMathPool?.create(options.sharedMathModel) ?? new SharedSlotMath(options.sharedMathModel);
        }
    }

    public disposeSharedMath(): void {
        this.sharedMath?.dispose();
        for (const cached of this.configuredSharedMath.values()) cached.math.dispose();
        this.configuredSharedMath.clear();
    }

    public usesConfig(config: VideoSlotConfigDescribing<T>): boolean {
        return this.config === config;
    }

    public isStatelessForSessionRestoration(): boolean {
        if (this.sharedMath && this.options.sharedMathConfigIsImmutable !== true) {
            try {
                assertConfiguredSharedSlotMathStructure(this.config, this.sharedMath.model.winModel);
            } catch {
                return false;
            }
        }
        const policy = this.options.aggregationPolicy;
        const policySupported = policy === undefined || [ErrorOnIncompatibleWinAggregationPolicy, SumAllEnabledWinAggregationPolicy,
            SelectedEvaluatorGroupWinAggregationPolicy, HighestWinOnlyAggregationPolicy].some(kind => policy.constructor === kind);
        return this.constructor === VideoSlotWinCalculator &&
            (this.config instanceof VideoSlotConfig || this.config instanceof VideoSlotWithFreeGamesConfig) && this.config.isResolvedForSessionRestoration() &&
            this.lineWinCalculator instanceof LineWinCalculator && this.lineWinCalculator.constructor === LineWinCalculator && this.lineWinCalculator.usesConfig(this.config) &&
            this.scatterWinCalculator instanceof ScatterWinCalculator && this.scatterWinCalculator.constructor === ScatterWinCalculator && this.scatterWinCalculator.usesConfig(this.config) && this.options.multiplierResolver === undefined && policySupported &&
            (this.clusterWinCalculator === undefined || (this.clusterWinCalculator instanceof ClusterWinCalculator && this.clusterWinCalculator.usesConfig(this.config) && this.clusterWinCalculator.isStatelessForSessionRestoration())) &&
            this.valueWinCalculator === undefined &&
            (this.waysWinCalculator === undefined || (this.waysWinCalculator instanceof WaysWinCalculator && this.waysWinCalculator.usesConfig(this.config) && this.waysWinCalculator.isStatelessForSessionRestoration()));
    }

    public calculateWin(bet: number, symbolsCombination: SymbolsCombinationDescribing<T>): void {
        this.winEvaluationResult = new WinEvaluationResult<T>();
        if (this.config.getAvailableBets().some((availableBet) => availableBet === bet)) {
            this.winEvaluationResult = this.getWinEvaluationPipeline().evaluate(
                new WinEvaluationContext<T>(bet, symbolsCombination, this.config),
            );
        } else {
            throw new Error(`Bet ${bet} is not specified at paytable`);
        }
    }

    public validateWinEvaluation(bet: number, symbolsCombination: SymbolsCombinationDescribing<T>): ValidationResult {
        return this.getWinEvaluationPipeline().validate(new WinEvaluationContext<T>(bet, symbolsCombination, this.config));
    }

    public getWinEvaluationResult(): WinEvaluationResult<T> {
        return this.winEvaluationResult;
    }

    public getWinningLines(): Record<string, WinningLineDescribing<T>> {
        return this.getWinEvaluationResult()
            .getLineWins()
            .reduce(
                (acc, component) => ({
                    ...acc,
                    [component.getWinningLine().getLineId()]: this.toWinningLine(component),
                }),
                {} as Record<string, WinningLineDescribing<T>>,
            );
    }

    public getWinningScatters(): Record<T, WinningScatterDescribing<T>> {
        return this.getWinEvaluationResult()
            .getScatterWins()
            .reduce((acc, component) => {
                acc[component.getWinningScatter().getSymbolId()] = this.toWinningScatter(component);
                return acc;
            }, {} as Record<T, WinningScatterDescribing<T>>);
    }

    public getWinningClusters(): Record<string, WinningClusterDescribing<T>> {
        return this.getWinEvaluationResult()
            .getClusterWins()
            .reduce(
                (acc, component) => ({
                    ...acc,
                    [component.getId()]: this.toWinningCluster(component),
                }),
                {} as Record<string, WinningClusterDescribing<T>>,
            );
    }

    public getWinningValues(): Record<T, WinningValueDescribing<T>> {
        return this.getWinEvaluationResult()
            .getValueWins()
            .reduce((acc, component) => {
                acc[component.getWinningValue().getSymbolId()] = this.toWinningValue(component);
                return acc;
            }, {} as Record<T, WinningValueDescribing<T>>);
    }

    public getWinningWays(): Record<T, WinningWayDescribing<T>> {
        return this.getWinEvaluationResult()
            .getWaysWins()
            .reduce((acc, component) => {
                acc[component.getWinningWay().getSymbolId()] = this.toWinningWay(component);
                return acc;
            }, {} as Record<T, WinningWayDescribing<T>>);
    }

    public getWinAmount(): number {
        return this.getWinEvaluationResult().getTotalWin();
    }

    public getLinesWinning(): number {
        return this.getWinEvaluationResult()
            .getLineWins()
            .reduce((sum, component) => sum + component.getWinAmount(), 0);
    }

    public getScattersWinning(): number {
        // Object.values() on a Record keyed by a generic type parameter loses its value type,
        // so it's cast back to a string-keyed view (safe: JS object keys are always strings/symbols
        // at runtime regardless of T).
        return this.getWinEvaluationResult()
            .getScatterWins()
            .reduce((sum, component) => sum + component.getWinAmount(), 0);
    }

    public getClustersWinning(): number {
        return this.getWinEvaluationResult()
            .getClusterWins()
            .reduce((sum, component) => sum + component.getWinAmount(), 0);
    }

    public getValuesWinning(): number {
        return this.getWinEvaluationResult()
            .getValueWins()
            .reduce((sum, component) => sum + component.getWinAmount(), 0);
    }

    public getWaysWinning(): number {
        return this.getWinEvaluationResult()
            .getWaysWins()
            .reduce((sum, component) => sum + component.getWinAmount(), 0);
    }

    public getWinEvaluationPipeline(): WinEvaluationPipeline<T> {
        if (this.sharedMath) {
            if (this.options.sharedMathConfigIsImmutable !== true) {
                assertConfiguredSharedSlotMathStructure(this.config, this.sharedMath.model.winModel);
            }
            return new WinEvaluationPipeline<T>([new SharedSlotMathWinEvaluator<T>(this.sharedMath, context => {
                if (context.getConfig() !== this.config) throw new Error("Shared math evaluation context does not match the calculator config.");
                return this.getConfiguredSharedMath(context.getBet());
            })],
            new SumAllEnabledWinAggregationPolicy<T>(), this.createAuthoredMultiplierResolver(this.config.getScreenModifiers?.()), undefined, {validateOnEvaluate: this.options.validateOnEvaluate});
        }
        // Config is mutable: factors and evaluator compatibility must use the same current model.
        if (this.config.getScreenModifiers?.() && this.valueWinCalculator) throw new Error("Authored screen modifiers do not support value evaluators.");
        return new WinEvaluationPipeline<T>(
            this.createEvaluators(),
            this.options.aggregationPolicy ?? new ErrorOnIncompatibleWinAggregationPolicy<T>(),
            this.options.multiplierResolver ?? this.createAuthoredMultiplierResolver(this.config.getScreenModifiers?.()),
            undefined,
            {validateOnEvaluate: this.options.validateOnEvaluate},
        );
    }

    private getConfiguredSharedMath(bet: number): OwnedSharedSlotMath {
        // Trusted exact sessions derive from one immutable blueprint model; the per-bet model is
        // canonical and cached by identity, so re-resolving the mutable public config (and
        // re-canonicalizing it) every paid/free spin is unnecessary.
        if (this.options.sharedMathConfigIsImmutable === true) {
            const cached = this.configuredSharedMath.get(bet);
            if (cached !== undefined) return cached.math;
            const model = resolveImmutableSharedSlotMathForBet(this.sharedMath!.model, bet);
            const math = this.options.sharedMathPool?.create(model) ?? new SharedSlotMath(model);
            this.configuredSharedMath.set(bet, {key: `immutable:${bet}`, math});
            return math;
        }
        // The config and its Paytable are deliberately mutable (the UI can change a payout in place).
        // Re-resolve every round and compare the stable model key, so an in-place paytable edit can
        // never silently reuse a stale lowered model.
        const model = resolveConfiguredSharedSlotMath(this.config, this.sharedMath!.model.winModel, bet);
        const key = stableSlotMathJson(model);
        const cached = this.configuredSharedMath.get(bet);
        if (cached?.key === key) return cached.math;
        const math = this.options.sharedMathPool?.create(model) ?? new SharedSlotMath(model);
        // Keep only current bet entries; a mutable config must not accumulate old models.
        for (const previous of this.configuredSharedMath.keys()) if (!this.config.getAvailableBets().includes(previous)) {
            this.configuredSharedMath.get(previous)!.math.dispose();
            this.configuredSharedMath.delete(previous);
        }
        cached?.math.dispose();
        this.configuredSharedMath.set(bet, {key, math});
        return math;
    }

    private createAuthoredMultiplierResolver(modifiers: ScreenModifiers<T> | undefined): MultiplierResolver<T> | undefined {
        if (!modifiers) return undefined;
        const factors = Object.create(null) as Partial<Record<T, number>>;
        for (const wild of modifiers.wilds) if (wild.factor !== undefined) factors[wild.symbol] = wild.factor;
        return new MultiplierResolver(factors, {source: "authored-wild-product", uniquePositions: true, supportedComponentTypes: ["line", "ways", "cluster"]});
    }

    private createEvaluators(): WinEvaluator<T>[] {
        const evaluators: WinEvaluator<T>[] = [
            new LineWinEvaluator<T>(this.lineWinCalculator),
            new ScatterWinEvaluator<T>(this.scatterWinCalculator),
        ];
        if (this.clusterWinCalculator) {
            evaluators.push(
                new ClusterWinEvaluator<T>(this.clusterWinCalculator, this.options.minimumClusterSize ?? 5),
            );
        }
        if (this.valueWinCalculator) {
            evaluators.push(new ValueWinEvaluator<T>(this.valueWinCalculator));
        }
        if (this.waysWinCalculator) {
            evaluators.push(new WaysWinEvaluator<T>(this.waysWinCalculator));
        }
        return evaluators;
    }

    private toWinningLine(component: LineWinComponent<T>): WinningLineDescribing<T> {
        const line = component.getWinningLine();
        return new WinningLine<T>(
            component.getWinAmount(),
            line.getDefinition(),
            line.getPattern(),
            line.getLineId(),
            line.getSymbolsPositions(),
            line.getWildSymbolsPositions(),
            line.getSymbolId(),
        );
    }

    private toWinningScatter(component: ScatterWinComponent<T>): WinningScatterDescribing<T> {
        const scatter = component.getWinningScatter();
        return new WinningScatter<T>(scatter.getSymbolId(), scatter.getSymbolsPositions(), component.getWinAmount());
    }

    private toWinningCluster(component: ClusterWinComponent<T>): WinningClusterDescribing<T> {
        const cluster = component.getWinningCluster();
        return new WinningCluster<T>(cluster.getSymbolId(), cluster.getSymbolsPositions(), component.getWinAmount());
    }

    private toWinningValue(component: ValueWinComponent<T>): WinningValueDescribing<T> {
        const value = component.getWinningValue();
        return new WinningValue<T>(value.getSymbolId(), value.getSymbolsPositions(), component.getWinAmount());
    }

    private toWinningWay(component: WaysWinComponent<T>): WinningWayDescribing<T> {
        const way = component.getWinningWay();
        return new WinningWay<T>(
            way.getSymbolId(),
            way.getSymbolsPositions(),
            way.getWaysCount(),
            component.getWinAmount(),
        );
    }
}
