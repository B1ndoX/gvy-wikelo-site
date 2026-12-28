import { describe, expect, it, vi } from "vitest";
import type { ItemRecord, Trade, TradeEntry } from "../src/types";
import { blueprintLinks, detectSupplementRegressions, pendingRecipes } from "../scripts/lib/content-policy.mjs";
import { semanticFingerprint } from "../scripts/lib/semantic-fingerprint.mjs";
import { reviewSupplements, supplementQueue } from "../scripts/lib/supplement-review.mjs";
import { assertStableDataset, buildStableVersionDataset } from "../scripts/lib/version-datasets.mjs";

const gameVersion = "5.1.0 LIVE.42", apiVersion = "5.1.0-LIVE.42", older = "5.1.0-LIVE.41";
const now = Date.parse("2026-12-28T01:00:00Z"), day = 86_400_000;
const name = (en: string) => ({ en, zh: "材料", localizationSource: "official_global_ini" });
const unlock = (id: string) => ({ title: id, sourceUrl: "https://api.star-citizen.wiki/missions/" + id });
const first = "carryable_2h_cy_collectormaterial_001", second = "carryable_2h_sq_collectormaterial_002";

function material(id = first, mission = "aaa"): ItemRecord {
  const sourceUrl = "https://api.star-citizen.wiki/blueprints/" + id;
  return {
    id, name: name(id), category: "item", sourceGameVersion: apiVersion, sourceUrl, sourceUpdatedAt: null,
    descriptionZh: "已核实的描述", imagePath: "/images/original.webp", imageKind: "ai_redraw", imageSourceUrl: sourceUrl,
    requiredBy: [{ tradeId: mission, tradeName: name(mission), quantity: 1, unit: "x" }], rewardedBy: [],
    isCraftable: true, isLootable: false,
    acquisition: [{ type: "craft", label: "制作", location: null, price: null, currency: null, sourceUrl, sourceUpdatedAt: null }],
    crafting: { sourceUrl, gameVersion: apiVersion, craftTimeSeconds: 10, unlocks: [unlock(mission)],
      ingredients: [{ id: "ore", name: name("Ore"), quantity: 2, unit: "SCU", sourceUrl }] },
  };
}

// Two trades still exist after a patch but now grant different blueprint pools.
function snapshot(a = material(), b = material(second, "bbb")) {
  const generatedAt = new Date(now - day).toISOString();
  const items = [a, b];
  const trades: Trade[] = [a, b].map((item, index) => {
    const { tradeId: id, tradeName: title } = item.requiredBy[0];
    const pool = "bp_reward_collectormaterial_00" + (index + 1);
    const cost: TradeEntry = { id: item.id, name: item.name, quantity: 1, unit: "x", category: "item", isBlueprint: false, isGameBound: false };
    const reward = { ...cost, id: pool, name: name(pool), category: "blueprint", isBlueprint: true, isGameBound: true };
    items.push({ ...reward, requiredBy: [], rewardedBy: item.requiredBy, sourceGameVersion: null, sourceUrl: null,
      sourceUpdatedAt: null, imagePath: null, imageSourceUrl: null, imageKind: "none", descriptionZh: null,
      isLootable: false, isCraftable: false, acquisition: [], crafting: null });
    return { id, name: title, debugName: id, category: "gear", gameVersion, status: "active", minReputation: null,
      reputationGain: 1, station: { zh: null, en: null, status: "missing" }, requirements: [cost], rewards: [reward],
      hasBlueprint: true, sourceUrls: ["https://dumpers-repo.com/wikelo/"], sourceUpdatedAt: null,
      fetchedAt: generatedAt, validationStatus: "verified", conflicts: [] };
  });
  const entries = Object.fromEntries(items.map(i => [i.id, i.name]));
  const tradeDocument = { gameVersion, generatedAt, trades, sourceStatus: [] };
  const pendingCraftingIds = pendingRecipes(trades, items, gameVersion);
  const sourceFingerprint = semanticFingerprint({ gameVersion, trades, items, localizationDictionary: entries, pendingCraftingIds });
  return {
    tradeDocument, itemDocument: { generatedAt, items }, localization: { entries, sourceVersion: { matchedLiveVersion: gameVersion } },
    metadata: { generatedAt, gameVersion, availableVersions: [gameVersion], totalItems: items.length, totalTrades: trades.length,
      sourceFingerprint, pendingCraftingIds },
    versionedData: { generatedAt, datasets: [buildStableVersionDataset({ gameVersion, generatedAt, items, persistedTradeDocument: tradeDocument })] },
  };
}

