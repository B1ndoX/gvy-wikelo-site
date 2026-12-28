// Missing supplemental information must not hold back authoritative LIVE facts.
// Existing verified information must not silently disappear during enrichment.
import { remainingUnlocalizedLocationTokens } from "./location-localization.mjs";
import { acceptableLive, isVersionOlder, sameLive } from "./version.mjs";

// A cache miss on every runner must not pin discovery to the same first
// page. Use the existing 6h slot only to break ties without any history.
export function rotateUncached(entries, size, now) {
  if (entries.length <= size) return entries;
  const start = Math.floor(now / 21_600_000) % Math.ceil(entries.length / size) * size;
  return [...entries.slice(start), ...entries.slice(0, start)];
}

// A mission ID that still exists can now reward a different blueprint.
// Compare only Wikelo missions, not the game's other mission providers.
export function blueprintLinks(trades) {
  const byId = new Map(trades.map(t => [t.id, t]));
  const pools = new Map();
  for (const trade of trades) for (const reward of trade.rewards ?? []) {
    if (!reward.isBlueprint) continue;
    if (!pools.has(reward.id)) pools.set(reward.id, new Set());
    pools.get(reward.id).add(trade.id);
  }
  return item => {
    const suffix = /^carryable_2h_(?:cy|sq)_(collectormaterial_\d{3})$/i.exec(item.id)?.[1];
    const expected = pools.get("bp_reward_" + (suffix ?? item.id).toLowerCase());
    const linked = new Set((item.crafting?.unlocks ?? []).map(m => m.sourceUrl?.match(/\/missions\/([^/?#]+)/)?.[1])
      .filter(id => byId.has(id)));
    return { expected, matches: expected ? expected.size === linked.size && [...expected].every(id => linked.has(id))
      : linked.size === 0 };
  };
}

export function pendingRecipes(trades, items, live) {
  const links = blueprintLinks(trades);
  return items.filter(item => {
    const { expected, matches } = links(item);
    return Boolean(item.isCraftable || item.crafting || expected) &&
      (!sameLive(item.crafting?.gameVersion, live) || !matches);
  }).map(i => i.id).sort();
}

export function localizationGaps(trades, items) {
  const fallback = name => name?.localizationSource === "english_fallback";
  const gaps = [
    { code: "trade-localization-fallback", ids: trades.filter(trade => fallback(trade.name)).map(trade => trade.id) },
    { code: "item-localization-fallback", ids: items.filter(item => fallback(item.name)).map(item => item.id) },
    { code: "crafting-ingredient-localization-fallback", ids: items.flatMap(item => (item.crafting?.ingredients ?? [])
      .filter(ingredient => fallback(ingredient.name)).map(ingredient => `${item.id}:${ingredient.id || ingredient.name.en}`)) },
  ].filter(gap => gap.ids.length);
  const locations = items.flatMap(item => (item.acquisition ?? []).flatMap(method => {
    const tokens = remainingUnlocalizedLocationTokens(`${method.label ?? ""} ${method.location ?? ""}`);
    return tokens.length ? [{ id: item.id, tokens }] : [];
  }));
  if (locations.length) gaps.push({ code: "untranslated-public-location", entries: locations });
  return gaps;
}

export function hasSourcedAcquisition(item) {
  return (item.acquisition ?? []).some(method => method.type !== "unknown" && Boolean(method.sourceUrl));
}

export function supplementalAuditIssues(trades, items, requirements) {
  const errors = [], warnings = localizationGaps(trades, items);
  const fallbackNames = [...trades, ...items, ...items.flatMap(item => item.crafting?.ingredients ?? [])];
  const invalid = fallbackNames.filter(entry => entry.name.localizationSource === "english_fallback" && !entry.name.en?.trim());
  if (invalid.length) errors.push({ code: "missing-english-fallback-name", ids: invalid.map(entry => entry.id) });
  const unknown = requirements.filter(item => !item.acquisition.length || item.acquisition.some(method => method.type === "unknown"));
  if (unknown.length) warnings.push({ code: "unknown-requirement-acquisition", ids: unknown.map(item => item.id) });
  const misleading = items.filter(item => item.acquisition.some(method => method.type === "unknown"
    && (method.label !== "获取方式暂无" || method.location !== "具体获取路径暂无" || method.price !== null || method.currency !== null)));
  if (misleading.length) errors.push({ code: "misleading-unknown-acquisition", ids: misleading.map(item => item.id) });
  const unsourced = requirements.filter(item => item.acquisition.some(method => method.type !== "unknown" && !method.sourceUrl));
  if (unsourced.length) errors.push({ code: "unsourced-requirement-acquisition", ids: unsourced.map(item => item.id) });
  return { errors, warnings };
}

function namesByStableId(trades, items) {
  const names = new Map();
  for (const trade of trades) {
    names.set(`trade:${trade.id}`, trade.name);
    for (const field of ["requirements", "rewards"]) {
      for (const item of trade[field] ?? []) names.set(`trade:${trade.id}:${field}:${item.id}`, item.name);
    }
  }
  for (const item of items) {
    names.set(`item:${item.id}`, item.name);
    for (const ingredient of item.crafting?.ingredients ?? []) {
      names.set(`item:${item.id}:ingredient:${ingredient.id || ingredient.name.en}`, ingredient.name);
    }
  }
  return names;
}

export function detectSupplementRegressions({ previousTrades = [], previousItems = [], trades, items, verifiedUnlocks = new Set(), previousMetadata }) {
  const regressions = [];
  const previousNames = namesByStableId(previousTrades, previousItems);
  for (const [id, name] of namesByStableId(trades, items)) {
    const previous = previousNames.get(id);
    if (previous?.localizationSource && previous.localizationSource !== "english_fallback"
      && (name?.localizationSource === "english_fallback" || (previous.zh && !name?.zh))) {
      regressions.push(`Verified localization lost: ${id}`);
    }
  }
  const present = new Set(items.map(item => item.id));
  for (const trade of trades) {
    for (const entry of [...(trade.requirements ?? []), ...(trade.rewards ?? [])]) {
      if (!present.has(entry.id)) regressions.push(`Referenced item missing: ${entry.id}`);
    }
  }
  const previousById = new Map(previousItems.map(item => [item.id, item]));
  const previousPending = new Set(previousMetadata?.pendingCraftingIds);
  const links = blueprintLinks(trades);
  for (const item of items) {
    const previous = previousById.get(item.id);
    if (!previous) continue; // New items may honestly lack images/routes.
    // Stable objects can have old stamps even after a successful review. A
    // transient API rollback must not hide a recipe verified for this LIVE.
    const confirmed = previousMetadata?.pendingCraftingIds && !previousPending.has(item.id)
      && previous.crafting && sameLive(previousMetadata.gameVersion, trades[0]?.gameVersion);
    if ((acceptableLive(previous.sourceGameVersion) &&
         (!acceptableLive(item.sourceGameVersion) || isVersionOlder(item.sourceGameVersion, previous.sourceGameVersion))) ||
        (confirmed && !sameLive(item.crafting?.gameVersion, previousMetadata.gameVersion))) {
      regressions.push(`Supplement LIVE regressed: ${item.id}`);
    }
    if (confirmed && links(previous).matches && !links(item).matches) {
      regressions.push(`Verified blueprint link lost: ${item.id}`);
    }
    if (previous.imagePath && !item.imagePath) regressions.push(`Verified image lost: ${item.id}`);
    if (hasSourcedAcquisition(previous) && !hasSourcedAcquisition(item)) regressions.push(`Sourced acquisition lost: ${item.id}`);
    const verifiedReduction = !confirmed && verifiedUnlocks.has(item.id) &&
      sameLive(item.crafting?.gameVersion, trades[0]?.gameVersion) &&
      sameLive(item.sourceGameVersion, trades[0]?.gameVersion) &&
      acceptableLive(previous.crafting?.gameVersion) &&
      isVersionOlder(previous.crafting?.gameVersion, item.crafting?.gameVersion) &&
      links(item).matches;
    if (previous.crafting && (!item.crafting ||
      (previous.crafting.ingredients?.length && !item.crafting.ingredients?.length) ||
      (!verifiedReduction && (previous.crafting.unlocks?.length ?? 0) > (item.crafting.unlocks?.length ?? 0)))) {
      regressions.push(`Crafting details lost: ${item.id}`);
    }
    if (hasSourcedAcquisition(item)) {
      // Reward links follow authoritative trades. A newly usable route can replace fallback loot.
      const route = method => method.type === "shop" ? "purchase" : method.type;
      const next = (item.acquisition ?? []).filter(method => method.sourceUrl).map(route);
      const namedShop = method => route(method) === "purchase" && method.sourceUrl && /^可购买地点：\S/.test(method.location);
      if ((previous.acquisition ?? []).some(namedShop) && next.includes("purchase") && !item.acquisition.some(namedShop)) {
        regressions.push(`Purchase locations lost: ${item.id}`);
      }
      for (const method of previous.acquisition ?? []) {
        if (!method.sourceUrl || ["unknown", "wikelo", "loot"].includes(method.type)) continue;
        const index = next.indexOf(route(method));
        if (index < 0) regressions.push(`Acquisition route lost: ${item.id}:${method.type}`);
        else next.splice(index, 1);
      }
    }
    if (previous.descriptionZh && !item.descriptionZh) regressions.push(`Chinese description lost: ${item.id}`);
  }
  return regressions;
}
