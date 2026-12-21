import { basename, resolve } from "node:path";

const PORT = Number(process.env.PREVIEW_PORT ?? 4173);
const BENCH_JSON = resolve(import.meta.dir, "../data/work/ocr-benchmark.json");
const TILED_JSON = resolve(import.meta.dir, "../data/work/ocr-tiled-results.json");
const IMG_DIR = resolve(import.meta.dir, "../data/work/bench-images");

interface OcrRes {
  elapsedMs: number;
  text: string;
  lineCount: number;
  avgConfidence: number | null;
}

interface BenchImage {
  mt20Id: string;
  title: string;
  year: string;
  kind: string;
  localPath: string;
  bytes: number;
}

const bench = JSON.parse(await Bun.file(BENCH_JSON).text()) as {
  images: BenchImage[];
  allResults: { "apple-vision": OcrRes[]; "paddle-ocr": OcrRes[] };
};
const tiled = JSON.parse(await Bun.file(TILED_JSON).text()) as {
  results: OcrRes[];
};

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderHtml(): string {
  const avBefore = bench.allResults["apple-vision"];
  const avAfter = tiled.results;
  const paddle = bench.allResults["paddle-ocr"];

  const warmAvg = (arr: OcrRes[]) =>
    Math.round(arr.slice(1).reduce((a, r) => a + r.elapsedMs, 0) / Math.max(1, arr.length - 1));
  const avgChars = (arr: OcrRes[]) =>
    Math.round(arr.reduce((a, r) => a + r.text.length, 0) / Math.max(1, arr.length));

  const cards = bench.images
    .map((img, i) => {
      const file = basename(img.localPath);
      const b = avBefore[i]!;
      const a = avAfter[i]!;
      const p = paddle[i]!;
      const bigGain = a.text.length > b.text.length * 2 && a.text.length > 200;
      return `
      <section class="card ${bigGain ? "highlight" : ""}" id="img-${i + 1}">
        <header>
          <div>
            <span class="badge">#${i + 1}</span>
            <span class="badge kind">${esc(img.kind)}</span>
            ${bigGain ? '<span class="badge gain">타일링 대폭 개선</span>' : ""}
            <strong>${esc(img.mt20Id)} — ${esc(img.title)}</strong>
            <span class="meta">${esc(img.year)} · ${Math.round(img.bytes / 1024)}KB</span>
          </div>
          <a href="/images/${encodeURIComponent(file)}" target="_blank">원본 이미지 열기 ↗</a>
        </header>
        <div class="grid">
          <div class="img-box">
            <img src="/images/${encodeURIComponent(file)}" loading="lazy" alt="${esc(file)}" />
          </div>
          <div class="col">
            <div class="col-head after">
              <span>After: Apple Vision (타일링)</span>
              <span>${a.elapsedMs}ms · ${a.text.length}자 · ${a.lineCount}줄 · conf=${a.avgConfidence?.toFixed(2) ?? "-"}</span>
            </div>
            <pre>${esc(a.text || "(empty)")}</pre>
          </div>
          <div class="col">
            <div class="col-head before">
              <span>Before: Apple Vision (원본)</span>
              <span>${b.elapsedMs}ms · ${b.text.length}자 · ${b.lineCount}줄 · conf=${b.avgConfidence?.toFixed(2) ?? "-"}</span>
            </div>
            <pre>${esc(b.text || "(empty)")}</pre>
          </div>
          <div class="col">
            <div class="col-head paddle">
              <span>비교: PaddleOCR (korean)</span>
              <span>${p.elapsedMs}ms · ${p.text.length}자 · ${p.lineCount}줄 · conf=${p.avgConfidence?.toFixed(2) ?? "-"}</span>
            </div>
            <pre>${esc(p.text || "(empty)")}</pre>
          </div>
        </div>
      </section>`;
    })
    .join("\n");

  return `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>KOPIS 포스터 OCR Before/After & 추가 컬럼 설계</title>
  <style>
    :root { --bg:#0f1117; --card:#171a23; --border:#2a3040; --text:#e6e9f0; --muted:#9aa3b2; }
    * { box-sizing:border-box; }
    body { margin:0; padding:24px; background:var(--bg); color:var(--text); font:14px/1.5 -apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo",sans-serif; }
    h1 { margin:0 0 8px; font-size:20px; }
    h2 { margin:24px 0 10px; font-size:16px; }
    table { width:100%; border-collapse:collapse; background:var(--card); border:1px solid var(--border); margin-bottom:20px; }
    th, td { padding:8px 10px; border-bottom:1px solid var(--border); text-align:left; font-size:13px; }
    th { background:#1d2230; color:#cfd6e4; }
    .card { background:var(--card); border:1px solid var(--border); border-radius:10px; margin-bottom:18px; overflow:hidden; }
    .card.highlight { border-color:#3b82f6; }
    .card header { display:flex; justify-content:space-between; align-items:center; padding:10px 14px; background:#1c2130; border-bottom:1px solid var(--border); gap:8px; flex-wrap:wrap; }
    .card header a { color:#60a5fa; text-decoration:none; font-size:12px; }
    .badge { display:inline-block; padding:2px 7px; border-radius:4px; background:#2b3348; font-size:11px; margin-right:6px; }
    .badge.kind { background:#334155; }
    .badge.gain { background:#1d4ed8; color:#fff; }
    .meta { color:var(--muted); margin-left:8px; font-size:12px; }
    .grid { display:grid; grid-template-columns:280px repeat(3, minmax(0, 1fr)); gap:10px; padding:12px; }
    @media (max-width:1200px) { .grid { grid-template-columns:1fr; } }
    .img-box { max-height:460px; overflow:auto; background:#0b0d12; border:1px solid var(--border); border-radius:6px; padding:4px; }
    .img-box img { width:100%; height:auto; display:block; }
    .col { display:flex; flex-direction:column; border:1px solid var(--border); border-radius:6px; overflow:hidden; background:#11141c; }
    .col-head { display:flex; justify-content:space-between; gap:6px; padding:6px 8px; font-size:11px; font-weight:600; flex-wrap:wrap; }
    .col-head.after { background:#133526; color:#86efac; }
    .col-head.before { background:#2a2538; color:#d8b4fe; }
    .col-head.paddle { background:#342616; color:#fdba74; }
    pre { margin:0; padding:10px; font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace; white-space:pre-wrap; word-break:break-word; max-height:420px; overflow:auto; }
    code { background:#232938; padding:1px 5px; border-radius:4px; font-size:12px; }
  </style>
</head>
<body>
  <h1>KOPIS 포스터/상세이미지 OCR Before vs After 비교 (20장 실측)</h1>
  <table>
    <thead>
      <tr><th>엔진</th><th>실질 평균 (ms/장)</th><th>52,000장 예상 (1워커)</th><th>평균 추출 글자</th><th>특징</th></tr>
    </thead>
    <tbody>
      <tr><td><strong>After: Apple Vision (세로 타일링)</strong></td><td>${warmAvg(avAfter)}ms</td><td>${((warmAvg(avAfter) * 52000) / 1000 / 3600).toFixed(2)}시간 (4워커 ~50분)</td><td>${avgChars(avAfter)}자</td><td>포스터 + 초장문 styurl 모두 고품질·초고속</td></tr>
      <tr><td>Before: Apple Vision (원본)</td><td>${warmAvg(avBefore)}ms</td><td>${((warmAvg(avBefore) * 52000) / 1000 / 3600).toFixed(2)}시간</td><td>${avgChars(avBefore)}자</td><td>초장문 styurl(#9, #14, #19) 내부 축소로 누락</td></tr>
      <tr><td>비교: PaddleOCR (korean)</td><td>${warmAvg(paddle)}ms</td><td>${((warmAvg(paddle) * 52000) / 1000 / 3600).toFixed(1)}시간 (3.7일)</td><td>${avgChars(paddle)}자</td><td>소형 포스터 4장 0자 실패 + 띄어쓰기 뭉개짐</td></tr>
    </tbody>
  </table>

  <h2>기존 21,764건 + 증분 공통 추가 컬럼 제안 (기존 19컬럼 원본 보존)</h2>
  <table>
    <thead>
      <tr><th>추가 컬럼명</th><th>적용 대상</th><th>설명 / 예시</th></tr>
    </thead>
    <tbody>
      <tr><td><code>row_source</code></td><td>전체</td><td><code>snapshot_20260523</code> (기존 21,764건) / <code>incremental_api</code> (5/23 이후 신규)</td></tr>
      <tr><td><code>api_updated_at</code></td><td>전체</td><td>KOPIS API <code>updatedate</code> (기존 행 수정 여부 추적)</td></tr>
      <tr><td><code>api_diff_fields</code></td><td>기존 21,764건</td><td>5/23 이후 API에서 바뀐 필드 목록 (예: <code>공연기간</code>, <code>title</code>)</td></tr>
      <tr><td><code>poster_url</code></td><td>전체</td><td>KOPIS 대표 포스터 URL</td></tr>
      <tr><td><code>styurl_list</code></td><td>전체</td><td>KOPIS 상세 이미지 URL 목록 (<code>|</code> 구분)</td></tr>
      <tr><td><code>ocr_poster_text</code></td><td>전체</td><td>대표 포스터 OCR 원문</td></tr>
      <tr><td><code>ocr_detail_text</code></td><td>전체</td><td>상세 이미지(<code>styurls</code>) 전체 OCR 원문 (이미지별 구분자 포함)</td></tr>
      <tr><td><code>ocr_avg_conf</code></td><td>전체</td><td>평균 OCR 신뢰도 (저신뢰 재검토/VLM 폴백 선별용)</td></tr>
      <tr><td><code>ocr_engine</code></td><td>전체</td><td><code>apple-vision-tiled-v1</code> (재현성·모델 버전 추적)</td></tr>
      <tr><td><code>needs_review</code></td><td>증분 타 장르</td><td>타 장르 증분 중 뮤지컬 후보 검토 플래그</td></tr>
    </tbody>
  </table>

  <h2>20장 샘플 비교 (이미지 vs After / Before / PaddleOCR)</h2>
  ${cards}
</body>
</html>`;
}

const server = Bun.serve({
  hostname: "0.0.0.0",
  port: PORT,
  fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/" || url.pathname === "/index.html") {
      return new Response(renderHtml(), {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
    if (url.pathname.startsWith("/images/")) {
      const name = basename(decodeURIComponent(url.pathname.slice("/images/".length)));
      const file = Bun.file(resolve(IMG_DIR, name));
      return new Response(file);
    }
    return new Response("Not Found", { status: 404 });
  },
});

console.log(`OCR benchmark preview listening on http://0.0.0.0:${server.port}`);
