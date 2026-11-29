import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {StudioCommand} from "../../../cli/commands/StudioCommand.js";
import {StudioServer} from "../../../cli/studio/StudioServer.js";

const REPO_ROOT = path.resolve(__dirname, "../../..");

describe("Studio symbol artwork route", () => {
    let server: StudioServer | undefined;
    let baseUrl = "";
    let tempHome = "";
    let previousCwd = "";
    const previousEnvironment: Record<string, string | undefined> = {};

    beforeAll(async () => {
        tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-studio-artwork-"));
        previousCwd = process.cwd();
        for (const key of ["HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME"]) {
            previousEnvironment[key] = process.env[key];
        }
        process.env.HOME = tempHome;
        process.env.XDG_CONFIG_HOME = path.join(tempHome, ".config");
        process.env.XDG_DATA_HOME = path.join(tempHome, ".local", "share");
        process.env.XDG_STATE_HOME = path.join(tempHome, ".local", "state");
        jest.spyOn(os, "homedir").mockReturnValue(tempHome);
        process.chdir(tempHome);

        const fakeProcess = {once: () => fakeProcess, exit: () => undefined} as unknown as NodeJS.Process;
        const command = new StudioCommand("2.0.0", REPO_ROOT, {
            createServer: (options) => {
                const created = new StudioServer(options);
                const start = created.start.bind(created);
                created.start = async () => {
                    const address = await start();
                    baseUrl = `http://${address.host}:${address.port}`;
                    return address;
                };
                server = created;
                return created;
            },
            openBrowser: () => undefined,
            studioRoot: path.join(REPO_ROOT, "cli/studio-client"),
            process: fakeProcess,
        });
        await command.run(["--port", "0", "--no-open"]);
    });

    afterAll(async () => {
        await server?.stop().catch(() => undefined);
        process.chdir(previousCwd);
        for (const [key, value] of Object.entries(previousEnvironment)) {
            if (value === undefined) Reflect.deleteProperty(process.env, key);
            else process.env[key] = value;
        }
        jest.restoreAllMocks();
        fs.rmSync(tempHome, {recursive: true, force: true});
    });

    it("answers an empty artwork map instead of 404 when no Blueprint is active", async () => {
        const response = await fetch(`${baseUrl}/api/project/symbol-artwork`);
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({artwork: {}});
    });
});
