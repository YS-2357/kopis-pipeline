import { normalizeLlmCredits } from "./normalize-credits";

export interface LlmCredits {
  ocr_creator: string;
  ocr_crew: string;
  ocr_cast: string;
  ocr_organizer: string;
  elapsedMs: number;
}

const DEFAULT_OLLAMA_URL = process.env.OLLAMA_URL ?? "http://localhost:11434";
export const DEFAULT_LLM_MODEL = process.env.OLLAMA_MODEL ?? "gemma4:e4b-it-q4_K_M";
const NUM_CTX = Number(process.env.OLLAMA_NUM_CTX ?? 8192);
const MAX_INPUT_CHARS = Number(process.env.OLLAMA_MAX_CHARS ?? 12000);
const TIMEOUT_MS = Number(process.env.OLLAMA_TIMEOUT_MS ?? 120000);

const SYSTEM_PROMPT = `너는 한국 공연(뮤지컬) 포스터·상세이미지 OCR 원문에서 인물 및 단체 크레딧만 정확히 추출하는 추출기다.

엄격한 규칙:
1. 반드시 입력된 OCR 원문에 실제로 등장하는 정보만 사용하라. 사전지식으로 추측하거나 보완하지 마라.
2. 각 항목은 "역할:이름" 형태로 쉼표(,)로 구분해 한 줄로 작성하라.
   - 예(creator): "극본:김선미, 작사:장우성, 작곡:임세영"
   - 예(crew): "총괄프로듀서:한승원, 연출:김은영, 음악감독:임세영, 음향감독:김주한"
   - 예(organizer): "주최:여주시, 주관:여주세종문화재단, 제작:HJ컬쳐, 후원:한국관광공사"
3. cast(출연진) 작성 규칙 — 매우 중요:
   - 배역 이름이 함께 쓰여 있으면 **반드시 "배역명:배우명" 순서**로 적어라 (절대 "배우명:배역명"으로 뒤집지 마라).
   - 예: "세종:정상윤, 세종:박유덕, 태종:남경주, 도치:김셔니, 프랑큰:장예성"
   - 배역 이름 없이 배우 이름만 나열된 경우에만 배우 이름만 쉼표로 나열하라.
   - 콘서트·갈라 포스터처럼 "출연" 라벨 없이 배우·가수 이름만 크게 적힌 경우에도 cast에 반드시 포함하라.
4. 줄거리, 관객 리뷰, 관람수칙, 할인/예매 안내, 변동 고지 문장("사정에 따라 변동될 수 있습니다" 등)은 절대 포함하지 마라.
5. 해당 카테고리의 정보가 OCR 원문에 전혀 없으면 정확히 "없음"이라고 적어라. 정보가 없는 개별 역할을 "연출:없음", "주관:없음"처럼 나열하지 말고 아예 생략하라. 배역이 없을 때 "홍길동:홍길동"처럼 이름을 반복하지 마라.

카테고리 구분 (엄격 준수):
- creator (창작자): 원작, 극본, 극작, 작가, 대본, 각색, 윤색, 작사, 작곡, 편곡 (연출은 여기 넣지 마라)
- crew (제작진): 연출, 총연출, 조연출, 총괄프로듀서, 프로듀서, 예술감독, 총감독, 음악감독, 안무, 무대디자인, 조명디자인, 음향디자인, 의상디자인, 분장디자인, 무대감독 등 스태프 (작가·작곡은 여기 넣지 마라)
- cast (출연진): 배역명:배우명 또는 배우명
- organizer (주최·주관·기획·제작): 주최, 주관, 기획, 제작, 후원 단체/회사명`;

const RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    creator: { type: "string" },
    crew: { type: "string" },
    cast: { type: "string" },
    organizer: { type: "string" },
  },
  required: ["creator", "crew", "cast", "organizer"],
};

function normalizeField(val: unknown): string {
  const s = String(val ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!s || /^(-|null|none|n\/a|해당없음|해당\s*없음|정보\s*없음)$/i.test(s)) {
    return "없음";
  }
  return s;
}

export async function extractCreditsWithOllama(
  ocrText: string,
  options?: { model?: string; ollamaUrl?: string },
): Promise<LlmCredits> {
  const t0 = performance.now();
  const trimmed = ocrText.trim();
  if (!trimmed) {
    return {
      ocr_creator: "없음",
      ocr_crew: "없음",
      ocr_cast: "없음",
      ocr_organizer: "없음",
      elapsedMs: 0,
    };
  }

  // Keep head + tail when unusually long so bottom credit blocks are never lost
  const input =
    trimmed.length <= MAX_INPUT_CHARS
      ? trimmed
      : `${trimmed.slice(0, Math.floor(MAX_INPUT_CHARS * 0.4))}\n...\n${trimmed.slice(-Math.floor(MAX_INPUT_CHARS * 0.6))}`;

  const model = options?.model ?? DEFAULT_LLM_MODEL;
  const baseUrl = options?.ollamaUrl ?? DEFAULT_OLLAMA_URL;

  const res = await fetch(`${baseUrl}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    body: JSON.stringify({
      model,
      stream: false,
      think: false,
      format: RESPONSE_SCHEMA,
      options: {
        temperature: 0,
        num_ctx: NUM_CTX,
      },
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: `OCR 원문:\n${input}` },
      ],
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Ollama HTTP ${res.status}: ${body.slice(0, 300)}`);
  }

  const json = (await res.json()) as { message?: { content?: string } };
  const content = json.message?.content ?? "";
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(content) as Record<string, unknown>;
  } catch (err) {
    throw new Error(`Ollama returned invalid JSON: ${content.slice(0, 300)} (${String(err)})`);
  }

  const normalized = normalizeLlmCredits({
    ocr_creator: normalizeField(parsed.creator),
    ocr_crew: normalizeField(parsed.crew),
    ocr_cast: normalizeField(parsed.cast),
    ocr_organizer: normalizeField(parsed.organizer),
  });

  return {
    ...normalized,
    elapsedMs: Math.round(performance.now() - t0),
  };
}
