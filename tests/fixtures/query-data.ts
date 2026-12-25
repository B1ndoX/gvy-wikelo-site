import type { Acquisition, ItemRecord, Trade, TradeEntry } from "../../src/types";

// Small, deterministic interaction cases, not a snapshot of the current LIVE recipes.
const gameVersion = "1.0.0 LIVE.1";
const name = (zh: string | null, en: string) => ({ zh, en, localizationSource: "fixture" });
const method = (type: string, location: string): Acquisition => ({
  type, label: type, location, price: null, currency: null, sourceUrl: "https://example.org/", sourceUpdatedAt: null,
});
function item(id: string, zh: string | null, en: string, extras: Partial<ItemRecord> = {}): ItemRecord {
  return {
    id, name: name(zh, en), category: "item", descriptionZh: null, imagePath: `/images/${id}.webp`,
    imageKind: "exact", imageSourceUrl: "https://example.org/", sourceUrl: null, sourceUpdatedAt: null,
    sourceGameVersion: gameVersion, isLootable: null, isCraftable: null, acquisition: [], crafting: null,
    requiredBy: [], rewardedBy: [], ...extras,
  };
}
const entry = ({ id, name, category }: ItemRecord): TradeEntry => ({
  id, name, category, quantity: 1, unit: "x", isBlueprint: false, isGameBound: false,
});
function trade(id: string, zh: string, en: string, inputs: ItemRecord[], reward: ItemRecord): Trade {
  const title = name(zh, en);
  const relation = { tradeId: id, tradeName: title, quantity: 1, unit: "x" };
  for (const input of inputs) input.requiredBy.push(relation);
  reward.rewardedBy.push(relation);
  return {
    id, name: title, debugName: id, category: reward.category, status: "active", gameVersion,
    minReputation: null, reputationGain: null, station: { zh: null, en: null, status: "missing" },
    requirements: inputs.map(entry), rewards: [entry(reward)], hasBlueprint: false, sourceUrls: [],
    sourceUpdatedAt: null, fetchedAt: "2026-01-01T00:00:00Z", validationStatus: "verified", conflicts: [],
  };
}
const favor = item("favor", "维科洛人情", "Wikelo Favor", {
  descriptionZh: "<EM4>维科洛人情</EM4>", acquisition: [method("barter", "完成维科洛兑换合同")],
});
const sample = item("sample", null, "RCMBNT-XTL-1", {
  acquisition: [method("mission", "任务：约里特卷宗：海伯利安项目\n地点：玛瑙设施 · 站点-B 实验室\n材料：反应物-01代码 + 催化剂-XTL代码\n产出：RCMBNT-XTL-1")],
});
const pearl = item("pearl", "受辐射的瓦拉卡珍珠（AAA 级）", "Irradiated Valakkar Pearl (Grade AAA)", {
  imagePath: "/images/wiki/irradiated-valakkar-pearl-grade-aaa-community.jpg",
  acquisition: [method("harvest", "已确认地点：样本采集区\nAAA 是稀有等级，不能把 AA 当作 AAA 上交")],
});
const water = item("water", "维斯塔水", "Vestal Water", {
  acquisition: [method("purchase", "可购买地点：十字军探索中心餐饮处")],
});
const crafted = item("crafted", "超材料测试 #146", "Metamaterial Test #146", {
  crafting: {
    sourceUrl: null, gameVersion, craftTimeSeconds: 70, unlocks: [{ title: "Wolf", sourceUrl: "/missions/wolf" }],
    ingredients: [
      { id: "Ti", name: name("钛", "Titanium"), quantity: 2, unit: "SCU", sourceUrl: null },
      { id: "Ri", name: name("愈金", "Riccite"), quantity: 2, unit: "SCU", sourceUrl: null },
      { id: "eye", name: name("约曼迪之眼", "Yormandi Eye"), quantity: 4, unit: "x", sourceUrl: null },
    ],
  },
});
const asgard = item("asgard", "阿斯加德", "Asgard", { category: "ship" });
const scorpius = item("scorpius", "天蝎座", "Scorpius", { category: "ship" });
const armor = item("armor", "护甲", "Armor", { category: "armor" });
export const queryDataset = {
  gameVersion,
  items: [favor, sample, pearl, water, crafted, asgard, scorpius, armor],
  trades: [
    trade("asgard", "阿斯加德战斗改款", "Asgard Fight Mod", [favor, sample], asgard),
    trade("scorpius", "造一个改款天蝎座", "Build a Mod Scorpius", [favor], scorpius),
    trade("armor", "制备护甲", "Armor with Vanduul", [pearl, crafted], armor),
    trade("wolf", "狼", "Extra Special Wolf", [water], favor),
  ],
};
