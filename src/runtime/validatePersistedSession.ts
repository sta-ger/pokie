import {validateWeightedBonusObservation} from "../session/videoslot/authored/WeightedBonus.js";
import type {ConvertableToSessionState} from "../session/ConvertableToSessionState.js";
import {sequenceSelectionsEqual} from "../roundrecord/validateSequenceSelections.js";
import type {ReelSequenceSelection} from "../session/videoslot/combinations/WeightedSequenceVariant.js";
import {SessionRuntime} from "./SessionRuntime.js";
import {cloneSessionData} from "./internal/cloneSessionData.js";
import {restoreFeatureState} from "../server/session/restoreFeatureState.js";
import {validateLogicalRound} from "./LogicalRound.js";
import {captureCoordinatePublicPayload} from "../server/session/internal/captureCoordinatePublicPayload.js";
import {ScreenProjection} from "../session/videoslot/coordinates/ScreenProjection.js";
import type {LiveSessionAuthority, LiveSnapshotPolicy} from "./internal/LiveSessionAuthority.js";
import {RoundRecordValidator} from "../roundrecord/RoundRecordValidator.js";
import {isSessionStateRestorable, resolveSessionStateSchema, sessionStateSchemasMatch, type SessionStateSchema} from "../session/SessionStateRestoring.js";
import {validateExecutableState} from "./validateExecutableState.js";
import type {PokieGame} from "../gamepackage/PokieGame.js";
import type {PokieSessionState} from "../server/session/PokieSessionState.js";
import {resolveGameSessionIdentity} from "./GameSessionIdentity.js";

type GameSessionHandlingWithState = import("../session/GameSessionHandling.js").GameSessionHandling & ConvertableToSessionState;

