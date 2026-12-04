// Trading Economics 시세/환율 수집 모듈.
// server.js (런타임 캐시 + API)와 scripts/collect.js (배치 수집) 양쪽이 공유한다.

const FETCH_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
  Accept: "text/html,application/xhtml+xml"
};

// ⚠️ 새 심볼을 추가하기 전에 반드시 KOMIS 평일 종가와 ±10% 이내인지 확인한다.
// TE는 라벨이 같아도 등급/거래소가 다른 상품을 반환할 수 있다.
// 사고 이력: Mn(저순도 광석), Li(중국 선물), Co($58,290 단위 환산 실패) 모두 KOMIS와 ±1000% 이상 괴리.
// scripts/collect.js의 가드가 저장 전 차단하지만, 애초에 수집 대상에서 빼는 게 1차 방어.
export const COMMODITY_MAP = {
  // cobalt 유지: 체크리스트 통과 (2026-11-28 검증)
  //   KOMIS 단위 수정 후 수집 범위 $23~$58/kg, TE 수집 범위 $33~$56/kg → ±10% 이내.
  //   (2026-11-28 커밋 d860898에서 TE Co 오진으로 제거했다가 5eeebeb에서 복원.
  //    근본 원인은 KOMIS 측 USD/MT → USD/kg 환산 누락이었음.)
  cobalt: "Co",
  // lithium: TE는 중국 탄산리튬 선물(CNY/T) 스크래핑, KOMIS(탄산리튬 현물)와 값이 다름.
  //   평일은 KOMIS 우선 규칙으로 가려졌지만, KOMIS가 평일만 나오는 탓에 주말엔 TE만 남아
  //   dedupByDay에서 선택되어 토·일마다 $22~$26 스파이크가 찍혔음 (2026-11-28 확인). → 제거
  nickel: "Ni",
  // manganese: TE는 저순도 Mn ore 스크래핑, KOMIS(순수 Mn 99.7%)와 값이 크게 다름 → 제거
  copper: "Cu",
  aluminum: "Al",
  tin: "Sn",
  lead: "Pb",
  zinc: "Zn",
  gold: "Au",
  silver: "Ag"
};

function parseNumber(text) {
  return Number(String(text).replace(/,/g, ""));
}

// 외부 단위 → USD/kg 정규화. CNY 단위는 usdcny 없으면 null.
export function normalizeToUsdPerKg(value, unit, usdcny) {
  const v = Number(value);
  if (!Number.isFinite(v)) return null;

  switch (unit) {
    case "USD/T":
    case "USD/MT":
      return v / 1000;
    case "USD/Lbs":
      return v * 2.20462;
    case "USD/t.oz":
    case "USD/oz":
      // 트로이 온스 1 oz = 31.1035 g → USD/kg = USD/oz × 32.1507
      return v * 32.1507;
    case "CNY/T":
      return usdcny ? v / 1000 / usdcny : null;
    case "CNY/mtu":
      // mtu(metric tonne unit) = 광석 1톤당 함량 1% 분량.
      // 100% 함량 기준으로 환산: CNY/mtu × 100 → CNY/T metal basis
      return usdcny ? (v * 100) / 1000 / usdcny : null;
    default:
      return null;
  }
}

export function extractCurrency(html, symbol) {
  const pattern = new RegExp(
    `data-symbol="${symbol}:CUR"[\\s\\S]{0,1500}?<td[^>]*id="p"[\\s\\S]{0,300}?([\\d,]+\\.\\d+)`
  );
  const match = html.match(pattern);
  return match ? parseNumber(match[1]) : null;
}

// 네이버 환율 '일별 시세' 페이지에서 전일 매매기준율 추출.
// 2026-12-03 박현오이사 수정안: KOMIS 가격이 전일 기준이므로 환율도 전일 공시 기준으로 맞춤.
// Daily Quote 페이지의 첫 번째 데이터 행이 가장 최근 공시 매매기준율 (당일 오전 ~ 전일).
// 실패 시 메인 페이지 실시간값으로 폴백, 그것도 실패하면 TE로 폴백.
async function fetchNaverUsdKrwPreviousDay() {
  try {
    const res = await fetch(
      "https://finance.naver.com/marketindex/exchangeDailyQuote.naver?marketindexCd=FX_USDKRW",
      {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
        }
      }
    );
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    const html = new TextDecoder("euc-kr").decode(buf);
    // 테이블 첫 행: 날짜 | 매매기준율 | 전일대비 | ...
    // <td class="date">YYYY.MM.DD</td> ... <td class="num">N,NNN.NN</td>
    const m = html.match(
      /<td class="date">\s*(\d{4}\.\d{2}\.\d{2})\s*<\/td>[\s\S]{0,300}?<td class="num">\s*([\d,]+\.\d+)\s*<\/td>/
    );
    if (m) {
      console.log(`[fx] 전일 매매기준율: ${m[1]} → ${m[2]}`);
      return parseNumber(m[2]);
    }
    return null;
  } catch (error) {
    console.warn("[fx] 네이버 일별시세 fetch 실패:", error.message);
    return null;
  }
}

// 네이버 메인 페이지 실시간 환율 (fallback 전용)
async function fetchNaverUsdKrwLive() {
  try {
    const res = await fetch("https://finance.naver.com/marketindex/", {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36" }
    });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    const html = new TextDecoder("euc-kr").decode(buf);
    const m = html.match(/FX_USDKRW[\s\S]{0,800}?<span class="value">([\d,]+\.\d+)<\/span>/);
    return m ? parseNumber(m[1]) : null;
  } catch { return null; }
}

