import express, { type Request, type Response } from "express";
import cors from "cors";
import {
  CampaignService,
  NotFoundError,
  ValidationError,
} from "../services/CampaignService.js";

/**
 * Builds the Express app. Kept as a factory (no side effects) so tests can
 * construct an app around a service wired to fake time if needed.
 */
export function createApp(service: CampaignService) {
  const app = express();
  app.use(cors());
  app.use(express.json());

  app.get("/api/health", (_req, res) => res.json({ ok: true }));

  app.post("/api/campaigns", (req, res) => {
    const snapshot = service.createCampaign(req.body ?? {});
    res.status(201).json(snapshot);
  });

  app.get("/api/campaigns", (_req, res) => {
    res.json(service.listCampaigns());
  });

  app.get("/api/campaigns/:id", (req, res) => {
    res.json(service.getSnapshot(req.params.id));
  });

  const actions = ["start", "pause", "resume", "stop"] as const;
  for (const action of actions) {
    app.post(`/api/campaigns/:id/${action}`, (req, res) => {
      res.json(service[action](req.params.id));
    });
  }

  // Server-Sent Events: push a snapshot on connect, then on every change.
  app.get("/api/campaigns/:id/events", (req: Request, res: Response) => {
    const id = req.params.id!;
    const initial = service.getSnapshot(id); // throws NotFound if missing

    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });

    const send = (data: unknown) => {
      res.write(`data: ${JSON.stringify(data)}\n\n`);
    };

    send(initial);
    const unsubscribe = service.subscribe(id, send);

    // Heartbeat keeps proxies from closing an idle connection.
    const heartbeat = setInterval(() => res.write(": ping\n\n"), 15000);

    req.on("close", () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });

  // Centralised error handling: map domain errors to HTTP status codes.
  app.use(
    (
      err: unknown,
      _req: Request,
      res: Response,
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      _next: express.NextFunction,
    ) => {
      if (err instanceof ValidationError) {
        return res.status(400).json({ error: err.message });
      }
      if (err instanceof NotFoundError) {
        return res.status(404).json({ error: err.message });
      }
      const message = err instanceof Error ? err.message : "Unknown error";
      return res.status(500).json({ error: message });
    },
  );

  return app;
}
