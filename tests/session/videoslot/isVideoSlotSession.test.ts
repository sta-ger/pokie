import {GameSession, VideoSlotSession, isVideoSlotSession} from "@fromstan/pokie";

describe("isVideoSlotSession", () => {
    it("recognizes a real video slot session", () => {
        const session = new VideoSlotSession();
        expect(isVideoSlotSession(session)).toBe(true);
    });

    it("does not claim a generic game session is a video slot session", () => {
        expect(isVideoSlotSession(new GameSession())).toBe(false);
    });

    it("does not rely on instanceof across separately installed copies", () => {
        const session = new VideoSlotSession();
        const structuralClone = Object.create(Reflect.getPrototypeOf(session), Object.getOwnPropertyDescriptors(session));
        expect(isVideoSlotSession(structuralClone)).toBe(true);
    });

    it("rejects missing or non-function members", () => {
        expect(isVideoSlotSession(undefined)).toBe(false);
        expect(isVideoSlotSession({play: () => undefined, getSymbolsCombination: "not a function"})).toBe(false);
    });
});
