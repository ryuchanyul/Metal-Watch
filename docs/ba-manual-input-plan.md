# Ba 수동입력 기능 기획서

> 2026-11-28 작성. 사용자 요구: "Ba 수동입력 기능 설계 + 차트는 안내 메시지만 표시".

## 1. 배경

- Ba(바륨)는 자동 수집 소스가 없다 (KOMIS·TE·JM·Kitco 모두 미제공, 2026-10월 조사 완료).
- 현재 `public/app.js`에 `usd: 25`, `usdRange: 5`가 하드코딩됨 → 변경하려면 코드 수정·재배포 필요.
- 상세 차트 접근 시 `/api/history?symbol=Ba`가 빈 배열 → 공백 그래프 (사용자 신고).

## 2. 목표 (좁힘)

- **분기마다 Ba 가격을 UI에서 갱신**할 수 있어야 한다 (코드 수정 없이).
- **시세표에 최신 갱신값이 반영**된다.
- **상세 차트는 그리지 않고 안내 메시지만** 표시한다 (사용자 명시).
- 다른 수동 종목이 추후 생기면 같은 구조로 재사용 가능해야 한다.

## 3. 비목표

- Ba 가격의 시계열 그래프는 그리지 않는다.
- 자동 수집은 시도하지 않는다.
- 다중 입력자 협업·히스토리 뷰·승인 플로우는 범위 밖.

## 4. 데이터 흐름

```
[사용자]
   │  (시세표 Ba 행의 "갱신" 버튼 클릭)
   ▼
[모달: 가격, 범위(±), 메모 입력]
   │  (저장 클릭)
   ▼
[POST /api/manual/update]  ← X-Admin-Token 헤더 검증
   │
   ▼
[price_snapshots INSERT]
   symbol='Ba', source='Manual', usd_per_kg=<값>, raw_value=<값>, raw_unit='USD/kg'
   │
   ▼
[프론트 리프레시]
   시세표 Ba 행이 DB 최신 Manual 포인트로 갱신 (하드코딩 제거)
```

## 5. 핵심 설계 결정

### 5.1 수동값은 기존 `price_snapshots` 테이블 재사용

- 새 테이블 만들지 않는다. `source='Manual'` 라벨로 구분.
- 기존 `fetchLatestData()`가 source 무관 최신 포인트를 집계하므로 그대로 호환.
- 가드 처리: `SANITY_RANGE`에 Ba 추가 (예: `[5, 50]`). 수동 입력도 가드에 걸리면 저장 거부.

### 5.2 상세 차트는 안내 메시지 박스

- Ba 선택 시 차트 자리에 안내 박스:
  > **Ba(바륨) — 분기 수동 갱신 종목**
  > 자동 수집 소스 미제공. 최근 갱신: YYYY-MM-DD · $25 ±$5
  > "가격 갱신" 버튼으로 수동 입력
- 안내 박스는 `isEstimate: true` 플래그로 분기.
- 재사용성: 앞으로 수동 종목이 늘어나도 같은 박스 컴포넌트.

### 5.3 시세표 Ba 행의 "현재값"

- `public/app.js`의 하드코딩 `usd: 25`, `monthlyAvg: 25` 제거.
- `fetchLatestData()`가 Ba의 DB 최신 Manual 포인트를 읽어 반환하도록 수정.
- usdRange는 DB에 저장이 애매 → 메모 필드(JSON)에 저장하거나 고정값 유지 중 택일 → **고정값 ±$5 유지** (단순함).

### 5.4 인증 — 단순 ADMIN_TOKEN 헤더

- Vercel 환경변수 `ADMIN_TOKEN` 설정.
- `api/manual/update.js`가 `X-Admin-Token` 헤더를 검증. 불일치 → 401.
- 프론트는 토큰을 `localStorage.adminToken`에 저장 (최초 입력 시 프롬프트 1회).
- **보안 한계**:
  - XSS가 있으면 토큰 탈취 가능. Metal Watch는 사용자 콘텐츠 렌더링을 `innerHTML`로 하는 XSS 지점이 메모리에 기록돼 있음 (분석표). 그 수정 전에는 Ba 입력 토큰이 위험할 수 있음.
  - 단기 대안: 토큰을 localStorage 대신 매번 수동 입력 (불편하지만 안전).
