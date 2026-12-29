import { describe, expect, test } from "bun:test";
import { parseActorSearchPayload } from "./actor-search";

const ids = new Set(["PF1", "PF2", "PF3"]);
const person = (work_ids: string[], source_urls: string[], name_en = "Hong Gildong") => ({
  description: "배우",
  name_en,
  work_ids,
  source_urls,
});

describe("parseActorSearchPayload", () => {
  test("keeps a multiple verdict when each person has a source and separate works", () => {
    const r = parseActorSearchPayload(
      { verdict: "multiple", persons: [person(["PF1"], ["https://a.example/1"]), person(["PF2"], ["https://b.example/2"])] },
      ids,
    );
    expect(r.verdict).toBe("multiple");
    expect(r.persons).toHaveLength(2);
  });

  test("downgrades verdicts without evidence to unknown", () => {
    const noUrl = parseActorSearchPayload({ verdict: "single", persons: [person(["PF1", "PF2"], ["not-a-url"])] }, ids);
    expect(noUrl.verdict).toBe("unknown");
    expect(noUrl.persons[0]!.name_en).toBe("");

    const overlap = parseActorSearchPayload(
      { verdict: "multiple", persons: [person(["PF1"], ["https://a.example"]), person(["PF1"], ["https://b.example"])] },
      ids,
    );
    expect(overlap.verdict).toBe("unknown");

    const oneWork = parseActorSearchPayload({ verdict: "single", persons: [person(["PF1"], ["https://a.example"])] }, ids);
    expect(oneWork.verdict).toBe("unknown");
  });

  test("drops work ids that were not in the request and rejects malformed payloads", () => {
    const r = parseActorSearchPayload({ verdict: "single", persons: [person(["PF1", "PF2", "PF9"], ["https://a.example"])] }, ids);
    expect(r).toMatchObject({ verdict: "single", persons: [{ work_ids: ["PF1", "PF2"] }] });
    expect(() => parseActorSearchPayload({ verdict: "maybe", persons: [] }, ids)).toThrow();
    expect(() => parseActorSearchPayload(null, ids)).toThrow();
  });
});
