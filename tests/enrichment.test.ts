import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempDisposableSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fetchJson, sha256 } from "../scripts/lib/http.mjs";
import {
  verifiedRecord,
  apiLookupCandidates,
  baseItemLookupCandidates,
  baseVehicleLookupCandidates,
  buildItemIndex,
  stableLocationSummary,
  stableMediaUrl,
} from "../scripts/lib/enrich.mjs";
import { detectSupplementRegressions } from "../scripts/lib/content-policy.mjs";

afterEach(() => vi.unstubAllGlobals());

describe("Wiki blueprint requirement groups", () => {
  const gameVersion = "5.0.0-LIVE.13486822", id = "sample";
  const uuid = "b4b94507-305b-4884-81dd-e3813b24c5e7";
  const link = "https://api.star-citizen.wiki/api/blueprints/" + uuid;
  const slot = (key: string, ...children: object[]) => ({ key, required_count: 1, children });
  const ingredients = [
    { name: "Carinite (Pure)", item_uuid: "carinite", quantity: 1 },
    { name: "Elespo", resource_type_uuid: "elespo", quantity_scu: 4 },
    { name: "Valakkar Fang (Apex)", item_uuid: "fang", quantity: 4 },
  ];
  const substrate = { uuid: "carinite", quantity: 1, min_quality: 0 };
  const elespo = { uuid: "elespo", quantity_scu: 4, min_quality: 0 };
  const fang = { uuid: "fang", quantity: 4, min_quality: 0 };
  const groups = [slot("SUBSTRATE", substrate), slot("LATTICE", elespo, fang)];
  const run = async (change: object = {}, previousItems: object[] = []) => {
    const blueprint = { uuid, output_item_uuid: id, game_version: gameVersion, ingredients, ingredient_count: 3,
      requirement_groups: groups, unlocking_missions: [], unlocking_missions_count: 0, ...change };
    vi.stubGlobal("fetch", async (url: string) => Response.json({ data: url.startsWith(link) ? blueprint
      : { uuid: id, class_name: id, version: gameVersion, is_craftable: true, blueprint: [{ uuid, link }] } }));
    const trades = [{ gameVersion, id: "trade", requirements: [{ id, name: { en: "Sample" }, quantity: 1, unit: "x" }], rewards: [] }];
    return (await buildItemIndex({ trades, previousItems, localization: { entries: new Map() }, wikiImages: { items: [] } }))[0].crafting;
  };

  it("keeps #188 alternatives separate from required materials and stable across group and slot order", async () => {
    const result = await run();
    expect(result.blueprintId).toBe(uuid);
    expect(result.ingredients).toMatchObject([
      { id: "carinite", quantity: 1, unit: "x" },
      { id: "elespo", quantity: 4, unit: "SCU", choiceGroup: "LATTICE" },
      { id: "fang", quantity: 4, unit: "x", choiceGroup: "LATTICE" },
    ]);
    expect(result.ingredients[0]).not.toHaveProperty("choiceGroup");
    for (const row of result.ingredients) expect(row).not.toHaveProperty("minQuality");
    expect(await run({ requirement_groups: [slot("LATTICE", fang, elespo), groups[0]] })).toEqual(result);
    expect(await run({ requirement_groups: undefined }, [{ id, crafting: result }])).toBeNull();
  });

  it.each([600, 700])("associates quality %i by ingredient UUID, not by quantity or position", async min_quality => {
    const result = await run({ ingredients: [ingredients[2], ingredients[1]], ingredient_count: 2,
      requirement_groups: [slot("LATTICE", { ...elespo, min_quality }), slot("COATING", fang)] });
    expect(result.ingredients[0]).not.toHaveProperty("minQuality");
    expect(result.ingredients[1]).toMatchObject({ minQuality: min_quality });
    expect(result.ingredients[1]).not.toHaveProperty("choiceGroup");
    const missing = slot("LATTICE", { ...elespo, min_quality: undefined });
    expect(await run({ ingredients: [ingredients[2], ingredients[1]], ingredient_count: 2,
      requirement_groups: [missing, slot("COATING", fang)] }, [{ id, crafting: result }])).toBeNull();
  });

  it("sums repeated required iron slots by UUID, without duplicating their merged summary", async () => {
    const frame = { uuid: "iron", quantity_scu: 0.04 };
    const alloy = { uuid: "alloy", quantity_scu: 0.02 };
    const rifle = { ingredients: [
      { resource_type_uuid: "iron", name: "Iron", quantity_scu: 0.06 },
      { resource_type_uuid: "alloy", name: "Hephaestanite", quantity_scu: 0.02 },
    ], requirement_groups: [slot("FRAME", frame), slot("STOCK", alloy), slot("BARREL", { ...frame, quantity_scu: 0.02 })] };
    const result = await run(rifle);
    expect(result.ingredients).toMatchObject([{ id: "iron", quantity: 0.06 }, { id: "alloy", quantity: 0.02 }]);
    rifle.ingredients[0].quantity_scu = 0.04;
    expect(await run(rifle)).toBeNull();
  });

  it("rejects identity, count, quantity, unit, quality and alternative mismatches", async () => {
    for (const change of [
      { uuid: "wrong" }, { ingredient_count: 2 }, { requirement_groups: [] }, { ingredients: ingredients.slice(1) },
      { requirement_groups: [groups[0], slot("LATTICE", elespo, { ...fang, uuid: "wrong" })] },
      { requirement_groups: [groups[0], slot("LATTICE", elespo, { ...fang, quantity: 3 })] },
      { requirement_groups: [groups[0], slot("LATTICE", elespo, { uuid: "fang", quantity_scu: 4 })] },
      { requirement_groups: [groups[0], slot("LATTICE", elespo, { ...fang, min_quality: -1 })] },
      { requirement_groups: [groups[0], { ...groups[1], required_count: 0 }] },
    ]) expect(await run(change)).toBeNull();
  });
});