export function validatePersistedSession(value: unknown, game: PokieGame, live?: LiveSessionAuthority, sessionId?: string): {status: "incompatible-state" | "corrupt-state" | "restoration-unsupported"; reason: string} | undefined {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return {status: "corrupt-state", reason: "Session state must be an object."};
    const state = value as PokieSessionState;
    let expected: ReturnType<typeof resolveGameSessionIdentity>;
    try {
        expected = resolveGameSessionIdentity(game);
    } catch (error) {
        return {status: "incompatible-state", reason: error instanceof Error ? error.message : String(error)};
    }
    if (state.identity === undefined) return {status: "incompatible-state", reason: "Session has no game/model/schema identity. Explicitly create a new session; legacy snapshots cannot prove compatibility."};
    if (state.identity === null || typeof state.identity !== "object" || Array.isArray(state.identity)) return {status: "corrupt-state", reason: "Invalid session identity."};
    for (const key of ["gameId", "compatibilityVersion", "stateSchemaVersion", "modelHash"] as const) {
        if (state.identity[key] !== expected[key]) return {status: "incompatible-state", reason: `Session ${key} does not match the selected game.`};
    }
    if (!Number.isFinite(state.bet) || state.bet <= 0 || !Number.isFinite(state.win) || state.win < 0 ||
        !Number.isFinite(state.credits) || (state.credits as number) < 0 ||
        (state.screen !== undefined && (!Array.isArray(state.screen) || !state.screen.every(Array.isArray))) ||
        (state.executionState !== "live-only" && state.executionState !== "durably-restorable") ||
        (state.executionState === "durably-restorable" && state.featureState === undefined)) {
        return {status: "corrupt-state", reason: "Session contains invalid or missing executable/observable fields."};
    }
    try {
        if (state.coordinates !== undefined) {
            const expectedScreen = new ScreenProjection(state.coordinates.geometry).project(state.coordinates.generatedScreen, "visible");
            if (JSON.stringify(expectedScreen) !== JSON.stringify(state.screen)) throw new Error("Persisted viewport does not match generated coordinate evidence.");
            if (state.roundPayload) captureCoordinatePublicPayload(state, state.roundPayload);
            if (state.roundRecord && (JSON.stringify(state.roundRecord.geometry) !== JSON.stringify(state.coordinates.geometry) ||
                JSON.stringify(state.roundRecord.generatedScreen) !== JSON.stringify(state.coordinates.generatedScreen))) throw new Error("Persisted round-record coordinate evidence differs from session capture.");
        }
        let schema = state.stateSchema;
        const visitedSchemas = new Set<unknown>();
        while (schema && "base" in schema) {
            if (visitedSchemas.has(schema)) throw new Error("Cyclic executable state schema.");
            visitedSchemas.add(schema);
            schema = schema.base;
        }
        if (schema?.kind === "seeded-video-slot" && schema.screenGeometry && !new ScreenProjection(schema.screenGeometry).isIdentity() &&
            JSON.stringify(new ScreenProjection(schema.screenGeometry).getGeometry()) !== JSON.stringify(state.coordinates?.geometry)) throw new Error("Persisted coordinate contract is missing or differs from its schema.");
    } catch (error) {
        return {status: "corrupt-state", reason: String(error)};
    }
    for (const key of ["initialPayload", "roundPayload", "initialDebugPayload", "roundDebugPayload"] as const) {
        if (state[key] !== undefined && (typeof state[key] !== "object" || state[key] === null || Array.isArray(state[key]))) return {status: "corrupt-state", reason: `Invalid ${key}.`};
    }
    if (state.capturePolicy !== undefined && (typeof state.capturePolicy !== "object" || state.capturePolicy === null ||
        state.capturePolicy.version !== 1 || !["partial", "full"].includes(state.capturePolicy.mode) || typeof state.capturePolicy.captureDebugPayloads !== "boolean")) {
        return {status: "corrupt-state", reason: "Invalid session capture policy."};
    }
    if (state.roundRecordUnavailableReason !== undefined && typeof state.roundRecordUnavailableReason !== "string") return {status: "corrupt-state", reason: "Invalid round record diagnostic."};
    if (state.roundRecord !== undefined && new RoundRecordValidator().validate(state.roundRecord).length > 0) return {status: "corrupt-state", reason: "Invalid captured round record."};
    if (state.logicalRound !== undefined) {
        const invalid = validateLogicalRound(state.logicalRound);
        if (invalid) return {status: "corrupt-state", reason: invalid};
        // A portable logical round may intentionally retain only its SessionCommand entry (no repository
        // identity). Enforce session ownership only when the entry actually names one; otherwise the
        // round belongs to the state that retained it, exactly as a direct SessionRuntime round does.
        const entrySession = (state.logicalRound.entry as {sessionId?: string}).sessionId;
        if (sessionId !== undefined && entrySession !== undefined && entrySession !== sessionId) return {status: "corrupt-state", reason: "Retained logical round belongs to another session."};
        const last = state.logicalRound.subrounds[state.logicalRound.cursor - 1];
        if (last.win !== state.win || last.credits !== state.credits || ((last.finalScreen ?? last.screen) !== undefined && JSON.stringify(last.finalScreen ?? last.screen) !== JSON.stringify(state.screen))) return {status: "corrupt-state", reason: "Retained logical output differs from executable capture."};
        let schema = state.stateSchema;
        let feature = state.featureState as {base?: unknown; freeGamesNum?: number; freeGamesSum?: number; remaining?: number; executed?: number; bonus?: {selection?: unknown}; active?: boolean; entryBet?: number; lastOutcome?: {kind?: string}} | undefined;
        let pending = false;
        let known = schema?.kind !== "custom";
        while (schema && "base" in schema) {
            if (schema.kind === "feature-chains") {
                pending ||= (feature?.remaining ?? 0) > 0;
                if (schema.rules.weightedBonus) {
                    const selection = (feature as {bonus?: {selection?: {context: string}}})?.bonus?.selection;
                    const events = last.artifacts?.[last.artifacts.length - 1]?.featureEvents;
                    const observation = events?.find(event => event.type === "featureChains")?.data?.weightedBonus;
                    if (selection && selection.context !== `logical:${state.logicalRound.id}`) return {status: "corrupt-state", reason: "Weighted bonus identity differs from retained logical round."};
                    try {
                        validateWeightedBonusObservation(feature!, observation);
                    } catch (error) {
                        return {status: "corrupt-state", reason: (error as Error).message};
                    }
                }
            }
            if (schema.kind === "free-games") pending ||= (feature?.freeGamesNum ?? 0) < (feature?.freeGamesSum ?? 0);
            if (schema.kind === "lock-and-spin") {
                pending ||= feature?.active === true;
            }
            feature = feature?.base as typeof feature;
            schema = schema.base;
            if (schema.kind === "custom") known = false;
        }
        const selections = (feature as {sequenceState?: {context?: string; selections?: ReelSequenceSelection[]}} | undefined)?.sequenceState;
        if (selections && (selections.context !== `logical:${state.logicalRound.id}` || !sequenceSelectionsEqual(selections.selections, last.artifacts?.[last.artifacts.length - 1]?.sequenceSelections))) return {status: "corrupt-state", reason: "Weighted selections differ from retained logical round."};
        if (known && state.logicalRound.mathematicalStatus !== "exhausted" && (state.logicalRound.mathematicalStatus === "pending") !== pending) return {status: "corrupt-state", reason: "Logical progress differs from executable feature progress."};
        if (state.logicalRound.bet !== state.bet) return {status: "corrupt-state", reason: "Logical entry bet differs from executable selection."};
    }
    if (state.chargedEntry !== undefined && (!state.chargedEntry || typeof state.chargedEntry !== "object" || Array.isArray(state.chargedEntry) ||
        !Number.isFinite(state.chargedEntry.bet) || state.chargedEntry.bet <= 0 ||
        (state.chargedEntry.mode !== undefined && (typeof state.chargedEntry.mode !== "string" || !state.chargedEntry.mode)))) return {status: "corrupt-state", reason: "Invalid charged entry."};
    if (state.logicalRound && state.chargedEntry && (state.chargedEntry.bet !== state.logicalRound.bet || state.chargedEntry.mode !== state.logicalRound.mode)) return {status: "corrupt-state", reason: "Charged entry differs from retained logical entry."};
    // Ordinary delivery has no LogicalRound envelope. Its charged entry is equally authoritative;
    // current selection can change without changing the denomination or attribution of a feature.
    const entry = state.logicalRound ?? state.chargedEntry;
    let entrySchema = state.stateSchema;
    let entryFeature = state.featureState as {base?: unknown; active?: boolean; remaining?: number; executed?: number; bonus?: {selection?: unknown}; entryBet?: number; chargedBetModeId?: string; lastOutcome?: {kind?: string}} | undefined;
    while (entrySchema && "base" in entrySchema) {
        if (entrySchema.kind === "feature-chains" && entrySchema.rules.weightedBonus) {
            const payload = state.roundPayload?.featureChains as {weightedBonus?: unknown} | undefined;
            // A full logical round record folds every subround's events at the top level.
            // Its final canonical step, rather than the first entry event, owns current progress.
            const steps = state.roundRecord?.steps;
            const artifact = steps?.[steps.length - 1]?.featureEvents?.find(event => event.type === "featureChains")?.data?.weightedBonus;
            try {
                // Partial capture retains serializer observations; full capture also has a round record.
                // A logical envelope was checked above. Every retained copy must agree.
                if (state.roundPayload) validateWeightedBonusObservation(entryFeature!, payload?.weightedBonus);
                else if (!state.logicalRound) validateWeightedBonusObservation(entryFeature!, artifact);
                if (state.roundRecord) validateWeightedBonusObservation(entryFeature!, artifact);
            } catch (error) {
                return {status: "corrupt-state", reason: (error as Error).message};
            }
        }
        if (entrySchema.kind === "feature-chains" && (entryFeature?.remaining ?? 0) > 0 && entryFeature?.entryBet !== (entry?.bet ?? state.bet)) return {status: "corrupt-state", reason: "Respin entry denomination differs from retained charged entry."};
        if (entrySchema.kind === "lock-and-spin" && (entryFeature?.active || entryFeature?.lastOutcome?.kind === "completed") && entryFeature.entryBet !== (entry?.bet ?? state.bet)) return {status: "corrupt-state", reason: "LockAndSpin entry denomination differs from retained charged entry."};
        if (entrySchema.kind === "bet-modes" && entry?.mode !== undefined && entryFeature?.chargedBetModeId !== entry.mode) return {status: "corrupt-state", reason: "Charged bet mode differs from retained entry attribution."};
        entryFeature = entryFeature?.base as typeof entryFeature;
        entrySchema = entrySchema.base;
    }
    if (state.logicalRoundIds !== undefined && (!Array.isArray(state.logicalRoundIds) || new Set(state.logicalRoundIds).size !== state.logicalRoundIds.length || state.logicalRoundIds.some(id => typeof id !== "string" || !id.trim() || id.includes("\0")) || (state.logicalRound !== undefined && !state.logicalRoundIds.includes(state.logicalRound.id)))) return {status: "corrupt-state", reason: "Invalid retained logical entry identities."};
    if (state.logicalRoundDeliverySupported !== undefined && typeof state.logicalRoundDeliverySupported !== "boolean") return {status: "corrupt-state", reason: "Invalid logical delivery capability."};
    const statistics = state.logicalRoundStatistics;
    if (statistics !== undefined && (!statistics || !Number.isSafeInteger(statistics.rounds) || statistics.rounds < 0 || !Number.isSafeInteger(statistics.steps) || statistics.steps < statistics.rounds || ![statistics.totalStake, statistics.totalWin].every(n => Number.isFinite(n) && n >= 0))) return {status: "corrupt-state", reason: "Invalid logical-round statistics."};
    const capabilities = state.commandCapabilities;
    if (capabilities === undefined || capabilities === null || typeof capabilities !== "object" || Array.isArray(capabilities) || !Array.isArray(capabilities.bets) || capabilities.bets.length === 0 ||
        !capabilities.bets.every(bet => typeof bet === "number" && Number.isFinite(bet) && bet > 0) || !capabilities.bets.includes(state.bet) ||
        (capabilities.modes !== undefined && (!Array.isArray(capabilities.modes) || !capabilities.modes.every(mode => typeof mode === "string" && mode.length > 0)))) {
        return {status: "corrupt-state", reason: "Session command capabilities are missing or invalid."};
    }
    if (state.context !== undefined && (typeof state.context !== "object" || state.context === null || Array.isArray(state.context) ||
        (state.context.seed !== undefined && typeof state.context.seed !== "string" && (typeof state.context.seed !== "number" || !Number.isFinite(state.context.seed))) ||
        (state.context.options !== undefined && (typeof state.context.options !== "object" || state.context.options === null || Array.isArray(state.context.options))))) {
        return {status: "corrupt-state", reason: "Invalid construction context."};
    }
    if (!isSnapshotData(state)) return {status: "corrupt-state", reason: "Session contains nonfinite, cyclic or nonserializable snapshot data."};
    try {
        const schema = game.getSessionStateSchema?.();
        if (schema !== undefined) {
            // Capability markers and missing snapshots cannot choose a weaker codec.
            if (!sessionStateSchemasMatch(schema, state.stateSchema)) throw new Error("Stored executable schema does not match the selected game codec.");
            const validator = state.executionState === "live-only" ? game.validateLiveSessionState ?? game.validateSessionState : game.validateSessionState;
            validateExecutableState(state.featureState, schema,
                validator === undefined ? undefined : value => Reflect.apply(validator, game, [value, state.context]), state.executionState === "live-only" && game.validateLiveSessionState !== undefined);
            if (schema.kind !== "custom" && validator !== undefined) Reflect.apply(validator, game, [state.featureState, state.context]);
        } else {
            if (state.executionState === "durably-restorable") return {status: "incompatible-state", reason: "Selected game does not declare an authoritative executable state codec."};
            // Legacy packages with no executable codec retain observable live-only envelopes.
            // They cannot authorize reconstruction or selection from this metadata.
            if (live !== undefined) {
                if (!sessionStateSchemasMatch(live.schema, state.stateSchema)) throw new Error("Stored executable schema does not match the trusted live session.");
                validateExecutableState(state.featureState, live.schema, undefined, false, live.snapshotPolicy);
            } else if (game.getSessionCommandCapabilities === undefined) return {status: "restoration-unsupported", reason: "Session requires trusted live snapshot authority; its live executable state has been lost."};
            else if (state.featureState !== undefined) validateExecutableState(state.featureState);
            game.validateLiveSessionState?.(state.featureState, state.context);
        }
        const declared = game.getSessionCommandCapabilities?.(state.context);
        if (declared === undefined && state.executionState === "durably-restorable") return {status: "incompatible-state", reason: "Selected game does not declare authoritative command capabilities."};
        const authority = declared ?? live?.capabilities;
        if (authority === undefined) return {status: "restoration-unsupported", reason: "Session requires trusted live command authority; its live executable state has been lost."};
        if (!supportsSelections(authority.bets, capabilities.bets) || !supportsSelections(authority.modes, capabilities.modes)) {
            throw new Error("Stored command capabilities do not match the selected game model.");
        }
        if (state.chargedEntry && (!authority.bets.includes(state.chargedEntry.bet) || (state.chargedEntry.mode !== undefined && !authority.modes?.includes(state.chargedEntry.mode)))) throw new Error("Charged entry selection is not supported by the resolved model.");
        validateSelectedModes(state.featureState, schema ?? live?.schema, authority.modes, capabilities.modes, schema === undefined ? live?.snapshotPolicy : undefined);
        let leaf = schema;
        while (leaf && "base" in leaf) leaf = leaf.base;
        if (state.logicalRound && leaf?.kind === "custom" && state.executionState === "durably-restorable") {
            // Custom codecs own opaque feature progress. Restore a detached executable solely to
            // ask the same progress contract used for fresh continuation; never play or settle it.
            const session = game.createSession(state.context);
            if (!isSessionStateRestorable(session) || !sessionStateSchemasMatch(resolveSessionStateSchema(session), state.stateSchema)) throw new Error("Selected session cannot validate retained executable progress.");
            const original = {feature: cloneSessionData((session as GameSessionHandlingWithState).toSessionState()), bet: session.getBet(), credits: session.getCreditsAmount()};
            try {
                restoreFeatureState(session, cloneSessionData(state.featureState));
                session.setBet(state.bet);
                session.setCreditsAmount(state.credits!);
                SessionRuntime.validateLogicalRoundProgress(session, state.logicalRound);
            } finally {
                // Some extension packages return a retained instance from createSession. Validation
                // must preserve that instance too, and must not install delivery state on it.
                restoreFeatureState(session, original.feature);
                session.setBet(original.bet);
                session.setCreditsAmount(original.credits);
            }
        }
    } catch (error) {
        return {status: "corrupt-state", reason: error instanceof Error ? error.message : String(error)};
    }
    return undefined;
}