- **장기**: Supabase Auth로 로그인 도입. 미해결 보안 이슈 메모리 참조.

### 5.5 API 스펙

**`POST /api/manual/update`**

요청:
```http
POST /api/manual/update
Content-Type: application/json
X-Admin-Token: <ADMIN_TOKEN>

{
  "symbol": "Ba",
  "usd_per_kg": 27.5,
  "note": "2026 Q4 분기 갱신"
}
```

서버 처리:
1. 토큰 검증 (환경변수와 일치)
2. `symbol`이 화이트리스트(`['Ba']`)에 있는지
3. `usd_per_kg > 0` 및 `SANITY_RANGE[symbol]` 범위 내인지
4. `price_snapshots`에 insert (collected_at = 현재 UTC)
5. 응답: `{ ok: true, inserted: {...} }`

응답 코드:
- 200: 성공
- 400: 심볼/값 유효성 실패
- 401: 토큰 불일치
- 422: 가드 범위 초과

### 5.6 프론트 UI

**시세표 Ba 행**:
- 가격 셀 옆에 작은 ✏️ 아이콘 버튼 (hover 시 "가격 갱신")
- 클릭 시 모달 열림

**모달**:
- 필드: 가격(USD/kg), 메모(선택)
- 저장 버튼 → API 호출
- 최초 사용 시: 토큰 입력 프롬프트 (1회)
- 성공 시: 모달 닫힘 + 시세표 자동 리프레시

**상세 뷰 — Ba 안내 박스**:
- 차트 영역에 안내 박스로 대체
- "가격 갱신" 버튼으로 모달 재사용

## 6. 작업 범위 추정

| 항목 | 파일 | 추정 LOC |
|---|---|---|
| API | `api/manual/update.js` (신규) | ~50 |
| 환경변수 문서 | `.env.example` | +2 |
| 시세표 UI | `public/app.js`, `public/styles.css` | +60 / +30 |
| 상세 차트 안내 박스 | `public/app.js`, `public/styles.css` | +40 / +20 |
| isEstimate 하드코딩 제거 | `public/app.js`, `lib/db.js` | -10 / +5 |
| 가드 범위 등록 | `scripts/backfill-all-komis.js` SANITY_RANGE | +1 |
| 초기 시드 | Supabase SQL 1회 | - |
| **총계** | | **~210줄, 반나절** |

## 7. 마이그레이션 순서

1. Vercel 환경변수 `ADMIN_TOKEN` 설정 (임의 32자 토큰)
2. `api/manual/update.js` 배포
3. 수동 SQL로 Ba 초기값 insert ($25, 현재 날짜) — 하드코딩 제거 전 시세표가 빈 값 되는 것 방지
4. 프론트 변경 배포 (하드코딩 제거 + 모달 추가)
5. 테스트: 모달에서 $26 입력 → 시세표 갱신 확인

## 8. 롤백

- 코드: git revert
- DB: `source='Manual'` 행 삭제로 원복

## 9. 리스크

| 리스크 | 완화 |
|---|---|
| ADMIN_TOKEN 유출 | 환경변수만, localStorage 사용 시 XSS 수정 선행 권고 |
| 사용자가 분기 갱신을 잊음 | 시세표에 "마지막 갱신일" 표시, 90일 초과면 "⚠ 오래됨" 배지 |
| 값 실수 입력 | SANITY_RANGE 가드 + 모달에서 "현재값 대비 ±N%" 미리보기 |

## 10. 결정 필요 사항

- [ ] `ADMIN_TOKEN` 방식 OK? 아니면 Supabase Auth 도입을 선행할지?
- [ ] 안내 박스 문구 확정?
- [ ] 초기 값 $25 ±$5 그대로 유지?
- [ ] 다른 수동 종목(향후) 생각하고 범용 구조로 갈지, Ba 전용으로 단순화할지?
