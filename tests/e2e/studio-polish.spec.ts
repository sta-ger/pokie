import {expect, test} from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

test("a fractional payline row restores the committed row instead of displaying an unsaved value", async ({page}) => {
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Use the starter"}).click();
    await page.getByRole("tab", {name: /Layout/}).click();
    const firstCard = page.locator(".studio-payline-card").first();
    await firstCard.getByText("Paint on a grid or edit as numbers").click();
    const row = firstCard.getByRole("textbox", {name: "Payline 1 reel 1 row"});
    await expect(row).toHaveValue("1");

    await row.fill("1.5");
    await row.blur();
    await expect(row).toHaveValue("1");
    await expect(firstCard.getByText("Rows: 1 → 1 → 1 → 1 → 1")).toBeVisible();

    // A whole row still commits and redraws the summary.
    await row.fill("2");
    await row.blur();
    await expect(row).toHaveValue("2");
    await expect(firstCard.getByText("Rows: 2 → 1 → 1 → 1 → 1")).toBeVisible();
});

test("standard 20-line shape opens a paintable payline grid", async ({page}) => {
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "5×3 · 20 lines"}).click();
    await page.getByRole("tab", {name: /Layout/}).click();
    await expect(page.getByText(/20 authored lines/)).toBeVisible({timeout: 30_000});

    const firstCard = page.locator(".studio-payline-card").first();
    await firstCard.getByText("Paint on a grid or edit as numbers").click();
    await firstCard.getByRole("button", {name: "Set payline 1 reel 1 to row 3"}).click();
    await expect(firstCard.getByText("Rows: 3 → 2 → 2 → 2 → 2")).toBeVisible();
});

test("standard 6×5 ways shape updates the layout and drops the line table", async ({page}) => {
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "6×5 · ways"}).click();
    await page.getByRole("tab", {name: /Layout/}).click();
    await expect(page.getByRole("textbox", {name: "Reels", exact: true})).toHaveValue("6");
    await expect(page.getByRole("textbox", {name: "Rows", exact: true})).toHaveValue("5");
    await expect(page.getByRole("button", {name: "Add payline"})).toHaveCount(0);
    await expect(page.getByText("Draft is ready to save", {exact: true})).toBeVisible({timeout: 60_000});
});

test("standard 5×3 ways shape drops the dormant line table", async ({page}) => {
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "5×3 · 243 ways"}).click();
    await page.getByRole("tab", {name: /Layout/}).click();
    await expect(page.getByRole("button", {name: "Add payline"})).toHaveCount(0);
    await expect(page.getByText(/paylines.*has no effect/i)).toHaveCount(0);
});

test("the balanced 20-line demo scales the paytable to about 96% RTP", async ({page}) => {
    test.setTimeout(120_000);
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: /5×3 · 20 lines/}).click();
    await page.getByRole("button", {name: "Scale to 96% (demo only)"}).click();
    const result = page.locator('[data-pokie-balanced-shape-result="true"]');
    await expect(result).toBeVisible({timeout: 60_000});
    await expect(result).toContainText(/9[5-6]\.\d{4}%/);
    await page.getByRole("tab", {name: /Paytable/}).click();
    const a3 = page.getByRole("textbox", {name: "A, 3 symbols payout"});
    expect(Number(await a3.inputValue())).toBeLessThan(2);
});

test("the primary save waits for a running paytable scale", async ({page}) => {
    test.setTimeout(180_000);
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: /5×3 · 20 lines/}).click();
    const create = page.locator("#blueprint-create-game");
    await page.getByRole("button", {name: "Scale to 96% (demo only)"}).click();
    // Saving during the asynchronous scale used to persist the pre-scale paytable while the page
    // showed the scaled one.
    await expect(create).toBeDisabled();
    await expect(page.locator('[data-pokie-balanced-shape-result="true"]')).toBeVisible({timeout: 90_000});
    await expect(create).toBeEnabled();

    await page.getByLabel("Game id").fill(`save-race-${Date.now()}`);
    await page.getByLabel("Game name").fill("Save Race");
    await create.click();
    await expect(page.getByRole("button", {name: "Overview", exact: true})).toBeVisible({timeout: 90_000});
    await page.getByRole("button", {name: "Game design", exact: true}).click();
    await page.getByRole("button", {name: "Edit full design"}).click();
    await page.getByRole("tab", {name: /Paytable/}).click();
    const a3 = page.getByRole("textbox", {name: "A, 3 symbols payout"});
    expect(Number(await a3.inputValue())).toBeLessThan(2);
});

test("the balanced 243-ways demo scales the paytable to about 96% RTP", async ({page}) => {
    test.setTimeout(120_000);
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: /5×3 · 243 ways/}).click();
    await page.getByRole("button", {name: "Scale to 96% (demo only)"}).click();
    const result = page.locator('[data-pokie-balanced-shape-result="true"]');
    await expect(result).toBeVisible({timeout: 60_000});
    await expect(result).toContainText(/9[5-6]\.\d{4}%/);
    await page.getByRole("tab", {name: /Paytable/}).click();
    const a3 = page.getByRole("textbox", {name: "A, 3 symbols payout"});
    expect(Number(await a3.inputValue())).toBeLessThan(2);
});

