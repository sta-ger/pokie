import {stableSlotMathJson} from "../../../src/wasm/math/SharedSlotMath.js";
import {projectPokieWasmRoundRecord} from "../../../src/wasm/node/PokieWasmFileRuntimeAdapter.js";
import {nextPokieWasmPlayCommand} from "../../../src/wasm/PokieWasmCommands.js";
import type {ValidatedPlaySpinRequest} from "./validatePlaySpinRequest.js";
import {
    ReplayRecorder, projectLogicalRound, SessionRuntime,
    captureInitialPokieSessionState,
    describeUnsupportedProjectOperation,
    GameSessionHandling,
    InMemoryIdempotencyRepository,
    InMemorySessionRepository,
    InMemoryWallet,
    isWasmComponentFile,
    loadPokieWasmFileRuntime,
    isTransactionalWalletPort,
    loadPokieGame,
    OUTCOME_SOURCE_SAMPLE_OPERATION,
    PLAY_OPERATION,
    GameWithFreeGamesSessionHandling,
    OutcomeLibraryFolderOutcomeSource,
    OutcomeLibraryFolderReader,
    OutcomeLibraryFolderReading,
    PlayFreeGamesStrategy,
    PlayUntilAnyWinStrategy,
    PlayUntilSymbolWinStrategy,
    PokieGame,
    PokieGameContext,
    PokieJsonRoundRecordProjector,
    PokieProject,
    PokieSessionState,
    PreGeneratedRoundReplayDescriptor,
    PreGeneratedOutcomeSourcing,
    ProjectResolving,
    ProjectTargetMalformedError,
    ProjectTargetResolver,
    resolveGameSessionSerializer,
    resolveOutcomeLibraryModeName,
    RoundRecord,
    SecureWeightedOutcomeRandomSource,
    SeededWeightedOutcomeRandomSource,
    SeededPokieWasmHost,
    SpinCommandHandler,
    TransactionalWalletAdapter,
    releasePokieGame,
    WeightedOutcomeRandomSource,
    type RoundRecordJson,
    type VideoSlotSessionHandling,
    type VideoSlotWithFreeGamesSessionHandling,
    type PokieWasmRuntime,
    type PokieWasmRuntimeSession,
    type PokieWasmRound,
} from "@fromstan/pokie";
import {captureCoordinatePublicPayload} from "../../../src/server/session/internal/captureCoordinatePublicPayload.js";
import {deriveDeterministicSeed} from "../../../src/pregenerated/internal/deriveDeterministicSeed.js";
import crypto from "crypto";
import {passthroughRuntimePackageResolver, RuntimePackageResolving} from "../../runtime/prepareRuntimePackage.js";
import {StudioRoundRecorder, type StudioRoundOperation, type StudioRoundProvenance} from "./StudioRoundRecorder.js";
import {describeRuntimePackageLoadError} from "../../commands/internal/describeLocalRuntimeError.js";
import type {StudioRuntimeSessionView} from "./StudioRuntimeSessionView.js";

export type StudioPlaySessionResult = {status: "ok"; session: StudioRuntimeSessionView} | {status: "failed"; error: string};
export type StudioPlaySessionOptions = {
    readonly signal?: AbortSignal;
    /** Called only after a real round has settled; optional for direct callers. */
    readonly onProgress?: (attemptedSpins: number, maximumSpins: number) => void;
    /** Play tab's current bet/mode choice for a scenario search's real spins. */
    readonly bet?: number;
    /** Play tab's current bet-mode choice for a scenario search's real spins. */
    readonly mode?: string;
    /**
     * Preview-only starting balance for a new Play session. This is a testing affordance (rare
     * free-game/bonus searches can otherwise run out of the game's default credits), never a real
     * wallet or a replacement for the game's own initial credits. Omitted, the game's own starting
     * balance is used.
     */
    readonly startingCredits?: number;
};
export type StudioWasmRuntimeLoading = typeof loadPokieWasmFileRuntime;

// The two shapes an active Play session can take, discriminated by "kind" -- a "runtime" session (a real
// loaded PokieGame, spun through SpinCommandHandler) or an "outcomeSource" session (a resolved
// "outcomeLibrary" project, drawn through its own real OutcomeLibraryFolderOutcomeSource; see
// newOutcomeSourceSession's own doc comment for why "stakeAdapter" never reaches this shape at all).
// `credits` is deliberately mutable only on the outcomeSource variant -- it's Studio's own running ledger
// over real stake/win numbers (see buildOutcomeSourceSessionView), not a value the bundle itself reports,
// so it has nowhere else to live between draws.
type ActiveRuntimeSession = {
    readonly kind: "runtime";
    readonly info: {id: string; name: string; version: string};
    readonly spinHandler: SpinCommandHandler;
    // Retained so this session keeps ownership of its isolated executable package until reset.
    readonly game: PokieGame;
    // The current session the command actually executed. SpinCommandHandler deliberately validates and
    // executes a fresh reconstruction rather than treating its cache as authority, so this is refreshed
    // after every played result instead of retaining the object initially primed into the handler.
    // Scenario strategies then inspect the exact transient state of the round that just completed.
    session: GameSessionHandling;
    // This session's own creation parameters -- stamped onto every round this session ever produces (see
    // spin()) as that round's own `studioProjectRoot`/`studioSeed`. `seed` is only ever set when
    // newSession() was actually given one, never invented for a session created without one.
    readonly projectRoot: string;
    readonly seed?: string | number;
};

type ActiveOutcomeSourceSession = {
    readonly kind: "outcomeSource";
    readonly info: {id: string; name: string; version: string};
    readonly outcomeSource: PreGeneratedOutcomeSourcing;
    // Matches the portable server/CLI selector: a seed-derived source per one-based round.
    roundsPlayed: number;
    credits: number;
    // Same reasoning as ActiveRuntimeSession's own projectRoot/seed above.
    readonly projectRoot: string;
    readonly seed?: string | number;
    // The real outcome-library mode this session's own outcomeSource is bound to (resolved by
    // newOutcomeSourceSession via resolveOutcomeLibraryModeName) -- stamped onto every round this
    // session produces (see spin()) as that round's own `studioModeName`, the same way `seed` already is.
    readonly modeName: string;
};

type ActiveWasmSession = {
    readonly kind: "wasm";
    readonly info: {id: string; name: string; version: string};
    readonly runtime: PokieWasmRuntime;
    readonly session: PokieWasmRuntimeSession;
    readonly projectRoot: string;
    readonly seed: string;
    readonly integrity: string;
    lastRound?: PokieWasmRound;
    lastResponse?: {requestId: string; binding: string; view: StudioRuntimeSessionView};
};

type ActiveSession = ActiveRuntimeSession | ActiveOutcomeSourceSession | ActiveWasmSession;

const WASM_SCENARIO_CAPABILITIES = {
    findSymbolWin: "This WASM runtime does not declare per-symbol win details, so Find symbol win isn't available. Spin remains available.",
    findFreeGames: "This WASM runtime does not declare free-games events, so Find free games isn't available. Spin remains available.",
} as const;

/**
 * What a completed Find any win / Find symbol win / Find free games search actually did, returned
 * alongside the matching round so Play can say "found after N spins" instead of silently replacing the
 * grid. Every count is read from the real settled rounds the search played, never estimated.
 */
export type StudioPlayScenarioSummary = {
    readonly operation: "find-any-win" | "find-symbol-win" | "find-free-games" | "find-free-games-win";
    readonly symbolId?: string;
    readonly attemptedSpins: number;
    readonly maximumSpins: number;
    readonly matched: true;
    readonly bet?: number;
    readonly mode?: string;
    readonly credits?: number;
    readonly win?: number;
};

export type StudioPlaySpinResult =
    | {status: "ok"; session: StudioRuntimeSessionView; scenario?: StudioPlayScenarioSummary}
    /** A scenario search stopped only between real settled rounds. */
    | {status: "cancelled"; session?: StudioRuntimeSessionView}
    | {status: "not-found"}
    | {status: "blocked"; error: string; code?: string; retryDisposition?: "rejected" | "safe-to-retry"; committedProgress?: {roundId: string; cursor: number; requestId: string; nextRequestId?: string}; session?: StudioRuntimeSessionView}
    | {status: "error"; error: string; code?: string; retryDisposition?: "rejected" | "safe-to-retry"; committedProgress?: {roundId: string; cursor: number; requestId: string; nextRequestId?: string}; session?: StudioRuntimeSessionView};

