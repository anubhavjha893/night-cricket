import React, { useEffect, useState } from "react";
import {
  ArrowUpRight,
  Check,
  CheckCircle2,
  Clock3,
  Crown,
  IndianRupee,
  LayoutGrid,
  RefreshCw,
  RotateCcw,
  UserRound,
  Users,
  XCircle,
} from "lucide-react";
import { api } from "../../services/api";
import { Alert } from "../common/Alert";
import { Loading } from "../common/Loading";
import { formatDate } from "../../utils/formatDate";

const money = new Intl.NumberFormat("en-IN");

export function AdminOverview() {
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);
  const [scope, setScope] = useState("all");

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    api("/admin/summary", { signal: controller.signal })
      .then((result) => {
        setSummary(result);
        setError("");
      })
      .catch((problem) => {
        if (!controller.signal.aborted) setError(problem.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [refreshKey]);

  if (!summary && loading)
    return <Loading>Loading registration overview…</Loading>;

  const active = summary?.[scope] || summary;
  const recent = !summary
    ? []
    : scope === "players"
      ? summary.players.reapprovedPlayers.map((item) => ({
          ...item,
          kind: "Player",
        }))
      : scope === "owners"
        ? summary.owners.reapprovedOwners.map((item) => ({
            ...item,
            kind: "Owner",
          }))
        : [
            ...summary.players.reapprovedPlayers.map((item) => ({
              ...item,
              kind: "Player",
            })),
            ...summary.owners.reapprovedOwners.map((item) => ({
              ...item,
              kind: "Owner",
            })),
          ]
            .sort((a, b) => new Date(b.reviewedAt) - new Date(a.reviewedAt))
            .slice(0, 10);
  const cards = active
    ? [
        { label: "Total registrations", value: active.total, icon: Users },
        {
          label: "Pending review",
          value: active.pending,
          icon: Clock3,
          type: "pending",
        },
        {
          label: "Approved",
          value: active.approved,
          icon: CheckCircle2,
          type: "approved",
        },
        {
          label: "Rejected",
          value: active.rejected,
          icon: XCircle,
          type: "rejected",
        },
        {
          label: "Approved collection",
          value: `₹${money.format(active.approvedCollection)}`,
          icon: IndianRupee,
          type: "collection",
        },
        {
          label: "Approved after rejection",
          value: active.reapprovedAfterRejection,
          icon: RotateCcw,
          type: "reapproved",
        },
      ]
    : [];

  return (
    <section className="admin-overview" aria-label="Registration overview">
      <div className="overview-heading">
        <div>
          <h2>Registration overview</h2>
          <p>
            Combined totals and separate player and owner registration figures.
          </p>
        </div>
        <button
          className="button button-secondary"
          onClick={() => setRefreshKey((value) => value + 1)}
          disabled={loading}
        >
          <RefreshCw size={16} className={loading ? "spin" : ""} />
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>
      {error && <Alert>{error}</Alert>}
      {summary && (
        <>
          <div
            className="overview-scopes"
            role="group"
            aria-label="Registration type"
          >
            {[
              {
                key: "all",
                label: "All registrations",
                value: summary.all,
                icon: LayoutGrid,
              },
              {
                key: "players",
                label: "Players",
                value: summary.players,
                icon: UserRound,
              },
              {
                key: "owners",
                label: "Team owners",
                value: summary.owners,
                icon: Crown,
              },
            ].map((item) => (
              <button
                key={item.key}
                type="button"
                className={`overview-scope scope-${item.key}`}
                aria-pressed={scope === item.key}
                onClick={() => setScope(item.key)}
              >
                <span className="overview-scope-top">
                  <span className="overview-scope-icon">
                    <item.icon size={20} aria-hidden="true" />
                  </span>
                  <span className="overview-scope-label">{item.label}</span>
                  <span
                    className="overview-scope-indicator"
                    aria-hidden="true"
                  />
                </span>
                <strong>₹{money.format(item.value.approvedCollection)}</strong>
                <small>
                  {item.value.total} registrations · {item.value.approved}{" "}
                  approved
                </small>
                <span className="overview-scope-action">
                  {scope === item.key ? (
                    <>
                      <Check size={15} aria-hidden="true" /> Viewing breakdown
                    </>
                  ) : (
                    <>
                      View breakdown{" "}
                      <ArrowUpRight size={16} aria-hidden="true" />
                    </>
                  )}
                </span>
              </button>
            ))}
          </div>
          <div className="overview-stats">
            {cards.map(({ label, value, icon: Icon, type = "all" }) => (
              <article className={`stat-card ${type}`} key={label}>
                <span>{label}</span>
                <strong>{value}</strong>
                <Icon size={22} />
              </article>
            ))}
          </div>
          <p className="small-note collection-note">
            Approved collection counts ₹150 per approved player and ₹1600 per
            approved owner. Each registration is counted once, including
            approvals after correction.
          </p>
          <div className="panel reapproval-panel">
            <div className="overview-heading">
              <div>
                <h2>
                  <RotateCcw size={20} /> Recent approvals after rejection
                </h2>
                <p>
                  Corrected player and owner applications that were later
                  approved.
                </p>
              </div>
              <span className="secondary-meta">
                Latest {recent.length} of {active.reapprovedAfterRejection}{" "}
                total
              </span>
            </div>
            {recent.length ? (
              <ul className="reapproval-list">
                {recent.map((player) => (
                  <li key={player.registrationId}>
                    <div>
                      <strong>{player.name}</strong>
                      <small>
                        {player.kind} · {player.registrationId}
                      </small>
                    </div>
                    <div>
                      <span>
                        Corrected submission #{player.submissionRevision || 1}
                      </span>
                      <small>{formatDate(player.reviewedAt)}</small>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="small-note">
                No registrations in this view have been approved after a
                rejection yet.
              </p>
            )}
          </div>
        </>
      )}
    </section>
  );
}
