import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import request from "supertest";
import { randomBytes, randomUUID } from "node:crypto";
import { createApp } from "../src/app.js";
import { initializeDatabase } from "../src/config/database.js";
import { Player, Settings, Owner, OwnerSettings } from "../src/models/index.js";

const env = {
  NODE_ENV: "test",
  JWT_SECRET: randomBytes(40).toString("hex"),
  ADMIN_EMAIL: "admin@example.test",
  ADMIN_PASSWORD: "Local-test-admin-123!",
};
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9UQAAAAASUVORK5CYII=",
  "base64",
);
let db, app, admin;
let sequence = 0;
const payload = (overrides = {}) => ({
  name: "Test Cricket Player",
  age: "22",
  phone: `98765${String(++sequence).padStart(5, "0")}`,
  password: "Player-test-pass123",
  address: "Tenughat, Bokaro, Jharkhand 829123",
  roles: JSON.stringify(["Batter"]),
  tshirtSize: "L",
  transactionReference: `TESTUTR${sequence}`,
  declaration: "true",
  ...overrides,
});
async function register(agent, data = payload(), file = png) {
  let call = agent.post("/api/registrations");
  for (const [key, value] of Object.entries(data))
    call = call.field(key, value);
  return call
    .attach("playerPhoto", file, "photo.png")
    .attach("paymentProof", png, "receipt.png");
}
function resubmit(agent, data, revision = 0, key = randomUUID(), proof) {
  let call = agent.post("/api/player/resubmit").set("Idempotency-Key", key);
  for (const [field, value] of Object.entries({
    ...data,
    submissionRevision: String(revision),
  }))
    call = call.field(field, value);
  if (proof) call = call.attach("paymentProof", proof, "corrected-proof.png");
  return call;
}
async function rejectedPlayer() {
  const client = request.agent(app).set("Origin", "http://localhost:5173");
  const data = payload();
  await register(client, data);
  const player = (await client.get("/api/player/me")).body;
  await admin
    .patch(`/api/admin/players/${player._id}/decision`)
    .send({ status: "rejected", reason: "Payment screenshot is not readable." })
    .expect(200);
  return { client, data, player };
}
async function loginAdmin(target = app) {
  const agent = request.agent(target).set("Origin", "http://localhost:5173");
  await agent
    .post("/api/admin/login")
    .send({ email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD })
    .expect(200);
  return agent;
}

before(async () => {
  db = await MongoMemoryServer.create({ binary: { version: "8.0.17" } });
  await mongoose.connect(db.getUri(), { dbName: "ugm_api_test" });
  await initializeDatabase(env);
  app = createApp({ env, now: () => new Date("2026-11-25T12:00:00+05:30") });
  admin = await loginAdmin();
});
after(async () => {
  await mongoose.disconnect();
  if (db) await db.stop();
});

test("direct upload claims bind each private image to its purpose and deliver a signed CDN URL", async (t) => {
  const mediaEnv = {
    ...env,
    IMAGEKIT_PRIVATE_KEY: "private_test_only",
    IMAGEKIT_PUBLIC_KEY: "public_test_only",
    IMAGEKIT_URL_ENDPOINT: "https://ik.imagekit.io/test",
    UPSTASH_REDIS_REST_URL: "https://redis.example.test",
    UPSTASH_REDIS_REST_TOKEN: "test",
  };
  const sandbox = createApp({
    env: mediaEnv,
    now: () => new Date("2026-11-25T12:00:00+05:30"),
  });
  const agent = request.agent(sandbox).set("Origin", "http://localhost:5173");
  const files = new Map();
  let redisCalls = 0;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url === mediaEnv.UPSTASH_REDIS_REST_URL) {
      assert.equal(JSON.parse(options.body)[0], "EVAL");
      redisCalls++;
      return Response.json({ result: 1 });
    }
    const fileId = url.match(
      /^https:\/\/api\.imagekit\.io\/v1\/files\/([a-f0-9]{24})\/details$/,
    )?.[1];
    assert.ok(files.has(fileId));
    return Response.json(files.get(fileId));
  });
  const data = payload();
  for (const purpose of ["playerPhoto", "paymentProof"]) {
    const { body } = await agent
      .post("/api/registrations/upload-ticket")
      .send({ purpose, mime: "image/png" })
      .expect(200);
    assert.equal(body.direct, true);
    assert.equal(body.fields.isPrivateFile, "true");
    const fileId = new mongoose.Types.ObjectId().toString();
    files.set(fileId, {
      filePath: body.fields.folder + "/" + body.fields.fileName,
      isPrivateFile: true,
      fileType: "image",
      size: 100,
    });
    data[purpose + "Ref"] = JSON.stringify({ ticket: body.ticket, fileId });
  }
  await agent
    .post("/api/registrations")
    .send({ ...data, playerPhotoRef: data.paymentProofRef })
    .expect(400);
  await agent.post("/api/registrations").send(data).expect(201);
  const profile = (await agent.get("/api/player/me").expect(200)).body;
  const { body } = await agent
    .get("/api/files/" + profile.paymentProofId + "?delivery=url")
    .expect(200);
  assert.match(
    body.url,
    /^https:\/\/ik\.imagekit\.io\/test\/tournament\/players\/.+ik-s=[0-9a-f]{40}$/,
  );
  assert.ok(redisCalls > 0);
});

test("public configuration uses the exact supplied payment account and registration dates", async () => {
  const { body } = await request(app).get("/api/config").expect(200);
  assert.equal(body.fee, 150);
  assert.equal(body.payment.payeeName, "Anubhav Jha");
  assert.equal(body.payment.upiId, "8210708838sbi@axl");
  assert.equal(body.registration.isOpen, true);
  const qr = await request(app)
    .get("/api/payment/qr")
    .expect(200)
    .expect("Content-Type", /image\/png/);
  assert.ok(qr.body.length > 1000);
});

