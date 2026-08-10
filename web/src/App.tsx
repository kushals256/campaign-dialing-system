import { useEffect, useState } from "react";
import { CreateCampaignForm } from "./components/CreateCampaignForm";
import { CampaignDetail } from "./components/CampaignDetail";
import { listCampaigns } from "./api";
import type { CampaignSnapshot } from "./types";

export function App() {
  const [campaigns, setCampaigns] = useState<CampaignSnapshot[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  async function refresh() {
    try {
      setCampaigns(await listCampaigns());
    } catch {
      // Backend not up yet; ignore and let the user retry.
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  function handleCreated(snapshot: CampaignSnapshot) {
    setCampaigns((prev) => [...prev, snapshot]);
    setSelectedId(snapshot.campaign.id);
  }

  // Keep the list's status/labels fresh as the selected campaign streams updates.
  function handleDetailChange(snapshot: CampaignSnapshot) {
    setCampaigns((prev) =>
      prev.map((c) => (c.campaign.id === snapshot.campaign.id ? snapshot : c)),
    );
  }

  return (
    <div className="app">
      <header>
        <h1>Campaign Dialing System</h1>
        <p className="subtitle">
          Create a campaign, control its lifecycle, and watch contacts move
          through their states live.
        </p>
      </header>

      <div className="layout">
        <aside>
          <CreateCampaignForm onCreated={handleCreated} />

          <div className="card">
            <h2>Campaigns</h2>
            {campaigns.length === 0 && (
              <p className="muted">No campaigns yet.</p>
            )}
            <ul className="campaign-list">
              {campaigns.map(({ campaign, stats }) => (
                <li key={campaign.id}>
                  <button
                    className={
                      campaign.id === selectedId ? "list-item active" : "list-item"
                    }
                    onClick={() => setSelectedId(campaign.id)}
                  >
                    <span className="list-name">{campaign.name}</span>
                    <span className={`badge status-${campaign.status}`}>
                      {campaign.status}
                    </span>
                    <span className="muted">
                      {stats.completed + stats.failed}/{stats.total} done
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </aside>

        <main>
          {selectedId ? (
            <CampaignDetail
              campaignId={selectedId}
              onChange={handleDetailChange}
            />
          ) : (
            <div className="card muted">
              Select or create a campaign to see it live.
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