export function parseCommodities(commoditiesHtml, usdcny) {
  const pattern =
    /href="\/commodity\/([a-z0-9-]+)"[\s\S]{0,300}?<b>([^<]+)<\/b>[\s\S]{0,1000}?<div[^>]*font-size[^>]*>([^<]+)<\/div>[\s\S]{0,1000}?<td[^>]*id="p"[^>]*>[\s\n]*([\d,]+(?:\.\d+)?)/g;

  const prices = {};
  for (const match of commoditiesHtml.matchAll(pattern)) {
    const [, slug, name, unitRaw, valueRaw] = match;
    const symbol = COMMODITY_MAP[slug];
    if (!symbol) continue;
    if (prices[symbol]) continue;

    const unit = unitRaw.trim();
    const raw = parseNumber(valueRaw);
    const usd = normalizeToUsdPerKg(raw, unit, usdcny);

    prices[symbol] = {
      name: name.trim(),
      usd: usd != null ? Number(usd.toFixed(4)) : null,
      unit: "USD/kg",
      raw,
      rawUnit: unit,
      source: "Trading Economics"
    };
  }

  return prices;
}

// Johnson Matthey 4대 PGM base price fetch. KOMIS/LME/LBMA에 없는 PGM 공식 소스.
// 페이지 HTML 안 JSON 구조: {"metalCode":"Rh","metalValueDate":"04/08/2026","price":"8250","metalName":"Rhodium"}
// 코드 → 심볼 매핑: Ir → Ir, Rh → Rh, Pd → Pd (KOMIS와 중복이라 미사용), Ru → 미사용
async function fetchJohnsonMattheyPGM() {
  try {
    const res = await fetch(
      "https://matthey.com/products-and-markets/pgms-and-circularity/pgm-management",
      { headers: FETCH_HEADERS }
    );
    if (!res.ok) return {};
    const html = await res.text();
    // HTML-encoded JSON 안에서 metalCode + price + metalName 추출 (가장 최신 우선)
    const pattern = /&quot;metalCode&quot;:&quot;([A-Za-z]+)&quot;,&quot;metalValueDate&quot;:&quot;([\d\/]+)&quot;,&quot;price&quot;:&quot;([\d.]+)&quot;,&quot;metalName&quot;:&quot;([A-Za-z]+)&quot;/g;
    const seen = new Set();
    const results = {};
    for (const m of html.matchAll(pattern)) {
      const [, code, date, priceStr, name] = m;
      if (seen.has(code)) continue; // 첫 번째(가장 최신)만
      seen.add(code);
      const rawOz = parseNumber(priceStr);
      if (!Number.isFinite(rawOz) || rawOz <= 0) continue;
      results[code] = {
        name,
        usd: Number((rawOz * 32.1507).toFixed(4)),
        unit: "USD/kg",
        raw: rawOz,
        rawUnit: "USD/oz",
        source: "Johnson Matthey",
        date
      };
    }
    return results;
  } catch (e) {
    console.warn("[jm] Johnson Matthey fetch 실패:", e.message);
    return {};
  }
}

export async function fetchPricesFromSources() {
  // USDKRW는 네이버(하나은행 매매기준율) 우선, 실패 시 TE 폴백.
  // USDCNY는 TE 그대로 (네이버에 USDCNY 직접 비율 없음).
  const [commoditiesRes, currenciesRes, naverPrev, jmPgm] = await Promise.all([
    fetch("https://tradingeconomics.com/commodities", { headers: FETCH_HEADERS }),
    fetch("https://tradingeconomics.com/currencies", { headers: FETCH_HEADERS }),
    fetchNaverUsdKrwPreviousDay(),
    fetchJohnsonMattheyPGM()
  ]);
  // 전일 매매기준율 → 실패 시 실시간 → 실패 시 TE 순서 폴백
  const naverUsdKrw = naverPrev ?? (await fetchNaverUsdKrwLive());

  if (!commoditiesRes.ok || !currenciesRes.ok) {
    throw new Error(
      `Trading Economics 응답 실패: commodities=${commoditiesRes.status}, currencies=${currenciesRes.status}`
    );
  }

  const [commoditiesHtml, currenciesHtml] = await Promise.all([
    commoditiesRes.text(),
    currenciesRes.text()
  ]);

  // 2026-12-04 임시 override — 네이버 일별시세 페이지('exchangeDailyQuote.naver')가
  //   "이 페이지는 더 이상 제공되지 않습니다"로 폐쇄됨 → 전일 매매기준율 자동 수집 불가.
  //   박현오이사 지시로 당분간 1317로 고정. 새 소스(Npay 증권 등) 전환 후 FX_OVERRIDE 제거 예정.
  //   코드로 아래 한 줄만 바꾸면 자동 수집으로 복귀: const usdkrw = naverUsdKrw ?? extractCurrency(currenciesHtml, "USDKRW");
  const FX_OVERRIDE = 1317.20;
  const usdkrw = FX_OVERRIDE;
  const usdcny = extractCurrency(currenciesHtml, "USDCNY");
  const prices = parseCommodities(commoditiesHtml, usdcny);

  // Johnson Matthey PGM 병합 (Rh, Ir — KOMIS/TE/LBMA에 없음)
  // Pd는 KOMIS 우선이라 여기선 skip. Ru는 우리 상품 목록에 없음.
  if (jmPgm.Rh) prices.Rh = jmPgm.Rh;
  if (jmPgm.Ir) prices.Ir = jmPgm.Ir;

  return {
    exchangeRate: { USD_KRW: usdkrw, USD_CNY: usdcny },
    prices,
    fetchedAt: new Date().toISOString()
  };
}
