import { XMLParser } from "fast-xml-parser";

const BASE_URL = "http://www.kopis.or.kr/openApi/restful";
const DEFAULT_MIN_INTERVAL_MS = 100; // 10 req/s: half of KOPIS 20 req/s per-IP hard limit

const xmlParser = new XMLParser({
  ignoreAttributes: true,
  parseTagValue: false,
  trimValues: true,
});

export interface KopisDetail {
  mt20id: string;
  prfnm: string;
  prfpdfrom: string;
  prfpdto: string;
  fcltynm: string;
  prfcast: string;
  prfcrew: string;
  prfruntime: string;
  prfage: string;
  entrpsnm: string;
  entrpsnmP: string;
  entrpsnmA: string;
  entrpsnmH: string;
  entrpsnmS: string;
  pcseguidance: string;
  poster: string;
  area: string;
  genrenm: string;
  openrun: string;
  prfstate: string;
  sty: string;
  dtguidance: string;
  musicallicense: string;
  musicalcreate: string;
  updatedate: string;
  styurls: string[];
}

export interface KopisListItem {
  mt20id: string;
  prfnm: string;
  prfpdfrom: string;
  prfpdto: string;
  fcltynm: string;
  poster: string;
  area: string;
  genrenm: string;
  openrun: string;
  prfstate: string;
}

export class KopisApiError extends Error {
  constructor(
    public readonly returncode: string,
    public readonly errmsg: string,
    public readonly endpoint: string,
  ) {
    super(`KOPIS error ${returncode} on ${endpoint}: ${errmsg}`);
    this.name = "KopisApiError";
  }
}

export class KopisClient {
  private readonly key: string;
  private readonly minIntervalMs: number;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private nextAt = 0;
  public callCount = 0;

  constructor(options?: {
    apiKey?: string;
    minIntervalMs?: number;
    timeoutMs?: number;
    maxRetries?: number;
  }) {
    const key = options?.apiKey ?? process.env.KOPIS_API_KEY;
    if (!key) throw new Error("KOPIS_API_KEY is not set in environment");
    this.key = key;
    this.minIntervalMs = options?.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS;
    this.timeoutMs = options?.timeoutMs ?? Number(process.env.KOPIS_TIMEOUT_MS ?? 15000);
    this.maxRetries = options?.maxRetries ?? Number(process.env.KOPIS_MAX_RETRIES ?? 2);
  }