type Baseline = ReturnType<typeof snapshot>;
const queue = (base: Baseline, state: object = {}, at = now) => supplementQueue({
  items: base.itemDocument.items, trades: base.tradeDocument.trades, metadata: base.metadata, state, now: at,
});
function review(baseline: Baseline, rows: ItemRecord[], verified = false) {
  const batch = queue(baseline).batch.filter(({ id }: { id: string }) => rows.some(row => row.id === id));
  return reviewSupplements({ baseline, batch, attempts: {}, now,
    enrich: async ({ onlyIds, verifiedUnlocks }: { onlyIds: Set<string>; verifiedUnlocks: Set<string> }) => {
      expect(onlyIds).toEqual(new Set(rows.map(row => row.id)));
      if (verified) for (const row of rows) verifiedUnlocks.add(row.id);
      return rows;
    },
  });
}

describe("bounded LIVE supplement review", () => {
  it("defers unstarted supplements without cooling them down or skipping late links", async () => {
    const baseline = snapshot(), enrich = vi.fn(), checkLinks = vi.fn();
    const result = await reviewSupplements({ baseline, ...queue(baseline), now, enrich, checkLinks, budget: AbortSignal.abort() });
    expect(enrich).not.toHaveBeenCalled();
    expect(checkLinks).toHaveBeenCalledTimes(1);
    expect(result.state).toEqual({});
    expect(result.documents).toBeUndefined();
    expect(queue(baseline, result.state).batch).toEqual(queue(baseline).batch);
  });
  it("checks late links even without a Wiki batch and never churns item timestamps", async () => {
    const baseline = snapshot();
    const id = "10000000-1111-4111-8111-000000000001";
    const checkLinks = vi.fn(async () => ({
      gameVersion, items: { [first]: { missions: [id] } }, missions: { [id]: { title: "任务" } },
    }));
    const args = { batch: [], attempts: {}, now, checkLinks, enrich: vi.fn() };
    const { documents } = await reviewSupplements({ baseline, ...args });
    expect(documents.itemDocument).toBe(baseline.itemDocument);
    expect(documents.versionedData).toBe(baseline.versionedData);
    const updated = { ...baseline, ...documents };
    assertStableDataset(updated);
    expect((await reviewSupplements({ baseline: updated, ...args })).documents).toBeUndefined();
    expect(checkLinks).toHaveBeenCalledTimes(2);
    expect(args.enrich).not.toHaveBeenCalled();
  });

  it("repairs pending records in the stable documents and snapshot without importing images, names or trade links", async () => {
    const stale = material();
    stale.sourceGameVersion = stale.crafting!.gameVersion = older;
    const missing = material(second, "bbb");
    missing.crafting = null;
    missing.sourceGameVersion = null;
    missing.acquisition = [];
    const base = snapshot(stale, missing);
    expect(base.metadata.pendingCraftingIds).toEqual([first, second]);
    const before = JSON.stringify(base);
    const replacement = { ...material(), imagePath: "/wrong", imageKind: "none" as const, imageSourceUrl: null,
      category: "armor", name: name("wrong"), requiredBy: [], rewardedBy: stale.requiredBy };
    const { documents, outcomes } = await review(base, [replacement, material(second, "bbb")]);
    expect(outcomes).toHaveLength(2);
    expect(documents.itemDocument.items[0]).toEqual(material());
    expect(documents.itemDocument.items[1]).toEqual(material(second, "bbb"));
    expect(documents.metadata.pendingCraftingIds).toEqual([]);
    expect(documents.metadata.sourceFingerprint).not.toBe(base.metadata.sourceFingerprint);
    expect(documents.versionedData.datasets[0].trades).toEqual(base.tradeDocument.trades);
    expect(Object.keys(documents).sort()).toEqual(["itemDocument", "metadata", "versionedData"]);
    expect(JSON.stringify(base)).toBe(before);
    assertStableDataset({ ...base, ...documents });
  });

  it.each([older, "5.1.0-LIVE.43", "5.1.0-PTU.42", "5.1.0-EPTU.42"])("rejects %s on either the item or recipe", async version => {
    for (const where of ["item", "recipe"]) {
      const row = material();
      row.crafting!.ingredients[0].quantity++;
      if (where === "item") row.sourceGameVersion = version;
      else row.crafting!.gameVersion = version;
      const result = await review(snapshot(), [row]);
      expect(result.outcomes).toEqual([{ id: first, status: "pending" }]);
      expect(result.documents).toBeUndefined();
    }
  });

  it("does not confuse an existing mission with the right blueprint pool and allows unrelated external missions", async () => {
    const swapped = material();
    swapped.crafting!.unlocks = [unlock("bbb")];
    const base = snapshot(swapped);
    expect(base.metadata.pendingCraftingIds).toEqual([first]);
    expect(blueprintLinks(base.tradeDocument.trades)(swapped).matches).toBe(false);
    const result = await review(base, [swapped, material(second, "bbb")]);
    expect(result.documents).toBeUndefined();
    expect(result.outcomes).toContainEqual({ id: first, status: "pending" });
    const fixed = material();
    fixed.crafting!.unlocks.push(unlock("fff"));
    const repaired = await review(base, [fixed]);
    expect(repaired.documents.metadata.pendingCraftingIds).toEqual([]);
  });

  it("rejects an API-only switch between two valid tasks without blocking a real primary change", () => {
    const { metadata, itemDocument, tradeDocument: { trades } } = snapshot();
    const previousItems = itemDocument.items;
    const items = structuredClone(previousItems);
    items[0].crafting!.unlocks = [unlock("bbb")];
    const check = () => detectSupplementRegressions({ previousMetadata: metadata, previousItems, items, trades });
    expect(check()).toContain("Verified blueprint link lost: " + first);
    [trades[0].rewards, trades[1].rewards] = [trades[1].rewards, trades[0].rewards];
    expect(check()).toEqual([]);
  });

  it("keeps verified data on regressions while accepting an independent same-LIVE quantity update only once", async () => {
    const base = snapshot();
    const lost = { ...material(second, "bbb"), descriptionZh: null };
    const changed = material();
    changed.crafting!.ingredients[0].quantity = 0.75;
    const { documents, outcomes } = await review(base, [changed, lost]);
    expect(outcomes).toContainEqual({ id: second, status: "retained", regressions: ["Chinese description lost: " + second] });
    expect(documents.itemDocument.items[1]).toEqual(base.itemDocument.items[1]);
    expect(documents.itemDocument.items[0]).toEqual(changed);
    const next = { ...base, ...documents };
    assertStableDataset(next);
    const noise = structuredClone(changed);
    noise.sourceUpdatedAt = new Date(now + day).toISOString();
    noise.acquisition[0].sourceUpdatedAt = noise.sourceUpdatedAt;
    const retry = await review(next, [noise]);
    expect(retry.outcomes).toEqual([{ id: first, status: "unchanged" }]);
    expect(retry.documents).toBeUndefined();
  });

  it("only permits fewer unlocks on a verified newer LIVE with the correct mission", async () => {
    for (const version of [older, apiVersion]) {
      const prior = material();
      prior.sourceGameVersion = prior.crafting!.gameVersion = version;
      prior.crafting!.unlocks.push(unlock("fff"));
      const base = snapshot(prior);
      expect((await review(base, [material()])).documents).toBeUndefined();
      const verified = await review(base, [material()], true);
      expect(verified.outcomes[0].status).toBe(version === older ? "updated" : "retained");
    }
  });

  it("does not mistake a reused timestamp for permission to drop confirmed unlocks", async () => {
    const prior = material();
    prior.sourceGameVersion = prior.crafting!.gameVersion = older;
    prior.crafting!.unlocks.push(unlock("fff"));
    const base = snapshot(prior);
    base.metadata.pendingCraftingIds = [];
    base.metadata.sourceFingerprint = semanticFingerprint({ gameVersion, trades: base.tradeDocument.trades,
      items: base.itemDocument.items, localizationDictionary: base.localization.entries });
    const result = await review(base, [material()], true);
    expect(result.documents).toBeUndefined();
    expect(result.outcomes[0]).toMatchObject({ status: "retained", regressions: ["Crafting details lost: " + first] });
  });

  it("retains the last complete record if a route, its source, or its ingredients disappear", async () => {
    const missingSource = material(), missingIngredients = material();
    missingSource.acquisition[0].sourceUrl = null;
    missingIngredients.crafting!.ingredients = [];
    for (const row of [missingSource, missingIngredients, { ...material(), acquisition: [] }]) {
      const result = await review(snapshot(), [row], true);
      expect(result.documents).toBeUndefined();
      expect(["pending", "retained"]).toContain(result.outcomes[0].status);
    }
  });

  it("only commits version-only evidence when it clears a pending flag", async () => {
    const stale = material();
    stale.sourceGameVersion = stale.crafting!.gameVersion = older;
    const base = snapshot(stale);
    const result = await review(base, [material()]);
    expect(result.documents.metadata.sourceFingerprint).not.toBe(base.metadata.sourceFingerprint);
    expect(result.documents.metadata.pendingCraftingIds).toEqual([]);
    const next = { ...base, ...result.documents };
    assertStableDataset(next);
    expect((await review(next, [material()])).documents).toBeUndefined();
  });

  it("keeps an unresolved item pending while a peer is repaired, even after losing the retry cache", async () => {
    const stale = material(), missing = material(second, "bbb");
    stale.crafting!.unlocks = [unlock("bbb")];
    missing.crafting = null;
    const base = snapshot(stale, missing);
    const result = await review(base, [material(), missing]);
    const restored = { ...base, ...result.documents };
    assertStableDataset(restored);
    expect(restored.metadata.pendingCraftingIds).toEqual([second]);
    expect(queue(restored, result.state, now + day - 1).batch).toEqual([]);
    expect(queue(restored, result.state, now + day).batch).toMatchObject([{ id: second }]);
    expect(queue(restored, result.state, now + 7 * day).batch).toMatchObject([{ id: second }, { id: first }]);
    expect(queue(restored).batch).toMatchObject([{ id: second }, { id: first }]);
  });

  it("rejects damaged pending metadata before requesting records and refuses missing results", async () => {
    const base = snapshot(), enrich = vi.fn(async () => []);
    const request = { baseline: base, ...queue(base), now, enrich };
    await expect(reviewSupplements(request)).rejects.toThrow(/Missing supplement identity/);
    base.metadata.pendingCraftingIds = [first];
    await expect(reviewSupplements(request)).rejects.toThrow(/fingerprint mismatch/);
    expect(enrich).toHaveBeenCalledTimes(1);
  });
});