// Play's own backend -- Studio's only game mode (see PlayTab's own doc comment). Never a
// PokieDevServer/PokieClientServer, never an OS port, never a SessionRepository/WalletPort a
// browser-based client could ever be pointed at directly -- it only ever needs one thing: a real
// session it can spin and show the result of. This class gives it exactly that, driving
// PokieGame.createSession()/SpinCommandHandler.handle() -- the exact same primitives PokieDevServer
// itself drives -- directly, in-process, never through an HTTP request/response cycle Studio's own
// browser would have to be given a host/port to reach.
//
// Materialization crosses the same boundary every other CLI runtime operation does (see
// resolveRuntimePackageRoot's own doc comment): a Blueprint project is materialized into a real,
// loadable runtime *before* loadGame ever touches it. What comes back out — a live GameSessionHandling,
// settled through the same wallet/idempotency machinery SpinCommandHandler always uses, capturing a
// real, hashable RoundRecord (sessionCapturePolicyMode "full") — is never reimplemented here; only
// the "no HTTP server in between" wiring is new.
//
// Holds at most one session at a time -- a process-local, single active instance scoped to Studio's own
// in-process call, not an OS resource that needs stopping — newSession() (Play's "New session"/"Reset"
// alike, see PlayTab's own doc comment) simply discards whatever was active and builds a fresh one, and
// reset() (called on a project switch or Studio shutdown) does the same without creating a replacement.
// Every store below (SessionRepository,
// WalletPort, IdempotencyRepository) is a brand-new in-memory instance created fresh by newSession() --
// never shared across sessions, never shared with any other SpinCommandHandler instance in this or any
// other process -- so singleInstanceDeployment: true is genuinely safe here (see SpinCommandHandler's own
// "Multi-instance safety" doc comment), unlike a deployment that shares a durable store across processes.
//
// Not every project newSession() is given is a loadable package, though — a resolved "outcomeLibrary"
// project has no `pokie.entry`/loadPokieGame contract at all (see ProjectCapabilities.ts), so before ever
// materializing/loading anything, newSession() resolves `projectRoot` the same way ServeCommand's own
// outcome-source routing does (see that class's own doc comment) and, for a resolved "outcomeLibrary"
// project, plays it through its own real OutcomeLibraryFolderOutcomeSource adapter instead -- the exact
// same selector class PreGeneratedSpinCommandHandler/sampleOutcomeSourceProject already use in production
// -- never loadPokieGame, never a regenerated game-model draw (see newOutcomeSourceSession's own doc
// comment). A resolved "stakeAdapter" project has no draw contract of its own and reports the same structured
// "outcomeSource.sample" capability diagnostic describeUnsupportedProjectOperation gives every other POKIE
// surface, as an honest `{status: "failed"}` result, never a package-loading attempt. Blueprint and PAR
// projects proceed to the shared runtime resolver below, where their supported conversion path is
// materialized before loading. A path the resolver
// doesn't recognize at all -- including one that doesn't exist on disk, same as before this resolution
// step existed -- falls straight through to the ordinary materialize-and-load flow below, unaffected.
export class StudioPlayService {
    // Real spins are settled through the wallet on every attempt (see spin()'s own doc comment) -- a
    // session with too little balance to keep playing surfaces as spin()'s own honest "blocked" outcome
    // (session.canPlayNextGame() gating spinHandler.handle() exactly as it does for a manual Spin), ending
    // the search with that same result rather than looping past it. Bounded by maxFindScenarioSpins so a
    // symbol/condition rare or impossible to hit for this game can never hang the request indefinitely --
    // exhausting the bound is reported as an honest "error" (the session itself is left sitting on
    // whichever real round it last actually played, exactly as if that had been a plain Spin).
    private static readonly DEFAULT_MAX_FIND_SCENARIO_SPINS = 2000;

    private readonly loadGame: typeof loadPokieGame;
    private readonly resolveRuntimePackageRoot: RuntimePackageResolving;
    private readonly pokieVersion: string;
    private readonly resolveProject: ProjectResolving;
    private readonly outcomeLibraryReader: OutcomeLibraryFolderReading;
    // Overridable only so a test can bound findAnyWin()/findSymbolWin()'s own search loop to a handful of
    // attempts instead of genuinely waiting out 2000 real spins to exercise the "exhausted" path -- see
    // spinUntilMatch()'s own doc comment for why the search itself is real spins, not something a smaller
    // bound changes the nature of.
    private readonly maxFindScenarioSpins: number;
    // The shared history every round-producing action across Studio records into -- see
    // StudioRoundRecorder's own doc comment. Defaults to a private instance so every existing standalone
    // caller/test keeps seeing only its own rounds, exactly as before this recording existed; StudioServer
    // constructs one instance and shares it (and its own outcome-source sample route) so a round played
    // here is visible from anywhere else that reads this same recorder.
    private readonly roundRecorder: StudioRoundRecorder;
    private readonly loadWasmRuntime: StudioWasmRuntimeLoading;

    private active: ActiveSession | undefined;
    private currentSessionId: string | undefined;
    private sessionGeneration = 0;

    constructor(
        loadGame: typeof loadPokieGame = loadPokieGame,
        resolveRuntimePackageRoot: RuntimePackageResolving = passthroughRuntimePackageResolver,
        pokieVersion = "unknown",
        resolveProject: ProjectResolving = new ProjectTargetResolver(),
        outcomeLibraryReader: OutcomeLibraryFolderReading = new OutcomeLibraryFolderReader(),
        maxFindScenarioSpins = StudioPlayService.DEFAULT_MAX_FIND_SCENARIO_SPINS,
        roundRecorder: StudioRoundRecorder = new StudioRoundRecorder(),
        loadWasmRuntime: StudioWasmRuntimeLoading = loadPokieWasmFileRuntime,
    ) {
        this.loadGame = loadGame;
        this.resolveRuntimePackageRoot = resolveRuntimePackageRoot;
        this.pokieVersion = pokieVersion;
        this.resolveProject = resolveProject;
        this.outcomeLibraryReader = outcomeLibraryReader;
        this.maxFindScenarioSpins = maxFindScenarioSpins;
        this.roundRecorder = roundRecorder;
        this.loadWasmRuntime = loadWasmRuntime;
    }

    // Materializes/loads `projectRoot` fresh on every call -- never caches a previously loaded game
    // across sessions, always running what's actually on disk now. A Blueprint project's materialized
    // temp directory is only ever
    // needed for the synchronous loadGame() call itself (see resolveRuntimePackageRoot's own doc comment
    // on why a "tsPackage" project's own release() is already a no-op) -- released immediately afterward,
    // never held for this session's own lifetime.
    public async newSession(projectRoot: string, seed?: string | number, modeName?: string, options: StudioPlaySessionOptions = {}): Promise<StudioPlaySessionResult> {
        await this.releaseActiveRuntime();
        const generation = ++this.sessionGeneration;
        const assertCurrent = (): void => {
            if (options.signal?.aborted || generation !== this.sessionGeneration) {
                throw new Error("Runtime preparation was cancelled before a runnable game was available.");
            }
        };
        let project: PokieProject | undefined;
        try {
            // Play consumes recognition/capabilities here; its owned loader validates
            // the executable game below. Optional conversion provenance would load
            // and discard another complete runtime graph.
            project = await this.resolveProject.resolve(projectRoot, {readConfigurationProvenance: false});
            assertCurrent();
        } catch (error) {
            return this.fail(error, projectRoot);
        }

        if (project !== undefined && (project.type === "outcomeLibrary" || project.type === "stakeAdapter")) {
            return this.newOutcomeSourceSession(project, seed, modeName, assertCurrent, options.startingCredits);
        }
        if (project?.type === "wasm") {
            return this.newWasmSession(project, seed, assertCurrent);
        }
        // Blueprint and PAR projects have a planned runtime conversion, so they must reach the shared
        // resolver below instead of being rejected merely because the source artifact itself cannot play.
        // Canonical WASM projects were handled above by their portable runtime;
        // legacy components fail there with their migration diagnostic.
        let game: PokieGame;
        try {
            const resolution = await this.resolveRuntimePackageRoot(projectRoot, {signal: options.signal});
            try {
                assertCurrent();
                game = await this.loadGame(resolution.runtimePath);
                try {
                    assertCurrent();
                } catch (error) {
                    // loadGame has already transferred an isolated runtime lease to this call,
                    // but cancellation won before it could be installed as the active session.
                    await releasePokieGame(game).catch(() => undefined);
                    throw error;
                }
            } finally {
                await resolution.release();
            }
        } catch (error) {
            return this.fail(error, projectRoot);
        }

        const info = game.getInfo();
        const wallet = new InMemoryWallet();
        const sessionRepository = new InMemorySessionRepository();
        const transactionalWallet = isTransactionalWalletPort(wallet) ? wallet : new TransactionalWalletAdapter(wallet);
        // Explicit legacy independent-port composition: Studio Play is ephemeral compensation.
        const spinHandler = new SpinCommandHandler(
            game,
            sessionRepository,
            transactionalWallet,
            new InMemoryIdempotencyRepository(),
            undefined,
            // Safe here specifically because every store above was just constructed fresh, right here,
            // for this session alone -- never shared with another SpinCommandHandler instance in this or
            // any other process (see the class doc comment's own "Multi-instance safety" paragraph).
            true,
            undefined,
            true,
            "full",
            this.pokieVersion,
            // Studio Play is an ephemeral, single-session preview: settle a composite paid round once
            // instead of forcing one wallet/audit dispatch per free spin.
            true,
        );

        const context: PokieGameContext | undefined = seed === undefined ? undefined : {seed};
        let session: GameSessionHandling;
        const sessionId = crypto.randomUUID();
        let state: PokieSessionState;
        try {
            session = game.createSession(context);
            await wallet.setBalance(sessionId, session.getCreditsAmount());
            if (options.startingCredits !== undefined) {
                await wallet.setBalance(sessionId, options.startingCredits);
            }
            state = captureInitialPokieSessionState(context, session, resolveGameSessionSerializer(game), true, game);
            await sessionRepository.save(sessionId, state);
            spinHandler.primeSession(sessionId, session, (await sessionRepository.loadVersioned(sessionId))?.version);
            assertCurrent();
        } catch (error) {
            await releasePokieGame(game).catch(() => undefined);
            return this.fail(error);
        }

        this.active = {kind: "runtime", info, game, spinHandler, session, projectRoot, seed};
        this.currentSessionId = sessionId;

        const credits = await wallet.getBalance(sessionId);
        return {status: "ok", session: this.buildSessionView(sessionId, info, state, credits, undefined, state.initialPayload, session)};
    }

