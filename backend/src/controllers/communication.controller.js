import { Settings } from "../models/Settings.js";
import { checkImage, deleteImage, saveImage } from "../services/file.service.js";

export async function getCommunicationSettings(req, res) {
  const settings = await Settings.findById("tournament")
    .select("whatsappMessage advertisementEnabled advertisementDelaySeconds advertisementPosterId updatedAt")
    .lean();
  res.json(settings || {});
}

export async function updateCommunicationSettings(req, res) {
  const old = await Settings.findById("tournament");
  if (!old) return res.status(503).json({ message: "Settings are unavailable." });

  const message = String(req.body.whatsappMessage ?? old.whatsappMessage ?? "").trim();
  if (message.length > 3000)
    return res.status(400).json({ message: "WhatsApp message must be 3,000 characters or fewer." });

  const enabledValue = req.body.advertisementEnabled;
  if (enabledValue !== undefined && !["true", "false"].includes(String(enabledValue)))
    return res.status(400).json({ message: "Choose whether the advertisement is enabled." });
  const delayValue = req.body.advertisementDelaySeconds;
  const delay = delayValue === undefined ? old.advertisementDelaySeconds ?? 5 : Number(delayValue);
  if (!Number.isInteger(delay) || delay < 0 || delay > 60)
    return res.status(400).json({ message: "Advertisement delay must be between 0 and 60 seconds." });

  const uploaded = req.files || {};
  const removeAdvertisement = req.body.removeAdvertisementPoster === "true";
  let advertisementPosterId;
  try {
    if (uploaded.advertisementPoster?.[0])
      advertisementPosterId = await saveImage(
        await checkImage(uploaded.advertisementPoster[0], "Advertisement poster"),
        "advertisement-poster",
      );

    const enabled = enabledValue === undefined ? Boolean(old.advertisementEnabled) : enabledValue === "true";
    const willHaveAdvertisement = Boolean(
      advertisementPosterId || (old.advertisementPosterId && !removeAdvertisement),
    );
    if (enabled && !willHaveAdvertisement)
      throw Object.assign(new Error("Upload an advertisement poster before enabling it."), { status: 400 });

    const update = {
      whatsappMessage: message,
      advertisementEnabled: enabled,
      advertisementDelaySeconds: delay,
    };
    if (advertisementPosterId) update.advertisementPosterId = advertisementPosterId;
    const query = { $set: update };
    const unset = {};
    if (!advertisementPosterId && removeAdvertisement) unset.advertisementPosterId = 1;
    if (Object.keys(unset).length) query.$unset = unset;

    const settings = await Settings.findOneAndUpdate(
      { _id: "tournament", updatedAt: old.updatedAt },
      query,
      { returnDocument: "after" },
    );
    if (!settings)
      throw Object.assign(new Error("Settings changed during this update. Refresh and try again."), { status: 409 });

    if ((advertisementPosterId || removeAdvertisement) && old.advertisementPosterId)
      await deleteImage(old.advertisementPosterId);
    res.json({ message: "Ads & WhatsApp settings saved.", settings });
  } catch (error) {
    await deleteImage(advertisementPosterId);
    throw error;
  }
}
