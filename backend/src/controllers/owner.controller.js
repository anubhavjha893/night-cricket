import { z } from "zod";
import { Owner, OwnerSettings } from "../models/index.js";
import { phoneSchema } from "../validators/common.schema.js";
import {
  checkImage,
  saveImage,
  deleteImage,
  sendImage,
} from "../services/file.service.js";
import { paymentQr } from "../services/qr.service.js";
import { fail } from "../utils/http-error.js";
import { idIsValid } from "../utils/object-id.js";
import { createHash, randomBytes } from "node:crypto";
import {
  ownerCapacity,
  withOwnerSeat,
  OWNER_FULL_MESSAGE,
} from "../services/owner-capacity.service.js";

const dateTime = z.string().refine((value) => {
  if (!value) return true;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return false;
  const [year, month, day, hour, minute] = value.match(/\d+/g).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day &&
    hour < 24 &&
    minute < 60
  );
}, "Enter a valid date and time.");
const settingsSchema = z
  .object({
    registrationMode: z.enum(["scheduled", "open", "closed"]),
    opensAt: dateTime,
    closesAt: dateTime,
    payeeName: z.string().trim().max(100),
    upiId: z.union([
      z.literal(""),
      z
        .string()
        .trim()
        .regex(/^[\w.\-]{2,256}@[a-zA-Z0-9.\-]{2,64}$/),
    ]),
    approvalMessage: z.string().trim().min(10).max(2000),
    rejectionMessage: z.string().trim().min(10).max(2000),
    removeQr: z.enum(["true", "false"]).default("false"),
  })
  .refine(
    (data) =>
      data.registrationMode !== "scheduled" ||
      (data.opensAt &&
        data.closesAt &&
        Date.parse(`${data.opensAt}:00+05:30`) <
          Date.parse(`${data.closesAt}:00+05:30`)),
    "Set an opening date before the closing date.",
  )
  .refine(
    (data) => data.registrationMode === "closed" || Boolean(data.payeeName),
    "Enter the owner payment recipient name.",
  );
const registrationSchema = z.object({
  name: z.string().trim().min(2).max(100),
  teamName: z.string().trim().min(2).max(100),
  age: z.coerce.number().int().min(18).max(100),
  phone: phoneSchema,
  address: z.string().trim().min(10).max(1000),
  declaration: z.literal("true"),
});
const decisionSchema = z.object({
  status: z.enum(["approved", "rejected"]),
  reason: z.string().trim().max(1000).default(""),
  submissionRevision: z.coerce.number().int().min(0),
});
const correctionSchema = registrationSchema.extend({
  submissionRevision: z.coerce.number().int().min(0),
});
function ownerRevisionFilter(revision) {
  if (revision === 0)
    return {
      $or: [
        { submissionRevision: 0 },
        { submissionRevision: { $exists: false } },
      ],
    };
  return { submissionRevision: revision };
}
const tokenPattern = /^[a-f0-9]{64}$/;
const correctionKeyPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function correctionOwner(req) {
  const token = req.get("X-Owner-Correction-Token");
  if (
    !tokenPattern.test(token || "") ||
    !/^OWN-[A-F0-9]{8}$/.test(req.params.registrationId)
  )
    throw fail(403, "This correction link is invalid or has expired.");
  const owner = await Owner.findOne({
    registrationId: req.params.registrationId,
    correctionTokenHash: createHash("sha256").update(token).digest("hex"),
    correctionExpiresAt: { $gt: new Date() },
  }).select("+lastResubmissionKey");
  if (!owner)
    throw fail(
      403,
      "This correction link is invalid or has expired. Ask the organisers for a new link.",
    );
  return owner;
}

export async function getOwnerCorrection(req, res) {
  const owner = await correctionOwner(req);
  if (owner.status !== "rejected")
    throw fail(409, "This registration is no longer awaiting corrections.");
  res.json({
    registrationId: owner.registrationId,
    name: owner.name,
    teamName: owner.teamName || "",
    age: owner.age,
    phone: owner.phone,
    address: owner.address,
    rejectionReason: owner.rejectionReason,
    submissionRevision: owner.submissionRevision || 0,
    hasPhoto: Boolean(owner.photoId),
    hasPaymentProof: Boolean(owner.paymentProofId),
  });
}

export async function getOwnerCorrectionPhoto(req, res) {
  const owner = await correctionOwner(req);
  if (owner.status !== "rejected")
    throw fail(409, "This registration is no longer awaiting corrections.");
  return sendImage(owner.photoId, res);
}

