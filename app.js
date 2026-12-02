/* =====================================================================
   GORAE LIVE — app.js  (Vanilla JS, 빌드 불필요)

   흐름
   1) DEMO_MODE=true  → 아래 고정된 demoData만 사용 (랜덤/가짜 실시간 생성 없음)
   2) DEMO_MODE=false → API_URL을 15초마다 fetch() 하여 바뀐 부분만 화면 갱신
      - 페이지 전체 reload 없음
      - 호출 실패 시 기존 화면 유지 + 작은 상태 표시만 변경

   공개 규칙 (API가 이미 마스킹해서 보내더라도 프론트에서 한 번 더 보호)
   - 이름은 항상 마스킹 (김은우 → 김○우, 김은 → 김○)
   - 100% PASS 기록만 표시 (score < 100 또는 result가 PASS가 아니면 버림)
   - 화면에는 time / student / course / unit 만 사용 (그 외 필드는 읽지 않음)
   - RETRY는 통계 숫자로만 사용
   ===================================================================== */

/* ---------------------------------------------------------------------
   CONFIG — 실제 연결 시 여기만 수정하세요
   --------------------------------------------------------------------- */

// Google Apps Script Web App 배포 URL (…/exec). 아직 없음 → 비워 둠.
// ⚠ 연결 시 fetch에 커스텀 헤더를 넣지 마세요. (Apps Script는 CORS preflight를 처리하지 못함)
// [V11] GORAE LIVE 전용 배포 "GORAE LIVE V11 YESTERDAY" (버전 28, 어제 기록 포함). 이전 배포(AKfycbzHYsx…)는 SMS 등 그대로 둠
const API_URL = "https://script.google.com/macros/s/AKfycbyhLRF23aate1nbzRfIhou2v7bOgTYLYk_RuMQoGi96bwP_YGKunjp2vRAx4kz1A9buzg/exec?live=1";

// true: 고정 demoData로 디자인 확인 / false: API_URL에서 실제 데이터 사용
const DEMO_MODE = false;

const REFRESH_INTERVAL_MS = 60000; // 자동 갱신 간격 (15초)
const FETCH_TIMEOUT_MS = 10000;    // 응답이 이보다 늦으면 실패로 처리
const FEED_MAX = 10;               // LIVE FEED에 표시할 최대 줄 수 (latest 포함, 최신순)
const FEED_MOBILE_COLLAPSED = 5;   // 모바일 LIVE FEED 기본 표시 개수 (MORE로 최대 FEED_MAX)
const MINI_CARD_COUNT = 3;         // PC JUST PASSED 옆 작은 카드 수
const DRILL_CARD_COUNT = 5;        // [V10] JUST COMPLETED DRILL 카드 수 (최신순)
// [V10] 기간 이벤트 표시: 그 탭을 볼 때 오늘(KST)이 기간 안이면 작게만 표시. 집계와 무관 — 기간이 지나면 저절로 사라짐
const PERIOD_EVENTS = [{ period: "week", from: "2026-09-21", to: "2026-09-27", label: "PASS WEEK · SEP 21–27" }];
const NEW_BADGE_MINUTES = 10;      // 최근 PASS가 이 시간(분) 이내면 NEW 배지 표시
const TIME_ZONE = "Asia/Seoul";

// 고래 이미지 경로 — 최종 이미지로 교체 시 파일만 바꾸거나 여기 경로(.webp 등)만 수정
// (히어로 고래 / JUST PASSED 왕관 고래는 index.html의 <img src>에서 지정)
// (벡터 variation: assets/whale-avatar-basic|star|book|crown.svg — 필요하면 목록에 추가)
const WHALE_AVATARS = [
  "assets/gorae-whale-avatar.webp",
];

// 학습앱으로 돌아가기 링크 — 아직 URL 없음. 값을 넣으면 화면 상단에 링크가 나타남.
const APP_BACK_URL = "";

/* ---------------------------------------------------------------------
   DEMO DATA — 고정값. 실제 학생 데이터가 아닌 목업용 샘플입니다.
   (API 예상 응답과 동일한 구조)
   --------------------------------------------------------------------- */
const demoData = {
  generatedAt: "2026-09-23T14:32:18+09:00",
  stats: { learners: 28, pass: 43, completed: 61, retry: 12 },
  latestPass: { time: "14:32", student: "김○은", course: "워드마스터 중등 Basic", unit: "Day 03", score: 100 },
  recentPasses: [
    { time: "14:29", student: "문○광", course: "경선식 영단어", unit: "Unit 12" },
    { time: "14:26", student: "이○인", course: "워드마스터 중등 실력", unit: "Day 07" },
    { time: "14:22", student: "박○지", course: "문법", unit: "Chapter 3" },
    { time: "14:18", student: "정○서", course: "고등 모의고사", unit: "Day 02" },
    { time: "14:15", student: "한○진", course: "워드마스터 중등 Basic", unit: "Day 01" },
    { time: "14:11", student: "임○유", course: "문법", unit: "Chapter 2" },
  ],
};

/* =====================================================================
   내부 상태
   ===================================================================== */
const state = {
  data: null,             // 마지막으로 성공한 (정규화된) 데이터
  stats: {},              // 현재 화면에 표시 중인 통계 숫자
  latestKey: null,        // 현재 JUST PASSED 카드의 식별 키
  tickerKey: "",          // ticker 내용이 바뀌었는지 확인용
  firstRender: true,
  lastSuccessAt: null,
  timer: null,
  inFlight: false,
};

const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const $ = (sel) => document.querySelector(sel);

/* =====================================================================
   유틸: 이름 마스킹 / 시간 / 정규화
   ===================================================================== */

/**
 * 공개용 이름 마스킹
 *  김은우 → 김○우 / 김은 → 김○ / 남궁민수 → 남○○수
 *  이미 ○(또는 *)로 마스킹된 이름은 그대로 사용
 */
function maskName(raw) {
  const name = String(raw ?? "")
    .replace(/\(.*?\)|\[.*?\]/g, "") // "김은우(중2)" 같은 부가표기 제거
    .replace(/\s+/g, "")
    .trim();
  if (!name) return "";
  if (/[○◯*]/.test(name)) return name.replace(/[◯*]/g, "○");

  const chars = Array.from(name);
  if (chars.length === 1) return "○";
  if (chars.length === 2) return chars[0] + "○";
  return chars[0] + "○".repeat(chars.length - 2) + chars[chars.length - 1];
}