test("same player details can register as owner; eight pending owner submissions close only owner registration", async () => {
  const oldOwnerSettings = await OwnerSettings.findById("owner").lean();
  const oldPlayerSettings = await Settings.findById("tournament").lean();
  const phones = Array.from(
    { length: 10 },
    (_, index) => `98300000${String(index).padStart(2, "0")}`,
  );
  const data = payload({ phone: phones[0] });
  const client = request.agent(app).set("Origin", "http://localhost:5173");
  const submitOwner = (phone) =>
    client
      .post("/api/owners/registrations")
      .field("name", data.name)
      .field("teamName", "Shared Details Team")
      .field("age", data.age)
      .field("phone", phone)
      .field("address", data.address)
      .field("declaration", "true")
      .attach("photo", png, "photo.png")
      .attach("paymentProof", png, "proof.png");
  const capacity = async () =>
    (await request(app).get("/api/owners/config").expect(200)).body
      .registration;
  try {
    await Settings.updateOne(
      { _id: "tournament" },
      { $set: { registrationMode: "open" } },
    );
    await OwnerSettings.updateOne(
      { _id: "owner" },
      {
        $set: {
          registrationMode: "open",
          payeeName: "Owner Payee",
          upiId: "owner@bank",
        },
      },
    );
    assert.equal((await register(client, data)).status, 201);
    const originalPlayer = (await client.get("/api/player/me").expect(200))
      .body;
    await submitOwner(data.phone).expect(201);
    const owner = await Owner.findOne({ phone: data.phone });
    assert.equal(owner.name, originalPlayer.name);
    assert.equal(owner.age, originalPlayer.age);
    assert.equal(owner.address, originalPlayer.address);
    assert.equal(owner.phone, originalPlayer.phone);
    assert.notEqual(String(owner._id), String(originalPlayer._id));
    assert.notEqual(owner.registrationId, originalPlayer.registrationId);
    assert.equal(owner.status, "pending");
    assert.equal((await capacity()).submitted, 1);
    // Duplicate protection is within the owner flow, not across player/owner.
    await submitOwner(data.phone).expect(409);
    assert.equal((await capacity()).submitted, 1);
    for (const phone of phones.slice(1, 8))
      await submitOwner(phone).expect(201);
    assert.equal(await Owner.countDocuments({ status: "pending" }), 8);
    const full = await capacity();
    assert.equal(full.submitted, 8);
    assert.equal(full.remaining, 0);
    assert.equal(full.isOpen, false);
    assert.match(full.message, /8825170314/);
    await submitOwner(phones[8]).expect(409);
    // Full owner capacity must not close player registration, even for someone
    // who has already submitted an owner form using the same phone/details.
    const otherClient = request
      .agent(app)
      .set("Origin", "http://localhost:5173");
    assert.equal(
      (await register(otherClient, payload({ phone: phones[1] }))).status,
      201,
    );
    assert.equal(
      (await request(app).get("/api/config").expect(200)).body.registration
        .isOpen,
      true,
    );
    await admin
      .patch(`/api/admin/owners/${owner._id}/decision`)
      .send({ status: "approved", submissionRevision: 0 })
      .expect(200);
    assert.equal(
      (await client.get("/api/player/me").expect(200)).body.status,
      "pending",
    );
    assert.equal((await capacity()).remaining, 0);
    await admin
      .patch(`/api/admin/players/${originalPlayer._id}/decision`)
      .send({ status: "rejected", reason: "Player payment needs correction" })
      .expect(200);
    assert.equal((await Owner.findById(owner._id)).status, "approved");
    assert.equal((await capacity()).remaining, 0);
    const rejectedOwner = await Owner.findOne({ phone: phones[1] });
    await admin
      .patch(`/api/admin/owners/${rejectedOwner._id}/decision`)
      .send({
        status: "rejected",
        reason: "Owner payment needs correction",
        submissionRevision: 0,
      })
      .expect(200);
    assert.equal(
      (await otherClient.get("/api/player/me").expect(200)).body.status,
      "pending",
    );
    assert.equal((await capacity()).remaining, 1);
    assert.equal((await capacity()).isOpen, true);
    await submitOwner(phones[8]).expect(201);
    await submitOwner(phones[9]).expect(409);
    assert.equal((await capacity()).submitted, 8);
  } finally {
    await Owner.deleteMany({ phone: { $in: phones } });
    await Player.deleteMany({ phone: { $in: phones } });
    for (const [model, snapshot] of [
      [OwnerSettings, oldOwnerSettings],
      [Settings, oldPlayerSettings],
    ]) {
      const { _id, ...settings } = snapshot;
      await model.updateOne({ _id }, { $set: settings });
    }
  }
});

