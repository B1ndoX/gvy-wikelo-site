// Missing supplemental information must not hold back authoritative LIVE facts.
// Existing verified information must not silently disappear during enrichment.
import { remainingUnlocalizedLocationTokens } from "./location-localization.mjs";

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

export function detectSupplementRegressions({ previousTrades = [], previousItems = [], trades, items }) {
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
  for (const item of items) {
    const previous = previousById.get(item.id);
    if (!previous) continue; // New items may honestly lack images/routes.
    if (previous.imagePath && !item.imagePath) regressions.push(`Verified image lost: ${item.id}`);
    if (hasSourcedAcquisition(previous) && !hasSourcedAcquisition(item)) regressions.push(`Sourced acquisition lost: ${item.id}`);
    if (previous.crafting && (!item.crafting ||
      (previous.crafting.ingredients?.length && !item.crafting.ingredients?.length) ||
      (previous.crafting.unlocks?.length ?? 0) > (item.crafting.unlocks?.length ?? 0))) {
      regressions.push(`Crafting details lost: ${item.id}`);
    }
    if (hasSourcedAcquisition(item)) {
      // Reward links follow authoritative trades. A newly usable route can replace fallback loot.
      const route = method => method.type === "shop" ? "purchase" : method.type;
      const next = (item.acquisition ?? []).filter(method => method.sourceUrl).map(route);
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