const kstTimeFmt = new Intl.DateTimeFormat("ko-KR", {
  timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
const kstDateFmt = new Intl.DateTimeFormat("ko-KR", {
  timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit", weekday: "short",
});

function kstParts(date, fmt) {
  const out = {};
  for (const p of fmt.formatToParts(date)) out[p.type] = p.value;
  return out;
}

/** "HH:MM:SS" (KST) */
function formatClock(date) {
  const p = kstParts(date, kstTimeFmt);
  return `${p.hour}:${p.minute}:${p.second}`;
}

/** "2026. 09. 23 (수)" (KST) */
function formatDate(date) {
  const p = kstParts(date, kstDateFmt);
  return `${p.year}. ${p.month}. ${p.day} (${p.weekday})`;
}

/** API의 time 값을 "HH:MM"으로 통일 ("14:32", "14:32:10", ISO 문자열 모두 허용) */
function formatPassTime(value) {
  const s = String(value ?? "").trim();
  const m = s.match(/^(\d{1,2}):(\d{2})/);
  if (m) return `${m[1].padStart(2, "0")}:${m[2]}`;
  const d = new Date(s);
  if (s && !Number.isNaN(d.getTime())) return formatClock(d).slice(0, 5);
  return "";
}

/** "HH:MM" → 분 단위 */
function toMinutes(hhmm) {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm || "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

function toCount(v) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
}

function cleanText(v) {
  return String(v ?? "").replace(/\s+/g, " ").trim();
}

/**
 * PASS 한 건을 공개 가능한 형태로 정리.
 * 100% PASS가 아니면 null (→ 화면에 절대 나오지 않음)
 */
function sanitizePass(p) {
  if (!p || typeof p !== "object") return null;
  if (p.score != null && p.score !== "" && Number(p.score) < 100) return null;
  if (p.result != null && p.result !== "" && !/pass/i.test(String(p.result))) return null;

  const student = maskName(p.student);
  if (!student) return null;
  return {
    time: formatPassTime(p.time),
    student,
    course: cleanText(p.course),
    unit: cleanText(p.unit),
  };
}

const passKey = (p) => (p ? [p.time, p.student, p.course, p.unit].join("|") : "");

/** API 응답 → 화면용 데이터 (허용된 필드만 추출) */
function normalize(raw) {
  if (!raw || typeof raw !== "object") throw new Error("Invalid payload");
  const s = raw.stats || {};
  const latest = sanitizePass(raw.latestPass);
  const latestK = passKey(latest);

  const recent = (Array.isArray(raw.recentPasses) ? raw.recentPasses : [])
    .map(sanitizePass)
    .filter((p) => p && passKey(p) !== latestK);

  const generatedAt = new Date(raw.generatedAt);
  return {
    generatedAt: Number.isNaN(generatedAt.getTime()) ? null : generatedAt,
    stats: {
      learners: toCount(s.learners),
      pass: toCount(s.pass),
      completed: toCount(s.completed),
      retry: toCount(s.retry),
    },
    latestPass: latest,
    recentPasses: recent,
    leaders: normalizeLeaders(raw.leaders),
    details: normalizeDetails(raw.details),
    // [V6] 추가 필드 — 없으면 null (옛 API): 화면은 기존과 똑같이 보임
    drillStat: s.drill == null || s.drill === "" ? null : toCount(s.drill), // toCount(null)은 0이 되므로 따로 처리
    testLeaders: normalizeOverall(raw.testLeaders, "unitCount"),
    drillLeaders: normalizeOverall(raw.drillLeaders, "setCount"),
    periods: normalizePeriods(raw.periods), // [V10] DAILY/WEEKLY/MONTHLY 요약 (옛 API면 null → 오늘 값 그대로)
    yesterdayDetails: normalizeDetails(raw.yesterdayDetails), // [V11] 어제 상세 목록 (과제 확인용). 옛 API면 null
    school: normalizeSchool(raw.school), // [V14] 학교 시험 대비 단계 완료 — 없으면 null (옛 API): 섹션은 숨김
    mock: normalizeMock(raw.mock), // [V13] 오늘 MOCK(모의고사) 완료 목록 — 없으면 null (옛 API): 섹션은 숨김
  };
}

/** [V10] 기간 요약 {learners, drill, pass} — DRILL(Day/Unit 완료)과 TEST PASS(고유 단원)는 합치지 않음 */
function normalizePeriods(raw) {
  if (!raw || typeof raw !== "object") return null;
  const one = (p) => (p && typeof p === "object"
    ? { learners: toCount(p.learners), drill: p.drill == null || p.drill === "" ? null : toCount(p.drill), pass: toCount(p.pass) }
    : null);
  const out = { today: one(raw.today), week: one(raw.week), month: one(raw.month), yesterday: one(raw.yesterday) }; // [V11] yesterday
  return out.today && out.week ? out : null;
}

/** [V6] 전체 단어장 합산 TOP 3 → 화면용 (허용된 필드만: 순위 / 개수 / 마스킹 이름)
    rank는 API가 보낸 dense rank 그대로. TEST = unitCount(UNITS), DRILL = setCount(Day/Unit 완료 수, DONE) — 서로 합치지 않음 */
function normalizeOverall(raw, countKey) {
  if (!raw || typeof raw !== "object") return null;
  const names = (v) => (Array.isArray(v) ? v : []).map(maskName).filter(Boolean);
  const clean = (p) => (Array.isArray(p && p.ranks) ? p.ranks : [])
    .map((r) => ({ rank: toCount(r && r.rank), count: toCount(r && r[countKey]), students: names(r && r.students) }))
    .filter((r) => r.rank >= 1 && r.rank <= 3 && r.count && r.students.length)
    .sort((a, b) => a.rank - b.rank);
  // [V8] ALL LEARNERS: TOP 3 밖의 나머지 참여자 (API가 정렬·제외 규칙 적용, 화면은 순서 그대로 · 순위 번호 없음)
  const learners = (p) => (Array.isArray(p && p.learners) ? p.learners : [])
    .map((l) => ({ student: maskName(l && l.student), count: toCount(l && l.count) }))
    .filter((l) => l.student && l.count >= 1);
  // [V10] 4·5위: TOP 3(dense rank) 밖 참여자(많은 순)에서 다음 두 학습량을 순위 번호로 → "조금만 더 하면 3위" / 나머지는 ALL LEARNERS
  const board = (p) => {
    const ranks = clean(p), rest = learners(p);
    if (ranks.length < 3) return { ranks, rest };
    const next = [...new Set(rest.map((l) => l.count))].slice(0, 2);
    return {
      ranks: ranks.concat(next.map((count, i) => ({ rank: 4 + i, count, students: rest.filter((l) => l.count === count).map((l) => l.student) }))),
      rest: rest.filter((l) => !next.includes(l.count)),
    };
  };
  const t = board(raw.today), w = board(raw.week), m = raw.month ? board(raw.month) : { ranks: null, rest: [] };
  const y = raw.yesterday ? board(raw.yesterday) : { ranks: null, rest: [] }; // [V11]
  return { today: t.ranks, week: w.ranks, month: m.ranks, yesterday: y.ranks, learners: { today: t.rest, week: w.rest, month: m.rest, yesterday: y.rest } };
}

/** [DETAILS] API details → 화면용 (허용된 필드만: 마스킹 이름 / 교재 / Day·Unit / 시간 / 학생별 PASS 횟수)
    목록은 API가 stats와 같은 기록·같은 조건으로 만든 것 — 프론트에서 다시 계산하지 않음
    개인정보: 학생별 학습(시도)·RETRY 횟수는 쓰지 않음, RETRY 기록은 학생 정보 없이 시간/교재/단원만 */
function normalizeDetails(raw) {
  if (!raw || typeof raw !== "object") return null;
  const records = (list) => (Array.isArray(list) ? list : [])
    .map((p) => ({ time: formatPassTime(p && p.time), student: maskName(p && p.student), course: cleanText(p && p.course), unit: cleanText(p && p.unit) }))
    .filter((p) => p.student);
  return {
    learners: (Array.isArray(raw.learners) ? raw.learners : [])
      .map((s) => ({ student: maskName(s && s.student), pass: toCount(s && s.pass) }))
      .filter((s) => s.student),
    passes: records(raw.passes),
    completed: records(raw.completed),
    retries: (Array.isArray(raw.retries) ? raw.retries : [])
      .map((p) => ({ time: formatPassTime(p && p.time), course: cleanText(p && p.course), unit: cleanText(p && p.unit) })),
    // [V7] 오늘 DRILL 완료 (API가 stats.drill과 같은 기준으로 만든 목록: 같은 날 같은 SET 반복은 최근 1건, 최신순). 옛 API면 null
    drills: Array.isArray(raw.drills)
      ? raw.drills
        .map((p) => {
          const set = toCount(p && p.set), of = toCount(p && p.setCount);
          return { time: formatPassTime(p && p.time), student: maskName(p && p.student), course: cleanText(p && p.course), unit: cleanText(p && p.unit), setLabel: set ? `SET ${set}${of ? "/" + of : ""}` : "SET" };
        })
        .filter((p) => p.student)
      : null,
    // [V10] 오늘 고유 TEST PASS(학생+단어장+단원마다 처음 PASS 1줄) / 오늘 학습 학생(학생별 DRILL SET·PASS 수). 옛 API면 null
    testPasses: Array.isArray(raw.testPasses) ? records(raw.testPasses) : null,
    activeLearners: Array.isArray(raw.activeLearners)
      ? raw.activeLearners
        .map((s) => ({ student: maskName(s && s.student), drill: toCount(s && s.drill) || 0, pass: toCount(s && s.pass) || 0 }))
        .filter((s) => s.student)
      : null,
  };
}

/** [V14] 학교 시험 대비 "단계 완료" 최근 목록 — 허용된 필드만: 시간 / 마스킹 이름 / 시험·단원 / 단계. 점수·별은 API도 보내지 않음.
    같은 학생이 같은 단계를 거듭 끝낸 기록은 한 줄로 묶음. 옛 API(school 없음)·오류면 null */
const SCHOOL_STAGE = { learn: "배우기", drill: "반복 연습", practice: "연습문제" };
function schoolExam(code) {
  const m = /^hansol-([0-9])-([0-9])$/.exec(String(code || ""));
  return m ? `한솔초 ${m[1]}-${m[2]}` : cleanText(code);
}
function normalizeSchool(raw) {
  if (!raw || raw.status !== "ok" || !Array.isArray(raw.recent)) return null;
  const seen = new Set();
  const out = [];
  for (const p of raw.recent) {
    const student = maskName(p && p.student);
    if (!student) continue;
    const stage = SCHOOL_STAGE[p.stage] || "학습";
    const key = [student, p.exam, p.lesson, p.stage, p.round].join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ time: formatPassTime(p.time), student, course: schoolExam(p.exam), unit: `${toCount(p.lesson)}과 ${stage}`, rounds: 1 });
  }
  return out;
}

/** [V13] MOCK 완료 목록 (오늘, 최신순) — 허용된 필드만: 시간 / 마스킹 이름 / 지문 번호·제목 / 도전 횟수.
    점수·틀린 문제는 API도 보내지 않고 여기서도 쓰지 않음. 옛 API(mock 없음)·오류면 null */
function normalizeMock(raw) {
  if (!raw || raw.status !== "ok" || !raw.details || !Array.isArray(raw.details.today)) return null;
  return raw.details.today
    .map((p) => ({ time: formatPassTime(p && p.time), student: maskName(p && p.student), course: cleanText(p && p.passageNo), unit: cleanText(p && p.title), rounds: toCount(p && p.rounds) || 1 }))
    .filter((p) => p.student);
}

/** [LEADERS] API leaders → 화면용 (허용된 필드만: 단어장명 / 순위 / 단원 수 / 마스킹 이름)
    ranks(TOP 3)는 API가 보낸 rank를 그대로 사용. ranks가 없으면 1위(unitCount/students)만 표시 */
function normalizeLeaders(raw) {
  const names = (v) => (Array.isArray(v) ? v : []).map(maskName).filter(Boolean);
  const clean = (list) => (Array.isArray(list) ? list : [])
    .map((l) => {
      const ranks = (Array.isArray(l && l.ranks) ? l.ranks : [{ rank: 1, unitCount: l && l.unitCount, students: l && l.students }])
        .map((r) => ({ rank: toCount(r && r.rank), unitCount: toCount(r && r.unitCount), students: names(r && r.students) }))
        .filter((r) => r.rank >= 1 && r.rank <= 3 && r.unitCount && r.students.length)
        .sort((a, b) => a.rank - b.rank);
      return { course: cleanText(l && l.course), ranks };
    })
    .filter((l) => l.course && l.ranks.length);
  const r = raw && typeof raw === "object" ? raw : {};
  return { today: clean(r.today), week: clean(r.week), month: Array.isArray(r.month) ? clean(r.month) : null, yesterday: Array.isArray(r.yesterday) ? clean(r.yesterday) : null }; // [V10] month [V11] yesterday
}

/* =====================================================================
   렌더링
   ===================================================================== */

/* ---------- 통계 숫자: 값이 바뀐 경우에만 count-up ---------- */
function renderStats(stats) {
  for (const key of Object.keys(stats)) {
    const el = document.querySelector(`[data-stat="${key}"]`);
    if (!el) continue;
    const next = stats[key];
    const prev = state.stats[key];
    if (next === prev) continue; // 변화 없음 → 아무것도 하지 않음

    if (next == null) {
      el.textContent = "–";
    } else {
      // 첫 렌더링은 최종값 즉시 표시(from === to), 이후 실시간 변경만 count-up
      animateCount(el, state.firstRender ? next : prev ?? 0, next);
    }
    state.stats[key] = next;
  }
}

