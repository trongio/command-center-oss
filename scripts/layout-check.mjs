#!/usr/bin/env node
// Checks that the home screen keeps one order of regions at every desktop width, that widths
// change smoothly between them, and that nothing floats over the main chat's terminal.
// Playwright is not a dependency of this repo: point PLAYWRIGHT_DIR at a folder that has it.
//   COMMAND_CENTER_DIR=~/.cache/command-center-demo COMMAND_CENTER_DEMO=1 bun src/server.ts
//   PLAYWRIGHT_DIR=/path/with/node_modules node scripts/layout-check.mjs "http://127.0.0.1:8430/?token=..." [shots-dir]
import { createRequire } from "node:module";
import { join } from "node:path";

const [url, shots] = process.argv.slice(2);
if (!url) throw new Error("usage: layout-check.mjs <url with token> [shots-dir]");
const { chromium } = createRequire(join(process.env.PLAYWRIGHT_DIR ?? process.cwd(), "x.js"))("playwright");

const WIDTHS = [1024, 1280, 1440, 1600, 1715, 1800, 1920, 2200, 2560, 3000, 3440];
const REGIONS = ["nav", "chat", "section", "status", "needs", "projects", "side", "usage", "nextup"];
const failures = [];
const fail = (msg) => (failures.push(msg), console.log("FAIL", msg));

/** Bounding boxes of the regions, by name. A `display: contents` wrapper is measured by its first child. */
const measure = (page) =>
  page.evaluate((names) => {
    const out = {};
    for (const n of names) {
      let el = document.querySelector(`[data-region="${n}"]`);
      if (el && getComputedStyle(el).display === "contents") el = el.firstElementChild;
      if (!el) continue;
      const r = el.getBoundingClientRect();
      // Page coordinates inside the scrolling column, so a folded column still compares by position.
      out[n] = { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width) };
    }
    out.overflowX = document.documentElement.scrollWidth > innerWidth;
    return out;
  }, REGIONS);

function checkOrder(w, b) {
  for (const n of REGIONS) if (!b[n]) fail(`${w}: region "${n}" is missing`);
  if (failures.length) return;
  const leftOf = (a, c) => b[a].right <= b[c].left + 1 || fail(`${w}: ${a} is not left of ${c}`);
  const above = (a, c) => b[a].bottom <= b[c].top + 1 || fail(`${w}: ${a} is not above ${c}`);
  if (b.overflowX) fail(`${w}: the page scrolls sideways`);
  leftOf("nav", "chat");
  leftOf("chat", "section");
  leftOf("chat", "status");
  leftOf("chat", "needs");
  leftOf("chat", "projects");
  leftOf("chat", "side");
  above("status", "needs");
  above("needs", "projects");
  // The side column is right of the section, or folded under it; never left of it or above it.
  const beside = b.section.right <= b.side.left + 1;
  const under = b.section.bottom <= b.side.top + 1 && Math.abs(b.section.left - b.side.left) <= 1;
  if (!beside && !under) fail(`${w}: the side column is neither right of the section nor under it`);
  // Usage comes before next up: left of it, or above it.
  if (!(b.usage.right <= b.nextup.left + 1 || b.usage.bottom <= b.nextup.top + 1)) fail(`${w}: usage does not come before next up`);
  if (b.chat.width < 340) fail(`${w}: the main chat is only ${b.chat.width}px wide`);
  if (b.section.width < 340) fail(`${w}: the section is only ${b.section.width}px wide`);
  return beside ? "beside" : "under";
}