test("owner flow keeps its payment and review separate from player registration", async () => {
  const initial = await request(app).get("/api/owners/config").expect(200);
  assert.equal(initial.body.registration.isOpen, false);
  assert.equal(initial.body.fee, 1600);
  const settings = (await admin.get("/api/admin/owners/settings").expect(200))
    .body;
  const ownerSettings = {
    registrationMode: "scheduled",
    opensAt: "2026-11-25T10:00",
    closesAt: "2026-11-26T10:00",
    payeeName: "Owner Payee",
    upiId: "owner@bank",
    approvalMessage: settings.approvalMessage,
    rejectionMessage: settings.rejectionMessage,
    removeQr: "false",
  };
  await admin
    .put("/api/admin/owners/settings")
    .send({ ...ownerSettings, opensAt: "2026-02-30T10:00" })
    .expect(400);
  await admin.put("/api/admin/owners/settings").send(ownerSettings).expect(200);
  const config = await request(app).get("/api/owners/config").expect(200);
  assert.equal(config.body.registration.isOpen, true);
  assert.equal(config.body.payment.upiId, "owner@bank");
  assert.equal(
    (await request(app).get("/api/config").expect(200)).body.payment.upiId,
    "8210708838sbi@axl",
  );
  const qr = await request(app).get("/api/owners/payment/qr").expect(200);
  assert.match(qr.headers["content-type"], /image\/png/);
  const registration = await request(app)
    .post("/api/owners/registrations")
    .field("name", "Test Team Owner")
    .field("teamName", "Champi Super Kings")
    .field("age", "32")
    .field("phone", "9860012345")
    .field("address", "Full address Tenughat Bokaro Jharkhand")
    .field("declaration", "true")
    .attach("photo", png, "owner.png")
    .attach("paymentProof", png, "payment.png")
    .expect(201);
  assert.match(registration.body.registrationId, /^OWN-/);
  assert.equal(registration.body.name, "Test Team Owner");
  assert.equal(registration.body.teamName, "Champi Super Kings");
  assert.match(registration.body.photoId, /^[a-f0-9]{24}$/);
  assert.match(registration.body.photoEditToken, /^[a-f0-9]{64}$/);
  const owner = await Owner.findOne({ phone: "9860012345" });
  // Owners registered before corrections existed have no stored revision.
  await Owner.collection.updateOne(
    { _id: owner._id },
    { $unset: { submissionRevision: "" } },
  );
  assert.equal(owner.status, "pending");
  assert.equal(owner.paymentAmount, 1600);
  await request(app)
    .put(`/api/owners/registrations/${owner.registrationId}/photo`)
    .set("X-Owner-Edit-Token", "a".repeat(64))
    .attach("photo", png, "replacement.png")
    .expect(403);
  const changedPhoto = await request(app)
    .put(`/api/owners/registrations/${owner.registrationId}/photo`)
    .set("X-Owner-Edit-Token", registration.body.photoEditToken)
    .attach("photo", png, "replacement.png")
    .expect(200);
  assert.notEqual(String(changedPhoto.body.photoId), String(owner.photoId));
  assert.equal(
    String((await Owner.findById(owner._id)).photoId),
    String(changedPhoto.body.photoId),
  );
  assert.equal(
    (await request(app).get(`/api/files/${owner.photoId}`).expect(401)).status,
    401,
  );
  const list = await admin.get("/api/admin/owners").expect(200);
  assert.equal(list.headers["cache-control"], "private, no-store");
  assert.ok(
    list.body.owners.some(
      (item) => item.registrationId === registration.body.registrationId,
    ),
  );
  await admin
    .patch(`/api/admin/owners/${owner._id}/decision`)
    .send({ status: "rejected", reason: "", submissionRevision: 0 })
    .expect(400);
  await admin
    .patch(`/api/admin/owners/${owner._id}/decision`)
    .send({ status: "approved", reason: "", submissionRevision: 0 })
    .expect(200);
  await admin
    .patch(`/api/admin/owners/${owner._id}/decision`)
    .send({
      status: "rejected",
      reason: "Invalid proof",
      submissionRevision: 0,
    })
    .expect(409);
  assert.equal(
    (await admin.get("/api/admin/owners/summary").expect(200)).body
      .approvedCollection >= 1600,
    true,
  );
  await admin
    .put("/api/admin/owners/settings")
    .send({ ...ownerSettings, registrationMode: "closed" })
    .expect(200);
  await request(app)
    .post("/api/owners/registrations")
    .field("name", "New Owner")
    .expect(409);
});

test("rejected owner corrects the same registration and overview separates both collections", async () => {
  const originalSettings = (
    await admin.get("/api/admin/owners/settings").expect(200)
  ).body;
  await admin
    .put("/api/admin/owners/settings")
    .send({
      registrationMode: "open",
      opensAt: "",
      closesAt: "",
      payeeName: "Owner Payee",
      upiId: "owner@bank",
      approvalMessage: originalSettings.approvalMessage,
      rejectionMessage: originalSettings.rejectionMessage,
      removeQr: "false",
    })
    .expect(200);
  const created = await request(app)
    .post("/api/owners/registrations")
    .field("name", "Correction Owner")
    .field("teamName", "Tenughat Warriors")
    .field("age", "34")
    .field("phone", "9860012366")
    .field("address", "Tenughat Bokaro Jharkhand original address")
    .field("declaration", "true")
    .attach("photo", png, "owner.png")
    .attach("paymentProof", png, "proof.png")
    .expect(201);
  const owner = await Owner.findOne({ phone: "9860012366" });
  await Owner.collection.updateOne(
    { _id: owner._id },
    { $unset: { submissionRevision: "" } },
  );
  await admin
    .patch(`/api/admin/owners/${owner._id}/decision`)
    .send({
      status: "rejected",
      reason: "Payment proof is unclear",
      submissionRevision: 0,
    })
    .expect(200);
  const correction = (
    await admin
      .post(`/api/admin/owners/${owner._id}/correction-link`)
      .expect(200)
  ).body;
  const replacementLink = (
    await admin
      .post(`/api/admin/owners/${owner._id}/correction-link`)
      .expect(200)
  ).body;
  const base = `/api/owners/registrations/${owner.registrationId}/correction`;
  await request(app)
    .get(base)
    .set("X-Owner-Correction-Token", correction.token)
    .expect(403);
  correction.token = replacementLink.token;
  await request(app)
    .get(base)
    .set("X-Owner-Correction-Token", "a".repeat(64))
    .expect(403);
  const saved = await request(app)
    .get(base)
    .set("X-Owner-Correction-Token", correction.token)
    .expect(200);
  assert.equal(saved.body.rejectionReason, "Payment proof is unclear");
  assert.equal(saved.body.submissionRevision, 0);
  await request(app)
    .get(`${base}/photo`)
    .set("X-Owner-Correction-Token", correction.token)
    .expect(200);
  const key = randomUUID();
  await request(app)
    .post(base)
    .set("X-Owner-Correction-Token", correction.token)
    .set("Idempotency-Key", randomUUID())
    .field("name", "Correction Owner")
    .field("teamName", "Tenughat Warriors")
    .field("age", "34")
    .field("phone", "9860012367")
    .field("address", "Tenughat Bokaro Jharkhand corrected address")
    .field("declaration", "true")
    .field("submissionRevision", "0")
    .expect(400);
  const corrected = await request(app)
    .post(base)
    .set("X-Owner-Correction-Token", correction.token)
    .set("Idempotency-Key", key)
    .field("name", "Corrected Team Owner")
    .field("teamName", "Corrected Warriors")
    .field("age", "35")
    .field("phone", "9860012366")
    .field("address", "Tenughat Bokaro Jharkhand corrected address")
    .field("declaration", "true")
    .field("submissionRevision", "0")
    .attach("paymentProof", png, "clearer-proof.png")
    .expect(200);
  assert.equal(corrected.body.registrationId, created.body.registrationId);
  assert.equal(corrected.body.status, "pending");
  assert.match(corrected.body.photoEditToken, /^[a-f0-9]{64}$/);
  const current = await Owner.findById(owner._id);
  assert.equal(current.submissionRevision, 1);
  assert.equal(current.teamName, "Corrected Warriors");
  assert.equal(current.rejectionReason, "");
  assert.equal(String(current.photoId), String(owner.photoId));
  assert.notEqual(String(current.paymentProofId), String(owner.paymentProofId));
  await request(app)
    .post(base)
    .set("X-Owner-Correction-Token", correction.token)
    .set("Idempotency-Key", key)
    .expect(200);
  await admin
    .patch(`/api/admin/owners/${owner._id}/decision`)
    .send({ status: "approved", reason: "", submissionRevision: 0 })
    .expect(409);
  await admin
    .patch(`/api/admin/owners/${owner._id}/decision`)
    .send({ status: "approved", reason: "", submissionRevision: 1 })
    .expect(200);
  const summary = (await admin.get("/api/admin/summary").expect(200)).body;
  assert.ok(summary.owners.reapprovedAfterRejection >= 1);
  assert.equal(
    summary.all.approvedCollection,
    summary.players.approvedCollection + summary.owners.approvedCollection,
  );
  assert.equal(summary.all.total, summary.players.total + summary.owners.total);
  await request(app)
    .get(base)
    .set("X-Owner-Correction-Token", correction.token)
    .expect(409);
  const search = (
    await admin
      .get("/api/admin/owners?search=Corrected%20Team&status=approved")
      .expect(200)
  ).body;
  assert.ok(
    search.owners.some(
      (entry) => entry.registrationId === owner.registrationId,
    ),
  );
  await admin
    .put("/api/admin/owners/settings")
    .send({
      registrationMode: "closed",
      opensAt: "",
      closesAt: "",
      payeeName: "Owner Payee",
      upiId: "owner@bank",
      approvalMessage: originalSettings.approvalMessage,
      rejectionMessage: originalSettings.rejectionMessage,
      removeQr: "false",
    })
    .expect(200);
});