function animateCount(el, from, to) {
  cancelAnimationFrame(el._raf);
  const fmt = (n) => n.toLocaleString("ko-KR");
  if (reduceMotion.matches || from === to) {
    el.textContent = fmt(to);
    return;
  }
  const duration = 900;
  const start = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - t, 3); // easeOutCubic
    el.textContent = fmt(Math.round(from + (to - from) * eased));
    if (t < 1) el._raf = requestAnimationFrame(step);
  };
  el._raf = requestAnimationFrame(step);
}

/* ---------- 작은 고래 아바타 ----------
   같은 기록에는 항상 같은 variation이 나오도록 기록 키로 고정 선택 (랜덤 아님) */
function avatarFor(p) {
  const key = passKey(p);
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return WHALE_AVATARS[h % WHALE_AVATARS.length];
}

function makeAvatar(p, extraClass = "") {
  const wrap = document.createElement("div");
  wrap.className = `avatar ${extraClass}`.trim();
  wrap.setAttribute("aria-hidden", "true");
  const img = document.createElement("img");
  img.src = avatarFor(p);
  img.alt = "";
  img.width = 120;
  img.height = 120;
  img.decoding = "async";
  wrap.append(img);
  return wrap;
}

/* ---------- JUST PASSED ---------- */
function renderFeatured(pass, referenceDate) {
  const card = $("#featured");
  const key = passKey(pass);

  if (!pass) {
    card.classList.add("is-empty");
    card.classList.remove("has-new");
    state.latestKey = null;
    return;
  }
  card.classList.remove("is-empty");

  const isChanged = key !== state.latestKey;
  if (isChanged) {
    card.querySelector('[data-f="time"]').textContent = pass.time;
    card.querySelector('[data-f="student"]').textContent = pass.student;
    card.querySelector('[data-f="course"]').textContent = pass.course;
    card.querySelector('[data-f="unit"]').textContent = pass.unit;
    card.setAttribute("aria-label", `방금 PASS: ${pass.time} ${pass.student} ${pass.course} ${pass.unit} 100% PASS`);
  }

  // NEW 배지: 방금(NEW_BADGE_MINUTES 이내) 통과한 기록일 때만
  card.classList.toggle("has-new", isRecent(pass.time, referenceDate));

  if (isChanged) {
    if (state.firstRender) {
      playOnce(card, ["anim-enter"], 800); // 첫 로드: 등장만
    } else {
      // 새로운 PASS 감지 → 등장 + glow + 100% PASS 강조 (1회)
      card.classList.add("has-new");
      playOnce(card, ["anim-enter", "anim-glow"], 2000);
    }
  }
  state.latestKey = key;
}

function isRecent(hhmm, referenceDate) {
  const passMin = toMinutes(hhmm);
  if (passMin == null) return false;
  const ref = referenceDate || new Date();
  const p = kstParts(ref, kstTimeFmt);
  const refMin = Number(p.hour) * 60 + Number(p.minute);
  const diff = refMin - passMin;
  return diff >= 0 && diff <= NEW_BADGE_MINUTES;
}

/** 애니메이션 클래스를 한 번만 재생하고 제거 */
function playOnce(el, classes, ms) {
  el.classList.remove(...classes);
  void el.offsetWidth; // reflow → 애니메이션 재시작
  el.classList.add(...classes);
  clearTimeout(el._animTimer);
  el._animTimer = setTimeout(() => el.classList.remove(...classes), ms);
}

/* ---------- 키 기반 리스트 업데이트 (바뀐 항목만 새로 만들기) ---------- */
function syncList(container, items, build, { animateNew }) {
  const existing = new Map();
  for (const child of container.children) existing.set(child.dataset.key, child);

  const seen = new Set();
  items.forEach((item, index) => {
    const key = item._key || passKey(item); // [V10] DRILL 항목은 _key
    if (seen.has(key)) return;
    seen.add(key);

    let node = existing.get(key);
    const isNew = !node;
    if (isNew) node = build(item);
    node.dataset.key = key;
    node.classList.toggle("is-latest", index === 0 && container.id === "feedList" && item._latest === true);

    // 순서가 다를 때만 DOM 이동
    if (container.children[index] !== node) {
      container.insertBefore(node, container.children[index] || null);
    }
    if (isNew && animateNew) playOnce(node, ["anim-in"], 700);
  });

  for (const [key, node] of existing) {
    if (!seen.has(key)) node.remove();
  }
}

function buildMiniCard(p) {
  const li = document.createElement("li");
  li.className = "mini";

  const top = document.createElement("div");
  top.className = "mini-top";
  const meta = document.createElement("div");
  const time = document.createElement("p");
  time.className = "mini-time";
  time.textContent = p.time;
  const name = document.createElement("p");
  name.className = "mini-name";
  name.textContent = p.student;
  meta.append(time, name);
  top.append(makeAvatar(p), meta);

  const course = document.createElement("p");
  course.className = "mini-course";
  course.textContent = `${p.course} ${p.unit}`.trim();

  const pass = document.createElement("p");
  pass.className = "mini-pass";
  pass.textContent = "100% PASS";

  li.append(top, course, pass);
  return li;
}

function buildFeedRow(p) {
  const li = document.createElement("li");
  li.className = "feed-row";

  const time = document.createElement("time");
  time.textContent = p.time;
  const name = document.createElement("span");
  name.className = "fr-name";
  name.textContent = p.student;
  const course = document.createElement("span");
  course.className = "fr-course";
  course.textContent = `${p.course} ${p.unit}`.trim();
  const pass = document.createElement("span");
  const isDrill = p._type === "drill"; // [V10] DRILL 완료 / TEST PASS 배지
  const isMock = p._type === "mock"; // [V13] MOCK 완료 배지
  const isSchool = p._type === "school"; // [V14] 학교 시험 대비 단계 완료 배지
  pass.className = `fr-pass pass-chip ${isSchool ? "is-school" : isMock ? "is-mock" : isDrill ? "is-drill" : "is-pass"}`;
  pass.textContent = isSchool ? "SCHOOL" : isMock ? "MOCK" : isDrill ? "DRILL" : "PASS";

  li.append(makeAvatar(p), time, name, course, pass);
  return li;
}

/* ---------- [V10] JUST COMPLETED DRILL 카드 ---------- */
const drillItemKey = (p) => `D|${p.time}|${p.student}|${p.course}|${p.unit}|${p.setLabel}`;
function buildDrillCard(p) {
  const li = document.createElement("li");
  li.className = "jd-card";
  li.innerHTML = '<div class="jd-top"><div class="jd-meta"><p class="jd-time"></p><p class="jd-name"></p></div></div><p class="jd-course"></p><p class="jd-foot"><span class="jd-done">DRILL 완료</span><span class="jd-set"></span></p>';
  li.querySelector(".jd-top").prepend(makeAvatar(p));
  li.querySelector(".jd-time").textContent = p.time;
  li.querySelector(".jd-name").textContent = p.student;
  li.querySelector(".jd-course").textContent = `${p.course} ${p.unit}`.trim();
  li.querySelector(".jd-set").textContent = p.setLabel && p.setLabel !== "SET" ? p.setLabel : "";
  li.setAttribute("aria-label", `${p.time} ${p.student} ${p.course} ${p.unit} DRILL 완료`);
  return li;
}

/* ---------- [V14] JUST COMPLETED SCHOOL 카드 ---------- */
const schoolItemKey = (p) => `S|${p.time}|${p.student}|${p.course}|${p.unit}`;
function buildSchoolCard(p) {
  const li = document.createElement("li");
  li.className = "jd-card jd-card--school";
  li.innerHTML = '<div class="jd-top"><div class="jd-meta"><p class="jd-time"></p><p class="jd-name"></p></div></div><p class="jd-course"></p><p class="jd-foot"><span class="jd-done">단계 완료</span></p>';
  li.querySelector(".jd-top").prepend(makeAvatar(p));
  li.querySelector(".jd-time").textContent = p.time;
  li.querySelector(".jd-name").textContent = p.student;
  li.querySelector(".jd-course").textContent = `${p.course} ${p.unit}`.trim();
  li.setAttribute("aria-label", `${p.time} ${p.student} ${p.course} ${p.unit} 완료`);
  return li;
}

/* ---------- [V13] JUST COMPLETED MOCK 카드 ---------- */
const mockItemKey = (p) => `M|${p.time}|${p.student}|${p.course}`;
function buildMockCard(p) {
  const li = document.createElement("li");
  li.className = "jd-card jd-card--mock";
  li.innerHTML = '<div class="jd-top"><div class="jd-meta"><p class="jd-time"></p><p class="jd-name"></p></div></div><p class="jd-course"></p><p class="jd-foot"><span class="jd-done">MOCK 완료</span><span class="jd-set"></span></p>';
  li.querySelector(".jd-top").prepend(makeAvatar(p));
  li.querySelector(".jd-time").textContent = p.time;
  li.querySelector(".jd-name").textContent = p.student;
  li.querySelector(".jd-course").textContent = `${p.course} ${p.unit}`.trim();
  li.querySelector(".jd-set").textContent = p.rounds > 1 ? `${p.rounds}번째 도전` : "한 번에!";
  li.setAttribute("aria-label", `${p.time} ${p.student} ${p.course} ${p.unit} MOCK 완료`);
  return li;
}

