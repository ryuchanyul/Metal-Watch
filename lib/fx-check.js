// USD/KRW 환율 병행 체크.
// 네이버(하나은행 매매기준율)를 기준으로 쓰고, 보조 소스(open.er-api)와 직전 저장값으로 검증한다.
//
// 규칙:
//   - 정상 범위(FX_MIN~FX_MAX) 밖의 값은 무효로 본다.
//   - 네이버가 유효하면 네이버를 저장. 보조와 FX_CROSS_LIMIT 넘게 다르면 경고.
//   - 네이버가 무효이고 보조가 유효하면 보조를 저장하고 경고.
//   - 둘 다 무효이면 저장하지 않는다(직전 값 유지) + 경고.
//   - 저장할 값이 직전 저장값과 FX_JUMP_LIMIT 넘게 다르면 경고.

export const FX_MIN = 1000;
export const FX_MAX = 2000;
export const FX_CROSS_LIMIT = 0.03; // 네이버 vs 보조 3%
export const FX_JUMP_LIMIT = 0.03; // 직전 저장값 대비 3%

const isValid = (v) => Number.isFinite(v) && v >= FX_MIN && v <= FX_MAX;
const pct = (a, b) => Math.abs(a - b) / b;
const fmt = (v) => (Number.isFinite(v) ? v.toFixed(2) : "없음");

export function checkUsdKrw({ naver, backup, prev }) {
  const alerts = [];
  let rate = null;
  let source = null;

  if (isValid(naver)) {
    rate = naver;
    source = "naver";
    if (isValid(backup) && pct(naver, backup) > FX_CROSS_LIMIT) {
      alerts.push(
        `네이버 ₩${fmt(naver)} vs 보조 ₩${fmt(backup)} — ${(pct(naver, backup) * 100).toFixed(1)}% 차이 (네이버 값 저장)`
      );
    }
  } else if (isValid(backup)) {
    rate = backup;
    source = "backup";
    alerts.push(`네이버 환율 수집 실패(값: ${fmt(naver)}) → 보조 ₩${fmt(backup)}로 대체 저장`);
  } else {
    alerts.push(
      `네이버(${fmt(naver)})·보조(${fmt(backup)}) 모두 실패 — 저장 안 함, 직전 값 ₩${fmt(prev)} 유지`
    );
  }

  if (rate != null && isValid(prev) && pct(rate, prev) > FX_JUMP_LIMIT) {
    alerts.push(
      `직전 ₩${fmt(prev)} → 이번 ₩${fmt(rate)} — ${(pct(rate, prev) * 100).toFixed(1)}% 급변`
    );
  }

  return { rate, source, alerts };
}
