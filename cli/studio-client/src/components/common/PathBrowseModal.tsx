import {Button, Group, Modal, ScrollArea, Stack, Text, TextInput, UnstyledButton} from "@mantine/core";
import {IconArrowUp, IconFile, IconFolder, IconHome} from "@tabler/icons-react";
import {useEffect, useRef, useState} from "react";
import {browseFilesystem, resolveDefaultBrowseLocation} from "../../api/apiClient";
import type {StudioFsBrowseView} from "../../api/types";
import {useStudioApi} from "../../context/StudioApiProvider";
import {errorMessage} from "../../domain/errorMessage";
import {ErrorState} from "./ErrorState";
import {LoadingState} from "./LoadingState";

// "any" accepts either a file or a directory -- Import Project's own Location field is the one caller
// that needs it, since it genuinely takes both a package directory and a single project file (a
// Blueprint JSON, a PAR workbook, ...).
export type PathBrowseKind = "directory" | "file" | "any";

type PathBrowseModalProps = {
    opened: boolean;
    onClose: () => void;
    onSelect: (path: string) => void;
    kind: PathBrowseKind;
    initialPath: string;
    title: string;
};

function joinDisplayPath(resolvedPath: string, name: string): string {
    return resolvedPath.endsWith("/") || resolvedPath.endsWith("\\") ? `${resolvedPath}${name}` : `${resolvedPath}/${name}`;
}