  private async fetchXml(path: string, params: Record<string, string> = {}): Promise<string> {
    const url = new URL(`${BASE_URL}${path}`);
    url.search = new URLSearchParams({ service: this.key, ...params }).toString();

    let lastErr: Error | null = null;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      const at = Math.max(Date.now(), this.nextAt);
      this.nextAt = at + this.minIntervalMs;
      const waitMs = at - Date.now();
      if (waitMs > 0) await Bun.sleep(waitMs);

      this.callCount += 1;
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(this.timeoutMs) });
        if (res.ok) {
          const text = await res.text();
          if (text.includes("<dbs")) return text;
          lastErr = new Error(`KOPIS non-XML HTTP 200 on ${path}`);
        } else {
          lastErr = new Error(`KOPIS HTTP ${res.status} on ${path}`);
          // KOPIS intermittently returns transient HTTP 400 under sustained load
          if (res.status < 500 && res.status !== 429 && res.status !== 400) throw lastErr;
        }
      } catch (err) {
        if (
          err instanceof Error &&
          err.message.startsWith("KOPIS HTTP 4") &&
          !err.message.startsWith("KOPIS HTTP 400") &&
          !err.message.startsWith("KOPIS HTTP 429")
        ) {
          throw err;
        }
        lastErr = new Error(`KOPIS network failure on ${path}: ${String(err)}`);
      }
      if (attempt < this.maxRetries) await Bun.sleep(1000 * (attempt + 1));
    }
    throw lastErr ?? new Error(`KOPIS request failed on ${path}`);
  }

  private parseDbs(xml: string, endpoint: string): Record<string, unknown>[] {
    const parsed = xmlParser.parse(xml) as {
      dbs?: "" | { db?: Record<string, unknown> | Record<string, unknown>[] };
    };
    if (!parsed.dbs || typeof parsed.dbs === "string") return [];
    const rawDb = parsed.dbs.db;
    if (!rawDb) return [];
    const items = Array.isArray(rawDb) ? rawDb : [rawDb];

    const first = items[0];
    if (first && typeof first.returncode === "string" && first.returncode.length > 0) {
      throw new KopisApiError(
        first.returncode,
        String(first.errmsg ?? "unknown error"),
        endpoint,
      );
    }
    return items;
  }

  async getDetail(mt20id: string): Promise<KopisDetail | null> {
    const endpoint = `/pblprfr/${mt20id}`;
    const xml = await this.fetchXml(endpoint);
    let items: Record<string, unknown>[];
    try {
      items = this.parseDbs(xml, endpoint);
    } catch (err) {
      if (err instanceof KopisApiError && err.returncode === "04") return null;
      throw err;
    }
    const db = items[0];
    if (!db) return null;

    const rawStyurls = (db.styurls as { styurl?: string | string[] } | undefined)?.styurl;
    const styurls = Array.isArray(rawStyurls)
      ? rawStyurls.filter(Boolean)
      : rawStyurls
        ? [rawStyurls]
        : [];

    return {
      mt20id: String(db.mt20id ?? ""),
      prfnm: String(db.prfnm ?? ""),
      prfpdfrom: String(db.prfpdfrom ?? ""),
      prfpdto: String(db.prfpdto ?? ""),
      fcltynm: String(db.fcltynm ?? ""),
      prfcast: String(db.prfcast ?? ""),
      prfcrew: String(db.prfcrew ?? ""),
      prfruntime: String(db.prfruntime ?? ""),
      prfage: String(db.prfage ?? ""),
      entrpsnm: String(db.entrpsnm ?? ""),
      entrpsnmP: String(db.entrpsnmP ?? ""),
      entrpsnmA: String(db.entrpsnmA ?? ""),
      entrpsnmH: String(db.entrpsnmH ?? ""),
      entrpsnmS: String(db.entrpsnmS ?? ""),
      pcseguidance: String(db.pcseguidance ?? ""),
      poster: String(db.poster ?? ""),
      area: String(db.area ?? ""),
      genrenm: String(db.genrenm ?? ""),
      openrun: String(db.openrun ?? ""),
      prfstate: String(db.prfstate ?? ""),
      sty: String(db.sty ?? ""),
      dtguidance: String(db.dtguidance ?? ""),
      musicallicense: String(db.musicallicense ?? ""),
      musicalcreate: String(db.musicalcreate ?? ""),
      updatedate: String(db.updatedate ?? ""),
      styurls,
    };
  }

  async listPerformances(params: {
    stdate: string;
    eddate: string;
    shcate?: string;
    afterdate?: string;
    rowsPerPage?: number;
    maxPages?: number;
  }): Promise<KopisListItem[]> {
    const rows = params.rowsPerPage ?? 100;
    const maxPages = params.maxPages ?? 200;
    const results: KopisListItem[] = [];

    for (let cpage = 1; cpage <= maxPages; cpage++) {
      const query: Record<string, string> = {
        stdate: params.stdate,
        eddate: params.eddate,
        cpage: String(cpage),
        rows: String(rows),
      };
      if (params.shcate) query.shcate = params.shcate;
      if (params.afterdate) query.afterdate = params.afterdate;

      const xml = await this.fetchXml("/pblprfr", query);
      const items = this.parseDbs(xml, "/pblprfr");
      for (const db of items) {
        results.push({
          mt20id: String(db.mt20id ?? ""),
          prfnm: String(db.prfnm ?? ""),
          prfpdfrom: String(db.prfpdfrom ?? ""),
          prfpdto: String(db.prfpdto ?? ""),
          fcltynm: String(db.fcltynm ?? ""),
          poster: String(db.poster ?? ""),
          area: String(db.area ?? ""),
          genrenm: String(db.genrenm ?? ""),
          openrun: String(db.openrun ?? ""),
          prfstate: String(db.prfstate ?? ""),
        });
      }
      if (items.length < rows) break;
    }
    return results;
  }
}