export async function resubmitOwner(req, res) {
  const owner = await correctionOwner(req);
  const key = req.get("Idempotency-Key");
  if (!correctionKeyPattern.test(key || ""))
    throw fail(400, "Reopen the correction form and try again.");
  if (owner.status === "pending" && owner.lastResubmissionKey === key)
    return res.json({
      registrationId: owner.registrationId,
      name: owner.name,
      teamName: owner.teamName,
      photoId: owner.photoId,
      status: "pending",
      message: "Corrected owner registration submitted for review.",
    });
  if (owner.status !== "rejected")
    throw fail(409, "Only rejected owner registrations can be corrected.");
  const parsed = correctionSchema.safeParse(req.body);
  if (!parsed.success)
    return res.status(400).json({
      message: "Check your corrected owner details.",
      errors: parsed.error.flatten().fieldErrors,
    });
  if (parsed.data.phone !== owner.phone)
    throw fail(
      400,
      "The original WhatsApp number cannot be changed here. Contact the organisers for help.",
    );
  if (parsed.data.submissionRevision !== (owner.submissionRevision || 0))
    throw fail(
      409,
      "This registration changed. Reopen the correction link for the latest details.",
    );
  const photo = req.files?.photo?.[0]
    ? await checkImage(req.files.photo[0], "Profile photo")
    : null;
  const proof = req.files?.paymentProof?.[0]
    ? await checkImage(req.files.paymentProof[0], "Payment screenshot")
    : null;
  const saved = [];
  let committed = false;
  try {
    const photoId = photo
      ? await saveImage(photo, "owner-photo")
      : owner.photoId;
    if (photo) saved.push(photoId);
    const paymentProofId = proof
      ? await saveImage(proof, "owner-payment-proof")
      : owner.paymentProofId;
    if (proof) saved.push(paymentProofId);
    const photoEditToken = randomBytes(32).toString("hex");
    const updated = await withOwnerSeat((registrationSeat) =>
      Owner.findOneAndUpdate(
        {
          _id: owner._id,
          status: "rejected",
          ...ownerRevisionFilter(parsed.data.submissionRevision),
          photoId: owner.photoId,
          paymentProofId: owner.paymentProofId,
        },
        {
          $set: {
            name: parsed.data.name,
            teamName: parsed.data.teamName,
            age: parsed.data.age,
            address: parsed.data.address,
            photoId,
            paymentProofId,
            status: "pending",
            registrationSeat,
            rejectionReason: "",
            lastResubmissionKey: key,
            photoEditTokenHash: createHash("sha256")
              .update(photoEditToken)
              .digest("hex"),
            photoEditExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          },
          $unset: { reviewedAt: 1, reviewedBy: 1 },
          $inc: { submissionRevision: 1 },
        },
        { returnDocument: "after", runValidators: true },
      ),
    );
    if (!updated) {
      const current = await Owner.findById(owner._id).select(
        "+lastResubmissionKey",
      );
      if (
        current?.status === "pending" &&
        current.lastResubmissionKey === key
      ) {
        await Promise.all(saved.map((id) => deleteImage(id)));
        return res.json({
          registrationId: current.registrationId,
          name: current.name,
          teamName: current.teamName,
          photoId: current.photoId,
          status: "pending",
          message: "Corrected owner registration submitted for review.",
        });
      }
      throw fail(
        409,
        "This registration changed during editing. Reopen the correction link.",
      );
    }
    committed = true;
    await Promise.all(
      [photo && owner.photoId, proof && owner.paymentProofId]
        .filter(Boolean)
        .map((id) => deleteImage(id)),
    );
    res.json({
      registrationId: updated.registrationId,
      name: updated.name,
      teamName: updated.teamName,
      photoId: updated.photoId,
      photoEditToken,
      status: "pending",
      message: "Corrected owner registration submitted for review.",
    });
  } catch (error) {
    if (!committed) await Promise.all(saved.map((id) => deleteImage(id)));
    throw error;
  }
}

export async function createOwnerCorrectionLink(req, res) {
  if (!idIsValid(req.params.id)) throw fail(404, "Owner not found.");
  const token = randomBytes(32).toString("hex");
  const owner = await Owner.findOneAndUpdate(
    { _id: req.params.id, status: "rejected" },
    {
      $set: {
        correctionTokenHash: createHash("sha256").update(token).digest("hex"),
        correctionExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      },
    },
    { returnDocument: "after" },
  );
  if (!owner)
    throw fail(
      409,
      "Only rejected owner registrations can receive a correction link.",
    );
  res.json({ registrationId: owner.registrationId, token });
}

function windowFor(settings, now) {
  const start = settings.opensAt
    ? Date.parse(`${settings.opensAt}:00+05:30`)
    : NaN;
  const end = settings.closesAt
    ? Date.parse(`${settings.closesAt}:00+05:30`)
    : NaN;
  const time = now.getTime();
  const isOpen =
    settings.registrationMode === "open" ||
    (settings.registrationMode === "scheduled" && time >= start && time < end);
  return {
    isOpen,
    message: isOpen
      ? "Owner registration is open."
      : settings.registrationMode === "scheduled" && time < start
        ? "Owner registration opens soon."
        : "Owner registration is currently closed.",
  };
}