function renderLists(data) {
  const animateNew = !state.firstRender;

  // PC: JUST PASSED 옆 작은 카드 (latest 제외 최근 3건)
  syncList($("#miniCards"), data.recentPasses.slice(0, MINI_CARD_COUNT), buildMiniCard, { animateNew });

  // [V10] JUST COMPLETED DRILL: 오늘 DRILL 완료 (API details.drills 그대로, 최신순)
  const drills = (data.details && data.details.drills ? data.details.drills : []).map((p) => ({ ...p, _type: "drill", _key: drillItemKey(p) }));
  syncList($("#drillCards"), drills.slice(0, DRILL_CARD_COUNT), buildDrillCard, { animateNew });
  $("#drillEmpty").hidden = drills.length > 0;

  // [V13] JUST COMPLETED MOCK (API mock.details.today, 최신순). 옛 API(mock 없음)면 섹션 자체를 숨김 → 기존 화면과 동일
  const mocks = (data.mock || []).map((p) => ({ ...p, _type: "mock", _key: mockItemKey(p) }));
  $("#mockPanel").hidden = data.mock == null;
  syncList($("#mockCards"), mocks.slice(0, DRILL_CARD_COUNT), buildMockCard, { animateNew });
  $("#mockEmpty").hidden = mocks.length > 0;

  // [V14] JUST COMPLETED SCHOOL (API school.recent, 최신순). 옛 API(school 없음)면 섹션 자체를 숨김
  const schools = (data.school || []).map((p) => ({ ...p, _type: "school", _key: schoolItemKey(p) }));
  $("#schoolPanel").hidden = data.school == null;
  syncList($("#schoolCards"), schools.slice(0, DRILL_CARD_COUNT), buildSchoolCard, { animateNew });
  $("#schoolEmpty").hidden = schools.length > 0;

  // FEED: DRILL 완료 + TEST PASS를 시간순으로 (PC에서는 latest 포함 / 모바일에서는 CSS로 latest 줄 숨김)
  const feedItems = [];
  if (data.latestPass) feedItems.push({ ...data.latestPass, _latest: true });
  feedItems.push(...data.recentPasses, ...drills, ...mocks, ...schools);
  feedItems.sort((a, b) => (toMinutes(b.time) ?? -1) - (toMinutes(a.time) ?? -1)); // 같은 시각이면 기존 순서 유지
  syncList($("#feedList"), feedItems.slice(0, FEED_MAX), buildFeedRow, { animateNew });

  $("#feedEmpty").hidden = feedItems.length > 0;
  $("#feedMore").hidden = Math.min(feedItems.length, FEED_MAX) <= FEED_MOBILE_COLLAPSED;
}

/** [FEED] 모바일 MORE / LESS — 펼친 상태는 목록 class로 유지되어 10초 갱신 후에도 그대로 */
function setFeedExpanded(expanded) {
  $("#feedList").classList.toggle("is-expanded", expanded);
  const btn = $("#feedMore");
  btn.setAttribute("aria-expanded", expanded ? "true" : "false");
  btn.querySelector(".fm-label").textContent = expanded ? "LESS · 접기" : `MORE · 최근 기록 ${FEED_MAX}개 보기`;
  btn.querySelector(".fm-sign").textContent = expanded ? "−" : "+";
}

/* ---------- 하단 TICKER (내용이 바뀐 경우에만 다시 만듦) ---------- */
function renderTicker(data) {
  const s = data.stats;
  const t = data.periods ? data.periods.today : { drill: data.drillStat, pass: s.pass, learners: s.learners }; // [V10] 오늘 요약, DRILL → TEST 순
  const items = [{ type: "live", text: "GORAE LIVE" }];
  if (t.drill != null) items.push({ text: `TODAY ${t.drill} DRILL` });
  if (t.pass != null) items.push({ text: `${t.drill != null ? "" : "TODAY "}${t.pass} PASS` });
  if (t.learners != null) items.push({ text: `${t.learners} LEARNERS` });
  const drills = data.details && data.details.drills ? data.details.drills.slice(0, 3) : [];
  for (const p of drills) items.push({ type: "drill", text: p.student });
  for (const p of (data.mock || []).slice(0, 3)) items.push({ type: "mock", text: p.student });
  for (const p of (data.school || []).slice(0, 3)) items.push({ type: "school", text: p.student }); // [V14] // [V13] MOCK 완료 학생도 티커에
  const passes = [data.latestPass, ...data.recentPasses].filter(Boolean).slice(0, 6);
  for (const p of passes) items.push({ type: "pass", text: p.student });
  items.push({ type: "brand", text: "Small Steps, Big Changes." });
  items.push({ type: "brand", text: "From Work Hard to Think Hard" });

  const key = JSON.stringify(items);
  if (key === state.tickerKey) return; // 동일 → 애니메이션 끊지 않음
  state.tickerKey = key;

  const track = $("#tickerTrack");
  const makeGroup = (hidden) => {
    const g = document.createElement("div");
    g.className = "ticker-group";
    if (hidden) g.setAttribute("aria-hidden", "true");
    items.forEach((it, i) => {
      if (i > 0) {
        const sep = document.createElement("span");
        sep.className = "tk-sep";
        sep.textContent = "|";
        g.append(sep);
      }
      const span = document.createElement("span");
      span.className = "tk-item";
      if (it.type === "live") {
        span.classList.add("tk-live");
        span.append(document.createElement("i"), it.text);
      } else if (it.type === "pass" || it.type === "drill" || it.type === "mock" || it.type === "school") {
        span.classList.add(it.type === "drill" ? "tk-drill" : it.type === "mock" ? "tk-mock" : it.type === "school" ? "tk-school" : "tk-pass");
        const b = document.createElement("b");
        b.textContent = it.type === "drill" ? "DRILL 완료" : it.type === "mock" ? "MOCK 완료" : it.type === "school" ? "학교시험 완료" : "100% PASS";
        span.append(`${it.text} `, b);
      } else {
        if (it.type === "brand") span.classList.add("tk-brand");
        span.textContent = it.text;
      }
      g.append(span);
    });
    // 끝과 처음 사이 구분선
    const tail = document.createElement("span");
    tail.className = "tk-sep";
    tail.textContent = "|";
    g.append(tail);
    return g;
  };

  track.replaceChildren(makeGroup(false), makeGroup(true));

  // 폭에 맞춰 일정한 속도(약 55px/s)로 흐르도록 duration 계산
  requestAnimationFrame(() => {
    const width = track.firstElementChild.getBoundingClientRect().width;
    const seconds = Math.max(25, Math.round(width / 55));
    track.style.setProperty("--ticker-duration", `${seconds}s`);
  });
}

/* ---------- [LEADERS] GORAE LEARNING LEADERS ----------
   기존 10초 refresh 응답(data.leaders)만 사용. 추가 API 호출 없음. */
const leaderView = { period: "today", renderedKey: "" };

function renderLeaders(data) {
  if (!data) return;
  const period = leaderView.period;
  const list = (data.leaders && data.leaders[period]) || [];
  const key = period + JSON.stringify(list);
  if (key === leaderView.renderedKey) return; // 변화 없음 → DOM 그대로
  const samePeriod = leaderView.renderedKey.startsWith(period);
  leaderView.renderedKey = key;

  const container = $("#leaderList");
  const existing = new Map();
  for (const child of container.children) existing.set(child.dataset.key, child);

  const unitWord = (n) => (n === 1 ? "UNIT" : "UNITS");
  list.forEach((l, index) => {
    const k = l.course.toLowerCase();
    let node = existing.get(k);
    if (!node) {
      node = document.createElement("li");
      node.className = "leader";
      node.dataset.key = k;
      node.innerHTML = '<p class="ld-course"></p><ol class="ld-ranks"></ol>';
    }
    const prev = node.dataset.sig;
    const sig = JSON.stringify(l.ranks);
    node.querySelector(".ld-course").textContent = l.course;
    if (prev !== sig) {
      node.querySelector(".ld-ranks").replaceChildren(...l.ranks.map((r) => {
        const row = document.createElement("li");
        row.className = `ld-rank r${r.rank}`;
        row.setAttribute("aria-label", `${r.rank}위 ${r.students.join(", ")}, ${r.unitCount} ${unitWord(r.unitCount)}`);
        row.innerHTML = '<span class="ld-medal" aria-hidden="true"></span><span class="ld-names"></span><span class="ld-count" aria-hidden="true"><strong></strong><small></small></span>';
        row.querySelector(".ld-medal").textContent = r.rank;
        row.querySelector(".ld-names").textContent = r.students.join(" · ");
        row.querySelector(".ld-count strong").textContent = r.unitCount.toLocaleString("ko-KR");
        row.querySelector(".ld-count small").textContent = unitWord(r.unitCount);
        return row;
      }));
    }
    node.dataset.sig = sig;
    if (container.children[index] !== node) container.insertBefore(node, container.children[index] || null);
    // 같은 탭에서 리더가 바뀌거나 단원 수가 늘면 짧은 gold glow (첫 표시/탭 전환 시에는 없음)
    if (samePeriod && prev && prev !== sig) playOnce(node, ["ld-up"], 1700);
    existing.delete(k);
  });
  for (const node of existing.values()) node.remove();

  $("#leaderEmpty").hidden = list.length > 0;
}

/* [V10] 기간: DAILY(today) / WEEKLY(week) / MONTHLY(month). 상단 기간 탭과 LEADERS 탭은 같은 값 — 받은 응답만 다시 그림 */
const monthReady = (d) => !!(d && ((d.periods && d.periods.month) || d.leaders.month));
// [V11] YESTERDAY: 어제 기록 (과제 확인용). 새 API(periods.yesterday)가 있을 때만
const yesterdayReady = (d) => !!(d && d.periods && d.periods.yesterday);

function setLeaderPeriod(period) {
  if (!["yesterday", "today", "week", "month"].includes(period)) return;
  if (period === "month" && !monthReady(state.data)) return;
  if (period === "yesterday" && !yesterdayReady(state.data)) return;
  leaderView.period = period;
  window.dispatchEvent(new CustomEvent("gorae:period", { detail: period }));
  document.querySelectorAll(".leader-tab, .period-tab").forEach((tab) => {
    const on = tab.dataset.period === period;
    tab.setAttribute("aria-selected", on ? "true" : "false");
    if (on && tab.classList.contains("leader-tab")) $("#leaderPanel").setAttribute("aria-labelledby", tab.id);
  });
  if (state.data) renderPeriodStats(state.data);
  renderPeriodEvent();
  $("#leaderList").replaceChildren();
  leaderView.renderedKey = "";
  renderLeaders(state.data);
  overallView.renderedKey = "";
  renderOverall(state.data);
  $("#leaderPanel").scrollLeft = 0; // [V9] 모바일 carousel: 기간을 바꾸면 첫 카드(DRILL LEADERS)로
  syncLeaderDots();
}