test("a large optimization search is disclosed and needs acknowledgement", async ({page}) => {
    test.setTimeout(180_000);
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Use the starter"}).click();
    await page.getByLabel("Game id").fill(`optimizer-large-${Date.now()}`);
    await page.getByLabel("Game name").fill("Optimizer Large Search");
    await page.getByRole("button", {name: "Create game design"}).click();
    await expect(page.getByRole("button", {name: "Overview", exact: true})).toBeVisible({timeout: 90_000});
    const run = page.getByRole("button", {name: "Run optimization"});
    await expect(run).toBeEnabled({timeout: 30_000});
    await page.getByText("Show field list", {exact: true}).click();
    for (const label of [
        "Tune A, 3 symbols payout",
        "Tune A, 4 symbols payout",
        "Tune A, 5 symbols payout",
        "Tune K, 3 symbols payout",
        "Tune K, 4 symbols payout",
        "Tune K, 5 symbols payout",
    ]) {
        const checkbox = page.getByLabel(label);
        if (!(await checkbox.isChecked())) await checkbox.check();
    }
    await expect(page.getByText(/Large search space:/)).toBeVisible();
    await expect(page.getByText(/This run evaluates at most 1,000/)).toBeVisible();
    await expect(run).toBeDisabled();
    await page.getByLabel("I understand this large exact search may take a long time.").check();
    await expect(run).toBeEnabled();
});

test("an exact table is reused across tabs and can suggest optimization candidates", async ({page}) => {
    test.setTimeout(240_000);
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Use the starter"}).click();
    await page.getByLabel("Game id").fill("polish-cache-e2e");
    await page.getByLabel("Game name").fill("Polish Cache E2E");
    await page.getByRole("button", {name: "Preview exact math"}).click();
    await expect(page.getByText("96.7680%", {exact: true}).first()).toBeVisible({timeout: 60_000});
    await page.getByRole("button", {name: "Create game design"}).click();
    await expect(page.getByRole("button", {name: "Overview", exact: true})).toBeVisible({timeout: 90_000});
    await expect(page.getByText("96.7680%", {exact: true}).first()).toBeVisible({timeout: 60_000});

    await page.getByRole("button", {name: "Game design", exact: true}).click();
    await page.getByRole("button", {name: "Overview", exact: true}).click();
    // The unchanged design is served from the per-tab exact-view cache, so the headline must be
    // present immediately rather than blanked behind "Reading exact math…".
    await expect(page.getByText("96.7680%", {exact: true}).first()).toBeVisible({timeout: 2_000});
    await expect(page.getByText("Reading exact math…", {exact: true})).toHaveCount(0);

    await page.getByText("Show field list", {exact: true}).click();
    await expect(page.getByRole("radiogroup", {name: "Round suggested values"})).toBeVisible();
    await page.getByLabel("Target (%)").fill("90");
    const candidates = page.getByRole("textbox", {name: /Candidate values for/}).first();
    const before = await candidates.inputValue();
    await page.getByRole("button", {name: "Suggest candidates"}).click();
    await expect.poll(() => candidates.inputValue()).not.toBe(before);
    const estimate = page.getByRole("button", {name: "Use estimate only"});
    if (await estimate.isVisible().catch(() => false)) {
        await estimate.click();
        await expect.poll(async () => (await candidates.inputValue()).includes(",")).toBe(false);
    }
});

test("a spreadsheet paste replaces the paytable only after validation", async ({page}) => {
    await page.goto("/#/home/design");
    await page.getByRole("tab", {name: /Paytable/}).click();
    await page.getByRole("button", {name: "Paste from spreadsheet"}).click();
    await page.getByLabel("Paytable spreadsheet paste").fill(
        "Symbol\tMatches\tPayout\nA\t3\t7\nA\t4\t14\nA\t5\t28\nK\t3\t5\nK\t4\t10\nK\t5\t20",
    );
    await expect(page.getByText("6 rows ready")).toBeVisible();
    await page.getByRole("button", {name: "Replace paytable"}).click();
    await expect(page.getByRole("textbox", {name: "A, 3 symbols payout"})).toHaveValue("7");
    await expect(page.getByRole("textbox", {name: "K, 5 symbols payout"})).toHaveValue("20");
    await expect(page.getByRole("textbox", {name: "Q, 3 symbols payout"})).toHaveCount(0);
});

test("a wild symbol can be placed on every reel in one confirmed action", async ({page}) => {
    await page.goto("/#/home/design");
    await page.getByRole("tab", {name: /Symbols/}).click();
    await page.getByLabel("New symbol id").fill("W");
    await page.getByRole("button", {name: "Add symbol"}).click();
    await page.getByRole("checkbox", {name: "Symbol 5 is wild"}).check();
    await page.getByRole("button", {name: "Place on all reels"}).click();
    await expect(page.getByText(/changes the reel strips and RTP/i)).toBeVisible();
    await page.getByRole("button", {name: "Confirm"}).click();
    await expect(page.getByText("Wild placed on the reels")).toBeVisible({timeout: 30_000});
    await page.getByRole("tab", {name: /Reels/}).click();
    expect(await page.getByText("W", {exact: true}).count()).toBeGreaterThanOrEqual(5);
});

test("a scatter symbol can be placed on every reel in one confirmed action", async ({page}) => {
    await page.goto("/#/home/design");
    await page.getByRole("tab", {name: /Symbols/}).click();
    await page.getByLabel("New symbol id").fill("S");
    await page.getByRole("button", {name: "Add symbol"}).click();
    await page.getByRole("checkbox", {name: "Symbol 5 is scatter"}).check();
    await page.getByRole("button", {name: "Place on all reels"}).click();
    await expect(page.getByText(/changes the reel strips, feature trigger frequency and RTP/i)).toBeVisible();
    await page.getByRole("button", {name: "Confirm"}).click();
    await expect(page.getByText("Scatter placed on the reels")).toBeVisible({timeout: 30_000});
    await page.getByRole("tab", {name: /Reels/}).click();
    expect(await page.getByText("S", {exact: true}).count()).toBeGreaterThanOrEqual(5);
});

test("the starter and the separate 20-line shape are visually distinct", async ({page}) => {
    await page.goto("/#/home/design");
    const starter = page.locator("[data-pokie-starter-choice]");
    await expect(starter).toContainText("5×3 · 3 lines · demo math");
    await expect(starter).toContainText("Demo math: about 96.8% RTP");
    await expect(page.locator("[data-pokie-standard-shapes]")).toContainText("20 lines");
    await expect(page.getByText(/the 20-line option is a separate standard shape/i)).toBeVisible();
});

