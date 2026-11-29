import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {StudioBlueprintService} from "../../../cli/studio/blueprint/StudioBlueprintService.js";
import {StudioHomeService} from "../../../cli/studio/home/StudioHomeService.js";

describe("StudioBlueprintService source backups", () => {
    it("keeps the immediately previous authored file as a single .bak before overwriting", () => {
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-blueprint-backup-"));
        try {
            const fixture = JSON.parse(fs.readFileSync(
                path.join(process.cwd(), "tests/e2e/fixtures/free-games-scope.json"),
                "utf8",
            )) as {info: {id: string; name: string}};
            fixture.info.id = "backup-e2e";
            fixture.info.name = "Backup E2E";
            const changed = structuredClone(fixture);
            changed.info.name = "Backup E2E changed";

            const service = new StudioBlueprintService(
                "2.0.0",
                path.join(directory, "studio-root"),
                new StudioHomeService("2.0.0"),
            );
            const source = path.join(directory, "blueprint.json");
            expect(service.save(source, fixture, false).status).toBe("ok");
            expect(fs.existsSync(`${source}.bak`)).toBe(false);

            expect(service.save(source, changed, true).status).toBe("ok");
            expect(JSON.parse(fs.readFileSync(source, "utf8")).info.name).toBe("Backup E2E changed");
            expect(JSON.parse(fs.readFileSync(`${source}.bak`, "utf8")).info.name).toBe("Backup E2E");
        } finally {
            fs.rmSync(directory, {recursive: true, force: true});
        }
    });
});
