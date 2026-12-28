import { sameLive } from "./version.mjs";

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const missionId = url => /^https:\/\/api\.star-citizen\.wiki\/missions\/([a-f0-9-]+)$/.exec(url)?.[1];
const clean = value => {
  const title = value?.replace(/\s*\[蓝图\]\s*$/, "").trim();
  return title && !/[[\]{}<>@\u0000-\u001f]/.test(title) && title.length <= 180 ? title : null;
};

// The destination is authoritative for link availability only. Never import
// its recipe, rewards, or counts into the Wikelo dataset.
export function linkIndex(data, { gameVersion, items, pendingCraftingIds = [] }) {
  if (!sameLive(data.version, gameVersion) || data.releaseChannel !== "LIVE" ||
      !data.records?.length || data.records.length !== data.counts?.blueprints ||
      !sameLive(data.missionRewards?.version, gameVersion) ||
      !Object.keys(data.missionRewards?.missions ?? {}).length) throw new Error("Mismatched or incomplete blueprint index");
  const rewards = data.missionRewards.missions;
  const byId = new Map(), pools = new Map(), missions = new Map();
  for (const record of data.records) {
    if (!uuid.test(record.id) || byId.has(record.id) || !record.name) throw new Error("Invalid blueprint ID");
    byId.set(record.id, record);
    for (const source of record.sources) {
      if (source.missions.length !== source.missionCount) throw new Error("Incomplete mission list");
      const pool = source.poolName?.toLowerCase();
      if (pool) pools.set(pool, pools.has(pool) ? null : { record, source });
      for (const m of source.missions) {
        if (!uuid.test(m.id) || !source.poolId || !rewards[m.id]?.pools?.some(p => p.id === source.poolId && p.trigger === m.trigger)) {
          throw new Error("Inconsistent blueprint mission pool");
        }
        // Only describe recognized dynamic fields. Actual values are filled in by the game.
        const label = clean(m.titleZh?.replace(/\s*\[(地点|目标)\]\s*/g, "指定$1")) || clean(m.title);
        const title = label && /\[(地点|目标)\]/.test(m.titleZh) && clean(m.factionZh)
          ? label + " · " + clean(m.factionZh) : label;
        const entry = { title, ...(["accept", "complete"].includes(m.trigger) && { trigger: m.trigger }) };
        const prev = missions.get(m.id);
        const conflict = prev === null || (prev && (prev.title !== title || prev.trigger !== entry.trigger));
        missions.set(m.id, conflict ? null : entry);
      }
    }
  }
  const pending = new Set(pendingCraftingIds);
  const result = { gameVersion, items: {}, missions: {} };
  for (const item of items) {
    const links = {}, unlocks = new Set(), routes = new Set();
    const add = (ids, id) => {
      const m = missions.get(id);
      if (!m?.title) return;
      result.missions[id] = m;
      ids.add(id);
    };
    const record = byId.get(item.crafting?.blueprintId);
    if (!pending.has(item.id) && record && record.name === item.name.en) {
      links.blueprintId = record.id;
      const allowed = new Set(record.sources.flatMap(s => s.missions.map(m => m.id)));
      for (const u of item.crafting.unlocks) {
        const id = missionId(u.sourceUrl);
        if (allowed.has(id)) add(unlocks, id);
      }
    }
    const pool = item.id.startsWith("bp_reward_") && pools.get(item.id);
    if (pool && !pending.has(item.id) && item.rewardedBy.length && item.rewardedBy.every(r => pool.source.missions.some(m => m.id === r.tradeId))) {
      links.blueprintId = pool.record.id;
      for (const r of item.rewardedBy) add(unlocks, r.tradeId);
    }
    for (const method of item.acquisition) {
      if (method.type !== "mission") continue;
      add(routes, missionId(method.sourceUrl));
      if (!uuid.test(item.missionItemId)) continue;
      for (const [id, reward] of Object.entries(rewards)) {
        if (reward.items?.some(r => r.entityClass === item.missionItemId && r.name === item.name.en && Number(r.amount) > 0)) add(routes, id);
      }
    }
    if (unlocks.size) links.unlocks = [...unlocks].sort();
    if (routes.size) links.missions = [...routes].sort();
    if (Object.keys(links).length) result.items[item.id] = links;
  }
  return result;
}

export async function reviewLinks(inputs, previous, request = fetch) {
  const retained = previous?.gameVersion === inputs.gameVersion ? previous : undefined;
  try {
    const response = await request("https://lantu.gvyvoyagers.vip/data/blueprint-index.json", {
      redirect: "error", signal: AbortSignal.timeout(15_000), headers: { accept: "application/json" },
    });
    if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) throw new Error("Invalid blueprint response");
    const data = await response.json();
    if ((data.version && !sameLive(data.version, inputs.gameVersion)) ||
        (data.releaseChannel && data.releaseChannel !== "LIVE") ||
        (data.missionRewards?.version && !sameLive(data.missionRewards.version, inputs.gameVersion))) {
      console.warn("Blueprint site not on target LIVE; hiding links until retry");
      return;
    }
    const result = linkIndex(data, inputs);
    if (!Object.keys(result.items).length && Object.keys(retained?.items ?? {}).length) {
      throw new Error("Unexpected empty blueprint links");
    }
    console.log("Checked blueprint links:", Object.keys(result.items).length, "items,", Object.keys(result.missions).length, "missions");
    return result;
  } catch (error) {
    console.warn("Blueprint links unavailable; retry next round:", String(error));
    if (!retained) return;
    // Do not carry an old target onto a changed item when the index is down.
    const keep = inputs.items.filter(item => {
      const old = retained.items[item.id];
      if (!old || inputs.pendingCraftingIds?.includes(item.id)) return false;
      return inputs.previousItems?.find(i => i.id === item.id) === item;
    });
    const items = Object.fromEntries(keep.map(i => [i.id, retained.items[i.id]]));
    const ids = new Set(Object.values(items).flatMap(i => [...i.unlocks ?? [], ...i.missions ?? []]));
    return { ...retained, items, missions: Object.fromEntries([...ids].map(id => [id, retained.missions[id]])) };
  }
}