test("registration saves a pending player and private GridFS uploads without exposing password", async () => {
  const agent = request.agent(app).set("Origin", "http://localhost:5173");
  const data = payload();
  const { body, headers } = await register(agent, data);
  assert.equal(body.status, "pending");
  assert.match(body.registrationId, /^UGM2-/);
  assert.ok(headers["set-cookie"][0].includes("HttpOnly"));
  assert.ok(!headers["set-cookie"][0].includes(data.password));
  const { body: player } = await agent.get("/api/player/me").expect(200);
  assert.equal(player.name, data.name);
  assert.equal(player.passwordHash, undefined);
  assert.equal(player.paymentAmount, 150);
  assert.equal(player.notifications[0].kind, "submitted");
  const saved = await Player.findById(player._id).select("+passwordHash");
  assert.notEqual(saved.passwordHash, data.password);
  assert.match(saved.passwordHash, /^\$2/);
  await agent
    .get(`/api/files/${player.playerPhotoId}`)
    .expect(200)
    .expect("Content-Type", /image\/png/);
  await request(app).get(`/api/files/${player.paymentProofId}`).expect(401);
  await agent.get("/api/admin/players").expect(403);
  await agent
    .put("/api/admin/settings")
    .send({ registrationMode: "open" })
    .expect(403);
});

test("new registration needs neither a separate password nor UTR; phone password works and retries are safe", async () => {
  const data = payload();
  delete data.password;
  delete data.transactionReference;
  data.phone = "+91 98765 43210";
  const client = request.agent(app).set("Origin", "http://localhost:5173");
  const submitted = await register(client, data);
  assert.equal(submitted.status, 201);
  const profile = await client.get("/api/player/me").expect(200);
  assert.equal(profile.body.phone, "9876543210");
  assert.equal(profile.body.transactionReference, undefined);
  await client.post("/api/auth/logout").expect(200);
  await client
    .post("/api/auth/login")
    .send({ phone: "9876543210", password: "incorrect" })
    .expect(401);
  await client
    .post("/api/auth/login")
    .send({ phone: "9876543210", password: "9876543210" })
    .expect(200);
  const filesBefore = await mongoose.connection.db
    .collection("uploads.files")
    .countDocuments();
  const retries = await Promise.all([
    register(client, data),
    register(client, data),
  ]);
  assert.deepEqual(
    retries.map((r) => r.status),
    [200, 200],
  );
  assert.equal(await Player.countDocuments({ phone: "9876543210" }), 1);
  assert.equal(
    await mongoose.connection.db.collection("uploads.files").countDocuments(),
    filesBefore,
  );
  const second = payload();
  delete second.password;
  delete second.transactionReference;
  assert.equal((await register(request.agent(app), second)).status, 201);
});

test("health endpoints return only the requested plain text", async () => {
  for (const route of ["/health", "/api/health"]) {
    const response = await request(app)
      .get(route)
      .expect(200)
      .expect("Content-Type", /text\/plain/);
    assert.equal(response.text, "health is good");
  }
});

test("another player cannot view private payment proof or impersonate an administrator", async () => {
  const a = request.agent(app).set("Origin", "http://localhost:5173"),
    b = request.agent(app).set("Origin", "http://localhost:5173");
  await register(a);
  await register(b);
  const { body: player } = await a.get("/api/player/me");
  await b.get(`/api/files/${player.paymentProofId}`).expect(403);
  await b
    .patch(`/api/admin/players/${player._id}/decision`)
    .send({ status: "approved" })
    .expect(403);
  await admin.get(`/api/files/${player.paymentProofId}`).expect(200);
});

