import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import Ajv from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import tradesData from "../src/data/generated/trades.json";
import itemsData from "../src/data/generated/items.json";
import metadata from "../src/data/generated/metadata.json";
import versionedData from "../src/data/generated/versioned-data.json";
import schema from "../data/schema/trades.schema.json";
import officialSource from "../data/localization/official-global-derived.json";
import acquisitionOverrides from "../data/source-snapshots/item-acquisition-overrides.json";
import acquisitionAudit from "../data/source-snapshots/item-acquisition-audit.json";
import { firstChineseLine, resolveEntityLocalization } from "../scripts/lib/localization.mjs";

const officialLocalization = { entries: new Map(Object.entries(officialSource.entries)) };
const officialName = (id: string, en: string) => resolveEntityLocalization(officialLocalization, id, en).zh;
const liveItems = new Map(itemsData.items.map(item => [item.id, item]));
type ImageRecord = { id: string; localPath: string; pageUrl?: string; imageUrl?: string; imageKind?: string; sha256?: string };
const reviewedImages = new Map(["wiki", "api", "ai-redraw"].flatMap(prefix => {
  const path = resolve(process.cwd(), "data/source-snapshots/" + prefix + "-item-images.json");
  const rows: ImageRecord[] = JSON.parse(readFileSync(path, "utf8")).items;
  return rows.map(row => [row.id, {
    sha256: row.sha256,
    imagePath: row.localPath, imageSourceUrl: row.pageUrl || row.imageUrl || null, imageKind: row.imageKind || "exact",
  }] as const);
}));