test("an unsaved Design Game draft is offered at the top after a refresh", async ({page}) => {
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Use the starter"}).click();
    await page.getByLabel("Game name", {exact: true}).fill("Recovered Design Draft");
    await expect(page.getByLabel("Game name", {exact: true})).toHaveValue("Recovered Design Draft");
    await page.waitForTimeout(1000);
    await page.reload();
    const notice = page.locator('[data-pokie-draft-recovery="true"]');
    await expect(notice).toBeVisible();
    await expect(notice).toBeInViewport();
    await expect(notice).toContainText("unsaved Design Game draft");
    await notice.getByRole("button", {name: "Restore"}).click();
    await expect(page.getByLabel("Game name", {exact: true})).toHaveValue("Recovered Design Draft");
});

test("ordinary bets are distinguished from optional bet modes", async ({page}) => {
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Use the starter"}).click();
    await page.getByRole("tab", {name: /Bets/}).click();
    await expect(page.getByText(/These are the ordinary bet levels/)).toBeVisible();
    await expect(page.getByText(/No separate bet modes are configured/)).toBeVisible();
});

test("an authored max-win cap is saved and works in exact math and Play", async ({page}) => {
    test.setTimeout(180_000);
    const id = `cap-model-${Date.now()}`;
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Use the starter"}).click();
    await page.getByLabel("Game id").fill(id);
    await page.getByLabel("Game name").fill("Cap Model");
    await page.getByLabel("Max win cap").fill("10");
    await page.getByLabel("Max win cap").press("Tab");
    await expect(page.getByLabel("Max win cap")).toHaveValue("10");
    await page.getByRole("button", {name: "Create game design"}).click();
    await expect(page.getByRole("button", {name: "Overview", exact: true})).toBeVisible({timeout: 90_000});
    await page.getByRole("button", {name: "Save exact outcome table"}).click();
    await expect(page.getByText("At a glance", {exact: true})).toBeVisible({timeout: 180_000});
    await expect(page.locator('[data-pokie-exact-paid-column="true"]')).toContainText("Max win (× bet)");
    await expect(page.locator('[data-pokie-exact-paid-column="true"]')).toContainText("10.0000");
    // A game without free games must not label its exact figure as a whole-round-with-free-games
    // number. Paid-spin and whole-round RTP coincide here, and the labels should say so directly.
    await expect(page.getByText("RTP summary", {exact: true})).toBeVisible();
    await expect(page.getByText("Exact RTP (all configured payouts)", {exact: true})).toBeVisible();
    await expect(page.getByText("Whole round (incl. free games)", {exact: true})).toHaveCount(0);
    await expect(page.getByText("Exact RTP — all payouts", {exact: true})).toBeVisible();

    // The generated runtime must load the max-win decorator, not just cap exact math. Before that
    // export/outcome inspection failed with "VideoSlotWithMaxWinSession is not a constructor".
    await page.getByRole("button", {name: "Build/Export", exact: true}).click();
    await expect(page.getByText("Outcome table", {exact: true}).first()).toBeVisible({timeout: 60_000});
    await expect(page.getByText("Unavailable for this project", {exact: true})).toHaveCount(0);

    // The generated runtime must also accept a first persisted Play session. The game-level
    // schema and the composed max-win session schema have to agree; otherwise Play stores a
    // session it immediately rejects as "corrupt-state".
    await page.getByRole("button", {name: "Play", exact: true}).click();
    await page.getByRole("button", {name: "Start playing", exact: true}).click();
    await page.getByRole("button", {name: "Spin", exact: true}).click();
    await expect(page.getByText(/couldn't be completed/i)).toHaveCount(0);
    await expect(page.getByText(/Paid round complete/i).first()).toBeVisible({timeout: 30_000});
});

test("Create game design keeps the first click that blurs an edited field", async ({page}) => {
    test.setTimeout(180_000);
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Use the starter"}).click();
    await page.getByLabel("Game id").fill(`blur-create-${Date.now()}`);
    await page.getByLabel("Game name").fill("Blur Create");
    // Deliberately do not press Tab or wait for the debounce: the click itself commits the blur
    // and used to be swallowed when the primary action re-rendered as disabled before mouseup.
    await page.getByRole("button", {name: "Create game design"}).click();
    await expect(page.getByRole("button", {name: "Overview", exact: true})).toBeVisible({timeout: 90_000});
});

test("a saved structural 20-line design can be scaled to about 96% from the full editor", async ({page}) => {
    test.setTimeout(240_000);
    const id = `saved-scale-${Date.now()}`;
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: /5×3 · 20 lines/}).click();
    await page.getByLabel("Game id").fill(id);
    await page.getByLabel("Game name").fill("Saved Scale");
    await page.getByRole("button", {name: "Create game design"}).click();
    await expect(page.getByRole("button", {name: "Overview", exact: true})).toBeVisible({timeout: 120_000});
    await page.getByRole("button", {name: "Game design", exact: true}).click();
    await page.getByRole("button", {name: "Edit full design", exact: true}).click();
    await expect(page.getByRole("button", {name: "Save JSON copy", exact: true})).toBeVisible();
    await page.getByRole("button", {name: "Scale paytable to 96% RTP"}).click();
    const result = page.locator('[data-pokie-balance-paytable-result="true"]');
    await expect(result).toBeVisible({timeout: 120_000});
    await expect(result).toContainText(/9[5-6]\.\d{4}%/);
});

test("the scatter/free-games wizard keeps its primary actions visible", async ({page}) => {
    await page.goto("/#/home/design");
    await page.getByRole("tab", {name: /Mechanics/}).click();
    await page.getByRole("button", {name: "Set up scatter + free games"}).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    const box = await dialog.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThan(600);
    await expect(page.locator('[data-pokie-free-games-actions="true"]')).toBeInViewport();
    await expect(page.getByRole("button", {name: "Add scatter and free games"})).toBeInViewport();
});

