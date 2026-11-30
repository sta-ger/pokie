import {expect, test} from "@playwright/test";
import {execFileSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function writeExactMathProject(label: string, reels: number, stripLength: number, symbolCount: number): string {
    const root = path.join(
        process.env.POKIE_E2E_HOME ?? path.join(os.homedir(), ".pokie-e2e-home"),
        "tmp",
        `exact-${label}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    );
    fs.mkdirSync(root, {recursive: true});
    const symbols = ["A", "K", "Q", "J", "10", "9", "8"].slice(0, symbolCount);
    const strips = Array.from({length: reels}, (_, reel) =>
        Array.from({length: stripLength}, (_, index) => symbols[(index + reel) % symbols.length]!),
    );
    const paytable = Object.fromEntries(symbols.map((symbol, rank) => [
        symbol,
        Object.fromEntries(Array.from({length: reels - 2}, (_, index) => {
            const matchCount = index + 3;
            return [String(matchCount), (symbolCount - rank) * (matchCount - 2)];
        })),
    ]));
    const file = path.join(root, `${label}.blueprint.json`);
    fs.writeFileSync(file, JSON.stringify({
        info: {id: `exact-${label}-${Date.now()}`, name: `Exact ${label}`, version: "0.1.0"},
        reels,
        rows: 3,
        symbols,
        paytable,
        reelStrips: strips,
        availableBets: [1],
    }, null, 2));
    return file;
}

function exactProgressJob(id: string, durationMs: number, current: number, total: number) {
    return {
        id,
        status: "running" as const,
        cancellationRequested: false,
        lifecycleStage: "generation" as const,
        durationMs,
        progress: {processedRawIndex: String(current), progressTotal: String(total)},
        durableProgress: {stage: "generation", unit: "raw combinations", current: String(current), total: String(total)},
    };
}

test("Home opens at the top with the design intro visible", async ({page}) => {
    await page.goto("/#/home/design");
    await expect(page.getByRole("heading", {name: "Design Your Game"})).toBeVisible();
    await expect(page.getByText(/no code needed for those steps/i)).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
});

test("the starting-point launcher stays compact after the starter is loaded", async ({page}) => {
    await page.goto("/#/home/design");
    const launcher = page.locator("[data-pokie-starting-point]");
    await expect(launcher).toBeVisible();
    const box = await launcher.boundingBox();
    expect(box).not.toBeNull();
    // The launcher also carries the starter's demo-math note and the standard-shape caveat; 340 keeps
    // both visible while still holding the whole starting decision to roughly a third of the viewport.
    expect(box!.height).toBeLessThan(340);
    await expect(page.getByRole("button", {name: "Use the starter"})).toBeVisible();
    await expect(page.getByRole("button", {name: "Open PAR import"})).toBeVisible();
    await expect(page.getByRole("button", {name: "Open Projects"})).toBeVisible();
    await expect(page.getByText("Start from the ready-to-edit 5×3 starter", {exact: false})).toBeHidden();
});

test("the guided landing offers the three starting paths before the full form", async ({page}) => {
    await page.goto("/#/home/design");
    await expect(page.getByText("Choose a starting point", {exact: true})).toBeVisible();
    await expect(page.getByRole("button", {name: "Use the starter"})).toBeVisible();
    await expect(page.getByRole("button", {name: "Open PAR import"})).toBeVisible();
    await expect(page.getByRole("button", {name: "Open Projects"})).toBeVisible();
});

test("Create game design stays visible while the starter form scrolls", async ({page}) => {
    await page.goto("/#/home/design");
    const bar = page.locator("[data-pokie-primary-action-bar]");
    await expect(bar).toBeVisible();
    const create = page.getByRole("button", {name: /^(Create game design|Checking design…)$/});
    await expect(create).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 1600));
    await page.waitForTimeout(100);
    const box = await bar.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y).toBeLessThan(240);
});

test("Use the starter returns the primary Create action into view", async ({page}) => {
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Use the starter"}).click();
    await expect(page.getByRole("button", {name: /^(Create game design|Checking design…)$/})).toBeInViewport();
});

test("the mathematical definition comparison is collapsed until asked for", async ({page}) => {
    await page.goto("/#/home/design");
    await expect(page.getByText("Compare mathematical definitions", {exact: true}).first()).toBeVisible();
    await expect(page.getByRole("heading", {name: "Mathematical definition comparison"})).toBeHidden();
});

test("Layout exposes the lines, ways and clusters win model", async ({page}) => {
    await page.goto("/#/home/design");
    await page.getByRole("tab", {name: /Layout/}).click();
    await page.getByRole("combobox").click();
    await page.getByRole("option", {name: /Ways/}).click();
    await expect(page.getByText("Paylines are not used by this win model", {exact: true})).toBeVisible();
    await page.getByRole("combobox").click();
    await page.getByRole("option", {name: /Clusters/}).click();
    await expect(page.getByLabel("Minimum cluster size")).toBeVisible();
});

test("fractional or non-numeric reel and row sizes are rejected without changing the design", async ({page}) => {
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Use the starter"}).click();
    await page.getByRole("tab", {name: /Layout/}).click();

    const reels = page.getByRole("textbox", {name: "Reels", exact: true});
    await reels.fill("1.5");
    await reels.blur();
    await expect(reels).toHaveValue("5");
    await expect(page.getByText("Reels must be a whole number of at least 1.")).toBeVisible();

    const rows = page.getByRole("textbox", {name: "Rows", exact: true});
    await rows.fill("abc");
    await rows.blur();
    await expect(rows).toHaveValue("3");
    await expect(page.getByText("Rows must be a whole number of at least 1.")).toBeVisible();
});

test("switching to symbol weights fills a valid table from the current reels", async ({page}) => {
    await page.goto("/#/home/design");
    await page.getByRole("tab", {name: /Reels/}).click();
    await page.getByRole("radio", {name: "Symbol weights"}).check({force: true});
    await expect(page.getByText(/Symbol weights were filled from the reels/)).toBeVisible();
    await expect(page.getByRole("textbox", {name: "A weight"})).toBeVisible({timeout: 30_000});
    await expect(page.getByRole("textbox", {name: "K weight"})).toBeVisible();
    await expect(page.getByRole("textbox", {name: "Q weight"})).toBeVisible();
    await expect(page.getByRole("textbox", {name: "J weight"})).toBeVisible();
    await expect(page.getByText(/never appears in "symbolWeights"/)).toHaveCount(0);
    await expect(page.locator('[data-pokie-readiness-checklist]')).toHaveAttribute("data-pokie-validation-state", "ok", {timeout: 45_000});
});

test("mechanic presets start the other mechanics with explicit values", async ({page}) => {
    await page.goto("/#/home/design");
    await page.getByRole("tab", {name: /Mechanics/}).click();

    const cascadePreset = page.locator('[data-pokie-mechanic-preset="cascade"]');
    await cascadePreset.getByText("Conservative", {exact: true}).click();
    await page.getByRole("button", {name: "Add cascade", exact: true}).click();
    await expect(page.getByLabel("Maximum winning cascades")).toHaveValue("10");

    const respinsPreset = page.locator('[data-pokie-mechanic-preset="respins"]');
    await respinsPreset.getByText("Generous", {exact: true}).click();
    await page.getByRole("button", {name: "Add respins", exact: true}).click();
    await expect(page.getByLabel("Respin grant")).toHaveValue("5");
    await expect(page.getByLabel("Maximum executed respins")).toHaveValue("50");

    const holdPreset = page.locator('[data-pokie-mechanic-preset="lock-and-spin"]');
    await holdPreset.getByText("Generous", {exact: true}).click();
    await page.getByRole("button", {name: "Add Lock & Spin", exact: true}).click();
    await expect(page.getByLabel("Initial and reset respins")).toHaveValue("5");
    await expect(page.getByText(/Lock & Spin minimum count/)).toBeVisible();

    const bonusPreset = page.locator('[data-pokie-mechanic-preset="weighted-bonus"]');
    await bonusPreset.getByText("Conservative", {exact: true}).click();
    await page.getByRole("button", {name: "Add weighted bonus", exact: true}).click();
    await expect(page.getByRole("textbox", {name: "Outcome 1 weight"})).toHaveValue("5");
    await expect(page.getByRole("textbox", {name: "Outcome 2 payout"})).toHaveValue("3");

    const jackpotPreset = page.locator('[data-pokie-mechanic-preset="jackpot"]');
    await jackpotPreset.getByText("Generous", {exact: true}).click();
    await page.getByRole("button", {name: "Add jackpot", exact: true}).click();
    await expect(page.getByLabel("Jackpot amount or seed")).toHaveValue("100");
});

test("the starter can open directly in ways or clusters mode", async ({page}) => {
    await page.goto("/#/home/design");
    await expect(page.getByRole("button", {name: "Use the starter"})).toBeVisible();
    await page.getByRole("button", {name: "Clusters", exact: true}).click();
    await expect(page.locator('[data-pokie-starter-mode-notice="clusters"]')).toContainText("structural demo");
    await expect(page.locator('[data-pokie-starter-mode-notice="clusters"]')).toContainText("retune the paytable");
    await expect(page.locator('[data-pokie-starter-mode-notice="clusters"]')).toBeInViewport();
    await page.getByRole("tab", {name: /Layout/}).click();
    await expect(page.getByRole("combobox", {name: "Win model"})).toHaveValue("Clusters — connected groups");
    await expect(page.getByLabel("Minimum cluster size")).toBeVisible();
});

test("Glossary opens the bundled local documentation inside Studio", async ({page}) => {
    await page.goto("/#/home/design");
    await page.getByRole("link", {name: "Glossary"}).click();
    await expect(page.getByText("Bundled with this installation", {exact: false})).toBeVisible();
    await expect(page.getByRole("heading", {name: "Glossary"})).toBeVisible();
    await expect(page.getByText(/RTP \(Return to Player\)/)).toBeVisible();
    await expect(page.getByText(/table of every possible outcome of one paid entry spin/)).toBeVisible();
    await expect(page.getByText(/Retrigger factor/)).toBeVisible();
    await expect(page.getByText(/Accepted spin \(API\)/)).toBeVisible();
});

test("Design Game previews exact math from the draft without saving a project", async ({page}) => {
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Preview exact math"}).click();
    await expect(page.getByText("Exact RTP", {exact: true})).toBeVisible({timeout: 60_000});
    await expect(page.getByText("96.7680%", {exact: true}).first()).toBeVisible();
    await expect(page.getByText(/Draft only — nothing was saved/)).toBeVisible();
    await expect(
        page.locator("p").filter({hasText: /can exceed the largest paytable entry when several lines win/}),
    ).toBeVisible();
});

test("a transient validation failure retries once instead of disabling Create permanently", async ({page}) => {
    let failedOnce = false;
    await page.route("**/api/home/blueprints/validate", async (route) => {
        if (!failedOnce) {
            failedOnce = true;
            await route.fulfill({
                status: 500,
                contentType: "application/json",
                body: JSON.stringify({error: "Simulated transient validation failure"}),
            });
            return;
        }
        await route.continue();
    });
    await page.goto("/#/home/design");
    // The primary action is enabled even while the first automatic check is still running, so waiting
    // for it alone would race the retry assertion below. Wait for the retried check's visible result.
    await expect(page.getByText("Draft is ready to save", {exact: true})).toBeVisible({timeout: 45_000});
    expect(failedOnce).toBe(true);
});

test("a transient exact-math preview failure retries once", async ({page}) => {
    let failedOnce = false;
    await page.route("**/api/home/blueprints/math-preview", async (route) => {
        if (!failedOnce) {
            failedOnce = true;
            await route.fulfill({
                status: 500,
                contentType: "application/json",
                body: JSON.stringify({error: "Simulated transient exact-math failure"}),
            });
            return;
        }
        await route.continue();
    });
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Preview exact math"}).click();
    await expect(page.getByText("96.7680%", {exact: true}).first()).toBeVisible({timeout: 60_000});
    expect(failedOnce).toBe(true);
});

test("Create game design carries a draft exact-math preview into the saved project", async ({page}) => {
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Use the starter"}).click();
    await page.getByLabel("Game id").fill("auto-exact-e2e");
    await page.getByRole("button", {name: "Preview exact math"}).click();
    await expect(page.getByText("Exact RTP", {exact: true}).first()).toBeVisible({timeout: 60_000});
    await expect(page.getByText(/the project will compute its own exact outcome table/i)).toBeVisible();
    await page.getByRole("button", {name: "Create game design"}).click();
    await expect(page.getByRole("button", {name: "Overview", exact: true})).toBeVisible({timeout: 90_000});
    // The generation progress and the missing-table empty state must never be shown at the same time.
    await expect(page.getByText(/No exact outcome table exists for this saved design yet/)).toHaveCount(0);
    // No second "Save exact outcome table" click: the saved project continues the draft preview itself.
    await expect(page.getByText("Exact outcome table generated", {exact: false}).first()).toBeVisible({
        timeout: 120_000,
    });
    await expect(page.getByText("96.7680%", {exact: true}).first()).toBeVisible();
});

test("Game design previews exact math from the saved design, not an empty draft", async ({page}) => {
    test.setTimeout(180_000);
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Use the starter"}).click();
    await page.getByLabel("Game id").fill("game-model-preview-e2e");
    await page.getByRole("button", {name: "Create game design"}).click();
    await expect(page.getByRole("button", {name: "Overview", exact: true})).toBeVisible({timeout: 90_000});

    await page.getByRole("button", {name: "Game design", exact: true}).click();
    await expect(page.getByText("Exact math preview for the saved design", {exact: true})).toBeVisible();
    await page.getByRole("button", {name: "Preview exact math", exact: true}).click();

    await expect(page.getByText("96.7680%", {exact: true}).first()).toBeVisible({timeout: 60_000});
    await expect(page.getByText(/must be a non-empty string/)).toHaveCount(0);
    await expect(page.getByText(/must be a non-empty array of non-empty strings/)).toHaveCount(0);
});

test("Overview exact math shows a planning estimate, live progress and a measured ETA", async ({page}) => {
    test.setTimeout(120_000);
    const file = writeExactMathProject("progress", 5, 10, 4);
    let cancelled = false;
    let polls = 0;
    try {
        await page.goto(`/#/project/${encodeURIComponent(file)}/overview`);
        const compute = page.getByRole("button", {name: "Save exact outcome table"});
        await expect(compute).toBeVisible({timeout: 90_000});
        await page.route("**/api/project/outcome-libraries/generate/estimate", (route) => route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
                status: "ok",
                game: {id: "exact-progress-e2e", name: "Exact progress E2E", version: "0.1.0"},
                reelsNumber: 5, reelsSymbolsNumber: 3, reelSizes: [10, 10, 10, 10, 10],
                totalOutcomeSpaceSize: 100_000, maxOutcomeSpaceSize: 20_000_000,
                strategy: "exact", requiresBounded: false, oneClickExactEligible: true, oneClickExactLimit: 100_000,
                expectedRawWork: 100_000, warnings: [],
                estimatedDuration: {rawEnumeration: "about 50 second(s)", fullBuild: "about 4 minute(s)", note: "planning"},
                preflightToken: "exact-progress-e2e-token",
            }),
        }));
        await page.route("**/api/project/outcome-libraries/generate/jobs", (route) => {
            if (route.request().method() !== "POST") return route.continue();
            return route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({job: exactProgressJob("eta-e2e", 1_000, 100, 100_000)}),
            });
        });
        await page.route("**/api/project/outcome-libraries/generate/jobs/eta-e2e", (route) => {
            polls += 1;
            let nextJob;
            if (cancelled) nextJob = {...exactProgressJob("eta-e2e", 9_000, 5_000, 100_000), status: "cancelled", cancellationRequested: true};
            else if (polls < 2) nextJob = exactProgressJob("eta-e2e", 1_000, 100, 100_000);
            else nextJob = exactProgressJob("eta-e2e", 9_000, 5_000, 100_000);
            return route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify(nextJob),
            });
        });
        await page.route("**/api/project/outcome-libraries/generate/jobs/eta-e2e/cancel", (route) => {
            cancelled = true;
            return route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({...exactProgressJob("eta-e2e", 9_000, 5_000, 100_000), status: "cancelled", cancellationRequested: true}),
            });
        });

        await compute.click();
        const progress = page.locator("[data-pokie-exact-progress]");
        await expect(progress).toBeVisible({timeout: 15_000});
        await expect(progress).toContainText("100 / 100,000 raw combinations");
        await expect(page.locator("[data-pokie-exact-eta]")).toContainText("planning ETA about 4 minute(s)");
        await expect(page.locator("[data-pokie-exact-eta]")).toContainText("rough ETA ~", {timeout: 15_000});
        await progress.getByRole("button", {name: "Cancel and recompute later"}).click();
        await expect(progress).toBeHidden({timeout: 15_000});
        await page.getByRole("button", {name: "Close project"}).click();
    } finally {
        try {
            fs.rmSync(path.dirname(file), {recursive: true, force: true});
        } catch {
            // Studio may still hold the just-opened project briefly; the disposable e2e HOME is cleaned next run.
        }
    }
});

