import { describe, expect, it } from "vitest";
import { blueprintRewardNames, formatVersion, primaryRewardFor } from "../src/lib/display";
import { queryDataset } from "./fixtures/query-data";

describe("primary reward", () => {
  const bonus = queryDataset.trades[2].rewards[0];
  const vehicle = { ...queryDataset.trades[0].rewards[0], category: "vehicle" };
  const blueprint = { ...vehicle, id: "plan", isBlueprint: true };

  it.each(["ship", "ground_vehicle"])("selects the first physical vehicle for %s", category => {
    const rewards = [bonus, blueprint, vehicle, { ...vehicle, id: "second" }];
    expect(primaryRewardFor({ category, rewards })).toBe(vehicle);
    expect(rewards[0]).toBe(bonus);
  });

  it("keeps the original first reward outside vehicle contracts and handles empty contracts", () => {
    expect(primaryRewardFor({ category: "gear", rewards: [bonus, vehicle] })).toBe(bonus);
    expect(primaryRewardFor({ category: "ship", rewards: [bonus, blueprint] })).toBe(bonus);
    expect(primaryRewardFor({ category: "food", rewards: [] })).toBeUndefined();
  });
});

it("does not infer a blueprint name from stale, ambiguous, pending or disconnected outputs", () => {
  const blueprintId = "09147d2c-dd24-49dc-9033-37b1305edc4b";
  const tradeId = "95e5143f-2d38-4001-afcd-8b8dded49016";
  const output = structuredClone(queryDataset.items.find(i => i.id === "crafted")!);
  output.crafting!.blueprintId = blueprintId;
  const reward = { ...output, category: "blueprint", id: "bp_reward_example", crafting: null,
    name: { ...output.name, zh: "蓝图", en: "Blueprint" }, rewardedBy: [{ ...output.requiredBy[0], tradeId }] };
  const links = { gameVersion: queryDataset.gameVersion, missions: { [tradeId]: { title: "Mission" } },
    items: { [output.id]: { blueprintId, unlocks: [tradeId] }, [reward.id]: { blueprintId, unlocks: [tradeId] } } };
  const items = [output, reward];
  expect(blueprintRewardNames(items, links, new Set()).get(reward.id)?.zh).toBe("超材料测试 #146 蓝图");
  expect(blueprintRewardNames(items, links, new Set([output.id])).size).toBe(0);
  expect(blueprintRewardNames([...items, { ...output, id: "other" }], links, new Set()).size).toBe(0);
  expect(blueprintRewardNames(items, { ...links, gameVersion: "1.0.0 LIVE.2" }, new Set()).size).toBe(0);
  links.items[output.id].unlocks = [];
  expect(blueprintRewardNames(items, links, new Set()).size).toBe(0);
});

describe("public version labels", () => {
  it("keeps the release channel while hiding internal build numbers", () => {
    expect(formatVersion("4.9.0 LIVE.12344265")).toBe("4.9.0 LIVE");
  });
});