test("a free-games design can be scaled to a whole-round target and saved as a separate project", async ({page}) => {
    test.setTimeout(360_000);
    const id = `feature-scale-${Date.now()}`;
    const variantId = `${id}-variant`;
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Use the starter"}).click();
    await page.getByLabel("Game id").fill(id);
    await page.getByLabel("Game name").fill("Feature Scale E2E");
    await page.getByRole("button", {name: "Create game design"}).click();
    await expect(page.getByRole("button", {name: "Overview", exact: true})).toBeVisible({timeout: 120_000});
    await page.getByRole("button", {name: "Game design", exact: true}).click();
    await page.getByRole("button", {name: "Edit full design", exact: true}).click();
    await page.waitForTimeout(1500);
    await page.getByRole("tab", {name: /Mechanics/}).click();
    await page.getByRole("button", {name: "Set up scatter + free games"}).click();
    const wizard = page.getByRole("dialog");
    await expect(wizard.getByRole("checkbox", {name: /Also add .* as a Wild/})).toBeChecked();
    await wizard.getByRole("checkbox", {name: /I understand this is a demo starting point/}).check();
    await wizard.getByRole("button", {name: "Add scatter and free games"}).click();
    await page.getByRole("button", {name: "Save to source file"}).click();
    await expect(page.getByRole("button", {name: "Overview", exact: true})).toBeVisible({timeout: 120_000});
    await page.getByRole("button", {name: "Game design", exact: true}).click();
    await page.getByRole("button", {name: "Edit full design", exact: true}).click();
    await expect(page.getByRole("combobox", {name: "Paytable scale RTP scope"})).toHaveValue(/Whole paid round/);
    await page.getByRole("button", {name: "Scale paytable to 96% RTP"}).click();
    const result = page.locator('[data-pokie-balance-paytable-result="true"]');
    await expect(result).toBeVisible({timeout: 240_000});
    await expect(result).toContainText(/Target Whole paid round .*96\.0000%/);
    await expect(result).toContainText("Hit frequency (paid spins)");
    await expect(page.locator('[data-pokie-validation-scope="math"]')).toContainText(/exact preview/i);
    await result.getByRole("button", {name: "Save as new project"}).click();
    const saveDialog = page.getByRole("dialog");
    await expect(saveDialog).toBeVisible();
    await saveDialog.getByLabel("New Game id").fill(variantId);
    await saveDialog.getByLabel("New Game name").fill("Feature Scale Variant");
    await saveDialog.getByRole("button", {name: "Create new project"}).click();
    await expect(saveDialog.getByText("New project created")).toBeVisible({timeout: 60_000});
    await expect(saveDialog).toContainText("The original is unchanged");
});

test("a cleared or non-numeric bet draft is rejected by restoring the committed value", async ({page}) => {
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Use the starter"}).click();
    await page.getByRole("tab", {name: /Bets/}).click();
    const bet = page.getByRole("textbox", {name: "Bet 1", exact: true});
    await expect(bet).toHaveValue("1");

    // Number("") is 0, so this used to commit a real zero bet and invalidate the design even though
    // the author never typed a number. The old value must return and the draft must stay saveable.
    await bet.fill("abc");
    await bet.blur();
    await expect(bet).toHaveValue("1");
    await bet.fill("");
    await bet.blur();
    await expect(bet).toHaveValue("1");
    await expect(page.getByText("Draft is ready to save", {exact: true})).toBeVisible({timeout: 60_000});
});

test("Undo edit restores the previous paytable value and Redo puts it back", async ({page}) => {
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Use the starter"}).click();
    const undo = page.getByRole("button", {name: "Undo edit", exact: true});
    const redo = page.getByRole("button", {name: "Redo edit", exact: true});
    await expect(undo).toBeDisabled();
    await page.getByRole("tab", {name: /Paytable/}).click();
    const payout = page.getByRole("textbox", {name: "A, 3 symbols payout"});
    await expect(payout).toHaveValue("8");
    await payout.fill("9");
    await payout.blur();
    await expect(payout).toHaveValue("9");
    await expect(undo).toBeEnabled();
    await undo.click();
    await expect(page.getByRole("tab", {name: /Paytable/})).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("textbox", {name: "A, 3 symbols payout"})).toHaveValue("8");
    await expect(redo).toBeEnabled();
    await redo.click();
    await expect(page.getByRole("textbox", {name: "A, 3 symbols payout"})).toHaveValue("9");
});

test("reordering bet modes moves their displayed values with them", async ({page}) => {
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Use the starter"}).click();
    await page.getByRole("tab", {name: /Bets/}).click();
    await page.getByRole("button", {name: "Add bet mode"}).click();
    await page.getByRole("button", {name: "Add bet mode"}).click();
    const fill = async (name: string, value: string): Promise<void> => {
        const field = page.getByRole("textbox", {name, exact: true});
        await field.fill(value);
        await field.blur();
    };
    await fill("Bet mode 1 id", "alpha");
    await fill("Bet mode 1 label", "Alpha");
    await fill("Bet mode 1 cost multiplier", "1");
    await fill("Bet mode 2 id", "beta");
    await fill("Bet mode 2 label", "Beta");
    await fill("Bet mode 2 cost multiplier", "2");

    const values = (suffix: string): Promise<string[]> =>
        page.getByRole("textbox", {name: new RegExp(`^Bet mode \\d+ ${suffix}$`)}).evaluateAll((els) =>
            els.map((element) => (element as HTMLInputElement).value),
        );

    await page.getByRole("button", {name: "Move bet mode 2 up"}).click();
    // The old uncontrolled rows kept showing alpha/beta after the array became beta/alpha, so the
    // next edit silently changed the wrong mode. Controlled buffered inputs must follow the reorder.
    await expect.poll(() => values("id")).toEqual(["beta", "alpha"]);
    await expect.poll(() => values("label")).toEqual(["Beta", "Alpha"]);
    await expect.poll(() => values("cost multiplier")).toEqual(["2", "1"]);

    await fill("Bet mode 1 id", "edited-first");
    await expect.poll(() => values("id")).toEqual(["edited-first", "alpha"]);
    await expect.poll(() => values("label")).toEqual(["Beta", "Alpha"]);
});

