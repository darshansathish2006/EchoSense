/**
 * End-to-end smoke coverage.
 *
 * One test per screen, each asserting three things: it rendered something only
 * that screen renders, the API calls behind it succeeded, and the browser
 * console stayed clean. That last assertion is the point of the suite — the
 * static checks already prove the code compiles.
 */

import { expect, test } from "@playwright/test";
import {
  CLINICIAN_EMAIL,
  DEMO_PASSWORD,
  PATIENT_EMAIL,
  attachConsoleGuard,
  currentTheme,
  login,
  navigateTo,
} from "./helpers";

/* ========================================================= authentication === */
test.describe("authentication", () => {
  test("login page renders and the API is reachable", async ({ page }, testInfo) => {
    const guard = attachConsoleGuard(page, testInfo);
    await page.goto("/");

    await expect(page.getByRole("heading", { name: /take control of your tinnitus/i })).toBeVisible();
    await expect(page.locator(".brand__mark")).toBeVisible();
    await expect(page.getByLabel(/email/i)).toBeVisible();
    guard.assertClean();
  });

  test("bad credentials show an error rather than a blank screen", async ({ page }, testInfo) => {
    const guard = attachConsoleGuard(page, testInfo);
    await page.goto("/");
    const form = page.locator("form");
    await form.getByLabel(/email/i).fill("nobody@example.com");
    await form.getByLabel(/password/i).fill("wrong-password");
    await form.getByRole("button", { name: /^sign in$/i }).click();

    await expect(page.getByText(/incorrect email or password/i)).toBeVisible();
    // A 401 here is the expected outcome, not a defect, so the guard is scoped
    // to script errors only — assertClean() would otherwise flag the login POST.
    expect(guard.errors.filter((e) => e.startsWith("[pageerror]"))).toEqual([]);
  });

  test("registration form opens with its extra fields", async ({ page }, testInfo) => {
    const guard = attachConsoleGuard(page, testInfo);
    await page.goto("/");
    await page.locator(".btn-group").getByRole("button", { name: /create account/i }).click();

    const form = page.locator("form");
    await expect(form.getByLabel(/full name/i)).toBeVisible();
    await expect(form.getByLabel(/account type/i)).toBeVisible();
    await expect(form.getByRole("button", { name: /create account/i })).toBeVisible();
    guard.assertClean();
  });

  test("a patient can sign in and sign out", async ({ page }, testInfo) => {
    const guard = attachConsoleGuard(page, testInfo);
    await login(page, PATIENT_EMAIL);

    await expect(page.locator(".rail__nav")).toContainText("Therapy");
    await page.getByRole("button", { name: /sign out/i }).click();
    await expect(page.getByRole("button", { name: /^sign in$/i })).toBeVisible();
    guard.assertClean();
  });
});

