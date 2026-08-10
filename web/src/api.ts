import type {
  CampaignConfig,
  CampaignSnapshot,
  LifecycleAction,
} from "./types";

export interface CreateCampaignInput {
  name: string;
  contacts: { name: string; phone: string }[];
  config?: Partial<CampaignConfig>;
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Request failed (${res.status})`);
  }
  return res.json() as Promise<T>;
}

export function createCampaign(
  input: CreateCampaignInput,
): Promise<CampaignSnapshot> {
  return fetch("/api/campaigns", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  }).then((r) => json<CampaignSnapshot>(r));
}

export function listCampaigns(): Promise<CampaignSnapshot[]> {
  return fetch("/api/campaigns").then((r) => json<CampaignSnapshot[]>(r));
}

export function controlCampaign(
  id: string,
  action: LifecycleAction,
): Promise<CampaignSnapshot> {
  return fetch(`/api/campaigns/${id}/${action}`, { method: "POST" }).then((r) =>
    json<CampaignSnapshot>(r),
  );
}

/** Subscribe to a campaign's live snapshot stream. Returns an unsubscribe fn. */
export function subscribeToCampaign(
  id: string,
  onSnapshot: (snapshot: CampaignSnapshot) => void,
): () => void {
  const source = new EventSource(`/api/campaigns/${id}/events`);
  source.onmessage = (event) => {
    onSnapshot(JSON.parse(event.data) as CampaignSnapshot);
  };
  return () => source.close();
}
