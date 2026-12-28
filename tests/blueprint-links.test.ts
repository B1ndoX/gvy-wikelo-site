import { describe, expect, it, vi } from "vitest";
import { linkIndex, reviewLinks } from "../scripts/lib/blueprint-links.mjs";

const gameVersion = "5.1.0 LIVE.42";
const uuid = (n: number) => "aeacdf28-602e-420a-99e6-00000000000" + n;
const url = (n: number) => "https://api.star-citizen.wiki/missions/" + uuid(n);
const item = {
  id: "test", name: { en: "Material" }, missionItemId: uuid(4),
  crafting: { blueprintId: uuid(1), unlocks: [{ sourceUrl: url(2) }, { sourceUrl: url(7) }] },
  acquisition: [{ type: "mission", sourceUrl: "https://example.com/missions/" + uuid(2) }],
};
const pool = { id: "bp_reward_test", name: { en: "Test" }, acquisition: [],
  rewardedBy: [{ tradeId: uuid(2), tradeName: { en: "Mission" } }] };
const input = { gameVersion, items: [item, pool] };
function fixture() {
  const missions = [2, 3, 7].map(n => ({ id: uuid(n), titleZh: n === 3 ? "在 [地点] 防守" : "解锁", trigger: "accept" }));
  const record = { id: uuid(1), name: item.name.en, sources: [
    { poolName: "BP_REWARD_TEST", poolId: "a", missionCount: 2, missions: missions.slice(0, 2) },
  ] };
  const other = { id: uuid(5), name: "Other", sources: [
    { poolName: "different", poolId: "b", missionCount: 1, missions: missions.slice(2) },
  ] };
  const rewards = Object.fromEntries(missions.map((m, index) => [m.id, {
    pools: [{ id: index === 2 ? "b" : "a", trigger: "accept" }],
    items: index === 1 ? [{ entityClass: uuid(4), name: item.name.en, amount: 2 }] : [],
  }]));
  return { version: "5.1.0-live.42", releaseChannel: "LIVE", counts: { blueprints: 2 },
    records: [record, other], missionRewards: { version: gameVersion, missions: rewards } };
}

describe("exact LIVE blueprint and mission targets", () => {
  it("checks each source separately and distinguishes unlocks from acquiring the item", () => {
    const data = fixture();
    const index = linkIndex(data, input);
    expect(index.items.test).toEqual({ blueprintId: uuid(1), unlocks: [uuid(2)], missions: [uuid(3)] });
    expect(index.items[pool.id]).toEqual({ blueprintId: uuid(1), unlocks: [uuid(2)] });
    expect(index.missions[uuid(3)]).toEqual({ title: "在指定地点防守", trigger: "accept" });
    data.records.reverse();
    expect(linkIndex(data, input)).toEqual(index);
  });

  it("never infers from an English name, ambiguous pool, or a mission outside the recipe", () => {
    const data = fixture();
    data.records[0].name = "Variant";
    data.records[1].name = "Material";
    data.records[1].sources[0].poolName = pool.id;
    data.missionRewards.missions[uuid(3)].items[0].entityClass = uuid(6);
    expect(linkIndex(data, input).items).toEqual({});
    expect(linkIndex(fixture(), { ...input, pendingCraftingIds: ["test"] }).items.test).toEqual({ missions: [uuid(3)] });
  });

  it("rejects contradictory pools, duplicates and incomplete records", () => {
    const data = fixture();
    data.missionRewards.missions[uuid(2)].pools[0].id = "b";
    expect(() => linkIndex(data, input)).toThrow(/mission pool/);
    const duplicate = fixture();
    duplicate.records[1].id = duplicate.records[0].id;
    expect(() => linkIndex(duplicate, input)).toThrow(/blueprint ID/);
    expect(() => linkIndex({ ...fixture(), records: [] }, input)).toThrow(/incomplete/);
  });

  it("labels dynamic targets without inventing a name and hides unknown placeholders", () => {
    const data = fixture();
    const mission = data.records[0].sources[0].missions[0];
    mission.titleZh = "通缉：[目标] [蓝图]";
    expect(linkIndex(data, input).missions[uuid(2)].title).toBe("通缉：指定目标");
    mission.titleZh = "[未知变量]";
    expect(linkIndex(data, input).missions[uuid(2)]).toBeUndefined();
  });

  it("hides targets if either published version disagrees, and recovers on the next check", async () => {
    const previous = linkIndex(fixture(), input);
    const data = fixture();
    const request = async () => Response.json(data);
    data.missionRewards.version = "5.1.0-LIVE.43";
    expect(await reviewLinks(input, previous, request)).toBeUndefined();
    data.missionRewards.version = gameVersion;
    data.releaseChannel = "EPTU";
    expect(await reviewLinks(input, previous, request)).toBeUndefined();
    data.releaseChannel = "LIVE";
    expect(await reviewLinks(input, undefined, request)).toEqual(previous);
  });

  it("preserves only unchanged verified identities during outages or partial dumps", async () => {
    const previous = linkIndex(fixture(), input);
    const args = { ...input, previousItems: input.items };
    const fail = vi.fn(async () => { throw new Error("timeout"); });
    expect(await reviewLinks(args, previous, fail)).toEqual(previous);
    const partial = fixture();
    partial.missionRewards.missions = {};
    expect(await reviewLinks(args, previous, async () => Response.json(partial))).toEqual(previous);
    expect((await reviewLinks({ ...args, items: [{ ...item }, pool] }, previous, fail)).items).toEqual({
      [pool.id]: previous.items[pool.id],
    });
    expect(await reviewLinks({ ...args, gameVersion: "5.2.0 LIVE.44" }, previous, fail)).toBeUndefined();
  });
});