describe("item enrichment lookup fallbacks", () => {
  it("rejects partial, mixed-version or wrong-output blueprints; only verified newer LIVE can retire unlocks", async () => {
    const gameVersion = "5.0.0 LIVE.2", id = "sample", name = { en: "Sample" };
    const link = "https://api.star-citizen.wiki/api/blueprints/blueprint";
    const trades = [{ gameVersion, name, id: "trade", requirements: [{ id, name, quantity: 1, unit: "x" }], rewards: [] }];
    const ingredient = { item_uuid: "mat", name: "Material", quantity: 10 };
    const base = { uuid: "blueprint", output_item_uuid: id, output_class: id, game_version: gameVersion,
      web_url: link, ingredients: [ingredient], unlocking_missions_count: 0, unlocking_missions: [] };
    const check = async (change: object) => {
      vi.stubGlobal("fetch", async (url: string) => Response.json({ data: url.startsWith(link) ? { ...base, ...change }
        : { uuid: id, class_name: id, version: gameVersion, is_craftable: true, blueprint: [{ uuid: "blueprint", link }] } }));
      const verifiedUnlocks = new Set();
      const items = await buildItemIndex({ trades, localization: { entries: new Map() }, wikiImages: { items: [] }, verifiedUnlocks });
      return { items, verifiedUnlocks };
    };
    for (const change of [{ game_version: "5.0.0-LIVE.1" }, { game_version: "5.0.0-PTU.2" },
      { output_class: "wrong" }, { output_item_uuid: "wrong" }, { unlocking_missions: undefined },
      { unlocking_missions_count: 1 }, { ingredients: [{ ...ingredient, quantity_scu: 2 }] }]) {
      const result = await check(change);
      expect(result.items[0].crafting).toBeNull();
      expect(result.verifiedUnlocks.size).toBe(0);
    }
    const result = await check({});
    expect(result.items[0].crafting).not.toHaveProperty("blueprintId");
    expect(result.items[0].crafting.ingredients[0]).not.toHaveProperty("minQuality");
    expect(result.items[0].crafting.ingredients[0]).not.toHaveProperty("choiceGroup");
    const before = (version: string) => [{ ...result.items[0], crafting: { ...result.items[0].crafting,
      gameVersion: version, unlocks: [{ title: "Old" }] } }];
    expect(detectSupplementRegressions({ trades, previousItems: before("5.0.0 LIVE.1"), ...result })).toEqual([]);
    expect(detectSupplementRegressions({ trades, previousItems: before(gameVersion), ...result })).toContain("Crafting details lost: sample");
    expect(detectSupplementRegressions({ trades, previousItems: before(""), ...result })).toContain("Crafting details lost: sample");
    const stale = { ...result.items[0], sourceGameVersion: "5.0.0 LIVE.1",
      crafting: { ...result.items[0].crafting, gameVersion: "5.0.0 LIVE.1" } };
    const input = { trades, previousItems: [stale], items: [stale] };
    expect(detectSupplementRegressions({ ...input, previousItems: result.items })).toContain("Supplement LIVE regressed: sample");
    expect(detectSupplementRegressions({ ...input, previousMetadata: { gameVersion, pendingCraftingIds: [] } }))
      .toContain("Supplement LIVE regressed: sample");
    expect(detectSupplementRegressions({ ...input, previousMetadata: { gameVersion, pendingCraftingIds: [id] } })).toEqual([]);
  });
  it("reads exact blueprint quantities and units from the current API, including changes to a prior recipe", async () => {
    const live = "5.0.0 LIVE.1", id = "test_material", name = { en: "Test Material" };
    const ingredients = [
      { name: "Titanium", quantity_scu: "2" },
      { name: "Riccite", quantity_scu: 2 },
      { name: "Yormandi Eye", quantity: 4 },
    ];
    const link = "https://api.star-citizen.wiki/api/blueprints/fixture";
    vi.stubGlobal("fetch", async (url: string) => Response.json({ data: url.startsWith(link) ? {
      uuid: "fixture", output_item_uuid: id, game_version: live,
      ingredients: ingredients.map(i => ({ ...i, item_uuid: i.name })),
      unlocking_missions: [], unlocking_missions_count: 0,
    } : { uuid: id, class_name: id, name: name.en, version: live, is_craftable: true, blueprint: [{ uuid: "fixture", link }] } }));
    const run = async () => (await buildItemIndex({
      trades: [{ gameVersion: live, id: "trade", name, requirements: [{ id, name, quantity: 1, unit: "x" }], rewards: [] }],
      localization: { entries: new Map() }, wikiImages: { items: [] },
    }))[0].crafting;
    expect((await run()).ingredients).toMatchObject([
      { name: { en: "Titanium" }, quantity: 2, unit: "SCU" },
      { name: { en: "Riccite" }, quantity: 2, unit: "SCU" },
      { name: { en: "Yormandi Eye" }, quantity: 4, unit: "x" },
    ]);
    ingredients[0].quantity_scu = "0.75";
    expect((await run()).ingredients[0]).toMatchObject({ quantity: 0.75, unit: "SCU" });
    ingredients[0].quantity_scu = "";
    expect(await run()).toBeNull();
  });
  it("recovers a malformed cached API body and never caches a 200 error page over a good response", async () => {
    using temp = mkdtempDisposableSync(join(tmpdir(), "wikelo-json-"));
    const url = "https://example.org/item", cacheDir = temp.path;
    const file = join(cacheDir, sha256(url) + ".txt");
    writeFileSync(file, "<html>error</html>");
    const request = vi.fn().mockResolvedValueOnce(new Response('{"ok":true}'))
      .mockResolvedValueOnce(new Response("<html>outage</html>"));
    vi.stubGlobal("fetch", request);
    const options = { cacheDir, retries: 1, preferCache: true };
    await expect(fetchJson(url, options)).resolves.toMatchObject({ data: { ok: true }, fromCache: false });
    await expect(fetchJson(url, { ...options, preferCache: false })).rejects.toThrow(/Failed to fetch/);
    expect(readFileSync(file, "utf8")).toBe('{"ok":true}');
    await expect(fetchJson(url, options)).resolves.toMatchObject({ data: { ok: true }, fromCache: true });
    expect(request).toHaveBeenCalledTimes(2);
  });
  it("rejects wrong identities, test channels and future builds", () => {
    const item = { id: "armor_a", name: { en: "Armor" } };
    const record = { uuid: "a", class_name: "ARMOR_A", version: "4.10.3-LIVE.1" };
    expect(verifiedRecord(item, record, "4.10.3 LIVE.2")).toBe(true);
    expect(verifiedRecord(item, { ...record, class_name: "armor_b" }, "4.10.3 LIVE.2")).toBe(false);
    for (const version of ["4.10.3-PTU.1", "4.10.3-EPTU.1", "4.10.3-LIVE.3", ""]) {
      expect(verifiedRecord(item, { ...record, version }, "4.10.3 LIVE.2")).toBe(false);
    }
  });

  it("looks up public records by both internal id and English-name slug", () => {
    expect(apiLookupCandidates({
      id: "carryable_1h_sq_pyro_serverblade_5",
      name: { en: "DCHS-05 Orbital Positioning Comp-Board" },
    })).toEqual([
      "carryable_1h_sq_pyro_serverblade_5",
      "dchs-05-orbital-positioning-comp-board",
    ]);
  });

  it("can identify a clearly-labelled base vehicle image fallback", () => {
    expect(baseVehicleLookupCandidates(
      { name: { en: "Kruger L-22 Alpha Wolf Wikelo War Special" } },
      { name: "Kruger L-22 Alpha Wolf Wikelo War Special" },
    )).toContain("l-22-alpha-wolf");
    expect(baseVehicleLookupCandidates(
      { id: "drak_clipper_collector_military", name: { en: "Drake Clipper Wikelo War Special" } },
      { name: "Drake Clipper Wikelo War Special" },
    )).toContain("drak_clipper");
  });

  it("can identify standard item records for special paint variants", () => {
    expect(baseItemLookupCandidates(
      { id: "gmni_rifle_ballistic_01_iae2023", name: { en: "S71 Ascension Rifle" } },
      { name: "S71 \"Ascension\" Rifle" },
    )).toEqual(expect.arrayContaining(["gmni_rifle_ballistic_01", "s71-rifle"]));
  });

  it("keeps acquisition locations stable when the upstream array order changes", () => {
    const locations = ["Guns Patch City", "Guns Starlight", "Guns Gaslight", "Guns Patch City"];
    expect(stableLocationSummary(locations)).toEqual(stableLocationSummary([...locations].reverse()));
    expect(stableLocationSummary(locations)).toMatchObject({ total: 3 });
  });

  it("removes cache-busting media query strings without changing page URLs", () => {
    expect(stableMediaUrl("https://media.starcitizen.tools/9/97/item.png?abc12#preview"))
      .toBe("https://media.starcitizen.tools/9/97/item.png");
    expect(stableMediaUrl("https://uexcorp.space/items/info?name=item&tab=about"))
      .toBe("https://uexcorp.space/items/info?name=item&tab=about");
  });
});

