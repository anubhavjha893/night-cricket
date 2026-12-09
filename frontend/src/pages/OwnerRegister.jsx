import React, { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CalendarDays, CheckCircle2, Trophy, X } from "lucide-react";
import { api, API_BASE } from "../services/api";
import { Alert } from "../components/common/Alert";
import { Loading } from "../components/common/Loading";
import { OwnerRegistrationFlow } from "../components/forms/OwnerRegistrationFlow";
import { OwnerReceipt } from "../components/common/OwnerReceipt";
import "../styles/owner-registration.css";

export function OwnerRegister() {
  const [searchParams] = useSearchParams();
  const correctionId = searchParams.get("correct");
  const correctionToken = searchParams.get("token");
  const [config, setConfig] = useState(null);
  const [correction, setCorrection] = useState(null);
  const [existingPhoto, setExistingPhoto] = useState(null);
  const [photoError, setPhotoError] = useState("");
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState(null);
  const [showSuccess, setShowSuccess] = useState(false);
  const modalButton = useRef(null);

  useEffect(() => {
    api("/owners/config")
      .then(setConfig)
      .catch((problem) => setError(problem.message));
  }, []);
  useEffect(() => {
    if (!correctionId) return;
    if (!correctionToken) {
      setError(
        "This correction link is incomplete. Ask the organisers for a new link.",
      );
      return;
    }
    const headers = { "X-Owner-Correction-Token": correctionToken };
    api(
      `/owners/registrations/${encodeURIComponent(correctionId)}/correction`,
      { headers },
    )
      .then((result) => {
        setCorrection(result);
        loadSavedPhoto();
      })
      .catch((problem) => setError(problem.message));
  }, [correctionId, correctionToken]);
  async function loadSavedPhoto() {
    setPhotoError("");
    try {
      const response = await fetch(
        `${API_BASE}/api/owners/registrations/${encodeURIComponent(correctionId)}/correction/photo`,
        { headers: { "X-Owner-Correction-Token": correctionToken } },
      );
      if (!response.ok) throw new Error("Photo unavailable");
      setExistingPhoto(
        new File([await response.blob()], "saved-owner-photo.png", {
          type: response.headers.get("content-type") || "image/png",
        }),
      );
    } catch {
      setPhotoError(
        "Saved photo preview is unavailable. You can continue or retry loading it.",
      );
    }
  }
  useEffect(() => {
    if (!showSuccess) return;
    modalButton.current?.focus();
    const close = (event) => {
      if (event.key === "Escape") setShowSuccess(false);
    };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [showSuccess]);
  function onSubmitted(result, photo) {
    setReceipt({
      registrationId: result.registrationId,
      name: result.name,
      teamName: result.teamName,
      photoId: result.photoId,
      photoEditToken: result.photoEditToken,
      photo,
    });
    setShowSuccess(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  if (receipt)
    return (
      <section className="wrap page-space owner-receipt-page">
        <p className="eyebrow">
          {correctionId
            ? "OWNER CORRECTION RECEIVED"
            : "OWNER REGISTRATION RECEIVED"}
        </p>
        <h1 className="page-title">Your registration receipt</h1>
        <p>
          Registration submitted. Your details are saved for organiser review.
          We’ll contact you soon on your WhatsApp number.
        </p>
        <OwnerReceipt
          receipt={receipt}
          onPhotoUpdated={(photoId, photo) =>
            setReceipt((current) => ({ ...current, photoId, photo }))
          }
        />
        <Link className="text-link" to="/">
          Back to tournament
        </Link>
        {showSuccess && (
          <div className="owner-success-overlay" role="presentation">
            <div
              className="owner-success-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="owner-success-title"
            >
              <button
                type="button"
                className="owner-success-close"
                aria-label="Close confirmation"
                onClick={() => setShowSuccess(false)}
              >
                <X size={19} />
              </button>
              <CheckCircle2 size={50} aria-hidden="true" />
              <p className="eyebrow">APPLICATION SAVED</p>
              <h2 id="owner-success-title">Registration submitted</h2>
              <p>
                Your owner application is saved. The organisers will review your
                details and payment proof, then contact you on WhatsApp.
              </p>
              <strong>{receipt.registrationId}</strong>
              <button
                type="button"
                ref={modalButton}
                className="button"
                onClick={() => setShowSuccess(false)}
              >
                View receipt
              </button>
            </div>
          </div>
        )}
      </section>
    );
  return (
    <section className="wrap page-space owner-layout">
      <div className="dashboard-heading owner-heading">
        <div>
          <p className="eyebrow">UGM CRICKET · SEASON 2</p>
          <h1 className="page-title">
            Owner <em>registration.</em>
          </h1>
          <p>Step into the game as a team owner.</p>
        </div>
        <span className="owner-fee-pill">
          OWNER ENTRY <strong>₹1600</strong>
        </span>
      </div>
      {error && <Alert>{error}</Alert>}
      {!config || (correctionId && !correction && !error) ? (
        !error && <Loading>Checking owner registration…</Loading>
      ) : correctionId && !correction ? null : !correctionId &&
        !config.registration.isOpen ? (
        <div className="panel owner-closed-card">
          <div className="owner-closed-copy">
            <span className="owner-status-pill">
              <span aria-hidden="true" /> REGISTRATION UPDATE
            </span>
            <h2>
              <span>Owner registration</span>
              <em>is closed.</em>
            </h2>
            <p>{config.registration.message}</p>
            {config.registration.isFull && (
              <a className="text-link" href="tel:8825170314">
                Contact committee: 8825170314
              </a>
            )}
            <div className="owner-closed-note">
              <CalendarDays size={21} aria-hidden="true" />
              <span>
                Check this page for the next registration update from the
                organisers.
              </span>
            </div>
            <Link className="button owner-back-button" to="/">
              Back to tournament
            </Link>
          </div>
          <div className="owner-closed-art" aria-hidden="true">
            <div className="owner-orbit owner-orbit-outer" />
            <div className="owner-orbit owner-orbit-inner" />
            <div className="owner-ball">
              <span className="owner-ball-seam" />
            </div>
            <span className="owner-art-mark">
              <Trophy size={24} />
            </span>
            <span className="owner-art-caption">THE NEXT INNINGS AWAITS</span>
          </div>
        </div>
      ) : (
        <>
          {photoError && (
            <div className="owner-photo-retry">
              <Alert>{photoError}</Alert>
              <button
                type="button"
                className="button button-secondary"
                onClick={loadSavedPhoto}
              >
                Retry photo preview
              </button>
            </div>
          )}
          <OwnerRegistrationFlow
            config={config}
            onSubmitted={onSubmitted}
            correction={correction}
            correctionToken={correctionToken}
            existingPhoto={existingPhoto}
          />
        </>
      )}
    </section>
  );
}
