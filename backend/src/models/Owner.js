import mongoose from "mongoose";
import { randomUUID } from "node:crypto";

const { Schema } = mongoose;
const ownerSchema = new Schema(
  {
    registrationId: {
      type: String,
      unique: true,
      default: () => `OWN-${randomUUID().slice(0, 8).toUpperCase()}`,
    },
    name: { type: String, required: true },
    teamName: { type: String, trim: true, maxlength: 100, default: "" },
    age: { type: Number, required: true },
    phone: { type: String, required: true, unique: true },
    address: { type: String, required: true },
    photoId: { type: Schema.Types.ObjectId, required: true },
    paymentProofId: { type: Schema.Types.ObjectId, required: true },
    photoEditTokenHash: { type: String, select: false },
    photoEditExpiresAt: Date,
    correctionTokenHash: { type: String, select: false },
    correctionExpiresAt: Date,
    submissionRevision: { type: Number, default: 0 },
    lastResubmissionKey: { type: String, select: false },
    paymentAmount: { type: Number, default: 1600 },
    registrationSeat: { type: Number, min: 1, max: 8 },
    status: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "pending",
      index: true,
    },
    rejectionReason: { type: String, default: "" },
    reviewedAt: Date,
    reviewedBy: { type: Schema.Types.ObjectId, ref: "Admin" },
  },
  { timestamps: true },
);
ownerSchema.index({ createdAt: -1 });
ownerSchema.index(
  { registrationSeat: 1 },
  {
    unique: true,
    partialFilterExpression: {
      registrationSeat: { $type: "number" },
      status: { $in: ["pending", "approved"] },
    },
  },
);
export const Owner =
  mongoose.models.Owner || mongoose.model("Owner", ownerSchema);
