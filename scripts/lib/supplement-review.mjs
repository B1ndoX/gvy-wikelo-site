import { blueprintLinks as blueprintTradeLinks, detectSupplementRegressions, hasSourcedAcquisition, rotateUncached } from "./content-policy.mjs";
import { buildItemIndex } from "./enrich.mjs";
import { sha256 } from "./http.mjs";
import { preserveSemanticallyUnchangedEntities, semanticFingerprint } from "./semantic-fingerprint.mjs";
import { assertStableDataset } from "./version-datasets.mjs";
import { sameLive } from "./version.mjs";

const DAY = 86_400_000;

// The last-change version on a reused record is not its last review time.
// Cache only the latter. Reserve slots for regular rotation even during outages.
export function supplementQueue({ items, metadata, trades = [], state, now = Date.now() }) {
  const pending = new Set(metadata.pendingCraftingIds);
  const links = blueprintTradeLinks(trades);
  const attempts = {};
  const urgent = [], regular = [];
  for (const item of items) {
    if (item.id.startsWith("bp_reward_") || item.category === "blueprint") continue;
    const key = sha256(JSON.stringify([metadata.gameVersion, item.id, item.name.en]));
    const conflict = !links(item).matches;
    const priority = conflict || pending.has(item.id) || !item.sourceGameVersion ||
      (item.isCraftable && !item.crafting) || (item.requiredBy.length && !hasSourcedAcquisition(item));
    const last = state?.[key];
    if (Number.isFinite(last) && last > 0 && last <= now) {
      attempts[key] = last;
      if (now - last < (priority ? DAY : 7 * DAY)) continue;
    }
    (priority ? urgent : regular).push({ key, id: item.id, last: attempts[key] ?? 0, conflict });
  }
  const oldest = (a, b) => a.last - b.last || Number(b.conflict) - Number(a.conflict) || a.id.localeCompare(b.id, "en");
  urgent.sort(oldest);
  regular.sort(oldest);
  const prioritySlots = Math.min(8, urgent.length);
  const cold = !Object.keys(attempts).length;
  let priority = urgent;
  if (cold && urgent.length > 8) {
    const conflicts = urgent.filter(row => row.conflict);
    const gaps = urgent.filter(row => !row.conflict);
    const reserved = Math.min(gaps.length ? 6 : 8, conflicts.length);
    const first = rotateUncached(conflicts, reserved || 1, now);
    priority = [...first.slice(0, reserved), ...rotateUncached(gaps, 8 - reserved || 1, now), ...first.slice(reserved)];
  }
  const routine = cold ? rotateUncached(regular, 12 - prioritySlots, now) : regular;
  return { attempts, batch: [...priority.slice(0, prioritySlots), ...routine, ...priority.slice(prioritySlots)].slice(0, 12) };
}

export async function reviewSupplements({ baseline, localization, acquisitionOverrides, batch, attempts,
  now = Date.now(), enrich = buildItemIndex, checkLinks, budget = AbortSignal.timeout(35_000) }) {
  assertStableDataset(baseline);
  const { tradeDocument: { trades, gameVersion }, itemDocument, metadata, versionedData } = baseline;
  const previous = itemDocument.items;
  const pending = new Set(metadata.pendingCraftingIds);
  const verifiedUnlocks = new Set();
  // Finish the current group, but don't start the next one on a slow Wiki.
  // Unstarted items retain their place and cooldown; link review is independent.
  const rows = [];
  let started = 0;
  while (started < batch.length && !budget.aborted) {
    const group = batch.slice(started, started + 8);
    rows.push(...await enrich({ trades, localization, acquisitionOverrides, previousItems: previous,
      onlyIds: new Set(group.map(entry => entry.id)), wikiImages: { items: [] }, verifiedUnlocks }));
    started += group.length;
  }
  if (started < batch.length) console.warn("Deferred slow supplement queue:", batch.length - started);
  const candidates = new Map(rows.map(row => [row.id, row]));
  const next = new Map();
  const outcomes = [];
  const links = blueprintTradeLinks(trades);
  const state = { ...attempts };
  for (const { id, key } of batch.slice(0, started)) {
    const before = previous.find(item => item.id === id);
    const row = candidates.get(id);
    if (!before || !row) throw new Error("Missing supplement identity: " + id);
    state[key] = now;
    // Only copy verified supplemental fields. Never import a title, image,
    // trade or relationship from this pass, even if another source changed.
    const candidate = { ...before, acquisition: row.acquisition, crafting: row.crafting,
      ...(row.missionItemId && { missionItemId: row.missionItemId }),
      sourceUrl: row.sourceUrl, sourceGameVersion: row.sourceGameVersion, sourceUpdatedAt: row.sourceUpdatedAt,
      descriptionZh: row.descriptionZh, isCraftable: row.isCraftable, isLootable: row.isLootable };
    if (!sameLive(candidate.sourceGameVersion, gameVersion) ||
        ((candidate.isCraftable || candidate.crafting || pending.has(id)) && !sameLive(candidate.crafting?.gameVersion, gameVersion)) ||
        !links(candidate).matches || !hasSourcedAcquisition(candidate)) {
      outcomes.push({ id, status: "pending" });
      continue;
    }
    const regressions = detectSupplementRegressions({ previousItems: [before], previousMetadata: metadata, trades,
      items: previous.map(item => item.id === id ? candidate : item), verifiedUnlocks });
    if (regressions.length) {
      outcomes.push({ id, status: "retained", regressions });
      continue;
    }
    const [stable] = preserveSemanticallyUnchangedEntities([before], [candidate]);
    const resolved = pending.delete(id);
    const changed = resolved || stable !== before;
    if (changed) next.set(id, resolved ? candidate : stable);
    outcomes.push({ id, status: changed ? "updated" : "unchanged" });
  }
  const items = previous.map(item => next.get(item.id) ?? item);
  const pendingCraftingIds = [...pending].sort();
  const blueprintLinks = checkLinks
    ? await checkLinks({ gameVersion, items, pendingCraftingIds, previousItems: previous }, metadata.blueprintLinks)
    : metadata.blueprintLinks;
  const generatedAt = new Date(now).toISOString();
  const sourceFingerprint = semanticFingerprint({ gameVersion, trades, items, pendingCraftingIds, blueprintLinks,
    localizationDictionary: baseline.localization.entries });
  if (sourceFingerprint === metadata.sourceFingerprint) return { state, outcomes };
  const documents = {
    metadata: { ...metadata, generatedAt, sourceFingerprint, pendingCraftingIds, blueprintLinks },
    itemDocument: next.size ? { ...itemDocument, generatedAt, items } : itemDocument,
    versionedData: next.size ? { ...versionedData, generatedAt, datasets: [{ ...versionedData.datasets[0], generatedAt, items }] } : versionedData,
  };
  assertStableDataset({ ...baseline, ...documents });
  return { state, outcomes, documents };
}