    // sessionId is always checked against the one currently active session -- Play never keeps more than
    // one alive at a time (see the class doc comment), so a spin against an id from a session that's
    // since been replaced by a newer newSession() call (or never existed) is honestly "not-found," never
    // silently resurrected.
    // "operation" names the concrete action actually driving this spin -- a plain Spin click always
    // passes the default "spin"; findAnyWin()/findSymbolWin() below pass their own operation through
    // every attempt of their search loop (see spinUntilMatch()), so a round recorded mid-search is never
    // misreported as an ordinary spin. Recording happens exactly once, here, after either branch below
    // has produced a genuine result -- the one choke point every Play tab round (runtime or
    // outcomeSource) passes through, so StudioRoundRecorder never needs a second call site to stay
    // complete.
    public async spin(sessionId: string, operation?: StudioRoundOperation, bet?: number, mode?: string, intent: ValidatedPlaySpinRequest = {}, signal: AbortSignal | undefined = undefined): Promise<StudioPlaySpinResult> {
        const active = this.activeSessionFor(sessionId);
        if (active === undefined) {
            return {status: "not-found"};
        }
        if ((active.kind === "outcomeSource" || active.kind === "wasm" && !active.session.getInitialData) && (intent.continuation !== undefined || intent.delivery !== undefined)) return {status: "error", code: "invalid-command", error: "This runtime does not support logical continuation."};
        if (active.kind === "wasm") {
            const currentWasmError = await this.invalidateWasmSession(active, sessionId);
            if (currentWasmError !== undefined) return {status: "error", error: currentWasmError};
            if (!this.isActiveSession(active, sessionId)) return {status: "not-found"};
        } else if (isWasmComponentFile(active.projectRoot)) {
            const currentWasmError = await this.invalidateUnexpectedWasmSession(active, sessionId);
            if (currentWasmError !== undefined) return {status: "error", error: currentWasmError};
            if (!this.isActiveSession(active, sessionId)) return {status: "not-found"};
        }
        const requestBinding = active.kind === "wasm" && intent.requestId ? stableSlotMathJson(JSON.parse(JSON.stringify({bet, mode, intent, operation: operation ?? "spin"}))) : "";
        if (active.kind === "wasm" && intent.requestId && active.lastResponse?.requestId === intent.requestId) {
            if (active.lastResponse.binding !== requestBinding) return {status: "error", code: "invalid-command", retryDisposition: "rejected", error: "Play request identity conflicts with its original command."};
            return {status: "ok", session: JSON.parse(JSON.stringify(active.lastResponse.view)) as StudioRuntimeSessionView};
        }
        const actualOperation = operation ?? "spin";

        let result: StudioPlaySpinResult;
        if (active.kind === "outcomeSource") {
            result = await this.spinOutcomeSource(sessionId, active);
        } else if (active.kind === "wasm") {
            try {
                const stateBefore = this.canSerializeWasm(active) ? active.session.serialize() : undefined;
                const {requestId: _requestId, ...commandIntent} = intent;
                const defaultIntent = active.session.getInitialData && intent.delivery === undefined && intent.continuation === undefined
                    ? nextPokieWasmPlayCommand(active.lastRound, true) : {};
                const command = {...defaultIntent, ...(bet === undefined ? {} : {bet}), ...(mode === undefined ? {} : {mode}), ...commandIntent};
                const round = signal ? await active.session.play(command, {signal}) : await active.session.play(command);
                if (!this.isActiveSession(active, sessionId)) return {status: "not-found"};
                active.lastRound = round;
                const stateAfter = this.canSerializeWasm(active) ? active.session.serialize() : undefined;
                result = {status: "ok", session: this.buildWasmSessionView(active, sessionId, round, stateBefore, stateAfter)};
            } catch (error) {
                // A component trap leaves neither its portable instance nor its session safe to reuse.
                // Do not let a concurrent replacement release a newer session, though; an old request
                // that completed after replacement is simply no longer a session Studio can report on.
                if (!this.isActiveSession(active, sessionId)) return {status: "not-found"};
                if (!active.session.getInitialData || error instanceof WebAssembly.RuntimeError) {
                    this.disposeCapturedWasmSession(active, sessionId);
                    return {status: "error", error: error instanceof Error ? error.message : String(error)};
                }
                const prefix = (error as {committedProgress?: {round?: PokieWasmRound}})?.committedProgress?.round;
                if (prefix?.logicalRound?.status === "pending") {
                    active.lastRound = prefix;
                    const requestId = intent.requestId ?? String(prefix.command.roundId ?? "portable");
                    result = {status: "error", error: error instanceof Error ? error.message : String(error), retryDisposition: "safe-to-retry",
                        committedProgress: {roundId: prefix.logicalRound.id, cursor: prefix.logicalRound.deliveryCursor, requestId},
                        session: this.buildWasmSessionView(active, sessionId, prefix, undefined, this.canSerializeWasm(active) ? active.session.serialize() : undefined)};
                } else return {status: "error", retryDisposition: "rejected", error: error instanceof Error ? error.message : String(error)};
            }
        } else {
            // These are submitted together with a manual Spin or a Play-tab scenario search, so the
            // canonical SpinCommandHandler applies them immediately before this exact round. Scenario
            // searches carry the Play tab's current bet/mode for every attempt; omitting them would let
            // the displayed bet disagree with the settled round's own stake.
            if (operation !== undefined && operation !== "spin" && intent.delivery === undefined && typeof (active.session as {hasPendingLogicalRound?: () => boolean}).hasPendingLogicalRound === "function") {
                const round = new SessionRuntime(active.session).getLogicalRound();
                const requestId = crypto.randomUUID();
                const domainPending = (active.session as GameSessionHandling & {hasPendingLogicalRound: () => boolean}).hasPendingLogicalRound();
                // A legacy caller may already be inside a feature with no logical entry ledger.
                // Preserve that one-play compatibility unit until it ends before selecting a policy.
                if (round?.status === "pending") intent = {requestId, delivery: "stepwise", continuation: {roundId: round.id, cursor: round.deliveryCursor}};
                else if (!domainPending) intent = {requestId, roundId: requestId, delivery: "stepwise"};
            }
            const handled = await active.spinHandler.execute({kind: "spin", sessionId, bet, mode, ...intent, requestId: intent.requestId ?? crypto.randomUUID()}, signal);
            if (handled.status === "not-found") {
                result = handled.committedProgress ? {status: "error", code: "not-found", error: "Session was removed after its committed prefix.", committedProgress: handled.committedProgress} : {status: "not-found"};
            } else if (handled.status === "blocked") {
                result = {status: "blocked", code: handled.status, error: handled.reason, ...(handled.committedProgress ? {committedProgress: handled.committedProgress} : {retryDisposition: "rejected"})};
            } else if (handled.status !== "played") {
                let retryDisposition: "rejected" | "safe-to-retry" | undefined;
                if (["invalid-command", "identity-conflict", "conflict"].includes(handled.status) && !handled.committedProgress) retryDisposition = "rejected";
                else if ("retryDisposition" in handled && handled.retryDisposition === "safe-to-retry") retryDisposition = handled.retryDisposition;
                result = {status: "error", code: handled.status, error: handled.reason, ...(handled.committedProgress ? {committedProgress: handled.committedProgress} : {}),
                    ...(retryDisposition ? {retryDisposition} : {})};
            } else {
                const settledSession = active.spinHandler.getLiveSession(sessionId);
                if (settledSession === undefined) {
                    return {status: "error", error: "The settled Play session is no longer available."};
                }
                // A new/reset session may have won the race while the prior command was settling. The
                // prior command is still valid for its old in-memory stores, but must never overwrite the
                // current Play presentation state with it.
                active.session = settledSession;
                result = {
                    status: "ok",
                    session: this.buildSessionView(
                        sessionId,
                        active.info,
                        handled.state,
                        handled.credits,
                        handled.win,
                        handled.state.roundPayload,
                        settledSession,
                    ),
                };
                result.session.studioRequestId = (handled.state.logicalRound?.entry as {requestId?: string} | undefined)?.requestId ?? handled.requestId;
                const recording = handled.audit ? new ReplayRecorder().describeAudit(handled.audit) : undefined;
                result.session.debug = {...result.session.debug, stateBefore: handled.previousState, requestId: handled.requestId,
                    ...(recording ? {recording, ...(recording.artifact ? {artifact: recording.artifact} : {})} : {auditUnavailableReason: handled.auditUnavailableReason})};
            }
            if (handled.status !== "played" && handled.committedResult && (result.status === "error" || result.status === "blocked")) {
                const prefix = handled.committedResult;
                result.session = this.buildSessionView(sessionId, active.info, prefix.state, prefix.credits, prefix.win, prefix.state.roundPayload, active.session);
                result.session.studioRequestId = (prefix.state.logicalRound?.entry as {requestId?: string} | undefined)?.requestId ?? prefix.requestId;
                const recording = prefix.audit ? new ReplayRecorder().describeAudit(prefix.audit) : undefined;
                result.session.debug = {...result.session.debug, stateBefore: prefix.previousState, requestId: prefix.requestId,
                    ...(recording ? {recording, ...(recording.artifact ? {artifact: recording.artifact} : {})} : {auditUnavailableReason: prefix.auditUnavailableReason})};
            }
        }

        // A round cannot be returned or recorded after an asynchronous predecessor has installed a
        // replacement. This is especially important for portable components: a Wasm session is mutable,
        // so an obsolete response must never be presented as the newer session's own round.
        const recordedSession = "session" in result ? result.session : undefined;
        if (active.kind === "wasm" && recordedSession && intent.requestId) recordedSession.studioRequestId = active.lastRound?.logicalRound?.entry.roundId ?? intent.requestId;
        if (recordedSession) {
            this.recordSettledSession(recordedSession, {
                source: active.kind === "outcomeSource" ? "play-outcome-source" : "play",
                operation: actualOperation,
                projectRoot: active.projectRoot,
                seed: active.seed,
                modeName: active.kind === "outcomeSource" ? active.modeName : undefined,
            }, intent.continuation === undefined);
        }
        if (!this.isActiveSession(active, sessionId)) return {status: "not-found"};
        if (active.kind === "wasm" && intent.requestId && result.status === "ok") active.lastResponse = {requestId: intent.requestId, binding: requestBinding, view: JSON.parse(JSON.stringify(result.session)) as StudioRuntimeSessionView};
        return result;
    }