/* ---------- [V6] 전체 단어장 TEST LEADERS / DRILL LEADERS ----------
   같은 10초 refresh 응답(data.testLeaders / data.drillLeaders)만 사용. 추가 API 호출 없음.
   TEST = UNITS, DRILL = DONE(Day/Unit 완료 수) (두 값을 합산하지 않음). 기존 단어장별 랭킹(renderLeaders)은 그대로 */
const overallView = { renderedKey: "" };
const OVERALL_BOARDS = [ // [V10] DRILL → TEST
  { id: "drillLeaders", field: "drillLeaders", label: "DRILL", word: () => "DONE" }, // Day/Unit DRILL 완료 수 (SET 수 아님)
  { id: "testLeaders", field: "testLeaders", label: "TEST", word: (n) => (n === 1 ? "UNIT" : "UNITS") },
];

function renderOverall(data) {
  if (!data) return;
  const period = leaderView.period;
  const available = OVERALL_BOARDS.some((b) => data[b.field]);
  $("#overallBoard").hidden = !available;
  $("#bookLeadersTitle").hidden = !available;
  if (!available) {
    overallView.renderedKey = "";
    return;
  }
  const key = period + JSON.stringify(OVERALL_BOARDS.map((b) => data[b.field] && [data[b.field][period], data[b.field].learners[period]]));
  if (key === overallView.renderedKey) return; // 변화 없음 → DOM 그대로
  const samePeriod = overallView.renderedKey.startsWith(period);
  overallView.renderedKey = key;

  for (const b of OVERALL_BOARDS) {
    const card = $(`#${b.id}`);
    const ranks = (data[b.field] && data[b.field][period]) || [];
    const prev = card.dataset.sig;
    const sig = period + JSON.stringify(ranks);
    if (prev !== sig) {
      card.querySelector(".ld-ranks").replaceChildren(...ranks.map((r) => {
        const row = document.createElement("li");
        row.className = `ld-rank r${r.rank}`;
        row.setAttribute("aria-label", `${b.label} ${r.rank}위 ${r.students.join(", ")}, ${r.count} ${b.word(r.count)}`);
        row.innerHTML = '<span class="ld-medal" aria-hidden="true"></span><span class="ld-names"></span><span class="ld-count" aria-hidden="true"><strong></strong><small></small></span>';
        row.querySelector(".ld-medal").textContent = r.rank;
        // 동점자가 많아 줄이 넘칠 때 이름 중간(김○ / 준)이 아니라 이름 사이에서만 줄바꿈
        const namesEl = row.querySelector(".ld-names");
        r.students.forEach((s, i) => {
          if (i) namesEl.append(" · ");
          const nm = document.createElement("span");
          nm.className = "ld-name";
          nm.textContent = s;
          namesEl.append(nm);
        });
        row.querySelector(".ld-count strong").textContent = r.count.toLocaleString("ko-KR");
        row.querySelector(".ld-count small").textContent = b.word(r.count);
        return row;
      }));
      card.querySelector(".ld-empty").hidden = ranks.length > 0;
    }
    card.dataset.sig = sig;
    // 같은 탭에서 순위가 바뀌면 짧은 glow (첫 표시/탭 전환 시에는 없음)
    if (samePeriod && prev && prev !== sig && ranks.length) playOnce(card, ["ld-up"], 1700);

    // [V8] ALL LEARNERS — TOP 3 아래 나머지 참여자 전원 (메달·순위 번호 없음). 없으면 영역 숨김
    const learners = (data[b.field] && data[b.field].learners[period]) || [];
    const lsig = period + JSON.stringify(learners);
    if (card.dataset.lsig !== lsig) {
      card.querySelector(".ld-all-list").replaceChildren(...learners.map((l) => {
        const row = document.createElement("li");
        row.className = "ld-all-row";
        row.setAttribute("aria-label", `${l.student}, ${l.count} ${b.word(l.count)}`);
        row.innerHTML = '<span class="ld-all-name"></span><span class="ld-all-count" aria-hidden="true"><strong></strong><small></small></span>';
        row.querySelector(".ld-all-name").textContent = l.student;
        row.querySelector(".ld-all-count strong").textContent = l.count.toLocaleString("ko-KR");
        row.querySelector(".ld-all-count small").textContent = b.word(l.count);
        return row;
      }));
      card.querySelector(".ld-all").hidden = learners.length === 0;
      // [V9] 모바일: 카드에는 앞의 MOBILE_LEARNERS_VISIBLE명만(CSS), 더 있으면 "모두 보기" → 기존 상세 모달 (데스크톱은 CSS로 숨김)
      const more = card.querySelector(".ld-all-more");
      more.hidden = learners.length <= MOBILE_LEARNERS_VISIBLE;
      more.textContent = `전체 ${learners.length}명 · 모두 보기 ›`;
      if (!card.dataset.lsig || !card.dataset.lsig.startsWith(period)) card.querySelector(".ld-all-list").scrollTop = 0; // 탭 전환 시 맨 위부터
      card.dataset.lsig = lsig;
    }
  }
}

/* ---------- [V10] 기간 통계: API periods[기간] (옛 API면 오늘 stats 그대로). 상세 목록(모달)은 오늘 기록이라 DAILY에서만 ---------- */
const PERIOD_KO = { yesterday: "어제", today: "오늘", week: "이번 주", month: "이번 달" };
function renderPeriodStats(data) {
  const p = data.periods && data.periods[leaderView.period];
  const period = p ? leaderView.period : "today";
  const v = p || { learners: data.stats.learners, pass: data.stats.pass, drill: data.drillStat };
  renderStats({ learners: v.learners, pass: v.pass });
  renderDrillStat(v.drill);
  document.querySelectorAll("[data-period-ko]").forEach((el) => { el.textContent = PERIOD_KO[period]; });
  document.querySelectorAll(".stat[data-detail]").forEach((el) => {
    const on = el.dataset.detail === "drill" || el.dataset.detail === "pass" || period === "today" || (period === "yesterday" && !!data.yesterdayDetails); // [V11] 어제도 상세 목록(과제 확인)
    el.classList.toggle("is-static", !on);
    el.tabIndex = on ? 0 : -1;
    if (on) el.removeAttribute("aria-disabled"); else el.setAttribute("aria-disabled", "true");
  });
}

function kstToday() {
  const p = kstParts(new Date(), kstDateFmt);
  return `${p.year}-${p.month}-${p.day}`;
}
function renderPeriodEvent() {
  const today = kstToday();
  const ev = PERIOD_EVENTS.find((e) => e.period === leaderView.period && today >= e.from && today <= e.to);
  const el = $("#periodEvent");
  el.hidden = !ev;
  el.textContent = ev ? ev.label : "";
}

/* ---------- [V6] 상단 DRILL 완료 카드: API stats.drill / [V10] periods[기간].drill (Day/Unit DRILL 완료 수). 없으면 — ---------- */
const drillView = { value: undefined };
function renderDrillStat(value) {
  if (value === drillView.value) return;
  const el = document.querySelector("[data-drill-stat]");
  if (!el) return;
  const pending = value == null;
  document.querySelector('[data-stat-slot="drill"]').classList.toggle("stat--pending", pending);
  el.classList.toggle("stat-pending", pending);
  document.querySelector("[data-drill-unit]").hidden = pending;
  if (pending) {
    el.setAttribute("aria-label", "데이터 준비 중");
    el.textContent = "—";
  } else {
    el.removeAttribute("aria-label");
    animateCount(el, state.firstRender || drillView.value == null ? value : drillView.value, value);
  }
  drillView.value = value;
}

/* ---------- [V9] 모바일(≤599px) LEADERS carousel ----------
   가로 스와이프·스냅은 CSS(scroll-snap)가 담당: DRILL → TEST → 단어장별 카드. [V10]
   JS는 아래 위치 점(pagination)과 "모두 보기"만. 데스크톱에서는 아무것도 하지 않음 */
const MOBILE_LEARNERS_VISIBLE = 5; // 모바일 카드 안 ALL LEARNERS 줄 수 (style.css의 nth-child(n + 6)과 같이 바꿀 것)
const leaderCarousel = { mq: window.matchMedia("(max-width: 599px)"), count: -1, active: -1, raf: 0 };

function leaderCards() {
  return [...document.querySelectorAll("#overallBoard:not([hidden]) > .leader, #leaderList > .leader, #leaderEmpty:not([hidden])")];
}

function scrollToLeaderCard(i) {
  const panel = $("#leaderPanel");
  const card = leaderCards()[i];
  if (!card) return;
  const pad = parseFloat(getComputedStyle(panel).paddingLeft) || 0;
  // 절대 위치로 이동 (scrollBy는 scroll-snap-stop:always 때문에 한 칸씩만 넘어가서 여러 칸 떨어진 점을 누르면 중간에 멈춤)
  const target = panel.scrollLeft + card.getBoundingClientRect().left - panel.getBoundingClientRect().left - pad;
  panel.scrollTo({ left: target, behavior: reduceMotion.matches ? "auto" : "smooth" });
}

function syncLeaderDots() {
  const dots = $("#leaderDots");
  if (!leaderCarousel.mq.matches) {
    if (dots.childElementCount) dots.replaceChildren();
    leaderCarousel.count = -1;
    return;
  }
  const cards = leaderCards();
  if (cards.length !== leaderCarousel.count) {
    leaderCarousel.count = cards.length;
    leaderCarousel.active = -1;
    dots.replaceChildren(...cards.map((_, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "leader-dot";
      b.setAttribute("aria-label", `${i + 1} / ${cards.length}`);
      b.addEventListener("click", () => scrollToLeaderCard(i));
      return b;
    }));
  }
  // 지금 보이는 카드 = 왼쪽 끝이 carousel 왼쪽에 가장 가까운 카드
  const left = $("#leaderPanel").getBoundingClientRect().left;
  let idx = -1, best = Infinity;
  cards.forEach((c, i) => { const d = Math.abs(c.getBoundingClientRect().left - left); if (d < best) { best = d; idx = i; } });
  if (idx !== leaderCarousel.active) {
    leaderCarousel.active = idx;
    [...dots.children].forEach((d, i) => {
      d.classList.toggle("is-active", i === idx);
      if (i === idx) d.setAttribute("aria-current", "true"); else d.removeAttribute("aria-current");
    });
  }
}

