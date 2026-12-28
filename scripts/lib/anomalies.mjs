import { isVersionOlder } from "./version.mjs";
import { vehicleRewards } from "../../src/lib/display.ts";

export function detectDataAnomalies({ previousTrades, trades, gameVersion }) {
  const anomalies = [];
  if (previousTrades?.trades?.length && trades.length < previousTrades.trades.length * 0.85) {
    anomalies.push(`Trade count dropped from ${previousTrades.trades.length} to ${trades.length}`);
  }
  if (previousTrades?.gameVersion && isVersionOlder(gameVersion, previousTrades.gameVersion)) {
    anomalies.push(`Version regressed from ${previousTrades.gameVersion} to ${gameVersion}`);
  }
  // New English-only LIVE records lower aggregate coverage without losing any
  // translation. refresh-data compares existing names by stable ID instead.
  const priorCosts = new Set(previousTrades?.trades?.filter(trade => trade?.requirements?.length).map(trade => trade.id));
  const lostCosts = trades.filter(trade => priorCosts.has(trade.id) && !trade.requirements?.length);
  if (lostCosts.length) anomalies.push("All requirements disappeared for: " + lostCosts.map(trade => trade.id).join(", "));
  // Bonuses, blueprints and reputation can survive a truncated vehicle reward.
  const priorVehicles = new Set(previousTrades?.trades?.filter(trade =>
    trade?.status === "active" && vehicleRewards(trade).length).map(trade => trade.id));
  const lostVehicles = trades.filter(trade => priorVehicles.has(trade.id) && trade.status === "active" &&
    (trade.category === "ship" || trade.category === "ground_vehicle") && !vehicleRewards(trade).length);
  if (lostVehicles.length) anomalies.push("Vehicle reward disappeared for: " + lostVehicles.map(trade => trade.id).join(", "));
  const missingRewardRate = trades.length
    ? trades.filter((trade) => !trade.rewards.length && !trade.reputationGain).length / trades.length
    : 1;
  if (missingRewardRate > 0.05) {
    anomalies.push(`Too many records have neither reward items nor reputation: ${(missingRewardRate * 100).toFixed(1)}%`);
  }
  return anomalies;
}

export function blockingRefreshReasons(anomalies, sourceStatus) {
  return [
    ...anomalies,
    ...sourceStatus
      .filter((source) => source.status === "partial" || source.status === "failed")
      .map((source) => `${source.url}: ${source.status}`),
  ];
}