    // PlayTab's "Find any win" scenario control -- repeats real, authoritative spin() calls (the exact
    // same path a manual Spin click drives) until one actually wins, up to MAX_FIND_SCENARIO_SPINS
    // attempts. Never computes or predicts a win itself: for a "runtime" session, whether to keep
    // searching is decided by handing the engine's own PlayUntilAnyWinStrategy the same live
    // GameSessionHandling spin() just played (see the class doc comment); for a portable WASM session,
    // the settled ABI payout is the authoritative result, even when the component deliberately omits
    // artifact.inspect. An "outcomeSource" session (no live GameSessionHandling to hand it -- see
    // newOutcomeSourceSession()'s own doc comment) reads the equivalent totalWin from its own artifact.
    // Either way,
    // every round along the way -- including the final matching one -- is a genuine settled spin, not a
    // simulated/discarded trial: a search that runs out of attempts still leaves the session sitting on
    // whatever real round it last actually played.
    public findAnyWin(sessionId: string, options: StudioPlaySessionOptions = {}): Promise<StudioPlaySpinResult> {
        const active = this.activeSessionFor(sessionId);
        if (active === undefined) return Promise.resolve({status: "not-found"});
        return this.spinUntilMatch(
            sessionId,
            "find-any-win",
            (session) => !new PlayUntilAnyWinStrategy().canPlayNextSimulationRound(session),
            (artifact) => artifact.totalWin > 0, options.signal, options.onProgress, options.bet, options.mode,
        );
    }

    // PlayTab's "Find symbol win" scenario control -- same real, authoritative search loop as
    // findAnyWin() above, but stops once a round's win actually involves `symbolId` specifically (the
    // chooser's own selected symbol, propagated straight through from the request -- see
    // validatePlayFindSymbolWinRequest.ts). Reuses the engine's own PlayUntilSymbolWinStrategy for a
    // "runtime" session's default configuration (any line/scatter win of this symbol, wilds allowed) --
    // the same primitive AggregateSimulationRunner's own configured play strategies already drive, just
    // pointed at Play's own live session instead of a bulk simulation run. An "outcomeSource" session has
    // no live GameSessionHandling to hand that strategy (see findAnyWin()'s own doc comment), so the
    // equivalent check reads whether the round's own already-computed artifact carries a win for that
    // exact symbolId, straight off RoundRecordWin.symbolId -- never a second win-evaluation pass.
    public findSymbolWin(sessionId: string, symbolId: string, options: StudioPlaySessionOptions = {}): Promise<StudioPlaySpinResult> {
        const active = this.activeSessionFor(sessionId);
        if (active === undefined) return Promise.resolve({status: "not-found"});
        if (active.kind === "wasm") {
            return Promise.resolve({status: "error", error: WASM_SCENARIO_CAPABILITIES.findSymbolWin});
        }
        // PlayUntilSymbolWinStrategy reads isSymbolScatter()/getWinningLines()/getWinningScatters()
        // unconditionally (see its own doc comment) -- calling it against a "runtime" session whose game
        // doesn't actually implement VideoSlotSessionHandling would throw rather than report an honest
        // result, the same reason getAvailableSymbolsIfSupported() feature-detects before ever reading
        // getAvailableSymbols(). Checked up front, before ever spinning: a game this can't work for at all
        // should never burn a real spin finding that out.
        if (this.active !== undefined && this.active.kind === "runtime" && !this.supportsSymbolWinSearch(this.active.session)) {
            return Promise.resolve({status: "error", error: "This game doesn't report per-symbol win details, so Find symbol win isn't available for it."});
        }
        return this.spinUntilMatch(
            sessionId,
            "find-symbol-win",
            (session) => !new PlayUntilSymbolWinStrategy(symbolId).canPlayNextSimulationRound(session as unknown as VideoSlotSessionHandling<string>),
            (artifact) => artifact.wins.some((win) => win.symbolId === symbolId), options.signal, options.onProgress, options.bet, options.mode, symbolId,
        );
    }

