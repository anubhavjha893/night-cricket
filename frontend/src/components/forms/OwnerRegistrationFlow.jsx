import React, { useRef, useState } from "react";
import {
  Check,
  Copy,
  CreditCard,
  ImagePlus,
  ReceiptText,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { api, API_BASE } from "../../services/api";
import { Alert } from "../common/Alert";
import { SaveFeedback } from "../common/SaveFeedback";
import { Field } from "./Field";
import { FileUpload } from "./FileUpload";

const steps = [
  {
    title: "Owner details",
    caption: "Tell us about yourself",
    icon: UserRound,
  },
  {
    title: "Profile photo",
    caption: "Put a face to your name",
    icon: ImagePlus,
  },
  { title: "Payment", caption: "Pay the owner entry fee", icon: CreditCard },
  {
    title: "Proof & submit",
    caption: "Review your application",
    icon: ReceiptText,
  },
];
const fieldStep = {
  name: 0,
  teamName: 0,
  age: 0,
  phone: 0,
  address: 0,
  photo: 1,
  paymentProof: 3,
  declaration: 3,
};
const fieldId = {
  name: "owner-name",
  teamName: "owner-team-name",
  age: "owner-age",
  phone: "owner-phone",
  address: "owner-address",
  photo: "owner-photo",
  paymentProof: "owner-proof",
  declaration: "owner-declaration",
};

function detailsErrors(fields) {
  const errors = {};
  if (fields.name.trim().length < 2) errors.name = "Enter your full name.";
  if (fields.teamName.trim().length < 2)
    errors.teamName = "Enter your team name.";
  const age = Number(fields.age);
  if (!Number.isInteger(age) || age < 18 || age > 100)
    errors.age = "Enter an age between 18 and 100.";
  const phone = fields.phone
    .replace(/[\s()-]/g, "")
    .replace(/^(\+91|0091)/, "");
  if (!/^[6-9]\d{9}$/.test(phone))
    errors.phone = "Enter a valid 10-digit Indian WhatsApp number.";
  if (fields.address.trim().length < 10)
    errors.address = "Enter your full address (at least 10 characters).";
  return errors;
}

export function OwnerRegistrationFlow({
  config,
  onSubmitted,
  correction,
  correctionToken,
  existingPhoto,
}) {
  const [step, setStep] = useState(0);
  const [fields, setFields] = useState({
    name: correction?.name || "",
    teamName: correction?.teamName || "",
    age: correction?.age ? String(correction.age) : "",
    phone: correction?.phone || "",
    address: correction?.address || "",
  });
  const [photo, setPhoto] = useState(null);
  const [paymentProof, setPaymentProof] = useState(null);
  const [declaration, setDeclaration] = useState(false);
  const [errors, setErrors] = useState({});
  const [banner, setBanner] = useState("");
  const [feedback, setFeedback] = useState(null);
  const [qrFailed, setQrFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const correctionKey = useRef(crypto.randomUUID());
  const title = useRef(null);
  const bannerRef = useRef(null);

  function focusField(key) {
    requestAnimationFrame(() => {
      const target = document.getElementById(fieldId[key]);
      target?.scrollIntoView({ behavior: "smooth", block: "center" });
      target?.focus({ preventScroll: true });
    });
  }
  function goTo(next) {
    setStep(next);
    setBanner("");
    requestAnimationFrame(() => {
      title.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      title.current?.focus({ preventScroll: true });
    });
  }
  function showErrors(nextErrors, message) {
    setErrors(nextErrors);
    setBanner(message);
    const first = Object.keys(nextErrors)[0];
    if (first) {
      if (fieldStep[first] !== step) setStep(fieldStep[first]);
      focusField(first);
    } else
      requestAnimationFrame(() =>
        bannerRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "center",
        }),
      );
  }
  const set = (key) => (event) => {
    setFields((current) => ({ ...current, [key]: event.target.value }));
    setErrors((current) => ({ ...current, [key]: "" }));
    setBanner("");
  };
  function next(event) {
    event.preventDefault();
    if (step === 0) {
      const nextErrors = detailsErrors(fields);
      if (Object.keys(nextErrors).length)
        return showErrors(
          nextErrors,
          "Please fix the highlighted details to continue.",
        );
    }
    if (step === 1 && !photo && !correction?.hasPhoto)
      return showErrors(
        { photo: "Upload your profile photo." },
        "Add your profile photo to continue.",
      );
    if (step === 2 && !correction && !config.payment.configured)
      return showErrors(
        {},
        "Owner payment is not configured yet. Please contact the organisers.",
      );
    setErrors({});
    goTo(step + 1);
  }
  async function submit(event) {
    event.preventDefault();
    if (submitting.current) return;
    const nextErrors = detailsErrors(fields);
    if (!photo && !correction?.hasPhoto)
      nextErrors.photo = "Upload your profile photo.";
    if (!paymentProof && !correction?.hasPaymentProof)
      nextErrors.paymentProof = "Upload your ₹1100 payment screenshot.";
    if (!declaration)
      nextErrors.declaration = "Accept the declaration before submitting.";
    if (Object.keys(nextErrors).length)
      return showErrors(
        nextErrors,
        "Please fix the highlighted fields before submitting.",
      );
    submitting.current = true;
    setBusy(true);
    setBanner("");
    try {
      const body = new FormData();
      Object.entries(fields).forEach(([key, value]) => body.append(key, value));
      if (photo) body.append("photo", photo);
      if (paymentProof) body.append("paymentProof", paymentProof);
      body.append("declaration", "true");
      if (correction)
        body.append(
          "submissionRevision",
          String(correction.submissionRevision),
        );
      const result = await api(
        correction
          ? `/owners/registrations/${correction.registrationId}/correction`
          : "/owners/registrations",
        {
          method: "POST",
          body,
          headers: correction
            ? {
                "X-Owner-Correction-Token": correctionToken,
                "Idempotency-Key": correctionKey.current,
              }
            : {},
        },
      );
      onSubmitted(result, photo || existingPhoto || null);
    } catch (problem) {
      const serverErrors = Object.fromEntries(
        Object.entries(problem.errors || {})
          .filter(([, value]) => value?.length)
          .map(([key, value]) => [key, value[0]]),
      );
      showErrors(
        serverErrors,
        problem.message || "Submission failed. Please try again.",
      );
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  async function copyUpi() {
    try {
      await navigator.clipboard.writeText(config.payment.upiId);
      setFeedback({ tone: "success", message: "Owner UPI ID copied." });
    } catch {
      setFeedback({
        tone: "error",
        message:
          "Copy failed. Select the UPI ID shown here and copy it manually.",
      });
    }
  }
  const upiLink = config.payment.upiId
    ? `upi://pay?${new URLSearchParams({ pa: config.payment.upiId, pn: config.payment.payeeName, am: "1100", cu: "INR", tn: "UGM owner registration" })}`
    : "";

  return (
    <div className="owner-step-shell">
      <SaveFeedback feedback={feedback} onClose={() => setFeedback(null)} />
      <aside className="registration-sidebar owner-step-sidebar">
        <p className="eyebrow">SEASON 2 · TEAM OWNER</p>
        <h2>
          Your team.
          <br />
          <em>Your innings.</em>
        </h2>
        <p>
          {correction
            ? "Correct your application and send it back for review. Your registration ID stays the same."
            : "Four simple steps to submit your owner application for review."}
        </p>
        <div className="sidebar-steps" aria-label="Registration progress">
          {steps.map((item, index) => (
            <div
              className={`sidebar-step ${step === index ? "active" : ""} ${step > index ? "complete" : ""}`}
              key={item.title}
            >
              <span className="step-circle">
                {step > index ? <Check size={18} /> : <item.icon size={18} />}
              </span>
              <div>
                <strong>{item.title}</strong>
                <small>
                  {index === step
                    ? "In progress"
                    : index < step
                      ? "Completed"
                      : "Up next"}
                </small>
              </div>
            </div>
          ))}
        </div>
        <div className="sidebar-summary">
          <div>
            <span>Owner entry fee</span>
            <strong>₹1100</strong>
          </div>
          <p>Venue: Tenughat Golden Jubilee Ground</p>
          <p>Approval follows organiser review.</p>
        </div>
      </aside>
      <div className="registration-card owner-step-card">
        <div className="form-topline">
          <span>{correction ? "OWNER CORRECTION" : "OWNER APPLICATION"}</span>
          <span>Step {step + 1} of 4</span>
        </div>
        <div className="progress-bar">
          <span style={{ width: `${((step + 1) / 4) * 100}%` }} />
        </div>
        <div className="form-content">
          <div className="form-stage" key={step}>
            <p className="eyebrow">{steps[step].caption}</p>
            <h2 id="owner-form-title" ref={title} tabIndex={-1}>
              {steps[step].title}
            </h2>
            <p className="form-description">
              {
                [
                  "Enter accurate details so the organisers can contact you.",
                  correction
                    ? "Your saved photo is kept unless you choose a replacement."
                    : "Use a clear photo with your face visible.",
                  correction
                    ? "Your previous payment remains on file. Check the rejection reason before paying again."
                    : "Scan the owner QR and verify the recipient before paying.",
                  correction
                    ? "Replace the payment proof if needed, then resubmit for review."
                    : "Attach your payment proof and confirm the details before submitting.",
                ][step]
              }
            </p>
            {banner && (
              <div ref={bannerRef} className="owner-form-alert" tabIndex={-1}>
                <Alert>
                  {banner}
                  {Object.keys(errors).length > 0 && (
                    <span>
                      {" "}
                      We’ll take you to the first field that needs attention.
                    </span>
                  )}
                </Alert>
              </div>
            )}
            <form noValidate onSubmit={step === 3 ? submit : next}>
              {step === 0 && (
                <>
                  <Field
                    id="owner-name"
                    label="Full name"
                    value={fields.name}
                    onChange={set("name")}
                    error={errors.name}
                    maxLength={100}
                    required
                  />
                  <Field
                    id="owner-team-name"
                    label="Team name"
                    value={fields.teamName}
                    onChange={set("teamName")}
                    error={errors.teamName}
                    maxLength={100}
                    required
                  />
                  <div className="form-grid">
                    <Field
                      id="owner-age"
                      label="Age"
                      type="number"
                      inputMode="numeric"
                      value={fields.age}
                      onChange={set("age")}
                      error={errors.age}
                      min={18}
                      max={100}
                      required
                    />
                    <Field
                      id="owner-phone"
                      label="WhatsApp mobile number"
                      type="tel"
                      inputMode="tel"
                      value={fields.phone}
                      onChange={set("phone")}
                      readOnly={Boolean(correction)}
                      error={errors.phone}
                      hint="Use an active Indian number."
                      required
                    />
                  </div>
                  <Field
                    id="owner-address"
                    label="Full address"
                    error={errors.address}
                    required
                  >
                    <textarea
                      id="owner-address"
                      value={fields.address}
                      onChange={set("address")}
                      aria-invalid={Boolean(errors.address)}
                      rows={4}
                      maxLength={1000}
                    />
                  </Field>
                </>
              )}
              {step === 1 && (
                <>
                  <FileUpload
                    id="owner-photo"
                    label="Profile photo"
                    portrait
                    file={photo || existingPhoto}
                    error={errors.photo}
                    onChange={(file, message) => {
                      setPhoto(file);
                      setErrors((current) => ({ ...current, photo: message }));
                      setBanner("");
                    }}
                  />
                  <div className="owner-step-tip">
                    <ShieldCheck size={19} />
                    <span>
                      {correction
                        ? "Your current photo is kept unless you choose a new one."
                        : "Your photo will appear on your registration receipt after submission."}
                    </span>
                  </div>
                </>
              )}
              {step === 2 && (
                <div className="owner-payment-stage">
                  <div className="owner-payment-card">
                    <span className="eyebrow">OWNER ENTRY FEE</span>
                    <strong>₹1100</strong>
                    {config.payment.configured && !qrFailed ? (
                      <img
                        src={`${API_BASE}${config.payment.qrUrl}`}
                        alt="₹1100 owner registration payment QR"
                        onError={() => setQrFailed(true)}
                      />
                    ) : (
                      <p>
                        QR unavailable. Use the UPI ID below or contact the
                        organisers.
                      </p>
                    )}
                    <span>PAY TO</span>
                    <h3>{config.payment.payeeName}</h3>
                    {config.payment.upiId && (
                      <button
                        type="button"
                        className="copy-upi"
                        onClick={copyUpi}
                      >
                        {config.payment.upiId} <Copy size={16} />
                      </button>
                    )}
                    {upiLink && (
                      <a
                        className="button button-secondary"
                        href={upiLink}
                        onClick={() =>
                          setFeedback({
                            tone: "success",
                            message:
                              "Opening your UPI app. Check the recipient and amount before paying.",
                          })
                        }
                      >
                        Open UPI app
                      </a>
                    )}
                  </div>
                  <p className="owner-step-tip">
                    {correction
                      ? "Your previous payment proof is kept. If payment was the rejection reason, upload a corrected screenshot on the next step. Do not pay again unless the organisers ask you to."
                      : "Keep a screenshot showing the payment amount and recipient. The organisers will verify payment after submission."}
                  </p>
                </div>
              )}
              {step === 3 && (
                <>
                  <FileUpload
                    id="owner-proof"
                    label="₹1100 payment screenshot"
                    file={paymentProof}
                    error={errors.paymentProof}
                    onChange={(file, message) => {
                      setPaymentProof(file);
                      setErrors((current) => ({
                        ...current,
                        paymentProof: message,
                      }));
                      setBanner("");
                    }}
                  />
                  {correction?.hasPaymentProof && !paymentProof && (
                    <p className="small-note">
                      Your previously submitted payment proof will be kept.
                    </p>
                  )}
                  <div className="owner-review-summary">
                    <h3>Review your application</h3>
                    <dl>
                      <div>
                        <dt>Name</dt>
                        <dd>{fields.name || "—"}</dd>
                      </div>
                      <div>
                        <dt>Team name</dt>
                        <dd>{fields.teamName || "—"}</dd>
                      </div>
                      <div>
                        <dt>WhatsApp</dt>
                        <dd>{fields.phone || "—"}</dd>
                      </div>
                      <div>
                        <dt>Profile photo</dt>
                        <dd>
                          {photo?.name ||
                            (correction?.hasPhoto
                              ? "Saved photo kept"
                              : "Missing")}
                        </dd>
                      </div>
                      <div>
                        <dt>Owner entry</dt>
                        <dd>₹1100 · payment proof submitted for review</dd>
                      </div>
                    </dl>
                    <button
                      type="button"
                      className="inline-button"
                      onClick={() => goTo(0)}
                    >
                      Edit details
                    </button>
                  </div>
                  <label className="checkbox-line owner-declaration">
                    <input
                      id="owner-declaration"
                      type="checkbox"
                      checked={declaration}
                      onChange={(event) => {
                        setDeclaration(event.target.checked);
                        setErrors((current) => ({
                          ...current,
                          declaration: "",
                        }));
                      }}
                      aria-invalid={Boolean(errors.declaration)}
                    />
                    <span>
                      I confirm these details are correct and understand that
                      registration and payment remain subject to organiser
                      review.
                    </span>
                  </label>
                  {errors.declaration && (
                    <span className="field-error">{errors.declaration}</span>
                  )}
                </>
              )}
              <div className="form-actions">
                {step > 0 ? (
                  <button
                    type="button"
                    className="button button-secondary"
                    disabled={busy}
                    onClick={() => goTo(step - 1)}
                  >
                    Back
                  </button>
                ) : (
                  <span>Fields marked * are required</span>
                )}
                <button
                  type="submit"
                  className="button"
                  disabled={
                    busy ||
                    (step === 2 && !correction && !config.payment.configured)
                  }
                >
                  {busy
                    ? "Submitting…"
                    : step === 3
                      ? correction
                        ? "Resubmit owner registration"
                        : "Submit owner registration"
                      : step === 2
                        ? correction
                          ? "Continue to proof"
                          : "I’ve paid · Continue"
                        : "Continue"}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
      {busy && (
        <div className="submission-overlay" role="status" aria-live="polite">
          <div className="submission-message">
            <span className="spinner" aria-hidden="true" />
            <strong>Submitting your owner registration…</strong>
            <span>Please wait while we save your application.</span>
          </div>
        </div>
      )}
    </div>
  );
}