test("a generated reel keeps counts and weights tables independent when switching modes", async ({page}) => {
    test.setTimeout(180_000);
    const source = JSON.parse(
        fs.readFileSync(path.join(process.cwd(), "tests/e2e/fixtures/free-games-scope.json"), "utf8"),
    ) as Record<string, unknown> & {info: {id: string; name: string}; reels: number; symbols: string[]};
    Reflect.deleteProperty(source, "reelStrips");
    Reflect.deleteProperty(source, "scatters");
    Reflect.deleteProperty(source, "mechanics");
    source.info.id = `generated-mode-${Date.now()}`;
    source.info.name = "Generated Mode E2E";
    source.reelStripGeneration = Array.from({length: source.reels}, (_, index) => ({
        type: "generated",
        length: 10,
        seed: 1000 + index,
        symbolWeights: Object.fromEntries(source.symbols.map((symbol) => [symbol, symbol === "J" ? 1 : 2])),
    }));
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-generated-mode-e2e-"));
    const projectPath = path.join(workDir, "generated-mode.json");
    fs.writeFileSync(projectPath, JSON.stringify(source, null, 2));
    try {
        await page.goto("/#/home/design");
        await page.getByRole("button", {name: /advanced options/}).click();
        await page.locator("input:visible").first().fill(projectPath);
        await page.getByRole("button", {name: "Load", exact: true}).first().click();
        const save = page.getByRole("button", {name: /^(Create game design|Save to source file)$/});
        await expect(save).toBeEnabled({timeout: 60_000});
        await save.click();
        await expect(page.getByRole("button", {name: "Overview", exact: true})).toBeVisible({timeout: 90_000});

        await page.getByRole("button", {name: "Game design", exact: true}).click();
        await page.getByRole("button", {name: "Edit full design", exact: true}).click();
        await page.getByRole("tab", {name: /Reels/}).click();
        await page.getByRole("button", {name: "Select reel 1"}).click();
        await page.getByRole("button", {name: "Edit or generate Literal or generated"}).click();
        await expect(page.getByRole("radio", {name: "Generated"})).toBeChecked();
        const weightA = page.getByRole("textbox", {name: "A weight"});
        await expect(weightA).toHaveValue("2");

        await page.getByRole("radio", {name: "Counts", exact: true}).click();
        await page.getByRole("combobox", {name: "Symbol", exact: true}).click();
        await page.getByRole("option", {name: "A", exact: true}).click();
        await page.getByRole("textbox", {name: "Count", exact: true}).fill("3");
        await page.getByRole("textbox", {name: "Count", exact: true}).blur();
        await page.getByRole("button", {name: "Add count", exact: true}).click();
        await expect(page.getByRole("textbox", {name: "A count"})).toHaveValue("3");

        // Switching back used to leave the count (3) in the uncontrolled weight input while the model
        // still held the original weight (2), so a later blur could silently overwrite the design.
        await page.getByRole("radio", {name: "Weights", exact: true}).click();
        await expect(weightA).toHaveValue("2");
        await weightA.click();
        await weightA.blur();
        await expect(weightA).toHaveValue("2");
        await page.getByRole("radio", {name: "Counts", exact: true}).click();
        await expect(page.getByRole("textbox", {name: "A count"})).toHaveValue("3");
    } finally {
        fs.rmSync(workDir, {recursive: true, force: true});
    }
});

test("an external source edit is surfaced before the guided Save can silently do nothing", async ({page}) => {
    test.setTimeout(180_000);
    const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-source-drift-e2e-"));
    const projectPath = path.join(fixtureDir, "source-drift.json");
    const fixture = JSON.parse(
        fs.readFileSync(path.join(process.cwd(), "tests/e2e/fixtures/free-games-scope.json"), "utf8"),
    ) as {info: {id: string; name: string}};
    fixture.info.id = `source-drift-${Date.now()}`;
    fixture.info.name = "Source Drift E2E";
    fs.writeFileSync(projectPath, JSON.stringify(fixture, null, 2));
    try {
        await page.goto("/#/home/design");
        await page.getByRole("button", {name: /advanced options/}).click();
        await page.locator("input:visible").first().fill(projectPath);
        await page.getByRole("button", {name: "Load", exact: true}).first().click();
        const save = page.getByRole("button", {name: /^(Create game design|Save to source file)$/});
        await expect(save).toBeEnabled({timeout: 60_000});
        await save.click();
        await expect(page.getByRole("button", {name: "Overview", exact: true})).toBeVisible({timeout: 90_000});

        await page.getByRole("button", {name: "Game design", exact: true}).click();
        await page.getByRole("button", {name: "Edit full design", exact: true}).click();
        await expect(page.getByRole("button", {name: "Save to source file", exact: true})).toBeVisible({timeout: 60_000});

        const changed = JSON.parse(fs.readFileSync(projectPath, "utf8")) as {info: {name: string}};
        changed.info.name = "Changed Outside Studio";
        fs.writeFileSync(projectPath, JSON.stringify(changed, null, 2));

        const drift = page.locator('[data-pokie-source-drift="true"]');
        await expect(drift).toBeVisible({timeout: 20_000});
        await expect(drift).toContainText(/changed on disk/i);
        // The guided Save must not look actionable while the source it would overwrite has moved.
        const primary = page.locator("#blueprint-create-game");
        await expect(primary).toBeDisabled();
        await expect(primary).toHaveAttribute("title", /Reload the changed saved version/i);

        await drift.getByRole("button", {name: "Reload saved version", exact: true}).click();
        await expect(page.getByLabel("Game name", {exact: true})).toHaveValue("Changed Outside Studio", {timeout: 60_000});
        await expect(drift).toHaveCount(0);
    } finally {
        fs.rmSync(fixtureDir, {recursive: true, force: true});
    }
});