function initLeaderCarousel() {
  $("#leaderPanel").addEventListener("scroll", () => {
    cancelAnimationFrame(leaderCarousel.raf);
    leaderCarousel.raf = requestAnimationFrame(syncLeaderDots);
  }, { passive: true });
  leaderCarousel.mq.addEventListener("change", () => {
    $("#leaderPanel").scrollLeft = 0;
    syncLeaderDots();
  });
  document.querySelectorAll(".ld-all-more").forEach((btn) => {
    btn.addEventListener("click", () => openDetail(btn.closest("#testLeaders") ? "testLearners" : "drillLearners", btn));
  });
}

function initLeaders() {
  document.querySelectorAll(".leader-tab, .period-tab").forEach((tab) => { // [V10] 상단 기간 탭도 같은 기간
    tab.addEventListener("click", () => setLeaderPeriod(tab.dataset.period));
  });
  $("#feedMore").addEventListener("click", () => {
    setFeedExpanded(!$("#feedList").classList.contains("is-expanded"));
  });
  $("#scrollCue").addEventListener("click", () => {
    $("#leaders").scrollIntoView({ behavior: reduceMotion.matches ? "auto" : "smooth", block: "start" });
  });
}

/* ---------- [DETAILS] 통계 카드 클릭 → 상세 목록 모달 ----------
   카드 숫자와 같은 API 응답(data.stats / data.details)만 사용. 추가 API 호출 없음. */
const DETAIL_KINDS = {
  // [V10] 새 API: 학습 학생 = DRILL·TEST 중 하나라도 한 학생(학생별 DRILL/PASS 수), TEST PASS = 오늘 고유 PASS. 옛 API면 기존 목록
  learners:  { title: "오늘 학습 학생",   en: "TODAY'S LEARNERS", unit: "명", icon: "#i-users", list: (d) => d.activeLearners || d.learners },
  pass:      { title: "오늘 TEST PASS",   en: "TODAY'S TEST PASS", unit: "회", icon: "#i-star",  list: (d) => d.testPasses || d.passes, tag: "PASS" },
  completed: { title: "오늘 완료된 학습", en: "COMPLETED TODAY",  unit: "개", icon: "#i-book",  list: (d) => d.completed, tag: "완료" },
  retry:     { title: "오늘 재학습",      en: "RETRY TODAY",      unit: "개", icon: "#i-retry", list: (d) => d.retries,   tag: "RETRY" },
  drill:     { title: "오늘 DRILL 완료",  en: "DRILL COMPLETED",  unit: "회", icon: "#i-book", list: (d) => d.drills }, // [V7] 태그 자리에 SET n/m (완료 행은 n/n)
  // [V9] 모바일 ALL LEARNERS "모두 보기": TOP 3 밖 참여자 전원 (지금 보고 있는 TODAY/WEEKLY, API learners 그대로 · 순위 번호 없음)
  testLearners:  { title: () => `TEST ${leaderPeriodKo()} 참여 기록`,  en: "ALL LEARNERS", unit: "명", icon: "#i-star", source: (data) => (data && data.testLeaders ? data.testLeaders.learners[leaderView.period] : null),   word: (n) => (n === 1 ? "UNIT" : "UNITS") },
  drillLearners: { title: () => `DRILL ${leaderPeriodKo()} 참여 기록`, en: "ALL LEARNERS", unit: "명", icon: "#i-book", source: (data) => (data && data.drillLeaders ? data.drillLeaders.learners[leaderView.period] : null), word: () => "DONE" },
};
const leaderPeriodKo = () => PERIOD_KO[leaderView.period] || "오늘";
// [V11] 상단 카드 상세(ALL LEARNERS 제외)를 어제 탭에서 열었는지
const detailIsYesterday = (kind) => leaderView.period === "yesterday" && !!DETAIL_KINDS[kind] && !DETAIL_KINDS[kind].source;
const detailView = { kind: null, returnFocus: null };

function openDetail(kind, trigger) {
  const k = DETAIL_KINDS[kind];
  if (!k) return;
  detailView.kind = kind;
  detailView.returnFocus = trigger || null;
  const modal = $("#detailModal");
  modal.querySelector(".dm-panel").dataset.kind = kind;
  $("#dmIcon").setAttribute("href", k.icon);
  const isY = detailIsYesterday(kind); // [V11] 어제 탭에서 연 카드 상세 = 어제 기록
  $("#dmTitle").textContent = typeof k.title === "function" ? k.title() : isY ? k.title.replace(/^오늘/, "어제") : k.title;
  $("#dmEn").textContent = isY ? k.en.replace("TODAY'S", "YESTERDAY'S").replace("TODAY", "YESTERDAY") : k.en;
  $("#dmUnit").textContent = k.unit;
  $("#dmSearch").value = "";
  $("#detailModal .dm-search").hidden = kind === "retry"; // RETRY는 이름이 없으므로 검색창 없음
  $("#dmList").scrollTop = 0;
  modal.hidden = false;
  document.documentElement.classList.add("dm-open");
  renderDetail();
  modal.querySelector(".dm-close").focus();
}

function closeDetail() {
  if (!detailView.kind) return;
  detailView.kind = null;
  $("#detailModal").hidden = true;
  document.documentElement.classList.remove("dm-open");
  if (detailView.returnFocus) detailView.returnFocus.focus();
}

function renderDetail() {
  const kind = detailView.kind;
  if (!kind) return;
  const k = DETAIL_KINDS[kind];
  const statKey = { learners: "learners", pass: "pass", completed: "completed", retry: "retry" }[kind];
  const isY = detailIsYesterday(kind); // [V11]
  const details = state.data && (isY ? state.data.yesterdayDetails : state.data.details);
  // [V9] ALL LEARNERS(모바일 "모두 보기")는 details가 아니라 지금 기간의 learners 목록
  const list = k.source ? k.source(state.data) : details ? k.list(details) : null; // DRILL 목록은 옛 API에는 없음(null)
  const count = kind === "drill" ? drillView.value : k.source ? (list ? list.length : null) : state.stats[statKey]; // [V7] DRILL은 상단 카드와 같은 stats.drill
  $("#dmCount").textContent = count == null ? "–" : count.toLocaleString("ko-KR");

  const all = list || [];
  const q = kind === "retry" ? "" : $("#dmSearch").value.trim();
  const plain = (s) => s.replace(/[○\s]/g, "");
  const items = q ? all.filter((it) => it.student.includes(q) || plain(it.student).includes(plain(q))) : all;

  const per = k.source ? "명" : "건";
  const since = isY || (k.source && leaderView.period === "yesterday") ? "어제 하루 (00:00~24:00)" // [V11]
    : !k.source || leaderView.period === "today" ? "오늘 00:00 이후" : leaderView.period === "week" ? "이번 주 월요일부터" : "이번 달 1일부터";
  $("#dmMeta").textContent = !list
    ? "상세 기록을 불러오는 중입니다."
    : q ? `검색 결과 ${items.length}${per} / 전체 ${all.length}${per}` : `전체 ${all.length}${per} · ${since} (한국 시간)`;

  // TOP 3 메달: API가 보낸 정렬 그대로, PASS 횟수(1회 이상) 기준 dense rank — 동점은 같은 메달
  const topPass = kind === "learners" ? topPassValues(all) : [];

  $("#dmList").replaceChildren(...items.map((it) => {
    const li = document.createElement("li");
    if (kind === "learners") {
      const rank = topPass.indexOf(it.pass) + 1; // 0 = TOP 3 아님
      li.className = rank ? `dm-row dm-learner is-top r${rank}` : "dm-row dm-learner";
      li.innerHTML = '<span class="dm-medal" aria-hidden="true"></span><span class="dm-name"></span><span class="dm-pills"><span class="dm-pill is-pass"></span></span>';
      li.querySelector(".dm-medal").textContent = MEDALS[rank];
      li.querySelector(".dm-name").textContent = it.student;
      li.querySelector(".dm-pill").textContent = it.pass >= 1 ? `PASS ${it.pass}회` : "도전 중";
      if ("drill" in it && it.drill >= 1) { // [V10] DRILL도 한 학생: DRILL 완료 n회 표시 (PASS 없으면 PASS 칸 대신)
        const d = document.createElement("span");
        d.className = "dm-pill is-drill";
        d.textContent = `DRILL 완료 ${it.drill}회`;
        const pp = li.querySelector(".dm-pill.is-pass");
        if (it.pass >= 1) pp.before(d); else pp.replaceWith(d);
      }
    } else if (k.source) {
      // [V9] ALL LEARNERS: 오늘 학습 참여 목록과 같은 줄 모양, 메달·순위 번호 없음
      li.className = "dm-row dm-learner";
      li.innerHTML = '<span class="dm-medal" aria-hidden="true"></span><span class="dm-name"></span><span class="dm-pills"><span class="dm-pill"></span></span>';
      li.querySelector(".dm-name").textContent = it.student;
      const pill = li.querySelector(".dm-pill");
      pill.classList.add(kind === "testLearners" ? "is-pass" : "is-drill");
      pill.textContent = `${it.count.toLocaleString("ko-KR")} ${k.word(it.count)}`;
    } else if (kind === "retry") {
      li.className = "dm-row dm-record is-anon"; // 학생 정보 없음
      li.innerHTML = '<time class="dm-time"></time><span class="dm-course"></span><span class="dm-tag"></span>';
      li.querySelector(".dm-time").textContent = it.time || "--:--";
      li.querySelector(".dm-course").textContent = `${it.course} ${it.unit}`.trim();
      li.querySelector(".dm-tag").textContent = k.tag;
    } else {
      li.className = "dm-row dm-record";
      li.innerHTML = '<time class="dm-time"></time><span class="dm-name"></span><span class="dm-course"></span><span class="dm-tag"></span>';
      li.querySelector(".dm-time").textContent = it.time || "--:--";
      li.querySelector(".dm-name").textContent = it.student;
      li.querySelector(".dm-course").textContent = `${it.course} ${it.unit}`.trim();
      li.querySelector(".dm-tag").textContent = kind === "drill" ? it.setLabel : k.tag;
    }
    return li;
  }));
  $("#dmEmpty").hidden = !list || items.length > 0;
  $("#dmEmpty").textContent = q ? "검색 결과가 없습니다." : isY ? "어제 기록이 없습니다." : "오늘 기록이 아직 없습니다.";
}

