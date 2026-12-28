import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import dumperData from "./fixtures/dumper.json";
import secondaryTrades from "./fixtures/secondary.json";
import { firstChineseLine, parseOfficialLocalizationText } from "../scripts/lib/localization.mjs";
import { normalizeTrades } from "../scripts/lib/normalize.mjs";
import { parseAssignedLiteral, parseAssignedLiteralBySourceLabel, secondaryPatchUrl } from "../scripts/lib/parse-static.mjs";
import { isVersionOlder, versionFromHtml } from "../scripts/lib/version.mjs";
import { blockingRefreshReasons, detectDataAnomalies } from "../scripts/lib/anomalies.mjs";

const localization = {
  entries: parseOfficialLocalizationText("item_Namefixture_gun=测试枪\\nFixture Gun"),
};

describe("source parsing and normalization fixtures", () => {
  it("only follows patch names within the published secondary source", () => {
    const path = "scripts/trades/PATCH_4_8_1.js";
    expect(secondaryPatchUrl(path)).toBe("https://wikelotrades.com/" + path);
    for (const invalid of ["", "../other", "//example.org/" + path, "https://user@wikelotrades.com/" + path,
      "http://wikelotrades.com/" + path, "scripts/trades/../../outside.js"]) expect(() => secondaryPatchUrl(invalid)).toThrow();
  });
  it("removes only complete trailing reputation and blueprint annotations from the name line", () => {
    for (const zh of ["ATLS 冷铁", "ATLS 警示线", "ATLS 雪地", "维科洛抵达这个星系", "珍珠（AAA 级）", "护甲 S2 蓝图"]) {
      expect(firstChineseLine(zh + "<EM3>20 REP</EM3><EM4>[蓝图]</EM4>\\n[兑换]")).toBe(zh);
    }
    for (const invalid of ["ATLS<EM3>20 REP</EM3>", "雪地<EM3>20 REP</EM4>", "雪地<TUT_1>", "雪地<EM2>型号</EM2>", "雪地（"]) {
      expect(firstChineseLine(invalid + "\\n第二行")).toBeNull();
    }
  });

  it("recovers a verified name only for the same id and title, without inheriting old recipe facts", () => {
    const run = (value: string, previous: any[] = [], title = "ATLS Orange Line") => normalizeTrades({
      dumperData: { trades: [{ id: "trade", title, debugName: "TheColllector_Vehicle_Ground_ATLS_OrangeNGrey",
        costs: [], blueprintPools: [], repReward: 55, rewards: [{ entityClass: "argo_atls_geo_collector_grad02", name: title, amount: 2 }] }] },
      localization: { entries: parseOfficialLocalizationText("TheCollector_Mod_ATLS_Geo_Grad2_Name,P=" + value) },
      previousTrades: previous, previousItems: previous.flatMap(t => t.rewards), secondaryTrades: [],
      gameVersion: "5.0.0 LIVE.13468618", fetchedAt: "fixture",
    });
    const fresh = run("ATLS 警示线<EM3>20 REP</EM3>");
    expect(fresh[0].name.zh).toBe("ATLS 警示线");
    expect(fresh[0].reputationGain).toBe(55);
    fresh[0].rewards[0].quantity = 999;
    const invalid = "坏标签<EM3>20 REP";
    const retained = run(invalid, fresh);
    expect(retained[0].name).toEqual(fresh[0].name);
    expect(retained[0].rewards[0]).toMatchObject({ quantity: 2, name: { zh: "ATLS 警示线" } });
    expect(run(invalid, fresh, "Other model")[0].name.zh).toBeNull();
    expect(run(invalid)[0].rewards[0].name.localizationSource).toBe("english_fallback");
    expect(run("ATLS 新译名", retained)[0].rewards[0].name.zh).toBe("ATLS 新译名");
  });
  it("parses an assigned JSON literal without executing the source bundle", () => {
    const source = readFileSync(resolve(process.cwd(), "tests/fixtures/static-bundle.js"), "utf8");
    const parsed = parseAssignedLiteral(source, "var Ps=");
    expect(parsed.trades[0].rewards).toHaveLength(2);
    expect(parsed.trades[0].costs[0].scu).toBe(12);
  });

  it("finds the Dumper trade dataset by its semantic label when minified variable names change", () => {
    const source = [
      "var unrelated={_source:`Other dataset`,trades:[{id:`wrong`}]} ;",
      "const Os={_source:`Star Citizen Game Files (TheCollector contract generator)`,_extracted:`2026-08-09T00:00:00.000Z`,trades:[{id:`fixture`}],standings:{}};",
    ].join("");
    const parsed = parseAssignedLiteralBySourceLabel(
      source,
      "Star Citizen Game Files (TheCollector contract generator)",
      "trades",
    );
    expect(parsed.trades[0].id).toBe("fixture");
  });

  it("preserves SCU/x units, all rewards, blueprints, reputation, and source conflicts", () => {
    const [trade] = normalizeTrades({
      dumperData,
      secondaryTrades,
      localization,
      gameVersion: "4.9.0 LIVE.12345678",
      fetchedAt: "2026-08-04T00:00:00.000Z",
    });
    expect(trade.requirements.map((item: { quantity: number; unit: string }) => [item.quantity, item.unit])).toEqual([[24, "SCU"], [2, "x"]]);
    expect(trade.requirements[1].name.zh).toBe("测试枪");
    expect(trade.rewards).toHaveLength(3);
    expect(trade.rewards.at(-1)?.isBlueprint).toBe(true);
    expect(trade.minReputation).toBe("New Customer");
    expect(trade.validationStatus).toBe("conflict");
    expect(trade.conflicts[0].values).toHaveLength(2);
  });

  it("preserves numeric strings but never invents a unit, a cost or a reward from malformed data", () => {
    const base = dumperData.trades[0];
    const run = (fields: object) => normalizeTrades({ dumperData: { trades: [{ ...base, ...fields }] },
      localization, gameVersion: "5.0.0 LIVE.1", secondaryTrades: [], fetchedAt: "fixture" })[0];
    const item = { entityClass: "ore", name: "Ore" };
    const trade = run({ costs: [{ ...item, scu: " 24 " }, { ...item, scu: "0.25" }],
      rewards: [{ ...item, amount: "2" }], repReward: "0" });
    expect(trade.requirements).toMatchObject([{ quantity: 24, unit: "SCU" }, { quantity: 0.25, unit: "SCU" }]);
    expect(trade.rewards[0]).toMatchObject({ quantity: 2, unit: "x" });
    expect(trade.reputationGain).toBe(0);
    for (const value of [null, true, false, "", "0", -2, "1e3", "24 SCU", NaN, Infinity]) {
      expect(() => run({ costs: [{ ...item, scu: value }] })).toThrow(/quantity/);
      expect(() => run({ rewards: [{ ...item, amount: value }] })).toThrow(/quantity/);
    }
    for (const fields of [{}, { scu: 2, amount: 1 }, { amount: 1.5 }]) {
      expect(() => run({ costs: [{ ...item, ...fields }] })).toThrow(/quantity/);
    }
    for (const field of ["costs", "rewards", "blueprintPools"]) {
      expect(() => run({ [field]: null })).toThrow(field);
    }
    const lost = run({ costs: [], rewards: [], blueprintPools: [], repReward: null });
    expect(detectDataAnomalies({ previousTrades: { trades: [trade] }, trades: [lost],
      gameVersion: trade.gameVersion })).toEqual([expect.stringMatching(/requirements/), expect.stringMatching(/neither reward/)]);
  });

  it.each(["ship", "ground_vehicle"])("blocks loss of an active %s reward even with bonuses or reputation", category => {
    const vehicle = { id: "model", category: "vehicle", isBlueprint: false };
    const bonus = { id: "helmet", category: "item", isBlueprint: false };
    const plan = { ...vehicle, id: "plan", isBlueprint: true };
    const prior = { id: "contract", status: "active", category, reputationGain: 25, rewards: [bonus, vehicle, plan] };
    const check = (change: Partial<typeof prior>) => blockingRefreshReasons(detectDataAnomalies({
      previousTrades: { trades: [prior] }, trades: [{ ...prior, ...change }], gameVersion: "5.0.0 LIVE.1",
    }), []);
    for (const rewards of [[], [bonus], [plan], [bonus, plan]]) {
      expect(check({ rewards })).toEqual(["Vehicle reward disappeared for: contract"]);
    }
    expect(check({ rewards: [bonus, { ...vehicle, id: "new-model" }] })).toEqual([]);
    expect(check({ status: "inactive", rewards: [] })).toEqual([]);
    expect(check({ category: "gear", rewards: [bonus] })).toEqual([]);
    expect(check({ id: "new", category: "introduction", rewards: [] })).toEqual([]);
  });

  it("localizes resourceName commodities and standalone blueprint pools", () => {
    const directLocalization = {
      entries: parseOfficialLocalizationText([
        "items_commodities_quantainium=量子矿物Quantainium",
        "Blueprints=蓝图",
      ].join("\n")),
    };
    const [trade] = normalizeTrades({
      dumperData: {
        standings: {},
        trades: [{
          id: "fixture-resource-name",
          debugName: "TheCollector_CombatClothing",
          title: "Fixture Resource Name",
          category: "gear",
          subCategory: "armor",
          costs: [{ resourceName: "Quantainium", name: "Quantainium", scu: 36 }],
          rewards: [],
          blueprintPools: ["bp_reward_collectormaterial_001"],
        }],
      },
      secondaryTrades: [],
      localization: directLocalization,
      gameVersion: "4.9.0 LIVE.12345678",
      fetchedAt: "2026-08-04T00:00:00.000Z",
    });
    expect(trade.requirements[0].name.zh).toBe("量子矿物");
    expect(trade.rewards[0].name.zh).toBe("蓝图");
    expect(trade.rewards[0].name.localizationSource).toBe("official_global_ini");
  });

  it("extracts only the newest exact LIVE build and ignores PTU markers", () => {
    expect(versionFromHtml("<b>4.9.0-live.12345678</b>")).toBe("4.9.0 LIVE.12345678");
    expect(versionFromHtml("<b>4.10.0-ptu.9876543</b><b>4.9.0-live.12345678</b>")).toBe("4.9.0 LIVE.12345678");
    expect(versionFromHtml("4.9.0-live.1 4.10.0-live.2")).toBe("4.10.0 LIVE.2");
    expect(() => versionFromHtml("<b>4.10.0-ptu.9876543</b>")).toThrow(/exact LIVE/);
    expect(isVersionOlder("4.8.1 LIVE.1", "4.9.0 LIVE.1")).toBe(true);
    expect(isVersionOlder("4.9.0 LIVE.2", "4.9.0 LIVE.1")).toBe(false);
    expect(isVersionOlder("4.9.0 LIVE.1", "4.9.0 LIVE.2")).toBe(true);
  });

  it("blocks stable replacement on anomaly or partial source and keeps snapshots as references", () => {
    const anomalies = detectDataAnomalies({
      previousTrades: { gameVersion: "4.9.0 LIVE.9", trades: Array.from({ length: 100 }) },
      previousMetadata: { localizationCoverage: 0.8 },
      trades: Array.from({ length: 20 }, () => ({ rewards: [{}], reputationGain: 1 })),
      gameVersion: "4.8.1 LIVE.1",
      localizationCoverage: 0.4,
    });
    expect(anomalies).toHaveLength(2);
    expect(blockingRefreshReasons(anomalies, [
      { url: "https://primary.example", status: "partial" },
      { url: "https://wiki.example", status: "snapshot" },
    ])).toEqual([...anomalies, "https://primary.example: partial"]);
  });
});