export async function getOwnerConfig(req, res) {
  const settings = await OwnerSettings.findById("owner").lean();
  if (!settings) throw fail(503, "Owner registration is being configured.");
  const capacity = await ownerCapacity();
  const registration = windowFor(settings, req.ownerNow());
  res.json({
    fee: 1100,
    registration: {
      ...registration,
      ...capacity,
      ...(capacity.isFull
        ? { isOpen: false, message: OWNER_FULL_MESSAGE }
        : {}),
    },
    payment: {
      configured: Boolean(settings.qrFileId || settings.upiId),
      uploadedQr: Boolean(settings.qrFileId),
      payeeName: settings.payeeName,
      upiId: settings.upiId,
      qrUrl: "/api/owners/payment/qr",
    },
  });
}

export async function getOwnerQr(req, res) {
  const settings = await OwnerSettings.findById("owner");
  if (!settings) throw fail(503, "Owner payment is not configured.");
  if (settings.qrFileId) return sendImage(settings.qrFileId, res);
  if (!settings.upiId) throw fail(503, "Owner payment is not configured.");
  const params = new URLSearchParams({
    pa: settings.upiId,
    pn: settings.payeeName,
    am: "1100",
    cu: "INR",
    tn: "UGM owner registration",
  });
  res.type("png").send(await paymentQr(params));
}

export async function registerOwner(req, res) {
  const settings = await OwnerSettings.findById("owner");
  if (!settings || !windowFor(settings, req.ownerNow()).isOpen)
    throw fail(409, "Owner registration is currently closed.");
  if (!settings.qrFileId && !settings.upiId)
    throw fail(503, "Owner payment is not configured.");
  if ((await ownerCapacity()).isFull) throw fail(409, OWNER_FULL_MESSAGE);
  const parsed = registrationSchema.safeParse(req.body);
  if (!parsed.success)
    return res.status(400).json({
      message: "Check your owner details.",
      errors: parsed.error.flatten().fieldErrors,
    });
  if (!req.files?.photo?.[0] || !req.files?.paymentProof?.[0])
    throw fail(400, "Profile photo and payment screenshot are required.");
  const [photo, proof] = await Promise.all([
    checkImage(req.files.photo[0], "Profile photo"),
    checkImage(req.files.paymentProof[0], "Payment screenshot"),
  ]);
  if (await Owner.exists({ phone: parsed.data.phone }))
    throw fail(
      409,
      "This mobile number already has an owner registration. Contact the organisers for help.",
    );
  let photoId, paymentProofId;
  try {
    photoId = await saveImage(photo, "owner-photo");
    paymentProofId = await saveImage(proof, "owner-payment-proof");
    const photoEditToken = randomBytes(32).toString("hex");
    const owner = await withOwnerSeat((registrationSeat) =>
      Owner.create({
        ...parsed.data,
        registrationSeat,
        declaration: undefined,
        photoId,
        paymentProofId,
        paymentAmount: 1100,
        photoEditTokenHash: createHash("sha256")
          .update(photoEditToken)
          .digest("hex"),
        photoEditExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      }),
    );
    res.status(201).json({
      registrationId: owner.registrationId,
      name: owner.name,
      teamName: owner.teamName,
      photoId: owner.photoId,
      photoEditToken,
      message: "Owner registration submitted for review.",
    });
  } catch (error) {
    await Promise.all([deleteImage(photoId), deleteImage(paymentProofId)]);
    throw error;
  }
}

export async function updateOwnerPhoto(req, res) {
  const token = req.get("X-Owner-Edit-Token");
  if (
    !/^[a-f0-9]{64}$/.test(token || "") ||
    !/^OWN-[A-F0-9]{8}$/.test(req.params.registrationId)
  )
    throw fail(403, "Photo edit link is invalid or has expired.");
  const hash = createHash("sha256").update(token).digest("hex");
  const owner = await Owner.findOne({
    registrationId: req.params.registrationId,
    photoEditTokenHash: hash,
    photoEditExpiresAt: { $gt: new Date() },
  });
  if (!owner) throw fail(403, "Photo edit link is invalid or has expired.");
  const image = await checkImage(req.file, "Owner profile photo");
  const newPhotoId = await saveImage(image, "owner-photo");
  let updated;
  try {
    updated = await Owner.findOneAndUpdate(
      {
        _id: owner._id,
        photoId: owner.photoId,
        photoEditTokenHash: hash,
        photoEditExpiresAt: { $gt: new Date() },
      },
      { $set: { photoId: newPhotoId } },
      { returnDocument: "after" },
    );
    if (!updated)
      throw fail(
        409,
        "Photo changed in another request. Refresh and try again.",
      );
  } catch (error) {
    await deleteImage(newPhotoId);
    throw error;
  }
  await deleteImage(owner.photoId);
  res.json({ photoId: updated.photoId, message: "Owner photo updated." });
}

