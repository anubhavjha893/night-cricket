import mongoose from "mongoose";

const { Schema } = mongoose;
const schema = new Schema(
  {
    _id: { type: String, default: "owner" },
    registrationMode: {
      type: String,
      enum: ["scheduled", "open", "closed"],
      default: "closed",
    },
    opensAt: { type: String, default: "" },
    closesAt: { type: String, default: "" },
    payeeName: { type: String, default: "" },
    upiId: { type: String, default: "" },
    qrFileId: Schema.Types.ObjectId,
    approvalMessage: {
      type: String,
      default:
        "Namaste {{name}}, congratulations! Your owner registration ({{registrationId}}) for UGM Cricket Season 2 has been approved. We will contact you soon on this WhatsApp number. — Tournament Organising Committee",
    },
    rejectionMessage: {
      type: String,
      default:
        "Namaste {{name}}, your owner registration ({{registrationId}}) for UGM Cricket Season 2 could not be approved. Reason: {{reason}}. Please contact the organisers for assistance. — Tournament Organising Committee",
    },
  },
  { timestamps: true },
);
export const OwnerSettings =
  mongoose.models.OwnerSettings || mongoose.model("OwnerSettings", schema);