describe("generated stable data", () => {
  it("checks all reviewed assets even after retirement, and every current binding against its reviewed ID", () => {
    const referenced = new Set(tradesData.trades.flatMap(t => [...t.requirements, ...t.rewards].map(r => r.id)));
    expect(new Set(liveItems.keys())).toEqual(referenced);
    for (const [id, { sha256, ...image }] of reviewedImages) {
      const bytes = readFileSync(resolve(process.cwd(), "public" + image.imagePath));
      expect(bytes.length).toBeGreaterThan(100);
      if (sha256) expect(createHash("sha256").update(bytes).digest("hex"), id).toBe(sha256);
      if (referenced.has(id)) expect(liveItems.get(id), id).toMatchObject(image);
    }
  });
  it("contains exactly one exact LIVE dataset", () => {
    expect(versionedData.datasets).toHaveLength(1);
    expect(versionedData.datasets[0].gameVersion).toMatch(/^\d+\.\d+\.\d+ LIVE\.\d+$/);
    expect(versionedData.datasets[0].gameVersion).not.toMatch(/PTU|EPTU/);
  });

  it("keeps the versioned snapshot synchronized with the stable item and trade documents", () => {
    const dataset = versionedData.datasets[0];
    expect(dataset.generatedAt).toBe(itemsData.generatedAt);
    expect(dataset.items).toEqual(itemsData.items);
    expect(dataset.trades).toEqual(tradesData.trades);
  });

  it("passes the strict trade JSON Schema", () => {
    const ajv = new Ajv({ allErrors: true, strict: false });
    ajv.addFormat("date-time", { type: "string", validate: (value: string) => !Number.isNaN(Date.parse(value)) });
    ajv.addFormat("uri", { type: "string", validate: (value: string) => { try { new URL(value); return true; } catch { return false; } } });
    const validate = ajv.compile(schema);
    expect(validate(tradesData), JSON.stringify(validate.errors)).toBe(true);
  });

  it("keeps a metadata-consistent trade set, real local images, multiple rewards, units, and conflicts", () => {
    expect(tradesData.trades).toHaveLength(metadata.totalTrades);
    expect(itemsData.items).toHaveLength(metadata.totalItems);
    expect(tradesData.trades.length).toBeGreaterThan(0);
    expect(tradesData.trades.some((trade) => trade.requirements.some((item) => item.unit === "SCU"))).toBe(true);
    expect(tradesData.trades.some((trade) => trade.rewards.length > 1)).toBe(true);
    const conflicts = tradesData.trades.filter(t => t.conflicts.length > 0);
    expect(conflicts).toEqual(tradesData.trades.filter(t => t.validationStatus === "conflict"));
    expect(conflicts).toHaveLength(metadata.validation.conflict);
    const imaged = itemsData.items.filter((item) => item.imagePath);
    expect(imaged.length).toBeGreaterThan(100);
    imaged.forEach((item) => {
      expect(readFileSync(resolve(process.cwd(), `public${item.imagePath}`)).byteLength).toBeGreaterThan(100);
    });
  });

  it("keeps SC Market as a documented secondary version source without overriding LIVE", () => {
    const source = metadata.sources.find((candidate) => candidate.url === "https://api.sc-market.space/api/v2");
    expect(["ok", "snapshot"]).toContain(source?.status);
    const recordedVersion = source?.note?.match(/^Public secondary game-data API: (.+)\. Player listing prices/)?.[1];
    expect(recordedVersion).toBeTruthy();
    if (!recordedVersion?.startsWith(metadata.gameVersion.split(" ")[0])) expect(source?.status).toBe("snapshot");
    expect(metadata.gameVersion).toBe(tradesData.gameVersion);
    expect(metadata.gameVersion).toMatch(/^\d+\.\d+\.\d+ LIVE\.\d+$/);
    expect(source?.note).toContain("Player listing prices are not imported");
  });

  it("pins verified images for the previously ambiguous Wikelo materials", () => {
    const ids = [
      "carryable_1h_cy_banu_favour_wikelo",
      "carryable_1h_sq_pyro_serverblade_5",
      "carryable_1h_cy_medal_1_pristine_c",
    ];
    for (const id of ids) {
      const item = reviewedImages.get(id);
      expect(item?.imageKind).toBe("exact");
      expect(item?.imagePath).toMatch(/^\/images\/wiki\//);
      expect(readFileSync(resolve(process.cwd(), `public${item?.imagePath}`)).byteLength).toBeGreaterThan(10_000);
    }

    const l22 = reviewedImages.get("krig_l22_alphawolf_collector_military");
    expect(l22?.imageKind).toBe("ai_redraw");
    expect(l22?.imagePath).toBe("/images/ai-redraw/l22-alpha-wolf-wikelo-ai-redraw.webp");
    expect(l22?.imageSourceUrl).toBe("https://starcitizen.tools/L-22_Alpha_Wolf");
    expect(readFileSync(resolve(process.cwd(), `public${l22?.imagePath}`)).byteLength).toBeGreaterThan(10_000);
  });

  it("pins the exact source images requested for common Wikelo materials", () => {
    const ids = [
      "basl_combat_light_helmet_02_01_01",
      "harvestable_trophy_1h_quasigrazeregg_grassland",
      "cds_armor_heavy_core_01_01_01",
      "cds_armor_heavy_arms_01_01_01",
      "cds_armor_heavy_legs_01_01_01",
      "cds_armor_heavy_helmet_01_01_01",
    ];
    for (const id of ids) {
      const item = reviewedImages.get(id);
      expect(item?.imageKind).toBe("exact");
      expect(item?.imagePath).toMatch(/^\/images\/wiki\//);
      expect(item?.imageSourceUrl).toContain("api.star-citizen.wiki/items/");
      expect(readFileSync(resolve(process.cwd(), `public${item?.imagePath}`)).byteLength).toBeGreaterThan(10_000);
    }
  });

  it("keeps the newly localized high-frequency Wikelo images auditable", () => {
    const exactIds = [
      "fps_consumable_harddrive_delving_hardened_asd_red",
      "carryable_1h_cy_physical_currency_scrip_merc_1",
      "harvestable_trophy_1h_yormandi_eye",
      "carryable_2h_cy_yormandi_tongue",
      "carryable_1h_cy_medal_1_pristine_b",
      "carryable_1h_cy_armor_vanduul_1_b",
      "carryable_1h_cy_armor_vanduul_1_a",
      "argo_atls",
      "carryable_1h_cy_medal_1_pristine_d",
      "volt_rifle_energy_01",
      "harvestable_trophy_1h_kopionhorn_tundra",
      "carryable_1h_cy_hadesian_fragment_1_large_pristine_a",
      "volt_smg_energy_01",
      "volt_smg_energy_01_mag",
      "carryable_1h_cy_advocacy_badge",
      "carryable_1h_cy_physical_currency_scrip_council_1",
      "carryable_tbo_missionitem_tsg_fueltank",
      "volt_lmg_energy_01",
      "mxox_neutroncannon_s1",
    ];

    for (const id of exactIds) {
      const item = reviewedImages.get(id);
      expect(item?.imageKind).toBe("exact");
      expect(item?.imagePath).toMatch(/^\/images\/wiki\//);
      expect(item?.imageSourceUrl).toMatch(/^https:\/\/(api\.)?star-citizen\.wiki\//);
      expect(readFileSync(resolve(process.cwd(), `public${item?.imagePath}`)).byteLength).toBeGreaterThan(10_000);
    }

    const carinite = reviewedImages.get("harvestable_mineral_1h_carinite");
    expect(carinite?.imageKind).toBe("exact");
    expect(carinite?.imageSourceUrl).toBe("https://starcitizen.tools/Carinite");

    const pureCarinite = reviewedImages.get("harvestable_mineral_1h_carinitepure");
    expect(pureCarinite?.imageKind).toBe("ai_redraw");
    expect(pureCarinite?.imagePath).toBe("/images/ai-redraw/carinite-pure-ai-redraw.webp");
    expect(pureCarinite?.imageSourceUrl).toBe("https://starcitizen.tools/Carinite");
  });

  it("keeps AI redraws explicit, bundled, and limited to renderable items", () => {
    const redraws = itemsData.items.filter((item) => item.imageKind === "ai_redraw");
    const redrawSnapshot = JSON.parse(readFileSync(
      resolve(process.cwd(), "data/source-snapshots/ai-redraw-item-images.json"),
      "utf8",
    ));
    const activeIds = new Set(itemsData.items.map(item => item.id));
    const reviewed = redrawSnapshot.items as { id: string; localPath: string }[];
    expect(redraws.map(item => item.id).sort()).toEqual(reviewed.filter(r => activeIds.has(r.id)).map(r => r.id).sort());
    const hashes = new Map(redrawSnapshot.assets.map((asset: { localPath: string; sha256: string }) => [asset.localPath, asset.sha256]));
    for (const row of reviewed) {
      const bytes = readFileSync(resolve(process.cwd(), `public${row.localPath}`));
      expect(bytes.byteLength).toBeGreaterThan(10_000);
      expect(createHash("sha256").update(bytes).digest("hex"), row.id).toBe(hashes.get(row.localPath));
    }

    for (const item of redraws) {
      expect(item.imagePath).toMatch(/^\/images\/ai-redraw\/.+\.webp$/);
      expect(item.imagePath).toBe(reviewed.find(row => row.id === item.id)?.localPath);
      expect(item.imageSourceUrl).toMatch(/^https:\/\//);
      expect(readFileSync(resolve(process.cwd(), `public${item.imagePath}`)).byteLength).toBeGreaterThan(10_000);
    }

    for (const item of itemsData.items.filter(item => item.imageKind === "none")) {
      expect(item.imagePath).toBeNull();
      expect(item.imageSourceUrl).toBeNull();
    }
  });

  it("bundles the four source-supported base Monolith redraws with offline provenance", () => {
    const snapshot = JSON.parse(readFileSync(resolve(process.cwd(), "data/source-snapshots/ai-redraw-item-images.json"), "utf8"));
    for (const part of ["arms", "core", "helmet", "legs"]) {
      const id = `kap_combat_heavy_${part}_01_01_01`;
      const item = reviewedImages.get(id);
      const source = snapshot.items.find((candidate: { id: string }) => candidate.id === id);
      const asset = snapshot.assets.find((candidate: { localPath: string }) => candidate.localPath === source.localPath);
      expect(item?.imageKind).toBe("ai_redraw");
      expect(item?.imagePath).toBe(source.localPath);
      expect(source.redrawType).toBe("faithful");
      expect(source.imageUrl).toContain("5834d86f-502f-4e44-8c81-0b9c359d42c9");
      expect(asset.referenceSha256).toBe("cfc03fc9b9fa5b360b0485bfd59a7f6282e97b784d7073de66ccd0adb21cf7d0");
      const bytes = readFileSync(resolve(process.cwd(), `public${source.localPath}`));
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(asset.sha256);
      expect(bytes.toString("ascii", 0, 4)).toBe("RIFF");
      expect(bytes.toString("ascii", 8, 12)).toBe("WEBP");
      expect(asset.outputHasWatermark).toBe(false);
      for (const entry of liveItems.get(id)?.acquisition.filter(candidate => candidate.type === "unknown") ?? []) {
        expect(entry.location).toBe("具体获取路径暂无");
      }
    }
  });

  it("uses verified exact images for Venture armor, Jaclium ore, and the Vendetta HMG", () => {
    const expected = new Map([
      ["rsi_explorer_armor_light_core_01_01_01", "/images/wiki/venture-core.png"],
      ["rsi_explorer_armor_light_legs_01_01_01", "/images/wiki/venture-legs.png"],
      ["harvestable_ore_1h_jacliumore", "/images/wiki/jaclium-ore.png"],
      ["apar_hmg_ballistic_01", "/images/wiki/vendetta-hmg.jpg"],
    ]);
    for (const [id, imagePath] of expected) {
      const item = reviewedImages.get(id);
      expect(item?.imageKind).toBe("exact");
      expect(item?.imagePath).toBe(imagePath);
      expect(readFileSync(resolve(process.cwd(), `public${imagePath}`)).byteLength).toBeGreaterThan(100_000);
    }

    const snowCamoExpected = new Map([
      ["cds_combat_superheavy_suit_01_03_01", "/images/wiki/bul-h4-snow-camo-user-provided.webp"],
      ["cds_combat_superheavy_helmet_01_03_01", "/images/wiki/bul-h4-snow-camo-user-provided.webp"],
      ["cds_combat_superheavy_backpack_01_03_01", "/images/wiki/bul-h4-snow-camo-detail-user-provided.webp"],
    ]);
    for (const [id, imagePath] of snowCamoExpected) {
      const item = reviewedImages.get(id);
      expect(item?.imageKind).toBe("exact");
      expect(item?.imagePath).toBe(imagePath);
      expect(item?.imageSourceUrl).toBeNull();
      expect(readFileSync(resolve(process.cwd(), `public${imagePath}`)).byteLength).toBeGreaterThan(10_000);
    }

    for (const id of ["cds_combat_superheavy_suit_01_01_01", "cds_combat_superheavy_helmet_01_01_01"]) {
      const item = reviewedImages.get(id);
      expect(item?.imageKind).toBe("community");
      expect(item?.imagePath).toBe("/images/wiki/bul-h4-community.png");
      expect(item?.imageSourceUrl).toContain("robertsspaceindustries.com/community-hub/post/bul-h4");
    }
  });

  it("keeps sourced Wikelo special images and labels player screenshots", () => {
    const exactIds = [
      "gmni_rifle_ballistic_01_iae2023",
      "gmni_lmg_ballistic_01_collector01",
      "ksar_pistol_ballistic_01_iae2023",
      "volt_rifle_energy_01_collector01",
      "volt_rifle_energy_01_collector04",
      "cds_combat_heavy_helmet_03_01_01",
      "volt_smg_energy_01_collector01",
      "volt_smg_energy_01_collector02",
      "volt_smg_energy_01_collector03",
      "ksar_rifle_energy_01_iae2023",
      "clda_env_heavy_unified_01_iae2023_01",
    ];
    for (const id of exactIds) {
      const item = reviewedImages.get(id);
      expect(item?.imageKind).toBe("exact");
      expect(item?.imageSourceUrl).toContain("starcitizen.tools/");
      expect(readFileSync(resolve(process.cwd(), `public${item?.imagePath}`)).byteLength).toBeGreaterThan(10_000);
    }

    const xanthule = reviewedImages.get("syfb_flightsuit_01_iae2023_01");
    expect(xanthule?.imageKind).toBe("community");
    expect(xanthule?.imageSourceUrl).toContain("starcitizen.tools/File:");

    const nox = reviewedImages.get("xian_nox_collector_mod");
    expect(nox?.imageKind).toBe("community");
    expect(nox?.imageSourceUrl).toContain("robertsspaceindustries.com/community-hub/");
    expect(readFileSync(resolve(process.cwd(), `public${nox?.imagePath}`)).byteLength).toBeGreaterThan(100_000);

    const coolMetal = reviewedImages.get("argo_atls_geo_collector_grad03");
    expect(coolMetal?.imageKind).toBe("community");
    expect(coolMetal?.imagePath).toBe("/images/wiki/atls-cool-metal-community.jpg");
    expect(coolMetal?.imageSourceUrl).toBe(
      "https://robertsspaceindustries.com/community-hub/post/atls-geo-cool-metal-edition-from-wikelo-rXU9GCHNUTdAa",
    );
    expect(readFileSync(resolve(process.cwd(), `public${coolMetal?.imagePath}`)).byteLength).toBeGreaterThan(100_000);
  });

  it("keeps explicit acquisition directions and exact crafting quantities", () => {
    const dchs = liveItems.get("carryable_1h_sq_pyro_serverblade_5") ?? acquisitionOverrides.items.carryable_1h_sq_pyro_serverblade_5;
    expect(dchs?.acquisition[0].location).toMatch(/^地点：.*Ghost Arena/);
    expect(dchs?.acquisition[0].location).toContain(liveItems.has("carryable_1h_sq_pyro_serverblade_5") ? "地穴密钥卡" : "Crypt Keycard");

    const favorId = "carryable_1h_cy_banu_favour_wikelo";
    const favor = liveItems.get(favorId);
    const favorTrades = tradesData.trades.filter(t => t.rewards.some(reward => reward.id === favorId));
    expect((favor?.rewardedBy ?? []).map(r => r.tradeId).sort()).toEqual(favorTrades.map(t => t.id).sort());
    if (favorTrades.length) expect(favor?.acquisition[0].location).toContain(`${favorTrades.length} 笔兑换合同`);

    const sample = liveItems.get("carryable_tbo_asdreward_pwl2");
    const pwl2 = sample ?? acquisitionAudit.items.carryable_tbo_asdreward_pwl2;
    expect(pwl2?.descriptionZh).toContain("催化剂-PWL和反应物-02");
    if (sample) expect(sample.name).toEqual(expect.objectContaining({ zh: null, en: "RCMBNT-PWL-2", localizationSource: "official_global_ini" }));
    expect(pwl2?.acquisition[0].label).toBe("实验终端合成");
    expect(pwl2?.acquisition[0].location).toContain("RCMBNT-PWL-2");
    expect(pwl2?.acquisition[0].location).toContain("材料：反应物-02代码 + 催化剂-PWL代码");

    const rgl1 = liveItems.get("carryable_tbo_asdreward_rgl1") ?? acquisitionAudit.items.carryable_tbo_asdreward_rgl1;
    expect(rgl1?.descriptionZh).toContain("催化剂-RGL和反应物-01");
    expect(rgl1?.acquisition[0].location).toContain("RCMBNT-RGL-1");

    for (const { crafting } of itemsData.items) {
      if (!crafting) continue;
      expect(crafting.sourceUrl).toMatch(/^https:\/\//);
      expect(crafting.ingredients.length).toBeGreaterThan(0);
      for (const ingredient of crafting.ingredients) {
        expect(ingredient.id).toBeTruthy();
        expect(ingredient.name.en.trim()).not.toBe("");
        expect(["SCU", "x"]).toContain(ingredient.unit);
        expect(ingredient.quantity).toBeGreaterThan(0);
        if (ingredient.unit === "x") expect(Number.isSafeInteger(ingredient.quantity)).toBe(true);
      }
    }
  });

  it("keeps every audited official Wikelo name connected to global.ini", () => {
    const expectedItems = new Map([
      ["carryable_1h_cy_hadesian_fragment_1_large_pristine_a", "大型遗物碎片（完好）"],
      ["carryable_1h_cy_banu_favour_wikelo_special", "北极星点数"],
      ["harvestable_armillaria", "蓝月菌"],
      ["Savrilium", "萨维里金属"],
      ["Quantainium", "量子矿物"],
      ["Copper", "铜"],
      ["Tungsten", "钨"],
      ["Corundum", "刚玉"],
    ]);
    for (const [id] of expectedItems) {
      const item = liveItems.get(id);
      if (!item) continue; // The reference set above already detects an omitted live item.
      expect(item?.name.zh).toBe(officialName(id, item!.name.en));
      expect(item?.name.localizationSource).toBe("official_global_ini");
    }

    const orangeAtls = tradesData.trades.find((trade) => trade.name.en === "ATLS Orange Line");
    if (orangeAtls) {
      const atlsName = firstChineseLine(officialSource.entries.thecollector_mod_atls_geo_grad2_name.value);
      expect(orangeAtls.name.zh).toBe(atlsName);
      const reward = orangeAtls.rewards.find(r => r.id === "argo_atls_geo_collector_grad02");
      if (reward) expect(reward.name.zh).toBe(atlsName);
    }

    for (const entry of [...itemsData.items, ...tradesData.trades].filter(entry => entry.name.localizationSource === "english_fallback")) {
      expect(entry.name.en.trim()).not.toBe("");
      expect(entry.name.zh === null || entry.name.zh === "蓝图").toBe(true);
    }

    const heavyAndBright = tradesData.trades.find((trade) => trade.name.en === "Heavy and Bright");
    if (heavyAndBright) expect(heavyAndBright.name.zh).toBe(firstChineseLine(officialSource.entries.thecollector_recipes_title_superheavycombat.value));
  });

  it("preserves full official pearl grades and local community evidence", () => {
    const expected = new Map([
      ["carryable_2h_fl_vlk_pearl_irradiated_high_02", "受辐射的瓦拉卡珍珠（AA 级）"],
      ["carryable_2h_fl_vlk_pearl_irradiated_super_01", "受辐射的瓦拉卡珍珠（AAA 级）"],
    ]);
    for (const [id] of expected) {
      const item = liveItems.get(id);
      if (!item) continue;
      expect(item?.name.zh).toBe(officialName(id, item!.name.en));
      const grade = item!.name.en.match(/Grade (A+)/)?.[1];
      expect(item?.name.zh).toMatch(new RegExp(`（${grade}\\s*级）`));
      expect(item?.name.localizationSource).toBe("official_global_ini");
      expect(item?.imageKind).toBe("community");
      expect(item?.imagePath).toMatch(/^\/images\/wiki\//);
      expect(readFileSync(resolve(process.cwd(), `public${item?.imagePath}`)).byteLength).toBeGreaterThan(10_000);
    }
  });

  it("keeps every required material sourced and reports only honest image gaps", () => {
    const requiredIds = new Set(tradesData.trades.flatMap((trade) => trade.requirements.map((item) => item.id)));
    const requiredItems = itemsData.items.filter((item) => requiredIds.has(item.id));
    expect(requiredItems).toHaveLength(requiredIds.size);
    for (const item of requiredItems) {
      expect(item.acquisition.length).toBeGreaterThan(0);
      for (const method of item.acquisition) {
        if (method.type === "unknown") {
          expect(method.label).toBe("获取方式暂无");
          expect(method.location).toBe("具体获取路径暂无");
          expect(method.price).toBeNull();
        } else {
          expect(method.sourceUrl).toMatch(/^https:\/\//);
        }
      }
    }
    expect(itemsData.items.filter((item) => item.descriptionZh && !/[\u3400-\u9fff]/.test(item.descriptionZh))).toEqual([]);
    for (const ingredient of itemsData.items.flatMap(item => item.crafting?.ingredients ?? [])
      .filter(ingredient => ingredient.name.localizationSource === "english_fallback")) {
      expect(ingredient.name.en.trim()).not.toBe("");
      expect(ingredient.name.zh).toBeNull();
    }
  });

  it("keeps acquisition copy player-facing while retaining sources only in data", () => {
    const internalCopy = /公开(?:数据|资料|来源|商品接口)|结构化来源|来源合同|来自这些合同|内部任务占位|主数据|交叉校验|单一来源|待核验|物品资料版本/;
    const leaked = itemsData.items.filter((item) => item.acquisition
      .flatMap((method) => [method.label, method.location])
      .filter(Boolean)
      .some((value) => internalCopy.test(value)));
    expect(leaked).toEqual([]);
    expect(itemsData.items.some((item) => item.acquisition.some((method) => Boolean(method.sourceUrl)))).toBe(true);
  });

  it("bundles exact public images for the newly audited requirement items", () => {
    const ids = [
      "argo_atls_geo",
      "none_special_ballistic_01",
      "ksar_pistol_ballistic_01",
      "omc_utility_heavy_helmet_01_01_16",
      "gmni_lmg_ballistic_01",
      "ksar_rifle_energy_01",
      "clda_env_armor_heavy_suit_01_01_01",
      "qrt_utility_heavy_core_01_01_01",
      "volt_shotgun_energy_01",
      "gmni_shotgun_ballistic_01",
      "gmni_rifle_ballistic_01",
      "vgl_flightsuit_helmet_01_01_01",
      "qrt_combat_medium_core_01_01_16",
      "syfb_flightsuit_suit_01_01_01",
    ];
    const currentItems = ids
      .map((id) => itemsData.items.find((candidate) => candidate.id === id))
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
    expect(currentItems.length).toBeGreaterThan(0);
    for (const item of currentItems) {
      expect(item?.imageKind).toBe("exact");
      expect(item?.imageSourceUrl).toContain("api.star-citizen.wiki/");
      expect(readFileSync(resolve(process.cwd(), `public${item?.imagePath}`)).byteLength).toBeGreaterThan(20_000);
    }
  });
});
