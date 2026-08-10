import { useState } from "react";
import { createCampaign } from "../api";
import type { CampaignSnapshot } from "../types";

interface Props {
  onCreated: (snapshot: CampaignSnapshot) => void;
}

const DEFAULTS = {
  maxConcurrency: 3,
  maxAttempts: 3,
  retryDelayMs: 3000,
  minCallMs: 500,
  maxCallMs: 3000,
};

const SAMPLE = `Aarav Sharma, +91 98765 43210
Priya Iyer, +91 91234 56789
Rohan Gupta, +91 99876 54321
Ananya Reddy, +91 90123 45678
Vikram Singh, +91 98111 22333
Sneha Nair, +91 97555 66777
Karthik Menon, +91 93456 78901
Isha Deshpande, +91 96789 01234`;

/** Parse "Name, Phone" lines into contact objects. */
function parseContacts(raw: string) {
  return raw
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [name, ...rest] = line.split(",");
      return { name: (name ?? "").trim(), phone: rest.join(",").trim() };
    })
    .filter((c) => c.name && c.phone);
}

export function CreateCampaignForm({ onCreated }: Props) {
  const [name, setName] = useState("Diwali Outreach 2026");
  const [contactsRaw, setContactsRaw] = useState(SAMPLE);
  const [config, setConfig] = useState(DEFAULTS);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const setConfigField = (key: keyof typeof DEFAULTS, value: number) =>
    setConfig((c) => ({ ...c, [key]: value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const contacts = parseContacts(contactsRaw);
    if (contacts.length === 0) {
      setError("Add at least one contact as 'Name, Phone'.");
      return;
    }
    setSubmitting(true);
    try {
      const snapshot = await createCampaign({ name, contacts, config });
      onCreated(snapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="card" onSubmit={submit}>
      <h2>New campaign</h2>

      <label>
        Name
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </label>

      <label>
        Contacts (one "Name, Phone" per line)
        <textarea
          rows={6}
          value={contactsRaw}
          onChange={(e) => setContactsRaw(e.target.value)}
        />
      </label>

      <div className="config-grid">
        <label>
          Max concurrency
          <input
            type="number"
            min={1}
            value={config.maxConcurrency}
            onChange={(e) => setConfigField("maxConcurrency", +e.target.value)}
          />
        </label>
        <label>
          Max attempts
          <input
            type="number"
            min={1}
            value={config.maxAttempts}
            onChange={(e) => setConfigField("maxAttempts", +e.target.value)}
          />
        </label>
        <label>
          Retry delay (ms)
          <input
            type="number"
            min={0}
            step={100}
            value={config.retryDelayMs}
            onChange={(e) => setConfigField("retryDelayMs", +e.target.value)}
          />
        </label>
        <label>
          Min call (ms)
          <input
            type="number"
            min={0}
            step={100}
            value={config.minCallMs}
            onChange={(e) => setConfigField("minCallMs", +e.target.value)}
          />
        </label>
        <label>
          Max call (ms)
          <input
            type="number"
            min={0}
            step={100}
            value={config.maxCallMs}
            onChange={(e) => setConfigField("maxCallMs", +e.target.value)}
          />
        </label>
      </div>

      {error && <p className="error">{error}</p>}

      <button type="submit" disabled={submitting}>
        {submitting ? "Creating..." : "Create campaign"}
      </button>
    </form>
  );
}
