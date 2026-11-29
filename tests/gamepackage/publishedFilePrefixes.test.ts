import fs from "fs";
import os from "os";
import path from "path";
import {publishedFilePrefixes, runtimeDependencyFilePrefixes} from "@fromstan/pokie";

function packageWith(files: unknown, manifest: Record<string, unknown> = {}): string {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-published-files-"));
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({name: "fixture", files, ...manifest}));
    return root;
}

describe("publishedFilePrefixes", () => {
    const roots: string[] = [];
    afterEach(() => {
        for (const root of roots.splice(0)) fs.rmSync(root, {recursive: true, force: true});
    });

    it("returns normalized prefixes and always keeps package.json", () => {
        const root = packageWith(["./dist/", "src", "README.md"]);
        roots.push(root);

        expect(publishedFilePrefixes(root)).toEqual(["package.json", "dist", "src", "README.md"]);
    });

    it("falls back to a full copy for globs, negations and malformed entries", () => {
        for (const files of [["dist/*.js"], ["dist", "!dist/test"], [42], []]) {
            const root = packageWith(files);
            roots.push(root);
            expect(publishedFilePrefixes(root)).toBeUndefined();
        }
    });

    it("falls back to a full copy when package.json is missing", () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-published-files-"));
        roots.push(root);
        expect(publishedFilePrefixes(root)).toBeUndefined();
    });
});

describe("runtimeDependencyFilePrefixes", () => {
    const roots: string[] = [];
    afterEach(() => {
        for (const root of roots.splice(0)) fs.rmSync(root, {recursive: true, force: true});
    });

    it("uses the host runtime's public export roots instead of its whole published tree", () => {
        const root = packageWith(["dist/", "src/", "docs/"], {
            name: "@fromstan/pokie",
            exports: {
                ".": {import: "./dist/esm/index.js"},
                "./client/player": {import: "./dist/cli/client/player/index.js"},
                "./browser": {import: "./dist/esm/browser.js"},
            },
        });
        roots.push(root);

        expect(runtimeDependencyFilePrefixes(root)).toEqual([
            "package.json",
            "dist/esm",
            "dist/cli/client/player",
        ]);
    });

    it("does not change the copy shape of any other package", () => {
        const root = packageWith(["dist/", "src/"], {name: "some-other-game", exports: {".": "./dist/index.js"}});
        roots.push(root);

        expect(runtimeDependencyFilePrefixes(root)).toBeUndefined();
        expect(publishedFilePrefixes(root)).toEqual(["package.json", "dist", "src"]);
    });
});