test("Bet modes explain their fields", async ({page}) => {
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Use the starter"}).click();
    await page.getByRole("tab", {name: /Bets/}).click();
    await page.getByRole("button", {name: "Add bet mode"}).click();
    await page.getByText("What each column means", {exact: true}).click();
    await expect(page.getByText(/short unique name used by the game code/)).toBeVisible();
    await expect(page.getByText(/how many times the base bet this mode costs/)).toBeVisible();
    await expect(page.getByText(/Required for a Buy feature mode/)).toBeVisible();
});

test("Save and tune RTP opens Overview with Optimize math in view", async ({page}) => {
    test.setTimeout(240_000);
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Use the starter"}).click();
    await page.getByLabel("Game id").fill("tune-rtp-port-e2e");
    await page.getByLabel("Game name").fill("Tune RTP Port E2E");
    await page.getByLabel("Game name").press("Tab");
    await page.getByRole("button", {name: "Preview exact math"}).click();
    await expect(page.getByText("Exact RTP", {exact: true}).first()).toBeVisible({timeout: 60_000});
    const tune = page.getByRole("button", {name: "Save and tune RTP"});
    await expect(tune).toBeEnabled({timeout: 60_000});
    await tune.click();
    await expect(page.getByRole("button", {name: "Overview", exact: true})).toBeVisible({timeout: 120_000});
    await expect(page.locator("[data-pokie-optimize-math]")).toBeInViewport({timeout: 120_000});
});

test("unsaved changes are visible in the Design Game action bar", async ({page}) => {
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Use the starter"}).click();
    await page.getByLabel("Game name", {exact: true}).fill("Dirty Draft");
    await expect(page.locator('[data-pokie-unsaved-indicator="true"]')).toContainText("Unsaved changes");
});

test("adding a managed project folder uses its authored game name", async ({page}) => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-folder-import-"));
    fs.copyFileSync(
        path.join(process.cwd(), "tests/e2e/fixtures/free-games-scope.json"),
        path.join(folder, "blueprint.json"),
    );
    try {
        await page.goto("/#/home/projects");
        await page.getByLabel("Game location").fill(folder);
        await page.getByRole("button", {name: "Check game"}).click();
        await expect(page.getByText(/Found a Game design at/)).toBeVisible({timeout: 30_000});
        await expect(page.getByLabel("Name", {exact: true})).toHaveValue("Free Games Scope");
        await page.getByRole("button", {name: "Add to projects"}).click();
        await expect(page.getByText('Added "Free Games Scope" to Your projects.')).toBeVisible({timeout: 30_000});
    } finally {
        fs.rmSync(folder, {recursive: true, force: true});
    }
});

test("a taken Game id offers a free sibling that actually saves", async ({page}) => {
    test.setTimeout(180_000);
    const baseId = `collision-e2e-${Date.now()}`;
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Use the starter"}).click();
    await page.getByLabel("Game id").fill(baseId);
    await page.getByLabel("Game name").fill("Collision E2E");
    await page.getByRole("button", {name: "Create game design"}).click();
    await expect(page.getByRole("button", {name: "Overview", exact: true})).toBeVisible({timeout: 90_000});

    // Start a second design with the same id. The server, not a client-side guess, must name a free
    // sibling; accepting it must save successfully instead of colliding again.
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Use the starter"}).click();
    await page.getByLabel("Game id").fill(baseId);
    await page.getByRole("button", {name: "Create game design"}).click();
    const suggestion = page.getByRole("button", {name: new RegExp(`^Use ${baseId}-\\d+$`)}).first();
    await expect(suggestion).toBeVisible({timeout: 30_000});
    await suggestion.click();
    await page.getByRole("button", {name: "Create game design"}).click();
    await expect(page.getByRole("button", {name: "Overview", exact: true})).toBeVisible({timeout: 90_000});
});

test("an overlong Game id reports a length fix instead of a generic save failure", async ({page}) => {
    test.setTimeout(120_000);
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Use the starter"}).click();
    await page.getByLabel("Game id").fill("a".repeat(300));
    await page.getByLabel("Game name").fill("Long Id E2E");
    const create = page.getByRole("button", {name: /^(Create game design|Checking design…)$/});
    await expect(create).toBeEnabled({timeout: 60_000});
    await create.click();
    await expect(
        page.getByText("That project name or Game id is too long. Use 255 characters or fewer, then try again."),
    ).toBeVisible({timeout: 30_000});
    await expect(page.getByText(/could not be completed\. Try again/i)).toHaveCount(0);
});

test("a Play session can start with preview credits", async ({page}) => {
    test.setTimeout(180_000);
    const id = `credits-e2e-${Date.now()}`;
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Use the starter"}).click();
    await page.getByLabel("Game id").fill(id);
    await page.getByLabel("Game name").fill("Credits E2E");
    await page.getByRole("button", {name: "Create game design"}).click();
    await expect(page.getByRole("button", {name: "Overview", exact: true})).toBeVisible({timeout: 90_000});

    await page.getByRole("button", {name: "Play", exact: true}).click();
    const startingCredits = page.getByRole("textbox", {name: "Starting credits (optional)"});
    await startingCredits.fill("5000");
    await page.getByRole("button", {name: "Start playing"}).click();
    await expect(page.getByText("5000", {exact: true})).toBeVisible({timeout: 30_000});

    await startingCredits.fill("8000");
    await page.getByRole("button", {name: "Reset Play session"}).click();
    await expect(page.getByText("8000", {exact: true})).toBeVisible({timeout: 30_000});
});

