import type {SessionCommand} from "../../../../src/runtime/SessionCommand.js";
import {useCallback, useRef, useState} from "react";
import {createPlaySession, findAnyWinPlaySession, findFreeGamesPlaySession, findSymbolWinPlaySession, findWinningFreeGamesPlaySession, spinPlaySession, type PlayScenarioSummary} from "../api/apiClient";
import {useStudioApi} from "../context/StudioApiProvider";
import {errorMessage} from "../domain/errorMessage";
import {describePlaySessionResult, describePlaySpinResult, type PlaySessionResultView, type PlaySpinResultView} from "../domain/interpret/Runtime";
import {useDoubleSubmitGuard} from "./useDoubleSubmitGuard";
import type {StudioRuntimeSessionView} from "../api/types";

export type PlaySessionView = PlaySessionResultView | PlaySpinResultView;

// Owns the Play tab's own state -- a page-level hook (survives tab switches), server-less: Play's own
// backend (StudioPlayService, see its own doc comment) is a genuinely separate, in-process path, so
// there's no host/port/baseUrl/repositoryMode/debug-toggle state to own here, only a session.
// "New session" and "Reset" are the exact same action from this hook's own point of view -- both just
// call newSession() again, discarding whatever was active (see StudioPlayService.newSession()'s own doc
// comment) -- PlayTab is what gives the two calls their own distinct labels/affordances.
// "onRoundRecorded", when given, fires after every successful spin/findAnyWin/findSymbolWin/findFreeGames -- Play's own
// rounds pass through the same shared StudioRoundRecorder every other Studio tab's rounds do (see
// StudioPlayService's own doc comment), so a caller wired to it (ProjectDashboardPage, passing its own
// refreshRecentSpins) sees a Play round in the Replay tab's "Session Spin" list without the user having to
// remember to click that list's own Refresh button.
export function usePlaySession(onRoundRecorded?: () => void) {
    const fetchImpl = useStudioApi();
    const [session, setSession] = useState<PlaySessionView>({status: "idle"});
    const [sessionId, setSessionId] = useState<string | undefined>(undefined);
    // The server's own account of the most recent scenario search. Kept beside the session rather than
    // inside it: it describes one action (how many real spins it tried, which round matched), not the
    // game state that action left behind.
    const [scenarioSummary, setScenarioSummary] = useState<PlayScenarioSummary | undefined>(undefined);

    // Same monotonic-requestId staleness guard pattern used throughout Studio's own page-level hooks,
    // one level simpler here: Play has only ever one in-flight-mutation slot (newSession/spin), never a
    // separate state/session pair to guard against each other.
    const requestIdRef = useRef(0);
    const pendingSpinRef = useRef<(Omit<SessionCommand, "kind"> & {requestId: string}) | undefined>(undefined);
    // A Play action must target the session that was actually accepted by the session-creation
    // response, even while React is scheduling the render that exposes its Spin control. Keeping that
    // identity alongside the rendered state avoids a click being silently discarded by a callback that
    // closed over a prior render's undefined session id.
    const activeSessionIdRef = useRef<string | undefined>(undefined);
    // Keep the last server-confirmed session separately from the transient request state.  A rejected
    // spin/reset does not undo the already-settled round on the server, so replacing that round with an
    // error-only screen would make a recoverable failure look as though the result had vanished.
    const activeSessionRef = useRef<StudioRuntimeSessionView | undefined>(undefined);
    const {begin: beginNewSession, end: endNewSession} = useDoubleSubmitGuard();
    const {begin: beginSpin, end: endSpin} = useDoubleSubmitGuard();

    const newSession = useCallback(
        (seed?: string, modeName?: string, checkpoint?: unknown, startingCredits?: number) => {
            if (!beginNewSession()) {
                return;
            }
            const requestId = ++requestIdRef.current;
            const previousSession = activeSessionRef.current;
            const subject = checkpoint === undefined ? "This session" : "Checkpoint restore";
            setScenarioSummary(undefined);
            setSession({status: "loading", ...(previousSession === undefined ? {} : {previousSession})});
            createPlaySession(fetchImpl, seed, modeName, checkpoint, startingCredits)
                .then((result) => {
                    if (requestId !== requestIdRef.current) {
                        return;
                    }
                    if (result.status === "ok") {
                        setSession(describePlaySessionResult(result));
                        pendingSpinRef.current = undefined;
                        activeSessionRef.current = result.session;
                        activeSessionIdRef.current = result.session.sessionId;
                        setSessionId(result.session.sessionId);
                        return;
                    }
                    if (result.status === "error") {
                        // Session creation can fail after a previously confirmed session has completed a
                        // round. That failed reset has not invalidated the confirmed session, so retain
                        // its identity and round while giving the designer actionable recovery copy.
                        setSession({status: "error", message: result.message, subject, ...(previousSession === undefined ? {} : {previousSession})});
                        return;
                    }
                    // "No active project" means the old session is no longer safely actionable.
                    // Do not keep rendering it as a live session after the project has disappeared.
                    setSession(describePlaySessionResult(result));
                    activeSessionRef.current = undefined;
                    activeSessionIdRef.current = undefined;
                    setSessionId(undefined);
                })
                .catch((error: unknown) => {
                    if (requestId === requestIdRef.current) {
                        setSession({status: "error", message: errorMessage(error), subject, ...(previousSession === undefined ? {} : {previousSession})});
                    }
                })
                .finally(() => endNewSession());
        },
        [beginNewSession, endNewSession, fetchImpl],
    );

    // Shared by spin()/findAnyWin()/findSymbolWin() below -- all three are the same "call an action
    // against sessionId, describe whatever PlaySpinResultView comes back" shape, gated by the same
    // beginSpin/endSpin guard so a user can't fire two of Play's own scenario actions against the same
    // session at once.
    const runSpinAction = useCallback(
        (subject: string, action: (sid: string) => Promise<Parameters<typeof describePlaySpinResult>[0]>) => {
            const activeSessionId = activeSessionIdRef.current;
            if (activeSessionId === undefined || !beginSpin()) {
                return;
            }
            const requestId = ++requestIdRef.current;
            const previousSession = activeSessionRef.current;
            // A new action supersedes the previous search's account, so an old "found after N spins"
            // banner can never sit beside a newer round.
            setScenarioSummary(undefined);
            setSession({status: "loading", ...(previousSession === undefined ? {} : {previousSession})});
            action(activeSessionId)
                .then((result) => {
                    if (requestId !== requestIdRef.current) {
                        return;
                    }
                    const prefix = (result.status === "error" || result.status === "blocked") ? result.session : undefined;
                    const retainedSession = prefix ?? previousSession;
                    if (prefix) activeSessionRef.current = prefix;
                    const described = describePlaySpinResult(result);
                    if (described.status === "ok") {
                        activeSessionRef.current = described.session;
                        setSession(described);
                        if (described.scenario !== undefined) setScenarioSummary(described.scenario);
                    } else if (described.status === "not-found" || described.status === "no-active-project") {
                        // A missing session/project is a stale boundary, not a retryable spin failure.
                        // Clear its identity so the UI cannot offer controls against it as though it worked.
                        activeSessionRef.current = undefined;
                        activeSessionIdRef.current = undefined;
                        setSessionId(undefined);
                        setSession(described);
                    } else {
                        setSession({...described, ...(described.status === "error" ? {subject} : {}), ...(retainedSession === undefined ? {} : {previousSession: retainedSession})});
                    }
                    if (described.status === "ok" || prefix) {
                        onRoundRecorded?.();
                    }
                })
                .catch((error: unknown) => {
                    if (requestId === requestIdRef.current) {
                        setSession({status: "error", message: errorMessage(error), subject, ...(previousSession === undefined ? {} : {previousSession})});
                    }
                })
                .finally(() => endSpin());
        },
        [beginSpin, endSpin, onRoundRecorded],
    );

    const spin = useCallback((bet?: number, mode?: string, delivery: "stepwise" | "composite" = "stepwise") => {
        const current = activeSessionRef.current;
        if (!pendingSpinRef.current) {
            const requestId = globalThis.crypto.randomUUID();
            const round = current?.logicalRound;
            if (!current?.logicalRoundDeliverySupported) pendingSpinRef.current = {requestId, bet, mode};
            else if (round?.status === "pending") pendingSpinRef.current = {requestId, delivery, continuation: {roundId: round.roundId, cursor: round.cursor}};
            else pendingSpinRef.current = {requestId, delivery, roundId: requestId, bet, mode};
        }
        const intent = pendingSpinRef.current;
        runSpinAction("This spin", (sid) => spinPlaySession(fetchImpl, sid, intent.bet, intent.mode, intent).then(result => {
            if ((result.status === "ok" || ((result.status === "error" || result.status === "blocked") && result.retryDisposition === "rejected" && !result.committedProgress)) && pendingSpinRef.current === intent) pendingSpinRef.current = undefined;
            return result;
        }));
    }, [runSpinAction, fetchImpl]);

    // Studio Play's "Find any win" scenario control -- repeats real, authoritative spins server-side (see
    // StudioPlayService.findAnyWin()'s own doc comment) until one actually wins, then renders that round
    // through the exact same RoundSummary chain a plain Spin does. The selected bet/mode travel with the
    // search so its settled rounds use the same choice the player is looking at, not a stale session value.
    const findAnyWin = useCallback((bet?: number, mode?: string) => {
        runSpinAction("Find any win", (sid) => findAnyWinPlaySession(fetchImpl, sid, bet, mode));
    }, [runSpinAction, fetchImpl]);

    // Studio Play's "Find symbol win" scenario control -- same real, authoritative search as findAnyWin()
    // above, but for a specific symbol (PlayTab's own chooser), propagated straight through to
    // StudioPlayService.findSymbolWin().
    const findSymbolWin = useCallback(
        (symbolId: string, bet?: number, mode?: string) => {
            runSpinAction("Find symbol win", (sid) => findSymbolWinPlaySession(fetchImpl, sid, symbolId, bet, mode));
        },
        [runSpinAction, fetchImpl],
    );

    // Studio Play's "Find free games" scenario control -- the canonical shared "custom scenario"
    // abstraction (see StudioPlayService.findFreeGames()'s own doc comment); same real, authoritative
    // search as findAnyWin() above.
    const findFreeGames = useCallback((bet?: number, mode?: string) => {
        runSpinAction("Find free games", (sid) => findFreeGamesPlaySession(fetchImpl, sid, bet, mode));
    }, [runSpinAction, fetchImpl]);

    const findWinningFreeGames = useCallback((bet?: number, mode?: string) => {
        runSpinAction("Find winning free games", (sid) => findWinningFreeGamesPlaySession(fetchImpl, sid, bet, mode));
    }, [runSpinAction, fetchImpl]);

    // Called from ProjectDashboardPage's own projectKey effect -- a genuinely different project must
    // never show a trace of the previous one's session. Bumps the request id first, so a newSession()/
    // spin() call still in flight from before the switch can never land afterward and repopulate what's
    // being cleared here.
    const resetForProjectSwitch = useCallback(() => {
        requestIdRef.current++;
        activeSessionRef.current = undefined;
        pendingSpinRef.current = undefined;
        activeSessionIdRef.current = undefined;
        setSession({status: "idle"});
        setSessionId(undefined);
        setScenarioSummary(undefined);
    }, []);

    return {session, sessionId, scenarioSummary, newSession, restore: (state: unknown) => newSession(undefined, undefined, state), spin, findAnyWin, findSymbolWin, findFreeGames, findWinningFreeGames, resetForProjectSwitch};
}
