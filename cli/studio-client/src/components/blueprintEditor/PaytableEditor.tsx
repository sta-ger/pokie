import {Alert, Button, Group, List, Modal, NumberInput, Select, Table, Text, Textarea, TextInput} from "@mantine/core";
import {useEffect, useState} from "react";
import {asStringList} from "../../domain/asStringList";
import {duplicatePaytablePayout, removePaytablePayout, replacePaytableRows, setPaytablePayout} from "../../domain/blueprintFormOps";
import {parsePayoutInput} from "../../domain/paytableInput";
import {parsePaytablePaste} from "../../domain/paytablePaste";
import type {BlueprintMutate} from "../../hooks/useBlueprintEditor";
import {PageSection} from "../common/PageSection";
import {QuickActions} from "../common/QuickActions";
import {RowActions} from "../common/RowActions";
import {symbolArtworkFromBlueprint, SymbolPresentation} from "../common/SymbolPresentation";

type PaytableRow = {symbolId: string; matchCount: number; payout: number};

// A payout field must stay editable while the user types, but a blank/text/negative value may never be
// silently rewritten or committed as 0. A plain text field keeps the exact draft (including a leading
// minus or an empty value), so parsePayoutInput can reject it visibly on blur instead of Mantine's
// NumberInput sanitizing the evidence away before validation runs. Valid values commit immediately:
// the exact-math preview reads the committed draft, so a visible number that is still waiting for blur
// must never leave an older "exact" result looking current.
function PayoutInput({label, value, onCommit}: {label: string; value: number; onCommit: (value: number) => void}) {
    const [draft, setDraft] = useState<number | string>(value);
    const [error, setError] = useState<string>();
    const [warning, setWarning] = useState<string>();

    useEffect(() => {
        setDraft(value);
        setError(undefined);
        // A committed zero is still a zero: surface the same warning after the parent rerenders with
        // the new value, rather than letting the value-sync effect erase the just-shown warning.
        setWarning(value === 0 ? "A zero payout disables this win. Remove the row if you meant to delete it." : undefined);
    }, [value]);

    return (
        <div>
            <TextInput
                aria-label={label}
                inputMode="decimal"
                value={draft}
                onChange={(event) => {
                    const next = event.currentTarget.value;
                    setDraft(next);
                    setError(undefined);
                    setWarning(undefined);
                    const parsed = parsePayoutInput(next, value);
                    if (parsed.error === undefined) {
                        setWarning(parsed.warning);
                        if (parsed.value !== value) {
                            onCommit(parsed.value);
                        }
                    }
                }}
                onBlur={() => {
                    const parsed = parsePayoutInput(draft, value);
                    setDraft(parsed.value);
                    setError(parsed.error);
                    setWarning(parsed.warning);
                    if (parsed.error === undefined && parsed.value !== value) {
                        onCommit(parsed.value);
                    }
                }}
                onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                }}
                error={error}
                description={warning}
            />
        </div>
    );
}

function flattenPaytable(value: unknown): PaytableRow[] {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return [];
    }
    const rows: PaytableRow[] = [];
    for (const [symbolId, payouts] of Object.entries(value as Record<string, unknown>)) {
        if (typeof payouts !== "object" || payouts === null || Array.isArray(payouts)) {
            continue;
        }
        for (const [times, multiplier] of Object.entries(payouts as Record<string, unknown>)) {
            if (typeof multiplier === "number") {
                rows.push({symbolId, matchCount: Number(times), payout: multiplier});
            }
        }
    }
    return rows;
}

