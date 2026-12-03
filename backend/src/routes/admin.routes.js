import { Router } from "express";
import { createAuthController } from "../controllers/auth.controller.js";
import { runWork } from "../middleware/work-limit.middleware.js";
import {
  getAdminSummary,
  listPlayers,
  getPlayerDetails,
  reviewPlayer,
} from "../controllers/admin.controller.js";
import {
  getSettings,
  updateSettings,
} from "../controllers/settings.controller.js";
import { requireAdmin } from "../middleware/auth.middleware.js";
import { upload } from "../middleware/upload.middleware.js";
import {
  getCommunicationSettings,
  updateCommunicationSettings,
} from "../controllers/communication.controller.js";
import { boundedUpload } from "../middleware/registration.middleware.js";
import {
  getOwnerSettings,
  updateOwnerSettings,
  getOwnerSummary,
  listOwners,
  reviewOwner,
  createOwnerCorrectionLink,
} from "../controllers/owner.controller.js";
import {
  createSearchLimiter,
  createFileLimiter,
} from "../middleware/rate-limit.middleware.js";

export function createAdminRouter({
  requireUser,
  session,
  loginLimiter,
  workGate,
  env,
}) {
  const router = Router();
  router.post(
    "/login",
    loginLimiter,
    workGate,
    runWork(createAuthController(session, env).loginAdmin),
  );
  router.use(requireUser, requireAdmin);
  router.use((req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });
  router.get("/summary", getAdminSummary);
  router.get("/metrics", (req, res) =>
    res.json(req.app.locals.observation.snapshot()),
  );
  router.get("/players", createSearchLimiter(env), listPlayers);
  router.get("/owners/settings", getOwnerSettings);
  router.put(
    "/owners/settings",
    createFileLimiter(env),
    boundedUpload,
    workGate,
    upload.single("paymentQr"),
    runWork(updateOwnerSettings),
  );
  router.get("/owners/summary", getOwnerSummary);
  router.get("/owners", createSearchLimiter(env), listOwners);
  router.patch("/owners/:id/decision", reviewOwner);
  router.post("/owners/:id/correction-link", createOwnerCorrectionLink);
  router.get("/players/:id", getPlayerDetails);
  router.patch("/players/:id/decision", reviewPlayer);
  router.get("/settings", getSettings);
  router.get("/communication", getCommunicationSettings);
  router.put(
    "/communication",
    createFileLimiter(env),
    boundedUpload,
    workGate,
    upload.fields([{ name: "advertisementPoster", maxCount: 1 }]),
    runWork(updateCommunicationSettings),
  );
  router.put(
    "/settings",
    createFileLimiter(env),
    boundedUpload,
    workGate,
    upload.single("paymentQr"),
    runWork(updateSettings),
  );
  return router;
}
