import type {JsonValue} from "../json/JsonValue.js";
import type {RoundRecord} from "../roundrecord/RoundRecord.js";
import type {StakeEngineRoundProjectionContext} from "./StakeEngineRoundEventsProjecting.js";

// Game-specific top-level fields for one Stake Engine book line. Stake's own format only requires
// {id, events, payoutMultiplier}; real math-sdk games often add extra top-level fields the client reads
// (slotgame-1, for example, adds criteria/baseGameWins/freeGameWins/state). Those fields are not part of
// Stake's standardized schema, so POKIE never invents them: a game supplies this projector explicitly.
export type StakeEngineBookLineExtras = Readonly<Record<string, JsonValue>>;

// RoundRecord -> game-specific book-line extras projection. The mode's own cost is supplied for the same
// reason as StakeEngineRoundEventsProjecting: any amount copied into extras may need Stake unit conversion.
// May return undefined for "no extras on this outcome". May throw; the exporter turns that into a blocking
// validation issue rather than a crash. The returned object must be canonical-JSON-safe, and may not contain
// the reserved keys "id", "events" or "payoutMultiplier".
export interface StakeEngineBookLineExtrasProjecting<T extends string | number = string> {
    project(record: RoundRecord<T>, context: StakeEngineRoundProjectionContext): StakeEngineBookLineExtras | undefined;
}