test("Overview exact math refuses an unsafe one-click enumeration and points to Build/Export", async ({page}) => {
    test.setTimeout(120_000);
    const file = writeExactMathProject("large", 4, 28, 7);
    try {
        await page.goto(`/#/project/${encodeURIComponent(file)}/overview`);
        await page.getByRole("button", {name: "Save exact outcome table"}).click();
        await expect(page.getByText(/above Studio's one-click exact limit of 100,000/)).toBeVisible({timeout: 30_000});
        await expect(page.getByText(/Build\/Export → Outcome tables/)).toBeVisible();
        await expect(page.locator("[data-pokie-exact-progress]")).toHaveCount(0);
        await page.getByRole("button", {name: "Close project"}).click();
    } finally {
        try {
            fs.rmSync(path.dirname(file), {recursive: true, force: true});
        } catch {
            // Studio may still hold the just-opened project briefly; the disposable e2e HOME is cleaned next run.
        }
    }
});

test("Build/Export keeps the PAR sheet primary and collapses technical outputs", async ({page}) => {
    test.setTimeout(180_000);
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Use the starter"}).click();
    await page.getByLabel("Game id").fill("build-export-e2e");
    await page.getByLabel("Game name").fill("Build Export E2E");
    await expect(page.getByRole("button", {name: "Create game design"})).toBeEnabled({timeout: 60_000});
    await page.getByRole("button", {name: "Create game design"}).click();
    await expect(page.getByRole("button", {name: "Overview", exact: true})).toBeVisible({timeout: 90_000});
    await page.getByRole("button", {name: "Build/Export", exact: true}).click();
    await expect(page.getByText("PAR sheet (.xlsx)", {exact: true}).first()).toBeVisible({timeout: 60_000});
    await expect(page.getByRole("button", {name: "Build PAR sheet", exact: true})).toBeVisible();
    const outcomeTableCard = page.locator('[data-pokie-outcome-table-card="true"]');
    await expect(outcomeTableCard).toBeVisible({timeout: 60_000});
    await expect(outcomeTableCard.getByRole("button", {name: /^Configure /})).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByText("TypeScript Game Package", {exact: true}).first()).toBeHidden();
    await expect(page.getByText("Technical outputs", {exact: true})).toBeVisible();
    await page.getByRole("button", {name: "Show Technical outputs details"}).click();
    await expect(page.getByText("TypeScript Game Package", {exact: true}).first()).toBeVisible();
});

test("a completed PAR build stays downloadable after a page reload", async ({page}) => {
    test.setTimeout(240_000);
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Use the starter"}).click();
    await page.getByLabel("Game id").fill("build-persist-e2e");
    await page.getByLabel("Game name").fill("Build Persistence E2E");
    await page.getByRole("button", {name: "Create game design"}).click();
    await expect(page.getByRole("button", {name: "Overview", exact: true})).toBeVisible({timeout: 90_000});

    await page.getByRole("button", {name: "Build/Export", exact: true}).click();
    const build = page.getByRole("button", {name: "Build PAR sheet", exact: true}).first();
    await expect(build).toBeEnabled({timeout: 60_000});
    await build.click();
    await expect(page.getByText("Building this output…", {exact: true})).toBeVisible({timeout: 30_000});
    await expect(page.getByText("Build completed", {exact: true})).toBeVisible({timeout: 120_000});
    await expect(page.getByRole("link", {name: /Download PAR sheet/})).toBeVisible();

    await page.reload();
    await expect(page.getByRole("button", {name: "Build/Export", exact: true})).toBeVisible({timeout: 90_000});
    await expect(page.getByText("Existing output", {exact: true})).toBeVisible({timeout: 60_000});
    await expect(page.getByRole("button", {name: /Choose (new|current)-copy path/})).toBeVisible();
    await expect(page.getByRole("link", {name: /Download PAR sheet/})).toBeVisible();
    await expect(page.getByText(/This file matches the current saved design|Download serves the existing copy|This output is from an earlier design/)).toBeVisible();
});

test("a transient build-preview failure retries instead of permanently disabling Build", async ({page}) => {
    test.setTimeout(180_000);
    let failedOnce = false;
    await page.route("**/api/project/build/preview", async (route) => {
        let target: unknown;
        try {
            target = (route.request().postDataJSON() as {target?: unknown} | undefined)?.target;
        } catch {
            target = undefined;
        }
        if (target === "parWorkbook" && !failedOnce) {
            failedOnce = true;
            await route.fulfill({
                status: 500,
                contentType: "application/json",
                body: JSON.stringify({error: "Simulated transient build-preview failure"}),
            });
            return;
        }
        await route.continue();
    });
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Use the starter"}).click();
    await page.getByLabel("Game id").fill("build-preview-retry-e2e");
    await page.getByRole("button", {name: "Create game design"}).click();
    await expect(page.getByRole("button", {name: "Build/Export", exact: true})).toBeVisible({timeout: 90_000});
    await page.getByRole("button", {name: "Build/Export", exact: true}).click();
    const build = page.getByRole("button", {name: "Build PAR sheet", exact: true}).first();
    await expect(build).toBeEnabled({timeout: 60_000});
    expect(failedOnce).toBe(true);
});

test("Design readiness checklist tracks every section and the remaining math steps", async ({page}) => {
    await page.goto("/#/home/design");
    await expect(page.getByText("Readiness checklist", {exact: true})).toBeVisible();
    await expect(page.locator("[data-pokie-readiness-checklist]")).toHaveAttribute(
        "data-pokie-validation-state",
        "ok",
        {timeout: 45_000},
    );
    await expect(page.getByText("Draft is ready to save", {exact: true})).toBeVisible();
    await expect(page.getByText(/Exact math is optional now\./)).toBeVisible();
    await expect(page.getByText(/Simulation and PAR export come after saving\./)).toBeVisible();
    await page.getByRole("button", {name: "Show readiness checklist details"}).click();

    for (const section of ["basics", "layout", "symbols", "reels", "paytable", "bets", "mechanics"]) {
        await expect(page.locator(`[data-checklist-item="${section}"]`)).toContainText("Ready");
    }
    const exactMath = page.locator('[data-checklist-item="exact-math"]');
    const simulation = page.locator('[data-checklist-item="simulation"]');
    const par = page.locator('[data-checklist-item="par"]');
    await expect(exactMath).toContainText("Optional");
    await expect(exactMath).toContainText("Not calculated yet");
    await expect(simulation).toContainText("After creating the game design");
    await expect(par).toContainText("After creating the game design");

    await page.getByRole("button", {name: "Preview exact math"}).click();
    await expect(exactMath).toContainText("Ready", {timeout: 60_000});
    await expect(page.getByText("Draft is ready to save", {exact: true})).toBeVisible();
});

test("the slot-math primer explains exact vs sampled and the math-review path", async ({page}) => {
    await page.goto("/#/home/design");
    await page.getByText(/How this works/).click();
    await page.getByText(/New to slot math\?/).click();
    await expect(page.getByText(/Exact math enumerates every outcome/)).toBeVisible();
    await expect(page.getByText(/Studio never presents a sample as exact/)).toBeVisible();
    await expect(page.getByText(/No code needed/)).toBeVisible();
    await expect(page.getByText("PAR sheet (.xlsx)", {exact: true})).toBeVisible();
});

test("free games asks for a scatter symbol before adding the mechanic", async ({page}) => {
    await page.goto("/#/home/design");
    await page.getByRole("tab", {name: /Mechanics/}).click();
    await expect(page.getByText("Add a scatter symbol first")).toBeVisible();
    await expect(page.getByRole("button", {name: "Add free games"})).toBeDisabled();
});

test("free games guides scatter placement and the mechanic setup in one step", async ({page}) => {
    await page.goto("/#/home/design");
    await page.getByRole("tab", {name: /Mechanics/}).click();
    await page.getByRole("button", {name: "Set up scatter + free games"}).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Set up scatter + free games")).toBeVisible();
    await expect(dialog.getByLabel("New scatter symbol id")).toHaveValue("S");
    await expect(
        dialog.getByRole("checkbox", {name: /Use longer demo reels \(\d+-stop target on the scatter reels\)/}),
    ).toBeChecked();
    await expect(dialog.getByText("Starting values", {exact: true})).toBeVisible();
    await dialog.getByText("Conservative", {exact: true}).click();
    await expect(dialog.getByLabel("3 scatters free games awarded")).toHaveValue("3");
    await expect(dialog.getByLabel("Maximum free games per feature")).toHaveValue("25");
    await dialog.getByText("Demo starter", {exact: true}).click();
    await expect(dialog.getByLabel("3 scatters free games awarded")).toHaveValue("7");
    await expect(dialog.getByText(/Trigger probability: \d+\.\d+%/)).toBeVisible();
    await dialog.getByRole("button", {name: "Calculate exact RTP for this setup"}).click();
    await expect(dialog.getByText(/Total RTP/)).toBeVisible({timeout: 120_000});
    await expect(dialog.getByText(/paid-spin \+/).first()).toBeVisible();
    await expect(dialog.getByText(/Max whole-round win: .*upper bound with cap/)).toBeVisible();
    await expect(dialog.getByText(/Whole-round hit frequency:/)).toBeVisible();
    await expect(dialog.getByLabel("Maximum free games per feature")).toHaveValue("50");
    const addDemo = dialog.getByRole("button", {name: "Add scatter and free games"});
    await expect(addDemo).toBeDisabled();
    await dialog.getByRole("checkbox", {name: /I understand this is a demo starting point/}).check();
    await expect(addDemo).toBeEnabled();
    await addDemo.click();
    await expect(page.getByLabel("3 scatters free games awarded")).toHaveValue("7");
    await expect(page.locator('[data-pokie-free-games-balance-offer="true"]')).toBeVisible();
    await expect(page.getByLabel("4 scatters free games awarded")).toHaveValue("10");
    await expect(page.getByLabel("5 scatters free games awarded")).toHaveValue("13");
    await expect(page.getByText("Scatter symbol")).toBeVisible();
});

test("free games wizard offers a cap for a supercritical setup and blocks Add while exact math runs", async ({
    page,
}) => {
    test.setTimeout(120_000);
    await page.route("**/api/home/blueprints/math-preview/progress**", (route) =>
        route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify({status: "running", processed: "1000", total: "25000"})}));
    await page.route("**/api/home/blueprints/math-preview", async (route) => {
        await new Promise<void>((resolve) => {
            setTimeout(resolve, 1500);
        });
        await route.continue();
    });
    await page.goto("/#/home/design");
    await page.getByRole("tab", {name: /Mechanics/}).click();
    await page.getByRole("button", {name: "Set up scatter + free games"}).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("checkbox", {name: /Use longer demo reels \(\d+-stop target on the scatter reels\)/}).uncheck();
    await dialog.getByLabel("3 scatters free games awarded").fill("10");
    await dialog.getByLabel("4 scatters free games awarded").fill("15");
    await dialog.getByLabel("5 scatters free games awarded").fill("25");
    // New setups start with a safe 50-free-game cap. Clearing it is the explicit unbounded path this
    // test is about, so clear it before checking the cap offer and the blocking error.
    await dialog.getByLabel("Maximum free games per feature").fill("");
    await expect(dialog.getByText(/set a maximum free-games cap below/)).toBeVisible();
    const add = dialog.getByRole("button", {name: "Add scatter and free games"});
    await expect(add).toBeDisabled();

    await dialog.getByRole("button", {name: "Use a 50-free-game cap"}).click();
    await expect(dialog.getByLabel("Maximum free games per feature")).toHaveValue("50");
    await dialog.getByRole("checkbox", {name: /I understand this is a demo starting point/}).check();
    await expect(add).toBeEnabled();
    await dialog.getByRole("button", {name: "Calculate exact RTP for this setup"}).click();
    await expect(add).toBeDisabled();
    await expect(dialog.getByRole("progressbar", {name: "Exact RTP progress"})).toBeVisible({timeout: 10_000});
    await expect(dialog.getByText(/1,000 \/ 25,000 raw combinations/)).toBeVisible();
    await expect(dialog.getByText(/Total RTP/)).toBeVisible({timeout: 60_000});
    await expect(dialog.getByText(/upper bound with cap/)).toBeVisible();
    await expect(add).toBeEnabled();

    await add.click();
    await expect(page.getByLabel("3 scatters free games awarded")).toHaveValue("10");
    await expect(page.getByLabel("Maximum free games per feature")).toHaveValue("50");
});