test("players can replace only their photograph and admin sees the same stored image", async () => {
  const agent = request.agent(app).set("Origin", "http://localhost:5173");
  await register(agent);
  const before = (await agent.get("/api/player/me").expect(200)).body;
  const path = "/api/player/photo";
  await request(app).put(path).expect(401);
  await admin.put(path).expect(403);
  await agent
    .put(path)
    .field("name", "New name")
    .attach("playerPhoto", png, "new.png")
    .expect(400);
  await agent.put(path).attach("paymentProof", png, "proof.png").expect(400);
  await agent
    .put(path)
    .attach("playerPhoto", Buffer.from("bad image"), "bad.png")
    .expect(400);
  assert.equal(
    (await agent.get("/api/player/me")).body.playerPhotoId,
    before.playerPhotoId,
  );
  const count = await mongoose.connection.db
    .collection("uploads.files")
    .countDocuments();
  const replaced = await agent
    .put(path)
    .attach("playerPhoto", png, "new.png")
    .expect(200);
  const after = (await agent.get("/api/player/me")).body;
  for (const key of [
    "name",
    "address",
    "roles",
    "paymentProofId",
    "status",
    "notifications",
    "submissionRevision",
  ])
    assert.deepEqual(after[key], before[key]);
  assert.notEqual(after.playerPhotoId, before.playerPhotoId);
  assert.equal(replaced.body.playerPhotoId, after.playerPhotoId);
  assert.equal(
    (await admin.get(`/api/admin/players/${before._id}?fields=photo`)).body
      .playerPhotoId,
    after.playerPhotoId,
  );
  assert.deepEqual(
    (await admin.get(`/api/files/${after.playerPhotoId}`).expect(200)).body,
    png,
  );
  assert.equal(
    await mongoose.connection.db.collection("uploads.files").countDocuments(),
    count,
  );
});

test("approval creates one durable player notification and concurrent decisions cannot overwrite it", async () => {
  const agent = request.agent(app).set("Origin", "http://localhost:5173");
  await register(agent);
  const { body: player } = await agent.get("/api/player/me");
  const outcomes = await Promise.all([
    admin
      .patch(`/api/admin/players/${player._id}/decision`)
      .send({ status: "approved" }),
    admin
      .patch(`/api/admin/players/${player._id}/decision`)
      .send({ status: "approved" }),
  ]);
  assert.deepEqual(outcomes.map((r) => r.status).sort(), [200, 409]);
  const { body: reviewed } = await agent.get("/api/player/me");
  assert.equal(reviewed.status, "approved");
  assert.equal(reviewed.notifications.length, 2);
  assert.match(reviewed.notifications[1].message, /Congratulations/);
  assert.match(reviewed.notifications[1].message, /auction dates/);
  await agent.post("/api/player/notifications/read").expect(200);
  const { body: read } = await agent.get("/api/player/me");
  assert.ok(read.notifications.every((n) => n.readAt));
  await agent.post("/api/auth/logout").expect(200);
  await agent.get("/api/player/me").expect(401);
});

test("rejection requires a reason and the reason survives player sign out and sign in", async () => {
  const agent = request.agent(app).set("Origin", "http://localhost:5173");
  const data = payload();
  await register(agent, data);
  const { body: player } = await agent.get("/api/player/me");
  await admin
    .patch(`/api/admin/players/${player._id}/decision`)
    .send({ status: "rejected", reason: "" })
    .expect(400);
  await admin
    .patch(`/api/admin/players/${player._id}/decision`)
    .send({
      status: "rejected",
      reason: "Payment reference does not match the received credit.",
    })
    .expect(200);
  await agent.post("/api/auth/logout");
  await agent
    .post("/api/auth/login")
    .send({ phone: data.phone, password: data.password })
    .expect(200);
  const { body: reviewed } = await agent.get("/api/player/me");
  assert.equal(reviewed.status, "rejected");
  assert.match(reviewed.notifications.at(-1).message, /does not match/);
});

test("rejected phone recovery signs in once and duplicate references stay blocked", async () => {
  const data = payload();
  delete data.password;
  const client = request.agent(app).set("Origin", "http://localhost:5173");
  await register(client, data);
  const profile = (await client.get("/api/player/me")).body;
  await admin
    .patch(`/api/admin/players/${profile._id}/decision`)
    .send({
      status: "rejected",
      reason: "Please correct the payment screenshot.",
    })
    .expect(200);
  const count = await mongoose.connection.db
    .collection("uploads.files")
    .countDocuments();
  const recoveredClient = request
    .agent(app)
    .set("Origin", "http://localhost:5173");
  const phoneDuplicate = await register(recoveredClient, {
    ...data,
    phone: `+91 ${data.phone}`,
    transactionReference: "DIFFERENTUTR123",
  });
  assert.equal(phoneDuplicate.status, 200);
  assert.match(phoneDuplicate.body.message, /No duplicate was created/);
  const recoveredProfile = await recoveredClient
    .get("/api/player/me")
    .expect(200);
  assert.equal(recoveredProfile.body._id, profile._id);
  assert.equal(recoveredProfile.body.status, "rejected");
  assert.equal(await Player.countDocuments({ phone: data.phone }), 1);
  assert.equal((await Player.findById(profile._id)).status, "rejected");
  const invalidPassword = await register(
    request.agent(app).set("Origin", "http://localhost:5173"),
    {
      ...data,
      phone: `+91 ${data.phone}`,
      password: "Not-the-phone-password",
      transactionReference: "ANOTHERUTR123",
    },
  );
  assert.equal(invalidPassword.status, 409);
  const referenceDuplicate = await register(
    request.agent(app).set("Origin", "http://localhost:5173"),
    {
      ...payload(),
      transactionReference: data.transactionReference,
    },
  );
  assert.equal(referenceDuplicate.status, 409);
  assert.equal(
    await mongoose.connection.db.collection("uploads.files").countDocuments(),
    count,
  );
});

