import {Alert, Button, Group, Modal, Stack, Text, TextInput} from "@mantine/core";
import {useEffect, useState} from "react";
import {saveManagedBlueprint} from "../../api/apiClient";
import type {StudioProjectRegistryView} from "../../api/types";
import {useStudioApi} from "../../context/StudioApiProvider";
import {errorMessage} from "../../domain/errorMessage";

type CreatedProject = {path: string; name: string; registeredProject?: StudioProjectRegistryView};

function blueprintInfo(blueprint: unknown): {id: string; name: string} {
    if (typeof blueprint !== "object" || blueprint === null) return {id: "game", name: "Game"};
    const info = (blueprint as Record<string, unknown>).info;
    if (typeof info !== "object" || info === null) return {id: "game", name: "Game"};
    const record = info as Record<string, unknown>;
    return {
        id: typeof record.id === "string" && record.id.trim().length > 0 ? record.id.trim() : "game",
        name: typeof record.name === "string" && record.name.trim().length > 0 ? record.name.trim() : "Game",
    };
}

function copyGameId(id: string): string {
    return `${id}-copy`;
}

/**
 * A producer-facing "Save as new project": clone the current draft with a fresh Game id and a separate
 * managed project folder, leaving the original untouched. This replaces the old raw destination-path
 * field for variant work -- a producer should not have to know a filesystem path to keep both versions.
 */
export function SaveAsNewProjectModal({
    opened,
    onClose,
    blueprint,
    onCreated,
    onOpenProject,
    onOpen,
}: {
    opened: boolean;
    onClose: () => void;
    blueprint: unknown;
    onCreated?: (registeredProject?: StudioProjectRegistryView) => void;
    onOpenProject?: (path: string) => Promise<void>;
    /** Called after the author chooses to open the created project (before navigation). */
    onOpen?: () => void;
}) {
    const fetchImpl = useStudioApi();
    const info = blueprintInfo(blueprint);
    const [gameId, setGameId] = useState(copyGameId(info.id));
    const [gameName, setGameName] = useState(`${info.name} copy`);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string>();
    const [created, setCreated] = useState<CreatedProject>();
    const [openError, setOpenError] = useState<string>();

    useEffect(() => {
        if (!opened) return;
        const current = blueprintInfo(blueprint);
        setGameId(copyGameId(current.id));
        setGameName(`${current.name} copy`);
        setBusy(false);
        setError(undefined);
        setCreated(undefined);
        setOpenError(undefined);
        // Re-seed only when the dialog opens, not on every parent render while it is visible.
    }, [opened]); // eslint-disable-line react-hooks/exhaustive-deps

    const create = async (): Promise<void> => {
        const id = gameId.trim();
        const name = gameName.trim();
        if (id.length === 0) {
            setError("Enter a Game id for the new project.");
            return;
        }
        if (name.length === 0) {
            setError("Enter a Game name for the new project.");
            return;
        }
        setBusy(true);
        setError(undefined);
        setOpenError(undefined);
        try {
            const clone = JSON.parse(JSON.stringify(blueprint)) as Record<string, unknown>;
            const currentInfo = typeof clone.info === "object" && clone.info !== null
                ? {...(clone.info as Record<string, unknown>)}
                : {};
            clone.info = {...currentInfo, id, name};
            const result = await saveManagedBlueprint(fetchImpl, clone);
            if (result.status === "ok") {
                setCreated({path: result.path, name: result.name, ...(result.registeredProject === undefined ? {} : {registeredProject: result.registeredProject})});
                onCreated?.(result.registeredProject);
            } else if (result.status === "unavailable" && result.suggestedGameId !== undefined) {
                setGameId(result.suggestedGameId);
                setError(`${result.error} The next free Game id is "${result.suggestedGameId}".`);
            } else {
                setError(result.error);
            }
        } catch (failure) {
            setError(errorMessage(failure));
        } finally {
            setBusy(false);
        }
    };

    const openCreated = async (): Promise<void> => {
        if (created === undefined || onOpenProject === undefined) return;
        setOpenError(undefined);
        try {
            await onOpenProject(created.path);
            onOpen?.();
        } catch (failure) {
            setOpenError(errorMessage(failure));
        }
    };

    return (
        <Modal
            opened={opened}
            onClose={onClose}
            title="Save as new project"
            size="md"
            data-pokie-save-as-new-dialog="true"
        >
            <Stack gap="sm">
                <Text size="sm">
                    Creates a separate managed project with a fresh Game id. The current project and its saved design
                    stay unchanged, so you can keep the original while you tune this variant.
                </Text>
                {created === undefined ? (
                    <>
                        <TextInput
                            label="New Game id"
                            value={gameId}
                            onChange={(event) => setGameId(event.currentTarget.value)}
                            disabled={busy}
                            data-autofocus
                        />
                        <TextInput
                            label="New Game name"
                            value={gameName}
                            onChange={(event) => setGameName(event.currentTarget.value)}
                            disabled={busy}
                        />
                        {error !== undefined && (
                            <Alert color="red" variant="light" role="alert" title="Could not create the new project">
                                {error}
                            </Alert>
                        )}
                        <Group justify="flex-end">
                            <Button variant="default" onClick={onClose} disabled={busy}>
                                Cancel
                            </Button>
                            <Button onClick={() => create().catch(() => undefined)} loading={busy}>
                                Create new project
                            </Button>
                        </Group>
                    </>
                ) : (
                    <>
                        <Alert color="green" variant="light" title="New project created">
                            <Text size="sm">
                                <strong>{created.name}</strong> is now a separate project. The original is unchanged.
                            </Text>
                            <Text size="xs" c="dimmed" mt={4} style={{overflowWrap: "anywhere"}}>
                                {created.path}
                            </Text>
                        </Alert>
                        {openError !== undefined && (
                            <Alert color="red" variant="light" role="alert" title="Could not open the new project">
                                {openError}
                            </Alert>
                        )}
                        <Group justify="flex-end">
                            <Button variant="default" onClick={onClose}>
                                Close
                            </Button>
                            {onOpenProject !== undefined && (
                                <Button onClick={() => openCreated().catch(() => undefined)}>
                                    Open new project
                                </Button>
                            )}
                        </Group>
                    </>
                )}
            </Stack>
        </Modal>
    );
}