test("a bet above the session's credits is blocked with an actionable message, not a generic retry", async ({page}) => {
    test.setTimeout(180_000);
    const id = `credits-short-${Date.now()}`;
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Use the starter"}).click();
    await page.getByLabel("Game id").fill(id);
    await page.getByLabel("Game name").fill("Short Credits E2E");
    await page.getByRole("button", {name: "Create game design"}).click();
    await expect(page.getByRole("button", {name: "Overview", exact: true})).toBeVisible({timeout: 90_000});

    await page.getByRole("button", {name: "Play", exact: true}).click();
    await page.getByRole("textbox", {name: "Starting credits (optional)"}).fill("2");
    await page.getByRole("button", {name: "Start playing"}).click();
    await expect(page.getByRole("button", {name: "Select bet 5"})).toBeVisible({timeout: 30_000});
    await page.getByRole("button", {name: "Select bet 5"}).click();
    const spin = page.getByRole("button", {name: "Spin", exact: true});
    await expect(spin).toBeEnabled();
    await spin.click();

    // The server is the authority on canPlayNextGame(): a balance below the bet is not enough to
    // pre-emptively disable Spin, because custom sessions may still allow a free/bonus round. The
    // blocked response must nevertheless explain the bet/credits fix instead of the old generic
    // "try again" copy (readPlaySpinResult used to turn the "blocked" code into a session error).
    const blocked = page.getByRole("alert").filter({hasText: /blocked by the game/i});
    await expect(blocked).toBeVisible({timeout: 30_000});
    await expect(blocked).toContainText(/Check the selected bet, bet mode and remaining credits/);
    await expect(page.getByText(/couldn't be completed/i)).toHaveCount(0);
    await blocked.getByText("Technical details", {exact: true}).click();
    await expect(blocked).toContainText(/cannot play the next round/i);

    // The refusal belongs to this bet, not the session: a lower available bet must still play.
    await page.getByRole("button", {name: "Select bet 1"}).click();
    await spin.click();
    await expect(page.getByText(/This paid round is complete/).first()).toBeVisible({timeout: 30_000});
});

test("a pending paid round keeps its own bet instead of showing a next-round selection", async ({page}) => {
    test.setTimeout(240_000);
    const source = path.join(process.cwd(), "tests/e2e/fixtures/free-games-scope.json");
    const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-midfeature-bet-e2e-"));
    const projectPath = path.join(fixtureDir, "free-games-scope.json");
    fs.copyFileSync(source, projectPath);
    const fixture = JSON.parse(fs.readFileSync(projectPath, "utf8")) as {info: {id: string; name: string}};
    fixture.info.id = `midfeature-bet-${Date.now()}`;
    fixture.info.name = "Midfeature Bet E2E";
    fs.writeFileSync(projectPath, JSON.stringify(fixture, null, 2));
    try {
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
        await expect(finish).toBeVisible({timeout: 120_000});

        // The paid round was staked at 1. Its free spins are not charged again, so a pending round must
        // not offer (or display) a next-round bet as though the feature were running at that stake.
        await expect(page.getByText("Total bet: 1", {exact: true})).toBeVisible();
        await expect(page.getByRole("button", {name: "Select bet 2", exact: true})).toHaveCount(0);

        await finish.click();
        await expect(page.getByText(/This paid round is complete:/).first()).toBeVisible({timeout: 60_000});
        await expect(page.getByText("Total bet: 1", {exact: true})).toBeVisible();
        const nextBet = page.getByRole("button", {name: "Select bet 2", exact: true});
        await expect(nextBet).toBeVisible();
        await nextBet.click();
        await expect(page.getByText("Total bet: 2", {exact: true})).toBeVisible();
    } finally {
        fs.rmSync(fixtureDir, {recursive: true, force: true});
    }
});

test("symbol artwork can be selected by typing a path", async ({page}) => {
    test.setTimeout(120_000);
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "pokie-artwork-picker-e2e-"));
    const artworkPath = path.join(folder, "symbol.png");
    // 16×16 solid PNG, enough for the real symbol-artwork importer.
    fs.writeFileSync(artworkPath, Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQAQMAAAAlPW0iAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAGUExURTNmmf////ENxh0AAAABYktHRAH/Ai3eAAAAB3RJTUUH6gsdDBo5SJqnoAAAACV0RVh0ZGF0ZTpjcmVhdGUAMjAyNi0xMS0yOVQxMjoyNjo1NyswMDowMODJtCQAAAAldEVYdGRhdGU6bW9kaWZ5ADIwMjYtMTEtMjlUMTI6MjY6NTcrMDA6MDCRlAyYAAAAKHRFWHRkYXRlOnRpbWVzdGFtcAAyMDI2LTExLTI5VDEyOjI2OjU3KzAwOjAwxoEtRwAAAAxJREFUCNdjYCANAAAAMAABx6qFjgAAAABJRU5ErkJggg==",
        "base64",
    ));
    try {
        await page.goto("/#/home/design");
        await page.getByRole("button", {name: "Use the starter"}).click();
        await page.getByRole("tab", {name: /Symbols/}).click();
        await page.getByRole("button", {name: "Select PNG", exact: true}).first().click();
        const dialog = page.getByRole("dialog");
        await expect(dialog.getByRole("textbox", {name: "Path", exact: true})).toBeVisible();
        await dialog.getByRole("textbox", {name: "Path", exact: true}).fill(artworkPath);
        await dialog.getByRole("button", {name: "Use this path", exact: true}).click();
        await expect(page.getByRole("button", {name: "Change", exact: true}).first()).toBeVisible({timeout: 30_000});
    } finally {
        fs.rmSync(folder, {recursive: true, force: true});
    }
});

