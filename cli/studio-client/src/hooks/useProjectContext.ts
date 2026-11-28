import {useEffect, useRef, useState} from "react";
import {getProjectContext, ProjectOpenError} from "../api/apiClient";
import {useStudioApi} from "../context/StudioApiProvider";
import {errorMessage} from "../domain/errorMessage";
import {describeProjectContextFailure, describeProjectHeader, type ProjectHeaderView} from "../domain/interpret/ProjectDashboard";
import {ProjectSwitchCancelledError, useConfirmedProjectOpen} from "./useOpenProject";

// Ports pollProjectDashboard (500ms interval, capped at 40 attempts, ~20s).
// Direct entry and saved-source revalidation can both require runtime preparation. The old app's own "stop polling once the user navigates away" route-check is replaced
// here by the effect's cleanup function: ProjectDashboardPage only exists while mounted on "/project",
// so unmounting (navigating to Home) naturally cancels the poll -- no route-comparison needed.
const POLL_INTERVAL_MS = 500;
const POLL_MAX_ATTEMPTS = 40;

function projectContextErrorDetail(error: unknown): string {
    const message = errorMessage(error);
    return error instanceof ProjectOpenError && error.detail !== undefined ? `${message}\n\n${error.detail}` : message;
}

// `requestedProjectRoot` is taken from a project-scoped history route. It must be made current on
// the server before any dashboard data is read: the server intentionally owns one active project,
// while browser history may point back to an earlier one.
export type ProjectContextRefresh = {
    header: ProjectHeaderView;
    /** A failed same-project refresh retains live forms and owned job controls. */
    refreshError?: string;
    /** The latest caller-owned refresh generation whose context is rendered. */
    completedRefreshGeneration: number;
    /** The latest caller-owned refresh generation that rendered a diagnostic. */
    failedRefreshGeneration: number;
    /**
     * The exact terminal header committed for the latest refresh. Consumers
     * which change routes use this identity in addition to the generation so
     * a historical acknowledgement can never release a newly requested tab.
     */
    renderedTerminal?: {generation: number; header: ProjectHeaderView; outcome: "completed" | "failed"};
};

