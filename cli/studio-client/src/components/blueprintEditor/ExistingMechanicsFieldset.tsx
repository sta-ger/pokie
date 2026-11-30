import {WeightedBonusFieldset} from "./WeightedBonusFieldset";
import {FeatureChainsFieldset} from "./FeatureChainsFieldset";
import {WildModifiersFieldset} from "./WildModifiersFieldset";
import {validateAuthoredMechanics} from "../../../../../src/generated/validateAuthoredMechanics";
import {IssueList} from "../common/IssueList";
import {Button, Checkbox, NumberInput, Select, Stack, Text, TextInput} from "@mantine/core";
import {useState} from "react";
import type {GameBlueprintLockAndSpin, GameBlueprintJackpot, GameBlueprintMechanics} from "../../../../../src/generated/GameBlueprint";
import type {BlueprintMutate} from "../../hooks/useBlueprintEditor";
import {PageSection} from "../common/PageSection";
import {asStringList} from "../../domain/asStringList";
import {lockAndSpinPreset, jackpotPreset, type MechanicStartingPreset} from "../../domain/mechanicPresets";
import {MechanicPresetSelect} from "./MechanicPresetSelect";

/** Shared Home/Project draft controls. Persistence remains the editor's explicit Apply/Save. */
export function ExistingMechanicsFieldset({blueprint, mutate}: {blueprint: Record<string, unknown>; mutate: BlueprintMutate}) {
    const mechanics = (blueprint.mechanics ?? {}) as GameBlueprintMechanics;
    const symbols = asStringList(blueprint.symbols);
    const hold = mechanics.lockAndSpin;
    const jackpot = mechanics.jackpot;
    const [holdPreset, setHoldPreset] = useState<MechanicStartingPreset>("safe");
    const [jackpotPresetValue, setJackpotPresetValue] = useState<MechanicStartingPreset>("safe");
    const issues = validateAuthoredMechanics(blueprint);
    const holdEditable = isObject(hold) && typeof hold.minimumCount === "number" && typeof hold.initialRespins === "number" &&
        isObject(hold.payout) && typeof hold.payout.amountsAreBetMultiples === "boolean" && isObject(hold.symbolEffects) &&
        Object.values(hold.symbolEffects).every(effect => isObject(effect) && (effect.kind === "value" ? typeof effect.amount === "number" : effect.kind === "multiplier" && typeof effect.factor === "number"));
    const jackpotEditable = isObject(jackpot) && isObject(jackpot.pool) && typeof jackpot.pool.id === "string" &&
        (jackpot.pool.type === "fixed" ? typeof jackpot.pool.amount === "number" : jackpot.pool.type === "accumulating" && typeof jackpot.pool.seedValue === "number") &&
        isObject(jackpot.trigger) && typeof jackpot.trigger.symbolId === "string" && typeof jackpot.trigger.minimumCount === "number" &&
        isObject(jackpot.contribution) && typeof jackpot.contribution.percentage === "number";

    const set = (key: "lockAndSpin" | "jackpot", value: GameBlueprintLockAndSpin | GameBlueprintJackpot | undefined): void => mutate(b => {
        const next = {...(b.mechanics as GameBlueprintMechanics ?? {})};
        if (value === undefined) Reflect.deleteProperty(next, key);
        else Object.assign(next, {[key]: value});
        b.mechanics = next;
    });
    return <Stack>
        <IssueList title="Mechanic validation" issues={issues} />
        <WeightedBonusFieldset blueprint={blueprint} mutate={mutate} />
        <FeatureChainsFieldset blueprint={blueprint} mutate={mutate} />
        <WildModifiersFieldset blueprint={blueprint} mutate={mutate} />
        <PageSection legend="Lock & Spin">
            {hold === undefined && <Stack gap="xs">
                <MechanicPresetSelect
                    mechanic="lock-and-spin"
                    value={holdPreset}
                    onChange={setHoldPreset}
                    description="Demo starter: collect 1 symbol, 3 respins, 1× values. Conservative: 2 symbols, 2 respins. Generous: 3 respins, 2× values."
                />
                <Button onClick={() => set("lockAndSpin", lockAndSpinPreset(symbols, holdPreset))}>Add Lock & Spin</Button>
            </Stack>}
            {hold !== undefined && !holdEditable && <Stack>
                <Text>The Lock & Spin draft is incomplete or malformed. Correct mechanics.lockAndSpin in JSON and Apply JSON, or remove the mechanic. Your draft is saved.</Text>
                <Button onClick={() => set("lockAndSpin", undefined)}>Remove Lock & Spin</Button>
            </Stack>}
            {hold !== undefined && holdEditable && <Stack>
                <NumberInput label="Lock & Spin minimum count" value={hold.minimumCount} onChange={v => set("lockAndSpin", {...hold, minimumCount: Number(v)})} />
                <NumberInput label="Initial and reset respins" value={hold.initialRespins} onChange={v => set("lockAndSpin", {...hold, initialRespins: Number(v)})} />
                <Text>Retrigger policy: reset-on-new-lock. Payout: sum-with-multiplier.</Text>
                <Checkbox label="Values are entry bet multiples" checked={hold.payout.amountsAreBetMultiples} onChange={e => set("lockAndSpin", {...hold, payout: {...hold.payout, amountsAreBetMultiples: e.currentTarget.checked}})} />
                {symbols.map(symbol => {
                    const effect = hold.symbolEffects[symbol];
                    return <Stack key={symbol}>
                        <Select label={`${symbol} Lock & Spin effect`} data={[{value: "none", label: "Not collectible"}, {value: "value", label: "Value"}, {value: "multiplier", label: "Multiplier"}]} value={effect?.kind ?? "none"} onChange={kind => {
                            const effects = {...hold.symbolEffects};
                            if (kind === "none") Reflect.deleteProperty(effects, symbol);
                            else effects[symbol] = kind === "multiplier" ? {kind, factor: 1} : {kind: "value", amount: 1};
                            set("lockAndSpin", {...hold, symbolEffects: effects});
                        }} />
                        {effect && <NumberInput label={`${symbol} effect amount`} value={effect.kind === "value" ? effect.amount : effect.factor} onChange={v => set("lockAndSpin", {...hold, symbolEffects: {...hold.symbolEffects, [symbol]: effect.kind === "value" ? {kind: "value", amount: Number(v)} : {kind: "multiplier", factor: Number(v)}}})} />}
                    </Stack>;
                })}
                <Button onClick={() => set("lockAndSpin", undefined)}>Remove Lock & Spin</Button>
            </Stack>}
        </PageSection>
        <PageSection legend="Jackpot">
            {jackpot === undefined && <Stack gap="xs">
                <MechanicPresetSelect
                    mechanic="jackpot"
                    value={jackpotPresetValue}
                    onChange={setJackpotPresetValue}
                    description="Demo starter: 10× fixed pool, 1% contribution, 1 trigger symbol. Conservative: 25×, 0.5%, 2 symbols. Generous: 100×, 1%, 1 symbol."
                />
                <Button onClick={() => set("jackpot", jackpotPreset(symbols, jackpotPresetValue))}>Add jackpot</Button>
            </Stack>}
            {jackpot !== undefined && !jackpotEditable && <Stack>
                <Text>The jackpot draft is incomplete or malformed. Correct mechanics.jackpot in JSON and Apply JSON, or remove the mechanic. Your draft is saved.</Text>
                <Button onClick={() => set("jackpot", undefined)}>Remove jackpot</Button>
            </Stack>}
            {jackpot !== undefined && jackpotEditable && <Stack>
                <TextInput label="Jackpot pool id" value={jackpot.pool.id} onChange={e => set("jackpot", {...jackpot, pool: {...jackpot.pool, id: e.currentTarget.value}})} />
                <Select label="Jackpot pool type" data={["fixed", "accumulating"]} value={jackpot.pool.type} onChange={v => set("jackpot", {...jackpot, pool: v === "accumulating" ? {id: jackpot.pool.id, type: "accumulating", seedValue: 10} : {id: jackpot.pool.id, type: "fixed", amount: 10}})} />
                <NumberInput label="Jackpot amount or seed" value={jackpot.pool.type === "fixed" ? jackpot.pool.amount : jackpot.pool.seedValue} onChange={v => set("jackpot", {...jackpot, pool: jackpot.pool.type === "fixed" ? {...jackpot.pool, amount: Number(v)} : {...jackpot.pool, seedValue: Number(v)}})} />
                <NumberInput label="Jackpot contribution fraction" value={jackpot.contribution.percentage} onChange={v => set("jackpot", {...jackpot, contribution: {type: "percentage", percentage: Number(v)}})} />
                <Select label="Jackpot trigger symbol" data={symbols} value={jackpot.trigger.symbolId} onChange={v => set("jackpot", {...jackpot, trigger: {...jackpot.trigger, symbolId: v ?? ""}})} />
                <NumberInput label="Jackpot minimum count" value={jackpot.trigger.minimumCount} onChange={v => set("jackpot", {...jackpot, trigger: {...jackpot.trigger, minimumCount: Number(v)}})} />
                <Text>Single-tier award. Accumulating pools belong to one session.</Text>
                <Button onClick={() => set("jackpot", undefined)}>Remove jackpot</Button>
            </Stack>}
        </PageSection>
    </Stack>;
}

function isObject(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}
