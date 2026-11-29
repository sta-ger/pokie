import {Button, Group, SimpleGrid, Text, TextInput} from "@mantine/core";
import {BufferedNumberInput} from "../common/BufferedNumberInput";
import {useEffect, useRef} from "react";
import type {ValidationIssue} from "../../api/types";
import {fieldErrorMessage, fieldWarningMessage} from "../../domain/interpret/BlueprintSections";
import type {BlueprintMutate} from "../../hooks/useBlueprintEditor";
import {FieldWarningText} from "../common/FieldWarningText";
import {PageSection} from "../common/PageSection";

function toRecordCopy(value: unknown): Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value) ? {...(value as Record<string, unknown>)} : {};
}

function readMaxWin(blueprint: Record<string, unknown>): number | undefined {
    const maxWin = blueprint.maxWin;
    if (typeof maxWin !== "object" || maxWin === null || Array.isArray(maxWin)) return undefined;
    const value = (maxWin as Record<string, unknown>).value;
    return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

type InfoField = "id" | "name" | "version" | "description" | "author";

function deriveIdFromName(name: string): string {
    const derived = name
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
    return derived || "blueprint";
}

// `legend` defaults to "Metadata" (the raw/non-guided editor's own, unchanged label) -- the guided
// Design Game editor's "Game basics" section overrides it, so this component's own default behavior
// stays exactly what it was before reels/rows moved out to LayoutFieldset. `issues` defaults to `[]` for
// the same reason -- the raw editor never passes any, so it never shows field-level errors, unchanged.
export function MetadataFieldset({
    blueprint,
    mutate,
    legend = "Metadata",
    issues = [],
    gameIdConflict,
    onGameIdChanged,
}: {
    blueprint: Record<string, unknown>;
    mutate: BlueprintMutate;
    legend?: string;
    issues?: ValidationIssue[];
    gameIdConflict?: {suggestedGameId?: string; onUseSuggested?: () => void};
    onGameIdChanged?: () => void;
}) {
    const info = toRecordCopy(blueprint.info);
    const gameIdRef = useRef<HTMLInputElement>(null);
    const suggestedGameId = gameIdConflict?.suggestedGameId;
    const hasGameIdConflict = gameIdConflict !== undefined;
    useEffect(() => {
        if (!hasGameIdConflict) return;
        gameIdRef.current?.focus();
        gameIdRef.current?.scrollIntoView({behavior: "smooth", block: "center"});
    }, [hasGameIdConflict, suggestedGameId]);
    const readInfo = (field: InfoField): string => (typeof info[field] === "string" ? (info[field] as string) : "");
    const maxWin = readMaxWin(blueprint);

    const setInfoField = (field: InfoField, value: string): void => {
        if (readInfo(field) === value) return;
        mutate((b) => {
            const nextInfo = toRecordCopy(b.info);
            if (value.length === 0 && field !== "id" && field !== "name" && field !== "version") {
                Reflect.deleteProperty(nextInfo, field);
            } else {
                nextInfo[field] = value;
            }
            b.info = nextInfo;
        });
        if (field === "id") onGameIdChanged?.();
    };

    // A project's initial id is a deterministic convenience derived from its Name.  Once somebody
    // types a different Game id it is theirs: later Name edits never overwrite that explicit choice.
    const setName = (value: string): void => {
        if (readInfo("name") === value) return;
        const previousName = readInfo("name");
        const previousId = readInfo("id");
        const willDeriveId = previousId.length === 0 || previousId === deriveIdFromName(previousName);
        mutate((b) => {
            const nextInfo = toRecordCopy(b.info);
            nextInfo.name = value;
            if (willDeriveId) {
                nextInfo.id = deriveIdFromName(value);
            }
            b.info = nextInfo;
        });
        if (willDeriveId) onGameIdChanged?.();
    };

    return (
        <PageSection legend={legend}>
            <Text size="sm" c="dimmed" mb="sm">
                Required: Game id, Game name, and Version. Description and Author are optional.
            </Text>
            <SimpleGrid cols={{base: 1, sm: 2}} spacing="sm">
                <div>
                    <TextInput
                        ref={gameIdRef}
                        label="Game id"
                        value={readInfo("id")}
                        onInput={(event) => setInfoField("id", event.currentTarget.value)}
                        onChange={(event) => setInfoField("id", event.currentTarget.value)}
                        error={fieldErrorMessage(issues, "info.id") ?? (gameIdConflict === undefined ? undefined : "That Game id is already taken.")}
                    />
                    {gameIdConflict !== undefined && (
                        gameIdConflict.suggestedGameId !== undefined && gameIdConflict.onUseSuggested !== undefined ? (
                            <Group gap={4} mt={2}>
                                <Text size="xs" c="dimmed">Try</Text>
                                <Button size="compact-xs" variant="subtle" onClick={gameIdConflict.onUseSuggested}>
                                    {gameIdConflict.suggestedGameId}
                                </Button>
                            </Group>
                        ) : (
                            <Text size="xs" c="dimmed" mt={2}>
                                Choose a different id. The server could not name a free sibling id to try.
                            </Text>
                        )
                    )}
                    <FieldWarningText message={fieldWarningMessage(issues, "info.id")} />
                </div>
                <div>
                    <TextInput
                        label="Game name"
                        value={readInfo("name")}
                        // Native input must update the event-time draft before Save/Open completes,
                        // even while focus remains here. onChange also covers change-only controls.
                        onInput={(event) => setName(event.currentTarget.value)}
                        onChange={(event) => setName(event.currentTarget.value)}
                        error={fieldErrorMessage(issues, "info.name")}
                    />
                    <FieldWarningText message={fieldWarningMessage(issues, "info.name")} />
                </div>
                <div>
                    <TextInput
                        label="Version"
                        value={readInfo("version")}
                        onInput={(event) => setInfoField("version", event.currentTarget.value)}
                        onChange={(event) => setInfoField("version", event.currentTarget.value)}
                        error={fieldErrorMessage(issues, "info.version")}
                    />
                    <FieldWarningText message={fieldWarningMessage(issues, "info.version")} />
                </div>
                <TextInput
                    label="Description (optional)"
                    value={readInfo("description")}
                    onInput={(event) => setInfoField("description", event.currentTarget.value)}
                    onChange={(event) => setInfoField("description", event.currentTarget.value)}
                />
                <TextInput
                    label="Author (optional)"
                    value={readInfo("author")}
                    onInput={(event) => setInfoField("author", event.currentTarget.value)}
                    onChange={(event) => setInfoField("author", event.currentTarget.value)}
                />
            </SimpleGrid>
            <Group align="end" gap="xs" mt="sm" wrap="wrap">
                <BufferedNumberInput
                    aria-label="Max win cap"
                    label="Max win cap (× bet, optional)"
                    description="Caps the total payout of one paid round, including free games. Leave blank for no authored cap."
                    value={maxWin ?? ""}
                    min={0.01}
                    step={1}
                    onCommit={(value) => {
                        if (!Number.isFinite(value) || value <= 0) return;
                        mutate((b) => {
                            b.maxWin = {value, unit: "betMultiple"};
                        });
                    }}
                    error={fieldErrorMessage(issues, "maxWin.value")}
                />
                {maxWin !== undefined && (
                    <Button
                        variant="subtle"
                        size="xs"
                        onClick={() => mutate((b) => {
                            Reflect.deleteProperty(b, "maxWin");
                        })}
                    >
                        Remove cap
                    </Button>
                )}
            </Group>
            <FieldWarningText message={fieldWarningMessage(issues, "maxWin")} />
        </PageSection>
    );
}