// Optional object properties may be undefined before file serialization. All retained values
// must otherwise be finite JSON data; a permissive custom codec cannot authorize executable code.
function isSnapshotData(value: unknown, parents = new Set<object>(), depth = 0): boolean {
    if (value === undefined || value === null || typeof value === "string" || typeof value === "boolean") return true;
    if (typeof value === "number") return Number.isFinite(value);
    if (typeof value !== "object" || depth > 128 || parents.has(value)) return false;
    parents.add(value);
    const valid = Object.values(value).every(child => isSnapshotData(child, parents, depth + 1));
    parents.delete(value);
    return valid;
}

function supportsSelections<T extends string | number>(expected: readonly T[] | undefined, actual: readonly T[] | undefined): boolean {
    if (actual === undefined) return true;
    return Array.isArray(expected) && new Set(actual).size === actual.length && actual.every(selection => expected.includes(selection));
}

// Declared authority applies throughout its codec and its observable-only retry fallback.
// Trusted live compositions validate each node against its own captured construction policy.
function validateSelectedModes(value: unknown, schema: SessionStateSchema | undefined, modes: readonly string[] | undefined, restrictions?: readonly string[], live?: LiveSnapshotPolicy): void {
    if ((schema !== undefined && !("base" in schema)) || value === undefined) return;
    const state = value as {betModeId?: string; base?: unknown};
    if ((schema?.kind === "bet-modes" || (schema === undefined && state.betModeId !== undefined)) && (!(live?.modes ?? modes)?.includes(state.betModeId as string) || (restrictions !== undefined && !restrictions.includes(state.betModeId as string)))) throw new Error("Persisted bet mode is not supported by the resolved model.");
    validateSelectedModes(state.base, schema && "base" in schema ? schema.base : undefined, modes, restrictions, live?.base);
}
