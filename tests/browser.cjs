const { chromium } = require("playwright");
const assert = require("node:assert/strict");
(async () => {
  const b = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || undefined,
    headless: true,
  });
  try {
    const errors = [];
    require("node:fs").mkdirSync(".tools", { recursive: true });
    for (const width of [1440, 390]) {
      const p = await b.newPage({
        viewport: { width, height: width === 1440 ? 1000 : 844 },
      });
      p.on("pageerror", (e) => {
        errors.push(e.message);
        console.log(e.message);
      });
      p.on("console", (e) => {
        if (e.type() === "error") console.log(e.text().slice(0, 200));
      });
      p.setDefaultTimeout(4000);
      await p.goto(process.env.APP_URL || "http://127.0.0.1:18742");
      const btn = (name) => p.getByRole("button", { name, exact: true });
      const shot = async (label) => {
        await p.waitForTimeout(330);
        await p.screenshot({ path: ".tools/" + label + width + ".png" });
        assert(
          await p.evaluate(() => document.body.scrollWidth <= innerWidth),
          "layout overflow " + label,
        );
      };
      await btn("Open demo").click();
      await p.locator("canvas").first().waitFor();
      await shot("home");
      const sleep = p.locator(".trend").first();
      assert.equal(await sleep.locator(".barKey").count(), 1);
      const battery = p.locator(".trend").filter({ hasText: "Daily range" });
      assert.equal(await battery.locator(".barKey").count(), 1);
      const mean = sleep.locator(".score .periodMean");
      const yearly = await mean.innerText();
      assert.match(yearly, /^\d+\.\d$/);
      const current = await sleep.locator(".reading").innerText();
      assert.match(current, /86 \/ 100/);
      await sleep.locator(".graph").press("ArrowLeft");
      assert.notEqual(await sleep.locator(".reading").innerText(), current);
      assert.equal(await mean.innerText(), yearly);
      await sleep.locator(".graph").press("Escape");
      assert.equal(await sleep.locator(".reading").innerText(), current);
      const weekly = p
        .locator(".trend")
        .filter({ hasText: "Weekly intensity minutes" });
      await weekly.locator("canvas").waitFor();
      await weekly.scrollIntoViewIfNeeded();
      assert.match(
        await weekly.locator(".periodMean").innerText(),
        /^\d+\.\d$/,
      );
      await weekly.locator(".graph").hover();
      await shot("weekly");
      const currentWeek = await weekly.locator(".reading").innerText();
      await weekly.locator(".graph").press("ArrowLeft");
      assert.notEqual(
        await weekly.locator(".reading").innerText(),
        currentWeek,
      );
      await weekly.locator(".graph").press("Escape");
      const range = p.locator(".range");
      const year = Number((await range.innerText()).slice(-4));
      await btn("YTD").click();
      assert.ok((await range.innerText()).startsWith("Jan 1, " + year));
      await range.click();
      await shot("dates");
      assert.equal(
        await btn(year + " YTD").getAttribute("aria-pressed"),
        "true",
      );
      const prior = String(year - 1);
      const loaded = p.waitForResponse((r) =>
        r.url().includes("end=" + prior + "-12-31"),
      );
      await btn(prior).click();
      const readings = await (await loaded).json();
      assert.equal(
        await range.innerText(),
        "Jan 1, " + prior + " – Dec 31, " + prior,
      );
      const scores = Object.entries(readings)
        .filter(
          ([date, row]) =>
            date.startsWith(prior) && typeof row.sleep === "number",
        )
        .map(([, row]) => row.sleep);
      const expected = (
        scores.reduce((a, b) => a + b, 0) / scores.length
      ).toFixed(1);
      await mean.filter({ hasText: expected }).waitFor();
      assert.equal(await mean.innerText(), expected);
      await btn("Next year").click();
      assert.ok(await btn("Next year").isDisabled());
      assert.equal(await btn("YTD").getAttribute("aria-pressed"), "true");
      await btn("Previous year").click();
      assert.equal(
        await range.innerText(),
        "Jan 1, " + prior + " – Dec 31, " + prior,
      );
      await btn("1Y").click();
      await sleep.locator(".periodMean").filter({ hasText: yearly }).waitFor();
      const columnPicker = p.getByLabel("Chart columns");
      if (width >= 1200) {
        const grid = p.locator(".grid").first();
        const columnCount = () =>
          grid.evaluate(
            (el) => getComputedStyle(el).gridTemplateColumns.split(" ").length,
          );
        assert.equal(await columnCount(), 2);
        await columnPicker.selectOption("3");
        assert.equal(await columnCount(), 3);
        await columnPicker.selectOption("1");
        await p.reload();
        await p.locator("canvas").first().waitFor();
        assert.equal(await columnCount(), 1);
        await columnPicker.selectOption("2");
      } else assert.equal(await columnPicker.isVisible(), false);
      await sleep.getByRole("button", { name: "Daily", exact: true }).click();
      assert.equal(
        await sleep.locator("button[aria-pressed=false]").count(),
        1,
      );
      await sleep.getByRole("button", { name: "Daily", exact: true }).click();
      assert.match(
        await p.locator(".trend").first().innerText(),
        /7d avg\s*[0-9]/,
      );
      await btn("All").click();
      await btn("1Y").click();
      await p.locator(".graph").first().click();
      await btn("Compare").click();
      await p.locator(".wide .graph").first().click();
      assert.equal(await p.locator(".cross").count(), 3);
      await shot("compare");
      await btn("Metrics").click();
      await btn("Training status").click();
      await btn("Show 4 charts").click();
      await btn("Moving average for Heart rate variability").click();
      await btn("14d").click();
      await btn("7d average").click();
      await btn("30d").click();
      assert.match(await p.locator(".trend").nth(1).innerText(), /14d avg/);
      await btn("3M").click();
      await p.waitForTimeout(480);
      await p.reload();
      await btn("30d average").waitFor();
      await btn("Calendar").click();
      await p.locator(".chip").first().waitFor();
      await p.locator(".day:not(.outside):has(.chip)").first().click();
      await p.locator(".summary").first().waitFor();
      await shot("cal");
      await btn("Previous month").click();
      await btn("Today").click();
      await btn("Overview").click();
      await btn("Expand Sleep score").click();
      await p
        .getByRole("dialog")
        .getByRole("button", { name: "Close dialog" })
        .click();
      // Simulate infrequent tests, including a gap longer than the rolling window.
      await p.route("**/api/readings?*", async (route) => {
        const end = new URL(route.request().url()).searchParams.get("end");
        const day = (offset) =>
          new Date(Date.parse(end) - offset * 86400000)
            .toISOString()
            .slice(0, 10);
        await route.fulfill({
          json: {
            [day(300)]: { vo2: 42, cycleVo2: 44 },
            [day(120)]: { vo2: 48, cycleVo2: 47 },
            [day(0)]: { vo2: 45, cycleVo2: 41 },
          },
        });
      });
      await p.reload();
      const vo2 = p.locator(".trend").filter({ hasText: "Running VO₂ max" });
      await vo2.locator("canvas").waitFor();
      await vo2.scrollIntoViewIfNeeded();
      assert.equal(await vo2.locator(".periodMean").innerText(), "45.0");
      await vo2.locator(".graph").press("ArrowLeft");
      assert.match(await vo2.locator(".reading").innerText(), /—/);
      await vo2.locator(".graph").press("Escape");
      await shot("sparse");
      await btn("Account and sync settings").click();
      await btn("Sign out").click();
      await btn("Open demo").waitFor();
      await p.close();
      console.log("Passed", width);
      // Demo preferences belong to the single account, including across devices.
      const api = await b.newContext();
      const headers = { "X-GS-Request": "1" };
      const base = process.env.APP_URL || "http://127.0.0.1:18742";
      await api.request.post(base + "/api/login", {
        headers,
        data: { username: "demo", password: "demo" },
      });
      await api.request.put(base + "/api/preferences", {
        headers,
        data: { period: 7, overrides: {}, compare: ["sleep", "hrv", "acute"] },
      });
      await api.close();
    }
    assert.deepEqual(errors, []);
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