export function PaytableEditor({blueprint, mutate}: {blueprint: Record<string, unknown>; mutate: BlueprintMutate}) {
    const symbols = asStringList(blueprint.symbols);
    const symbolOrder = new Map(symbols.map((symbol, index) => [symbol, index]));
    const rows = flattenPaytable(blueprint.paytable).sort((left, right) => {
        const leftOrder = symbolOrder.get(left.symbolId);
        const rightOrder = symbolOrder.get(right.symbolId);
        if (leftOrder !== undefined || rightOrder !== undefined) {
            return (leftOrder ?? Number.MAX_SAFE_INTEGER) - (rightOrder ?? Number.MAX_SAFE_INTEGER)
                || left.matchCount - right.matchCount;
        }
        return left.symbolId.localeCompare(right.symbolId) || left.matchCount - right.matchCount;
    });
    const maxMatchCount = typeof blueprint.reels === "number" && blueprint.reels > 0 ? blueprint.reels : 1;
    const artwork = symbolArtworkFromBlueprint(blueprint);

    const [newSymbol, setNewSymbol] = useState<string | null>(null);
    const [newMatchCount, setNewMatchCount] = useState<number | string>("");
    const [newPayout, setNewPayout] = useState<number | string>("");
    const [pasteOpened, setPasteOpened] = useState(false);
    const [pasteText, setPasteText] = useState("");
    const paste = parsePaytablePaste(pasteText, symbols, maxMatchCount);

    return (
        <PageSection legend="Paytable">
            <Table.ScrollContainer minWidth={480}>
                <Table>
                    <Table.Thead>
                        <Table.Tr>
                            <Table.Th>Symbol</Table.Th>
                            <Table.Th>Match count</Table.Th>
                            <Table.Th>Payout (x bet)</Table.Th>
                            <Table.Th />
                        </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                        {rows.map((row) => (
                            <Table.Tr key={`${row.symbolId}-${row.matchCount}`}>
                                <Table.Td><SymbolPresentation symbolId={row.symbolId} artwork={artwork} /></Table.Td>
                                <Table.Td>{row.matchCount}</Table.Td>
                                <Table.Td>
                                    <PayoutInput
                                        label={`${row.symbolId}, ${row.matchCount} symbols payout`}
                                        value={row.payout}
                                        onCommit={(value) => mutate((b) => setPaytablePayout(b, row.symbolId, row.matchCount, value))}
                                    />
                                </Table.Td>
                                <Table.Td>
                                    <RowActions
                                        itemLabel={`${row.symbolId}, ${row.matchCount} symbols payout`}
                                        onDuplicate={() => mutate((b) => duplicatePaytablePayout(b, row.symbolId, row.matchCount, maxMatchCount))}
                                        onRemove={() => mutate((b) => removePaytablePayout(b, row.symbolId, row.matchCount))}
                                    />
                                </Table.Td>
                            </Table.Tr>
                        ))}
                    </Table.Tbody>
                </Table>
            </Table.ScrollContainer>
            <QuickActions>
                <Select aria-label="Symbol" placeholder="Symbol" data={symbols} value={newSymbol} onChange={setNewSymbol} />
                <NumberInput aria-label="Match count" placeholder="Match count" min={2} step={1} value={newMatchCount} onChange={setNewMatchCount} />
                <NumberInput aria-label="Payout" placeholder="Payout" value={newPayout} onChange={setNewPayout} />
                <Group>
                    <Button
                        variant="default"
                        onClick={() => {
                            const matchCountText = String(newMatchCount).trim();
                            const payoutText = String(newPayout).trim();
                            const matchCount = Number(matchCountText);
                            const payout = Number(payoutText);
                            if (newSymbol === null || newSymbol.length === 0
                                || matchCountText.length === 0 || !Number.isFinite(matchCount) || matchCount < 2
                                || payoutText.length === 0 || !Number.isFinite(payout) || payout < 0) {
                                return;
                            }
                            mutate((b) => setPaytablePayout(b, newSymbol, matchCount, payout));
                        }}
                    >
                        Add payout
                    </Button>
                </Group>
            </QuickActions>
            <QuickActions>
                <Button variant="default" onClick={() => setPasteOpened(true)}>
                    Paste from spreadsheet
                </Button>
            </QuickActions>
            <Modal opened={pasteOpened} onClose={() => setPasteOpened(false)} title="Paste paytable" size="lg">
                <Text size="sm" c="dimmed" mb="sm">
                    Copy three columns from a spreadsheet: symbol, match count, payout. Comma- or tab-separated
                    text is accepted; a header row is optional. This replaces the current paytable when applied.
                </Text>
                <Textarea
                    aria-label="Paytable spreadsheet paste"
                    data-pokie-paytable-paste
                    minRows={8}
                    autosize
                    value={pasteText}
                    onChange={(event) => setPasteText(event.currentTarget.value)}
                    placeholder={"Symbol\tMatches\tPayout\nA\t3\t5\nA\t4\t10\nA\t5\t20"}
                />
                {pasteText.trim().length > 0 && (
                    <Alert
                        color={paste.status === "ok" ? "teal" : "red"}
                        variant="light"
                        mt="sm"
                        title={paste.status === "ok" ? `${paste.rows.length} row${paste.rows.length === 1 ? "" : "s"} ready` : "Fix the paste before applying"}
                    >
                        {paste.status === "ok" ? (
                            <Text size="sm">
                                {paste.skippedHeader ? "Header skipped. " : ""}
                                Applying replaces all {rows.length} current row{rows.length === 1 ? "" : "s"} with this table.
                            </Text>
                        ) : (
                            <List size="sm">
                                {paste.errors.slice(0, 6).map((error, index) => (
                                    <List.Item key={index}>{error}</List.Item>
                                ))}
                                {paste.errors.length > 6 && <List.Item>…and {paste.errors.length - 6} more.</List.Item>}
                            </List>
                        )}
                    </Alert>
                )}
                <Group justify="flex-end" mt="md">
                    <Button variant="default" onClick={() => setPasteOpened(false)}>Cancel</Button>
                    <Button
                        data-pokie-paytable-paste-apply
                        disabled={paste.status !== "ok"}
                        onClick={() => {
                            if (paste.status !== "ok") return;
                            mutate((draft) => replacePaytableRows(draft, paste.rows));
                            setPasteOpened(false);
                            setPasteText("");
                        }}
                    >
                        Replace paytable
                    </Button>
                </Group>
            </Modal>
        </PageSection>
    );
}
