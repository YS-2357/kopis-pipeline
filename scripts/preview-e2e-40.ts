import { openStore } from "../src/data/store";

const PORT = Number(process.env.E2E_PREVIEW_PORT ?? 4174);
const db = openStore();

interface PerfRow {
  mt20Id: string;
  url: string;
  title: string;
  genre_hint: string;
  genre_norm: string;
  is_musical: string;
  공연기간: string;
  공연장소: string;
  공연시간: string;
  관람연령: string;
  티켓가격: string;
  출연진: string;
  창작자: string;
  제작진: string;
  "주최·주관": string;
  "기획·제작": string;
  최종수정: string;
  title_normalized: string;
  Criteria: string;
  row_source: string;
  api_updated_at: string;
  api_diff_fields: string;
  needs_review: number;
  poster_url: string;
  styurls_json: string;
  ocr_status: string;
  ocr_creator: string;
  ocr_crew: string;
  ocr_cast: string;
  ocr_organizer: string;
  ocr_confidence: number | null;
  ocr_engine: string;
  ocr_extract_model: string;
}

interface OcrImgRow {
  mt20Id: string;
  kind: string;
  url: string;
  sha256: string;
  ocr_text: string;
  avg_confidence: number | null;
  elapsed_ms: number;
  error: string | null;
}

function loadPayload() {
  const rows = db
    .query("SELECT * FROM performances WHERE api_synced_at IS NOT NULL ORDER BY rowid")
    .all() as PerfRow[];
  const imgs = db
    .query("SELECT * FROM ocr_images ORDER BY mt20Id, kind, rowid")
    .all() as OcrImgRow[];

  const imgMap: Record<string, OcrImgRow[]> = {};
  for (const img of imgs) {
    if (!imgMap[img.mt20Id]) imgMap[img.mt20Id] = [];
    imgMap[img.mt20Id]!.push(img);
  }
  return { rows, imgMap };
}

