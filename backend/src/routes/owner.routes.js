import { Router } from "express";
import { upload } from "../middleware/upload.middleware.js";
import { boundedUpload } from "../middleware/registration.middleware.js";
import {
  createSubmissionLimiter,
  createQrLimiter,
} from "../middleware/rate-limit.middleware.js";
import { runWork } from "../middleware/work-limit.middleware.js";
import {
  getOwnerConfig,
  getOwnerQr,
  registerOwner,
  updateOwnerPhoto,
  getOwnerCorrection,
  getOwnerCorrectionPhoto,
  resubmitOwner,
} from "../controllers/owner.controller.js";

export function createOwnerRouter(context) {
  const router = Router();
  router.use((req, res, next) => {
    req.ownerNow = context.now;
    next();
  });
  router.get("/config", getOwnerConfig);
  router.get("/payment/qr", createQrLimiter(context.env), getOwnerQr);
  router.get(
    "/registrations/:registrationId/correction",
    createSubmissionLimiter(context.env),
    getOwnerCorrection,
  );
  router.get(
    "/registrations/:registrationId/correction/photo",
    createSubmissionLimiter(context.env),
    getOwnerCorrectionPhoto,
  );
  router.post(
    "/registrations/:registrationId/correction",
    createSubmissionLimiter(context.env),
    boundedUpload,
    context.workGate,
    upload.fields([
      { name: "photo", maxCount: 1 },
      { name: "paymentProof", maxCount: 1 },
    ]),
    runWork(resubmitOwner),
  );
  router.post(
    "/registrations",
    createSubmissionLimiter(context.env),
    boundedUpload,
    context.workGate,
    upload.fields([
      { name: "photo", maxCount: 1 },
      { name: "paymentProof", maxCount: 1 },
    ]),
    runWork(registerOwner),
  );
  router.put(
    "/registrations/:registrationId/photo",
    createSubmissionLimiter(context.env),
    boundedUpload,
    context.workGate,
    upload.single("photo"),
    runWork(updateOwnerPhoto),
  );
  return router;
}
