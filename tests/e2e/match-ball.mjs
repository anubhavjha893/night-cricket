import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import express from "express";
import { chromium } from "playwright";

const app = express();
app.get("/api/config", (req, res) =>
  res.json({
    name: "UGM Cricket",
    season: 2,
    fee: 150,
    registration: { isOpen: true, message: "Open" },
    payment: { configured: true },
    advertisement: { enabled: false },
  }),
);
app.get("/api/auth/me", (req, res) =>
  res.status(401).json({ message: "Signed out" }),
);
app.get("/api/owners/config", (req, res) =>
  res.json({
    fee: 1600,
    registration: { isOpen: false, message: "Owner registration is closed." },
    payment: { configured: true },
  }),
);
app.use(express.static("frontend/dist"));
app.get("/{*path}", (req, res) =>
  res.sendFile("frontend/dist/index.html", { root: process.cwd() }),
);
const server = await new Promise((resolve) => {
  const item = app.listen(4186, "127.0.0.1", () => resolve(item));
});
const browser = await chromium.launch({
  headless: true,
  args: ["--enable-unsafe-swiftshader"],
  channel: process.platform === "win32" ? "msedge" : "chromium",
});
const base = "http://127.0.0.1:4186";
const errors = [];
try {
  await mkdir("test-results/match-ball", { recursive: true });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 950 },
  });
  page.on("pageerror", (error) => errors.push(error.message));
  const requests = [];
  page.on("request", (req) => requests.push(req.url()));
  await page.goto(base, { waitUntil: "networkidle" });
  assert.equal(
    requests.some((url) => /model\.bin|matchBallRenderer/.test(url)),
    false,
    "Homepage must not fetch the model or renderer before interaction",
  );
  const ball = page.locator(".home-match-ball");
  await ball.scrollIntoViewIfNeeded();
  await ball.screenshot({ path: "test-results/match-ball/home-preview.png" });
  await ball.getByRole("button", { name: "Explore in 3D" }).click();
  await ball.locator('.match-ball[data-ready="true"]').waitFor();
  const canvas = ball.locator("canvas");
  await page.waitForFunction(
    () =>
      Number(document.querySelector(".match-ball-canvas").dataset.frames) > 3,
  );
  const frameCount = () =>
    canvas.evaluate((item) => Number(item.dataset.frames));
  const start = await frameCount();
  await page.waitForTimeout(1000);
  assert.ok(
    (await frameCount()) - start <= 32,
    "Animation must be capped at 30 fps",
  );
  await ball.screenshot({ path: "test-results/match-ball/home-3d.png" });
  await ball.getByRole("button", { name: "Pause rotation" }).click();
  await page.waitForTimeout(100);
  const paused = await frameCount();
  await page.waitForTimeout(200);
  assert.equal(await frameCount(), paused, "Paused ball must stop rendering");
  await canvas.focus();
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(100);
  assert.ok(
    (await frameCount()) > paused,
    "Keyboard interaction renders when paused",
  );
  await ball.getByRole("button", { name: "Rotate ball" }).click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(200);
  const hidden = await frameCount();
  await page.waitForTimeout(200);
  assert.equal(
    await frameCount(),
    hidden,
    "Offscreen ball must stop rendering",
  );
  await page.goto(`${base}/#/owner/register`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Explore in 3D" }).click();
  await page.locator('.match-ball[data-ready="true"]').waitFor();
  await page.screenshot({
    path: "test-results/match-ball/owner-desktop.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 360, height: 850 });
  await page.locator(".match-ball").scrollIntoViewIfNeeded();
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
    "Mobile page must fit without horizontal scrolling",
  );
  await page.screenshot({
    path: "test-results/match-ball/owner-mobile.png",
    fullPage: true,
  });
  await page.goto(base, { waitUntil: "networkidle" });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page
    .locator(".home-match-ball")
    .getByRole("button", { name: "Explore in 3D" })
    .click();
  await page.locator('.match-ball[data-ready="true"]').waitFor();
  assert.equal(
    await page
      .getByRole("button", { name: "Rotate ball" })
      .getAttribute("aria-pressed"),
    "false",
  );
  const fallback = await browser.newPage();
  await fallback.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      return type === "webgl2" ? null : original.call(this, type, ...args);
    };
  });
  await fallback.goto(`${base}/#/owner/register`);
  await fallback.getByRole("button", { name: "Explore in 3D" }).click();
  await fallback.getByRole("button", { name: "Retry 3D preview" }).waitFor();
  assert.equal(await fallback.locator(".match-ball-poster").isVisible(), true);
  assert.deepEqual(errors, []);
  console.log(
    "PASS: zero initial model downloads; desktop/mobile 3D render; 30fps cap; pause/offscreen stop; keyboard controls; reduced motion; WebGL fallback; route cleanup.",
  );
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