    // PlayTab's "Find free games" scenario control -- the canonical shared "custom scenario" abstraction
    // pokie-examples' own custom-scenario dropdown already uses for its "Free games" entry (see that
    // repo's `games/slot-with-free-games/index.ts`, `new PlayFreeGamesStrategy()`): a real, generic
    // PlayStrategy the "@fromstan/pokie" library ships (src/simulation/playstrategy/PlayFreeGamesStrategy.ts),
    // never a Studio-local reimplementation. Same real, authoritative search loop as findAnyWin()/
    // findSymbolWin() above: for a "runtime" session, whether to keep searching is decided by handing the
    // engine's own PlayFreeGamesStrategy the same live GameSessionHandling spin() just played, exactly as
    // findAnyWin() does for PlayUntilAnyWinStrategy; for an "outcomeSource" session (no live
    // GameSessionHandling -- see findAnyWin()'s own doc comment), the equivalent real, already-computed
    // signal is read off that round's own artifact instead -- its `featureEvents`, specifically the
    // "freeGamesTriggered" event buildRoundRecordFromSession derives from the exact same
    // getWonFreeGamesNumber() this strategy itself reads, never a second free-games determination.
    public findFreeGames(sessionId: string, options: StudioPlaySessionOptions = {}): Promise<StudioPlaySpinResult> {
        const active = this.activeSessionFor(sessionId);
        if (active === undefined) return Promise.resolve({status: "not-found"});
        if (active.kind === "wasm") {
            return Promise.resolve({status: "error", error: WASM_SCENARIO_CAPABILITIES.findFreeGames});
        }
        // Same feature-detection-before-ever-spinning reasoning as findSymbolWin() above -- a game whose
        // session doesn't report free-games state at all (an ordinary VideoSlotSessionHandling, no free
        // games mechanics) can never answer this scenario search, so it should never burn a real spin
        // finding that out.
        if (this.active !== undefined && this.active.kind === "runtime" && !this.supportsFreeGamesSearch(this.active.session)) {
            return Promise.resolve({status: "error", error: "This game doesn't support free games, so Find free games isn't available for it."});
        }
        return this.spinUntilMatch(
            sessionId,
            "find-free-games",
            (session) => !new PlayFreeGamesStrategy().canPlayNextSimulationRound(session as unknown as VideoSlotWithFreeGamesSessionHandling),
            (artifact) => (artifact.featureEvents ?? []).some((event) => event.type === "freeGamesTriggered"), options.signal, options.onProgress, options.bet, options.mode,
        );
    }

    // PlayTab's "Find winning free games" scenario control. A trigger screen can settle at 0.00
    // because the feature has not played out yet; this search uses one-click (composite) delivery so
    // every attempt is a complete paid round and the artifact's totalWin includes the feature payout.
    public async findFreeGamesWin(sessionId: string, options: StudioPlaySessionOptions = {}): Promise<StudioPlaySpinResult> {
        const active = this.activeSessionFor(sessionId);
        if (active === undefined) return Promise.resolve({status: "not-found"});
        if (active.kind === "wasm") {
            return Promise.resolve({status: "error", error: WASM_SCENARIO_CAPABILITIES.findFreeGames});
        }
        if (this.active !== undefined && this.active.kind === "runtime" && !this.supportsFreeGamesSearch(this.active.session)) {
            return Promise.resolve({status: "error", error: "This game doesn't support free games, so Find winning free games isn't available for it."});
        }
        if (active.kind !== "runtime") {
            return this.spinUntilMatch(
                sessionId,
                "find-free-games-win",
                () => false,
                (artifact) => (artifact.featureEvents ?? []).some((event) => event.type === "freeGamesTriggered") && artifact.totalWin > 0,
                options.signal, options.onProgress, options.bet, options.mode,
            );
        }
        // A fresh composite (whole-round) spin from an idle session has no settled trigger screen
        // to anchor its audit trail in this fixture. Use the same safe path the Play tab uses:
        // stepwise until the trigger is visible, then one composite continuation to settle the
        // feature. A losing feature is a real paid round, so the search continues from the next one.
        let lastSettled: StudioRuntimeSessionView | undefined;
        for (let attempt = 0; attempt < this.maxFindScenarioSpins; attempt++) {
            if (options.signal?.aborted) {
                return {status: "cancelled", ...(lastSettled === undefined ? {} : {session: lastSettled})};
            }
            const activeBeforeSpin = this.active;
            if (activeBeforeSpin === undefined || sessionId !== this.currentSessionId) return {status: "not-found"};
            let round = await this.spin(sessionId, "find-free-games-win", options.bet, options.mode, {}, options.signal);
            if (options.signal?.aborted) {
                const settled = round.status === "ok" ? round.session : lastSettled;
                return {status: "cancelled", ...(settled === undefined ? {} : {session: settled})};
            }
            if (round.status !== "ok") return round;
            lastSettled = round.session;
            options.onProgress?.(attempt + 1, this.maxFindScenarioSpins);
            if (!this.isActiveSession(activeBeforeSpin, sessionId)) return {status: "not-found"};
            const pending = round.session.logicalRound;
            const triggered = pending?.status === "pending" &&
                pending.subrounds.some(subround => subround.featureEvents.some(event => event.type === "freeGamesTriggered"));
            const triggerPayout = pending?.totalPayout ?? 0;
            if (triggered && pending !== undefined) {
                // A continuation may not resupply bet/mode: the paid entry already fixed them, and
                // the spin handler correctly rejects any continuation that tries to change entry
                // selection or identity.
                round = await this.spin(
                    sessionId,
                    "find-free-games-win",
                    undefined,
                    undefined,
                    {delivery: "composite", continuation: {roundId: pending.roundId, cursor: pending.cursor}},
                    options.signal,
                );
                if (options.signal?.aborted) {
                    const settled = round.status === "ok" ? round.session : lastSettled;
                    return {status: "cancelled", ...(settled === undefined ? {} : {session: settled})};
                }
                if (round.status !== "ok") return round;
                lastSettled = round.session;
            }
            const completed = round.session.logicalRound;
            const artifact = round.session.debug?.artifact;
            const finalPayout = completed?.totalPayout ?? artifact?.totalWin ?? 0;
            const featureWin = finalPayout - triggerPayout;
            const featureTriggered = completed?.subrounds.some(subround => subround.featureEvents.some(event => event.type === "freeGamesTriggered")) ??
                (artifact?.featureEvents ?? []).some((event) => event.type === "freeGamesTriggered");
            if (triggered && featureWin > 0 && featureTriggered) {
                return {
                    ...round,
                    scenario: {
                        operation: "find-free-games-win",
                        attemptedSpins: attempt + 1,
                        maximumSpins: this.maxFindScenarioSpins,
                        matched: true,
                        ...(options.bet === undefined ? {} : {bet: options.bet}),
                        ...(options.mode === undefined ? {} : {mode: options.mode}),
                        ...(round.session.credits === undefined ? {} : {credits: round.session.credits}),
                        // The last free spin can itself be a zero-win screen; the scenario's headline
                        // is the settled paid-round payout, not that screen's own win.
                        win: finalPayout > 0 ? finalPayout : round.session.win,
                    },
                };
            }
        }
        return {status: "error", error: `No winning free-games round was found within ${this.maxFindScenarioSpins} spins.`};
    }

    // Called on a project switch or Studio shutdown -- a genuinely different (or no longer active)
    // project must never leave a previous project's session reachable. Nothing here holds an OS resource
    // (see newSession()'s own doc comment on why materialization is never held past loadGame), so this is
    // just discarding in-memory references, never an async teardown.
    public reset(): Promise<void> {
        return this.releaseActiveRuntime();
    }

    // A Play session is a snapshot of an executable package, not permission
    // to keep executing it after its current path has become a component.
    // Re-resolve only `.wasm` paths so ordinary package-session spins retain
    // their existing no-I/O hot path.
    private async invalidateWasmSession(active: ActiveWasmSession, sessionId: string): Promise<string | undefined> {
        try {
            const project = await this.resolveProject.resolve(active.projectRoot);
            if (!this.isActiveSession(active, sessionId)) return undefined;
            if (project?.type !== "wasm") throw new Error("The active WASM build was replaced by a different project.");
            const current = await this.loadWasmRuntime(active.projectRoot, {nextRandom: () => 0});
            try {
                if (!this.isActiveSession(active, sessionId)) return undefined;
                const integrity = current.manifest.artifact?.sha256;
                if (integrity !== active.integrity) throw new Error("The active WASM build changed after this session was opened. Start a new session to run the replacement.");
            } finally {
                current.dispose();
            }
            return undefined;
        } catch (error) {
            // Revalidation belongs to the session captured at the request boundary. If a newer session
            // arrived while I/O was in flight, leave it untouched; spin() will report the old id missing.
            if (!this.isActiveSession(active, sessionId)) return undefined;
            this.disposeCapturedWasmSession(active, sessionId);
            return `This POKIE WASM component cannot play a game round: ${error instanceof Error ? error.message : String(error)}`;
        }
    }

    private async invalidateUnexpectedWasmSession(active: Exclude<ActiveSession, ActiveWasmSession>, sessionId: string): Promise<string | undefined> {
        try {
            const project = await this.resolveProject.resolve(active.projectRoot);
            if (!this.isActiveSession(active, sessionId)) return undefined;
            if (project?.type !== "wasm") return undefined;
            await this.releaseCapturedActiveSession(active, sessionId);
            return "This POKIE WASM component cannot play a game round until a new WASM session is started.";
        } catch (error) {
            if (!this.isActiveSession(active, sessionId)) return undefined;
            await this.releaseCapturedActiveSession(active, sessionId);
            return `This POKIE WASM component cannot play a game round: ${error instanceof Error ? error.message : String(error)}`;
        }
    }