test("free games starts with exact 3/4/5 scatter awards and explains that unlisted counts award zero", async ({
    page,
}) => {
    await page.goto("/#/home/design");
    await page.getByRole("tab", {name: /Symbols/}).click();
    await page.getByRole("textbox", {name: "New symbol id"}).fill("S");
    await page.getByRole("button", {name: "Add symbol"}).click();
    await page.getByRole("checkbox", {name: "Symbol 5 is scatter"}).check();
    await page.getByRole("tab", {name: /Mechanics/}).click();
    const addDirect = page.getByRole("button", {name: "Add free games"});
    await expect(addDirect).toBeDisabled();
    await page.getByRole("checkbox", {name: /I understand this is a demo starting point/}).check();
    await expect(addDirect).toBeEnabled();
    await addDirect.click();

    await expect(page.getByText(/Each row is an exact scatter count/)).toBeVisible();
    await expect(page.getByLabel("3 scatters free games awarded")).toHaveValue("7");
    await expect(page.getByLabel("4 scatters free games awarded")).toHaveValue("10");
    await expect(page.getByLabel("5 scatters free games awarded")).toHaveValue("13");
});

test("marking a paying symbol as a scatter warns that it pays anywhere", async ({page}) => {
    await page.goto("/#/home/design");
    await page.getByRole("tab", {name: /Symbols/}).click();
    await page.getByRole("checkbox", {name: "Symbol 3 is scatter"}).check();

    await expect(page.getByText("Scatter pays anywhere", {exact: true})).toBeVisible();
    await expect(page.getByText(/Q is also in the paytable/)).toBeVisible();
});

test("a duplicate symbol rename is rejected visibly and keeps the persisted id", async ({page}) => {
    await page.goto("/#/home/design");
    await page.getByRole("tab", {name: /Symbols/}).click();
    const symbolOne = page.getByRole("textbox", {name: "Symbol 1 id"});
    await symbolOne.fill("K");
    await symbolOne.press("Tab");
    await expect(
        page.getByRole("alert").filter({hasText: 'Cannot rename "A" to "K": that symbol id already exists.'}).first(),
    ).toBeVisible();
    await expect(page.getByRole("textbox", {name: "Symbol 1 id"})).toHaveValue("A");
});

test("the advanced file controls explain that they are not the managed project location", async ({page}) => {
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: /advanced options/}).click();
    await expect(page.getByText(/These are file tools for a game design JSON copy/)).toBeVisible();
});

test("a generated structural template is previewed before it replaces the draft", async ({page}) => {
    await page.goto("/#/home/design");
    await expect(page.getByText(/Keep the terminal window that started it open/)).toBeVisible();
    await page.getByRole("button", {name: "Choose a different start"}).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", {name: "Generate a structural template"}).click();
    await dialog.getByRole("button", {name: "Generate"}).click();
    await expect(dialog.getByText(/Generated “/)).toBeVisible({timeout: 60_000});
    await expect(dialog.getByText("Board", {exact: true})).toBeVisible();
    await expect(dialog.getByText("Features", {exact: true})).toBeVisible();
    await expect(dialog.getByText(/RTP is not tuned yet/)).toBeVisible();
});

test("an interrupted project opening appears under Needs attention, not Active jobs", async ({page}) => {
    const job = {
        id: "recovery-job-1",
        projectId: "/tmp/recovered-game.blueprint.json",
        operation: "project-open-materialization",
        request: {sourcePath: "/tmp/recovered-game.blueprint.json"},
        conflictKey: "project-open:/tmp/recovered-game.blueprint.json",
        status: "recovery-required",
        createdAt: 1,
        completedAt: 2,
        durationMs: 1,
        recovery: {action: "retry", reason: "Project preparation is not resumable after restart. Reopen the same project to retry."},
    };
    let jobPresent = true;
    await page.route("**/api/home/jobs**", (route) => {
        if (route.request().method() === "POST" && route.request().url().endsWith("/dismiss")) {
            jobPresent = false;
            return route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({dismissed: true, id: job.id}),
            });
        }
        return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({jobs: jobPresent ? [job] : []}),
        });
    });
    await page.goto("/#/home/design");
    await expect(page.getByRole("heading", {name: "Needs attention"})).toBeVisible({timeout: 30_000});
    await expect(page.getByRole("button", {name: "Retry", exact: true})).toBeVisible();
    await expect(page.getByText(/Studio restarted before this operation finished/).first()).toBeVisible();
    await expect(page.getByRole("heading", {name: "Active jobs"})).toHaveCount(0);
    await page.getByRole("button", {name: "Dismiss", exact: true}).click();
    await expect(page.getByRole("heading", {name: "Needs attention"})).toHaveCount(0);
});

test("a failed project removal keeps the loaded project list visible", async ({page}) => {
    const entry = {
        location: "/tmp/remove-failure.blueprint.json",
        name: "Remove Failure Probe",
        type: "blueprint",
        capabilities: ["blueprint.build"],
        origin: "managed",
        lastOpenedAt: new Date().toISOString(),
        status: "ok",
    };
    await page.route("**/api/home/projects/registry**", (route) => {
        if (route.request().url().includes("/registry/remove")) {
            return route.fulfill({status: 500, contentType: "application/json", body: JSON.stringify({error: "Registry storage is temporarily unavailable."})});
        }
        return route.request().method() === "GET"
            ? route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify([entry])})
            : route.continue();
    });
    await page.goto("/#/home/projects");
    const row = page.getByRole("row", {name: /Remove Failure Probe/});
    await expect(row).toBeVisible({timeout: 30_000});
    await row.getByRole("button", {name: "Remove", exact: true}).click();
    await page.getByRole("dialog").getByRole("button", {name: "Confirm"}).click();

    await expect(page.getByText(/Registry storage is temporarily unavailable|Removing this game/).first()).toBeVisible({timeout: 15_000});
    // The list is still usable after the failed write; only the error is new.
    await expect(row).toBeVisible();
    await expect(row.getByRole("button", {name: "Remove", exact: true})).toBeEnabled();
});

test("Projects can be sorted by name", async ({page}) => {
    const entries = ["Charlie", "Alpha", "Bravo"].map((name, index) => ({
        location: `/tmp/${name.toLowerCase()}.blueprint.json`,
        name,
        type: "blueprint",
        capabilities: ["blueprint.build"],
        origin: "managed",
        lastOpenedAt: new Date(Date.now() - index * 1000).toISOString(),
        status: "ok",
    }));
    await page.route("**/api/home/projects/registry**", (route) => route.request().method() === "GET"
        ? route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify(entries)})
        : route.continue());
    await page.goto("/#/home/projects");
    const rows = page.locator("tr.project-registry-entry");
    await expect(rows).toHaveCount(3, {timeout: 30_000});
    await page.getByRole("combobox", {name: "Sort projects"}).click();
    await page.getByRole("option", {name: "Name", exact: true}).click();
    const names = await rows.evaluateAll((items) => items.map((row) => row.querySelector("button.mantine-Anchor-root")?.textContent?.trim() ?? ""));
    expect(names).toEqual(["Alpha", "Bravo", "Charlie"]);
});

test("selected available projects can be removed in bulk", async ({page}) => {
    const entries = ["Bulk Alpha", "Bulk Bravo"].map((name, index) => ({
        location: `/tmp/bulk-${index}.blueprint.json`,
        name,
        type: "blueprint",
        capabilities: ["blueprint.build"],
        origin: "managed",
        lastOpenedAt: new Date(Date.now() - index * 1000).toISOString(),
        status: "ok",
    }));
    await page.route("**/api/home/projects/registry**", (route) => {
        if (route.request().url().includes("/registry/remove")) {
            return route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify({removed: true})});
        }
        return route.request().method() === "GET"
            ? route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify(entries)})
            : route.continue();
    });
    await page.goto("/#/home/projects");
    await expect(page.getByRole("row", {name: /Bulk Alpha/})).toBeVisible({timeout: 30_000});
    await page.getByRole("checkbox", {name: "Select project Bulk Alpha"}).check();
    await page.getByRole("checkbox", {name: "Select project Bulk Bravo"}).check();
    await page.getByRole("button", {name: "Remove selected (2)"}).click();
    await page.getByRole("dialog").getByRole("button", {name: "Confirm"}).click();
    await expect(page.getByText("No games yet. Design a game or add one you already have.")).toBeVisible({timeout: 15_000});
    await expect(page.locator("tr.project-registry-entry")).toHaveCount(0);
});

test("multiple historical failed openings collapse into one reviewable group", async ({page}) => {
    const jobs = [1, 2].map((index) => ({
        id: `recovery-group-${index}`,
        projectId: `/tmp/recovered-game-${index}.blueprint.json`,
        operation: "project-open-materialization",
        request: {sourcePath: `/tmp/recovered-game-${index}.blueprint.json`},
        conflictKey: `project-open:/tmp/recovered-game-${index}.blueprint.json`,
        status: "recovery-required",
        createdAt: index,
        completedAt: index + 1,
        durationMs: 1,
        recovery: {action: "retry", reason: "Project preparation is not resumable after restart. Reopen the same project to retry."},
    }));
    let present = true;
    await page.route("**/api/home/jobs**", (route) => {
        if (route.request().method() === "POST" && route.request().url().endsWith("/dismiss")) {
            present = false;
            return route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify({dismissed: true})});
        }
        return route.fulfill({status: 200, contentType: "application/json", body: JSON.stringify({jobs: present ? jobs : []})});
    });
    await page.goto("/#/home/design");
    const summary = page.locator("[data-pokie-home-attention-summary]");
    await expect(summary).toContainText("2 earlier operations need attention", {timeout: 30_000});
    // The point of the group is that the cards are not an immediate wall of red. They stay available
    // behind one explicit review action.
    await expect(page.locator("[data-pokie-lifecycle-result='project-open-materialization']")).toHaveCount(0);
    await summary.getByRole("button", {name: "Review 2"}).click();
    await expect(page.locator("[data-pokie-lifecycle-result='project-open-materialization']")).toHaveCount(2);
    await summary.getByRole("button", {name: "Dismiss all"}).click();
    await expect(page.getByRole("heading", {name: "Needs attention"})).toHaveCount(0);
});

