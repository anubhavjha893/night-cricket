import assert from "node:assert/strict";
import { readFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";
import sharp from "sharp";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { randomBytes } from "node:crypto";
import { createApp } from "../../backend/src/app.js";
import { initializeDatabase } from "../../backend/src/config/database.js";
import { Owner, OwnerSettings } from "../../backend/src/models/index.js";

const base = "http://127.0.0.1:4179";
const env = {
  NODE_ENV: "test",
  JWT_SECRET: randomBytes(40).toString("hex"),
  APP_ORIGIN: base,
  ADMIN_EMAIL: "receipt-admin@example.test",
  ADMIN_PASSWORD: "Owner-receipt-test123!",
};
let browser, db, server;
const receiptFolder = join(process.cwd(), "reports", "owner-receipt");
await mkdir(receiptFolder, { recursive: true });
const landscape = await sharp({
  create: { width: 1000, height: 500, channels: 3, background: "#3674b5" },
})
  .composite([
    {
      input: Buffer.from(
        '<svg width="1000" height="500"><circle cx="500" cy="160" r="90" fill="#e8b88d"/><rect x="320" y="260" width="360" height="240" rx="85" fill="#df9a56"/></svg>',
      ),
    },
  ])
  .png()
  .toBuffer();
const portrait = await sharp({
  create: { width: 600, height: 850, channels: 3, background: "#426c5e" },
})
  .composite([
    {
      input: Buffer.from(
        '<svg width="600" height="850"><circle cx="300" cy="230" r="115" fill="#b48668"/><rect x="90" y="390" width="420" height="460" rx="110" fill="#d19b6b"/></svg>',
      ),
    },
  ])
  .png()
  .toBuffer();
const proof = await sharp({
  create: { width: 400, height: 600, channels: 3, background: "#dedede" },
})
  .png()
  .toBuffer();

async function openPage(width, handler, beforeLoad) {
  const page = await browser.newPage({
    viewport: { width, height: 900 },
    acceptDownloads: true,
  });
  if (beforeLoad) await beforeLoad(page);
  if (handler) await page.route("**/api/owners/registrations", handler);
  await page.goto(`${base}/#/owner/register`, { waitUntil: "networkidle" });
  await page.locator("#owner-name").waitFor();
  return page;
}

async function fill(page, name, phone, image) {
  await page.locator("#owner-name").fill(name);
  await page
    .locator("#owner-team-name")
    .fill(
      phone.endsWith("0") ? "Champi Super Kings" : "Tenughat Cricket Warriors",
    );
  await page.locator("#owner-age").fill("32");
  await page.locator("#owner-phone").fill(phone);
  await page
    .locator("#owner-address")
    .fill("Tenughat Golden Jubilee Ground, Bokaro, Jharkhand");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.locator("#owner-photo").waitFor();
  await page.locator("#owner-photo").setInputFiles({
    name: "profile.png",
    mimeType: "image/png",
    buffer: image,
  });
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("button", { name: "I’ve paid · Continue" }).click();
  await page.locator("#owner-proof").waitFor();
  await page
    .locator("#owner-proof")
    .setInputFiles({ name: "proof.png", mimeType: "image/png", buffer: proof });
  await page.locator("#owner-declaration").check();
}

async function downloadAndCompare(page, fileName) {
  await page.locator(".owner-receipt canvas:not([hidden])").waitFor();
  const canvas = page.locator(".owner-receipt canvas");
  const dataUrl = await canvas.evaluate((element) =>
    element.toDataURL("image/png"),
  );
  const expected = Buffer.from(dataUrl.split(",")[1], "base64");
  const event = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download receipt" }).click();
  const download = await event;
  assert.match(
    download.suggestedFilename(),
    /owner-registration-receipt\.png$/,
  );
  const path = join(receiptFolder, fileName);
  await download.saveAs(path);
  const actual = await readFile(path);
  assert.deepEqual(
    await sharp(actual)
      .metadata()
      .then(({ width, height }) => ({ width, height })),
    { width: 1080, height: 1350 },
  );
  assert.deepEqual(
    await sharp(actual).raw().toBuffer(),
    await sharp(expected).raw().toBuffer(),
    "Downloaded card should match the on-screen canvas pixel for pixel",
  );
  return { path, buffer: actual };
}

try {
  db = await MongoMemoryServer.create({ binary: { version: "8.0.17" } });
  await mongoose.connect(db.getUri(), { dbName: "ugm_owner_receipt_e2e" });
  await initializeDatabase(env);
  await OwnerSettings.updateOne(
    { _id: "owner" },
    {
      $set: {
        registrationMode: "open",
        payeeName: "Test Payee",
        upiId: "test@bank",
      },
    },
  );
  server = await new Promise((resolve) => {
    const listener = createApp({
      env,
      now: () => new Date("2026-11-25T12:00:00+05:30"),
    }).listen(4179, "127.0.0.1", () => resolve(listener));
  });
  browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROME_PATH
      ? { executablePath: process.env.CHROME_PATH }
      : process.platform === "win32"
        ? { channel: "msedge" }
        : {}),
  });
  let count = 0;
  const firstName = "Aarav Kapoor";
  const first = await openPage(360, async (route) => {
    count++;
    await new Promise((resolve) => setTimeout(resolve, 350));
    if (count === 1)
      await route.fulfill({
        status: 503,
        json: { message: "Please try again." },
      });
    else await route.continue();
  });
  await first.screenshot({
    path: join(receiptFolder, "owner-form-mobile.png"),
    fullPage: true,
  });
  await first.getByRole("button", { name: "Continue", exact: true }).click();
  await first
    .getByText("Please fix the highlighted details to continue.")
    .waitFor();
  assert.equal(
    await first
      .locator("#owner-name")
      .evaluate((element) => document.activeElement === element),
    true,
  );
  await fill(first, `  ${firstName}  `, "9876543210", landscape);
  await first
    .getByRole("button", { name: "Submit owner registration" })
    .click();
  assert.equal(
    await first.getByRole("button", { name: /Submitting/ }).isDisabled(),
    true,
  );
  await first.getByText("Please try again.").waitFor();
  assert.equal(await first.locator(".owner-receipt canvas").count(), 0);
  for (let index = 0; index < 3; index++)
    await first.getByRole("button", { name: "Back", exact: true }).click();
  assert.equal(
    await first.locator("#owner-name").inputValue(),
    `  ${firstName}  `,
  );
  await first.getByRole("button", { name: "Continue", exact: true }).click();
  await first.locator("#owner-photo").waitFor();
  assert.equal(await first.getByText("profile.png").isVisible(), true);
  await first.getByRole("button", { name: "Continue", exact: true }).click();
  await first.getByRole("button", { name: "I’ve paid · Continue" }).click();
  await first
    .getByRole("button", { name: "Submit owner registration" })
    .click();
  await first.getByRole("dialog", { name: "Registration submitted" }).waitFor();
  await first.screenshot({
    path: join(receiptFolder, "submitted-popup.png"),
    fullPage: true,
  });
  await first.getByRole("button", { name: "View receipt" }).click();
  await first.locator(".owner-receipt canvas:not([hidden])").waitFor();
  assert.equal(count, 2);
  const savedFirst = await Owner.findOne({ phone: "9876543210" });
  assert.equal(savedFirst.name, firstName);
  assert.equal(savedFirst.teamName, "Champi Super Kings");
  assert.equal(savedFirst.status, "pending");
  assert.match(
    await first.locator(".owner-receipt canvas").getAttribute("aria-label"),
    /Aarav Kapoor.*Registration submitted/,
  );
  assert.equal(
    await first.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
  await first.screenshot({
    path: join(receiptFolder, "mobile-preview.png"),
    fullPage: true,
  });
  const firstPng = await downloadAndCompare(first, "landscape-owner.png");
  await first.getByRole("button", { name: "Change image" }).click();
  await first.locator("#owner-replacement-photo").setInputFiles({
    name: "updated.png",
    mimeType: "image/png",
    buffer: portrait,
  });
  await first.getByRole("button", { name: "Save new image" }).click();
  await first
    .getByText("Saved photo updated. Your receipt now uses the new image.")
    .waitFor();
  await first.locator(".owner-receipt canvas:not([hidden])").waitFor();
  assert.notEqual(
    String((await Owner.findById(savedFirst._id)).photoId),
    String(savedFirst.photoId),
  );
  const changedPng = await downloadAndCompare(first, "changed-owner-photo.png");
  assert.notDeepEqual(firstPng.buffer, changedPng.buffer);
  await first.close();

  const secondName =
    "Priyanshi Devika Narayan Singh Chaturvedi Mahapatra Ramanathan Vishwanathan";
  const second = await openPage(1440);
  await fill(second, secondName, "9876543211", portrait);
  await second
    .getByRole("button", { name: "Submit owner registration" })
    .click();
  await second.getByRole("button", { name: "View receipt" }).click();
  await second.locator(".owner-receipt canvas:not([hidden])").waitFor();
  assert.match(
    await second.locator(".owner-receipt canvas").getAttribute("aria-label"),
    new RegExp(secondName),
  );
  const savedSecond = await Owner.findOne({ phone: "9876543211" });
  assert.equal(savedSecond.name, secondName);
  assert.equal(savedSecond.teamName, "Tenughat Cricket Warriors");
  assert.notEqual(String(savedSecond.photoId), String(savedFirst.photoId));
  await second.locator(".owner-receipt canvas").evaluate((canvas) => {
    const original = canvas.toBlob.bind(canvas);
    let once = true;
    canvas.toBlob = (callback, type) => {
      if (once) {
        once = false;
        callback(null);
      } else original(callback, type);
    };
  });
  await second.getByRole("button", { name: "Download receipt" }).click();
  await second
    .getByText("Receipt download failed. Please try again.")
    .waitFor();
  const secondPng = await downloadAndCompare(second, "long-name-owner.png");
  assert.notDeepEqual(
    firstPng.buffer,
    secondPng.buffer,
    "Different applicants must have personalized receipts",
  );
  await second.close();
  let fallbackSubmissions = 0;
  const fallback = await openPage(
    360,
    (route) => {
      fallbackSubmissions++;
      return route.continue();
    },
    (page) =>
      page.addInitScript(() => {
        const original = Image.prototype.decode;
        Image.prototype.decode = function () {
          return this.src.startsWith("blob:")
            ? Promise.reject(new Error("Preview unavailable"))
            : original.call(this);
        };
      }),
  );
  await fill(fallback, "Mira Shah", "9876543212", portrait);
  await fallback
    .getByRole("button", { name: "Submit owner registration" })
    .click();
  await fallback.getByRole("button", { name: "View receipt" }).click();
  await fallback.locator(".owner-receipt canvas:not([hidden])").waitFor();
  await fallback.getByText(/receipt uses your initials/).waitFor();
  await fallback.getByRole("button", { name: "Retry photo" }).click();
  await fallback.locator(".owner-receipt canvas:not([hidden])").waitFor();
  assert.equal(
    fallbackSubmissions,
    1,
    "Retrying a photo must not submit registration again",
  );
  await downloadAndCompare(fallback, "initials-owner.png");
  await fallback.close();
  const admin = await browser.newPage();
  await admin.goto(`${base}/#/admin`);
  await admin.locator("#admin-email").fill(env.ADMIN_EMAIL);
  await admin.locator("#admin-password").fill(env.ADMIN_PASSWORD);
  await admin.getByRole("button", { name: "Open admin panel" }).click();
  await admin
    .locator(".admin-tabs button")
    .filter({ hasText: "Owner registrations" })
    .click();
  await admin.locator(".owner-metrics").waitFor();
  await admin.screenshot({
    path: join(receiptFolder, "owner-admin.png"),
    fullPage: true,
  });
  await admin.getByRole("tab", { name: "Registration settings" }).click();
  await admin.locator("#owner-mode").waitFor();
  await admin.screenshot({
    path: join(receiptFolder, "owner-admin-settings.png"),
    fullPage: true,
  });
  await admin.getByRole("tab", { name: "Applications" }).click();
  await admin
    .locator(".owner-row")
    .filter({ hasText: firstName })
    .locator(".owner-avatar img")
    .waitFor();
  await admin.locator(".owner-row").filter({ hasText: firstName }).click();
  await admin.locator(".owner-review-photo img").waitFor();
  await admin.screenshot({
    path: join(receiptFolder, "owner-admin-review.png"),
    fullPage: true,
  });
  await admin.evaluate(() => {
    const originalClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.href.startsWith("https://wa.me/")) {
        window.__ownerMessageDraft = this.href;
        return;
      }
      return originalClick.call(this);
    };
  });
  await admin
    .locator(".owner-review")
    .getByRole("button", { name: `Send WhatsApp message to ${firstName}` })
    .click();
  let messageText = await admin.evaluate(() =>
    new URL(window.__ownerMessageDraft).searchParams.get("text"),
  );
  assert.match(messageText, new RegExp(firstName));
  assert.match(messageText, new RegExp(savedFirst.registrationId));
  assert.doesNotMatch(messageText, /\{\{?\s*(name|registrationId)/);
  await admin.setViewportSize({ width: 360, height: 800 });
  assert.equal(
    await admin.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
  await admin.screenshot({
    path: join(receiptFolder, "owner-admin-mobile.png"),
    fullPage: true,
  });
  await admin.setViewportSize({ width: 1440, height: 900 });
  await admin
    .locator(".owner-review")
    .getByRole("button", { name: "Reject" })
    .click();
  await admin.locator("#owner-reason").waitFor();
  await admin
    .locator(".owner-review")
    .getByRole("button", { name: "Cancel" })
    .click();
  await admin.locator(".owner-actions input[type=checkbox]").check();
  const staleOwnerList = await admin.evaluate(async () =>
    (
      await fetch("/api/admin/owners?page=1", { credentials: "include" })
    ).json(),
  );
  let returnStaleList = true;
  await admin.route("**/api/admin/owners?page=1", (route) => {
    if (!returnStaleList) return route.continue();
    returnStaleList = false;
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(staleOwnerList),
    });
  });
  await admin
    .locator(".owner-review")
    .getByRole("button", { name: "Approve" })
    .click();
  await admin.getByText(/Approved Aarav Kapoor/).waitFor();
  assert.match(
    await admin
      .locator(".owner-review .owner-status-chip")
      .getAttribute("class"),
    /approved/,
  );
  assert.equal(await admin.locator(".owner-review .owner-actions").count(), 0);
  assert.match(
    await admin
      .locator(".owner-row")
      .filter({ hasText: firstName })
      .getAttribute("data-status"),
    /approved/,
  );
  assert.equal(
    await admin
      .locator(".owner-review .owner-contact .review-whatsapp-button")
      .isVisible(),
    true,
  );
  assert.equal((await Owner.findById(savedFirst._id)).status, "approved");
  await admin.evaluate(() => {
    window.__ownerMessageDraft = "";
  });
  await admin
    .locator(".owner-review")
    .getByRole("button", { name: `Send WhatsApp message to ${firstName}` })
    .click();
  messageText = await admin.evaluate(() =>
    new URL(window.__ownerMessageDraft).searchParams.get("text"),
  );
  assert.match(messageText, new RegExp(firstName));
  assert.match(messageText, new RegExp(savedFirst.registrationId));
  assert.match(messageText, /approved/i);
  assert.doesNotMatch(messageText, /\{\{?\s*(name|registrationId|reason)/);
  await admin
    .locator(".admin-tabs button")
    .filter({ hasText: "Overview" })
    .click();
  await admin.getByRole("button", { name: /All registrations/ }).waitFor();
  assert.match(
    await admin.getByRole("button", { name: /All registrations/ }).innerText(),
    /₹1,600/,
  );
  assert.match(
    await admin.getByRole("button", { name: /Team owners/ }).innerText(),
    /₹1,600/,
  );
  assert.match(
    await admin.getByRole("button", { name: /Players/ }).innerText(),
    /₹0/,
  );
  await admin.getByRole("button", { name: /Players/ }).click();
  assert.equal(
    await admin
      .getByRole("button", { name: /Players/ })
      .getAttribute("aria-pressed"),
    "true",
  );
  assert.match(
    await admin.locator(".overview-stats .collection").innerText(),
    /₹0/,
  );
  await admin.getByRole("button", { name: /Team owners/ }).click();
  assert.equal(
    await admin
      .getByRole("button", { name: /Team owners/ })
      .getAttribute("aria-pressed"),
    "true",
  );
  await admin.screenshot({
    path: join(receiptFolder, "overview-owners.png"),
    fullPage: true,
  });
  await admin
    .locator(".admin-tabs button")
    .filter({ hasText: "Owner registrations" })
    .click();
  await admin.locator(".owner-row").filter({ hasText: secondName }).click();
  await admin
    .locator(".owner-review")
    .getByRole("button", { name: "Reject" })
    .click();
  await admin
    .locator("#owner-reason")
    .fill("Please provide a clearer payment screenshot.");
  const staleRejectedList = await admin.evaluate(async () =>
    (
      await fetch("/api/admin/owners?page=1", { credentials: "include" })
    ).json(),
  );
  let returnStaleRejectedList = true;
  await admin.route("**/api/admin/owners?page=1", (route) => {
    if (!returnStaleRejectedList) return route.continue();
    returnStaleRejectedList = false;
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(staleRejectedList),
    });
  });
  await admin.getByRole("button", { name: "Confirm rejection" }).click();
  await admin.locator(".owner-review .owner-status-chip.rejected").waitFor();
  assert.equal(await admin.locator(".owner-review .owner-actions").count(), 0);
  assert.match(
    await admin
      .locator(".owner-row")
      .filter({ hasText: secondName })
      .getAttribute("data-status"),
    /rejected/,
  );
  await admin
    .locator(".owner-review")
    .getByRole("button", { name: `Send WhatsApp message to ${secondName}` })
    .waitFor();
  await admin.evaluate(() => {
    window.open = () => ({
      opener: null,
      location: {
        replace: (value) => {
          window.__ownerDraft = value;
        },
      },
      close() {},
    });
  });
  await admin
    .locator(".owner-review")
    .getByRole("button", { name: `Send WhatsApp message to ${secondName}` })
    .click();
  await admin.waitForFunction(() => Boolean(window.__ownerDraft));
  const correctionUrl = await admin.evaluate(() => {
    const message = new URL(window.__ownerDraft).searchParams.get("text");
    if (!message.includes("Please provide a clearer payment screenshot."))
      throw new Error("Rejection reason missing from WhatsApp draft");
    return message.match(/https?:\/\/[^\s]+/)[0];
  });
  messageText = await admin.evaluate(() =>
    new URL(window.__ownerDraft).searchParams.get("text"),
  );
  assert.match(messageText, new RegExp(secondName));
  assert.match(messageText, new RegExp(savedSecond.registrationId));
  assert.doesNotMatch(messageText, /\{\{?\s*(name|registrationId|reason)/);
  await OwnerSettings.updateOne(
    { _id: "owner" },
    { $set: { registrationMode: "closed" } },
  );
  const correctionPage = await browser.newPage({
    viewport: { width: 360, height: 900 },
  });
  let correctionPhotoAttempts = 0;
  await correctionPage.route("**/correction/photo", (route) => {
    correctionPhotoAttempts++;
    return correctionPhotoAttempts === 1
      ? route.fulfill({ status: 503, body: "unavailable" })
      : route.continue();
  });
  await correctionPage.goto(correctionUrl, { waitUntil: "networkidle" });
  await correctionPage.locator("#owner-name").waitFor();
  await correctionPage
    .getByRole("button", { name: "Retry photo preview" })
    .click();
  assert.equal(correctionPhotoAttempts, 2);
  assert.equal(
    await correctionPage.locator("#owner-name").inputValue(),
    secondName,
  );
  assert.equal(
    await correctionPage.locator("#owner-phone").isEditable(),
    false,
  );
  await correctionPage.locator("#owner-name").fill("Priyanshi Corrected Owner");
  await correctionPage
    .getByRole("button", { name: "Continue", exact: true })
    .click();
  await correctionPage.locator("#owner-photo").waitFor();
  await correctionPage.getByText("saved-owner-photo.png").waitFor();
  await correctionPage
    .getByRole("button", { name: "Continue", exact: true })
    .click();
  await correctionPage
    .getByRole("button", { name: "Continue to proof" })
    .click();
  await correctionPage.locator("#owner-proof").setInputFiles({
    name: "corrected-proof.png",
    mimeType: "image/png",
    buffer: proof,
  });
  await correctionPage.locator("#owner-declaration").check();
  await correctionPage
    .getByRole("button", { name: "Resubmit owner registration" })
    .click();
  await correctionPage
    .getByRole("dialog", { name: "Registration submitted" })
    .waitFor();
  assert.equal((await Owner.findById(savedSecond._id)).submissionRevision, 1);
  assert.equal((await Owner.findById(savedSecond._id)).status, "pending");
  await correctionPage.close();
  await admin.getByRole("button", { name: "Refresh" }).click();
  await admin
    .locator(".owner-row")
    .filter({ hasText: "Priyanshi Corrected Owner" })
    .click();
  await admin
    .getByText(
      "Corrected submission #1. Review the updated details and images before deciding.",
    )
    .waitFor();
  await admin.locator(".owner-actions input[type=checkbox]").check();
  await admin
    .locator(".owner-review")
    .getByRole("button", { name: "Approve" })
    .click();
  await admin.getByText(/Approved Priyanshi Corrected Owner/).waitFor();
  await admin
    .locator(".admin-tabs button")
    .filter({ hasText: "Overview" })
    .click();
  await admin.getByRole("button", { name: /Team owners/ }).click();
  await admin.getByText("Approved after rejection").waitFor();
  assert.match(
    await admin.getByRole("button", { name: /Team owners/ }).innerText(),
    /₹3,200/,
  );
  await admin.screenshot({
    path: join(receiptFolder, "overview-after-correction.png"),
    fullPage: true,
  });
  await admin.close();
  console.log(
    "Owner flow passed: overview scopes, rejected-owner correction link and resubmission, stale decision guard, admin review, step validation, failed submission recovery, receipt photo change, 360px layout, and matching 1080x1350 PNG exports.",
  );
  console.log(firstPng.path);
  console.log(secondPng.path);
} finally {
  await browser?.close();
  if (server) await new Promise((resolve) => server.close(resolve));
  await mongoose.disconnect();
  await db?.stop();
}
