import { fetchMutualFunds } from "@/server/integrations/kite/zerodhaService";
import { loadMutualFunds, saveMutualFunds } from "@/server/finance/portfolio/service";
import { holdingsRoute } from "../holdings";

export const GET = holdingsRoute("mutualFunds", loadMutualFunds, saveMutualFunds, fetchMutualFunds);
