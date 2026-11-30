import {spinPlaySession} from "../../../cli/studio-client/src/api/apiClient.js";

function response(status: number, body: Record<string, unknown>) {
    return () => Promise.resolve({status, ok: status >= 200 && status < 300, json: () => Promise.resolve(body)});
}

describe("spinPlaySession", () => {
    it("keeps a game-level blocked refusal in the typed blocked result", async () => {
        const result = await spinPlaySession(
            response(400, {
                code: "blocked",
                error: "Session cannot play the next round (canPlayNextGame() returned false).",
            }),
            "session-1",
            5,
        );

        expect(result).toMatchObject({
            status: "blocked",
            code: "blocked",
            message: "Session cannot play the next round (canPlayNextGame() returned false).",
        });
    });

    it("still treats a rejected command code as a session error", async () => {
        const result = await spinPlaySession(
            response(400, {code: "invalid-command", error: "Bet may not be negative."}),
            "session-1",
            -1,
        );

        expect(result.status).toBe("error");
        if (result.status === "error") {
            expect(result.code).toBe("invalid-command");
            expect(result.message).toContain("Bet may not be negative.");
        }
    });
});
