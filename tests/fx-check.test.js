import { test } from "node:test";
import assert from "node:assert/strict";
import { checkUsdKrw } from "../lib/fx-check.js";

test("네이버·TE 일치 → 네이버 저장, 경고 없음", () => {
  const r = checkUsdKrw({ naver: 1317.3, te: 1320.1, prev: 1316.8 });
  assert.equal(r.rate, 1317.3);
  assert.equal(r.source, "naver");
  assert.equal(r.alerts.length, 0);
});

test("네이버·TE 3% 넘게 차이 → 네이버 저장 + 경고", () => {
  const r = checkUsdKrw({ naver: 1317.3, te: 1400, prev: 1316.8 });
  assert.equal(r.rate, 1317.3);
  assert.equal(r.alerts.length, 1);
});

test("네이버 실패 → TE 대체 저장 + 경고", () => {
  const r = checkUsdKrw({ naver: null, te: 1320.1, prev: 1316.8 });
  assert.equal(r.rate, 1320.1);
  assert.equal(r.source, "te");
  assert.equal(r.alerts.length, 1);
});

test("네이버가 범위 밖(파싱 오류) → TE 대체", () => {
  const r = checkUsdKrw({ naver: 13.17, te: 1320.1, prev: 1316.8 });
  assert.equal(r.source, "te");
});

test("둘 다 실패 → 저장 안 함 + 경고", () => {
  const r = checkUsdKrw({ naver: null, te: NaN, prev: 1316.8 });
  assert.equal(r.rate, null);
  assert.equal(r.alerts.length, 1);
});

test("직전 대비 3% 넘는 급변 → 저장하되 경고", () => {
  const r = checkUsdKrw({ naver: 1400, te: 1401, prev: 1317 });
  assert.equal(r.rate, 1400);
  assert.equal(r.alerts.length, 1);
});

test("직전값 없음(최초) → 급변 비교 생략", () => {
  const r = checkUsdKrw({ naver: 1317.3, te: 1320, prev: null });
  assert.equal(r.alerts.length, 0);
});
