import {modals} from "@mantine/modals";
import {useCallback, useEffect, useRef} from "react";
import {useNavigationBlockerConfirm} from "./useNavigationBlockerConfirm";

// Every call site below spreads this one constant, so these apply uniformly to the router blocker's
// modal, guardedAction's modal, and the hashchange fallback's modal alike. Escape/click-outside/the
// close button would otherwise dismiss the modal without running either onConfirm or onCancel -- for
// the blocker that leaves `blocker.state` stuck at "blocked" forever (no reset(), no proceed()); for
// guardedAction that leaves its returned Promise permanently pending, which in turn leaves every caller
// that awaits it (e.g. ProjectsPanel's own Open action, its double-submit guard) stuck forever too. The
// only way to dismiss this modal is an explicit Leave/Stay choice.
const CONFIRM_MODAL = {
    title: "Unsaved changes",
    // The Design Game draft is written to this tab's session storage as the author edits. Leaving
    // therefore does not destroy it: the next Design Game visit offers Restore/Discard. Say that
    // plainly instead of promising a loss the recovery notice would later contradict.
    children: "You have unsaved changes in Design Game. Leave without saving? A recovery copy stays in this tab until you discard it.",
    labels: {confirm: "Leave", cancel: "Stay"},
    withCloseButton: false,
    closeOnEscape: false,
    closeOnClickOutside: false,
};
const CONFIRM_CONTROL_IDS = {confirm: "design-navigation-guard-leave", cancel: "design-navigation-guard-stay"};
const CONFIRM_OPERATION = "design-navigation-guard";

// A caller-supplied side effect (e.g. useOpenProject's "call the API, then navigate") that must run
// after the user has confirmed leaving a dirty Design Game draft -- never before. Resolves without
// running `action` at all if the user cancels; the not-dirty case skips the modal and runs `action`
// immediately.
export type GuardedAction = (action: () => Promise<void>) => Promise<void>;
export type DesignNavigationGuard = {
    guardedAction: GuardedAction;
    allowNextNavigation: () => void;
};