/* ================================================================ patient === */
test.describe("patient screens", () => {
  test.beforeEach(async ({ page }) => {
    await login(page, PATIENT_EMAIL);
  });

  test("overview renders the dashboard", async ({ page }, testInfo) => {
    const guard = attachConsoleGuard(page, testInfo);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator(".panel").first()).toBeVisible();
    guard.assertClean();
  });

  test("therapy renders the programme and its blocks", async ({ page }, testInfo) => {
    const guard = attachConsoleGuard(page, testInfo);
    await navigateTo(page, "Therapy", "/therapy");

    await expect(page.getByRole("heading", { name: /your programme/i })).toBeVisible();
    await expect(page.getByText(/28-day adherence/i)).toBeVisible();
    // The programme must actually list playable blocks — the original complaint
    // was that this screen showed nothing.
    await expect(page.getByRole("button", { name: /^start$/i }).first()).toBeVisible();
    guard.assertClean();
  });

  test("therapy pre-session panel opens without starting audio", async ({ page }, testInfo) => {
    const guard = attachConsoleGuard(page, testInfo);
    await navigateTo(page, "Therapy", "/therapy");
    await page.getByRole("button", { name: /^start$/i }).first().click();

    await expect(page.getByText(/how loud is your tinnitus right now/i)).toBeVisible();
    await expect(page.getByRole("button", { name: /start ·/i })).toBeVisible();
    await page.getByRole("button", { name: /^cancel$/i }).click();
    guard.assertClean();
  });

  test("results opens on the plain-language summary", async ({ page }, testInfo) => {
    const guard = attachConsoleGuard(page, testInfo);
    await navigateTo(page, "Results", "/results");

    await expect(page.getByText(/your results in plain language/i)).toBeVisible();
    await expect(page.getByText(/overall hearing/i)).toBeVisible();
    await expect(page.getByText(/tinnitus severity/i)).toBeVisible();
    await expect(page.getByRole("heading", { name: /key findings/i })).toBeVisible();
    await expect(page.getByRole("heading", { name: /risk indicators/i })).toBeVisible();
    await expect(page.getByRole("heading", { name: /what happens next/i })).toBeVisible();
    guard.assertClean();
  });

  test("the full clinical report is collapsed for patients and expands", async ({ page }, testInfo) => {
    const guard = attachConsoleGuard(page, testInfo);
    await navigateTo(page, "Results", "/results");

    const toggle = page.getByRole("button", { name: /view full clinical report/i });
    await expect(toggle).toBeVisible();
    await expect(page.locator("#full-clinical-report")).toHaveCount(0);

    await toggle.click();
    await expect(page.locator("#full-clinical-report")).toBeVisible();
    await expect(page.getByRole("heading", { name: /^audiometry$/i })).toBeVisible();
    await expect(page.getByRole("heading", { name: /validated instruments/i })).toBeVisible();
    guard.assertClean();
  });

  test("diary renders and the CSV export downloads", async ({ page }, testInfo) => {
    const guard = attachConsoleGuard(page, testInfo);
    await navigateTo(page, "Diary", "/diary");
    await expect(page.getByRole("heading", { name: /your diary/i })).toBeVisible();

    // The export used to 401 silently: a plain <a href> carries no auth header.
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: /download csv/i }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^echosense-diary-.+-\d{4}-\d{2}-\d{2}\.csv$/);
    guard.assertClean();
  });

  test("support renders the conversation and the crisis rail", async ({ page }, testInfo) => {
    const guard = attachConsoleGuard(page, testInfo);
    await navigateTo(page, "Support", "/support");

    await expect(page.getByRole("heading", { name: /counselling assistant/i })).toBeVisible();
    await expect(page.getByText(/if you need someone now/i)).toBeVisible();
    // Crisis numbers must be reachable without opening anything.
    await expect(page.locator("a.crisis-line__num").first()).toBeVisible();
    await expect(page.locator(".topic").first()).toBeVisible();
    guard.assertClean();
  });

  test("assessment starts and shows the intake step", async ({ page }, testInfo) => {
    const guard = attachConsoleGuard(page, testInfo);
    await navigateTo(page, "Assessment", "/assessment");

    await expect(page.locator(".steprail")).toBeVisible();
    await expect(page.getByText(/about you/i).first()).toBeVisible();
    guard.assertClean();
  });

  test("the 3D ear model page mounts without a WebGL error", async ({ page }, testInfo) => {
    const guard = attachConsoleGuard(page, testInfo);
    await navigateTo(page, "Your ear", "/learn");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    guard.assertClean();
  });

  test("guide renders both audiences", async ({ page }, testInfo) => {
    const guard = attachConsoleGuard(page, testInfo);
    await navigateTo(page, "Guide", "/guide");

    await expect(page.getByRole("heading", { name: /the guide/i })).toBeVisible();
    await expect(page.getByText(/how it affects you/i).first()).toBeVisible();
    await page.getByRole("button", { name: /for clinicians/i }).click();
    await expect(page.getByRole("heading", { name: /red-flag screening/i })).toBeVisible();
    guard.assertClean();
  });

  test("an unknown route renders the not-found panel, not a blank page", async ({ page }, testInfo) => {
    const guard = attachConsoleGuard(page, testInfo);
    await page.goto("/does-not-exist");
    await expect(page.getByRole("heading", { name: /not found/i })).toBeVisible();
    guard.assertClean();
  });
});

