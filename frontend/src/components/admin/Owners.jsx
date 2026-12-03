import React, { useEffect, useRef, useState } from "react";
import {
  Check,
  CheckCircle2,
  CircleAlert,
  MessageCircle,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import { api, API_BASE } from "../../services/api";
import { Alert } from "../common/Alert";
import { Loading } from "../common/Loading";
import { PrivateImage } from "../common/PrivateImage";
import { FileUpload } from "../forms/FileUpload";
import { Field } from "../forms/Field";
import { SaveFeedback } from "../common/SaveFeedback";
import { OwnerAvatar } from "./OwnerAvatar";
import { formatDate } from "../../utils/formatDate";
import {
  formatWhatsAppNumber,
  personalizeWhatsAppMessage,
} from "../../utils/whatsapp";

const defaults = {
  registrationMode: "closed",
  opensAt: "",
  closesAt: "",
  payeeName: "",
  upiId: "",
  approvalMessage: "",
  rejectionMessage: "",
};
const ownerStatusLabel = {
  pending: "Awaiting review",
  approved: "Approved",
  rejected: "Needs correction",
};

function OwnerStatus({ status }) {
  return (
    <span className={`owner-status-chip ${status}`}>
      <span aria-hidden="true" /> {ownerStatusLabel[status] || status}
    </span>
  );
}

export function Owners() {
  const [settings, setSettings] = useState(null);
  const [summary, setSummary] = useState(null);
  const [owners, setOwners] = useState([]);
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(0);
  const [selected, setSelected] = useState(null);
  const [section, setSection] = useState("applications");
  const [rejecting, setRejecting] = useState(false);
  const [qr, setQr] = useState(null);
  const [removeQr, setRemoveQr] = useState(false);
  const [reason, setReason] = useState("");
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState(null);
  const savedDecisions = useRef(new Map());
  const decisionInFlight = useRef(false);
  function currentOwner(owner) {
    const saved = savedDecisions.current.get(owner._id);
    if (!saved) return owner;
    const savedRevision = saved.submissionRevision || 0;
    const incomingRevision = owner.submissionRevision || 0;
    if (
      incomingRevision > savedRevision ||
      (incomingRevision === savedRevision && owner.status === saved.status)
    ) {
      savedDecisions.current.delete(owner._id);
      return owner;
    }
    return incomingRevision === savedRevision && owner.status === "pending"
      ? saved
      : owner;
  }
  function selectOwner(owner) {
    setSelected(currentOwner(owner));
    setReason("");
    setVerified(false);
    setRejecting(false);
    if (window.innerWidth <= 900)
      requestAnimationFrame(() =>
        document.querySelector(".owner-review")?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        }),
      );
  }
  async function refresh() {
    const [s, counts] = await Promise.all([
      api("/admin/owners/settings"),
      api("/admin/owners/summary"),
    ]);
    setSettings(s || defaults);
    setSummary(counts);
  }
  useEffect(() => {
    refresh().catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const query = new URLSearchParams({ page: String(page) });
      if (filter !== "all") query.set("status", filter);
      if (search.trim()) query.set("search", search.trim());
      api(`/admin/owners?${query}`, { signal: controller.signal })
        .then((list) => {
          if (active) {
            setOwners(list.owners.map(currentOwner));
            setPages(list.pages);
          }
        })
        .catch((e) => {
          if (active) setError(e.message);
        });
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [page, filter, search]);
  const set = (key) => (event) =>
    setSettings((current) => ({ ...current, [key]: event.target.value }));
  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const body = new FormData();
      [
        "registrationMode",
        "opensAt",
        "closesAt",
        "payeeName",
        "upiId",
        "approvalMessage",
        "rejectionMessage",
      ].forEach((key) => body.append(key, settings[key] || ""));
      body.append("removeQr", String(removeQr));
      if (qr) body.append("paymentQr", qr);
      const result = await api("/admin/owners/settings", {
        method: "PUT",
        body,
      });
      setSettings(result.settings);
      setQr(null);
      setRemoveQr(false);
      setFeedback({
        tone: "success",
        message: "Owner registration settings saved.",
      });
    } catch (e) {
      setError(e.message);
      setFeedback({ tone: "error", message: e.message });
    } finally {
      setBusy(false);
    }
  }
  async function decide(status) {
    if ((status === "approved" && !verified) || decisionInFlight.current)
      return;
    decisionInFlight.current = true;
    setBusy(true);
    setError("");
    let result;
    try {
      result = await api(`/admin/owners/${selected._id}/decision`, {
        method: "PATCH",
        body: {
          status,
          reason,
          submissionRevision: selected.submissionRevision || 0,
        },
      });
    } catch (e) {
      setError(e.message);
      setFeedback({ tone: "error", message: e.message });
      if (e.status === 409) {
        setSelected(null);
        refreshAll();
      }
      decisionInFlight.current = false;
      setBusy(false);
      return;
    }
    savedDecisions.current.set(result.owner._id, result.owner);
    setSelected((current) =>
      current?._id === result.owner._id ? result.owner : current,
    );
    setOwners((current) =>
      current.map((owner) =>
        owner._id === result.owner._id ? result.owner : owner,
      ),
    );
    setReason("");
    setVerified(false);
    setRejecting(false);
    setFeedback({
      tone: "success",
      message: `${status === "approved" ? "Approved" : "Rejected"} ${result.owner.name}. Open the WhatsApp draft to notify them.`,
    });
    try {
      const query = new URLSearchParams({ page: String(page) });
      if (filter !== "all") query.set("status", filter);
      if (search.trim()) query.set("search", search.trim());
      const [counts, list] = await Promise.all([
        api("/admin/owners/summary"),
        api(`/admin/owners?${query}`),
      ]);
      setSummary(counts);
      setOwners(list.owners.map(currentOwner));
      setPages(list.pages);
      if (page > list.pages && page > 1) setPage(Math.max(1, list.pages));
    } catch (e) {
      setError(
        "Decision saved, but the list could not refresh. Use Refresh to load the latest totals.",
      );
    } finally {
      decisionInFlight.current = false;
      setBusy(false);
    }
  }
  async function messageOwner(owner) {
    const draftWindow =
      owner.status === "rejected" ? window.open("about:blank", "_blank") : null;
    if (draftWindow) draftWindow.opener = null;
    try {
      const template =
        owner.status === "pending"
          ? "Hello {{name}}, we are contacting you about your UGM Cricket Season 2 team owner registration {{registrationId}}."
          : owner.status === "approved"
            ? settings.approvalMessage
            : settings.rejectionMessage;
      let message = personalizeWhatsAppMessage(template, {
        name: owner.name,
        registrationId: owner.registrationId,
        reason: owner.rejectionReason,
      });
      if (/\{\{?\s*[a-zA-Z][\w]*\s*\}\}?/.test(message))
        throw new Error(
          "The WhatsApp template has an unknown placeholder. Check the owner message in Registration settings.",
        );
      if (owner.status === "rejected") {
        const link = await api(`/admin/owners/${owner._id}/correction-link`, {
          method: "POST",
        });
        const correctionUrl = `${window.location.origin}${window.location.pathname}#/owner/register?correct=${encodeURIComponent(link.registrationId)}&token=${encodeURIComponent(link.token)}`;
        message += `\n\nCorrect and resubmit your application: ${correctionUrl}\nThis link is valid for 30 days.`;
      }
      const link = document.createElement("a");
      link.href = `https://wa.me/${formatWhatsAppNumber(owner.phone)}?text=${encodeURIComponent(message)}`;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      if (draftWindow) draftWindow.location.replace(link.href);
      else {
        document.body.append(link);
        link.click();
        link.remove();
      }
      setFeedback({
        tone: "success",
        message:
          "WhatsApp draft opened. Send the message from your WhatsApp account.",
      });
    } catch (e) {
      draftWindow?.close();
      setError(e.message);
      setFeedback({ tone: "error", message: e.message });
    }
  }
  async function refreshAll() {
    setError("");
    try {
      const query = new URLSearchParams({ page: String(page) });
      if (filter !== "all") query.set("status", filter);
      if (search.trim()) query.set("search", search.trim());
      const [settings, counts, list] = await Promise.all([
        api("/admin/owners/settings"),
        api("/admin/owners/summary"),
        api(`/admin/owners?${query}`),
      ]);
      setSettings(settings);
      setSummary(counts);
      setOwners(list.owners.map(currentOwner));
      setPages(list.pages);
      setFeedback({
        tone: "success",
        message: "Owner registrations refreshed.",
      });
    } catch (problem) {
      setError(problem.message);
      setFeedback({ tone: "error", message: problem.message });
    }
  }
  return (
    <div className="owner-admin">
      <SaveFeedback feedback={feedback} onClose={() => setFeedback(null)} />
      <div className="owner-admin-heading">
        <div>
          <p className="eyebrow">TEAM OWNER DESK</p>
          <h2>Owner registrations</h2>
          <p>
            Review applications, verify ₹1100 payments, and manage the separate
            owner registration window.
          </p>
        </div>
        <button
          type="button"
          className="button button-secondary button-small"
          onClick={refreshAll}
        >
          <RefreshCw size={16} /> Refresh
        </button>
      </div>
      <div className="owner-metrics">
        {[
          "total",
          "pending",
          "approved",
          "rejected",
          "reapprovedAfterRejection",
          "approvedCollection",
        ].map((key) => (
          <button
            type="button"
            className="panel owner-metric"
            key={key}
            data-metric={key}
            disabled={key === "approvedCollection"}
            aria-pressed={
              key !== "approvedCollection"
                ? filter ===
                  (key === "total"
                    ? "all"
                    : key === "reapprovedAfterRejection"
                      ? "reapproved"
                      : key)
                : undefined
            }
            onClick={() => {
              setSection("applications");
              setFilter(
                key === "total"
                  ? "all"
                  : key === "reapprovedAfterRejection"
                    ? "reapproved"
                    : key,
              );
              setPage(1);
              setSelected(null);
            }}
          >
            <small>
              {key === "approvedCollection"
                ? "Approved fees"
                : key === "reapprovedAfterRejection"
                  ? "Approved after rejection"
                  : key}
            </small>
            <strong>
              {key === "approvedCollection" ? "₹" : ""}
              {summary?.[key] ?? "—"}
            </strong>
          </button>
        ))}
      </div>
      {error && <Alert>{error}</Alert>}
      <div
        className="owner-subtabs"
        data-section={section}
        role="tablist"
        aria-label="Owner administration"
      >
        <button
          type="button"
          role="tab"
          aria-selected={section === "applications"}
          className={section === "applications" ? "active" : ""}
          onClick={() => setSection("applications")}
        >
          Applications
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={section === "settings"}
          className={section === "settings" ? "active" : ""}
          onClick={() => setSection("settings")}
        >
          Registration settings
        </button>
      </div>
      {section === "applications" && (
        <div className={`owner-admin-grid ${selected ? "has-selection" : ""}`}>
          <div className="panel">
            <h2>Owner registrations</h2>
            <div className="list-toolbar owner-list-toolbar">
              <div className="search-field">
                <Search size={18} />
                <input
                  type="search"
                  aria-label="Search owners"
                  placeholder="Search name, phone or registration ID"
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value);
                    setPage(1);
                    setSelected(null);
                  }}
                />
              </div>
            </div>
            <div className="list-caption">
              <span>OWNERS · SORTED BY NAME</span>
              <span>{owners.length} on this page</span>
            </div>
            <div className="owner-filters">
              {["all", "pending", "approved", "rejected", "reapproved"].map(
                (value) => (
                  <button
                    type="button"
                    className={filter === value ? "active" : ""}
                    data-filter={value}
                    key={value}
                    onClick={() => {
                      setFilter(value);
                      setPage(1);
                      setSelected(null);
                    }}
                  >
                    {value === "reapproved"
                      ? "Approved after correction"
                      : value}
                  </button>
                ),
              )}
            </div>
            {!settings ? (
              <Loading />
            ) : (
              owners.map((owner) => (
                <div
                  className={`owner-row ${selected?._id === owner._id ? "active" : ""}`}
                  data-status={owner.status}
                  key={owner._id}
                  onClick={() => selectOwner(owner)}
                >
                  <button
                    type="button"
                    className="owner-row-main"
                    onClick={() => selectOwner(owner)}
                  >
                    <OwnerAvatar owner={owner} />
                    <span className="owner-row-info">
                      <strong>{owner.name}</strong>
                      {owner.teamName && <small>{owner.teamName}</small>}
                      <small>{owner.phone}</small>
                      <small className="owner-registration-ref">
                        {owner.registrationId} · {formatDate(owner.createdAt)}
                      </small>
                      {owner.submissionRevision > 0 && (
                        <small>
                          Corrected submission #{owner.submissionRevision}
                        </small>
                      )}
                    </span>
                  </button>
                  <div className="owner-row-side">
                    <OwnerStatus status={owner.status} />
                    <button
                      type="button"
                      className="owner-row-whatsapp"
                      aria-label={`Send WhatsApp message to ${owner.name}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        messageOwner(owner);
                      }}
                    >
                      <MessageCircle size={15} /> WhatsApp
                    </button>
                  </div>
                </div>
              ))
            )}
            {settings && owners.length === 0 && (
              <div className="empty-state">
                <ShieldCheck size={34} />
                <h3>No owners found</h3>
                <p>
                  {search
                    ? "Try another name, phone or registration ID."
                    : "Applications matching this filter will appear here."}
                </p>
              </div>
            )}
            {pages > 1 && (
              <div className="owner-pagination">
                <button
                  type="button"
                  disabled={page === 1}
                  onClick={() => setPage(page - 1)}
                >
                  Previous
                </button>
                <span>
                  Page {page} of {pages}
                </span>
                <button
                  type="button"
                  disabled={page >= pages}
                  onClick={() => setPage(page + 1)}
                >
                  Next
                </button>
              </div>
            )}
          </div>
          <div className="panel owner-review">
            <div className="panel-heading">
              <h2>Owner application</h2>
              {selected && (
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Close owner details"
                  onClick={() => setSelected(null)}
                >
                  <X size={20} />
                </button>
              )}
            </div>
            {selected ? (
              <>
                <div className="owner-review-heading">
                  <div className="owner-review-photo">
                    <PrivateImage
                      id={selected.photoId}
                      alt={`${selected.name} profile photo`}
                      className="owner-photo"
                    />
                  </div>
                  <div className="owner-review-identity">
                    <OwnerStatus status={selected.status} />
                    <h3>{selected.name}</h3>
                    {selected.teamName && <p>{selected.teamName}</p>}
                    <p>{selected.registrationId}</p>
                  </div>
                </div>
                {selected.submissionRevision > 0 && (
                  <Alert tone="info">
                    Corrected submission #{selected.submissionRevision}. Review
                    the updated details and images before deciding.
                  </Alert>
                )}
                <dl className="detail-grid">
                  <div>
                    <dt>WhatsApp</dt>
                    <dd className="owner-contact">
                      <a href={`tel:${selected.phone}`}>{selected.phone}</a>
                      <button
                        type="button"
                        className="whatsapp-row-button review-whatsapp-button"
                        aria-label={`Send WhatsApp message to ${selected.name}`}
                        onClick={() => messageOwner(selected)}
                      >
                        <MessageCircle size={15} /> Send message
                      </button>
                    </dd>
                  </div>
                  <div>
                    <dt>Age</dt>
                    <dd>{selected.age} years</dd>
                  </div>
                  <div className="span-2">
                    <dt>Address</dt>
                    <dd>{selected.address}</dd>
                  </div>
                  <div className="span-2">
                    <dt>Submitted</dt>
                    <dd>{formatDate(selected.createdAt)}</dd>
                  </div>
                </dl>
                <div className="payment-review owner-payment-review">
                  <h3>
                    Payment verification{" "}
                    <strong>₹{selected.paymentAmount || 1100}</strong>
                  </h3>
                  <PrivateImage
                    id={selected.paymentProofId}
                    alt={`${selected.name} payment screenshot`}
                    className="payment-proof"
                  />
                  <p className="small-note">
                    Open the screenshot at full size and check the payment in
                    the receiving account before approval.
                  </p>
                </div>
                {selected.status === "pending" ? (
                  <div className="owner-actions">
                    <label className="checkbox-line">
                      <input
                        type="checkbox"
                        checked={verified}
                        onChange={(e) => setVerified(e.target.checked)}
                      />
                      <span>
                        I verified the owner details and ₹1100 payment.
                      </span>
                    </label>
                    {rejecting && (
                      <Field
                        id="owner-reason"
                        label="Reason for rejection"
                        required
                      >
                        <textarea
                          id="owner-reason"
                          value={reason}
                          onChange={(e) => setReason(e.target.value)}
                          rows={3}
                          minLength={5}
                          maxLength={1000}
                          placeholder="Required only for rejection"
                        />
                      </Field>
                    )}
                    <div className="decision-actions">
                      {rejecting ? (
                        <>
                          <button
                            type="button"
                            className="button button-secondary"
                            disabled={busy}
                            onClick={() => {
                              setRejecting(false);
                              setReason("");
                            }}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            className="button button-danger"
                            disabled={busy || reason.trim().length < 5}
                            onClick={() => decide("rejected")}
                          >
                            Confirm rejection
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="button button-danger-outline"
                            disabled={busy}
                            onClick={() => setRejecting(true)}
                          >
                            Reject
                          </button>
                          <button
                            type="button"
                            className="button button-success"
                            disabled={busy || !verified}
                            onClick={() => decide("approved")}
                          >
                            <Check size={17} /> Approve
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className={`owner-reviewed-note ${selected.status}`}>
                    {selected.status === "approved" ? (
                      <CheckCircle2 size={22} />
                    ) : (
                      <CircleAlert size={22} />
                    )}
                    <div>
                      <strong>
                        {selected.status === "approved"
                          ? `Approved ${formatDate(selected.reviewedAt)}`
                          : "Correction requested"}
                      </strong>
                      <p>
                        {selected.status === "rejected"
                          ? selected.rejectionReason
                          : "Details and payment have been verified."}
                      </p>
                      <small>
                        {selected.status === "rejected"
                          ? "Use Send message next to the WhatsApp number to share the correction link."
                          : "Use Send message next to the WhatsApp number to notify the owner."}
                      </small>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="owner-select-state">
                <ShieldCheck size={42} />
                <h3>A fair review starts here.</h3>
                <p>
                  Select an owner to inspect the details, photograph and payment
                  proof.
                </p>
              </div>
            )}
          </div>
        </div>
      )}
      {section === "settings" && (
        <form className="panel owner-settings" onSubmit={save}>
          <h2>Owner registration settings</h2>
          <p>
            These settings and payment QR are separate from player registration.
          </p>
          {settings ? (
            <div className="owner-settings-grid">
              <h3 className="owner-settings-group-title">
                Registration window
              </h3>
              <Field id="owner-mode" label="Registration availability">
                <select
                  id="owner-mode"
                  value={settings.registrationMode}
                  onChange={set("registrationMode")}
                >
                  <option value="closed">Closed</option>
                  <option value="open">Open now</option>
                  <option value="scheduled">
                    Use opening and closing dates
                  </option>
                </select>
              </Field>
              <Field
                id="owner-opens"
                label="Opens (India time)"
                type="datetime-local"
                value={settings.opensAt || ""}
                onChange={set("opensAt")}
              />
              <Field
                id="owner-closes"
                label="Closes (India time)"
                type="datetime-local"
                value={settings.closesAt || ""}
                onChange={set("closesAt")}
              />
              <Field
                id="owner-payee"
                label="Payment recipient name"
                value={settings.payeeName || ""}
                onChange={set("payeeName")}
                maxLength={100}
              />
              <h3 className="owner-settings-group-title">
                Owner payment · ₹1100
              </h3>
              <Field
                id="owner-upi"
                label="UPI ID"
                value={settings.upiId || ""}
                onChange={set("upiId")}
                placeholder="name@bank"
              />
              <FileUpload
                id="owner-qr"
                label="Owner payment QR"
                optional
                file={qr}
                onChange={(file, message) => {
                  setQr(file);
                  setError(message);
                }}
              />
              <label className="checkbox-line">
                <input
                  type="checkbox"
                  checked={removeQr}
                  onChange={(e) => setRemoveQr(e.target.checked)}
                />
                <span>Remove current uploaded owner QR</span>
              </label>
              {(settings.qrFileId || settings.upiId) && (
                <div className="owner-qr-preview">
                  <img
                    src={`${API_BASE}/api/owners/payment/qr?v=${settings.updatedAt}`}
                    alt="Current owner payment QR"
                  />
                  <span>₹1100 owner payment QR</span>
                </div>
              )}
              <h3 className="owner-settings-group-title">
                WhatsApp decision messages
              </h3>
              <Field
                id="owner-approved-message"
                label="Approval WhatsApp template"
                hint="Available: {{name}}, {{registrationId}}"
              >
                <textarea
                  id="owner-approved-message"
                  value={settings.approvalMessage || ""}
                  onChange={set("approvalMessage")}
                  rows={4}
                  minLength={10}
                  maxLength={2000}
                  required
                />
              </Field>
              <Field
                id="owner-rejected-message"
                label="Rejection WhatsApp template"
                hint="Available: {{name}}, {{registrationId}}, {{reason}}"
              >
                <textarea
                  id="owner-rejected-message"
                  value={settings.rejectionMessage || ""}
                  onChange={set("rejectionMessage")}
                  rows={4}
                  minLength={10}
                  maxLength={2000}
                  required
                />
              </Field>
              <p className="small-note">
                After a decision, open the WhatsApp draft and send it from your
                WhatsApp account.
              </p>
              <button className="button" disabled={busy}>
                <Save size={17} /> {busy ? "Saving…" : "Save owner settings"}
              </button>
            </div>
          ) : (
            <Loading />
          )}
        </form>
      )}
    </div>
  );
}