test("Find winning free games returns a settled feature with a payout", async ({page}) => {
    test.setTimeout(240_000);
    const source = path.join(process.cwd(), "tests/e2e/fixtures/free-games-scope.json");
    const projectPath = path.join(
        fs.mkdtempSync(path.join(os.tmpdir(), "pokie-free-games-win-e2e-")),
        "free-games-scope.json",
    );
    fs.copyFileSync(source, projectPath);
    const fixture = JSON.parse(fs.readFileSync(projectPath, "utf8")) as {
        info: {id: string; name: string};
        mechanics: {freeGames: {maxFreeGames?: number}};
    };
    fixture.info.id = `free-games-win-${Date.now()}`;
    fixture.info.name = "Free Games Win E2E";
    fixture.mechanics.freeGames.maxFreeGames = 15;
    fs.writeFileSync(projectPath, JSON.stringify(fixture, null, 4));

    try {
        await page.goto("/#/home/design");
        await page.getByRole("button", {name: /advanced options/}).click();
        await page.locator("input:visible").first().fill(projectPath);
        await page.getByRole("button", {name: "Load", exact: true}).first().click();
        // Loading a path can ask to replace the current draft before the editor changes. That
        // confirmation is unrelated to the later workspace-open guard below; consume it first.
        await page.waitForTimeout(300);
        const loadConfirm = page.getByRole("button", {name: "Confirm", exact: true});
        if (await loadConfirm.isVisible().catch(() => false)) await loadConfirm.click();
        const save = page.getByRole("button", {name: /^(Create game design|Save to source file)$/});
        await expect(save).toBeEnabled({timeout: 60_000});
        await save.click();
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
        await page.getByRole("button", {name: "Find winning free games"}).click();
        await expect(page.getByText(/This paid round is complete:/).first()).toBeVisible({timeout: 90_000});
        await expect(page.getByText(/Found winning free games/i).first()).toBeVisible();
        await expect(page.getByText(/final win [1-9]/i).first()).toBeVisible();
    } finally {
        fs.rmSync(path.dirname(projectPath), {recursive: true, force: true});
    }
});

test("Finish whole round records every screen and inspects the paid trigger", async ({page}) => {
    test.setTimeout(360_000);
    const source = path.join(process.cwd(), "tests/e2e/fixtures/free-games-scope.json");
    const projectPath = path.join(
        fs.mkdtempSync(path.join(os.tmpdir(), "pokie-oneclick-replay-e2e-")),
        "free-games-scope.json",
    );
    fs.copyFileSync(source, projectPath);
    const fixture = JSON.parse(fs.readFileSync(projectPath, "utf8")) as {
        info: {id: string; name: string};
        mechanics: {freeGames: {maxFreeGames?: number}};
    };
    fixture.info.id = `oneclick-replay-${Date.now()}`;
    fixture.info.name = "One-click Replay E2E";
    fixture.mechanics.freeGames.maxFreeGames = 15;
    fs.writeFileSync(projectPath, JSON.stringify(fixture, null, 4));

    try {
        await page.goto("/#/home/design");
        await page.getByRole("button", {name: /advanced options/}).click();
        await page.locator("input:visible").first().fill(projectPath);
        await page.getByRole("button", {name: "Load", exact: true}).first().click();
        // Loading a path can ask to replace the current draft before the editor changes. That
        // confirmation is unrelated to the later workspace-open guard below; consume it first.
        await page.waitForTimeout(300);
        const loadConfirm = page.getByRole("button", {name: "Confirm", exact: true});
        if (await loadConfirm.isVisible().catch(() => false)) await loadConfirm.click();
        const save = page.getByRole("button", {name: /^(Create game design|Save to source file)$/});
        await expect(save).toBeEnabled({timeout: 60_000});
        await save.click();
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
        const finish = page.getByRole("button", {name: "Finish whole round", exact: true});
        await expect(finish).toBeVisible({timeout: 60_000});
        await finish.click();
        await expect(page.getByText(/This paid round is complete:/).first()).toBeVisible({timeout: 60_000});

        await page.getByRole("button", {name: "Replay", exact: true}).click();
        await page.getByText("Played rounds", {exact: true}).click();
        const multiSpinHeader = page.locator('[data-pokie-paid-round-spins]:not([data-pokie-paid-round-spins="1"])').first();
        await expect(multiSpinHeader).toBeVisible({timeout: 30_000});
        const roundId = await multiSpinHeader.getAttribute("data-pokie-paid-round-id");
        const recordedSpins = Number(await multiSpinHeader.getAttribute("data-pokie-paid-round-spins"));
        expect(roundId).toBeTruthy();
        expect(recordedSpins).toBeGreaterThan(1);

        // The default view hides free-game steps, but the paid trigger must still be the one visible
        // row (and Open spin inspector must select it, not the final free spin).
        await expect(page.locator(`[data-pokie-recorded-spin-round-id="${roundId}"]`)).toHaveCount(1);
        await expect(page.locator(`[data-pokie-recorded-spin-round-id="${roundId}"][data-pokie-recorded-spin-stake="1"]`)).toHaveCount(1);
        await multiSpinHeader.getByRole("button", {name: "Open spin inspector"}).click();
        await expect(page.locator('[aria-current="true"]')).toHaveAttribute("data-pokie-recorded-spin-stake", "1");

        // Showing feature steps must reveal every recorded screen, not just the final one.
        await page.getByRole("checkbox", {name: "Show free-game steps"}).check();
        await expect(page.locator(`[data-pokie-recorded-spin-round-id="${roundId}"]`)).toHaveCount(recordedSpins);
        await expect(page.locator(`[data-pokie-recorded-spin-round-id="${roundId}"][data-pokie-recorded-spin-stake="0"]`)).toHaveCount(recordedSpins - 1);
    } finally {
        fs.rmSync(path.dirname(projectPath), {recursive: true, force: true});
    }
});
