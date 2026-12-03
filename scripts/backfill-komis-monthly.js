// KOMIS 월간 JSON → Supabase 적재 (source='KOMIS (월간)').
// 2026-12-03 박현오이사 1차 수정안 Phase C.
//
// 멱등 전략: 월간 KOMIS source 전체 삭제 후 재삽입.
// 가드는 적용하지 않음 (월간 데이터는 일간과 동일한 factor를 쓰므로 일간 가드가 이미 커버).

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const { SUPABASE_URL, SUPABASE_SERVICE_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
  console.error("환경변수 누락: SUPABASE_URL, SUPABASE_SERVICE_KEY");
  process.exit(1);
}

const MONTHLY_SOURCE = "KOMIS (월간)";
const CHUNK_SIZE = 500;

const SYMBOLS = [
  { file: "li",    db: "Li",    rawUnit: "USD/MT" }, // 2026-12-03 Carbonate 변경
  { file: "co",    db: "Co",    rawUnit: "USD/MT" },
  { file: "ni",    db: "Ni",    rawUnit: "USD/ton" },
  { file: "cu",    db: "Cu",    rawUnit: "USD/ton" },
  { file: "al",    db: "Al",    rawUnit: "USD/ton" },
  { file: "sn",    db: "Sn",    rawUnit: "USD/ton" },
  { file: "zn",    db: "Zn",    rawUnit: "USD/ton" },
  { file: "pb",    db: "Pb",    rawUnit: "USD/ton" },
  { file: "mo",    db: "Mo",    rawUnit: "USD/mt" },
  { file: "w_wc",  db: "W_WC",  rawUnit: "USD/kg" },
  { file: "w_wo3", db: "W_WO3", rawUnit: "USD/MT" },
  { file: "au",    db: "Au",    rawUnit: "USD/oz" },
  { file: "ag",    db: "Ag",    rawUnit: "USD/oz" },
  { file: "pd",    db: "Pd",    rawUnit: "USD/oz" },
  { file: "mg",    db: "Mg",    rawUnit: "USD/T" },
  { file: "ti",    db: "Ti",    rawUnit: "USD/MT" },
  { file: "in",    db: "In",    rawUnit: "USD/kg" }
];

const here = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(here, "data");

async function deleteRowsBySource(source) {
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/price_snapshots?source=eq.${encodeURIComponent(source)}`,
    {
      method: "DELETE",
      headers: {
        apikey: SUPABASE_SERVICE_KEY,
        Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
        Prefer: "return=minimal"
      }
    }
  );
  if (!res.ok) {
    throw new Error(`삭제 실패: ${res.status} ${await res.text()}`);
  }
  console.log(`[정리] source='${source}' 전체 삭제`);
}

async function insertChunk(rows) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/price_snapshots`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: SUPABASE_SERVICE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
      Prefer: "return=minimal"
    },
    body: JSON.stringify(rows)
  });
  if (!res.ok) {
    throw new Error(`insert 실패: ${res.status} ${await res.text()}`);
  }
}

async function loadAndInsertOne({ file, db, rawUnit }) {
  const path = join(DATA_DIR, `${file}-komis-monthly.json`);
  try {
    const raw = await readFile(path, "utf-8");
    const points = JSON.parse(raw);
    const rows = points.map(([date, usdPerKg, rawValue]) => ({
      symbol: db,
      usd_per_kg: Number(usdPerKg),
      raw_value: Number(rawValue),
      raw_unit: rawUnit,
      source: MONTHLY_SOURCE,
      collected_at: new Date(date + "T00:00:00Z").toISOString()
    }));
    for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
      await insertChunk(rows.slice(i, i + CHUNK_SIZE));
    }
    console.log(`[월간 적재] ${db}: ${rows.length}행`);
    return rows.length;
  } catch (e) {
    console.warn(`[월간 skip] ${db}: ${e.message}`);
    return 0;
  }
}

async function main() {
  console.log(`[월간 백필 시작] KOMIS 월간 (${SYMBOLS.length} 종목)`);
  await deleteRowsBySource(MONTHLY_SOURCE);

  let total = 0;
  for (const sym of SYMBOLS) {
    total += await loadAndInsertOne(sym);
  }
  console.log(`[월간 백필 완료] 총 ${total}행 @ ${new Date().toISOString()}`);
}

main().catch((error) => {
  console.error("[월간 백필 실패]", error);
  process.exit(1);
});