test("server validates roles, required fields, image content and upload size", async () => {
  const validationApp = createApp({
    env,
    now: () => new Date("2026-11-25T12:00:00+05:30"),
  });
  const badRole = await register(
    request.agent(validationApp).set("Origin", "http://localhost:5173"),
    payload({ roles: '["Captain"]' }),
  );
  assert.equal(badRole.status, 400);
  const multipleRoles = await register(
    request.agent(validationApp).set("Origin", "http://localhost:5173"),
    payload({ roles: '["Batter","Bowler"]' }),
  );
  assert.equal(multipleRoles.status, 400);
  const noConsent = await register(
    request.agent(validationApp).set("Origin", "http://localhost:5173"),
    payload({ declaration: "false" }),
  );
  assert.equal(noConsent.status, 400);
  const badImage = await register(
    request.agent(validationApp).set("Origin", "http://localhost:5173"),
    payload(),
    Buffer.from("<svg>unsafe</svg>"),
  );
  assert.equal(badImage.status, 400);
  const oversized = await register(
    request.agent(validationApp).set("Origin", "http://localhost:5173"),
    payload(),
    Buffer.alloc(5 * 1024 * 1024 + 1),
  );
  assert.equal(oversized.status, 400);
  assert.match(oversized.body.message, /5 MB/);
});

test("server enforces India-time opening and closing boundaries", async () => {
  for (const [time, expected] of [
    ["2026-11-23T23:59:59+05:30", false],
    ["2026-11-24T00:00:00+05:30", true],
    ["2026-12-20T23:59:59+05:30", true],
    ["2026-12-21T00:00:00+05:30", false],
  ]) {
    const instance = createApp({ env, now: () => new Date(time) });
    const { body } = await request(instance).get("/api/config");
    assert.equal(body.registration.isOpen, expected, time);
    if (!expected) {
      const response = await register(request.agent(instance));
      assert.equal(response.status, 409);
    }
  }
});

test("admin list is alphabetic, filterable and paginated; search treats regex characters literally", async () => {
  const { body } = await admin
    .get("/api/admin/players?status=pending&page=1")
    .expect(200);
  assert.ok(body.players.every((p) => p.status === "pending"));
  assert.ok(body.players.length > 0);
  assert.ok(body.players.every((p) => p.playerPhotoId));
  assert.ok(body.players.length <= 20);
  assert.ok(body.counts.approved >= 1);
  assert.ok(body.counts.rejected >= 1);
  const empty = await admin.get("/api/admin/players?search=%5B").expect(200);
  assert.equal(empty.body.total, 0);
});

test("admin overview totals approved collection and detects approval after rejection", async () => {
  const before = (await admin.get("/api/admin/summary").expect(200)).body;
  const { client, data, player } = await rejectedPlayer();
  const rejected = (await admin.get("/api/admin/summary").expect(200)).body;
  assert.equal(rejected.rejected, before.rejected + 1);
  assert.equal(rejected.approvedCollection, before.approved * 150);

  await resubmit(client, data).expect(200);
  await admin
    .patch(`/api/admin/players/${player._id}/decision`)
    .send({ status: "approved", submissionRevision: 1 })
    .expect(200);

  const summary = (await admin.get("/api/admin/summary").expect(200)).body;
  assert.equal(summary.total, before.total + 1);
  assert.equal(summary.approved, before.approved + 1);
  assert.equal(summary.rejected, before.rejected);
  assert.equal(summary.approvedCollection, (before.approved + 1) * 150);
  assert.equal(
    summary.reapprovedAfterRejection,
    before.reapprovedAfterRejection + 1,
  );
  assert.ok(
    summary.reapprovedPlayers.some(
      (entry) => entry.registrationId === player.registrationId,
    ),
  );
  assert.equal(summary.all.total, summary.players.total + summary.owners.total);
  assert.equal(
    summary.all.approvedCollection,
    summary.players.approvedCollection + summary.owners.approvedCollection,
  );
  assert.ok(summary.players.approvedCollection > 0);
  assert.ok(summary.owners.approvedCollection > 0);
});

test("rejected player can correct the same registration, replace proof and retry without duplicates", async () => {
  const { client, data, player } = await rejectedPlayer();
  const original = await Player.findById(player._id).select("+passwordHash");
  const beforeFiles = await mongoose.connection.db
    .collection("uploads.files")
    .countDocuments();
  const key = randomUUID();
  const updatedData = {
    ...data,
    name: "Corrected Cricket Player",
    age: "23",
    status: "approved",
    paymentAmount: "1",
  };
  await resubmit(client, updatedData, 0, key, png).expect(200);
  const corrected = (await client.get("/api/player/me")).body;
  assert.equal(corrected._id, player._id);
  assert.equal(corrected.registrationId, player.registrationId);
  assert.equal(corrected.status, "pending");
  assert.equal(corrected.name, "Corrected Cricket Player");
  assert.equal(corrected.paymentAmount, 150);
  assert.equal(corrected.submissionRevision, 1);
  assert.equal(corrected.rejectionReason, "");
  assert.equal(corrected.reviewedAt, undefined);
  assert.equal(corrected.reviewedBy, undefined);
  assert.equal(corrected.playerPhotoId, player.playerPhotoId);
  assert.notEqual(corrected.paymentProofId, player.paymentProofId);
  assert.equal(corrected.lastResubmissionKey, undefined);
  assert.equal(corrected.notifications.length, 3);
  assert.equal(corrected.notifications.at(-1).kind, "submitted");
  assert.equal(
    (await Player.findById(player._id).select("+passwordHash")).passwordHash,
    original.passwordHash,
  );
  assert.equal(
    await mongoose.connection.db.collection("uploads.files").countDocuments(),
    beforeFiles,
  );
  await client.get(`/api/files/${corrected.paymentProofId}`).expect(200);
  await resubmit(client, updatedData, 0, key, png).expect(200);
  assert.equal((await Player.findById(player._id)).submissionRevision, 1);
  await admin
    .patch(`/api/admin/players/${player._id}/decision`)
    .send({ status: "approved", submissionRevision: 0 })
    .expect(409);
  await admin
    .patch(`/api/admin/players/${player._id}/decision`)
    .send({ status: "approved", submissionRevision: 1 })
    .expect(200);
  await client.post("/api/auth/logout").expect(200);
  await client
    .post("/api/auth/login")
    .send({ phone: data.phone, password: data.password })
    .expect(200);
});