describe("supplement cooldown and fair rotation", () => {
  type Entry = { key: string; id: string };

  it("rotates through reward-only items even when the Actions cache is always absent", () => {
    const items = Array.from({ length: 29 }, (_, i) => ({ ...material("reward-" + i),
      requiredBy: [], isCraftable: false, crafting: null }));
    const { metadata } = snapshot();
    const seen = new Set<string>();
    for (let i = 0; i < 3; i++) {
      const { batch } = supplementQueue({ items, metadata, state: {}, now: now + i * day / 4 });
      expect(batch).toHaveLength(12);
      for (const row of batch) seen.add(row.id);
    }
    expect(seen.size).toBe(items.length);
  });

  it("ignores invalid clocks and invalidates cached reviews after a LIVE or identity change", () => {
    const base = snapshot();
    const [a, b] = queue(base).batch;
    const state = { [a.key]: now, [b.key]: now, obsolete: now };
    expect(queue(base, state)).toEqual({ attempts: { [a.key]: now, [b.key]: now }, batch: [] });
    expect(queue(base, { [a.key]: now + day, [b.key]: "corrupt" }).batch).toHaveLength(2);
    const options = { items: base.itemDocument.items, trades: base.tradeDocument.trades, state, now };
    const metadata = { ...base.metadata, gameVersion: "5.1.0 LIVE.43" };
    expect(supplementQueue({ ...options, metadata }).batch).toHaveLength(2);
    const items = options.items.map(i => i.id === first ? { ...i, name: name("renamed") } : i);
    expect(supplementQueue({ ...options, items, metadata: base.metadata }).batch).toMatchObject([{ id: first }]);
  });

  it("prioritizes conflicting tasks, caps batches and leaves slots for routine reviews during outages", () => {
    const swapped = material();
    swapped.crafting!.unlocks = [unlock("bbb")];
    const { tradeDocument: { trades }, metadata, itemDocument } = snapshot(swapped);
    const urgent = Array.from({ length: 17 }, (_, n) => ({ ...material("absent-" + n), sourceGameVersion: null, crafting: null }));
    const regular = Array.from({ length: 9 }, (_, n) => ({ ...material("regular-" + n), isCraftable: false, crafting: null }));
    const items = [...urgent, ...regular, ...itemDocument.items];
    const state: Record<string, number> = {};
    const seen = new Set<string>();
    for (let round = 0; round < 3; round++) {
      const at = now + day * round;
      const batch: Entry[] = supplementQueue({ items, metadata, trades, state, now: at }).batch;
      if (!round) {
        expect(batch[0].id).toBe(first);
        expect(batch).toHaveLength(12);
        expect(batch.filter(({ id }) => id === second || id.startsWith("regular-"))).toHaveLength(4);
      }
      for (const { key, id } of batch) {
        state[key] = at;
        seen.add(id);
      }
    }
    expect(seen).toEqual(new Set([first, second, ...urgent.map(i => i.id), ...regular.map(i => i.id)]));
  });
});