const browser = await chromium.launch();
try {
  for (const theme of ["dark", "light"]) {
    const ctx = await browser.newContext({ viewport: { width: 1715, height: 1405 }, colorScheme: theme });
    const page = await ctx.newPage();
    await page.goto(url);
    await page.waitForSelector('[data-region="projects"]');
    for (const w of WIDTHS) {
      await page.setViewportSize({ width: w, height: w === 1715 ? 1405 : Math.min(1440, Math.round(w * 0.6)) });
      await page.waitForTimeout(350);
      const b = await measure(page);
      const fold = checkOrder(`${w} ${theme}`, b);
      console.log(`${theme} ${w}: nav ${b.nav?.width} | chat ${b.chat?.width} | section ${b.section?.width} | side ${b.side?.width} (${fold})`);
      if (shots) await page.screenshot({ path: join(shots, `home-${w}-${theme}.png`) });
    }

    if (theme === "dark") {
      // Nothing may sit on top of the terminal's screen: the starters have a row of their own.
      await page.setViewportSize({ width: 1715, height: 1405 });
      await page.waitForTimeout(400);
      const over = await page.evaluate(() => {
        const chat = document.querySelector('[data-region="chat"]');
        const screen = chat?.querySelector(".xterm")?.getBoundingClientRect();
        if (!chat || !screen) return ["no terminal in the main chat"];
        const bad = [];
        for (const el of chat.querySelectorAll("button, [role=group], [role=status]")) {
          if (el.closest(".xterm")) continue;
          const r = el.getBoundingClientRect();
          if (!r.width || !r.height) continue;
          if (r.left < screen.right - 1 && r.right > screen.left + 1 && r.top < screen.bottom - 1 && r.bottom > screen.top + 1) bad.push((el.getAttribute("aria-label") || el.textContent || el.tagName).trim().slice(0, 60));
        }
        return bad;
      });
      for (const o of over) fail(`over the terminal: ${o}`);
      console.log(`overlays on the main chat's terminal: ${over.length}`);

      // Smoothness: one pixel of window never moves an edge by more than a pixel, except at the one fold.
      let prev = null, folds = 0;
      for (let w = 1024; w <= 3440; w += 4) {
        await page.setViewportSize({ width: w, height: 900 });
        const b = await measure(page);
        const beside = b.section.right <= b.side.left + 1;
        if (prev) {
          const step = w - prev.w;
          for (const [name, v, pv] of [["nav width", b.nav.width, prev.b.nav.width], ["chat left", b.chat.left, prev.b.chat.left], ["chat width", b.chat.width, prev.b.chat.width], ["section left", b.section.left, prev.b.section.left]])
            if (Math.abs(v - pv) > step + 1) fail(`${prev.w} to ${w}: ${name} jumps from ${pv} to ${v}`);
          if (beside !== prev.beside) folds++;
          else if (Math.abs(b.section.width - prev.b.section.width) > step + 1) fail(`${prev.w} to ${w}: section width jumps from ${prev.b.section.width} to ${b.section.width}`);
          if (prev.beside && !beside) fail(`${prev.w} to ${w}: the side column folds away as the window grows`);
        }
        prev = { w, b, beside };
      }
      if (folds > 1) fail(`the side column folds ${folds} times between 1024 and 3440`);
      console.log(`sweep 1024 to 3440 in 4px steps: ${folds} fold`);

      // A dragged width is remembered across a reload.
      await page.setViewportSize({ width: 1715, height: 1405 });
      await page.waitForTimeout(200);
      const sep = await page.locator('main [role="separator"]').boundingBox();
      await page.mouse.move(sep.x + sep.width / 2, sep.y + sep.height / 2);
      await page.mouse.down();
      await page.mouse.move(sep.x + sep.width / 2 - 150, sep.y + sep.height / 2, { steps: 5 });
      await page.mouse.up();
      const dragged = (await measure(page)).chat.width;
      await page.reload();
      await page.waitForSelector('[data-region="projects"]');
      await page.waitForTimeout(300);
      const after = (await measure(page)).chat.width;
      if (Math.abs(dragged - after) > 2) fail(`a dragged chat width is not remembered: ${dragged} then ${after}`);
      checkOrder("1715 after a drag", await measure(page));
      console.log(`drag: chat ${dragged}px, after reload ${after}px`);
    }
    await ctx.close();
  }
} finally {
  await browser.close();
}
if (failures.length) (console.log(`\n${failures.length} failure(s)`), process.exit(1));
console.log("\nlayout order holds at every width");