    private isActiveSession(active: ActiveSession, sessionId: string): boolean {
        return this.active === active && this.currentSessionId === sessionId;
    }

    private disposeCapturedWasmSession(active: ActiveWasmSession, sessionId: string): void {
        if (!this.isActiveSession(active, sessionId)) return;
        this.sessionGeneration++;
        this.active = undefined;
        this.currentSessionId = undefined;
        active.session.dispose();
        active.runtime.dispose();
    }

    private async releaseCapturedActiveSession(active: Exclude<ActiveSession, ActiveWasmSession>, sessionId: string): Promise<void> {
        if (!this.isActiveSession(active, sessionId)) return;
        this.sessionGeneration++;
        this.active = undefined;
        this.currentSessionId = undefined;
        if (active.kind === "runtime") {
            await active.spinHandler.drain();
            await releasePokieGame(active.game).catch(() => undefined);
        }
    }

    private async releaseActiveRuntime(): Promise<void> {
        const active = this.active;
        this.sessionGeneration++;
        this.active = undefined;
        this.currentSessionId = undefined;
        if (active?.kind === "runtime") {
            await active.spinHandler.drain();
            await releasePokieGame(active.game).catch(() => undefined);
        }
        if (active?.kind === "wasm") {
            active.session.dispose();
            active.runtime.dispose();
        }
    }

    private async newWasmSession(project: PokieProject, seed: string | number | undefined, assertCurrent: () => void): Promise<StudioPlaySessionResult> {
        const diagnostic = describeUnsupportedProjectOperation(project, PLAY_OPERATION);
        if (diagnostic !== undefined) return {status: "failed", error: diagnostic.message};
        const sessionSeed = String(seed ?? crypto.randomUUID());
        let runtime: PokieWasmRuntime | undefined;
        try {
            runtime = await this.loadWasmRuntime(project.rootPath, new SeededPokieWasmHost(sessionSeed));
            assertCurrent();
        } catch (error) {
            runtime?.dispose();
            return this.fail(error, project.rootPath);
        }
        try {
            const manifest = runtime.manifest;
            const integrity = manifest.artifact?.sha256;
            if (integrity === undefined) throw new Error("This WASM component is inspection-only; rebuild it as a canonical runnable artifact.");
            const sessionId = crypto.randomUUID();
            const active: ActiveWasmSession = {
                kind: "wasm",
                info: {id: manifest.component.id, name: manifest.component.name ?? manifest.component.id, version: manifest.component.version},
                runtime,
                session: runtime.createSession(sessionSeed),
                projectRoot: project.rootPath,
                seed: sessionSeed,
                integrity,
            };
            this.active = active;
            this.currentSessionId = sessionId;
            const state = this.canSerializeWasm(active) ? active.session.serialize() : undefined;
            return {
                status: "ok",
                session: {
                    ...active.session.getInitialData?.(),
                    logicalRoundDeliverySupported: active.session.getInitialData !== undefined,
                    sessionId,
                    game: active.info,
                    credits: state?.credits ?? 1000,
                    scenarioCapabilities: WASM_SCENARIO_CAPABILITIES,
                    debug: state === undefined ? {} : {stateAfter: state},
                },
            };
        } catch (error) {
            runtime.dispose();
            return this.fail(error, project.rootPath);
        }
    }

    private activeSessionFor(sessionId: string): ActiveSession | undefined {
        return this.active !== undefined && this.currentSessionId === sessionId ? this.active : undefined;
    }

    private supportsSymbolWinSearch(session: GameSessionHandling): boolean {
        const candidate = session as Partial<VideoSlotSessionHandling<string>>;
        return (
            typeof candidate.isSymbolScatter === "function" &&
            typeof candidate.getWinningLines === "function" &&
            typeof candidate.getWinningScatters === "function" &&
            typeof candidate.getSymbolsCombination === "function"
        );
    }

    private supportsFreeGamesSearch(session: GameSessionHandling): boolean {
        const candidate = session as Partial<GameWithFreeGamesSessionHandling>;
        return (
            typeof candidate.getWonFreeGamesNumber === "function" &&
            typeof candidate.getFreeGamesNum === "function" &&
            typeof candidate.getFreeGamesSum === "function" &&
            typeof candidate.getFreeGamesBank === "function"
        );
    }

    private async spinUntilMatch(
        sessionId: string,
        operation: "find-any-win" | "find-symbol-win" | "find-free-games" | "find-free-games-win",
        matchesLiveSession: (session: GameSessionHandling) => boolean,
        matchesArtifact: (artifact: RoundRecordJson) => boolean,
        signal?: AbortSignal,
        onProgress?: (attemptedSpins: number, maximumSpins: number) => void,
        bet?: number,
        mode?: string,
        symbolId?: string,
        delivery?: "stepwise" | "composite",
    ): Promise<StudioPlaySpinResult> {
        let lastSettledSession: StudioRuntimeSessionView | undefined;
        for (let attempt = 0; attempt < this.maxFindScenarioSpins; attempt++) {
            if (signal?.aborted) {
                return {status: "cancelled", ...(lastSettledSession === undefined ? {} : {session: lastSettledSession})};
            }
            const active = this.active;
            if (active === undefined || sessionId !== this.currentSessionId) {
                return {status: "not-found"};
            }

            const round = await this.spin(sessionId, operation, bet, mode, delivery === undefined ? {} : {delivery}, signal);
            if (signal?.aborted) {
                const settledSession = round.status === "ok" ? round.session : lastSettledSession;
                return {status: "cancelled", ...(settledSession === undefined ? {} : {session: settledSession})};
            }
            if (round.status !== "ok") {
                return round;
            }
            lastSettledSession = round.session;
            onProgress?.(attempt + 1, this.maxFindScenarioSpins);
            // Progress callbacks may cancel or replace the active project synchronously. The settled
            // round remains committed, but it must not become a successful scenario result afterward.
            if (signal?.aborted) return {status: "cancelled", session: lastSettledSession};
            if (!this.isActiveSession(active, sessionId)) return {status: "not-found"};

            let matched: boolean;
            if (active.kind === "runtime") {
                const artifact = round.session.debug?.artifact;
                // A composite search owns a complete logical round, so its artifact's totalWin already
                // includes every free-game screen. A missing artifact is a non-match, not a false
                // success from the trigger screen.
                matched = delivery === "composite"
                    ? artifact !== undefined && matchesArtifact(artifact)
                    : matchesLiveSession(active.session);
            } else if (active.kind === "wasm") {
                matched = (round.session.win ?? 0) > 0;
            } else {
                matched = round.session.debug?.artifact !== undefined && matchesArtifact(round.session.debug.artifact);
            }
            if (matched) {
                return {
                    ...round,
                    scenario: {
                        operation,
                        ...(symbolId === undefined ? {} : {symbolId}),
                        attemptedSpins: attempt + 1,
                        maximumSpins: this.maxFindScenarioSpins,
                        matched: true,
                        ...(bet === undefined ? {} : {bet}),
                        ...(mode === undefined ? {} : {mode}),
                        ...(round.session.credits === undefined ? {} : {credits: round.session.credits}),
                        ...(round.session.win === undefined ? {} : {win: round.session.win}),
                    },
                };
            }
        }

        return {
            status: "error",
            error: `No matching round was found within ${this.maxFindScenarioSpins} spins.`,
        };
    }

