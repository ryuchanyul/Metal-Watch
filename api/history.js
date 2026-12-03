// GET /api/history?symbol=Cu
// 특정 종목의 최근 1년 시계열을 Supabase에서 SELECT하여 반환.

import { fetchHistoryBySymbol } from "../lib/db.js";

export default async function handler(req, res) {
  const symbol = req.query?.symbol;

  if (!symbol || typeof symbol !== "string") {
    res.status(400).json({ error: "symbol query parameter required" });
    return;
  }

  try {
    const rows = await fetchHistoryBySymbol(symbol);
    // 2026-12-03 CDN 캐시 단축 — 10시 즉시 반영 보장
    res.setHeader(
      "Cache-Control",
      "public, s-maxage=120, stale-while-revalidate=300"
    );
    res.status(200).json({
      symbol,
      rows,
      count: rows.length,
      fetchedAt: new Date().toISOString()
    });
  } catch (error) {
    console.error(`[api/history] ${symbol} 실패:`, error);
    res.status(503).json({
      error: "data source unavailable",
      symbol,
      message: error.message
    });
  }
}
