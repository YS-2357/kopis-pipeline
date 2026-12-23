import { describe, expect, test } from "bun:test";
import { parseVlmProviders, runVlmWorkStealingQueue, VLM_PROVIDER_SPECS } from "./vlm-providers";

describe("vlm-providers", () => {
  test("parses supported providers including agy sonnet and deduplicates", () => {
    expect(parseVlmProviders("luna, helium, sonnet, luna")).toEqual(["luna", "helium", "sonnet"]);
    expect(VLM_PROVIDER_SPECS.sonnet).toEqual({ cli: "agy", model: "claude-sonnet-5-5-low" });
    expect(() => parseVlmProviders("unknown")).toThrow();
  });

  test("retries tail item on another provider when slow worker fails after queue drains", async () => {
    const processed: string[] = [];
    const summary = await runVlmWorkStealingQueue({
      items: ["PF1", "PF2"],
      providers: ["luna", "helium"],
      perProvider: 1,
      pollSleepMs: 10,
      processItem: async (item, provider) => {
        if (item === "PF2" && provider === "helium") {
          await Bun.sleep(40);
          throw new Error("simulated tail timeout");
        }
        await Bun.sleep(5);
        processed.push(`${item}:${provider}`);
      },
    });

    expect(summary.completed).toBe(2);
    expect(summary.permanentFailed).toBe(0);
    expect(processed.length).toBe(2);
    expect(processed.some((p) => p.startsWith("PF2:luna"))).toBe(true);
  });
});