test("a missing project URL reports the opening failure without inventing a disconnected Studio", async ({page}) => {
    const missingRoot = `/nonexistent/pokie-e2e-missing-${Date.now()}`;
    const jobRequests: string[] = [];
    page.on("request", (request) => {
        if (request.url().includes("/api/project/jobs")) jobRequests.push(request.url());
    });

    await page.goto(`/#/project/${encodeURIComponent(missingRoot)}/overview`);
    await expect(page.getByText(/We couldn't open this game/)).toBeVisible({timeout: 30_000});
    await page.waitForTimeout(1500);
    await expect(page.getByText(/Connection to Studio lost/)).toHaveCount(0);
    await expect(page.getByText("Overview ready", {exact: true})).toHaveCount(0);
    expect(jobRequests).toHaveLength(0);
});

test.describe.serial("managed project labels", () => {
    test("creates the starter project through the browser", async ({page}) => {
        await page.goto("/#/home/design");
        const create = page.getByRole("button", {name: "Create game design"});
        await expect(create).toBeEnabled({timeout: 45_000});
        await create.click();
        await expect(page.getByRole("button", {name: "Overview", exact: true})).toBeVisible({timeout: 90_000});
    });

    test("a second Create game design with the same Game id is refused visibly", async ({page}) => {
        await page.goto("/#/home/design");
        const create = page.getByRole("button", {name: "Create game design"});
        await expect(create).toBeEnabled({timeout: 45_000});
        await create.click();
        await expect(page.getByText("Game id already in use")).toBeVisible({timeout: 30_000});
        const openExisting = page.getByRole("button", {name: "Open existing project"});
        await expect(openExisting).toBeVisible();
        await openExisting.click();
        await expect(page.getByRole("button", {name: "Overview", exact: true})).toBeVisible({timeout: 90_000});
    });

    test("a colliding starter offers a unique Game id in the field", async ({page}) => {
        await page.goto("/#/home/design");
        const create = page.getByRole("button", {name: "Create game design"});
        await expect(create).toBeEnabled({timeout: 45_000});
        await create.click();
        const useSuggested = page.getByRole("button", {name: "Use starter-slot-2"});
        await expect(useSuggested).toBeVisible({timeout: 30_000});
        await useSuggested.click();
        // The editor switches to Game basics and focuses the field; the next Create is no longer a
        // collision. This test stops before saving so the serial fixture remains a single project.
        await expect(page.getByRole("textbox", {name: "Game id"})).toHaveValue("starter-slot-2");
        await expect(page.getByText("That Game id is already taken.")).toHaveCount(0);
    });

    test("editing a colliding Game id clears the stale collision message", async ({page}) => {
        await page.goto("/#/home/design");
        const create = page.getByRole("button", {name: "Create game design"});
        await expect(create).toBeEnabled({timeout: 45_000});
        await create.click();
        await expect(page.getByText("Game id already in use")).toBeVisible({timeout: 30_000});
        await page.getByRole("textbox", {name: "Game id"}).fill("starter-slot-manual");
        await expect(page.getByText("Game id already in use")).toHaveCount(0);
        await expect(page.getByText("That Game id is already taken.")).toHaveCount(0);
    });

    test("Game design shows the effective payline rows 1-based without entering edit mode", async ({page}) => {
        await page.goto("/");
        await page.getByRole("button", {name: "Game design", exact: true}).click();
        await expect(page.getByText("Payline 1: 1 → 1 → 1 → 1 → 1")).toBeVisible({timeout: 60_000});
        await expect(page.getByText("Payline 2: 2 → 2 → 2 → 2 → 2")).toBeVisible();
        await expect(page.getByText("Payline 3: 3 → 3 → 3 → 3 → 3")).toBeVisible();
    });

    test("a negative payout is rejected visibly instead of changing its sign", async ({page}) => {
        await page.goto("/");
        await page.getByRole("button", {name: "Game design", exact: true}).click();
        await page.getByRole("button", {name: "Edit", exact: true}).nth(4).click();
        const payout = page.getByRole("textbox", {name: "A, 3 symbols payout"});
        const original = await payout.inputValue();
        await payout.fill("-5");
        await payout.press("Tab");
        await expect(page.getByText("Payout cannot be negative. The previous value was kept.")).toBeVisible();
        await expect(payout).toHaveValue(original);
        await page.getByRole("button", {name: "Cancel", exact: true}).click();
    });

    test("a zero payout is saved only after a visible warning", async ({page}) => {
        await page.goto("/");
        await page.getByRole("button", {name: "Game design", exact: true}).click();
        await page.getByRole("button", {name: "Edit", exact: true}).nth(4).click();
        const payout = page.getByRole("textbox", {name: "A, 3 symbols payout"});
        await payout.fill("0");
        await payout.press("Tab");
        await expect(page.getByText(/A zero payout disables this win/)).toBeVisible();
        await page.getByRole("button", {name: "Cancel", exact: true}).click();
    });

    test("exact math preview clears immediately when a paytable payout changes", async ({page}) => {
        await page.goto("/");
        await page.getByRole("button", {name: "Game design", exact: true}).click();
        await page.getByRole("button", {name: "Edit", exact: true}).nth(4).click();
        await page.getByRole("button", {name: "Preview exact math"}).click();
        await expect(page.getByText("96.7680%", {exact: true}).first()).toBeVisible({timeout: 60_000});

        const payout = page.getByRole("textbox", {name: "A, 3 symbols payout"});
        // Intentionally do not blur: a visible payout must not leave the old exact result looking
        // current while the new value is still waiting for focus to leave the field.
        await payout.fill("10");
        await expect(page.getByText("Exact RTP", {exact: true})).toHaveCount(0);

        await page.getByRole("button", {name: "Preview exact math"}).click();
        await expect(page.getByText("100.6080%", {exact: true}).first()).toBeVisible({timeout: 60_000});
        await page.getByRole("button", {name: "Cancel", exact: true}).click();
    });

    test("optimization exposes a target and tunable fields without opening JSON", async ({page}) => {
        await page.goto("/");
        await expect(page.getByText("Math target", {exact: true})).toBeVisible({timeout: 60_000});
        await expect(page.getByRole("combobox", {name: "Metric"})).toBeVisible();
        await expect(page.getByText("Fields to tune", {exact: true})).toBeVisible();
        await page.getByRole("button", {name: "Show Fields to tune details"}).click();
        const fieldTable = page.getByRole("table", {name: "Fields available for tuning"});
        await expect(fieldTable.getByRole("checkbox").first()).toBeVisible();
        await expect(page.getByLabel("Optimization request JSON")).toBeHidden();
        await page.getByRole("button", {name: /expert JSON policy/}).click();
        const jsonEditor = page.getByLabel("Optimization request JSON");
        await expect(jsonEditor).toBeVisible();
        const request = JSON.parse(await jsonEditor.inputValue()) as {targets: {value: number}[]};
        request.targets[0].value = 0.96;
        await jsonEditor.fill(JSON.stringify(request, null, 2));
        await expect(page.getByRole("textbox", {name: /Target/})).toHaveValue(/96/);
    });

    test("an unsupported field still reveals the project's writable fields", async ({page}) => {
        await page.goto("/");
        await page.getByRole("button", {name: "Show Fields to tune details"}).click();
        await page.getByLabel("Advanced field path (optional)").fill("/paytable/NOPE/3");
        await page.getByRole("button", {name: "Add field"}).click();
        await page.getByRole("button", {name: "Check settings"}).click();
        await expect(page.getByText(/Unknown policy path/).first()).toBeVisible({timeout: 30_000});
        await expect(page.getByText("/paytable/NOPE/3", {exact: false}).first()).toBeVisible();
        await expect(page.getByText(/writable field/)).toBeVisible();
        await expect(page.getByText(/does not list this field as writable/)).toBeVisible();
    });

    test("simulation uses readable precision and stop-reason labels", async ({page}) => {
        await page.goto("/");
        await page.getByRole("button", {name: "Simulation", exact: true}).click();
        await page.getByLabel(/^Spins \(paid \+ free\)/).fill("1000");
        await page.getByRole("button", {name: "Run Simulation"}).click();
        await expect(page.getByText(/Simulation completed — /)).toBeVisible({timeout: 60_000});
        await expect(page.getByText(/1,000 paid rounds completed · no precision target requested/i).first()).toBeVisible();
        const summary = page.getByRole("table", {name: "Simulation summary"});
        const seedRow = summary.getByRole("rowheader", {name: "Seed"});
        await expect(seedRow).toBeVisible();
        await expect(seedRow.locator("xpath=following-sibling::td[1]")).toHaveText(/^studio-[a-z0-9]+$/);
        await expect(page.getByText(/paid rounds are needed for a ±1 pp interval/).first()).toBeVisible();
        await page.getByRole("button", {name: "Open full report"}).click();
        await expect(page.getByRole("rowheader", {name: "Stop reason"})).toBeVisible();
        await expect(
            page.getByRole("rowheader", {name: "Stop reason"}).locator("xpath=following-sibling::td[1]"),
        ).toHaveText(/requested spins completed/i);
        await expect(page.getByRole("region", {name: "Payout distribution chart"})).toBeVisible();

        // A completed adaptive report carries result-only fields alongside its stop policy. Reusing
        // that policy with a new budget must send only the four server-accepted fields; before this
        // regression check the UI forwarded the whole object and the server rejected it with
        // `Unknown "convergence" option.` instead of starting a second run.
        const loadedReports = page.getByText(/Loaded \d+ simulation reports?/);
        const reportCount = async (): Promise<number> => {
            const text = await loadedReports.first().textContent();
            return Number((/\d+/).exec(text ?? "")?.[0] ?? 0);
        };
        await page.getByRole("button", {name: "Change settings", exact: true}).click();
        await page.getByLabel(/^Spins \(paid \+ free\)/).fill("1000");
        await page.getByLabel(/Target precision/).fill("0.1");
        const beforeAdaptive = await reportCount();
        await page.getByRole("button", {name: "Run Simulation", exact: true}).click();
        await expect(page.getByText(new RegExp(`Loaded ${beforeAdaptive + 1} simulation reports?`))).toBeVisible({
            timeout: 60_000,
        });

        await page.getByRole("button", {name: "Change settings", exact: true}).click();
        await page.getByLabel(/^Spins \(paid \+ free\)/).fill("2000");
        await expect(page.getByLabel(/Target precision/)).toHaveValue("");
        const beforeReuse = await reportCount();
        await page.getByRole("button", {name: "Run Simulation", exact: true}).click();
        await expect(page.getByText(new RegExp(`Loaded ${beforeReuse + 1} simulation reports?`))).toBeVisible({
            timeout: 60_000,
        });
        await expect(page.getByText(/was rejected because a setting is invalid/i)).toHaveCount(0);

        // Export must be a visible action on Review, not only a muted stepper step.
        await page.getByRole("button", {name: "Export report", exact: true}).click();
        await expect(page.getByRole("link", {name: "Download JSON"})).toBeVisible();
        await expect(page.getByRole("link", {name: "Download Markdown"})).toBeVisible();
        await expect(page.getByRole("link", {name: "Download HTML"})).toBeVisible();

    });

    test("simulation rounds keep grouped thousands instead of silently dropping digits", async ({page}) => {
        await page.goto("/");
        await page.getByRole("button", {name: "Simulation", exact: true}).click();
        const rounds = page.getByLabel(/^Spins \(paid \+ free\)/);
        const changeSettings = page.getByRole("button", {name: "Change settings", exact: true});
        await expect(rounds.or(changeSettings)).toBeVisible({timeout: 60_000});
        if (await changeSettings.isVisible()) {
            await changeSettings.click();
        }
        await expect(rounds).toBeVisible({timeout: 30_000});
        await rounds.click();
        await rounds.press("Control+A");
        await rounds.pressSequentially("10,000");
        await rounds.press("Tab");
        await expect(rounds).toHaveValue("10,000");

        // A fractional budget must stay visible and fail validation. `allowDecimal={false}` used to strip the
        // decimal point (1.5 -> 1), so the field silently submitted a different whole-number run instead.
        const runSimulation = page.getByRole("button", {name: "Run Simulation", exact: true});
        await rounds.fill("1.5");
        await expect(rounds).toHaveValue("1.5");
        await expect(page.getByText(/Plays must be a positive integer between 1 and 10,000,000/)).toBeVisible();
        await expect(runSimulation).toBeDisabled();
        await rounds.fill("1,500,000.5");
        await expect(rounds).toHaveValue("1,500,000.5");
        await expect(runSimulation).toBeDisabled();
        await rounds.fill("1000");
        await expect(rounds).toHaveValue("1,000");
        await expect(runSimulation).toBeEnabled();
    });

    test("simulation comparison shows the shared design and metric deltas", async ({page}) => {
        await page.goto("/");
        await page.getByRole("button", {name: "Simulation", exact: true}).click();
        const loadedReports = page.getByText(/Loaded \d+ simulation reports?/);
        const reportCount = async (): Promise<number> => {
            const text = await loadedReports.first().textContent();
            return Number((/\d+/).exec(text ?? "")?.[0] ?? 0);
        };
        const run = async (seed: string) => {
            const before = await reportCount();
            await page.getByRole("button", {name: "Change settings", exact: true}).click();
            const advanced = page.getByRole("button", {name: "Show advanced details (workers)"});
            if (await advanced.isVisible().catch(() => false)) {
                await advanced.click();
            }
            await page.getByLabel(/^Spins \(paid \+ free\)/).fill("1000");
            await page.getByLabel("Seed", {exact: true}).fill(seed);
            await page.getByRole("button", {name: "Run Simulation", exact: true}).click();
            // The list count is a completion receipt for *this* run; a previous report's status text
            // would otherwise satisfy a plain "Simulation completed" wait immediately.
            await expect(page.getByText(new RegExp(`Loaded ${before + 1} simulation reports?`))).toBeVisible({
                timeout: 60_000,
            });
        };
        await run("compare-a");
        await run("compare-b");
        await page.getByRole("button", {name: "Compare with another run", exact: true}).click();
        await page
            .getByRole("button", {name: /seed compare-a/})
            .first()
            .click();
        await expect(page.getByText(/Both runs sampled the same saved design/)).toBeVisible({timeout: 20_000});
        const table = page.getByRole("table", {name: "Simulation comparison metrics"});
        await expect(table).toBeVisible();
        await expect(table.getByRole("row", {name: /RTP/})).toContainText("%");
    });

    test("Play uses singular round wording for a single spin and one screen", async ({page}) => {
        await page.goto("/");
        await page.getByRole("button", {name: "Play", exact: true}).click();
        const newSession = page.getByRole("button", {name: "Start playing"});
        await expect(newSession).toBeVisible({timeout: 30_000});
        await newSession.click();
        const spin = page.getByRole("button", {name: "Spin", exact: true});
        await expect(spin).toBeVisible({timeout: 60_000});
        await expect(page.getByText(/up to 2,000 spins/)).toBeVisible();
        await expect(page.getByText(/Every paid spin is charged to Play credits/)).toBeVisible();
        await expect(page.getByText(/No round played yet — this is the session/)).toBeVisible();
        await spin.click();
        await expect(page.getByText(/This paid round is complete: 1 spin, 1 screen/)).toBeVisible({timeout: 30_000});
        await expect(page.getByText("Total bet: 1", {exact: true})).toBeVisible();
        await expect(page.getByText(/1 steps/)).toHaveCount(0);
    });

    test("Play keeps paylines and paytable disclosures open while the round updates", async ({page}) => {
        await page.goto("/");
        await page.getByRole("button", {name: "Play", exact: true}).click();
        const newSession = page.getByRole("button", {name: "Start playing"});
        const spin = page.getByRole("button", {name: "Spin", exact: true});
        await expect(newSession.or(spin)).toBeVisible({timeout: 60_000});
        if (await newSession.isVisible()) {
            await newSession.click();
        }
        await expect(spin).toBeVisible({timeout: 60_000});
        await spin.click();
        await expect(page.getByText(/This paid round is complete: 1 spin, 1 screen/)).toBeVisible({timeout: 30_000});

        const paytable = page.locator("details.player-paytable-details");
        await expect(paytable).toBeVisible();
        await paytable.locator("summary").click();
        await expect(paytable).toHaveJSProperty("open", true);
        await page.waitForTimeout(1500);
        await expect(paytable).toHaveJSProperty("open", true);
        await expect(paytable.getByRole("table")).toContainText("A");

        const lines = page.locator("details.player-lines-details");
        await expect(lines).toBeVisible();
        await lines.locator("summary").click();
        await expect(lines).toHaveJSProperty("open", true);
        await page.waitForTimeout(1500);
        await expect(lines).toHaveJSProperty("open", true);
        await expect(lines).toContainText(/rows/);

        await page.getByRole("button", {name: "Find any win", exact: true}).click();
        await expect(
            page.getByText(/This paid round is complete: 1 spin, 1 screen; total stake \d+, total payout [1-9]/),
        ).toBeVisible({timeout: 30_000});
        const scenarioSummary = page.locator("[data-pokie-scenario-summary]");
        await expect(scenarioSummary).toContainText(/Searched \d+ spins?/);
        await expect(scenarioSummary).toContainText(/found/i);
        await page.locator("summary", {hasText: "Inspect round record"}).click();
        await expect(page.getByRole("columnheader", {name: "Positions (reel:row, 1-based)"})).toBeVisible();
        await expect(page.getByRole("cell", {name: /\d+:\d+/}).first()).toBeVisible();
    });

    test("opening a recorded Play spin for replay does not crash without a seed", async ({page}) => {
        await page.goto("/");
        await page.getByRole("button", {name: "Play", exact: true}).click();

        // Start from a fresh, deliberately unseeded session: this is the default Play path that used
        // to feed a null seed into the replay inspector and crash on `.trim()`.
        const findAnyWin = page.getByRole("button", {name: "Find any win", exact: true});
        const start = page.getByRole("button", {name: "Start playing"});
        await expect(start.or(findAnyWin)).toBeVisible({timeout: 60_000});
        if (await start.isVisible()) await start.click();
        await expect(findAnyWin).toBeVisible({timeout: 60_000});
        await findAnyWin.click();
        await expect(page.getByText(/This paid round is complete/).first()).toBeVisible({timeout: 60_000});

        await page.getByRole("button", {name: "Replay", exact: true}).click();
        await page.getByText("Played rounds", {exact: true}).click();
        const sessionSpin = page.getByRole("button", {name: /Session \d+ — Spin \d+/}).first();
        await expect(sessionSpin).toBeVisible({timeout: 30_000});
        await expect(page.getByRole("checkbox", {name: "Only winning spins"})).toBeVisible();
        await sessionSpin.click();

        // Selecting a spin must take the reader to its inspector instead of leaving it below the whole list.
        await expect(page.locator("[data-pokie-spin-inspector]")).toBeInViewport({timeout: 15_000});
        await expect(page.getByRole("button", {name: "Back to played rounds"})).toBeVisible();
        const openRecord = page.getByRole("button", {name: "Reproduce whole round"});
        await expect(openRecord).toBeVisible({timeout: 30_000});
        await openRecord.click();

        await expect(page.getByText("Loaded replay")).toBeVisible({timeout: 30_000});
        await expect(page.getByText("Unexpected Application Error!")).toHaveCount(0);
    });

    test("Find any win settles at the bet selected in Play", async ({page}) => {
        await page.goto("/");
        await page.getByRole("button", {name: "Play", exact: true}).click();
        const newSession = page.getByRole("button", {name: "Start playing"});
        const spin = page.getByRole("button", {name: "Spin", exact: true});
        await expect(newSession.or(spin)).toBeVisible({timeout: 60_000});
        if (await newSession.isVisible()) {
            await newSession.click();
        }
        await expect(spin).toBeVisible({timeout: 60_000});
        await expect(page.getByRole("combobox", {name: "Round playback"})).toBeVisible();
        // The session's starting credits and real bet list are visible before the first spin. The
        // scenario search must carry that selection instead of settling at a hidden default bet.
        await expect(page.getByText("Credits", {exact: true})).toBeVisible();
        await expect(page.getByText(/^Total bet: /)).toBeVisible();
        await page.getByRole("button", {name: "Select bet 5"}).click();
        await page.getByRole("button", {name: "Find any win", exact: true}).click();
        await expect(
            page.getByText(/This paid round is complete: 1 spin, 1 screen; total stake 5, total payout [1-9]/),
        ).toBeVisible({timeout: 60_000});
        await expect(page.getByText("Total bet: 5", {exact: true})).toBeVisible();
    });

    test("a completed optimization does not show indeterminate work", async ({page}) => {
        await page.goto("/");
        await page.getByRole("button", {name: "Check settings"}).click();
        await expect(page.getByText(/Supported exact search/)).toBeVisible({timeout: 30_000});
        await page.getByRole("button", {name: "Run optimization"}).click();
        // What this test owns is that the search reaches a reviewed terminal verdict without leaving a
        // permanent indeterminate/Finalizing receipt behind; the default candidate set may be feasible
        // or infeasible depending on the exact evidence and tuning row it starts from.
        await expect(page.getByText(/Completed — review the verdict below/)).toBeVisible({timeout: 240_000});
        await expect(page.getByText(/Verdict:/)).toBeVisible();
        await expect(page.getByText(/indeterminate/)).toHaveCount(0);
        await expect(page.getByText(/Finalizing/)).toHaveCount(0);
    });

    test("clearing the last optimization field keeps the form usable and explains the constraint", async ({page}) => {
        test.setTimeout(180_000);
        await page.goto("/#/home/design");
        await page.getByRole("button", {name: "Use the starter"}).click();
        await page.getByLabel("Game id").fill("optimizer-last-field-e2e");
        await page.getByLabel("Game name").fill("Optimizer Last Field E2E");
        await expect(page.getByRole("button", {name: "Create game design"})).toBeEnabled({timeout: 60_000});
        await page.getByRole("button", {name: "Create game design"}).click();
        await expect(page.getByRole("button", {name: "Overview", exact: true})).toBeVisible({timeout: 90_000});
        await page.getByRole("button", {name: "Show Fields to tune details"}).click();
        // The default field is now selected from the exact RTP evidence (or the highest authored
        // award before exact math exists), so name it from the checkbox state rather than assuming
        // the old first-row default.
        const checkedField = page.locator('input[aria-label^="Tune "]:checked');
        await expect(checkedField).toHaveCount(1);
        const checkedFieldLabel = await checkedField.getAttribute("aria-label");
        expect(checkedFieldLabel).toBeTruthy();
        const tuneSelected = page.getByLabel(checkedFieldLabel!);
        await expect(tuneSelected).toBeChecked();
        await tuneSelected.click();
        await expect(tuneSelected).toBeChecked();
        await expect(page.getByText(/Keep at least one field selected/)).toBeVisible();
        await expect(page.getByText("Policy JSON is invalid", {exact: true})).toHaveCount(0);
        await expect(page.getByRole("button", {name: "Run optimization"})).toBeEnabled({timeout: 30_000});

        // This test creates a second project. The serial suite's later tests deliberately operate on
        // the starter project it created earlier, so return to that project before finishing.
        await page.goto("/#/home/projects");
        const starterRow = page.getByRole("row", {name: /starter-slot\/blueprint\.json/});
        await expect(starterRow).toBeVisible({timeout: 60_000});
        await starterRow.getByRole("button", {name: "Open"}).click();
        await expect(page.getByRole("button", {name: "Overview", exact: true})).toBeVisible({timeout: 90_000});
    });

    test("Overview computes exact math and exposes the complete payout distribution", async ({page}) => {
        await page.goto("/");
        // This test follows the serial suite's starter project. When run alone (a filtered e2e
        // invocation), there is no current project yet, so open or create the same starter first.
        const exactHeading = page.getByRole("heading", {name: "Exact math for this saved design"});
        const designHeading = page.getByRole("heading", {name: "Design Your Game"});
        await expect(exactHeading.or(designHeading)).toBeVisible({timeout: 60_000});
        if (!(await exactHeading.isVisible().catch(() => false))) {
            await page.goto("/#/home/projects");
            const starterRow = page.getByRole("row", {name: /starter-slot\/blueprint\.json/});
            // The list is fetched after the route mounts; a bare count() here used to race the load
            // and create a second project, breaking the serial suite's shared project.
            const starterVisible = await expect(starterRow)
                .toBeVisible({timeout: 30_000})
                .then(() => true)
                .catch(() => false);
            if (starterVisible) {
                await starterRow.getByRole("button", {name: "Open"}).click();
            } else {
                await page.goto("/#/home/design");
                await page.getByRole("button", {name: "Use the starter"}).click();
                await page.getByLabel("Game id", {exact: true}).fill(`exact-distribution-${Date.now()}`);
                await page.getByLabel("Game name", {exact: true}).fill("Exact Distribution E2E");
                const create = page.getByRole("button", {name: "Create game design"});
                await expect(create).toBeEnabled({timeout: 60_000});
                await create.click();
            }
        }
        await expect(exactHeading).toBeVisible({
            timeout: 90_000,
        });
        await page.getByRole("button", {name: /^Save exact outcome table$/}).click();
        // A small table can finish before the progress card is observable. The durable invariant is
        // the completed outcome count: Studio must never describe it as "unknown outcome records".
        await expect(page.getByText(/Exact · 3,125 distinct payout outcomes/)).toBeVisible({timeout: 120_000});
        await expect(page.getByText(/unknown outcome records/)).toHaveCount(0);
        await expect(page.getByRole("button", {name: "Show all exact math figures", exact: true})).toBeVisible({timeout: 120_000});
        await expect(page.getByText(/does not assign an industry-wide low\/medium\/high band/)).toBeVisible();
        await page.getByRole("button", {name: "Show all exact math figures", exact: true}).click();
        await expect(page.getByText(/Exact enumeration of/)).toBeVisible();
        await expect(page.getByText(/^Outcome table .+ · generated /)).toBeVisible();
        await page.getByRole("button", {name: /payout distribution/}).click();
        const distribution = page.getByRole("table", {name: "Exact payout distribution"});
        await expect(distribution).toBeVisible();
        // The starter has 16 distinct payouts; the complete table is shown by default, so its rows plus
        // the header add up to 17 and there is no hidden "Show all" remainder to explain away a short sum.
        await expect(distribution.getByRole("row")).toHaveCount(17);
        await expect(page.getByRole("button", {name: /Show all \d+ payouts/})).toHaveCount(0);
        await page.getByRole("button", {name: /line and symbol contributions/}).click();
        const contributions = page.getByRole("table", {name: "Exact line and symbol contributions"}).first();
        await expect(contributions).toBeVisible();
        await expect(contributions).toContainText("Line 1");
        await expect(contributions).not.toContainText("Line 0");
        await page.getByRole("button", {name: /win event probabilities/}).click();
        const events = page.getByRole("table", {name: "Exact win event probabilities"});
        await expect(events).toBeVisible();
        await expect(events.getByRole("row", {name: /A × 3/})).toContainText("1.9200%");
    });

    test("apply asks for confirmation and rebuilds exact math automatically", async ({page}) => {
        // Exact optimization evaluates several complete outcome sets; leave a generous bound for a
        // loaded CI host while still failing a genuinely stuck job.
        test.setTimeout(360_000);
        await page.goto("/");
        // The default tunable now follows the exact RTP evidence (or the highest authored award before
        // exact math exists). Keep this regression test deterministic: explicitly tune A, 3 symbols,
        // remove any other selected field, and use the original candidate ladder so the reviewed
        // result is the same 7-value candidate this test has always asserted.
        await page.getByRole("button", {name: "Show Fields to tune details"}).click();
        // This regression is about Apply/Undo, not the default target. Pin the historic 95% target so
        // the reviewed candidate remains deterministic after the user-facing default moved to 96%.
        await page.getByLabel(/Target \(%\)/).fill("95");
        const tuneA3 = page.getByLabel("Tune A, 3 symbols payout");
        if (!(await tuneA3.isChecked())) await tuneA3.click();
        for (let guard = 0; guard < 20; guard++) {
            const checkedLabels = await page.locator('input[aria-label^="Tune "]:checked')
                .evaluateAll((elements) => elements.map((element) => element.getAttribute("aria-label")));
            const other = checkedLabels.find((label): label is string => label !== null && label !== "Tune A, 3 symbols payout");
            if (other === undefined) break;
            await page.getByLabel(other).click();
        }
        const candidateValues = page.getByLabel("Candidate values for A, 3 symbols payout");
        await candidateValues.fill("6, 7, 8, 9, 10");
        await candidateValues.blur();
        await page.getByRole("button", {name: "Check settings"}).click();
        await expect(page.getByText(/Supported exact search/)).toBeVisible({timeout: 30_000});
        await page.getByRole("button", {name: "Run optimization"}).click();
        await expect(page.getByText(/Verdict: (success|attained)/)).toBeVisible({timeout: 60_000});
        await expect(page.getByRole("button", {name: "Apply reviewed changes"})).toBeVisible({timeout: 30_000});
        await page.getByRole("button", {name: "Apply reviewed changes"}).click();
        await expect(page.getByRole("dialog")).toContainText("Apply these reviewed changes to the saved design?");
        await page.locator("#optimization-apply-confirm").click();
        await expect(page.getByText(/Applied — changes saved to the game design/)).toBeVisible({timeout: 60_000});
        await expect(page.getByText("Portable pre-apply backup", {exact: true})).toBeVisible({timeout: 30_000});
        await expect(page.getByRole("button", {name: "Download pre-apply backup"})).toBeVisible();
        const backupDownload = page.waitForEvent("download");
        await page.getByRole("button", {name: "Download pre-apply backup"}).click();
        const download = await backupDownload;
        expect(download.suggestedFilename()).toMatch(/^optimization-.*\.json$/);
        // The optimization panel must re-read the saved model after Apply: the Current column should
        // show the newly saved payout without a manual reload.
        const tunedRow = page.getByRole("row", {name: /A, 3 symbols payout/});
        await expect(tunedRow.getByRole("cell").nth(2)).toHaveText("7", {timeout: 30_000});
        // A reviewed Apply invalidates the stored exact table and starts its rebuild automatically.
        // The existing progress card is cancellable; the ordinary Save path keeps the explicit
        // Rebuild/Later prompt, so this test must see no rebuild-choice prompt here.
        await expect(page.locator('[data-pokie-exact-rebuild-choice="true"]')).toHaveCount(0);
        const autoProgress = page.locator('[data-pokie-exact-progress="true"]');
        const atAGlance = page.getByText("At a glance", {exact: true}).first();
        await expect(autoProgress.or(atAGlance)).toBeVisible({timeout: 120_000});
        if (await autoProgress.isVisible().catch(() => false)) {
            await expect(page.locator('[data-pokie-exact-auto-rebuild="true"]')).toBeVisible();
            await expect(autoProgress.getByRole("button", {name: /Cancel/})).toBeVisible();
        }
        await expect(atAGlance).toBeVisible({timeout: 180_000});
        await expect(page.getByText(/computed from a different saved design/)).toHaveCount(0);
        // Switching tabs unmounts the optimization panel, not the 15-minute server receipt. Undo must
        // remain available when the author comes back to inspect the applied values.
        await page.getByRole("button", {name: "Game design", exact: true}).click();
        await page.getByRole("button", {name: "Overview", exact: true}).click();
        await expect(page.getByRole("button", {name: "Undo applied changes"})).toBeVisible({timeout: 30_000});
        // The reviewed-apply receipt is browser-persisted, not tab-session-only: a reload must still
        // offer the 15-minute Undo rather than losing the escape hatch.
        await page.reload({waitUntil: "domcontentloaded"});
        await expect(page.getByRole("button", {name: "Undo applied changes"})).toBeVisible({timeout: 60_000});
        await page.getByRole("button", {name: "Undo applied changes"}).click();
        await expect(page.getByText(/Previous design values restored/)).toBeVisible({timeout: 60_000});
    });

    test("a correctly scoped project URL restores the requested tab", async ({page}) => {
        await page.goto("/");
        await page.getByRole("button", {name: "Simulation", exact: true}).click();
        await expect(page.getByText("Simulation workspace")).toBeVisible({timeout: 60_000});
        const simulationUrl = page.url();
        expect(simulationUrl).toContain("/simulation");
        await page.goto("about:blank");
        await page.goto(simulationUrl);
        await expect(page.getByText("Simulation workspace")).toBeVisible({timeout: 60_000});
        expect(page.url()).toContain("/simulation");
    });

    test("saving a paytable edit refreshes Overview validation without a reload", async ({page}) => {
        await page.goto("/");
        // This test needs an exact table so the later Save can make it stale; when run alone (a
        // filtered invocation), compute one first instead of depending on a previous test's table.
        if (await page.getByText(/No exact outcome table exists for this saved design yet/).isVisible().catch(() => false)) {
            await page.getByRole("button", {name: /^Save exact outcome table$/}).click();
            await expect(page.getByText("At a glance", {exact: true}).first()).toBeVisible({timeout: 120_000});
        }
        await page.getByRole("button", {name: "Game design", exact: true}).click();
        await page.getByRole("button", {name: "Edit", exact: true}).nth(4).click();
        const payout = page.getByRole("textbox", {name: "A, 5 symbols payout"});
        await payout.fill("40");
        await payout.press("Tab");
        await page.getByRole("button", {name: "Save", exact: true}).click();
        await expect(page.getByRole("button", {name: "Save", exact: true})).toHaveCount(0, {timeout: 60_000});
        await page.getByRole("button", {name: "Overview", exact: true}).click();
        // The saved file now has A, 5 symbols = 40. Overview must report that warning from the fresh save,
        // not the pre-save validation result and not only after a page reload.
        await expect(page.getByText(/Structure valid, with warnings/)).toBeVisible({timeout: 30_000});
        await expect(page.getByText(/"A" pays more than "K"/)).toBeVisible({timeout: 30_000});
        // The ordinary Save offers the same one-shot exact-table rebuild as an optimization Apply.
        // Choose Later here: validation must still refresh without waiting for enumeration.
        const firstChoice = page.locator('[data-pokie-exact-rebuild-choice="true"]');
        await expect(firstChoice).toBeVisible({timeout: 60_000});
        await expect(firstChoice).toContainText(/last exact rebuild took|Typical rebuilds/);
        await firstChoice.getByRole("button", {name: "Later"}).click();
        await expect(page.getByRole("button", {name: "Rebuild saved exact table"})).toBeVisible({timeout: 30_000});

        await page.getByRole("button", {name: "Game design", exact: true}).click();
        await page.getByRole("button", {name: "Edit", exact: true}).nth(4).click();
        // Use a value different from the one the exact table was computed for (32), otherwise the
        // saved design is identical again and there is correctly nothing stale to rebuild.
        await page.getByRole("textbox", {name: "A, 5 symbols payout"}).fill("31");
        await page.getByRole("textbox", {name: "A, 5 symbols payout"}).press("Tab");
        await page.getByRole("button", {name: "Save", exact: true}).click();
        await expect(page.getByRole("button", {name: "Save", exact: true})).toHaveCount(0, {timeout: 60_000});
        await page.getByRole("button", {name: "Overview", exact: true}).click();
        await expect(page.getByText(/Structure valid/)).toBeVisible({timeout: 30_000});
        await expect(page.getByText(/"A" pays more than "K"/)).toHaveCount(0, {timeout: 30_000});
        await expect(page.locator('[data-pokie-exact-rebuild-choice="true"]')).toBeVisible({timeout: 60_000});
    });

    test("saving a design resets a Play session created from the old design", async ({page}) => {
        await page.goto("/");
        await page.getByRole("button", {name: "Play", exact: true}).click();
        const start = page.getByRole("button", {name: "Start playing"});
        await expect(start).toBeVisible({timeout: 60_000});
        await start.click();
        const spin = page.getByRole("button", {name: "Spin", exact: true});
        await expect(spin).toBeVisible({timeout: 60_000});
        await spin.click();
        await expect(page.getByText(/This paid round is complete/).first()).toBeVisible({timeout: 30_000});

        await page.getByRole("button", {name: "Game design", exact: true}).click();
        await page.getByRole("button", {name: "Edit", exact: true}).first().click();
        await page.getByRole("textbox", {name: "Game name"}).fill("Starter Slot Renamed");
        await page.getByRole("button", {name: "Save", exact: true}).click();
        await page.getByRole("button", {name: "Play", exact: true}).click();

        // The old runtime was materialized from the previous design. It must not keep spinning
        // silently after the source changes.
        await expect(page.getByRole("button", {name: "Start playing"})).toBeVisible({timeout: 60_000});
        await expect(page.getByText(/saved design changed, so the Play session was reset/)).toBeVisible();
        // A saved rename must also update the Projects label, not wait for a close-and-reopen.
        await page.getByRole("button", {name: "Your projects", exact: true}).click();
        await expect(page.getByRole("row", {name: /Starter Slot Renamed/})).toBeVisible({timeout: 30_000});
    });

    test("Simulation review shows the exact-math reference for a current sample", async ({page}) => {
        await page.goto("/");
        // The exact card may still be loading when the page first paints; wait for whichever action it
        // settles on instead of sampling visibility once and guessing wrong.
        const exactAction = page.getByRole("button", {name: /^(Save|Rebuild) (exact outcome table|saved exact table)$/}).first();
        await expect(exactAction).toBeVisible({timeout: 30_000});
        await exactAction.click();
        await expect(page.getByText("At a glance", {exact: true})).toBeVisible({timeout: 120_000});

        await page.getByRole("button", {name: "Simulation", exact: true}).click();
        const change = page.getByRole("button", {name: "Change settings", exact: true});
        const rounds = page.getByLabel(/^Spins \(paid \+ free\)/);
        // A retained completed report opens on Review, while a fresh project opens on Configure.
        await expect(rounds.or(change)).toBeVisible({timeout: 60_000});
        if (await change.isVisible().catch(() => false)) await change.click();
        await expect(rounds).toBeVisible({timeout: 30_000});
        await rounds.fill("1000");
        await page.getByRole("button", {name: "Run Simulation", exact: true}).click();
        await expect(page.getByText(/Simulation completed/).first()).toBeVisible({timeout: 60_000});
        await expect(page.getByText("Exact math reference")).toBeVisible({timeout: 30_000});
        await expect(page.getByText(/Exact for this saved design: RTP/)).toBeVisible();
    });

    test("Overview defaults to a whole-round summary", async ({page}) => {
        await page.goto("/");
        const summary = page.locator('[data-pokie-overview-summary="whole-round"]');
        const designHeading = page.getByRole("heading", {name: "Design Your Game"});
        await expect(designHeading.or(summary)).toBeVisible({timeout: 60_000});
        if (await designHeading.isVisible().catch(() => false)) {
            await page.getByRole("button", {name: "Use the starter"}).click();
            await page.getByLabel("Game id").fill("overview-summary-e2e");
            await page.getByLabel("Game name").fill("Overview Summary E2E");
            const create = page.getByRole("button", {name: "Create game design"});
            await expect(create).toBeEnabled({timeout: 60_000});
            await create.click();
            await expect(page.getByRole("button", {name: "Overview", exact: true})).toBeVisible({timeout: 90_000});
        }
        await expect(summary).toBeVisible({timeout: 60_000});
        if (await summary.getAttribute("data-pokie-overview-summary-state") === "empty") {
            await summary.getByRole("button", {name: "Open Simulation"}).click();
            const change = page.getByRole("button", {name: "Change settings", exact: true});
            if (await change.isVisible().catch(() => false)) await change.click();
            const rounds = page.getByLabel(/^Spins \(paid \+ free\)/);
            await rounds.fill("1000");
            await page.getByRole("button", {name: "Run Simulation", exact: true}).click();
            await expect(page.getByText(/Simulation completed/).first()).toBeVisible({timeout: 60_000});
            await page.getByRole("button", {name: "Overview", exact: true}).click();
        }
        await expect(summary).toHaveAttribute("data-pokie-overview-summary-state", "ready", {timeout: 60_000});
        await expect(summary.getByText("RTP summary", {exact: true})).toBeVisible();
        // The featureless starter has no free games, so its paid round *is* the whole round. The
        // summary must not imply a free-games feature it does not have.
        await expect(summary.getByText(/Hit frequency/).first()).toBeVisible();
        await expect(summary.getByText(/Volatility/).first()).toBeVisible();
        await expect(summary.getByText(/Largest observed win/).first()).toBeVisible();
        await expect(summary.getByRole("link", {name: "Glossary: Hit frequency"})).toBeVisible();
        await expect(summary.getByRole("button", {name: "Open Simulation"})).toBeVisible();
        const compute = page.getByRole("button", {name: /^(Save|Rebuild) (exact outcome table|saved exact table)$/}).first();
        if (await compute.isVisible().catch(() => false)) await compute.click();
        const exactHeadline = page.locator('[data-pokie-exact-headline="true"]');
        await expect(exactHeadline).toBeVisible({timeout: 180_000});
        await expect(exactHeadline).toContainText("Exact RTP (all configured payouts)");
        await expect(summary.locator('[data-pokie-overview-sample="visible"]')).toContainText("Latest whole-round sample");
    });
});

test("free games exact math includes a total RTP reference", async ({page}) => {
    test.setTimeout(360_000);
    const source = path.join(process.cwd(), "tests/e2e/fixtures/free-games-scope.json");
    const projectPath = path.join(
        fs.mkdtempSync(path.join(os.tmpdir(), "pokie-free-games-e2e-")),
        "free-games-scope.json",
    );
    fs.copyFileSync(source, projectPath);

    await page.goto("/#/home/design");
    await page.getByRole("button", {name: /advanced options/}).click();
    await page.locator("input:visible").first().fill(projectPath);
    await page.getByRole("button", {name: "Load", exact: true}).first().click();
    const save = page.getByRole("button", {name: /^(Create game design|Save to source file)$/});
    await expect(save).toBeEnabled({timeout: 60_000});
    await save.click();
    // A preceding test may still own an outcome-library job. Opening the saved project then correctly
    // asks for confirmation before cancelling that work; accept it so this test exercises the project
    // it just saved instead of hanging behind the guard.
    const overview = page.getByRole("button", {name: "Overview", exact: true});
    const openGuardConfirm = page.getByRole("button", {name: "Confirm", exact: true});
    await expect
        .poll(
            async () => {
                if (await overview.isVisible().catch(() => false)) return "overview";
                if (await openGuardConfirm.isVisible().catch(() => false)) {
                    await openGuardConfirm.click();
                    return "confirming";
                }
                return "waiting";
            },
            {timeout: 90_000, intervals: [500]},
        )
        .not.toBe("waiting");
    await expect(overview).toBeVisible({timeout: 90_000});

    await page.getByRole("button", {name: "Save exact outcome table"}).click();
    await expect(page.getByText("At a glance", {exact: true})).toBeVisible({timeout: 240_000});
    await expect(page.locator('[data-pokie-exact-paid-column="true"]')).toContainText("Hit frequency (paid spins)");
    await expect(page.locator('[data-pokie-exact-whole-round-column="true"]')).toContainText("Free-games trigger");
    const exactOverviewSummary = page.locator('[data-pokie-overview-summary="whole-round"]');
    await expect(exactOverviewSummary.locator('[data-pokie-overview-bonus-metrics="true"]')).toContainText("Free-games trigger");
    await expect(page.getByText("265.3620%").first()).toBeVisible();
    await expect(page.getByText("208.8856%").first()).toBeVisible();
    await expect(page.getByText("Paid-spin RTP").first()).toBeVisible();
    // Long feature caveats are disclosed instead of filling the Overview. Open them once so their
    // exact wording remains covered by the regression test.
    await page.getByRole("button", {name: "Show free-games and RTP caveats", exact: true}).click();
    await expect(page.getByText("Free-games RTP included").first()).toBeVisible();
    await expect(page.getByText(/additive free-game retriggers/).first()).toBeVisible();
    await expect(page.getByText("Free games have no hard cap", {exact: true})).toBeVisible();
    await expect(page.getByText("Structure valid — math warning: uncapped free games.")).toBeVisible();
    await page.getByText("Show feature triggers and free-games RTP derivation", {exact: true}).click();
    await expect(
        page.getByText(/Free-games RTP = trigger probability × expected free spins × paid-spin RTP/),
    ).toBeVisible();
    await expect(page.getByText(/featureRtp =/)).toHaveCount(0);

    await expect(page.getByRole("combobox", {name: "Rounds measured"})).toHaveValue(
        "Whole paid round (incl. free games)",
    );
    await expect(page.getByText(/Targeting Total RTP \(paid \+ free games\)/)).toBeVisible();
    // Changing only the scope must not silently leave an author tuning paid-spin RTP on a game
    // whose players experience the whole round. The warning is actionable, not just explanatory.
    await page.getByRole("combobox", {name: "Rounds measured"}).click();
    await page.getByRole("option", {name: "Paid spin", exact: true}).click();
    await expect(page.getByText("This target still measures paid-spin RTP", {exact: true})).toBeVisible();
    await page.getByRole("button", {name: "Use whole-round RTP"}).click();
    await expect(page.getByRole("combobox", {name: "Rounds measured"})).toHaveValue(
        "Whole paid round (incl. free games)",
    );
    await page.getByRole("button", {name: "Show Fields to tune details"}).click();
    await expect(page.getByText("3 scatters → free games").first()).toBeVisible();
    await expect(page.getByText("Current exact values: paid-spin 56.4765%, whole-round 265.3620%.")).toBeVisible();
    await page.getByRole("button", {name: "Check settings"}).click();
    await expect(page.getByText(/Supported exact search over whole paid rounds/).first()).toBeVisible({
        timeout: 30_000,
    });
    await expect(page.getByText(/reports exact total RTP/).first()).toBeVisible();
    await page.getByRole("combobox", {name: "Metric"}).click();
    // Trigger frequency is structural (scatter placement/reel weights), so the compact Blueprint
    // search intentionally offers it as a disabled metric with an explanation instead of pretending a
    // paytable/free-game award tuning field can move it.
    await expect(page.getByRole("option", {name: "Bonus trigger frequency"})).toHaveAttribute(
        "data-combobox-disabled",
        "true",
    );
    await expect(page.getByText(/Bonus trigger frequency is disabled in this compact search/)).toBeVisible();
    await page.keyboard.press("Escape");

    await page.getByRole("button", {name: "Simulation", exact: true}).click();
    const change = page.getByRole("button", {name: "Change settings", exact: true});
    const rounds = page.getByLabel(/^Spins \(paid \+ free\)/);
    await expect(rounds.or(change)).toBeVisible({timeout: 60_000});
    if (await change.isVisible().catch(() => false)) await change.click();
    await expect(page.getByText(/First look, not a sign-off run|Feature-games simulation budget/)).toBeVisible({timeout: 30_000});
    await expect(page.getByText(/expands one paid round into about/)).toBeVisible();
    await rounds.fill("1000");
    await page.getByRole("button", {name: "Run Simulation", exact: true}).click();
    await expect(page.getByText(/Simulation completed/).first()).toBeVisible({timeout: 120_000});
    const featureSummary = page.locator('[data-pokie-simulation-feature-summary="true"]').first();
    await expect(featureSummary).toContainText("Free-games trigger");
    await expect(featureSummary.locator('[data-pokie-simulation-feature-trigger="true"]')).toContainText("1 in");
    await expect(featureSummary.locator('[data-pokie-simulation-feature-average="true"]')).toContainText("× bet");
    await expect(page.getByText("Exact math reference (paid + free games)").first()).toBeVisible({timeout: 60_000});
    await expect(page.getByText(/Exact total RTP/).first()).toBeVisible();
    await expect(page.getByText(/additive retriggers/).first()).toBeVisible();
    await expect(page.getByText(/paid rounds completed from .* spins \(paid \+ free\)/i).first()).toBeVisible({timeout: 60_000});
    await page.getByRole("button", {name: "Overview", exact: true}).click();
    const overviewSummary = page.locator('[data-pokie-overview-summary="whole-round"]');
    await expect(overviewSummary.locator('[data-pokie-overview-sample-bonus="true"]')).toContainText("Average bonus win", {timeout: 60_000});
    await expect(overviewSummary.locator('[data-pokie-overview-sample-bonus="true"]')).toContainText("× bet");
    fs.rmSync(path.dirname(projectPath), {recursive: true, force: true});
});

test("a hard free-games cap makes termination and total RTP explicit", async ({page}) => {
    test.setTimeout(180_000);
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Use the starter"}).click();
    await page.getByLabel("Game id").fill("cap-e2e");
    await page.getByLabel("Game name").fill("Cap E2E");
    await page.getByRole("tab", {name: /Mechanics/}).click();
    await page.getByRole("button", {name: "Set up scatter + free games"}).click();
    await page.getByRole("dialog").getByRole("checkbox", {name: /I understand this is a demo starting point/}).check();
    await page.getByRole("dialog").getByRole("button", {name: "Add scatter and free games"}).click();
    const cap = page.getByLabel("Maximum free games per feature");
    await expect(cap).toBeVisible({timeout: 30_000});
    await expect(page.locator('[data-pokie-unreachable-awards="true"]')).toContainText("4- and 5-scatter awards");
    await expect(page.getByText("Unreachable", {exact: true})).toHaveCount(2);
    await cap.fill("100");
    await cap.press("Tab");
    await expect(page.getByText("Capped at 100 free games per feature", {exact: true})).toBeVisible();
    await page.getByRole("button", {name: "Create game design"}).click();
    await expect(page.getByRole("button", {name: "Overview", exact: true})).toBeVisible({timeout: 90_000});
    await page.getByRole("button", {name: "Save exact outcome table"}).click();
    await expect(page.getByText("At a glance", {exact: true})).toBeVisible({timeout: 120_000});
    await page.getByRole("button", {name: "Show free-games and RTP caveats", exact: true}).click();
    await expect(page.getByText("Free-games RTP included (capped)", {exact: true})).toBeVisible();
    await expect(page.getByText("Free games have no hard cap", {exact: true})).toHaveCount(0);
    await page.getByRole("button", {name: "Show all exact math figures", exact: true}).click();
    await expect(page.getByText("Max whole-round win (upper bound, capped)", {exact: true})).toBeVisible();
    await expect(page.getByText("Structure valid — exact outcome table available; certification is still separate.")).toBeVisible({timeout: 30_000});
    await page.getByText("Show feature triggers and free-games RTP derivation", {exact: true}).click();
    await expect(page.getByText("Cap per feature (initial award + retriggers)", {exact: true})).toBeVisible();
});

test("Replay groups free spins under the paid round's full spin count", async ({page}) => {
    // A retriggering feature can legitimately run dozens of screens; each Continue is a real settled
    // round. Give this path enough time to finish rather than mistaking a long feature for a stuck one.
    test.setTimeout(360_000);
    const source = path.join(process.cwd(), "tests/e2e/fixtures/free-games-scope.json");
    const projectPath = path.join(
        fs.mkdtempSync(path.join(os.tmpdir(), "pokie-replay-paid-round-e2e-")),
        "free-games-scope.json",
    );
    fs.copyFileSync(source, projectPath);
    // This test is about grouping recorded screens, not about an unbounded retrigger tail. Cap the
    // fixture copy so every run reaches a completed paid round in a bounded number of free spins.
    const fixture = JSON.parse(fs.readFileSync(projectPath, "utf8")) as {
        mechanics: {freeGames: {scatterSymbol: string; awardsByCount: Record<string, number>; maxFreeGames?: number}};
    };
    fixture.mechanics.freeGames.maxFreeGames = 15;
    fs.writeFileSync(projectPath, JSON.stringify(fixture, null, 4));

    await page.goto("/#/home/design");
    await page.getByRole("button", {name: /advanced options/}).click();
    await page.locator("input:visible").first().fill(projectPath);
    await page.getByRole("button", {name: "Load", exact: true}).first().click();
    const save = page.getByRole("button", {name: /^(Create game design|Save to source file)$/});
    await expect(save).toBeEnabled({timeout: 60_000});
    await save.click();
    // A preceding test may still own a durable job. Opening the freshly saved project can then ask
    // for confirmation before cancelling that work; accept it instead of waiting behind the guard.
    const overview = page.getByRole("button", {name: "Overview", exact: true});
    const openGuardConfirm = page.getByRole("button", {name: "Confirm", exact: true});
    await expect
        .poll(
            async () => {
                if (await overview.isVisible().catch(() => false)) return "overview";
                if (await openGuardConfirm.isVisible().catch(() => false)) {
                    await openGuardConfirm.click();
                    return "confirming";
                }
                return "waiting";
            },
            {timeout: 90_000, intervals: [500]},
        )
        .not.toBe("waiting");
    await expect(overview).toBeVisible({timeout: 90_000});

    await page.getByRole("button", {name: "Play", exact: true}).click();
    await page.getByRole("button", {name: "Start playing"}).click();
    await page.getByRole("button", {name: "Find free games"}).click();
    const continueRound = page.getByRole("button", {name: "Continue round"});
    await expect(continueRound.or(page.getByText(/paid round is complete/i))).toBeVisible({timeout: 60_000});
    await expect(page.getByText(/browser-local: reloading the page starts a new Play session/i).first()).toBeVisible({timeout: 30_000});
    expect(await page.evaluate(() => {
        const event = new Event("beforeunload", {cancelable: true});
        window.dispatchEvent(event);
        return event.defaultPrevented;
    })).toBe(true);
    for (let step = 0; step < 200; step++) {
        if (await page.getByText(/This paid round is complete:/).first().isVisible().catch(() => false)) break;
        if (!(await continueRound.isVisible().catch(() => false))) {
            // The button is briefly replaced while the round request settles; do not mistake that
            // transition for a completed feature.
            await page.waitForTimeout(500);
            continue;
        }
        // The button is disabled while the previous request settles and disappears once the round
        // completes; a short click attempt is safer than waiting for a state that may be gone.
        await continueRound.click({timeout: 5_000}).catch(() => undefined);
        await page.waitForTimeout(400);
    }
    await expect(page.getByText(/This paid round is complete:/).first()).toBeVisible({timeout: 60_000});

    await page.getByRole("button", {name: "Replay", exact: true}).click();
    await page.getByText("Played rounds", {exact: true}).click();
    const headers = page.getByText(/Paid round · \d+ spins?/);
    await expect(headers.first()).toBeVisible({timeout: 30_000});
    await expect(page.getByText(/Session \d+ · /).first()).toBeVisible({timeout: 30_000});
    const spinCounts = (await headers.allInnerTexts())
        .map((text) => text.match(/Paid round · (\d+) spins?/))
        .filter((match): match is RegExpMatchArray => match !== null)
        .map((match) => Number(match[1]));
    expect(spinCounts.some((count) => count > 1)).toBe(true);
    await page.getByRole("checkbox", {name: "Show free-game steps"}).check();

    // A multi-spin paid round must retain both the paid trigger screen and the free spin(s), not just
    // the newest free spin. The paid row is the one whose own stake is 1; the free row's is 0.
    const multiSpinHeader = page.locator('[data-pokie-paid-round-spins]:not([data-pokie-paid-round-spins="1"])').first();
    await expect(multiSpinHeader).toBeVisible({timeout: 30_000});
    const roundId = await multiSpinHeader.getAttribute("data-pokie-paid-round-id");
    const recordedSpins = Number(await multiSpinHeader.getAttribute("data-pokie-paid-round-spins"));
    expect(roundId).toBeTruthy();
    expect(recordedSpins).toBeGreaterThan(1);
    const roundRows = page.locator(`[data-pokie-recorded-spin-round-id="${roundId}"]`);
    await expect(roundRows).toHaveCount(recordedSpins);
    await expect(page.locator(`[data-pokie-recorded-spin-round-id="${roundId}"][data-pokie-recorded-spin-stake="1"]`)).toHaveCount(1);
    await expect(page.locator(`[data-pokie-recorded-spin-round-id="${roundId}"][data-pokie-recorded-spin-stake="0"]`)).toHaveCount(recordedSpins - 1);
    await multiSpinHeader.getByRole("button", {name: "Open spin inspector"}).click();
    const spinInspector = page.locator("[data-pokie-spin-inspector]");
    await expect(spinInspector).toContainText(`Screen 1 of ${recordedSpins} in this paid round.`);
    await expect(multiSpinHeader.getByRole("button", {name: "Reproduce whole round"})).toBeVisible({timeout: 30_000});
    await multiSpinHeader.getByRole("button", {name: "Reproduce whole round"}).click();
    await expect(page.getByText("Loaded replay")).toBeVisible({timeout: 30_000});
    await expect(page.getByText(/Source: Recreated/)).toBeVisible({timeout: 60_000});
    const reproducedWholeRound = page.locator('[data-pokie-reproduced-whole-round="true"]');
    await expect(reproducedWholeRound).toBeVisible({timeout: 60_000});
    await expect(reproducedWholeRound).toContainText(/paid spins? \/ \d+ screens/);
    await expect(reproducedWholeRound).toContainText(/total payout/i);
    await expect(page.getByText("This recording is a free-game step")).toHaveCount(0);
    fs.rmSync(path.dirname(projectPath), {recursive: true, force: true});
});

test("Play offers a one-click finish and labels a feature screen's own win", async ({page}) => {
    test.setTimeout(180_000);
    const source = path.join(process.cwd(), "tests/e2e/fixtures/free-games-scope.json");
    const projectPath = path.join(
        fs.mkdtempSync(path.join(os.tmpdir(), "pokie-play-finish-e2e-")),
        "free-games-scope.json",
    );
    fs.copyFileSync(source, projectPath);

    await page.goto("/#/home/design");
    await page.getByRole("button", {name: /advanced options/}).click();
    await page.locator("input:visible").first().fill(projectPath);
    await page.getByRole("button", {name: "Load", exact: true}).first().click();
    const save = page.getByRole("button", {name: /^(Create game design|Save to source file)$/});
    await expect(save).toBeEnabled({timeout: 60_000});
    await save.click();
    await expect(page.getByRole("button", {name: "Overview", exact: true})).toBeVisible({timeout: 90_000});

    await page.getByRole("button", {name: "Play", exact: true}).click();
    await expect(page.getByText("Math preview", {exact: true})).toBeVisible();
    await page.getByRole("button", {name: "Start playing"}).click();
    await page.getByRole("button", {name: "Find free games"}).click();

    const finish = page.getByRole("button", {name: "Finish whole round", exact: true});
    await expect(finish).toBeVisible({timeout: 60_000});
    // A scenario search cannot start from the middle of an unsettled feature.
    await expect(page.getByRole("button", {name: "Find any win"})).toBeDisabled();
    await expect(page.getByText("Finish the current paid round before starting a scenario search.")).toBeVisible();
    // Leaving the project is another silent way to lose an unsettled feature.
    await page.getByRole("button", {name: "Close project"}).click();
    const closeDialog = page.getByRole("dialog");
    await expect(closeDialog).toContainText(/in-progress Play round/i);
    await closeDialog.getByRole("button", {name: "Cancel"}).click();
    await expect(finish).toBeVisible();
    // Resetting a session in the middle of a feature must not silently discard the paid round.
    await page.getByRole("button", {name: "Reset Play session"}).click();
    const resetDialog = page.getByRole("dialog");
    await expect(resetDialog).toContainText(/in-progress paid round/i);
    await resetDialog.getByRole("button", {name: "Cancel"}).click();
    await expect(finish).toBeVisible();
    await finish.click();
    await expect(page.getByText(/This paid round is complete:/).first()).toBeVisible({timeout: 60_000});
    // The player card is the last free-spin screen; its own win must not be labelled as the whole
    // round's win when the paid-round total is shown separately above it.
    await expect(page.getByText("Win on this screen", {exact: true}).first()).toBeVisible();
    await expect(page.getByText("Screen win multiplier (× bet)", {exact: true}).first()).toBeVisible();

    fs.rmSync(path.dirname(projectPath), {recursive: true, force: true});
});

test("browser Back during a Play feature is guarded", async ({page}) => {
    test.setTimeout(180_000);
    const source = path.join(process.cwd(), "tests/e2e/fixtures/free-games-scope.json");
    const projectPath = path.join(
        fs.mkdtempSync(path.join(os.tmpdir(), "pokie-play-history-e2e-")),
        "free-games-scope.json",
    );
    fs.copyFileSync(source, projectPath);

    await page.goto("/#/home/design");
    await page.getByRole("button", {name: /advanced options/}).click();
    await page.locator("input:visible").first().fill(projectPath);
    await page.getByRole("button", {name: "Load", exact: true}).first().click();
    const save = page.getByRole("button", {name: /^(Create game design|Save to source file)$/});
    await expect(save).toBeEnabled({timeout: 60_000});
    await save.click();
    await expect(page.getByRole("button", {name: "Overview", exact: true})).toBeVisible({timeout: 90_000});

    await page.getByRole("button", {name: "Play", exact: true}).click();
    await page.getByRole("button", {name: "Start playing"}).click();
    await page.getByRole("button", {name: "Find free games"}).click();
    const finish = page.getByRole("button", {name: "Finish whole round", exact: true});
    await expect(finish).toBeVisible({timeout: 60_000});

    // First Back moves within the same project (session survives). The next Back leaves the project
    // and must not silently discard the unsettled feature.
    await page.goBack();
    await page.waitForTimeout(1000);
    if (await page.getByRole("dialog").count() === 0) {
        await page.goBack();
        await page.waitForTimeout(1000);
    }
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(/in-progress Play round/i, {timeout: 15_000});
    await dialog.getByRole("button", {name: "Stay"}).click();
    await expect(page.getByRole("button", {name: "Overview", exact: true})).toBeVisible({timeout: 15_000});

    // The explicit Close path already asked about the pending feature. Confirming it must not produce
    // a second navigation-blocker prompt after the server has closed the project.
    await page.getByRole("button", {name: "Close project"}).click();
    const closeDialog = page.getByRole("dialog");
    await expect(closeDialog).toContainText(/in-progress Play round/i);
    await closeDialog.getByRole("button", {name: "Confirm"}).click();
    await expect(page).toHaveURL(/\/home\/projects/, {timeout: 30_000});
    await expect(page.getByRole("dialog")).toHaveCount(0);

    fs.rmSync(path.dirname(projectPath), {recursive: true, force: true});
});

test("PAR import compares exact math for both drafts before applying", async ({page}) => {
    test.setTimeout(360_000);
    const source = path.join(process.cwd(), "tests/e2e/fixtures/free-games-scope.json");
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-par-import-e2e-"));
    const parPath = path.join(workDir, "scope.par.xlsx");
    execFileSync(process.execPath, ["dist/cli/pokie.js", "par", "export", source, "--out", parPath], {
        cwd: process.cwd(),
        stdio: "pipe",
    });

    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Open PAR import"}).click();
    const parPathInput = page.getByRole("textbox", {name: "PAR sheet path"});
    await parPathInput.fill(parPath);
    await expect(parPathInput).toHaveValue(parPath);
    await page.getByRole("button", {name: "Import", exact: true}).click();
    await expect(page.getByText("Imported — not applied yet")).toBeVisible({timeout: 120_000});
    await page.getByRole("button", {name: "Continue to preview the game model"}).click();

    await expect(page.getByText("Exact math comparison", {exact: true})).toBeVisible();
    await page.getByRole("button", {name: "Compare exact RTP"}).click();
    const table = page.getByRole("table", {name: "PAR import exact math comparison"});
    await expect(table).toBeVisible({timeout: 240_000});
    await expect(table.getByRole("row", {name: /Paid-spin RTP/})).toContainText("%");
    await expect(table.getByRole("row", {name: /Total RTP \(paid \+ free games\)/})).toContainText("%");
    await expect(table.getByRole("row", {name: /Free-games RTP/})).toContainText("%");
    await expect(table.getByRole("row", {name: /Hit frequency/})).toContainText("%");
    await expect(table.getByRole("row", {name: /Outcomes/})).toContainText(",");
    fs.rmSync(workDir, {recursive: true, force: true});
});

test("PAR import never presents an invalid definition comparison as a clean match", async ({page}) => {
    test.setTimeout(240_000);
    const source = path.join(process.cwd(), "tests/e2e/fixtures/free-games-scope.json");
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-par-same-e2e-"));
    const parPath = path.join(workDir, "same.par.xlsx");
    execFileSync(process.execPath, ["dist/cli/pokie.js", "par", "export", source, "--out", parPath], {
        cwd: process.cwd(),
        stdio: "pipe",
    });

    await page.goto("/#/home/design");
    await page.getByRole("button", {name: /advanced options/}).click();
    await page.locator("input:visible").first().fill(source);
    await page.getByRole("button", {name: "Load", exact: true}).first().click();
    // Loading a design wholesale remounts the editor (including the PAR import panel), so wait for the
    // loaded design's own Save control before typing a path this remount would otherwise clear.
    const save = page.getByRole("button", {name: /^(Create game design|Save to source file)$/});
    await expect(save).toBeEnabled({timeout: 60_000});
    const parPathInput = page.getByRole("textbox", {name: "PAR sheet path"});
    await expect(parPathInput).toBeVisible({timeout: 60_000});
    await parPathInput.fill(parPath);
    await expect(parPathInput).toHaveValue(parPath);
    await page.getByRole("button", {name: "Import", exact: true}).click();
    await expect(page.getByText("Imported — not applied yet")).toBeVisible({timeout: 120_000});
    await page.getByRole("button", {name: "Continue to preview the game model"}).click();

    // The fixture's uncapped free games make the optional termination proof fail even though the
    // editable mathematical fields match. Say so instead of presenting the comparison as clean.
    await expect(page.getByText(/Definition comparison: invalid/)).toBeVisible({timeout: 60_000});
    await expect(page.getByText(/At least one compared definition failed validation/)).toBeVisible();
    fs.rmSync(workDir, {recursive: true, force: true});
});

test("a featureless design reports exact RTP without uncapped free games", async ({page, browser, request}) => {
    test.setTimeout(240_000);
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Use the starter"}).click();
    await page.getByLabel("Game id").fill("scope-no-features-e2e");
    await page.getByLabel("Game name").fill("Scope No Features E2E");
    const create = page.getByRole("button", {name: "Create game design"});
    await expect(create).toBeEnabled({timeout: 60_000});
    await create.click();
    await expect(page.getByRole("button", {name: "Overview", exact: true})).toBeVisible({timeout: 90_000});

    const compute = page.getByRole("button", {name: "Save exact outcome table"});
    await expect(compute).toBeVisible({timeout: 60_000});
    await compute.click();
    await expect(page.locator('[data-pokie-exact-scope="whole-round"]')).toBeVisible({timeout: 120_000});
    await expect(page.getByText("Exact RTP — all payouts", {exact: true})).toBeVisible();
    await expect(page.getByText("RTP summary", {exact: true})).toBeVisible();
    await expect(page.locator('[data-pokie-exact-scope-note="whole-round"]')).toContainText(/includes every configured payout/i);
    await expect(page.getByText("Uncapped free games", {exact: true})).toHaveCount(0);
    await expect(page.locator("[data-pokie-overview-uncapped-note]")).toHaveCount(0);

    // The author's own portfolio bands are optional, local, and must actually label the same number.
    await page.getByRole("button", {name: "Set portfolio bands"}).click();
    await page.getByLabel("Low is below").fill("2");
    await page.getByLabel("Medium is up to").fill("5");
    await page.getByRole("button", {name: "Save bands"}).click();
    await expect(page.locator('[data-pokie-volatility-band="medium"]').first()).toBeVisible();
    const projectUrl = page.url();

    // A fresh browser context has no localStorage. The bands must come back from Studio's
    // machine-local preferences, not silently disappear with the old tab.
    const freshContext = await browser.newContext();
    const freshPage = await freshContext.newPage();
    await freshPage.goto(projectUrl);
    await expect(freshPage.getByText(/Portfolio volatility bands: Low < 2\.00 · Medium 2\.00–5\.00 · High > 5\.00/)).toBeVisible({timeout: 60_000});
    await freshContext.close();
    await request.delete("/api/studio/preferences/volatility-bands");

    // The long paytable editor must offer the same Save action at the bottom of the table.
    await page.getByRole("button", {name: "Game design", exact: true}).click();
    await page.getByRole("button", {name: "Edit", exact: true}).nth(4).click();
    const footer = page.locator('[data-pokie-paytable-footer-actions="true"]');
    await expect(footer).toBeVisible({timeout: 30_000});
    await expect(footer.getByRole("button", {name: "Save changes", exact: true})).toBeVisible();
    await footer.getByRole("button", {name: "Cancel edit", exact: true}).click();
});

test("a saved game design can be duplicated from Projects with a fresh identity", async ({page}) => {
    test.setTimeout(240_000);
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Use the starter"}).click();
    await page.getByLabel("Game id").fill("duplicate-source-e2e");
    await page.getByLabel("Game name").fill("Duplicate Source E2E");
    const create = page.getByRole("button", {name: "Create game design"});
    await expect(create).toBeEnabled({timeout: 60_000});
    await create.click();
    await expect(page.getByRole("button", {name: "Overview", exact: true})).toBeVisible({timeout: 90_000});

    await page.goto("/#/home/projects");
    const sourceRow = page.getByRole("row").filter({
        has: page.getByRole("button", {name: "Duplicate Source E2E", exact: true}),
    });
    await expect(sourceRow).toBeVisible({timeout: 60_000});
    await sourceRow.getByRole("button", {name: "Duplicate", exact: true}).click();
    await expect(page.getByText(/Created "Duplicate Source E2E copy" as a new game design/)).toBeVisible({
        timeout: 60_000,
    });

    const copyRow = page.getByRole("row").filter({
        has: page.getByRole("button", {name: "Duplicate Source E2E copy", exact: true}),
    });
    await expect(copyRow).toBeVisible();
    await copyRow.getByRole("button", {name: "Open", exact: true}).click();
    await expect(page.getByRole("heading", {name: "Duplicate Source E2E copy"})).toBeVisible({timeout: 90_000});
    await expect(page.getByText(/duplicate-source-e2e-copy/).first()).toBeVisible();

    // A saved design must offer the full editor/PAR path without pretending PAR import edits the open
    // project in place. The destination is Start a game, and saving there writes back to this project.
    await page.getByRole("button", {name: "Game design", exact: true}).click();
    const editorEntry = page.locator("[data-pokie-game-model-open-editor]");
    await expect(editorEntry).toBeVisible({timeout: 60_000});
    await editorEntry.getByRole("button", {name: "Edit full design"}).click();
    // The Design page deliberately repeats the source path both in the guided action header and near the Build
    // controls; assert the first visible copy rather than tripping Playwright's strict-mode locator.
    await expect(page.getByText(/This design is open from/).first()).toBeVisible({timeout: 90_000});
    await expect(page.getByText(/You are editing the saved game design/).first()).toBeVisible();
    await expect(page.getByText(/This is a new design draft, not the last saved project/)).toHaveCount(0);
    await expect(page.getByText("Saved design is ready to update", {exact: true})).toBeVisible({timeout: 60_000});
    await page.getByRole("button", {name: /Show advanced options/}).click();
    await expect(page.getByText("PAR Sheet Import", {exact: true})).toBeVisible({timeout: 30_000});
});

test("Play describes its math preview without promising a stakeholder demo", async ({page}) => {
    test.setTimeout(240_000);
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Use the starter"}).click();
    await page.getByLabel("Game id").fill("play-copy-e2e");
    await page.getByLabel("Game name").fill("Play Copy E2E");
    const create = page.getByRole("button", {name: "Create game design"});
    await expect(create).toBeEnabled({timeout: 60_000});
    await create.click();
    await expect(page.getByRole("button", {name: "Play", exact: true})).toBeVisible({timeout: 90_000});
    await page.getByRole("button", {name: "Play", exact: true}).click();
    await expect(page.getByText(/not for a stakeholder presentation/)).toBeVisible({timeout: 60_000});
    await expect(page.getByText("Use a built game, not this screen")).toHaveCount(0);
});

test("an interrupted simulation is human-readable and can be dismissed", async ({page}) => {
    test.setTimeout(240_000);
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Use the starter"}).click();
    await page.getByLabel("Game id").fill("recovery-copy-e2e");
    await page.getByLabel("Game name").fill("Recovery Copy E2E");
    const create = page.getByRole("button", {name: "Create game design"});
    await expect(create).toBeEnabled({timeout: 60_000});
    await create.click();
    await expect(page.getByRole("button", {name: "Overview", exact: true})).toBeVisible({timeout: 90_000});

    const match = (/#\/project\/([^/]+)\//).exec(page.url());
    expect(match).not.toBeNull();
    const projectRoot = decodeURIComponent(match![1]);
    const id = `recovery-e2e-${Date.now()}`;
    const jobsDirectory = path.join(process.env.POKIE_E2E_HOME ?? path.join(os.homedir(), ".pokie-e2e-home"), ".config", "pokie", "studio-jobs");
    fs.mkdirSync(jobsDirectory, {recursive: true});
    fs.writeFileSync(path.join(jobsDirectory, `${id}.json`), JSON.stringify({
        id,
        projectId: projectRoot,
        operation: "simulation",
        request: {rounds: 100000, seed: "recovery-copy-e2e", workers: 1},
        conflictKey: `simulation:${projectRoot}`,
        status: "recovery-required",
        createdAt: Date.now(),
        recoveryOnRestart: {
            action: "retry",
            reason: "Studio shutdown could not confirm executor cleanup. Inspect the captured destination and saved files, then restart Studio before retrying.",
        },
        recovery: {
            action: "retry",
            reason: "Studio shutdown could not confirm executor cleanup. Inspect the captured destination and saved files, then restart Studio before retrying.",
        },
        error: "Studio shutdown could not confirm executor cleanup. Inspect the captured destination and saved files, then restart Studio before retrying.",
    }));

    await page.goto(`${page.url().replace(/\/overview$/, "/simulation")}`);
    await expect(page.getByText("Studio closed before it could confirm this run had finished", {exact: false})).toBeVisible({timeout: 30_000});
    // The raw server wording stays available under "Technical detail", but it must not be the visible explanation.
    await expect(page.locator("[data-job-technical-detail]").first()).toBeHidden();
    const dismiss = page.getByRole("button", {name: "Dismiss", exact: true}).first();
    await expect(dismiss).toBeVisible();
    await dismiss.click();
    await expect(page.getByText("Running simulation · Interrupted", {exact: true})).toHaveCount(0, {timeout: 15_000});
    expect(fs.existsSync(path.join(jobsDirectory, `${id}.json`))).toBe(false);
});