// The Browse action's *fallback* picker -- shown only once PathInput has already determined a native OS
// dialog isn't available (see StudioNativePickerService/checkNativePickerAvailability). Lists a
// directory's immediate children (server-side, via GET /api/home/fs/browse) so a user can still navigate
// the files where Studio is running instead of typing an absolute path by hand. Titled "Studio file
// browser" -- a caller-supplied `title` becomes a secondary line -- so a local Studio reads as a normal
// file picker, while a remote Studio still states exactly whose files are shown. Cancel always closes
// without calling onSelect -- the caller's field is only ever touched by an explicit "Select this
// folder"/file click.
export function PathBrowseModal({opened, onClose, onSelect, kind, initialPath, title}: PathBrowseModalProps) {
    const fetchImpl = useStudioApi();
    const [browsePath, setBrowsePath] = useState<string | undefined>(undefined);
    const [view, setView] = useState<{status: "loading"} | {status: "loaded"; data: StudioFsBrowseView}>({status: "loading"});
    // The typed path is a first-class way to choose a file/folder, not just a navigator: Studio can be
    // running on a headless/remote machine where the browser cannot show an OS picker, and a producer
    // should never have to walk the server's directory tree one "up" at a time just to point at a PNG.
    const [pathDraft, setPathDraft] = useState(initialPath);
    const initialPathRef = useRef(initialPath);
    useEffect(() => {
        initialPathRef.current = initialPath;
    }, [initialPath]);
    useEffect(() => {
        if (opened) {
            const path = initialPathRef.current;
            setBrowsePath(path.trim().length > 0 ? path : undefined);
            setPathDraft(path);
        }
        // Only re-seeds the browsed location the moment the modal actually opens -- once opened,
        // navigating around must not keep snapping back to the field's current value.
    }, [opened]);
    useEffect(() => {
        if (opened && view.status === "loaded" && view.data.status === "ok") {
            setPathDraft(view.data.displayPath);
        }
    }, [opened, view]);

    useEffect(() => {
        if (!opened) {
            return undefined;
        }
        let cancelled = false;
        setView({status: "loading"});
        browseFilesystem(fetchImpl, browsePath)
            .then((data) => {
                if (!cancelled) {
                    setView({status: "loaded", data});
                }
            })
            .catch((error: unknown) => {
                if (!cancelled) {
                    setView({status: "loaded", data: {status: "error", error: errorMessage(error), resolvedPath: browsePath ?? "", reason: "other"}});
                }
            });
        return () => {
            cancelled = true;
        };
    }, [opened, browsePath, fetchImpl]);

    const handleSelect = (path: string): void => {
        onSelect(path);
        onClose();
    };

    const goToTypedPath = (): void => {
        const next = pathDraft.trim();
        setBrowsePath(next.length > 0 ? next : undefined);
    };

    const useTypedPath = (): void => {
        const next = pathDraft.trim();
        if (next.length > 0) {
            handleSelect(next);
        }
    };

    const goHome = async (): Promise<void> => {
        try {
            const result = await resolveDefaultBrowseLocation(fetchImpl);
            if (result.status === "valid") {
                setBrowsePath(result.directory);
                setPathDraft(result.directory);
            }
        } catch {
            // Keep the current location rather than silently jumping to Studio's own working directory.
        }
    };

    return (
        <Modal
            opened={opened}
            onClose={onClose}
            title={
                <>
                    <span style={{fontWeight: 500}}>Studio file browser</span>
                    <span style={{display: "block", color: "var(--mantine-color-dimmed)", fontSize: "var(--mantine-font-size-xs)"}}>
                        {title} — files where POKIE Studio is running. If Studio is on this computer, this is your local filesystem.
                    </span>
                </>
            }
            size="md"
        >
            <Stack gap="sm">
                <Stack gap={4}>
                    <Text size="xs" c="dimmed">
                        Type or paste a path and choose “Use this path”, or navigate the folders below.
                    </Text>
                    <Group align="flex-end" gap="xs" wrap="wrap">
                        <TextInput
                            label="Path"
                            value={pathDraft}
                            onChange={(event) => setPathDraft(event.currentTarget.value)}
                            onKeyDown={(event) => {
                                if (event.key === "Enter") {
                                    event.preventDefault();
                                    goToTypedPath();
                                }
                            }}
                            style={{flex: "1 1 18rem", minWidth: 0}}
                            data-pokie-file-browser-path="true"
                        />
                        <Button variant="default" onClick={goToTypedPath} data-pokie-file-browser-go="true">
                            Go
                        </Button>
                        <Button variant="default" onClick={useTypedPath} disabled={pathDraft.trim().length === 0} data-pokie-file-browser-use-path="true">
                            Use this path
                        </Button>
                        <Button
                            variant="default"
                            leftSection={<IconHome size={16} />}
                            onClick={() => {
                                goHome().catch(() => undefined);
                            }}
                            data-pokie-file-browser-home="true"
                        >
                            Home
                        </Button>
                    </Group>
                </Stack>
                {view.status === "loading" && <LoadingState label="Loading directory…" />}
                {view.status === "loaded" && view.data.status === "error" && (
                    <>
                        <ErrorState message={view.data.error} />
                        <Button variant="default" size="xs" onClick={() => setBrowsePath(undefined)} style={{alignSelf: "flex-start"}}>
                            Go to Studio&apos;s working directory
                        </Button>
                    </>
                )}
                {view.status === "loaded" && view.data.status === "ok" && (
                    <>
                        <Text size="sm" ff="monospace">
                            Current location: {view.data.displayPath}
                        </Text>
                        <ScrollArea.Autosize mah={280}>
                            <Stack gap={2}>
                                {view.data.parentPath !== undefined && (
                                    <UnstyledButton onClick={() => setBrowsePath(view.data.status === "ok" ? view.data.parentPath : undefined)} p={4}>
                                        <Group gap="xs">
                                            <IconArrowUp size={16} />
                                            <Text size="sm">.. (up)</Text>
                                        </Group>
                                    </UnstyledButton>
                                )}
                                {view.data.entries
                                    .filter((entry) => entry.isDirectory || kind !== "directory")
                                    .map((entry) => (
                                        <UnstyledButton
                                            key={entry.name}
                                            p={4}
                                            onClick={() => {
                                                if (view.data.status !== "ok") {
                                                    return;
                                                }
                                                if (entry.isDirectory) {
                                                    setBrowsePath(joinDisplayPath(view.data.resolvedPath, entry.name));
                                                } else {
                                                    handleSelect(joinDisplayPath(view.data.displayPath, entry.name));
                                                }
                                            }}
                                        >
                                            <Group gap="xs">
                                                {entry.isDirectory ? <IconFolder size={16} /> : <IconFile size={16} />}
                                                <Text size="sm">{entry.name}</Text>
                                            </Group>
                                        </UnstyledButton>
                                    ))}
                                {view.data.entries.length === 0 && (
                                    <Text size="sm" c="dimmed">
                                        This directory is empty.
                                    </Text>
                                )}
                            </Stack>
                        </ScrollArea.Autosize>
                    </>
                )}

                <Group justify="flex-end">
                    <Button variant="default" onClick={onClose}>
                        Cancel
                    </Button>
                    {kind !== "file" && view.status === "loaded" && view.data.status === "ok" && (
                        <Button onClick={() => handleSelect(view.data.status === "ok" ? view.data.displayPath : "")}>Select this folder</Button>
                    )}
                </Group>
            </Stack>
        </Modal>
    );
}
