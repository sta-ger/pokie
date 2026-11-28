import {useCallback} from "react";
import {useNavigate} from "react-router-dom";
import {openProject, ProjectTransitionConflict} from "../api/apiClient";
import {useStudioApi} from "../context/StudioApiProvider";
import {useGuardedAction} from "../context/DesignNavigationGuardContext";
import {describeProjectSwitchConflict} from "../domain/projectSwitchConfirmation";
import {useConfirm} from "./useConfirm";

/**
 * A deliberate Cancel in the "active work will stop" confirmation. Callers treat this as a normal
 * user decision, not an error, so the UI does not flash "Project switch cancelled." after the user
 * already said No.
 */
export class ProjectSwitchCancelledError extends Error {
    public constructor() {
        super("Project switch cancelled by the user.");
        this.name = "ProjectSwitchCancelledError";
    }
}

// Shared by the Projects registry list, the Open by path form, and the guided editor's own "Open in
// Studio" button (Blueprint-Build) -- the one explicit Home -> Project transition, see
// apiClient.openProject's own doc comment. Throws on failure so each caller decides how to surface the
// error in its own tab's error element, same contract as the old openAndNavigate in main.ts.
// ProjectDashboardPage loads/polls its own dashboard context on mount, so this only needs to open the
// project on the server and switch routes.
//
// Routed through the one shared `guardedAction` (see useDesignNavigationGuard/DesignNavigationGuardContext)
// instead of calling openProject/navigate directly: while a Design Game draft is dirty, this defers
// *both* the API call and the navigation until the user confirms -- Cancel must never have already told
// the server to open a different project. guardedAction also suppresses the router-level blocker for the
// one navigate() call this makes once confirmed, so there's exactly one confirmation, never two.
/** One named-operation confirmation flow for every server project transition. */
export function useConfirmedProjectOpen(): (projectRoot: string) => Promise<Awaited<ReturnType<typeof openProject>>> {
    const fetchImpl = useStudioApi();
    const confirm = useConfirm();
    return useCallback(
        async (projectRoot: string) => {
            try {
                return await openProject(fetchImpl, projectRoot);
            } catch (error) {
                if (!(error instanceof ProjectTransitionConflict)) throw error;
                return new Promise<Awaited<ReturnType<typeof openProject>>>((resolve, reject) => {
                    confirm(
                        describeProjectSwitchConflict(error.operations),
                        () => {
                            openProject(fetchImpl, projectRoot, true).then(resolve, reject);
                        },
                        () => reject(new ProjectSwitchCancelledError()),
                    );
                });
            }
        },
        [fetchImpl, confirm],
    );
}

export function useOpenProject(): (projectRoot: string) => Promise<void> {
    const navigate = useNavigate();
    const guardedAction = useGuardedAction();
    const openWithConfirmation = useConfirmedProjectOpen();
    return useCallback(
        (projectRoot: string) =>
            guardedAction(async () => {
                const opened = await openWithConfirmation(projectRoot).catch((error: unknown) => {
                    // Cancel is a completed user decision, not a failed navigation. Returning here
                    // keeps the current project and its operations exactly as they were.
                    if (error instanceof ProjectSwitchCancelledError) return undefined;
                    throw error;
                });
                if (opened === undefined) return;
                const {context} = opened;
                // Project identity belongs in the history entry, not only in the server's mutable
                // current-project context. This lets a Back/Forward navigation restore the project
                // whose state the entry represents before its dashboard can become interactive. The
                // server resolves the selected registry entry (a Blueprint can resolve to its generated
                // runtime package), so its returned context is the authoritative route identity.
                // The server has switched identity. Commit the destination immediately so the new
                // URL never exposes the old Home controls while React schedules its route render.
                navigate(`/project/${encodeURIComponent(context.projectRoot)}/overview`, {flushSync: true});
            }),
        [navigate, guardedAction, openWithConfirmation],
    );
}
