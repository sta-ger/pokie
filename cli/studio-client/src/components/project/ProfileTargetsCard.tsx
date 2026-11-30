import {Badge, Button, Group, NumberInput, SimpleGrid, Table, Text} from "@mantine/core";
import {useEffect, useState} from "react";
import {CollapsiblePageSection} from "../common/CollapsiblePageSection";
import {
    evaluateProfileTargets,
    parseProfileTargets,
    profileTargetsStorageKey,
    type ProfileMetricValues,
    type ProfileTargetCheck,
    type ProfileTargets,
} from "../../domain/profileTargets";

const CHECK_COLOR: Record<ProfileTargetCheck["status"], string> = {
    pass: "teal",
    fail: "red",
    unavailable: "yellow",
    unset: "gray",
};
const CHECK_LABEL: Record<ProfileTargetCheck["status"], string> = {
    pass: "Within target",
    fail: "Outside target",
    unavailable: "No current value",
    unset: "Not set",
};

function readTargets(projectRoot: string): ProfileTargets | undefined {
    if (typeof window === "undefined") return undefined;
    try {
        const raw = window.localStorage.getItem(profileTargetsStorageKey(projectRoot));
        return raw === null ? undefined : parseProfileTargets(JSON.parse(raw));
    } catch {
        return undefined;
    }
}

function writeTargets(projectRoot: string, targets: ProfileTargets): void {
    if (typeof window === "undefined") return;
    try {
        const key = profileTargetsStorageKey(projectRoot);
        if (Object.keys(targets).length === 0) window.localStorage.removeItem(key);
        else window.localStorage.setItem(key, JSON.stringify(targets));
    } catch {
        // A blocked storage API must not break the authoring surface; the in-memory targets still work.
    }
}

function numericValue(value: number | string): number | undefined {
    return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/**
 * Producer-facing target profile. This is a checklist over the current whole-round numbers, not a
 * second optimizer: changing a target never changes the game design. Targets are stored per project
 * in this browser, matching the portfolio volatility bands' local-only contract.
 */
export function ProfileTargetsCard({projectRoot, metrics}: {projectRoot: string; metrics: ProfileMetricValues}) {
    const [targets, setTargets] = useState<ProfileTargets>({});
    const [loaded, setLoaded] = useState(false);

    useEffect(() => {
        const loadedTargets = readTargets(projectRoot);
        setTargets(loadedTargets ?? {});
        setLoaded(true);
    }, [projectRoot]);

    useEffect(() => {
        if (loaded) writeTargets(projectRoot, targets);
    }, [loaded, projectRoot, targets]);

    const setField = (key: keyof ProfileTargets, value: number | undefined): void => {
        setTargets((current) => {
            const next = {...current};
            if (value === undefined) Reflect.deleteProperty(next, key);
            else next[key] = value;
            return next;
        });
    };
    const evaluation = evaluateProfileTargets(targets, metrics);
    const hasTargets = evaluation.checks.length > 0;
    let badgeColor = "gray";
    let badgeLabel = "Not set";
    if (evaluation.status === "pass") {
        badgeColor = "teal";
        badgeLabel = "Profile met";
    } else if (evaluation.status === "fail") {
        badgeColor = "red";
        badgeLabel = "Outside profile";
    } else if (evaluation.status === "incomplete") {
        badgeColor = "yellow";
        badgeLabel = "Needs a current value";
    }

    return (
        <div data-pokie-profile-targets="true">
            <CollapsiblePageSection
                legend="Profile targets"
                summary={`Set your own whole-round RTP, hit frequency, volatility and max-win targets. Current scope: ${metrics.scope}.`}
                defaultOpened={hasTargets}
                detailsLabel="target fields"
            >
                <Text size="xs" c="dimmed" mb="sm">
                    These targets are a local checklist, not an industry standard and not part of the game&apos;s
                    saved math. Changing a target never edits the design.
                </Text>
                <SimpleGrid cols={{base: 1, sm: 2, lg: 4}} spacing="sm">
                    <NumberInput
                        label="RTP target (%)"
                        placeholder="e.g. 96"
                        min={0}
                        max={100}
                        decimalScale={4}
                        value={targets.rtpPct ?? ""}
                        onChange={(value) => setField("rtpPct", numericValue(value))}
                    />
                    <NumberInput
                        label="RTP tolerance (± pp)"
                        placeholder="0.5"
                        min={0}
                        max={20}
                        decimalScale={2}
                        value={targets.rtpTolerancePp ?? 0.5}
                        onChange={(value) => setField("rtpTolerancePp", numericValue(value))}
                    />
                    <NumberInput
                        label="Hit frequency min (%)"
                        placeholder="e.g. 25"
                        min={0}
                        max={100}
                        decimalScale={2}
                        value={targets.hitFrequencyMinPct ?? ""}
                        onChange={(value) => setField("hitFrequencyMinPct", numericValue(value))}
                    />
                    <NumberInput
                        label="Hit frequency max (%)"
                        placeholder="e.g. 35"
                        min={0}
                        max={100}
                        decimalScale={2}
                        value={targets.hitFrequencyMaxPct ?? ""}
                        onChange={(value) => setField("hitFrequencyMaxPct", numericValue(value))}
                    />
                    <NumberInput
                        label="Volatility min (σ)"
                        placeholder="optional"
                        min={0}
                        decimalScale={4}
                        value={targets.volatilityMin ?? ""}
                        onChange={(value) => setField("volatilityMin", numericValue(value))}
                    />
                    <NumberInput
                        label="Volatility max (σ)"
                        placeholder="optional"
                        min={0}
                        decimalScale={4}
                        value={targets.volatilityMax ?? ""}
                        onChange={(value) => setField("volatilityMax", numericValue(value))}
                    />
                    <NumberInput
                        label="Max win min (× bet)"
                        placeholder="optional"
                        min={0}
                        decimalScale={4}
                        value={targets.maxWinMinBet ?? ""}
                        onChange={(value) => setField("maxWinMinBet", numericValue(value))}
                    />
                </SimpleGrid>
                <Group justify="space-between" align="center" mt="sm" wrap="wrap">
                    <Text size="xs" c="dimmed">
                        Current profile values come from {metrics.scope}; missing values stay unavailable rather than
                        being guessed.
                    </Text>
                    <Group gap="xs">
                        <Badge color={badgeColor} variant="light" tt="none">
                            {badgeLabel}
                        </Badge>
                        {hasTargets && (
                            <Button size="xs" variant="subtle" onClick={() => setTargets({})}>
                                Clear targets
                            </Button>
                        )}
                    </Group>
                </Group>
                {hasTargets && (
                    <Table withRowBorders={false} mt="sm" aria-label="Profile target checks">
                        <Table.Thead>
                            <Table.Tr>
                                <Table.Th>Metric</Table.Th>
                                <Table.Th>Target</Table.Th>
                                <Table.Th>Current</Table.Th>
                                <Table.Th>Status</Table.Th>
                            </Table.Tr>
                        </Table.Thead>
                        <Table.Tbody>
                            {evaluation.checks.map((check) => (
                                <Table.Tr key={check.key}>
                                    <Table.Td>{check.label}</Table.Td>
                                    <Table.Td>{check.target}</Table.Td>
                                    <Table.Td>{check.current}</Table.Td>
                                    <Table.Td>
                                        <Badge color={CHECK_COLOR[check.status]} variant="light" tt="none">
                                            {CHECK_LABEL[check.status]}
                                        </Badge>
                                    </Table.Td>
                                </Table.Tr>
                            ))}
                        </Table.Tbody>
                    </Table>
                )}
            </CollapsiblePageSection>
        </div>
    );
}