function initDetails() {
  document.querySelectorAll(".stat[data-detail]").forEach((cardEl) => {
    const open = () => { if (!cardEl.classList.contains("is-static")) openDetail(cardEl.dataset.detail, cardEl); }; // [V10] DAILY에서만
    cardEl.addEventListener("click", open);
    cardEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); }
    });
  });
  $("#detailModal").addEventListener("click", (e) => { if (e.target.closest("[data-close]")) closeDetail(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && detailView.kind) closeDetail(); });
  $("#dmSearch").addEventListener("input", renderDetail);
}

/* ---------- 연결 상태 표시 ---------- */
function setStatus(kind) {
  const el = $("#status");
  const labels = {
    demo: "DEMO",
    connecting: "연결 중",
    live: "LIVE",
    delayed: "연결 지연",
    error: "연결 실패 · 재시도 중",
    nourl: "API 미설정",
  };
  el.dataset.state = kind;
  el.querySelector(".status-label").textContent = labels[kind] || "";

  let timeText = "";
  if (kind === "demo") {
    timeText = "샘플 데이터";
  } else if (state.lastSuccessAt) {
    timeText = `마지막 업데이트 ${formatClock(state.lastSuccessAt)}`;
  }
  el.querySelector(".status-time").textContent = timeText;
}

/* ---------- TOP 3 PASS 값: API 정렬 그대로, PASS 1회 이상만, dense rank (5,5,3 → 🥇🥇🥈) ---------- */
const MEDALS = ["", "🥇", "🥈", "🥉"];
function topPassValues(learners) {
  return [...new Set(learners.map((it) => it.pass).filter((n) => n >= 1))].sort((a, b) => b - a).slice(0, 3);
}

/* ---------- TODAY'S PASS RACE: 학생별 오늘 "고유" PASS 수 ----------
   details.completed(API가 실명 학생 + 시험명으로 중복 제거한 100점 기록)를 마스킹 이름별로 셈
   → 같은 시험/Day 반복 PASS는 1개, 다른 Day·Unit·단어장은 각각 +1
   마스킹 이름이 같은 학생이 둘 이상이면 completed만으로는 나눌 수 없으므로 RACE에서 제외(합산 금지)
   순위: 고유 PASS 수 dense rank TOP 3, 동점은 공동순위 (시간순으로 나누지 않음) */
function renderPassRace(details) {
  const list = $("#raceList");
  if (!list) return;
  const learners = details ? details.learners : [];
  const seen = {};
  learners.forEach((it) => { seen[it.student] = (seen[it.student] || 0) + 1; });
  const counts = {};
  (details ? details.completed : []).forEach((c) => {
    if (seen[c.student] === 1) counts[c.student] = (counts[c.student] || 0) + 1;
  });
  const racers = Object.keys(counts)
    .map((student) => ({ student, pass: counts[student] }))
    .sort((a, b) => b.pass - a.pass || a.student.localeCompare(b.student, "ko"));
  const top = topPassValues(racers);
  const rows = racers.filter((r) => top.includes(r.pass)).map((r) => {
    const rank = top.indexOf(r.pass) + 1;
    const li = document.createElement("li");
    li.className = `race-row r${rank}`;
    li.innerHTML = '<span class="race-medal" aria-hidden="true"></span><span class="race-names"></span><span class="race-pass"></span>';
    li.querySelector(".race-medal").textContent = MEDALS[rank];
    li.querySelector(".race-names").textContent = r.student;
    li.querySelector(".race-pass").textContent = `${r.pass} PASS`;
    li.setAttribute("aria-label", `${rank}위 ${r.student} 오늘 ${r.pass} PASS`);
    return li;
  });
  list.replaceChildren(...rows);
  list.hidden = rows.length === 0;
  $("#raceEmpty").hidden = !details || rows.length > 0;
}

/* ---------- 전체 적용 ---------- */
function applyData(data) {
  state.data = data;
  // [V10] MONTHLY는 새 API(month)가 있을 때만
  document.querySelectorAll('.leader-tab[data-period="month"], .period-tab[data-period="month"]').forEach((t) => { t.hidden = !monthReady(data); });
  // [V11] YESTERDAY는 새 API(periods.yesterday)가 있을 때만
  document.querySelectorAll('.leader-tab[data-period="yesterday"], .period-tab[data-period="yesterday"]').forEach((t) => { t.hidden = !yesterdayReady(data); });
  renderPeriodStats(data); // [V10] 기간 통계 (옛 API면 오늘 stats·stats.drill 그대로)
  renderPeriodEvent();
  renderPassRace(data.details);
  renderFeatured(data.latestPass, data.generatedAt);
  renderLists(data);
  renderTicker(data);
  renderLeaders(data);
  renderOverall(data); // [V6]
  syncLeaderDots(); // [V9] 모바일 carousel 위치 점 (카드 수가 바뀌면 다시 만듦)
  renderDetail();
  state.firstRender = false;
}

/* =====================================================================
   데이터 가져오기 + 15초 자동 갱신
   ===================================================================== */
async function fetchLiveData() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    // 커스텀 헤더 없이 단순 GET (Apps Script CORS 호환)
    const res = await fetch(API_URL, { cache: "no-store", signal: controller.signal, redirect: "follow" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const raw = await res.json();
    window.goraeLiveRaw = raw;
    window.dispatchEvent(new CustomEvent("gorae:live-data", { detail: raw }));
    return normalize(raw);
  } finally {
    clearTimeout(timeout);
  }
}

async function refresh() {
  if (document.hidden) return;
  if (DEMO_MODE) {
    applyData(normalize(demoData));
    setStatus("demo");
    return;
  }
  if (!API_URL) {
    setStatus("nourl");
    return;
  }
  if (state.inFlight) return;
  state.inFlight = true;
  try {
    const data = await fetchLiveData();
    state.lastSuccessAt = new Date();
    applyData(data);
    setStatus("live");
  } catch (err) {
    // 실패해도 기존 화면은 그대로 유지. 상태 표시만 변경.
    console.warn("[GORAE LIVE] 데이터 갱신 실패:", err);
    setStatus(state.data ? "delayed" : "error");
  } finally {
    state.inFlight = false;
  }
}

function scheduleNext() {
  clearTimeout(state.timer);
  if (document.hidden) return;
  state.timer = setTimeout(async () => {
    await refresh();
    scheduleNext();
  }, REFRESH_INTERVAL_MS);
}

// 탭이 숨겨지면 호출을 멈추고, 다시 보이면 즉시 갱신 (모바일 데이터/배터리 절약)
document.addEventListener("visibilitychange", () => {
  if (DEMO_MODE) return;
  if (document.hidden) {
    clearTimeout(state.timer);
  } else {
    refresh().then(scheduleNext);
  }
});

/* ---------- 상단 시계 (실제 현재 시각, KST) ---------- */
function tickClock() {
  const now = new Date();
  $("#clock").textContent = formatClock(now);
  $("#date").textContent = formatDate(now);
}

/* =====================================================================
   START
   ===================================================================== */
function init() {
  if (APP_BACK_URL) {
    const back = $("#backLink");
    back.href = APP_BACK_URL;
    back.hidden = false;
  }
  tickClock();
  setInterval(tickClock, 1000);
  initLeaders();
  initLeaderCarousel(); // [V9]
  initDetails();
  if (DEMO_MODE) {
    // DEMO: 고정 데이터 1회 표시 (데이터가 바뀌지 않으므로 반복 호출 없음)
    refresh();
    return;
  }
  setStatus("connecting");
  refresh().then(scheduleNext);
}

// 개발 확인용: 콘솔에서 GoraeLive.replayNewPass() 실행 시
// 현재 JUST PASSED 카드의 '새 PASS' 애니메이션만 다시 재생 (데이터는 바꾸지 않음)
window.GoraeLive = {
  replayNewPass() {
    const card = $("#featured");
    card.classList.add("has-new");
    playOnce(card, ["anim-enter", "anim-glow"], 2000);
  },
};

init();

/* =====================================================================
   NOW LEARNING — GORAE LEARNING LAB 공개 API (지금 공부 중인 student, 최근 3분 활동)
   - 기존 LIVE 데이터·갱신·상태 표시와 완전히 별도. 실패해도 기존 화면에는 영향 없음
   - 이름은 API에서 이미 마스킹됨 → 그대로 표시만. current_area는 대문자로만 바꿔 표시
   ===================================================================== */
const NOW_LEARNING_URL = "https://gorae-learning-app-builder.ezzang.chatgpt.site/api/now-learning";
const NOW_REFRESH_MS = 60000;       // 30초마다 다시 조회 (탭이 숨겨지면 멈춤)
const NOW_STALE_MS = 3 * 60 * 1000; // 이보다 오래 못 받아오면 지난 목록을 숨김
const nowState = { timer: 0, lastOkAt: 0, key: null, inFlight: false, resizeTimer: 0, version: null };

function nowAreaLabel(area) { // 뜻은 그대로, 짧게만: Vocabulary DRILL → DRILL, Vocabulary TEST → TEST
  const a = area.toLowerCase();
  if (a.includes("drill")) return "DRILL";
  if (a.includes("test")) return "TEST";
  if (a.includes("grammar")) return "GRAMMAR";
  return area.toUpperCase();
}

function nowAreaTone(area) {
  const a = area.toLowerCase();
  if (a.includes("drill")) return "now-drill";
  if (a.includes("test")) return "now-test";
  if (a.includes("grammar")) return "now-grammar";
  return "now-other";
}

