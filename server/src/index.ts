import { createApp } from "./api/createApp.js";
import { CampaignService } from "./services/CampaignService.js";
import { MemoryCampaignRepository } from "./services/MemoryCampaignRepository.js";
import { RealScheduler } from "./core/scheduler.js";
import { createMockCall } from "./core/mockCall.js";

const PORT = Number(process.env.PORT ?? 3001);

const scheduler = new RealScheduler();
const repo = new MemoryCampaignRepository();
const mockCall = createMockCall(scheduler);
const service = new CampaignService(repo, scheduler, mockCall);

const app = createApp(service);

app.listen(PORT, () => {
  console.log(`Campaign dialing server listening on http://localhost:${PORT}`);
});
