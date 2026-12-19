import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createUser } from "../helpers";
import { holdingsRoute } from "@/app/api/zerodha/holdings";
import { loadStocks, saveStocks, loadMutualFunds, saveMutualFunds } from "@/server/finance/portfolio/service";

let userId: string;
vi.mock("@/server/auth/session", () => ({ getSession: async () => ({ userId }) }));

const request = () => new NextRequest("http://localhost/api/zerodha/stocks?refresh=true", {
  headers: { cookie: "zerodha_access_token=test" },
});
const holding = { tradingsymbol: "TEST", average_price: 1, last_price: 2, quantity: 1, pnl: 1, pnl_percentage: 100 };

describe("saved holdings timestamps", () => {
  it("returns persisted dates separately and retains the original holdings on failure", async () => {
    userId = await createUser();
    const fetchStocks = vi.fn(async () => [{ ...holding, exchange: "NSE", instrument_token: "123" }]);
    const sync = holdingsRoute("stocks", loadStocks, saveStocks, fetchStocks);
    const result = await (await sync(request())).json();
    expect(fetchStocks).toHaveBeenCalledWith("test", userId);
    expect(result.stocks[0].lastUpdated).toMatch(/^\d{4}-/);
    expect(result.stocks).toEqual(await loadStocks(userId));
    await saveMutualFunds(userId, [{ ...holding, fund_name: "Test", folio: "1" }]);
    expect((await loadMutualFunds(userId))[0].lastUpdated).toMatch(/^\d{4}-/);
    fetchStocks.mockRejectedValueOnce(new Error("expired"));
    const failed = await (await sync(request())).json();
    expect(failed.fromCache).toBe(true);
    expect(failed.error).toBeTruthy();
    expect(await loadStocks(userId)).toEqual(result.stocks);
  });

  it("does not create sample holdings for disconnected accounts", async () => {
    userId = await createUser();
    const fetchFunds = vi.fn();
    const sync = holdingsRoute("mutualFunds", loadMutualFunds, saveMutualFunds, fetchFunds);
    const response = await sync(new NextRequest("http://localhost/api/zerodha/mutual-funds"));
    expect((await response.json()).mutualFunds).toEqual([]);
    expect(fetchFunds).not.toHaveBeenCalled();
    expect(await loadMutualFunds(userId)).toEqual([]);
  });
});
