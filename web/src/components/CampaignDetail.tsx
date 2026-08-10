import { Fragment, useEffect, useState } from "react";
import { controlCampaign, subscribeToCampaign } from "../api";
import type {
  CampaignSnapshot,
  CampaignStatus,
  ContactStatus,
  LifecycleAction,
} from "../types";

interface Props {
  campaignId: string;
  onChange?: (snapshot: CampaignSnapshot) => void;
}

const STAT_CARDS: { key: keyof CampaignSnapshot["stats"]; label: string }[] = [
  { key: "total", label: "Total" },
  { key: "inProgress", label: "In progress" },
  { key: "completed", label: "Completed" },
  { key: "failed", label: "Failed" },
  { key: "retriesPending", label: "Retries pending" },
];

// Which lifecycle actions are valid from each campaign status.
const ALLOWED: Record<CampaignStatus, LifecycleAction[]> = {
  created: ["start"],
  running: ["pause", "stop"],
  paused: ["resume", "stop"],
  stopped: [],
  completed: [],
};

// Button colour variant per action.
const VARIANT: Record<LifecycleAction, string> = {
  start: "btn-go",
  resume: "btn-go",
  pause: "btn-warn",
  stop: "btn-danger",
};

export function CampaignDetail({ campaignId, onChange }: Props) {
  const [snapshot, setSnapshot] = useState<CampaignSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  function toggleRow(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  useEffect(() => {
    setSnapshot(null);
    const unsubscribe = subscribeToCampaign(campaignId, (snap) => {
      setSnapshot(snap);
      onChange?.(snap);
    });
    return unsubscribe;
    // Re-subscribe only when the selected campaign changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campaignId]);

  if (!snapshot) return <div className="card">Loading campaign...</div>;

  const { campaign, stats } = snapshot;
  const allowed = ALLOWED[campaign.status];
  const done = stats.completed + stats.failed;
  const progress = stats.total === 0 ? 0 : Math.round((done / stats.total) * 100);
  const cfg = campaign.config;

  async function act(action: LifecycleAction) {
    setError(null);
    try {
      await controlCampaign(campaignId, action);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed");
    }
  }

  return (
    <div className="card detail">
      <div className="detail-header">
        <div className="detail-title">
          <h2>{campaign.name}</h2>
          <span className="config-summary">
            {cfg.maxConcurrency} concurrent &middot; up to {cfg.maxAttempts}{" "}
            attempts &middot; {cfg.retryDelayMs}ms retry delay
          </span>
        </div>
        <span className={`badge status-${campaign.status}`}>
          {campaign.status === "running" && <span className="pulse" />}
          {campaign.status}
        </span>
      </div>

      <div className="controls">
        {(["start", "pause", "resume", "stop"] as LifecycleAction[]).map(
          (action) => (
            <button
              key={action}
              className={VARIANT[action]}
              onClick={() => act(action)}
              disabled={!allowed.includes(action)}
            >
              {action}
            </button>
          ),
        )}
      </div>

      {error && <p className="error">{error}</p>}

      <div className="progress">
        <div className="progress-bar" style={{ width: `${progress}%` }} />
        <span className="progress-label">
          {done}/{stats.total} done ({progress}%)
        </span>
      </div>

      <div className="stats">
        {STAT_CARDS.map(({ key, label }) => (
          <div className="stat" key={key}>
            <div className="stat-value">{stats[key]}</div>
            <div className="stat-label">{label}</div>
          </div>
        ))}
      </div>

      <table className="contacts">
        <thead>
          <tr>
            <th></th>
            <th>Name</th>
            <th>Phone</th>
            <th>Status</th>
            <th>Attempts</th>
            <th>Last outcome</th>
          </tr>
        </thead>
        <tbody>
          {campaign.contacts.map((c) => {
            const isOpen = expanded.has(c.id);
            const hasHistory = c.history.length > 0;
            return (
              <Fragment key={c.id}>
                <tr
                  className={`row-${c.status}${hasHistory ? " clickable" : ""}`}
                  onClick={() => hasHistory && toggleRow(c.id)}
                >
                  <td className="caret">
                    {hasHistory ? (isOpen ? "\u25be" : "\u25b8") : ""}
                  </td>
                  <td>{c.name}</td>
                  <td className="mono">{c.phone}</td>
                  <td>
                    <span className={`badge contact-${c.status}`}>
                      {statusLabel(c.status)}
                    </span>
                  </td>
                  <td>
                    {c.attempts}/{campaign.config.maxAttempts}
                  </td>
                  <td>{c.lastOutcome ?? "-"}</td>
                </tr>
                {isOpen && (
                  <tr className="history-row">
                    <td></td>
                    <td colSpan={5}>
                      <ol className="timeline">
                        {c.history.map((h) => (
                          <li key={h.attempt}>
                            <span className="timeline-attempt">
                              Attempt {h.attempt}
                            </span>
                            <span className={`badge contact-outcome-${h.outcome}`}>
                              {h.outcome}
                            </span>
                            <span className="muted">{h.durationMs}ms</span>
                          </li>
                        ))}
                      </ol>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function statusLabel(status: ContactStatus): string {
  return status === "retryScheduled" ? "retry scheduled" : status;
}
