import React, { useEffect, useRef, useState } from "react";
import { Camera, Download, RefreshCw } from "lucide-react";
import { Alert } from "./Alert";
import { SaveFeedback } from "./SaveFeedback";
import { FileUpload } from "../forms/FileUpload";
import { api } from "../../services/api";
import {
  drawOwnerReceipt,
  loadOwnerReceiptFonts,
  OWNER_GROUND_ART,
  RECEIPT_HEIGHT,
  RECEIPT_WIDTH,
} from "../../utils/ownerReceipt";
import "../../styles/owner-receipt.css";

export function OwnerReceipt({ receipt, onPhotoUpdated }) {
  const canvas = useRef(null);
  const [state, setState] = useState("loading");
  const [photoFailed, setPhotoFailed] = useState(false);
  const [downloadError, setDownloadError] = useState("");
  const [downloading, setDownloading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState(false);
  const [replacement, setReplacement] = useState(null);
  const [editError, setEditError] = useState("");
  const [editBusy, setEditBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);

  useEffect(() => {
    let active = true;
    let photoUrl;
    setState("loading");
    setPhotoFailed(false);
    setDownloadError("");
    async function render() {
      const ground = new Image();
      ground.src = OWNER_GROUND_ART;
      const artReady = ground.decode();
      const fontReady = loadOwnerReceiptFonts();
      let photo = null;
      if (receipt.photo) {
        try {
          photoUrl = URL.createObjectURL(receipt.photo);
          photo = new Image();
          photo.src = photoUrl;
          await photo.decode();
        } catch {
          photo = null;
          if (active) setPhotoFailed(true);
        }
      } else if (active) setPhotoFailed(true);
      await Promise.all([artReady, fontReady]);
      if (!active) return;
      drawOwnerReceipt(canvas.current, {
        name: receipt.name,
        teamName: receipt.teamName,
        photo,
        ground,
      });
      setState("ready");
    }
    render()
      .catch(() => {
        if (active) setState("failed");
      })
      .finally(() => {
        if (photoUrl) URL.revokeObjectURL(photoUrl);
      });
    return () => {
      active = false;
    };
  }, [receipt, attempt]);

  async function download() {
    if (state !== "ready" || downloading) return;
    setDownloading(true);
    setDownloadError("");
    try {
      const blob = await new Promise((resolve, reject) =>
        canvas.current.toBlob(
          (value) =>
            value ? resolve(value) : reject(new Error("PNG export failed.")),
          "image/png",
        ),
      );
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${receipt.registrationId}-owner-registration-receipt.png`;
      document.body.append(link);
      link.click();
      link.remove();
      setFeedback({
        tone: "success",
        message: "Receipt PNG download started.",
      });
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch {
      setDownloadError("Receipt download failed. Please try again.");
    } finally {
      setDownloading(false);
    }
  }

  async function savePhoto(event) {
    event.preventDefault();
    if (!replacement || editBusy) return;
    setEditBusy(true);
    setEditError("");
    try {
      const body = new FormData();
      body.append("photo", replacement);
      const result = await api(
        `/owners/registrations/${receipt.registrationId}/photo`,
        {
          method: "PUT",
          body,
          headers: { "X-Owner-Edit-Token": receipt.photoEditToken },
        },
      );
      onPhotoUpdated(result.photoId, replacement);
      setEditing(false);
      setReplacement(null);
      setFeedback({
        tone: "success",
        message: "Saved photo updated. Your receipt now uses the new image.",
      });
    } catch (problem) {
      setEditError(problem.message);
    } finally {
      setEditBusy(false);
    }
  }

  return (
    <div className="owner-receipt">
      <SaveFeedback feedback={feedback} onClose={() => setFeedback(null)} />
      <canvas
        ref={canvas}
        width={RECEIPT_WIDTH}
        height={RECEIPT_HEIGHT}
        role="img"
        aria-label={`Urmila Gupta Memorial Cricket Tournament Season 2. Team Owner Registration. Team ${receipt.teamName || "Team owner"}. Applicant ${receipt.name}. Registration submitted. Venue — Tenughat Golden Jubilee Ground.`}
        hidden={state !== "ready"}
      />
      {state !== "ready" && (
        <div className="owner-receipt-placeholder" role="status">
          {state === "failed" ? (
            <>
              Receipt preview could not load.{" "}
              <button
                type="button"
                className="inline-button"
                onClick={() => setAttempt((value) => value + 1)}
              >
                Retry preview
              </button>
            </>
          ) : (
            "Preparing your receipt…"
          )}
        </div>
      )}
      {photoFailed && state === "ready" && (
        <div className="owner-receipt-photo-note" role="status">
          Photo could not be shown, so the receipt uses your initials.{" "}
          <button
            type="button"
            className="inline-button"
            onClick={() => setAttempt((value) => value + 1)}
          >
            <RefreshCw size={14} /> Retry photo
          </button>
        </div>
      )}
      {downloadError && <Alert>{downloadError}</Alert>}
      <button
        type="button"
        className="button owner-receipt-download"
        disabled={state !== "ready" || downloading}
        onClick={download}
      >
        <Download size={19} />{" "}
        {downloading ? "Preparing PNG…" : "Download receipt"}
      </button>
      {receipt.photoEditToken && (
        <button
          type="button"
          className="button button-secondary owner-receipt-change"
          onClick={() => {
            setEditing((value) => !value);
            setEditError("");
          }}
        >
          <Camera size={18} />{" "}
          {editing ? "Cancel photo change" : "Change image"}
        </button>
      )}
      {editing && (
        <form className="owner-receipt-editor" onSubmit={savePhoto}>
          <h2>Change receipt photo</h2>
          <p>
            Your new photo will be saved to the owner application before this
            receipt changes.
          </p>
          <FileUpload
            id="owner-replacement-photo"
            label="New profile photo"
            portrait
            file={replacement}
            error={editError}
            onChange={(file, message) => {
              setReplacement(file);
              setEditError(message);
            }}
          />
          <button className="button" disabled={!replacement || editBusy}>
            {editBusy ? "Saving image…" : "Save new image"}
          </button>
        </form>
      )}
    </div>
  );
}
