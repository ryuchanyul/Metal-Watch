// Vercel Serverless Function — /api/prices
// Supabase에서 최신 시세/환율을 읽어 프론트에 반환.
// 외부 사이트(Trading Economics) 직접 fetch는 GitHub Actions cron이 담당.

import { fetchLatestData } from "../lib/db.js";

export default async function handler(req, res) {
  try {
    const data = await fetchLatestData();

    // Vercel Edge Cache: 60초 캐시 + 3분간 stale 응답 허용.
    // 2026-12-03 박현오이사 수정안: KOMIS가 10시 Update → 사이트도 10시경 즉시 반영.
    // cron은 10시 수집하지만 CDN 캐시 때문에 지연됐음. 60초로 단축.
    res.setHeader(
      "Cache-Control",
      "public, s-maxage=60, stale-while-revalidate=180"
    );
    res.status(200).json(data);
  } catch (error) {
    console.error("[api/prices] 실패:", error);
    res.status(503).json({
      error: "data source unavailable",
      message: error.message
    });
  }
}