export function useProjectContext(requestedProjectRoot?: string, refreshGeneration = 0): ProjectContextRefresh {
    const fetchImpl = useStudioApi();
    const openWithConfirmation = useConfirmedProjectOpen();
    const [refreshError, setRefreshError] = useState<string>();
    const [header, setHeader] = useState<ProjectHeaderView>({status: "empty"});
    const [completedRefreshGeneration, setCompletedRefreshGeneration] = useState(0);
    const [failedRefreshGeneration, setFailedRefreshGeneration] = useState(0);
    const [renderedTerminal, setRenderedTerminal] = useState<{generation: number; header: ProjectHeaderView; outcome: "completed" | "failed"} | undefined>(undefined);
    const headerRef = useRef(header);
    const contextRequestRef = useRef<{key: string; promise: ReturnType<typeof getProjectContext>} | undefined>(undefined);

    useEffect(() => {
        headerRef.current = header;
    }, [header]);

    // Acknowledgement is deliberately post-commit and identity-bound. A
    // consumer can use this generation to change routes, so setting it from
    // the fetch callback would let that consumer observe an earlier terminal
    // header while the exact fresh generation is still loading.
    useEffect(() => {
        if (renderedTerminal === undefined || renderedTerminal.generation !== refreshGeneration || header !== renderedTerminal.header || header.status === "loading") {
            return;
        }
        if (renderedTerminal.outcome === "completed") {
            setCompletedRefreshGeneration(renderedTerminal.generation);
        } else {
            setFailedRefreshGeneration(renderedTerminal.generation);
        }
    }, [header, refreshGeneration, renderedTerminal]);

    useEffect(() => {
        let cancelled = false;
        let finished = false;
        let deadline: ReturnType<typeof setTimeout> | undefined;
        setRefreshError(undefined);
        let timeoutId: ReturnType<typeof setTimeout> | undefined;

        // React's development effect replay must not create a second context
        // request for the same refresh generation.  Apart from making the
        // network receipt ambiguous, a second request can complete while the
        // first is still loading and release a dependent tab too early.  The
        // replay subscriber still consumes the shared promise, so cancelling
        // the first effect never strands the current rendered dashboard.
        const contextRequestKey = `${requestedProjectRoot ?? ""}\u0000${refreshGeneration}`;
        const requestDashboard = (): ReturnType<typeof getProjectContext> => {
            if (contextRequestRef.current?.key === contextRequestKey) {
                return contextRequestRef.current.promise;
            }
            const promise = getProjectContext(fetchImpl);
            contextRequestRef.current = {key: contextRequestKey, promise};
            promise.finally(() => {
                if (contextRequestRef.current?.promise === promise) {
                    contextRequestRef.current = undefined;
                }
            }).catch(() => undefined);
            return promise;
        };

        const publishDashboard = (dashboard: Parameters<typeof describeProjectHeader>[0]): void => {
            if (dashboard.status === "error") {
                publishFailure(dashboard.projectRoot, [dashboard.error, dashboard.errorDetail].filter(Boolean).join("\n\n"));
                return;
            }
            const nextHeader = describeProjectHeader(dashboard);
            const retainedHeader = headerRef.current;
            // Same-project loading is a revalidation placeholder. Keep the
            // live navigation/form nodes mounted until the fresh capability
            // receipt is terminal; replacing them here can detach a focused
            // narrow drawer control before its native activation.
            if (dashboard.status === "loading" &&
                (retainedHeader.status === "loaded" || retainedHeader.status === "outcome-source" || retainedHeader.status === "artifact") &&
                retainedHeader.projectRoot === dashboard.projectRoot) return;
            setHeader(nextHeader);
            // Consumers that need a capability refresh before selecting a
            // dependent workflow wait for this acknowledgement, rather than
            // treating the request start or an older page header as proof.
            // A loading context is a polling placeholder, not a rendered
            // capability boundary.  Dashboard navigation must wait until the
            // refresh has reached a terminal context.
            if (dashboard.status !== "loading") {
                finished = true;
                clearTimeout(deadline);
                setRenderedTerminal({generation: refreshGeneration, header: nextHeader, outcome: nextHeader.status === "error" ? "failed" : "completed"});
            }
        };

        const publishFailure = (projectRoot: string, error: unknown): void => {
            finished = true;
            clearTimeout(deadline);
            clearTimeout(timeoutId);
            const retainedHeader = headerRef.current;
            // Failure is not permission to discard a live editor or detach
            // owned work. Nor can the retained header acknowledge completion.
            if ((retainedHeader.status === "loaded" || retainedHeader.status === "outcome-source" || retainedHeader.status === "artifact") &&
                retainedHeader.projectRoot === projectRoot) {
                setRefreshError(projectContextErrorDetail(error));
                setRenderedTerminal({generation: refreshGeneration, header: retainedHeader, outcome: "failed"});
                return;
            }
            const nextHeader = describeProjectContextFailure(projectRoot, projectContextErrorDetail(error));
            setHeader(nextHeader);
            setRenderedTerminal({generation: refreshGeneration, header: nextHeader, outcome: "failed"});
        };
        const failureRoot = (): string => requestedProjectRoot ?? (headerRef.current.status === "empty" ? "" : headerRef.current.projectRoot);
        const startDeadline = (): void => {
            deadline = setTimeout(() => {
                if (!cancelled && !finished) {
                    publishFailure(failureRoot(), new Error("Studio is still preparing the saved design. Retry the section when preparation finishes. Active jobs and edits have been kept."));
                }
            }, POLL_INTERVAL_MS * POLL_MAX_ATTEMPTS);
        };

        const poll = (attemptsLeft: number): void => {
            requestDashboard()
                .then((dashboard) => {
                    if (cancelled || finished) {
                        return;
                    }
                    publishDashboard(dashboard);
                    if (dashboard.status === "loading") {
                        if (attemptsLeft > 0) {
                            timeoutId = setTimeout(() => poll(attemptsLeft - 1), POLL_INTERVAL_MS);
                        } else {
                            publishFailure(dashboard.projectRoot, new Error("Studio is still preparing the saved design. Retry the section when preparation finishes. Active jobs and edits have been kept."));
                        }
                    }
                })
                .catch((error: unknown) => {
                    if (!cancelled && !finished) {
                        publishFailure(failureRoot(), error);
                    }
                });
        };

        startDeadline();
        if (requestedProjectRoot === undefined) {
            poll(POLL_MAX_ATTEMPTS);
        } else {
            const retainedHeader = headerRef.current;
            const revalidatingCurrentProject =
                (retainedHeader.status === "loaded" || retainedHeader.status === "outcome-source" || retainedHeader.status === "artifact") &&
                retainedHeader.projectRoot === requestedProjectRoot;
            // Do not leave a previous project's dashboard visible while restoring a historical route.
            // A same-project capability refresh is different: preserve the rendered terminal receipt
            // and its dependent form while the fresh context arrives. Clearing the header here used
            // to unmount Replay after an earlier durable receipt, leaving its public Load action with
            // no corresponding Run control even though the server had accepted the request.
            if (!revalidatingCurrentProject) {
                setHeader({status: "loading", projectRoot: requestedProjectRoot});
            }
            requestDashboard()
                .then((dashboard) => {
                    if (cancelled || finished) {
                        return;
                    }
                    // The usual Home -> Project flow has already opened this exact root before
                    // navigating. Reuse that freshly loaded context; only a historical route whose
                    // root differs from the server's current one needs another open request.
                    if (dashboard.status !== "empty" && dashboard.projectRoot === requestedProjectRoot) {
                        publishDashboard(dashboard);
                        if (dashboard.status === "loading") {
                            timeoutId = setTimeout(() => poll(POLL_MAX_ATTEMPTS - 1), POLL_INTERVAL_MS);
                        }
                        return;
                    }
                    // A user-owned permission dialog and project opening are
                    // separate operations; the context-read budget must not
                    // expire while the user decides whether to switch.
                    clearTimeout(deadline);
                    openWithConfirmation(requestedProjectRoot)
                        .then(() => {
                            if (!cancelled && !finished) {
                                startDeadline();
                                poll(POLL_MAX_ATTEMPTS);
                            }
                        })
                        .catch((error: unknown) => {
                            if (error instanceof ProjectSwitchCancelledError) {
                                // A direct URL/history transition has already changed the requested
                                // route. The producer chose Stay, so the server still owns the old
                                // project; say that plainly instead of leaving the new route blank.
                                if (!cancelled && !finished) {
                                    publishFailure(
                                        requestedProjectRoot,
                                        new Error("Opening this project was cancelled. The current project is unchanged; open the requested one when the running work has finished."),
                                    );
                                }
                                return;
                            }
                            if (!cancelled && !finished) {
                                publishFailure(requestedProjectRoot, error);
                            }
                        });
                })
                .catch((error: unknown) => {
                    if (!cancelled && !finished) {
                        publishFailure(requestedProjectRoot, error);
                    }
                });
        }

        return () => {
            cancelled = true;
            clearTimeout(timeoutId);
            clearTimeout(deadline);
        };
    }, [fetchImpl, openWithConfirmation, refreshGeneration, requestedProjectRoot]);

    return {header, refreshError, completedRefreshGeneration, failedRefreshGeneration, renderedTerminal};
}