test("resubmission is restricted to the authenticated rejected player and keeps the sign-in number", async () => {
  const { client, data, player } = await rejectedPlayer();
  await request(app).post("/api/player/resubmit").expect(401);
  await resubmit(admin, data).expect(403);
  await client.post("/api/player/resubmit").expect(400);
  const other = request.agent(app).set("Origin", "http://localhost:5173");
  const otherData = payload();
  await register(other, otherData);
  await resubmit(other, { ...data, _id: player._id }).expect(409);
  await resubmit(client, { ...data, phone: otherData.phone }).expect(400);
  assert.equal((await Player.findById(player._id)).phone, data.phone);
  assert.equal((await Player.findById(player._id)).status, "rejected");
});

test("concurrent correction uploads create one revision and clean the losing files", async () => {
  const { client, data, player } = await rejectedPlayer();
  const before = await mongoose.connection.db
    .collection("uploads.files")
    .countDocuments();
  const key = randomUUID();
  const responses = await Promise.all([
    resubmit(client, data, 0, key, png),
    resubmit(client, data, 0, key, png),
  ]);
  assert.deepEqual(
    responses.map((r) => r.status),
    [200, 200],
  );
  assert.equal((await Player.findById(player._id)).submissionRevision, 1);
  assert.equal((await Player.findById(player._id)).notifications.length, 3);
  assert.equal(
    await mongoose.connection.db.collection("uploads.files").countDocuments(),
    before,
  );
  await admin
    .patch(`/api/admin/players/${player._id}/decision`)
    .send({
      status: "rejected",
      reason: "Still not readable.",
      submissionRevision: 1,
    })
    .expect(200);
  await resubmit(client, data, 0, randomUUID(), png).expect(409);
  assert.equal(
    await mongoose.connection.db.collection("uploads.files").countDocuments(),
    before,
  );
  await resubmit(client, data, 1, randomUUID()).expect(200);
  assert.equal((await Player.findById(player._id)).submissionRevision, 2);
});

test("invalid corrections leave the rejected profile and original images intact", async () => {
  const { client, data, player } = await rejectedPlayer();
  const before = await mongoose.connection.db
    .collection("uploads.files")
    .countDocuments();
  await resubmit(client, { ...data, age: "200" }).expect(400);
  await resubmit(
    client,
    data,
    0,
    randomUUID(),
    Buffer.from("not-an-image"),
  ).expect(400);
  const current = await Player.findById(player._id);
  assert.equal(current.status, "rejected");
  assert.equal(current.paymentProofId.toString(), player.paymentProofId);
  assert.equal(
    await mongoose.connection.db.collection("uploads.files").countDocuments(),
    before,
  );
});

test("existing rejected applications can be corrected after new registration closes", async () => {
  const { data, player } = await rejectedPlayer();
  const closed = createApp({
    env,
    now: () => new Date("2026-12-22T12:00:00+05:30"),
  });
  const client = request.agent(closed).set("Origin", "http://localhost:5173");
  await client
    .post("/api/auth/login")
    .send({ phone: data.phone, password: data.password })
    .expect(200);
  await resubmit(client, data).expect(200);
  assert.equal((await Player.findById(player._id)).status, "pending");
  await register(request.agent(closed), payload()).then((r) =>
    assert.equal(r.status, 409),
  );
});

test("auction date is admin-only, validates calendar dates and survives older settings clients", async () => {
  const current = (await admin.get("/api/admin/settings").expect(200)).body;
  const fields = {
    payeeName: current.payeeName,
    upiId: current.upiId,
    registrationMode: current.registrationMode,
  };
  await request(app)
    .put("/api/admin/settings")
    .send({ ...fields, auctionDate: "2026-12-23" })
    .expect(401);
  const player = request.agent(app).set("Origin", "http://localhost:5173");
  await register(player);
  await player
    .put("/api/admin/settings")
    .send({ ...fields, auctionDate: "2026-12-23" })
    .expect(403);
  await admin
    .put("/api/admin/settings")
    .send({ ...fields, auctionDate: "2026-12-23" })
    .expect(200);
  assert.equal(
    (await admin.get("/api/admin/settings")).body.auctionDate,
    "2026-12-23",
  );
  for (const auctionDate of ["2026-02-30", "invalid", "2026-13-01"])
    await admin
      .put("/api/admin/settings")
      .send({ ...fields, auctionDate })
      .expect(400);
  await admin.put("/api/admin/settings").send(fields).expect(200);
  assert.equal(
    (await admin.get("/api/admin/settings")).body.auctionDate,
    "2026-12-23",
  );
  await admin
    .put("/api/admin/settings")
    .send({ ...fields, auctionDate: "" })
    .expect(200);
  assert.equal((await admin.get("/api/admin/settings")).body.auctionDate, "");
});

test("admin can update the payment QR and registration availability; cross-origin writes are blocked", async () => {
  await admin
    .put("/api/admin/settings")
    .set("Origin", "https://untrusted.example")
    .send({})
    .expect(403);
  await admin
    .put("/api/admin/settings")
    .field("payeeName", "Anubhav Jha")
    .field("upiId", "8210708838sbi@axl")
    .field("registrationMode", "closed")
    .field("removeQr", "false")
    .attach("paymentQr", png, "qr.png")
    .expect(200);
  const { body } = await request(app).get("/api/config");
  assert.equal(body.registration.isOpen, false);
  assert.equal(body.payment.uploadedQr, true);
  const qr = await request(app).get("/api/payment/qr").expect(200);
  assert.deepEqual(qr.body, png);
  await admin
    .put("/api/admin/settings")
    .field("payeeName", "Anubhav Jha")
    .field("upiId", "8210708838sbi@axl")
    .field("registrationMode", "scheduled")
    .field("removeQr", "true")
    .expect(200);
  const settings = await Settings.findById("tournament");
  assert.equal(settings.qrFileId, undefined);
});