    // The "outcomeLibrary"/"stakeAdapter" counterpart to the materialize-and-load path above -- reached
    // only once newSession() has already resolved `project` to one of those two types (see this class's
    // own doc comment). A resolved "stakeAdapter" project has no PreGeneratedOutcomeSourcing-style draw
    // contract at all (see OUTCOME_SOURCE_SAMPLE_CAPABILITY's own doc comment) -- describeUnsupportedProjectOperation
    // catches that here, honestly, before ever reading a single file, the same structured diagnostic every
    // other POKIE surface (ServeCommand, the Outcome Library sample route) already gives for it. A resolved
    // "outcomeLibrary" project plays `modeName` -- a real mode from the manifest's own list, resolved via
    // resolveOutcomeLibraryModeName (defaulting to the manifest's own first mode when the caller doesn't
    // request one, same as before Play had a mode picker at all) -- through a real
    // OutcomeLibraryFolderOutcomeSource -- the exact same selector class
    // PreGeneratedSpinCommandHandler/sampleOutcomeSourceProject already use in production -- never
    // loadPokieGame, never a regenerated game-model draw.
    private async newOutcomeSourceSession(project: PokieProject, seed?: string | number, modeName?: string, assertCurrent: () => void = () => undefined, startingCredits?: number): Promise<StudioPlaySessionResult> {
        const diagnostic = describeUnsupportedProjectOperation(project, OUTCOME_SOURCE_SAMPLE_OPERATION);
        if (diagnostic !== undefined) {
            return {status: "failed", error: diagnostic.message};
        }
        if (typeof seed === "string" && seed.trim().length === 0) {
            return {
                status: "failed",
                error: '"seed" must be a non-empty string for an exactly replayable outcome-library Play session. Omit it for an unseeded best-effort session.',
            };
        }

        let bundleGame: {id: string; name: string; version: string};
        let resolvedModeName: string;
        try {
            const manifest = await this.outcomeLibraryReader.readIndex(project.rootPath);
            if (manifest.modes.length === 0) {
                return {status: "failed", error: `"${project.rootPath}" has no outcome-library modes to play.`};
            }
            bundleGame = manifest.game;
            resolvedModeName = resolveOutcomeLibraryModeName(manifest.modes, modeName);
            assertCurrent();
        } catch (error) {
            return this.fail(error);
        }

        const sessionId = crypto.randomUUID();
        // Native outcome-library sessions use the same derived-per-round algorithm as the public server,
        // simulation and CLI replay.  A seeded stream is deterministic too, but would not make a round's
        // portable (seed, round, mode) provenance interchangeable with those public surfaces.
        this.active = {
            kind: "outcomeSource",
            info: bundleGame,
            outcomeSource: new OutcomeLibraryFolderOutcomeSource(project.rootPath, resolvedModeName),
            roundsPlayed: 0,
            credits: startingCredits ?? 0,
            projectRoot: project.rootPath,
            seed,
            modeName: resolvedModeName,
        };
        this.currentSessionId = sessionId;

        return {status: "ok", session: this.buildOutcomeSourceSessionView(sessionId, this.active, undefined)};
    }

    // Draws exactly one real outcome per call from the bundle's own mode this session was created against
    // (see newOutcomeSourceSession) -- a bundle rewritten mid-draw surfaces as PreGeneratedOutcomeSourceConflictError
    // (see OutcomeLibraryFolderOutcomeSource's own doc comment), reported the same honest "error" way any
    // other draw failure is, never silently retried. `active.credits` is mutated in place: Studio's own
    // running ledger over this draw's real stake/totalWin, the only place this bundle-backed session's
    // "credits" figure lives at all (see the class doc comment).
    private async spinOutcomeSource(sessionId: string, active: ActiveOutcomeSourceSession): Promise<StudioPlaySpinResult> {
        let roundRecord: RoundRecord;
        let replay: PreGeneratedRoundReplayDescriptor | undefined;
        try {
            const nextRound = active.roundsPlayed + 1;
            const startedAt = Date.now();
            const randomSource: WeightedOutcomeRandomSource =
                active.seed === undefined
                    ? new SecureWeightedOutcomeRandomSource()
                    : new SeededWeightedOutcomeRandomSource(deriveDeterministicSeed(String(active.seed), nextRound));
            const selection = await active.outcomeSource.drawOutcome(randomSource);
            roundRecord = selection.outcome.record;
            if (active.seed !== undefined) {
                replay = {
                    game: active.info,
                    libraryId: selection.libraryId,
                    libraryHash: selection.libraryHash,
                    modeName: active.modeName,
                    selectionAlgorithm: "derived-round-seed-v1",
                    seed: String(active.seed),
                    round: nextRound,
                    outcomeId: selection.outcome.id,
                    weight: selection.outcome.weight,
                    totalWin: roundRecord.totalWin,
                    payoutMultiplier: roundRecord.payoutMultiplier,
                    stake: roundRecord.stake,
                    screen: roundRecord.screen.map((row) => [...row]),
                    artifact: roundRecord,
                    timestamp: startedAt,
                    durationMs: Date.now() - startedAt,
                };
            }
            // Studio serializes one Play request at a time; Object.assign keeps this post-await
            // session update explicit without presenting a stale read/write expression to lint.
            Object.assign(active, {roundsPlayed: nextRound});
        } catch (error) {
            return {status: "error", error: error instanceof Error ? error.message : String(error)};
        }

        active.credits = active.credits - roundRecord.stake + roundRecord.totalWin;

        return {status: "ok", session: this.buildOutcomeSourceSessionView(sessionId, active, roundRecord, replay)};
    }

    private fail(error: unknown, projectRoot = "the selected project"): StudioPlaySessionResult {
        if (error instanceof ProjectTargetMalformedError && error.targetType === "parWorkbook") {
            return {status: "failed", error: describeRuntimePackageLoadError(projectRoot, error).message};
        }
        return {status: "failed", error: error instanceof Error ? error.message : String(error)};
    }

    // Builds a StudioRuntimeSessionView straight off the real, in-process PokieSessionState this call
    // actually produced -- never round-tripped through JSON/fetch first (there is no HTTP boundary here
    // to cross). `debug` is always attached (never gated behind a debug-mode toggle) -- Play's entire
    // point is showing the real round it just played (see the class doc comment), never a version of it
    // with the artifact withheld.
    private buildSessionView(
        sessionId: string,
        manifest: {id: string; name: string; version: string},
        state: PokieSessionState,
        credits: number,
        win: number | undefined,
        serializedPayload: Record<string, unknown> | undefined,
        session: GameSessionHandling,
    ): StudioRuntimeSessionView {
        const view = (
            serializedPayload !== undefined
                // A serializer owns its presentation fields, but SpinCommandHandler's settled `win`
                // is the authoritative amount for this particular round.  Some serializers expose
                // a stale or intentionally partial `win` field; letting it overwrite `handled.win`
                // made Replay's Session Spin list disagree with the recorded RoundRecord.
                ? {...serializedPayload, sessionId, game: manifest, credits, ...(win !== undefined ? {win} : {})}
                : {
                    sessionId,
                    game: manifest,
                    bet: state.bet,
                    credits,
                    ...(win !== undefined ? {win} : {}),
                    ...captureCoordinatePublicPayload(state, state.screen !== undefined ? {screen: state.screen} : {}),
                }
        ) as StudioRuntimeSessionView;

        if (state.logicalRound) {
            view.logicalRound = projectLogicalRound(state.logicalRound);
            if (view.logicalRound.currentStep) {
                view.reelsSymbols = view.logicalRound.currentStep.screen;
                view.screen = view.logicalRound.currentStep.screen.map(reel => [...reel]);
                view.totalWin = view.logicalRound.currentStep.totalWin;
            }
        }
        view.logicalRoundDeliverySupported = SessionRuntime.supportsLogicalRoundDelivery(session) && (this.active?.kind !== "runtime" || this.active.game.supportsLogicalRoundDelivery?.() !== false);
        view.logicalRoundDurability = "process-only";
        const availableSymbols = this.getAvailableSymbolsIfSupported(session);
        if (availableSymbols !== undefined) {
            view.availableSymbols = availableSymbols;
        }

        // Feature-detect the shared scenario controls before the user can launch one. Without this,
        // "Find free games" stayed enabled for an ordinary game with no free-games mechanics; clicking
        // it created a doomed durable job whose recovery text ("cannot resume after restart") was the
        // only thing shown, even though nothing had restarted. A present key disables that control and
        // explains why; Spin remains available.
        const scenarioCapabilities: NonNullable<StudioRuntimeSessionView["scenarioCapabilities"]> = {};
        if (!this.supportsSymbolWinSearch(session)) {
            scenarioCapabilities.findSymbolWin = "This game doesn't report per-symbol win details, so Find symbol win isn't available for it.";
        }
        if (!this.supportsFreeGamesSearch(session)) {
            scenarioCapabilities.findFreeGames = "This game doesn't support free games, so Find free games isn't available for it.";
        }
        if (Object.keys(scenarioCapabilities).length > 0) {
            view.scenarioCapabilities = {...view.scenarioCapabilities, ...scenarioCapabilities};
        }

        const debugData =
            state.initialDebugPayload !== undefined || state.roundDebugPayload !== undefined
                ? {...state.initialDebugPayload, ...state.roundDebugPayload}
                : undefined;

        view.debug = {
            stateAfter: state,
            ...(debugData !== undefined ? {debugData} : {}),
            ...this.projectRoundRecord(state),
        };

        return view;
    }

