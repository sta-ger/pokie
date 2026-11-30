import type {PromptAdapting} from "./PromptAdapting.js";
import type {WizardResult} from "./WizardResult.js";

// Lets a caller steer two things without forking the question flow itself: which id/name the game id
// question offers as its own default (instead of minting a fresh random suggestion — see
// SlotGameNameGenerating), and how the final "where to save" question is worded/defaulted. Both are
// optional -- omitted, the wizard behaves exactly as it always has (a random id/name suggestion, and
// "Output directory [./<id>]").
export type GameBlueprintWizardOptions = {
    // e.g. "pokie create <name>"'s own given name -- pre-fills (not locks) the id and name questions'
    // own defaults, the same derivation applyBlueprintNameOverride uses elsewhere.
    presetName?: string;
    // Overrides the destination question's own wording/default -- omitted, it asks for a package
    // *directory* (the wizard's original default); "pokie create" (its only caller today) always
    // supplies this to ask for a blueprint *file* instead. Unlike the directory question (raw.length
    // === 0 resolves to WizardResult.outDir
    // undefined, left for the caller to default), a supplied destination always resolves to a concrete
    // path -- the caller already knows exactly what that default should be.
    destination?: {
        label: string;
        defaultPathFor: (id: string) => string;
    };
    // A caller-owned, already-decided destination. When present the wizard does not ask where to save
    // at all; "pokie edit" uses this so --out (or the source file when --out is omitted) is not asked
    // again after every field question.
    fixedDestination?: string;
    // e.g. "pokie edit <blueprint>"'s own flag -- when true, every question that has no Enter-default
    // at all in a plain "create" run (manifest id/name, wilds, scatters, paylines, the reel-weighting
    // mode, free games) instead defaults to -- and Enter *preserves* -- the value already sitting on
    // the GameBlueprint this wizard was constructed with (see GameBlueprintWizard's own
    // "createDefaultBlueprint" constructor param, which "pokie edit" seeds with the blueprint it loaded
    // rather than the starter template "pokie create" seeds it with). Omitted (the default), every
    // question behaves exactly as it always has -- this flag changes nothing about "pokie create"'s own
    // wizard run.
    editing?: boolean;
};

export interface GameBlueprintWizarding {
    // Interactively collects a GameBlueprint (and output dir) via "prompt". Resolves with null if the
    // user cancels partway through, instead of throwing — cancellation isn't an error.
    run(prompt: PromptAdapting, options?: GameBlueprintWizardOptions): Promise<WizardResult | null>;
}