export async function getOwnerSettings(req, res) {
  res.json(await OwnerSettings.findById("owner").lean());
}

export async function updateOwnerSettings(req, res) {
  const parsed = settingsSchema.safeParse(req.body);
  if (!parsed.success)
    return res.status(400).json({
      message: "Check the owner settings and dates.",
      errors: parsed.error.flatten().fieldErrors,
    });
  const old = await OwnerSettings.findById("owner");
  if (!old) throw fail(503, "Owner settings are unavailable.");
  if (
    !parsed.data.upiId &&
    !req.file &&
    (parsed.data.removeQr === "true" || !old.qrFileId) &&
    parsed.data.registrationMode !== "closed"
  )
    throw fail(400, "Add an owner UPI ID or QR before opening registration.");
  let newFileId;
  try {
    if (req.file)
      newFileId = await saveImage(
        await checkImage(req.file, "Owner payment QR"),
        "owner-payment-qr",
      );
    const { removeQr, ...values } = parsed.data;
    const change = { $set: { ...values } };
    if (newFileId) change.$set.qrFileId = newFileId;
    else if (removeQr === "true") change.$unset = { qrFileId: 1 };
    const settings = await OwnerSettings.findOneAndUpdate(
      { _id: "owner", updatedAt: old.updatedAt },
      change,
      { returnDocument: "after" },
    );
    if (!settings)
      throw fail(409, "Owner settings changed. Refresh and try again.");
    if ((newFileId || removeQr === "true") && old.qrFileId)
      await deleteImage(old.qrFileId);
    res.json({ message: "Owner settings saved.", settings });
  } catch (error) {
    await deleteImage(newFileId);
    throw error;
  }
}

export async function getOwnerSummary(req, res) {
  const [total, pending, approved, rejected, reapprovedAfterRejection] =
    await Promise.all([
      Owner.countDocuments(),
      Owner.countDocuments({ status: "pending" }),
      Owner.countDocuments({ status: "approved" }),
      Owner.countDocuments({ status: "rejected" }),
      Owner.countDocuments({
        status: "approved",
        submissionRevision: { $gt: 0 },
      }),
    ]);
  res.json({
    total,
    pending,
    approved,
    rejected,
    approvedCollection: approved * 1100,
    reapprovedAfterRejection,
  });
}
export async function listOwners(req, res) {
  const status = ["pending", "approved", "rejected", "reapproved"].includes(
    req.query.status,
  )
    ? req.query.status
    : undefined;
  const search = String(req.query.search || "")
    .trim()
    .slice(0, 100);
  const filter =
    status === "reapproved"
      ? { status: "approved", submissionRevision: { $gt: 0 } }
      : status
        ? { status }
        : {};
  if (search)
    filter.$or = ["name", "phone", "registrationId"].map((key) => ({
      [key]: {
        $regex: search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
        $options: "i",
      },
    }));
  const page = Number(req.query.page || 1);
  if (!Number.isSafeInteger(page) || page < 1 || page > 500)
    throw fail(400, "Page must be between 1 and 500.");
  const [owners, total] = await Promise.all([
    Owner.find(filter)
      .select(
        "registrationId name teamName age phone address photoId paymentProofId status paymentAmount rejectionReason createdAt reviewedAt submissionRevision",
      )
      .sort({ name: 1, _id: 1 })
      .skip((page - 1) * 20)
      .limit(20)
      .lean(),
    Owner.countDocuments(filter),
  ]);
  res.json({ owners, total, page, pages: Math.ceil(total / 20) });
}
export async function reviewOwner(req, res) {
  if (!idIsValid(req.params.id)) throw fail(404, "Owner not found.");
  const parsed = decisionSchema.safeParse(req.body);
  if (
    !parsed.success ||
    (parsed.data.status === "rejected" && parsed.data.reason.length < 5)
  )
    throw fail(
      400,
      "Choose a decision and give a rejection reason of at least 5 characters.",
    );
  const owner = await Owner.findOneAndUpdate(
    {
      _id: req.params.id,
      status: "pending",
      ...ownerRevisionFilter(parsed.data.submissionRevision),
    },
    {
      $set: {
        status: parsed.data.status,
        rejectionReason:
          parsed.data.status === "rejected" ? parsed.data.reason : "",
        reviewedAt: new Date(),
        reviewedBy: req.user._id,
      },
    },
    { returnDocument: "after" },
  );
  if (!owner)
    throw fail(
      409,
      "This owner application changed or was already reviewed. Refresh and review the latest details.",
    );
  res.json({
    owner,
    message: "Decision saved. Open the WhatsApp draft to notify the owner.",
  });
}