function renderNowLearning(data) {
  const students = Array.isArray(data?.students) ? data.students.filter((s) => s && typeof s.name === "string") : [];
  const count = Number.isFinite(data?.count) ? data.count : students.length;
  const section = $("#nowLearning");
  section.hidden = false;
  const key = JSON.stringify([count, students.map((s) => [s.name, s.current_area])]);
  if (key === nowState.key) return; // 바뀐 게 없으면 다시 그리지 않음
  nowState.key = key;
  const live = count > 0;
  section.dataset.state = live ? "live" : "empty";
  $("#nowSub").textContent = live ? `지금 공부 중 · ${count}명` : "지금은 잠시 쉬어가는 중이에요.";
  const list = $("#nowList");
  list.replaceChildren(
    ...(live ? students : []).map((s) => {
      const area = String(s.current_area ?? "").trim() || "LEARNING";
      const detail = cleanText(s.detail || [s.book, s.unit].filter(Boolean).join(" ")); // API에 있을 때만 (없는 내용은 만들지 않음)
      const li = document.createElement("li");
      li.className = `now-row ${nowAreaTone(area)}`;
      li.innerHTML = '<span class="now-pip" aria-hidden="true"></span><span class="now-name"></span><span class="now-area"></span>';
      li.querySelector(".now-name").textContent = s.name;
      li.querySelector(".now-area").textContent = nowAreaLabel(area);
      if (detail) {
        const d = document.createElement("span");
        d.className = "now-detail";
        d.textContent = detail;
        li.append(d);
      }
      li.setAttribute("aria-label", `${s.name} ${nowAreaLabel(area)}${detail ? " " + detail : ""}`);
      return li;
    }),
  );
  $("#nowViewport").hidden = !live || students.length === 0;
  layoutNowFlow();
}

/** 한 줄에 다 안 들어가면 같은 줄을 한 번 더 붙여 가로로 계속 흐르게 (동작 줄이기 설정이면 흐르지 않고 옆으로 스크롤) */
function layoutNowFlow() {
  const vp = $("#nowViewport"), list = $("#nowList");
  list.querySelectorAll(".is-clone").forEach((n) => n.remove());
  list.classList.remove("is-flowing");
  if (vp.hidden || reduceMotion.matches) return;
  const w = list.scrollWidth;
  if (w <= vp.clientWidth) return;
  [...list.children].forEach((n) => {
    const c = n.cloneNode(true);
    c.classList.add("is-clone");
    c.setAttribute("aria-hidden", "true");
    list.append(c);
  });
  list.style.setProperty("--now-duration", `${Math.max(14, Math.round(w / 45))}s`);
  list.classList.add("is-flowing");
}
window.addEventListener("resize", () => {
  clearTimeout(nowState.resizeTimer);
  nowState.resizeTimer = setTimeout(layoutNowFlow, 200);
});

async function refreshNowLearning() {
  if (document.hidden || nowState.inFlight) return;
  nowState.inFlight = true;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const url = NOW_LEARNING_URL + (nowState.version ? "?since=" + encodeURIComponent(nowState.version) : "");
    const res = await fetch(url, { cache: "no-store", signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!data.unchanged) renderNowLearning(data);
    if (data.version) nowState.version = data.version;
    nowState.lastOkAt = Date.now();
  } catch (err) {
    console.warn("[GORAE LIVE] NOW LEARNING 갱신 실패:", err);
    if (Date.now() - nowState.lastOkAt > NOW_STALE_MS) {
      $("#nowLearning").hidden = true;
      nowState.key = null;
      nowState.version = null;
    }
  } finally {
    clearTimeout(timeout);
    nowState.inFlight = false;
  }
}

function scheduleNowLearning() {
  clearTimeout(nowState.timer);
  if (document.hidden) return;
  nowState.timer = setTimeout(async () => {
    await refreshNowLearning();
    scheduleNowLearning();
  }, NOW_REFRESH_MS);
}

function initNowLearning() {
  if (DEMO_MODE) return;
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) clearTimeout(nowState.timer);
    else refreshNowLearning().then(scheduleNowLearning);
  });
  refreshNowLearning().then(scheduleNowLearning);
}

initNowLearning();

/* =====================================================================
   [V15] JUST PLAYED JUMP · 벨루가의 계단 (2026-11-30)
   - GORAE JUMP 랭킹 API(학원 계정, 시트 읽기 전용)의 ?view=recent: 오늘 끝난 판 수·학생 수·평가 클리어 수 + 최근 20판
   - 한 판 = { time, name(서버에서 가림), book, stage, mode(eval|practice|survival), cleared, stairs, stars } — 그 밖의 값은 읽지 않음
   - 60초마다 다시 조회 (탭이 숨겨지면 멈춤). 기존 LIVE 갱신·NOW LEARNING 과는 완전히 별도
   - 옛 답(view 없음)·실패면 섹션을 숨김 → 기존 화면과 같음. 이미 받은 목록은 3분까지 유지
   ===================================================================== */
const JUMP_RECENT_URL = "https://script.google.com/macros/s/AKfycbysHP3LFNsD30TSXtKjCrq5qV--KZrL-fWK4Li7j6cuEMpJ9aOQQmwO0d1eR-3kzT4/exec?view=recent";
const JUMP_REFRESH_MS = 60000;
const jumpState = { timer: 0, lastOkAt: 0, key: null, inFlight: false, rendered: false };
const JUMP_MODE_LABEL = { practice: "연습", survival: "서바이벌" };

const jumpItemKey = (p) => `J|${p.time}|${p.student}|${p.course}|${p.unit}|${p.mode}|${p.stairs}`;
function buildJumpCard(p) {
  const li = document.createElement("li");
  li.className = `jd-card jd-card--jump${p.cleared ? " is-clear" : ""}`;
  li.innerHTML = '<div class="jd-top"><div class="jd-meta"><p class="jd-time"></p><p class="jd-name"></p></div></div><p class="jd-course"></p><p class="jd-foot"><span class="jd-done"></span><span class="jd-set"></span></p>';
  li.querySelector(".jd-top").prepend(makeAvatar(p));
  li.querySelector(".jd-time").textContent = p.time;
  li.querySelector(".jd-name").textContent = p.student;
  li.querySelector(".jd-course").textContent = `${p.course} ${p.unit}`.trim();
  const done = p.cleared ? `CLEAR ${"★".repeat(p.stars)}`.trim() : JUMP_MODE_LABEL[p.mode] || "평가 도전";
  li.querySelector(".jd-done").textContent = done;
  li.querySelector(".jd-set").textContent = p.stairs > 0 ? `계단 ${p.stairs}` : "";
  li.setAttribute("aria-label", `${p.time} ${p.student} ${p.course} ${p.unit} ${done}${p.stairs > 0 ? " 계단 " + p.stairs : ""}`);
  return li;
}

function renderJumpRecent(data) {
  const games = (Array.isArray(data.recent) ? data.recent : [])
    .map((g) => {
      const student = maskName(g && g.name); // 서버에서 이미 가렸어도 한 번 더
      if (!student) return null;
      const mode = g.mode === "practice" || g.mode === "survival" ? g.mode : "eval";
      const cleared = mode === "eval" && g.cleared === true;
      const stage = cleanText(g.stage);
      const p = {
        time: /^\d{2}:\d{2}$/.test(String(g.time)) ? g.time : "",
        student,
        course: cleanText(g.book) || "벨루가의 계단",
        unit: stage ? `STAGE ${stage}` : "",
        mode,
        cleared,
        stairs: Math.max(0, Math.floor(toCount(g.stairs))),
        stars: cleared ? Math.min(3, Math.max(0, Math.floor(toCount(g.stars)))) : 0,
      };
      p._key = jumpItemKey(p);
      return p;
    })
    .filter(Boolean)
    .slice(0, DRILL_CARD_COUNT);
  const plays = toCount(data.plays), players = toCount(data.players), clears = toCount(data.clears);
  const key = JSON.stringify([plays, players, clears, games.map((g) => g._key)]);
  $("#jumpPanel").hidden = false;
  if (key === jumpState.key) return; // 바뀐 게 없으면 다시 그리지 않음
  jumpState.key = key;
  const sum = $("#jumpSum");
  sum.replaceChildren();
  if (plays > 0) {
    const parts = [["오늘 ", plays, "판"], [" · ", players, "명"]];
    if (clears > 0) parts.push([" · 클리어 ", clears, ""]);
    for (const [before, n, after] of parts) {
      const b = document.createElement("b");
      b.textContent = String(n);
      sum.append(before, b, after);
    }
  }
  syncList($("#jumpCards"), games, buildJumpCard, { animateNew: jumpState.rendered });
  $("#jumpEmpty").hidden = games.length > 0;
  jumpState.rendered = true;
}

function hideJumpRecent() {
  $("#jumpPanel").hidden = true;
  jumpState.key = null;
}

async function refreshJumpRecent() {
  if (document.hidden || jumpState.inFlight) return;
  jumpState.inFlight = true;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    // 커스텀 헤더 없이 단순 GET (Apps Script CORS 호환)
    const res = await fetch(JUMP_RECENT_URL, { cache: "no-store", signal: controller.signal, redirect: "follow" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    window.goraeJumpRaw = data;
    window.dispatchEvent(new CustomEvent("gorae:jump-data", { detail: data }));
    if (!data || data.ok !== true || data.view !== "recent") {
      hideJumpRecent(); // 옛 답(랭킹만)이나 "unavailable" → 섹션 숨김
    } else {
      renderJumpRecent(data);
      jumpState.lastOkAt = Date.now();
    }
  } catch (err) {
    console.warn("[GORAE LIVE] JUMP 기록 갱신 실패:", err);
    if (Date.now() - jumpState.lastOkAt > NOW_STALE_MS) hideJumpRecent();
  } finally {
    clearTimeout(timeout);
    jumpState.inFlight = false;
  }
}

function scheduleJumpRecent() {
  clearTimeout(jumpState.timer);
  if (document.hidden) return;
  jumpState.timer = setTimeout(async () => {
    await refreshJumpRecent();
    scheduleJumpRecent();
  }, JUMP_REFRESH_MS);
}

function initJumpRecent() {
  if (DEMO_MODE) return;
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) clearTimeout(jumpState.timer);
    else refreshJumpRecent().then(scheduleJumpRecent);
  });
  refreshJumpRecent().then(scheduleJumpRecent);
}

initJumpRecent();
