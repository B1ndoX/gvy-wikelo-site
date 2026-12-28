import type { ItemRecord, LocalizedName, Metadata, Trade } from "../types";

export const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

// Use the verified link only as a join key. The name must come from this
// LIVE's own unique recipe output, not a pool suffix or an external title.
export function blueprintRewardNames(items: ItemRecord[], links: Metadata["blueprintLinks"], pending: Set<string>) {
  const result = new Map<string, LocalizedName>();
  if (!links) return result;
  const outputs = new Map<string, ItemRecord | null>();
  for (const item of items) {
    const id = item.crafting?.blueprintId;
    if (id) outputs.set(id, outputs.has(id) ? null : item);
  }
  for (const item of items) {
    if (item.category !== "blueprint" || !item.id.startsWith("bp_reward_") || pending.has(item.id) ||
        item.name.en !== "Blueprint" || (item.name.zh && item.name.zh !== "蓝图")) continue;
    const pool = links.items[item.id];
    const id = pool?.blueprintId;
    if (!id || !uuid.test(id) || !item.rewardedBy.length) continue;
    const output = outputs.get(id);
    if (!output || pending.has(output.id) || output.crafting?.gameVersion?.replace("-LIVE.", " LIVE.") !== links.gameVersion) continue;
    const recipe = links.items[output.id];
    if (recipe?.blueprintId !== id || !item.rewardedBy.every(({ tradeId }) =>
      uuid.test(tradeId) && links.missions[tradeId]?.title && pool.unlocks?.includes(tradeId) && recipe.unlocks?.includes(tradeId))) continue;
    result.set(item.id, {
      ...item.name,
      zh: output.name.zh && item.name.zh ? output.name.zh + " " + item.name.zh : null,
      en: output.name.en + " " + item.name.en,
    });
  }
  return result;
}

type RewardList = Pick<Trade, "category" | "rewards">;

export function vehicleRewards(trade: RewardList) {
  if (trade.category !== "ship" && trade.category !== "ground_vehicle") return [];
  return trade.rewards.filter(reward => reward.category === "vehicle" && !reward.isBlueprint);
}

// A vehicle contract may list its bonus gear before the actual vehicle.
export function primaryRewardFor(trade: RewardList) {
  return vehicleRewards(trade)[0] ?? trade.rewards[0];
}

export function primaryName(name: LocalizedName) {
  return name.zh || name.en;
}

export function secondaryName(name: LocalizedName) {
  return name.zh && name.zh.trim().toLowerCase() !== name.en.trim().toLowerCase() ? name.en : null;
}

export function formatAmount(amount: number) {
  return Number.isInteger(amount) ? String(amount) : amount.toLocaleString("zh-CN", { maximumFractionDigits: 3 });
}

export function formatVersion(version: string) {
  return version.replace(/[-\s]*LIVE\.(\d+)$/i, " LIVE").replace(/\s+/g, " ").trim();
}

export function formatDate(value: string | null) {
  if (!value) return "暂无";
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Shanghai",
  }).format(new Date(value));
}

export function formatUpdateLabel(value: string | null) {
  if (!value || Number.isNaN(Date.parse(value))) return "更新时间暂无";
  const parts = new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Shanghai",
  }).formatToParts(new Date(value));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value ?? "";
  return `更新 ${part("year")}/${part("month")}/${part("day")} ${part("hour")}:${part("minute")}`;
}

export const reputationLabels: Record<string, string> = {
  "New Customer": "新顾客",
  "Very Good Customer": "非常好的顾客",
  "Very Best Customer": "最好的顾客",
};

export function reputationLabel(value: string | null) {
  if (value === null) return "无";
  return reputationLabels[value] ?? value;
}