describe("vehicle acquisition from its canonical resource", () => {
  const vehicle = {
    uuid: "09c9fa95-5b5a-4200-9ff8-3b288df9925b", class_name: "ARGO_ATLS", version: "4.10.3-LIVE.1",
    name: "ATLS", is_vehicle: true, web_url: "https://api.star-citizen.wiki/vehicles/argo-atls",
    uex_prices: { purchase: [] },
  };
  const trade = {
    id: "atls-trade", name: { en: "ATLS trade" },
    requirements: [{ id: "argo_atls", name: { en: "Argo ATLS" }, category: "vehicle", quantity: 1, unit: "x" }],
    rewards: [],
  };
  const previous = {
    id: "argo_atls", acquisition: [{ type: "purchase", sourceUrl: "https://uexcorp.space/atls" }],
  };

  async function enrich(purchases: unknown[] | null, previousItems: object[] = []) {
    const fetcher = vi.fn(async (input: string) => {
      if (input.includes("/items/argo_atls?")) return new Response(JSON.stringify({ data: vehicle }));
      if (input.includes("/vehicles/argo_atls?") && purchases !== null) {
        return new Response(JSON.stringify({ data: { ...vehicle, uex_prices: { purchase: purchases } } }));
      }
      return new Response("Not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetcher);
    const items = await buildItemIndex({
      trades: [trade], localization: { entries: new Map() }, wikiImages: { items: [] }, previousItems,
    });
    return { items, fetcher };
  }

  it("only retains missing vehicle descriptions for the same class, name and canonical page", async () => {
    const prior = { ...previous, name: { en: "Argo ATLS" }, sourceUrl: vehicle.web_url, descriptionZh: "旧版说明" };
    expect((await enrich([], [prior])).items[0].descriptionZh).toBe(prior.descriptionZh);
    for (const change of [{ id: "other" }, { name: { en: "Other" } }, { sourceUrl: vehicle.web_url + "-other" }]) {
      expect((await enrich([], [{ ...prior, ...change }])).items[0].descriptionZh).toBeFalsy();
    }
  });

  it("uses the vehicle endpoint when the generic item endpoint omits purchase data", async () => {
    const { items, fetcher } = await enrich([{
      terminal_name: "Teach's Ship Shop - Levski", price_buy: 75600,
      uex_link: "https://uexcorp.space/atls", date_updated: "2026-11-13T12:26:57Z",
    }]);
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      "https://api.star-citizen.wiki/api/items/argo_atls?locale=zh_CN",
      "https://api.star-citizen.wiki/api/vehicles/argo_atls?locale=zh_CN",
    ]);
    expect(items[0].acquisition).toEqual([expect.objectContaining({
      type: "purchase", price: 75600, sourceUrl: "https://uexcorp.space/atls",
    })]);
    expect(detectSupplementRegressions({ previousItems: [previous], trades: [trade], items })).toEqual([]);
  });

  it.each([[], null])("keeps the regression gate when the canonical source has no route (%s)", async purchases => {
    const { items } = await enrich(purchases);
    expect(items[0].acquisition[0].type).toBe("unknown");
    expect(detectSupplementRegressions({ previousItems: [previous], trades: [trade], items }))
      .toContain("Sourced acquisition lost: argo_atls");
  });

  it("does not replace known shops with an incomplete price-only response", async () => {
    const prior = { ...previous, acquisition: [{ ...previous.acquisition[0], location: "可购买地点：甲、乙" }] };
    const price = { price_buy: 7, uex_link: previous.acquisition[0].sourceUrl };
    const check = async (purchase: object) => detectSupplementRegressions({
      previousItems: [prior], trades: [trade], items: (await enrich([purchase])).items,
    });
    expect(await check(price)).toContain("Purchase locations lost: argo_atls");
    expect(await check({ ...price, terminal_name: "甲" })).toEqual([]);
  });

  it("keeps the purchase citation and corresponding date when upstream shops reorder", async () => {
    const shops = [2, 1].map(n => ({ price_buy: 7, terminal_name: "Shop " + n,
      uex_link: "https://uexcorp.space/atls?id_terminal=" + n, date_updated: "2026-11-0" + n }));
    const prior = (await enrich([shops[0]])).items;
    const a = (await enrich(shops)).items[0].acquisition;
    const b = (await enrich([...shops].reverse())).items[0].acquisition;
    expect(a).toEqual(b);
    expect(a[0]).toMatchObject({ sourceUrl: shops[1].uex_link, sourceUpdatedAt: shops[1].date_updated });
    const retained = (await enrich([...shops].reverse(), prior)).items[0].acquisition;
    expect(retained[0]).toMatchObject({ sourceUrl: shops[0].uex_link, sourceUpdatedAt: shops[0].date_updated });
  });

  it("keeps ordinary items on the item resource without querying vehicles", async () => {
    const fetcher = vi.fn(async (_input: string) => new Response(JSON.stringify({ data: {
      uuid: "fixture-rifle", class_name: "FIXTURE_RIFLE", version: "4.10.3-LIVE.1", name: "Fixture rifle", is_vehicle: false,
      uex_prices: { purchase: [{ terminal_name: "Fixture shop", price_buy: 250,
        uex_link: "https://uexcorp.space/fixture-rifle" }] },
    } })));
    vi.stubGlobal("fetch", fetcher);
    const items = await buildItemIndex({
      trades: [{ ...trade, requirements: [{ ...trade.requirements[0], id: "fixture_rifle",
        name: { en: "Fixture rifle" }, category: "weapon" }] }],
      localization: { entries: new Map() }, wikiImages: { items: [] },
    });
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      "https://api.star-citizen.wiki/api/items/fixture_rifle?locale=zh_CN",
    ]);
    expect(items[0].acquisition[0]).toMatchObject({ type: "purchase", price: 250 });
  });
});
