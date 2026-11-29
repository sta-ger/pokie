import {expect, test} from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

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

test("an exact table is reused across tabs and can suggest optimization candidates", async ({page}) => {
    test.setTimeout(240_000);
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Use the starter"}).click();
    await page.getByLabel("Game id").fill("polish-cache-e2e");
    await page.getByLabel("Game name").fill("Polish Cache E2E");
    await page.getByRole("button", {name: "Calculate exact math"}).click();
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
    await page.getByLabel("Game name", {exact: true}).fill("Recovered Producer Draft");
    await expect(page.getByLabel("Game name", {exact: true})).toHaveValue("Recovered Producer Draft");
    await page.waitForTimeout(1000);
    await page.reload();
    const notice = page.locator('[data-pokie-draft-recovery="true"]');
    await expect(notice).toBeVisible();
    await expect(notice).toBeInViewport();
    await expect(notice).toContainText("unsaved Design Game draft");
    await notice.getByRole("button", {name: "Restore"}).click();
    await expect(page.getByLabel("Game name", {exact: true})).toHaveValue("Recovered Producer Draft");
});

test("ordinary bets are distinguished from optional bet modes", async ({page}) => {
    await page.goto("/#/home/design");
    await page.getByRole("button", {name: "Use the starter"}).click();
    await page.getByRole("tab", {name: /Bets/}).click();
    await expect(page.getByText(/These are the ordinary bet levels/)).toBeVisible();
    await expect(page.getByText(/No separate bet modes are configured/)).toBeVisible();
});

test("an authored max-win cap is saved and used by exact math", async ({page}) => {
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
    await page.getByRole("button", {name: "Compute exact outcome table"}).click();
    await expect(page.getByText("At a glance", {exact: true})).toBeVisible({timeout: 180_000});
    await expect(page.locator('[data-pokie-exact-paid-column="true"]')).toContainText("Max win (× bet)");
    await expect(page.locator('[data-pokie-exact-paid-column="true"]')).toContainText("10.0000");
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
