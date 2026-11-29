import {Anchor, Badge, Button, Group, Paper, SimpleGrid, Stack, Text} from "@mantine/core";
import {PageSection} from "../common/PageSection";

/**
 * The first thing a new author sees before the full editor. The compact row is the whole decision:
 * starter, Ways/Clusters, PAR import, existing project. The longer descriptions stay available under
 * one disclosure instead of pushing the editable sections below the fold.
 */
export function StartingPointPanel({
    onStartLine,
    onStartLines20,
    onStartWays,
    onStartClusters,
    onStartWays6x5,
    onStartClusters6x5,
    onImportPar,
    onOpenProject,
    onMoreStarts,
}: {
    onStartLine: () => void;
    onStartLines20: () => void;
    onStartWays: () => void;
    onStartClusters: () => void;
    onStartWays6x5: () => void;
    onStartClusters6x5: () => void;
    onImportPar: () => void;
    onOpenProject: () => void;
    onMoreStarts: () => void;
}) {
    return (
        <PageSection legend="Choose a starting point">
            <Text size="sm" c="dimmed" mb="sm">
                The ready-to-edit starter is already loaded. Pick a standard shape, switch the win model, or bring in a
                PAR sheet or existing project.
            </Text>
            <Stack gap={4} mb="sm" data-pokie-starter-choice="true">
                <Text size="xs" c="dimmed" fw={700} tt="uppercase">
                    Starter
                </Text>
                <Group gap="xs" wrap="wrap" data-pokie-starting-point-actions>
                    <Button variant="light" onClick={onStartLine}>Use the starter</Button>
                    <Badge size="xs" color="yellow" variant="light">5×3 · 3 lines · demo math</Badge>
                </Group>
                <Text size="xs" c="dimmed">
                    Demo math: about 96.8% RTP and a 38× max win. It is structurally valid, not a production balance —
                    retune the paytable or reels before treating it as a real game.
                </Text>
            </Stack>
            <Stack gap={4} data-pokie-standard-shapes="true">
                <Text size="xs" c="dimmed" fw={700} tt="uppercase">
                    Standard shapes — structural demos
                </Text>
                <Group gap="xs" wrap="wrap" data-pokie-starting-point-actions>
                    <Button variant="default" onClick={onStartLines20}>5×3 · 20 lines</Button>
                    <Button variant="default" onClick={onStartWays}>5×3 · 243 ways</Button>
                    <Button variant="default" onClick={onStartWays6x5}>6×5 · ways</Button>
                    <Button variant="default" onClick={onStartClusters}>Clusters</Button>
                    <Button variant="default" onClick={onStartClusters6x5}>6×5 · clusters</Button>
                    <Badge size="xs" color="yellow" variant="light" data-pokie-structural-demo="templates">structural demo</Badge>
                </Group>
                <Text size="xs" c="dimmed">
                    These reuse this draft&apos;s symbols and paytable; they are structural starting points, not
                    balanced math. The 20-line option is a separate standard shape, not the three-line starter above.
                </Text>
            </Stack>
            <Group gap="xs" wrap="wrap" mt="sm" data-pokie-starting-point-actions>
                <Button variant="default" onClick={onImportPar}>Open PAR import</Button>
                <Button variant="default" onClick={onOpenProject}>Open Projects</Button>
                <Anchor component="button" type="button" size="xs" onClick={onMoreStarts}>
                    Blank or generated template
                </Anchor>
            </Group>
            <details style={{marginTop: "var(--mantine-spacing-sm)"}}>
                <summary style={{cursor: "pointer"}}>
                    <Text span size="sm">Compare the three starting paths</Text>
                </summary>
                <SimpleGrid cols={{base: 1, sm: 3}} spacing="sm" mt="sm">
                    <Paper withBorder p="sm" radius="md">
                        <Stack gap="xs">
                            <Text fw={600}>New slot</Text>
                            <Text size="xs" c="dimmed">
                                Start from the ready-to-edit 5×3 starter: four symbols, three paylines and a
                                working paytable. <strong>Lines</strong> is the balanced demo. <strong>Ways</strong>{" "}
                                and <strong>Clusters</strong> keep that same paytable and are structural demos only
                                until you retune the math.
                            </Text>
                        </Stack>
                    </Paper>
                    <Paper withBorder p="sm" radius="md">
                        <Stack gap="xs">
                            <Text fw={600}>Import a PAR sheet</Text>
                            <Text size="xs" c="dimmed">
                                A PAR sheet is the standard slot-math spreadsheet (.xlsx): paytable, reels and RTP
                                in one exchange file. Bring one into the draft, compare its math first, then apply
                                it only when you choose.
                            </Text>
                        </Stack>
                    </Paper>
                    <Paper withBorder p="sm" radius="md">
                        <Stack gap="xs">
                            <Text fw={600}>Open an existing game</Text>
                            <Text size="xs" c="dimmed">
                                Continue a saved game design, or add a game package, an outcome table or a PAR
                                workbook from your computer.
                            </Text>
                        </Stack>
                    </Paper>
                </SimpleGrid>
            </details>
        </PageSection>
    );
}
