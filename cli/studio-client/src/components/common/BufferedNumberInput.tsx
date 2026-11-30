import {NumberInput, type NumberInputProps} from "@mantine/core";
import {useEffect, useState} from "react";

// NumberInput counterpart to BufferedTextInput -- same commit-on-blur semantics, same fix for staying
// visually correct after the underlying array is reordered/had an item removed.
export function BufferedNumberInput({
    value,
    onCommit,
    allowEmpty = false,
    onEmpty,
    ...rest
}: Omit<NumberInputProps, "value" | "onChange" | "onBlur"> & {
    value: number | string;
    /**
     * Returning `false` rejects the draft: the field restores its last committed `value` instead of
     * keeping text the model never accepted (for example a fractional payline row).
     */
    onCommit: (value: number) => boolean | void;
    /** Optional fields may be cleared to `undefined` through `onEmpty` instead of restoring `value`. */
    allowEmpty?: boolean;
    onEmpty?: () => void;
}) {
    const [draft, setDraft] = useState<number | string>(value);
    useEffect(() => {
        setDraft(value);
    }, [value]);

    return (
        <NumberInput
            {...rest}
            value={draft}
            onChange={setDraft}
            onBlur={() => {
                // A blank or non-numeric draft is not the number zero. Number("") is 0, so committing
                // it here used to turn a cleared bet/payline field into a real zero the author never
                // entered. Restore the last committed value instead; a field that genuinely supports
                // removal (for example the optional max-win cap) has its own explicit Remove action.
                if (typeof draft === "string" && draft.trim().length === 0) {
                    if (allowEmpty && onEmpty !== undefined) {
                        onEmpty();
                    } else {
                        setDraft(value);
                    }
                    return;
                }
                const parsed = Number(draft);
                if (Number.isFinite(parsed)) {
                    if (onCommit(parsed) === false) {
                        setDraft(value);
                    }
                } else {
                    setDraft(value);
                }
            }}
        />
    );
}