function renderHtml(): string {
  const payload = loadPayload();
  const safeJson = JSON.stringify(payload).replace(/</g, "\\u003c");

  return `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>KOPIS E2E 검증 인스펙터 — kopis-pipeline</title>
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Crect width='24' height='24' rx='5' fill='%239B2226'/%3E%3Ctext x='12' y='17' text-anchor='middle' font-family='sans-serif' font-size='13' font-weight='700' fill='%23FAF9F6'%3EM%3C/text%3E%3C/svg%3E" />
  <style>
    :root {
      --canvas: #FAF9F6;
      --surface: #FFFFFF;
      --panel: #F3F0EA;
      --panel-hover: #EAE5DC;
      --border: #DDD7CC;
      --border-strong: #C6BEB0;
      --ink: #1B1A18;
      --ink-secondary: #58544D;
      --ink-muted: #767168;
      --accent: #9B2226;
      --accent-soft: #F9EBEB;
      --ok: #1F5F43;
      --ok-soft: #E6F4EC;
      --warn: #92400E;
      --warn-soft: #FEF3C7;
      --info: #1D4E89;
      --info-soft: #E8F0FA;
      --focus: #9B2226;
      --radius: 6px;
      --sans: "Pretendard", -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif;
      --mono: ui-monospace, "SF Mono", SFMono-Regular, Menlo, monospace;
    }

    * { box-sizing: border-box; }
    ::selection { background: var(--accent-soft); color: var(--accent); }

    body {
      margin: 0;
      background: var(--canvas);
      color: var(--ink);
      font: 14px/1.55 var(--sans);
      -webkit-font-smoothing: antialiased;
    }

    /* Top bar: integrated title + inline ledger stats (no hero KPI cards) */
    .topbar {
      position: sticky;
      top: 0;
      z-index: 20;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      flex-wrap: wrap;
      padding: 12px 20px;
      background: var(--surface);
      border-bottom: 1px solid var(--border);
    }

    .brand {
      display: flex;
      align-items: baseline;
      gap: 10px;
    }
    .brand h1 {
      margin: 0;
      font-size: 16px;
      font-weight: 700;
      letter-spacing: -0.02em;
    }
    .brand .sub {
      font-size: 12px;
      color: var(--ink-secondary);
    }

    .ledger {
      display: flex;
      align-items: center;
      gap: 14px;
      flex-wrap: wrap;
      font-size: 12px;
      color: var(--ink-secondary);
      font-variant-numeric: tabular-nums;
    }
    .ledger-item {
      display: flex;
      align-items: baseline;
      gap: 5px;
    }
    .ledger-item strong {
      font-size: 13px;
      font-weight: 700;
      color: var(--ink);
    }
    .ledger-sep {
      width: 1px;
      height: 14px;
      background: var(--border);
    }

    /* Main 2-pane Operate workbench */
    .workbench {
      display: grid;
      grid-template-columns: minmax(360px, 44%) minmax(0, 56%);
      min-height: calc(100vh - 53px);
    }

    /* Left list pane */
    .list-pane {
      border-right: 1px solid var(--border);
      background: var(--canvas);
      display: flex;
      flex-direction: column;
      max-height: calc(100vh - 53px);
    }

    .controls {
      padding: 12px 16px;
      background: var(--panel);
      border-bottom: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .search-wrap {
      position: relative;
      display: flex;
      align-items: center;
    }
    .search-icon {
      position: absolute;
      left: 10px;
      color: var(--ink-muted);
      pointer-events: none;
    }
    .search-input {
      width: 100%;
      padding: 7px 30px 7px 32px;
      font: 13px/1.4 var(--sans);
      color: var(--ink);
      background: var(--surface);
      border: 1px solid var(--border-strong);
      border-radius: var(--radius);
      transition: border-color 150ms ease, box-shadow 150ms ease;
    }
    .search-input::placeholder { color: var(--ink-muted); }
    .search-input:focus {
      outline: none;
      border-color: var(--focus);
      box-shadow: 0 0 0 2px rgba(155, 34, 38, 0.14);
    }
    .clear-btn {
      position: absolute;
      right: 6px;
      border: none;
      background: transparent;
      color: var(--ink-muted);
      cursor: pointer;
      padding: 4px;
      border-radius: 4px;
      display: none;
    }
    .clear-btn.visible { display: inline-flex; }
    .clear-btn:hover { background: var(--panel); color: var(--ink); }

    .tabs {
      display: flex;
      gap: 6px;
      flex-wrap: wrap;
    }
    .tab-btn {
      appearance: none;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--ink-secondary);
      font: 500 12px/1 var(--sans);
      padding: 6px 9px;
      border-radius: var(--radius);
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      font-variant-numeric: tabular-nums;
      transition: background 150ms ease, border-color 150ms ease, color 150ms ease;
    }
    .tab-btn:hover { background: var(--panel-hover); color: var(--ink); }
    .tab-btn:focus-visible { outline: 2px solid var(--focus); outline-offset: 1px; }
    .tab-btn[aria-pressed="true"] {
      background: var(--ink);
      border-color: var(--ink);
      color: #FFFFFF;
    }
    .tab-count {
      font-size: 11px;
      opacity: 0.78;
    }

    .list-scroll {
      overflow-y: auto;
      flex: 1;
    }

    .row-item {
      width: 100%;
      text-align: left;
      border: none;
      border-bottom: 1px solid var(--border);
      background: transparent;
      padding: 11px 16px;
      cursor: pointer;
      display: grid;
      grid-template-columns: 76px minmax(0, 1fr) auto;
      gap: 10px;
      align-items: start;
      color: inherit;
      font: inherit;
      transition: background 140ms ease;
    }
    .row-item:hover { background: var(--panel); }
    .row-item:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
    .row-item[aria-selected="true"] {
      background: var(--accent-soft);
    }

    .row-id {
      font: 600 12px/1.4 var(--mono);
      color: var(--ink-secondary);
      font-variant-numeric: tabular-nums;
    }
    .row-item[aria-selected="true"] .row-id { color: var(--accent); }

    .row-title {
      font-weight: 600;
      font-size: 13.5px;
      color: var(--ink);
      margin-bottom: 3px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .row-meta {
      font-size: 12px;
      color: var(--ink-secondary);
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
      font-variant-numeric: tabular-nums;
    }

    .row-right {
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 5px;
    }

    .badge {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 7px;
      border-radius: 4px;
      font-size: 11px;
      font-weight: 600;
      line-height: 1.4;
      white-space: nowrap;
    }
    .badge.snap { background: var(--panel); color: var(--ink-secondary); border: 1px solid var(--border); }
    .badge.inc { background: var(--info-soft); color: var(--info); }
    .badge.review { background: var(--warn-soft); color: var(--warn); }
    .badge.ok { background: var(--ok-soft); color: var(--ok); }
    .badge.skip { background: var(--panel); color: var(--ink-muted); }

    .dots {
      display: inline-flex;
      gap: 3px;
      font: 600 10px/1 var(--sans);
    }
    .dot {
      width: 17px;
      height: 17px;
      border-radius: 3px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      background: var(--panel);
      color: var(--ink-muted);
      border: 1px solid var(--border);
    }
    .dot.filled {
      background: var(--ok-soft);
      color: var(--ok);
      border-color: #B7DEC9;
    }

    .empty-state {
      padding: 40px 20px;
      text-align: center;
      color: var(--ink-secondary);
    }
    .empty-state p { margin: 0 0 12px; }
    .btn-reset {
      border: 1px solid var(--border-strong);
      background: var(--surface);
      color: var(--ink);
      font: 500 12px/1 var(--sans);
      padding: 7px 12px;
      border-radius: var(--radius);
      cursor: pointer;
    }
    .btn-reset:hover { background: var(--panel); }

    /* Right detail inspector pane */
    .detail-pane {
      background: var(--surface);
      overflow-y: auto;
      max-height: calc(100vh - 53px);
      padding: 22px 26px 40px;
    }

    .detail-head {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      padding-bottom: 14px;
      border-bottom: 1px solid var(--border);
      margin-bottom: 18px;
    }
    .detail-head h2 {
      margin: 0 0 6px;
      font-size: 19px;
      line-height: 1.3;
      letter-spacing: -0.02em;
    }
    .detail-sub {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      font-size: 12.5px;
      color: var(--ink-secondary);
      font-variant-numeric: tabular-nums;
    }
    .mono { font-family: var(--mono); }

    .ext-link {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 6px 10px;
      font-size: 12px;
      font-weight: 600;
      color: var(--ink);
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      text-decoration: none;
      white-space: nowrap;
      transition: background 140ms ease;
    }
    .ext-link:hover { background: var(--panel-hover); }

    .section-title {
      margin: 22px 0 8px;
      font-size: 13px;
      font-weight: 700;
      color: var(--ink);
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .section-note {
      font-size: 12px;
      font-weight: 400;
      color: var(--ink-secondary);
    }

    .compare-table {
      width: 100%;
      border-collapse: collapse;
      border: 1px solid var(--border);
      border-radius: var(--radius);
      overflow: hidden;
      font-size: 13px;
    }
    .compare-table th, .compare-table td {
      padding: 8px 11px;
      border-bottom: 1px solid var(--border);
      text-align: left;
      vertical-align: top;
    }
    .compare-table tr:last-child td { border-bottom: none; }
    .compare-table th {
      background: var(--panel);
      font-weight: 600;
      font-size: 12px;
      color: var(--ink-secondary);
    }
    .compare-table td.field {
      width: 110px;
      font-weight: 600;
      color: var(--ink-secondary);
      background: #FAF9F6;
      white-space: nowrap;
    }
    .val-missing {
      color: var(--ink-muted);
      font-style: italic;
    }
    .val-ocr {
      color: var(--ok);
      font-weight: 500;
    }

    .meta-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px 16px;
      padding: 12px 14px;
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      font-size: 12.5px;
    }
    .meta-row {
      display: flex;
      gap: 8px;
    }
    .meta-k {
      color: var(--ink-secondary);
      min-width: 76px;
      flex-shrink: 0;
    }
    .meta-v {
      color: var(--ink);
      word-break: break-word;
    }

    .img-list {
      display: flex;
      flex-direction: column;
      gap: 14px;
      margin-top: 10px;
    }
    .img-pair {
      display: grid;
      grid-template-columns: 200px minmax(0, 1fr);
      gap: 14px;
      padding: 12px;
      border: 1px solid var(--border);
      border-radius: var(--radius);
      background: var(--canvas);
    }
    .img-thumb {
      background: #EFECE6;
      border: 1px solid var(--border);
      border-radius: 4px;
      max-height: 300px;
      overflow: auto;
      display: flex;
      align-items: flex-start;
      justify-content: center;
    }
    .img-thumb img {
      width: 100%;
      height: auto;
      display: block;
    }
    .ocr-box-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      margin-bottom: 6px;
      font-size: 12px;
      color: var(--ink-secondary);
      font-variant-numeric: tabular-nums;
    }
    .ocr-pre {
      margin: 0;
      padding: 10px 12px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 4px;
      font: 12px/1.55 var(--mono);
      color: var(--ink);
      white-space: pre-wrap;
      word-break: break-word;
      max-height: 264px;
      overflow: auto;
    }

    .notice-bar {
      margin-top: 14px;
      padding: 9px 12px;
      background: var(--warn-soft);
      border: 1px solid #F3D999;
      border-radius: var(--radius);
      font-size: 12.5px;
      color: var(--warn);
    }

    @media (max-width: 1024px) {
      .workbench { grid-template-columns: 1fr; }
      .list-pane { max-height: 46vh; border-right: none; border-bottom: 1px solid var(--border); }
      .detail-pane { max-height: none; padding: 18px 16px 32px; }
      .img-pair { grid-template-columns: 1fr; }
      .meta-grid { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="brand">
      <h1>KOPIS 40건 E2E 검증 인스펙터</h1>
      <span class="sub">Apple Vision (세로 타일링) + Gemma4 E4B 구조화 · SQLite</span>
    </div>
    <div class="ledger" id="ledger" aria-label="처리 요약"></div>
  </header>

  <main class="workbench">
    <aside class="list-pane" aria-label="공연 목록">
      <div class="controls">
        <div class="search-wrap">
          <svg class="search-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
          <input id="search" class="search-input" type="search" placeholder="작품명, mt20Id, 추출 인물 검색..." aria-label="공연 검색" />
          <button id="clearSearch" class="clear-btn" type="button" aria-label="검색어 지우기">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6 6 18M6 6l12 12"/></svg>
          </button>
        </div>
        <div class="tabs" id="filterTabs" role="group" aria-label="상태 필터"></div>
      </div>
      <div class="list-scroll" id="rowList" role="listbox" aria-label="검증된 공연 40건"></div>
    </aside>

    <section class="detail-pane" id="detailPane" aria-live="polite"></section>
  </main>

  <script>
    const DATA = ${safeJson};
    const rows = DATA.rows;
    const imgMap = DATA.imgMap;

    const state = {
      filter: "all",
      query: "",
      selectedId: rows[0]?.mt20Id ?? null,
    };

    const isMissing = (s) => {
      const t = (s || "").replace(/\\s+/g, " ").trim();
      return !t || t === "해당정보 없음" || t === "없음";
    };
    const fmtPeriodShort = (s) => {
      const m = String(s || "").match(/\\d{4}\\.\\d{2}\\.\\d{2}/g);
      return m ? (m.length > 1 ? m[0] + " ~ " + m[1] : m[0]) : String(s || "");
    };

    const esc = (s) => String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

    const counts = {
      all: rows.length,
      snapshot: rows.filter(r => r.row_source === "snapshot_20260523").length,
      incremental: rows.filter(r => r.row_source === "incremental_api").length,
      review: rows.filter(r => r.needs_review === 1).length,
      ocr_done: rows.filter(r => r.ocr_status === "done").length,
      skipped: rows.filter(r => r.ocr_status === "skipped").length,
    };

    const totalImgs = Object.values(imgMap).reduce((a, b) => a + b.length, 0);

    document.getElementById("ledger").innerHTML = [
      ["처리", counts.all + "건"],
      ["기존", counts.snapshot + "건"],
      ["증분", counts.incremental + "건"],
      ["OCR 완료", counts.ocr_done + "건 (" + totalImgs + "장)"],
      ["스킵", counts.skipped + "건"],
      ["타장르 검토", counts.review + "건"],
    ].map(([k, v], i) =>
      (i > 0 ? '<span class="ledger-sep" aria-hidden="true"></span>' : '') +
      '<span class="ledger-item"><span>' + k + '</span><strong>' + v + '</strong></span>'
    ).join("");

    const FILTERS = [
      { id: "all", label: "전체", count: counts.all },
      { id: "snapshot", label: "기존", count: counts.snapshot },
      { id: "incremental", label: "증분", count: counts.incremental },
      { id: "review", label: "검토필요", count: counts.review },
      { id: "ocr_done", label: "OCR 완료", count: counts.ocr_done },
      { id: "skipped", label: "스킵", count: counts.skipped },
    ];

    function getFiltered() {
      const q = state.query.trim().toLowerCase();
      return rows.filter(r => {
        if (state.filter === "snapshot" && r.row_source !== "snapshot_20260523") return false;
        if (state.filter === "incremental" && r.row_source !== "incremental_api") return false;
        if (state.filter === "review" && r.needs_review !== 1) return false;
        if (state.filter === "ocr_done" && r.ocr_status !== "done") return false;
        if (state.filter === "skipped" && r.ocr_status !== "skipped") return false;
        if (!q) return true;
        const hay = [r.mt20Id, r.title, r.genre_norm, r.ocr_creator, r.ocr_crew, r.ocr_cast, r.ocr_organizer].join(" ").toLowerCase();
        return hay.includes(q);
      });
    }

    function renderTabs() {
      const wrap = document.getElementById("filterTabs");
      wrap.innerHTML = FILTERS.map(f =>
        '<button type="button" class="tab-btn" data-filter="' + f.id + '" aria-pressed="' + (state.filter === f.id) + '">' +
        esc(f.label) + '<span class="tab-count">' + f.count + '</span></button>'
      ).join("");
      wrap.querySelectorAll("button").forEach(btn => {
        btn.addEventListener("click", () => {
          state.filter = btn.dataset.filter;
          const next = getFiltered();
          if (next.length && !next.some(r => r.mt20Id === state.selectedId)) {
            state.selectedId = next[0].mt20Id;
          }
          renderAll();
        });
      });
    }

    function renderList() {
      const list = getFiltered();
      const wrap = document.getElementById("rowList");
      if (list.length === 0) {
        wrap.innerHTML = '<div class="empty-state"><p>조건에 맞는 공연이 없습니다.</p><button type="button" class="btn-reset" id="resetFilters">필터 초기화</button></div>';
        document.getElementById("resetFilters")?.addEventListener("click", () => {
          state.filter = "all";
          state.query = "";
          document.getElementById("search").value = "";
          document.getElementById("clearSearch").classList.remove("visible");
          state.selectedId = rows[0]?.mt20Id ?? null;
          renderAll();
        });
        return;
      }

      wrap.innerHTML = list.map(r => {
        const selected = r.mt20Id === state.selectedId;
        const srcBadge = r.row_source === "snapshot_20260523"
          ? '<span class="badge snap">기존</span>'
          : (r.needs_review ? '<span class="badge review">증분·검토</span>' : '<span class="badge inc">증분·뮤지컬</span>');
        const hasVal = (v) => v && v !== "없음";
        const dots = [
          ["창", r.ocr_creator],
          ["제", r.ocr_crew],
          ["출", r.ocr_cast],
          ["주", r.ocr_organizer],
        ].map(([lbl, val]) => '<span class="dot ' + (hasVal(val) ? 'filled' : '') + '" title="' + lbl + '">' + lbl + '</span>').join("");

        return '<button type="button" class="row-item" role="option" data-id="' + esc(r.mt20Id) + '" aria-selected="' + selected + '">' +
          '<span class="row-id">' + esc(r.mt20Id) + '</span>' +
          '<div>' +
            '<div class="row-title">' + esc(r.title) + '</div>' +
            '<div class="row-meta"><span>' + esc(r.genre_norm || r.genre_hint) + '</span><span>·</span><span>' + esc(fmtPeriodShort(r["공연기간"])) + '</span></div>' +
          '</div>' +
          '<div class="row-right">' +
            srcBadge +
            (r.ocr_status === "skipped" ? '<span class="badge skip">결측 없음</span>' : '<div class="dots" aria-label="OCR 추출 항목">' + dots + '</div>') +
          '</div>' +
        '</button>';
      }).join("");

      wrap.querySelectorAll(".row-item").forEach(btn => {
        btn.addEventListener("click", () => {
          state.selectedId = btn.dataset.id;
          renderList();
          renderDetail();
        });
      });
    }

    function renderDetail() {
      const pane = document.getElementById("detailPane");
      const r = rows.find(x => x.mt20Id === state.selectedId);
      if (!r) {
        pane.innerHTML = '<div class="empty-state"><p>왼쪽 목록에서 공연을 선택하세요.</p></div>';
        return;
      }

      const imgs = imgMap[r.mt20Id] || [];
      const fmtOrig = (v) => isMissing(v) ? '<span class="val-missing">해당정보 없음</span>' : esc(v);
      const fmtOcr = (v) => {
        if (!v) return '<span class="val-missing">미실행</span>';
        if (v === "없음") return '<span class="val-missing">없음</span>';
        return '<span class="val-ocr">' + esc(v) + '</span>';
      };

      const imgHtml = imgs.length === 0
        ? '<p class="section-note">' + (r.ocr_status === "skipped" ? "기존 메타가 모두 채워져 OCR을 건너뛰었습니다." : "저장된 OCR 이미지가 없습니다.") + '</p>'
        : '<div class="img-list">' + imgs.map((im, idx) =>
            '<div class="img-pair">' +
              '<div class="img-thumb"><img src="/proxy-image?url=' + encodeURIComponent(im.url) + '" loading="lazy" alt="' + esc(im.kind + ' ' + (idx + 1)) + '" /></div>' +
              '<div>' +
                '<div class="ocr-box-head">' +
                  '<span><strong>' + esc(im.kind) + ' #' + (idx + 1) + '</strong> · sha256 ' + esc((im.sha256 || "").slice(0, 10)) + '</span>' +
                  '<span>' + im.elapsed_ms + 'ms · ' + (im.ocr_text || "").length + '자 · conf=' + (im.avg_confidence != null ? im.avg_confidence.toFixed(2) : '-') + '</span>' +
                '</div>' +
                '<pre class="ocr-pre">' + esc(im.ocr_text || "(추출 텍스트 없음)") + '</pre>' +
              '</div>' +
            '</div>'
          ).join("") + '</div>';

      pane.innerHTML =
        '<div class="detail-head">' +
          '<div>' +
            '<h2>' + esc(r.title) + '</h2>' +
            '<div class="detail-sub">' +
              '<span class="mono">' + esc(r.mt20Id) + '</span>' +
              '<span>·</span><span>' + esc(r.genre_norm || r.genre_hint) + '</span>' +
              '<span>·</span><span>' + esc(r["공연기간"]) + '</span>' +
              (r.Criteria ? '<span>·</span><span class="badge snap">' + esc(r.Criteria) + '</span>' : '') +
              (r.needs_review ? '<span class="badge review">타 장르 증분 (수동 검토)</span>' : '') +
            '</div>' +
          '</div>' +
          (r.url ? '<a class="ext-link" href="' + esc(r.url) + '" target="_blank" rel="noreferrer">KOPIS 원본 <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg></a>' : '') +
        '</div>' +

        '<div class="meta-grid">' +
          '<div class="meta-row"><span class="meta-k">공연장소</span><span class="meta-v">' + esc(r["공연장소"]) + '</span></div>' +
          '<div class="meta-row"><span class="meta-k">관람연령</span><span class="meta-v">' + esc(r["관람연령"]) + '</span></div>' +
          '<div class="meta-row"><span class="meta-k">출처</span><span class="meta-v mono">' + esc(r.row_source) + '</span></div>' +
          '<div class="meta-row"><span class="meta-k">API 수정일</span><span class="meta-v mono">' + esc(r.api_updated_at || "-") + (r.api_diff_fields ? ' (변경: ' + esc(r.api_diff_fields) + ')' : '') + '</span></div>' +
        '</div>' +

        '<div class="section-title"><span>원본 메타 vs OCR 보강 컬럼 (4개 1:1 매핑)</span><span class="section-note">OCR 신뢰도: ' + (r.ocr_confidence != null ? r.ocr_confidence.toFixed(3) : '-') + ' · ' + esc(r.ocr_extract_model || r.ocr_engine || '미실행') + '</span></div>' +
        '<table class="compare-table">' +
          '<thead><tr><th>항목</th><th>기존 KOPIS 컬럼 (보존)</th><th>Gemma4 E4B 추출 (OCR 원문 기반)</th></tr></thead>' +
          '<tbody>' +
            '<tr><td class="field">창작자</td><td>' + fmtOrig(r["창작자"]) + '</td><td>' + fmtOcr(r.ocr_creator) + '</td></tr>' +
            '<tr><td class="field">제작진</td><td>' + fmtOrig(r["제작진"]) + '</td><td>' + fmtOcr(r.ocr_crew) + '</td></tr>' +
            '<tr><td class="field">출연진</td><td>' + fmtOrig(r["출연진"]) + '</td><td>' + fmtOcr(r.ocr_cast) + '</td></tr>' +
            '<tr><td class="field">주최·주관 / 기획</td><td>' + fmtOrig(r["주최·주관"]) + ' / ' + fmtOrig(r["기획·제작"]) + '</td><td>' + fmtOcr(r.ocr_organizer) + '</td></tr>' +
          '</tbody>' +
        '</table>' +

        '<div class="notice-bar">추출 규칙: 순수 OCR 원문만 입력(작품명 미전달·temperature 0), 역할:이름 형식, 원문에 없으면 "없음" 표기.</div>' +

        '<div class="section-title"><span>포스터 · 상세이미지 &amp; OCR 원문 (' + imgs.length + '장)</span><span class="section-note">로컬 임시 이미지 삭제됨 · KOPIS 원본 URL 실시간 로드</span></div>' +
        imgHtml;
    }

    function renderAll() {
      renderTabs();
      renderList();
      renderDetail();
    }

    const searchEl = document.getElementById("search");
    const clearBtn = document.getElementById("clearSearch");
    searchEl.addEventListener("input", () => {
      state.query = searchEl.value;
      clearBtn.classList.toggle("visible", state.query.length > 0);
      const next = getFiltered();
      if (next.length && !next.some(r => r.mt20Id === state.selectedId)) {
        state.selectedId = next[0].mt20Id;
      }
      renderList();
      renderDetail();
    });
    clearBtn.addEventListener("click", () => {
      searchEl.value = "";
      state.query = "";
      clearBtn.classList.remove("visible");
      searchEl.focus();
      renderList();
      renderDetail();
    });

    // Keyboard navigation (ArrowUp / ArrowDown)
    document.addEventListener("keydown", (e) => {
      if (document.activeElement === searchEl) return;
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      const list = getFiltered();
      if (!list.length) return;
      e.preventDefault();
      const idx = list.findIndex(r => r.mt20Id === state.selectedId);
      const nextIdx = e.key === "ArrowDown"
        ? Math.min(list.length - 1, idx + 1)
        : Math.max(0, idx - 1);
      state.selectedId = list[nextIdx].mt20Id;
      renderList();
      renderDetail();
      document.querySelector('.row-item[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
    });

    renderAll();
  </script>
</body>
</html>`;
}

const server = Bun.serve({
  hostname: "0.0.0.0",
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/" || url.pathname === "/index.html") {
      return new Response(renderHtml(), {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
    if (url.pathname === "/proxy-image") {
      const target = url.searchParams.get("url");
      if (!target || !/^https?:\/\/(www\.)?kopis\.or\.kr\//i.test(target)) {
        return new Response("Invalid image URL", { status: 400 });
      }
      try {
        const res = await fetch(target);
        if (!res.ok) return new Response("Upstream error", { status: 502 });
        return new Response(res.body, {
          headers: {
            "content-type": res.headers.get("content-type") ?? "image/jpeg",
            "cache-control": "public, max-age=3600",
          },
        });
      } catch {
        return new Response("Fetch failed", { status: 502 });
      }
    }
    return new Response("Not Found", { status: 404 });
  },
});

console.log(`40-row E2E preview listening on http://0.0.0.0:${server.port}`);
