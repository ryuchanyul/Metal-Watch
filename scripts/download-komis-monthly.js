// KOMIS 사이트에서 종목별 월간 가격 xlsx를 자동 다운로드.
// 2026-12-03 박현오이사 1차 수정안 Phase C: KOMIS 월간 공식 데이터 참조.
//
// 기존 download-komis.js와 거의 동일. 차이점:
//   1. srchField=month 라디오 선택 (일간 기본값에서 월간 모드로 전환)
//   2. 출력 경로: tmp/komis-monthly/{symbol}.xlsx
//   3. 기간은 1년 디폴트 (충분)
//
// GitHub Actions 매월 1일 실행용.

import { chromium } from "playwright";
import { mkdir, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const DOWNLOAD_DIR = join(here, "..", "tmp", "komis-monthly");

// download-komis.js의 TARGETS와 동일 구조
const TARGETS = [
  { category: "BaseMetals", korean: "동",       symbol: "cu" },
  { category: "BaseMetals", korean: "알루미늄", symbol: "al" },
  { category: "BaseMetals", korean: "니켈",     symbol: "ni" },
  { category: "BaseMetals", korean: "연",       symbol: "pb" },
  { category: "BaseMetals", korean: "아연",     symbol: "zn" },
  { category: "BaseMetals", korean: "주석",     symbol: "sn" },
  { category: "MinorMetals", korean: "리튬",   prcCrtrKeyword: "Carbonate", symbol: "li" },
  { category: "MinorMetals", korean: "코발트", prcCrtrKeyword: "CASH",      symbol: "co" },
  { category: "MinorMetals", korean: "몰리브덴", symbol: "mo" },
  { category: "MinorMetals", korean: "텅스텐", prcCrtrKeyword: "Carbide", symbol: "w_wc" },
  { category: "MinorMetals", korean: "텅스텐", prcCrtrKeyword: "Oxide",   symbol: "w_wo3" },
  { category: "MinorMetals", korean: "마그네슘", symbol: "mg" },
  { category: "MinorMetals", korean: "티타늄",   symbol: "ti" },
  { category: "MinorMetals", korean: "인듐",     symbol: "in" },
  { category: "EtcMnrl", korean: "금", symbol: "au" },
  { category: "EtcMnrl", korean: "은", symbol: "ag" },
  { category: "EtcMnrl", korean: "팔라듐", symbol: "pd" }
];

const CATEGORY_URL = {
  BaseMetals: "https://www.komis.or.kr/Komis/RsrcPrice/BaseMetals",
  MinorMetals: "https://www.komis.or.kr/Komis/RsrcPrice/MinorMetals",
  EtcMnrl: "https://www.komis.or.kr/Komis/RsrcPrice/EtcMnrl"
};

const FETCH_TIMEOUT = 30_000;

async function setupDir() {
  if (existsSync(DOWNLOAD_DIR)) {
    await rm(DOWNLOAD_DIR, { recursive: true, force: true });
  }
  await mkdir(DOWNLOAD_DIR, { recursive: true });
}

async function getSelectOptions(page, selector) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return [];
    return Array.from(el.options).map((o) => ({
      value: o.value,
      text: (o.textContent || "").trim()
    }));
  }, selector);
}

async function downloadOne(page, target) {
  const url = CATEGORY_URL[target.category];
  console.log(`[${target.symbol}] 페이지 로드: ${target.category}`);
  await page.goto(url, { waitUntil: "networkidle", timeout: FETCH_TIMEOUT });

  // 1. 월간 라디오 선택 — srchField radio의 value=month
  await page.evaluate(() => {
    const monthRadio = document.querySelector('input[name="srchField"][value="month"]');
    if (monthRadio) {
      monthRadio.click();
      monthRadio.checked = true;
      monthRadio.dispatchEvent(new Event("change", { bubbles: true }));
    }
  });
  await page.waitForTimeout(500);

  // 2. 광종 선택
  await page.waitForFunction(
    () => document.querySelectorAll("#srchMnrkndUnqCd option").length > 1,
    { timeout: FETCH_TIMEOUT }
  );
  const options = await getSelectOptions(page, "#srchMnrkndUnqCd");
  const match =
    options.find((o) => o.text.trim() === target.korean) ||
    options.find((o) => o.text.trim().startsWith(target.korean));
  if (!match) {
    throw new Error(
      `광종 '${target.korean}' 못 찾음. 옵션: ${options.map((o) => o.text).join(", ")}`
    );
  }
  console.log(`[${target.symbol}] 광종: ${match.text}`);
  await page.selectOption("#srchMnrkndUnqCd", match.value);
  await page.waitForTimeout(800);

  // 3. 가격기준 선택 (필요 시)
  if (target.prcCrtrKeyword) {
    const prcOptions = await getSelectOptions(page, "#srchPrcCrtr");
    const keyword = target.prcCrtrKeyword.toUpperCase();
    const prcMatch = prcOptions.find((o) =>
      o.text.toUpperCase().includes(keyword)
    );
    if (!prcMatch) {
      throw new Error(
        `가격기준 '${target.prcCrtrKeyword}' 못 찾음. 옵션: ${prcOptions.map((o) => o.text).join(", ")}`
      );
    }
    console.log(`[${target.symbol}] 가격기준: ${prcMatch.text}`);
    await page.selectOption("#srchPrcCrtr", prcMatch.value);
    await page.waitForTimeout(300);
  }

  // 4. 검색 실행
  await page.click('button:has-text("검색"), a:has-text("검색"), [onclick*="onSearch"]');
  await page.waitForLoadState("networkidle", { timeout: FETCH_TIMEOUT });

  // 5. 엑셀 다운로드 트리거
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: FETCH_TIMEOUT }),
    page.evaluate(() => {
      if (typeof downExcel === "function") {
        downExcel();
      } else {
        throw new Error("downExcel 함수 없음");
      }
    })
  ]);

  const filename = `${target.symbol}.xlsx`;
  const dest = join(DOWNLOAD_DIR, filename);
  await download.saveAs(dest);
  console.log(`[${target.symbol}] 월간 저장 완료: ${filename}`);
}

async function main() {
  await setupDir();

  const browser = await chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-blink-features=AutomationControlled"]
  });
  const context = await browser.newContext({
    acceptDownloads: true,
    userAgent:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
  });
  const page = await context.newPage();

  let success = 0;
  const failures = [];
  for (const target of TARGETS) {
    try {
      await downloadOne(page, target);
      success += 1;
    } catch (error) {
      console.error(`[${target.symbol}] 실패:`, error.message);
      failures.push({ symbol: target.symbol, error: error.message });
    }
  }
  console.log(`\n=== 월간 수집 결과: ${success}/${TARGETS.length} 성공 ===`);

  await browser.close();

  if (failures.length > 0) {
    console.warn(`[부분 실패] ${failures.length}건`);
  }
  if (success === 0) {
    console.error("[중대 실패] 모든 종목 다운로드 실패");
    process.exit(1);
  }
}

main().catch((error) => {
  console.error("[다운로드 실패]", error);
  process.exit(1);
});
