import { describe, expect, it } from "vitest";
import {
  preserveSemanticallyUnchangedEntities,
  semanticChangeSummary,
  semanticFingerprint,
} from "../scripts/lib/semantic-fingerprint.mjs";

const input = {
  gameVersion: "4.9.0 LIVE.12344265",
  trades: [{ id: "trade-a", fetchedAt: "2026-08-01T00:00:00.000Z", requirements: [{ id: "item-a", quantity: 1 }] }],
  items: [{ id: "item-a", sourceUpdatedAt: "2026-08-01T00:00:00.000Z", imagePath: "/image.webp" }],
  localizationDictionary: { "item-a": { zh: "物品", en: "Item" } },
};

describe("semantic data change detection", () => {
  it("ignores only cosmetic shop prefixes when reusing a record, not changes to places, prices or other routes", () => {
    const item = (location: string, price = 56, type = "purchase") => ({
      id: "shop", acquisition: [{ type, location: "可购买地点：" + location, price }],
    });
    const before = item("商店终端 - 犍牛原、护甲店 - MIC-L1"), after = item("商店 犍牛原、护甲店 MIC-L1");
    expect(preserveSemanticallyUnchangedEntities([before], [after])[0]).toBe(before);
    expect(semanticChangeSummary({ items: [before] }, { items: [after] }).items.modified).toBe(0);
    const a = item("货运服务 · 列夫斯基、立方爆炸 18区 等 12 处");
    const b = item("立方爆炸 - 18区 、货运服务 - 列夫斯基 等 12 处");
    expect(preserveSemanticallyUnchangedEntities([a], [b])[0]).toBe(a);
    expect(semanticChangeSummary({ items: [a] }, { items: [item("立方爆炸 - 18区、货运服务 - 列夫斯基 等 13 处")] }).items.modified).toBe(1);
    expect(semanticFingerprint({ ...input, items: [before] })).not.toBe(semanticFingerprint({ ...input, items: [after] }));
    for (const real of [item("商店 犍牛原、护甲店 MIC-L2"), item("商店 犍牛原、护甲店 MIC-L1", 55),
      item("商店 犍牛原"), item("商店 犍牛原、护甲店 MIC-L1", 56, "mission")]) {
      expect(preserveSemanticallyUnchangedEntities([before], [real])[0]).toBe(real);
    }
  });
  it("ignores timestamps, array order, and secondary source version noise", () => {
    const reordered = {
      ...input,
      trades: [{ ...input.trades[0], fetchedAt: "2026-08-12T00:00:00.000Z" }],
      items: [{ ...input.items[0], sourceUpdatedAt: "2026-08-12T00:00:00.000Z", sourceGameVersion: "4.9.0-LIVE.999" }],
    };
    expect(semanticFingerprint(reordered)).toBe(semanticFingerprint(input));
  });

  it("detects real additions, modifications, removals, and LIVE changes", () => {
    const next = {
      gameVersion: "4.10.0 LIVE.12400000",
      trades: [{ id: "trade-a", requirements: [{ id: "item-a", quantity: 2 }] }, { id: "trade-b" }],
      items: [{ id: "item-b" }],
    };
    expect(semanticChangeSummary(
      { gameVersion: input.gameVersion, trades: input.trades, items: input.items },
      next,
    )).toEqual({
      versionChanged: true,
      trades: { added: 1, modified: 1, removed: 0 },
      items: { added: 1, modified: 0, removed: 1 },
    });
  });

  it("reuses stable entities when only volatile source metadata changes", () => {
    const stable = { id: "item-a", name: "Item", sourceUpdatedAt: "stable", sourceGameVersion: "4.9" };
    const changed = { id: "item-b", name: "Old", sourceUpdatedAt: "stable" };
    const next = preserveSemanticallyUnchangedEntities([stable, changed], [
      { ...stable, sourceUpdatedAt: "candidate", sourceGameVersion: "4.10" },
      { ...changed, name: "New", sourceUpdatedAt: "candidate" },
      { id: "item-c", name: "Added" },
    ]);
    expect(next[0]).toBe(stable);
    expect(next[1]).not.toBe(changed);
    expect(next[1].name).toBe("New");
    expect(next[2]).toEqual({ id: "item-c", name: "Added" });
  });
});