// The one centralized mechanism guarding a dirty Design Game draft against every way of leaving
// Home. Two distinct kinds of exit need two distinct strategies:
//
// 1. Transitions the router already knows about *before* they commit -- browser Back/Forward and any
//    in-app `navigate()` call are both just "history transitions" to a data router, blocked uniformly by
//    `useBlocker`'s predicate below.
// 2. A caller-initiated action that has its own side effect *before* the navigate() call it eventually
//    makes (useOpenProject: call the API, then navigate to /project) -- blocking only the navigate()
//    call is too late, since the API call already ran. `guardedAction` (returned below) is the fix: it
//    shows the same confirm modal *before* running the side effect at all, and only on Confirm does it
//    (a) run the side effect and (b) let the navigate() call inside it through unblocked via
//    `suppressNextBlockRef` -- otherwise useBlocker would immediately block that same navigate() call a
//    second time, asking twice for one user decision.
//
// A *manually edited* hash (typed in the address bar, or any `location.hash = ...` from outside the
// router) is a third case, handled by the second effect further down: the browser still fires
// `popstate`, but the entry it creates carries no `history.state.idx` marker -- only entries created
// through the router's own `pushState` calls do -- and react-router's blocker can't compute a safe
// "how many steps back" delta for an entry it never tracked, so it silently lets these through
// unblocked (verified: `history.state` is `null` after a raw hash edit, vs `{idx: N}` for every
// router-tracked transition).
export function useDesignNavigationGuard(isDirty: boolean): DesignNavigationGuard {
    // Consumed by the blocker predicate to let exactly one subsequent navigate() through unblocked --
    // set right before guardedAction's confirmed side effect runs, since that side effect's own eventual
    // navigate() call must not be blocked a second time. Reset by the predicate itself on the transition
    // it lets through, or explicitly in guardedAction's catch below if the side effect fails *before*
    // ever reaching its navigate() call -- otherwise the flag would stay stuck `true` and silently let
    // some later, unrelated navigation bypass the guard.
    const suppressNextBlockRef = useRef(false);

    // blocker.proceed() (inside the shared hook) resumes the exact transition that was blocked -- not a
    // new navigate() call -- so confirming performs the original navigation exactly once. blocker.reset()
    // leaves the router at currentLocation (URL unchanged); nothing in Home ever unmounted while blocked,
    // so the draft and focus are untouched for free.
    useNavigationBlockerConfirm(({currentLocation, nextLocation}) => {
        const leavingHome = currentLocation.pathname.startsWith("/home/") && !nextLocation.pathname.startsWith("/home/");
        // Consume the one-transition allowance even if Home has already rendered the saved draft clean.
        // Otherwise a fast clean render leaves this flag armed and could let a later unrelated dirty
        // navigation bypass the guard.
        if (suppressNextBlockRef.current) {
            suppressNextBlockRef.current = false;
            return false;
        }
        // Other transitions replace the mounted Home draft even though the route stays inside Home:
        // a retained recovery request, and the Projects list's own "Edit design"/PAR import actions
        // (which navigate to /home/design with a new initial source). Block those too; otherwise a
        // producer can edit a saved design, switch to Projects, click Edit design, and silently lose
        // the unsaved draft because the old predicate only considered leaving /home entirely.
        const nextState = nextLocation.state as {recoveryRequest?: unknown; initialBlueprintPath?: unknown; initialParSheetPath?: unknown} | null;
        const currentState = currentLocation.state as {recoveryRequest?: unknown; initialBlueprintPath?: unknown; initialParSheetPath?: unknown} | null;
        const replacingRecovery = nextState?.recoveryRequest !== undefined
            && nextState.recoveryRequest !== currentState?.recoveryRequest;
        const replacingDesignSource =
            (typeof nextState?.initialBlueprintPath === "string"
                && nextState.initialBlueprintPath !== currentState?.initialBlueprintPath)
            || (typeof nextState?.initialParSheetPath === "string"
                && nextState.initialParSheetPath !== currentState?.initialParSheetPath);
        if (!isDirty || (!leavingHome && !replacingRecovery && !replacingDesignSource)) {
            return false;
        }
        return true;
    }, {...CONFIRM_MODAL, controlIds: CONFIRM_CONTROL_IDS, operation: CONFIRM_OPERATION});

    const guardedAction = useCallback<GuardedAction>(
        (action) => {
            if (!isDirty) {
                return action();
            }
            return new Promise<void>((resolve, reject) => {
                modals.openConfirmModal({
                    ...CONFIRM_MODAL,
                    // The guarded-action branch opens before a router
                    // transition exists, so it does not pass through
                    // useNavigationBlockerConfirm. Give its real Mantine
                    // controls the same public lifecycle identity; a packed
                    // browser workflow can then prove the visible Stay action
                    // that preserved the draft, rather than a label-only
                    // modal claim.
                    confirmProps: {
                        id: CONFIRM_CONTROL_IDS.confirm,
                        "data-pokie-confirmation": "confirm",
                        "data-pokie-confirmation-operation": CONFIRM_OPERATION,
                    },
                    cancelProps: {
                        id: CONFIRM_CONTROL_IDS.cancel,
                        "data-pokie-confirmation": "cancel",
                        "data-pokie-confirmation-operation": CONFIRM_OPERATION,
                    },
                    onConfirm: () => {
                        suppressNextBlockRef.current = true;
                        action()
                            .then(resolve)
                            .catch((error: unknown) => {
                                suppressNextBlockRef.current = false;
                                reject(error);
                            });
                    },
                    // Cancel never runs `action` at all -- no API call, no navigation.
                    onCancel: () => resolve(),
                });
            });
        },
        [isDirty],
    );

    // Fallback for untracked hash edits (see the doc comment above) -- the *only* transitions this can
    // ever see are ones `useBlocker` above didn't already intercept, since a blocked in-app/Back-Forward
    // transition never touches `window.location.hash` in the first place.
    const bypassNextRef = useRef(false);
    useEffect(() => {
        if (!isDirty) {
            return undefined;
        }
        const handleHashChange = (event: HashChangeEvent): void => {
            if (bypassNextRef.current) {
                bypassNextRef.current = false;
                return;
            }
            if (window.history.state?.idx !== undefined) {
                return;
            }
            const newHash = new URL(event.newURL).hash;
            const newPath = newHash.replace(/^#/, "");
            if (newPath.startsWith("/home/")) {
                return;
            }
            const oldHash = new URL(event.oldURL).hash;
            // Revert the address bar back immediately -- mirrors what the blocker does for transitions
            // it can track -- then ask the same way.
            bypassNextRef.current = true;
            window.location.hash = oldHash;
            modals.openConfirmModal({
                ...CONFIRM_MODAL,
                confirmProps: {
                    id: CONFIRM_CONTROL_IDS.confirm,
                    "data-pokie-confirmation": "confirm",
                    "data-pokie-confirmation-operation": CONFIRM_OPERATION,
                },
                cancelProps: {
                    id: CONFIRM_CONTROL_IDS.cancel,
                    "data-pokie-confirmation": "cancel",
                    "data-pokie-confirmation-operation": CONFIRM_OPERATION,
                },
                onConfirm: () => {
                    bypassNextRef.current = true;
                    window.location.hash = newHash;
                },
                onCancel: () => undefined,
            });
        };
        window.addEventListener("hashchange", handleHashChange);
        return () => window.removeEventListener("hashchange", handleHashChange);
    }, [isDirty]);

    useEffect(() => {
        if (!isDirty) {
            return undefined;
        }
        const handleBeforeUnload = (event: BeforeUnloadEvent): void => {
            event.preventDefault();
            event.returnValue = "";
        };
        window.addEventListener("beforeunload", handleBeforeUnload);
        return () => window.removeEventListener("beforeunload", handleBeforeUnload);
    }, [isDirty]);

    const allowNextNavigation = useCallback(() => {
        suppressNextBlockRef.current = true;
    }, []);

    return {guardedAction, allowNextNavigation};
}
