/**
 * Zerodha Kite API Service
 * Handles authentication and data fetching from Zerodha Kite Connect API
 */

import { KiteConnect } from "kiteconnect";
import crypto from "crypto";
import * as userConfigRepo from "@/server/db/repositories/userConfigRepository";

async function getZerodhaApiKey(userId?: string): Promise<string> {
  if (userId) {
    const key = await userConfigRepo.getConfig(userId, "zerodha", "api_key");
    if (key) return key;
  }
  return process.env.ZERODHA_API_KEY || "";
}

async function getZerodhaApiSecret(userId?: string): Promise<string> {
  if (userId) {
    const secret = await userConfigRepo.getConfig(userId, "zerodha", "api_secret");
    if (secret) return secret;
  }
  return process.env.ZERODHA_API_SECRET || "";
}

const ZERODHA_REDIRECT_URI = process.env.ZERODHA_REDIRECT_URI || "http://localhost:3000/api/zerodha/callback";

export type { ZerodhaStock, ZerodhaMutualFund, ZerodhaPortfolio } from "@/shared/types";
import type { ZerodhaStock, ZerodhaMutualFund, ZerodhaPortfolio } from "@/shared/types";

/**
 * Get Zerodha Kite Connect login URL
 */
export async function getZerodhaLoginUrl(userId?: string): Promise<string> {
  const baseUrl = "https://kite.zerodha.com/connect/login";
  const params = new URLSearchParams({
    api_key: await getZerodhaApiKey(userId),
    v: "3",
  });
  return `${baseUrl}?${params.toString()}`;
}

/**
 * Generate checksum for API request
 */
function generateChecksum(apiKey: string, requestToken: string, apiSecret: string): string {
  const message = `${apiKey}${requestToken}${apiSecret}`;
  return crypto.createHash("sha256").update(message).digest("hex");
}

/**
 * Exchange authorization code for access token
 */
export async function exchangeAuthCode(requestToken: string, userId?: string): Promise<string> {
  try {
    const apiKey = await getZerodhaApiKey(userId);
    const apiSecret = await getZerodhaApiSecret(userId);
    if (!apiKey || !apiSecret) {
      throw new Error("Zerodha API credentials not configured");
    }

    const checksum = generateChecksum(apiKey, requestToken, apiSecret);

    const response = await fetch("https://api.kite.trade/session/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        api_key: apiKey,
        request_token: requestToken,
        checksum: checksum,
      }),
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.message || "Failed to exchange authorization code");
    }

    const data = await response.json();
    if (data.error) {
      throw new Error(data.error || "Authentication failed");
    }
    
    return data.data.access_token;
  } catch (error: any) {
    console.error("Error exchanging auth code:", error);
    throw error;
  }
}

/**
 * Fetch stock holdings from Zerodha
 */
export async function fetchStocks(accessToken: string, userId?: string): Promise<ZerodhaStock[]> {
  try {
    const apiKey = await getZerodhaApiKey(userId);
    if (!apiKey || !accessToken) {
      throw new Error("Zerodha API not configured or not authenticated");
    }

    const kite = new KiteConnect({
      api_key: apiKey,
    });
    
    kite.setAccessToken(accessToken);

    // Fetch holdings (includes both stocks and other instruments)
    const holdings = await kite.getHoldings();
    
    // Filter only equity stocks (exclude mutual funds)
    const stocks = holdings
      .filter((holding: any) => {
        // Stocks are typically in NSE/BSE and have quantity > 0
        return (
          (holding.exchange === "NSE" || holding.exchange === "BSE") &&
          holding.quantity > 0 &&
          holding.product === "CNC" // Cash and Carry (delivery)
        );
      })
      .map((holding: any) => {
        const currentValue = holding.last_price * holding.quantity;
        const investedValue = holding.average_price * holding.quantity;
        const pnl = currentValue - investedValue;
        const pnlPercentage = investedValue > 0 ? (pnl / investedValue) * 100 : 0;

        return {
          tradingsymbol: holding.tradingsymbol,
          exchange: holding.exchange,
          instrument_token: holding.instrument_token?.toString() || "",
          quantity: holding.quantity,
          average_price: holding.average_price,
          last_price: holding.last_price,
          pnl: pnl,
          pnl_percentage: pnlPercentage,
        } as ZerodhaStock;
      });

    return stocks;
  } catch (error: any) {
    console.error("Error fetching stocks from Zerodha:", error);
    throw error;
  }
}

/**
 * Fetch mutual fund holdings from Zerodha
 */
export async function fetchMutualFunds(accessToken: string, userId?: string): Promise<ZerodhaMutualFund[]> {
  try {
    const apiKey = await getZerodhaApiKey(userId);
    if (!apiKey || !accessToken) {
      throw new Error("Zerodha API not configured or not authenticated");
    }

    const kite = new KiteConnect({
      api_key: apiKey,
    });
    
    kite.setAccessToken(accessToken);

    // Fetch mutual fund holdings
    const mfHoldings = await kite.getMFHoldings();
    
    // Transform to our format
    const mutualFunds = mfHoldings.map((mf: any) => {
      const currentValue = mf.last_price * mf.quantity;
      const investedValue = mf.average_price * mf.quantity;
      const pnl = currentValue - investedValue;
      const pnlPercentage = investedValue > 0 ? (pnl / investedValue) * 100 : 0;

      return {
        tradingsymbol: mf.tradingsymbol || mf.scheme_code?.toString() || "",
        fund_name: mf.fund_name || mf.tradingsymbol || "Unknown Fund",
        folio: mf.folio || "",
        quantity: mf.quantity,
        average_price: mf.average_price,
        last_price: mf.last_price,
        pnl: pnl,
        pnl_percentage: pnlPercentage,
      } as ZerodhaMutualFund;
    });

    return mutualFunds;
  } catch (error: any) {
    console.error("Error fetching mutual funds from Zerodha:", error);
    throw error;
  }
}

/**
 * Get complete portfolio from Zerodha
 */
export async function fetchPortfolio(accessToken: string): Promise<ZerodhaPortfolio> {
  const [stocks, mutualFunds] = await Promise.all([
    fetchStocks(accessToken),
    fetchMutualFunds(accessToken),
  ]);

  const totalStockValue = stocks.reduce((sum, stock) => sum + stock.last_price * stock.quantity, 0);
  const totalMfValue = mutualFunds.reduce((sum, mf) => sum + mf.last_price * mf.quantity, 0);
  const totalValue = totalStockValue + totalMfValue;

  const totalStockPnl = stocks.reduce((sum, stock) => sum + stock.pnl, 0);
  const totalMfPnl = mutualFunds.reduce((sum, mf) => sum + mf.pnl, 0);
  const totalPnl = totalStockPnl + totalMfPnl;

  const totalPnlPercentage = totalValue > 0 ? (totalPnl / (totalValue - totalPnl)) * 100 : 0;

  return {
    stocks,
    mutualFunds,
    totalValue,
    totalPnl,
    totalPnlPercentage,
  };
}
