import { paymentQr } from "../services/qr.service.js";
import { Settings } from "../models/Settings.js";
import { tournament } from "../config/tournament.js";
import { registrationWindow } from "../services/registration-window.service.js";
import { sendImage } from "../services/file.service.js";
import { fail } from "../utils/http-error.js";

export async function getHealth(req, res) {
  const ready = await req.app.locals.checkReadiness();
  if (!ready) res.set("Retry-After", "10");
  res
    .status(ready ? 200 : 503)
    .type("text/plain")
    .send(ready ? "health is good" : "service temporarily unavailable");
}

export function createTournamentController({ now }) {
  async function getConfig(req, res) {
    const settings = await Settings.findById("tournament");
    res.json({
      ...tournament,
      registration: registrationWindow(settings, now()),
      payment: {
        configured: Boolean(settings.qrFileId || settings.upiId),
        uploadedQr: Boolean(settings.qrFileId),
        payeeName: settings.payeeName,
        upiId: settings.upiId,
        qrUrl: settings.qrFileId || settings.upiId ? "/api/payment/qr" : null,
        amount: tournament.fee,
      },
      advertisement: {
        enabled: Boolean(settings.advertisementEnabled && settings.advertisementPosterId),
        delaySeconds: settings.advertisementDelaySeconds ?? 5,
        imageUrl: settings.advertisementEnabled && settings.advertisementPosterId
          ? `/api/advertisement/image?v=${encodeURIComponent(settings.updatedAt?.getTime?.() || "current")}`
          : null,
      },
    });
  }

  async function getPaymentQr(req, res) {
    const settings = await Settings.findById("tournament");
    if (settings.qrFileId) return sendImage(settings.qrFileId, res);
    if (!settings.upiId)
      throw fail(503, "The organiser has not configured the payment QR yet.");
    const params = new URLSearchParams({
      pa: settings.upiId,
      pn: settings.payeeName,
      am: String(tournament.fee),
      cu: "INR",
      tn: "UGM Season 2 registration",
    });
    const png = await paymentQr(params);
    res.type("png").send(png);
  }

  async function getAdvertisementImage(req, res) {
    const settings = await Settings.findById("tournament");
    if (!settings?.advertisementEnabled || !settings.advertisementPosterId) return res.sendStatus(404);
    res.set("X-Content-Type-Options", "nosniff");
    return sendImage(settings.advertisementPosterId, res, {
      cacheControl: "public, max-age=31536000, s-maxage=31536000, immutable",
    });
  }

  return { getConfig, getPaymentQr, getAdvertisementImage };
}