/* ============================================================== clinician === */
test.describe("clinician screens", () => {
  test.beforeEach(async ({ page }) => {
    await login(page, CLINICIAN_EMAIL);
  });

  test("caseload renders and the research extract downloads", async ({ page }, testInfo) => {
    const guard = attachConsoleGuard(page, testInfo);
    await expect(page).toHaveURL(/\/clinic$/);
    await expect(page.locator(".table").first()).toBeVisible();

    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: /research extract/i }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^echosense-research-extract-\d{4}-\d{2}-\d{2}\.csv$/);
    guard.assertClean();
  });

  test("opening a patient exposes their screens in the rail", async ({ page }, testInfo) => {
    const guard = attachConsoleGuard(page, testInfo);
    await page.locator(".table tbody tr").first().click();
    await expect(page).toHaveURL(/\/clinic\/patient\/\d+$/);

    // The routes existed before but nothing linked to them, so /therapy silently
    // redirected back to the caseload.
    await expect(page.locator(".rail__group")).toBeVisible();
    await page.locator(".rail__nav").getByRole("link", { name: "Therapy", exact: true }).click();
    await expect(page).toHaveURL(/\/therapy$/);
    await expect(page.getByRole("heading", { name: /your programme/i })).toBeVisible();
    guard.assertClean();
  });

  test("model card renders", async ({ page }, testInfo) => {
    const guard = attachConsoleGuard(page, testInfo);
    await navigateTo(page, "Model card", "/model");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    guard.assertClean();
  });

  test("results opens expanded for a clinician", async ({ page }, testInfo) => {
    const guard = attachConsoleGuard(page, testInfo);
    await page.locator(".table tbody tr").first().click();
    await page.locator(".rail__nav").getByRole("link", { name: "Results", exact: true }).click();

    await expect(page.locator("#full-clinical-report")).toBeVisible();
    await expect(page.getByRole("button", { name: /hide full clinical report/i })).toBeVisible();
    guard.assertClean();
  });
});

/* ================================================================== theme === */
test.describe("theming", () => {
  test("the toggle switches themes and the rail stays readable", async ({ page }, testInfo) => {
    const guard = attachConsoleGuard(page, testInfo);
    await login(page, PATIENT_EMAIL);

    const before = await currentTheme(page);
    await page.getByRole("button", { name: /switch to (dark|light) mode/i }).click();
    const after = await currentTheme(page);
    expect(after).not.toBe(before);

    // The dark-mode regression that made this suite necessary: the rail is
    // filled with --ink, which inverts to bone, while its links were hardcoded
    // white. Assert the two actually differ in the rendered output.
    const contrastOk = await page.evaluate(() => {
      const link = document.querySelector(".rail__link");
      const rail = document.querySelector(".rail");
      if (!link || !rail) return false;
      const parse = (c: string) => (c.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
      const lum = (rgb: number[]) => {
        const [r, g, b] = rgb.map((v) => {
          const s = v / 255;
          return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const a = lum(parse(getComputedStyle(link).color));
      const b = lum(parse(getComputedStyle(rail).backgroundColor));
      const [hi, lo] = a > b ? [a, b] : [b, a];
      return (hi + 0.05) / (lo + 0.05) >= 4.5;
    });
    expect(contrastOk, "rail link text must clear 4.5:1 against the rail").toBe(true);

    await page.reload();
    expect(await currentTheme(page)).toBe(after);
    guard.assertClean();
  });

  test("every patient screen renders in dark mode without console errors", async ({ page }, testInfo) => {
    const guard = attachConsoleGuard(page, testInfo);
    await login(page, PATIENT_EMAIL);
    await page.getByRole("button", { name: /switch to dark mode/i }).click();

    for (const [label, path] of [
      ["Assessment", "/assessment"],
      ["Therapy", "/therapy"],
      ["Diary", "/diary"],
      ["Support", "/support"],
      ["Results", "/results"],
      ["Guide", "/guide"],
    ] as const) {
      await navigateTo(page, label, path);
      await expect(page.locator("main .panel, main .statuscard, main .steprail").first()).toBeVisible();
    }
    guard.assertClean();
  });
});