test("Ads & WhatsApp settings save separately, preserve payment settings and cache versioned ad images", async () => {
  const customMessage = `Hello from the custom send button: \u{1F3CF} \u{1F4E2}`;
  await admin
    .put("/api/admin/communication")
    .field("whatsappMessage", customMessage)
    .field("advertisementEnabled", "true")
    .field("advertisementDelaySeconds", "10")
    .field("removeAdvertisementPoster", "false")
    .attach("advertisementPoster", png, "advertisement.png")
    .expect(200);

  const communication = await admin.get("/api/admin/communication").expect(200);
  assert.equal(communication.body.whatsappMessage, customMessage);
  assert.equal(communication.body.whatsappPosterId, undefined);
  assert.ok(communication.body.advertisementPosterId);
  assert.equal(communication.body.advertisementEnabled, true);
  assert.equal(communication.body.advertisementDelaySeconds, 10);

  const config = await request(app).get("/api/config").expect(200);
  assert.equal(config.body.advertisement.enabled, true);
  assert.match(config.body.advertisement.imageUrl, /\?v=/);
  const adPoster = await request(app)
    .get(config.body.advertisement.imageUrl)
    .expect(200);
  assert.equal(adPoster.headers["content-type"], "image/png");
  assert.match(
    adPoster.headers["cache-control"],
    /public, max-age=31536000, s-maxage=31536000, immutable/,
  );

  await admin
    .put("/api/admin/settings")
    .field("payeeName", "Updated Tournament Payee")
    .field("upiId", "updated@bank")
    .field("registrationMode", "scheduled")
    .field("removeQr", "false")
    .expect(200);
  const afterPaymentSave = await admin
    .get("/api/admin/communication")
    .expect(200);
  assert.equal(afterPaymentSave.body.whatsappMessage, customMessage);
  assert.equal(
    String(afterPaymentSave.body.advertisementPosterId),
    String(communication.body.advertisementPosterId),
  );
});

test("owner submissions enforce eight seats, including concurrent requests and corrections", async () => {
  const oldSettings = await OwnerSettings.findById("owner").lean();
  const originalIds = (await Owner.find().select("_id")).map(
    (owner) => owner._id,
  );
  const active = { status: { $in: ["pending", "approved"] } };
  const submit = (phone) =>
    request(app)
      .post("/api/owners/registrations")
      .field("name", "Capacity Owner")
      .field("teamName", "Capacity Team")
      .field("age", "25")
      .field("phone", phone)
      .field("address", "Tenughat, Bokaro, Jharkhand 829123")
      .field("declaration", "true")
      .attach("photo", png, "owner.png")
      .attach("paymentProof", png, "proof.png");
  const decide = (owner, status, revision = 0) =>
    admin.patch(`/api/admin/owners/${owner._id}/decision`).send({
      status,
      reason: "Payment is unreadable",
      submissionRevision: revision,
    });
  const config = async () =>
    (await request(app).get("/api/owners/config").expect(200)).body
      .registration;
  try {
    await OwnerSettings.updateOne(
      { _id: "owner" },
      {
        $set: {
          registrationMode: "open",
          payeeName: "Owner Payee",
          upiId: "owner@bank",
        },
      },
    );
    // Existing registrations without slot numbers must also consume capacity.
    const count = await Owner.countDocuments(active);
    for (let index = count; index < 7; index += 1) {
      await Owner.create({
        name: "Legacy Owner",
        age: 25,
        phone: `985000000${index}`,
        address: "Tenughat, Bokaro, Jharkhand",
        photoId: new mongoose.Types.ObjectId(),
        paymentProofId: new mongoose.Types.ObjectId(),
      });
    }
    assert.equal((await config()).remaining, 1);
    const results = await Promise.all([
      submit("9840000001"),
      submit("9840000002"),
      submit("9840000003"),
    ]);
    assert.equal(results.filter((result) => result.status === 201).length, 1);
    assert.equal(results.filter((result) => result.status === 409).length, 2);
    assert.equal(await Owner.countDocuments(active), 8);
    assert.equal((await config()).isOpen, false);
    assert.equal((await config()).remaining, 0);
    assert.match((await config()).message, /8825170314/);
    const winner = results.find((result) => result.status === 201).body;
    const owner = await Owner.findOne({
      registrationId: winner.registrationId,
    });
    await decide(owner, "rejected").expect(200);
    assert.equal((await config()).isOpen, true);
    assert.equal((await config()).remaining, 1);
    await decide(owner, "rejected").expect(409);
    assert.equal((await config()).remaining, 1);
    const correction = (
      await admin
        .post(`/api/admin/owners/${owner._id}/correction-link`)
        .expect(200)
    ).body;
    await submit("9840000004").expect(201);
    const correct = () =>
      request(app)
        .post(`/api/owners/registrations/${owner.registrationId}/correction`)
        .set("X-Owner-Correction-Token", correction.token)
        .set("Idempotency-Key", randomUUID())
        .field("name", owner.name)
        .field("teamName", owner.teamName)
        .field("age", "25")
        .field("phone", owner.phone)
        .field("address", owner.address)
        .field("declaration", "true")
        .field("submissionRevision", "0");
    await correct().expect(409);
    const replacement = await Owner.findOne({ phone: "9840000004" });
    await decide(replacement, "rejected").expect(200);
    await correct().expect(200);
    await decide(owner, "approved", 1).expect(200);
    assert.equal((await config()).remaining, 0);
    assert.equal((await config()).isOpen, false);
    await submit("9840000005").expect(409);
    assert.equal(await Owner.countDocuments(active), 8);
  } finally {
    await Owner.deleteMany({ _id: { $nin: originalIds } });
    const { _id, ...settings } = oldSettings;
    await OwnerSettings.updateOne({ _id }, { $set: settings });
  }
});
