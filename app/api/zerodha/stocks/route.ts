import { fetchStocks } from "@/server/integrations/kite/zerodhaService";
import { loadStocks, saveStocks } from "@/server/finance/portfolio/service";
import { holdingsRoute } from "../holdings";

export const GET = holdingsRoute("stocks", loadStocks, saveStocks, fetchStocks);