    // A single Play request can settle a complete multi-screen paid round (the composite/one-click
    // delivery). The Replay tab expects every screen of that round to be separately inspectable -- the
    // recorder's own contract says so -- but the settled session only carries the final screen. Split it
    // back into one recorded entry per subround, preserving the final session's full audit/debug payload
    // for the last screen and recording earlier screens from their own real subround data.
    //
    // Stepwise delivery already records each screen as it settles. In that path the earlier screens are
    // already in the recorder, so we deliberately do not replace them with the reconstructed view (which
    // has no state-before/state-after of its own). `hasScreen` is the cheap identity check for that.
    private recordSettledSession(
        session: StudioRuntimeSessionView,
        provenance: StudioRoundProvenance,
        startedRound: boolean,
    ): void {
        const round = session.logicalRound;
        if (round === undefined || round.subrounds.length <= 1) {
            this.roundRecorder.record(session, provenance);
            return;
        }
        const lastIndex = round.subrounds.length - 1;
        for (let index = 0; index <= lastIndex; index++) {
            const cursor = index + 1;
            if (index < lastIndex && this.roundRecorder.hasScreen(session.sessionId, round.roundId, cursor)) {
                continue;
            }
            if (index === lastIndex) {
                this.roundRecorder.record(session, provenance);
                continue;
            }
            this.roundRecorder.record(this.buildRecordedScreenView(session, index, startedRound && index === 0), provenance);
        }
    }

    private buildRecordedScreenView(
        session: StudioRuntimeSessionView,
        index: number,
        carriesRoundStartState: boolean,
    ): StudioRuntimeSessionView {
        const round = session.logicalRound!;
        const subround = round.subrounds[index]!;
        const partialSubrounds = round.subrounds.slice(0, index + 1);
        const totalStake = partialSubrounds.reduce((sum, item) => sum + item.stake, 0);
        const totalWin = partialSubrounds.reduce((sum, item) => sum + item.win, 0);
        const totalPayout = partialSubrounds.reduce((sum, item) => sum + item.payout, 0);
        const isLast = index === round.subrounds.length - 1;
        const recording = session.debug?.recording;
        return {
            ...session,
            ...(subround.screen === undefined ? {} : {screen: subround.screen.map(reel => [...reel])}),
            win: subround.win,
            credits: subround.credits,
            logicalRound: {
                roundId: round.roundId,
                cursor: index + 1,
                mathematicalCursor: index + 1,
                mathematicalStatus: isLast ? round.mathematicalStatus : "pending",
                stageCursor: 0,
                status: isLast ? round.status : "pending",
                entry: round.entry,
                totalStake,
                totalWin,
                totalPayout,
                subrounds: partialSubrounds,
            },
            debug: {
                ...(recording === undefined ? {} : {recording}),
                // The round-start snapshot is the one earlier screen whose before-state we actually
                // hold on a one-click completion. A continuation's trigger was already recorded
                // stepwise with its own richer state, so this is false there.
                ...(carriesRoundStartState && session.debug?.stateBefore !== undefined ? {stateBefore: session.debug.stateBefore} : {}),
                ...(carriesRoundStartState && session.debug?.stateAfter !== undefined ? {stateAfter: session.debug.stateAfter} : {}),
                artifactUnavailableReason:
                    "This screen is part of a completed paid round. The full round record is attached to the final screen; the grid, stake and win on this screen are recorded values.",
            },
        };
    }

    // Feature-detected the same way captureScreen.ts's own getSymbolsCombination() check is -- not every
    // GameSessionHandling is a VideoSlotConfigDescribing (see the class doc comment's own "full capture"
    // reasoning for why that's never assumed), so this reads the real, game-reported symbol list only when
    // the session actually exposes one, rather than fabricating or omitting it silently either way.
    private getAvailableSymbolsIfSupported(session: GameSessionHandling): string[] | undefined {
        if (typeof (session as Partial<VideoSlotSessionHandling<string>>).getAvailableSymbols !== "function") {
            return undefined;
        }
        return (session as VideoSlotSessionHandling<string>).getAvailableSymbols();
    }

    // Shared by every buildSessionView() call -- state.roundRecord/roundRecordUnavailableReason are
    // mutually exclusive (see PokieSessionState's own doc comment), so exactly one of `artifact`/
    // `artifactUnavailableReason` ever ends up on the built view, never both and never neither once a
    // "full" capture (always on for Play) has run at all.
    private projectRoundRecord(state: PokieSessionState): {artifact?: RoundRecordJson} | {artifactUnavailableReason?: string} {
        if (state.roundRecord !== undefined) {
            return {artifact: new PokieJsonRoundRecordProjector().project(state.roundRecord)};
        }
        if (state.roundRecordUnavailableReason !== undefined) {
            return {artifactUnavailableReason: state.roundRecordUnavailableReason};
        }
        return {};
    }

    private canSerializeWasm(active: ActiveWasmSession): boolean {
        return active.runtime.manifest.capabilities.includes("runtime.serialize");
    }

    private canInspectWasmRound(active: ActiveWasmSession): boolean {
        return active.runtime.manifest.capabilities.includes("artifact.inspect");
    }

    // A canonical round faithfully exposes the data the portable ABI actually
    // settles. It deliberately does not invent individual line/scatter wins,
    // feature events, or authored bet modes: those details are not part of
    // the current portable round contract. The ordinary inspector still gets
    // a real RoundRecord-shaped outcome, state snapshots where declared,
    // and an explicit boundary in debug data.
    private buildWasmSessionView(active: ActiveWasmSession, sessionId: string, round: PokieWasmRound, stateBefore?: unknown, stateAfter?: unknown): StudioRuntimeSessionView {
        const artifact = this.canInspectWasmRound(active) ? this.projectWasmRoundRecord(active, sessionId, round) : undefined;
        return {...active.session.getInitialData?.(), ...round.network, logicalRoundDeliverySupported: active.session.getInitialData !== undefined,
            sessionId, game: active.info, credits: round.credits, bet: round.network?.bet ?? round.stake, win: round.win ?? round.payout,
            stake: round.stake, payout: round.payout, sequenceSelections: round.sequenceSelections, sequenceStatistics: round.sequenceStatistics,
            weightedBonusStatistics: round.weightedBonusStatistics,
            ...(round.logicalRound ? {logicalRound: projectLogicalRound(round.logicalRound), logicalRoundDurability: "process-only" as const} : {}),
            screen: round.screen.map(reel => [...reel]), scenarioCapabilities: WASM_SCENARIO_CAPABILITIES,
            debug: {...(stateBefore === undefined ? {} : {stateBefore}), ...(stateAfter === undefined ? {} : {stateAfter}),
                ...(artifact ? {artifact} : {artifactUnavailableReason: "This WASM runtime does not declare artifact.inspect, so Studio cannot expose a round record view."})},};
    }

    private projectWasmRoundRecord(active: ActiveWasmSession, sessionId: string, round: PokieWasmRound): RoundRecordJson {
        return projectPokieWasmRoundRecord(round, {game: active.info, pokieVersion: this.pokieVersion,
            ...(active.runtime.manifest.artifact?.configurationHash ? {configHash: active.runtime.manifest.artifact.configurationHash} : {})},
        `wasm:${active.integrity}:${sessionId}:${round.sequence}`, active.runtime.manifest.capabilities);
    }

    // Builds the outcome-source counterpart to buildSessionView() above -- `artifact` is undefined exactly
    // once, for the view newOutcomeSourceSession() returns before any draw has happened yet (mirrors
    // buildSessionView()'s own initial call, whose `win`/`screen` are equally absent before a first spin).
    // Unlike buildSessionView(), there is never an `artifactUnavailableReason` case here: a drawn
    // WeightedOutcome always carries a real RoundRecord (see that type's own doc comment) -- so this
    // never fabricates an artifact, and never has to explain a missing one either. `bet`/`win`/`screen` are
    // read straight off that same real, already-hashed artifact -- never a second calculation path.
    private buildOutcomeSourceSessionView(
        sessionId: string,
        active: ActiveOutcomeSourceSession,
        roundRecord: RoundRecord | undefined,
        replay?: PreGeneratedRoundReplayDescriptor,
    ): StudioRuntimeSessionView {
        const view = {
            sessionId,
            game: active.info,
            credits: active.credits,
            ...(roundRecord !== undefined
                ? {bet: roundRecord.stake, win: roundRecord.totalWin, screen: roundRecord.screen.map((row) => [...row])}
                : {}),
            ...(replay === undefined ? {} : {replay}),
        } as StudioRuntimeSessionView;

        if (roundRecord !== undefined) {
            view.debug = {artifact: new PokieJsonRoundRecordProjector().project(roundRecord)};
        }

        return view;
    }
}
