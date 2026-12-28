import {
  CheckCircle2,
  ChevronRight,
  Clock3,
  ExternalLink,
  Maximize2,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import metadataJson from "./data/generated/metadata.json";
import versionedDataJson from "./data/generated/versioned-data.json";
import { CustomSelect, type SelectOption } from "./components/CustomSelect";
import { ItemImage } from "./components/ItemImage";
import { useDialogFocus } from "./lib/useDialogFocus";
import { blueprintRewardNames, formatAmount, formatUpdateLabel, formatVersion, primaryName, primaryRewardFor, reputationLabel, secondaryName, uuid, vehicleRewards } from "./lib/display";
import type { Crafting, ItemRecord, Metadata, Trade, TradeEntry, VersionedData } from "./types";

const versionedData = versionedDataJson as VersionedData;
const metadata = metadataJson as Metadata;
const activeDataset = versionedData.datasets.find((dataset) => /\bLIVE\.\d+$/i.test(dataset.gameVersion));
const pendingCraftingIds = new Set(metadata.pendingCraftingIds);
const blueprintLinks = metadata.blueprintLinks?.gameVersion === activeDataset?.gameVersion &&
  metadata.gameVersion === activeDataset?.gameVersion ? metadata.blueprintLinks : undefined;

// Derive one public view for search, cards and dialogs. Preserve the original
// records, including any last verified recipe retained for the next refresh.
const sourceItems = activeDataset?.items ?? [];
const rewardNames = blueprintRewardNames(sourceItems, blueprintLinks, pendingCraftingIds);
const allTrades = (activeDataset?.trades ?? []).map(trade => ({
  ...trade,
  rewards: trade.rewards.map(reward => {
    const name = reward.isBlueprint && rewardNames.get(reward.id);
    return name ? { ...reward, name } : reward;
  }),
}));
const availableTrades = allTrades.filter(trade => trade.status === "active");
const tradeIndex = new Map(allTrades.map(trade => [trade.id, trade]));
const items = sourceItems.map(item => {
  const name = rewardNames.get(item.id);
  if (name) return { ...item, name };
  const vehicleCategories = new Set(item.rewardedBy.flatMap(({ tradeId }) => {
    const trade = tradeIndex.get(tradeId);
    return trade && vehicleRewards(trade).some(reward => reward.id === item.id)
      ? [trade.category] : [];
  }));
  const category = vehicleCategories.size === 1 ? [...vehicleCategories][0] : item.category;
  if (pendingCraftingIds.has(item.id)) {
    const acquisition = item.acquisition.filter(method => method.type !== "craft" && method.type !== "unknown");
    return { ...item, category, crafting: null, acquisition };
  }
  return category === item.category ? item : { ...item, category };
});

const sortOptions: SelectOption[] = [
  { value: "recommended", label: "推荐排序" },
  { value: "name", label: "名称" },
  { value: "reputation", label: "声望" },
  { value: "quantity", label: "需求数量" },
];

function categoryLabel(value: string) {
  const map: Record<string, string> = {
    ship: "飞船",
    vehicle: "载具",
    ground_vehicle: "地面载具",
    weapon: "武器",
    armor: "护甲",
    gear: "装备",
    favor: "维科洛人情",
    introduction: "引导合同",
    food: "食品",
    other: "其他",
    item: "物品",
    misc: "物品",
    component: "组件",
    blueprint: "蓝图",
    "fps weapon": "武器",
    "weapon gun": "武器",
    "weapon attachment": "武器配件",
    "helmet (armor)": "头盔",
    "arms (armor)": "臂甲",
    "torso (armor)": "胸甲",
    "legs (armor)": "腿甲",
    "backpack (armor)": "背包",
    "undersuit (armor)": "飞行服",
    cargo: "货物",
    "removable chip": "数据芯片",
    "inventory container": "任务物品",
    drink: "饮品",
    currency: "货币",
    "noitem vehicle": "载具",
    transporter: "运输器",
  };
  return map[value.toLowerCase()] ?? value;
}

const categoryOrder = ["ship", "ground_vehicle", "armor", "weapon", "gear", "favor", "introduction", "food"];
function normalizedSearch(value: string) {
  return value.trim().toLocaleLowerCase("zh-CN");
}

function cleanGameMarkup(value: string) {
  return value.replace(/<\/?[A-Z][A-Z0-9_]*>/gi, "").trim();
}

function imageKindLabel(kind: ItemRecord["imageKind"]) {
  if (kind === "base_model") return "参考图";
  return null;
}

function reputationRank(value: string | null) {
  const order = [null, "New Customer", "Very Good Customer", "Very Best Customer"];
  const index = order.indexOf(value);
  return index === -1 ? order.length : index;
}

function entrySearchText(entry: TradeEntry) {
  return `${entry.name.zh ?? ""} ${entry.name.en} ${entry.id} ${entry.category}`.toLocaleLowerCase("zh-CN");
}

function acquisitionLocations(item: ItemRecord) {
  return normalizedSearch(item.acquisition.flatMap(({ type, location }) => {
    if (!location) return [];
    if (type === "purchase") return [location];
    // Mission and gathering instructions also contain recipes, rewards and amounts.
    return location.split("\n").filter(line => /^(?:地点|优先地点|已报告地点|已确认地点|矿点|路线)：/.test(line));
  }).join(" "));
}

function readableUnit(unit: string) {
  return unit === "x" ? "个" : unit;
}

type MediaShape = "landscape" | "portrait" | "square";

type ExpandedImage = {
  src: string;
  alt: string;
};

function preferredMediaShape(category: string | null | undefined): MediaShape {
  const value = category?.toLocaleLowerCase("en-US") ?? "";
  if (/armor|helmet|arms|torso|legs|backpack|undersuit/.test(value)) return "portrait";
  if (/ship|vehicle|weapon|gun|attachment|cargo|transporter|currency|ground|地面|打击/.test(value)) return "landscape";
  return "square";
}

export function sourceAwareMediaShape(preferred: MediaShape, width: number, height: number): MediaShape {
  if (!width || !height) return preferred;
  const ratio = width / height;
  if (preferred === "landscape" && ratio >= 1.2) return "landscape";
  if (ratio >= 1.48) return "landscape";
  if (ratio <= 0.72) return "portrait";
  return preferred === "landscape" || preferred === "portrait" ? "square" : preferred;
}

function closeOnBackdrop(event: MouseEvent, close: () => void) {
  if (event.button !== 0 || event.target !== event.currentTarget) return;
  // The default mousedown would blur the opener restored by useDialogFocus.
  event.preventDefault();
  close();
}

export default function App() {
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [rewardCategory, setRewardCategory] = useState("all");
  const [repFilter, setRepFilter] = useState("all");
  const [requirementFilter, setRequirementFilter] = useState("all");
  const [includeInactive, setIncludeInactive] = useState(false);
  const [sort, setSort] = useState("recommended");
  const [selectedTradeId, setSelectedTradeId] = useState("");
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [tradeDetailOpen, setTradeDetailOpen] = useState(false);
  const [expandedImage, setExpandedImage] = useState<ExpandedImage | null>(null);
  const trades = includeInactive ? allTrades : availableTrades;
  const itemById = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);
  const tradeById = useMemo(() => trades === allTrades ? tradeIndex : new Map(trades.map((trade) => [trade.id, trade])), [trades]);
  const searchLocations = useMemo(() => new Map(items.map(item => [item.id, acquisitionLocations(item)])), [items]);
  const repOptions = useMemo<SelectOption[]>(() => [
    { value: "all", label: "全部声望" },
    { value: "none", label: "无要求" },
    ...Array.from(new Set(trades.map((trade) => trade.minReputation).filter((value): value is string => value !== null)))
      .sort((a, b) => reputationRank(a) - reputationRank(b))
      .map((value) => ({ value, label: reputationLabel(value) })),
  ], [trades]);
  const categoryTabs = useMemo(() => [
    { value: "all", label: "全部", count: trades.length },
    ...categoryOrder.map((category) => ({
      value: category,
      label: categoryLabel(category),
      count: trades.filter((trade) => trade.category === category).length,
    })),
  ], [trades]);

  const requirementOptions = useMemo<SelectOption[]>(() => {
    const required = new Map<string, TradeEntry>();
    trades.forEach((trade) => trade.requirements.forEach((entry) => required.set(entry.id, entry)));
    return [
      { value: "all", label: "全部需求物品" },
      ...Array.from(required.values())
        .sort((a, b) => primaryName(a.name).localeCompare(primaryName(b.name), "zh-CN"))
        .map((entry) => ({ value: entry.id, label: primaryName(entry.name) })),
    ];
  }, [trades]);

  const filteredTrades = useMemo(() => {
    const needle = normalizedSearch(query);
    const matchesEntry = (entry: TradeEntry) => entrySearchText(entry).includes(needle)
      || searchLocations.get(entry.id)?.includes(needle);
    const result = trades.filter((trade) => {
      const matchesSearch =
        !needle ||
        `${trade.name.zh ?? ""} ${trade.name.en} ${trade.debugName} ${trade.station.zh ?? ""} ${trade.station.en ?? ""}`
          .toLocaleLowerCase("zh-CN")
          .includes(needle) ||
        trade.requirements.some(matchesEntry) ||
        trade.rewards.some(matchesEntry);
      const matchesRep =
        repFilter === "all" ||
        (repFilter === "none" ? trade.minReputation === null : trade.minReputation === repFilter);
      return (
        matchesSearch &&
        (rewardCategory === "all" || trade.category === rewardCategory) &&
        matchesRep &&
        (requirementFilter === "all" || trade.requirements.some((entry) => entry.id === requirementFilter))
      );
    });

    return result.sort((a, b) => {
      if (sort === "name") return primaryName(a.name).localeCompare(primaryName(b.name), "zh-CN");
      if (sort === "reputation") return reputationRank(a.minReputation) - reputationRank(b.minReputation);
      if (sort === "quantity") {
        for (const unit of ["x", "SCU", "件", "套"]) {
          const total = (trade: Trade) => trade.requirements.reduce((sum, entry) =>
            sum + (entry.unit === unit ? entry.quantity : 0), 0);
          const difference = total(a) - total(b);
          if (difference) return difference;
        }
        return 0;
      }
      const validationRank = { verified: 0, single_source: 1, conflict: 2, pending: 3 };
      return validationRank[a.validationStatus] - validationRank[b.validationStatus];
    });
  }, [query, repFilter, requirementFilter, rewardCategory, sort, trades, searchLocations]);

  const selectedTrade = tradeById.get(selectedTradeId);
  const selectedItem = selectedItemId ? itemById.get(selectedItemId) ?? null : null;
  useDialogFocus(expandedImage ? `image:${expandedImage.src}` : selectedItem ? `item:${selectedItem.id}` : tradeDetailOpen && selectedTrade ? `trade:${selectedTrade.id}` : null);

  useEffect(() => {
    const anyOverlay = Boolean(selectedItem || tradeDetailOpen || expandedImage);
    document.body.classList.toggle("overlay-open", anyOverlay);
    return () => document.body.classList.remove("overlay-open");
  }, [expandedImage, selectedItem, tradeDetailOpen]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      // Holding Enter on an opener must not click the newly focused Close.
      if (event.key === "Enter" && event.repeat && !event.isComposing && event.target instanceof HTMLButtonElement) {
        event.preventDefault();
      }
      if (event.key !== "Escape" || event.repeat || event.isComposing) return;
      if (expandedImage) setExpandedImage(null);
      else if (selectedItemId) setSelectedItemId(null);
      else if (tradeDetailOpen) setTradeDetailOpen(false);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [expandedImage, selectedItemId, tradeDetailOpen]);

  function selectTrade(id: string) {
    setSelectedTradeId(id);
    setSelectedItemId(null);
    setTradeDetailOpen(true);
  }

  function clearSearch() {
    setQuery("");
    searchRef.current?.focus();
  }

  function resetFilters() {
    clearSearch();
    setRewardCategory("all");
    setRepFilter("all");
    setRequirementFilter("all");
    setIncludeInactive(false);
    setSort("recommended");
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <img className="wikelo-avatar" src="/images/wikelo.webp" alt="维科洛" />
          <div>
            <p className="eyebrow">GVY 维科洛交易查询站</p>
            <h1>维科洛交易查询</h1>
            <p className="brand-credit">制作：Ayuan</p>
          </div>
        </div>
        <div className="search-cluster">
          <label className="global-search">
            <Search size={18} aria-hidden="true" />
            <span className="sr-only">搜索合同、物品、奖励或地点</span>
            <input ref={searchRef} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索合同、物品、奖励、飞船或地点" />
            {query && (
              <button className="search-clear" type="button" aria-label="清空搜索" onClick={clearSearch}>清空</button>
            )}
          </label>
          <span
            className="live-version-badge"
            tabIndex={0}
            aria-label={`${formatVersion(activeDataset?.gameVersion ?? metadata.gameVersion)}，${formatUpdateLabel(metadata.generatedAt)}`}
          >
            {formatVersion(activeDataset?.gameVersion ?? metadata.gameVersion)}
            <span className="version-tooltip" role="tooltip">{formatUpdateLabel(metadata.generatedAt)}</span>
          </span>
        </div>
        <div className="top-actions">
          <nav aria-label="相关站点">
            <a href="https://www.gvyvoyagers.vip" target="_blank" rel="noreferrer">星远舰队</a>
            <a href="https://lantu.gvyvoyagers.vip" rel="noreferrer">蓝图站</a>
          </nav>
        </div>
      </header>

      <main>
        <section className="category-tabs" aria-label="交易类别">
          {categoryTabs.map((category) => (
            <button
              type="button"
              key={category.value}
              className={rewardCategory === category.value ? "is-active" : ""}
              aria-pressed={rewardCategory === category.value}
              disabled={category.count === 0}
              onClick={() => setRewardCategory(category.value)}
            >
              <span>{category.label}</span><small>{category.count}</small>
            </button>
          ))}
        </section>

        <section className="filterbar" aria-label="交易筛选">
          <div className="filter-title"><SlidersHorizontal size={15} /><span>筛选</span></div>
          <CustomSelect label="最低声望" value={repFilter} options={repOptions} onChange={setRepFilter} />
          <CustomSelect label="所需物品" value={requirementFilter} options={requirementOptions} onChange={setRequirementFilter} />
          <CustomSelect label="交易状态" value={includeInactive ? "all" : "active"}
            options={[{ value: "active", label: "已发布" }, { value: "all", label: "含未发布" }]}
            onChange={value => {
              setIncludeInactive(value === "all");
              if (value === "active") {
                if (rewardCategory !== "all" && !availableTrades.some(t => t.category === rewardCategory)) setRewardCategory("all");
                if (!availableTrades.some(t => t.requirements.some(entry => entry.id === requirementFilter))) setRequirementFilter("all");
                if (!["all", "none"].includes(repFilter) && !availableTrades.some(t => t.minReputation === repFilter)) setRepFilter("all");
              }
            }} />
          <CustomSelect label="排序" value={sort} options={sortOptions} onChange={setSort} />
        </section>

        <section className="results-section">
          <div className="panel-heading">
            <div role="status">共显示 <strong>{filteredTrades.length}</strong> 笔交易</div>
            <div className="panel-hint">材料可直接点击查看获取方式</div>
          </div>
          {filteredTrades.length ? (
            <div className="trade-grid">
              {filteredTrades.map((trade) => (
                <TradeCard
                  key={trade.id}
                  trade={trade}
                  itemById={itemById}
                  onOpen={() => selectTrade(trade.id)}
                  onItemClick={setSelectedItemId}
                />
              ))}
            </div>
          ) : (
            <div className="empty-state">
              <Search aria-hidden="true" />
              <h2>没有符合条件的交易</h2>
              <p>可以换个关键词或重置筛选。</p>
              <button type="button" onClick={resetFilters}><RotateCcw size={15} />重置筛选</button>
            </div>
          )}
        </section>

        <SiteFooter />
      </main>

      {tradeDetailOpen && selectedTrade && (
        <div className="overlay" role="presentation" onMouseDown={(event) => closeOnBackdrop(event, () => setTradeDetailOpen(false))}>
          <section className="modal trade-modal" role="dialog" aria-modal="true" aria-label="交易详情">
            <button className="modal-close" type="button" aria-label="关闭详情" onClick={() => setTradeDetailOpen(false)}><X /></button>
            <TradeDetail
              key={selectedTrade.id}
              trade={selectedTrade}
              itemById={itemById}
              onItemClick={setSelectedItemId}
              onImageOpen={setExpandedImage}
            />
          </section>
        </div>
      )}

      {selectedItem && (
        <ItemDialog
          item={selectedItem}
          tradeById={tradeById}
          onClose={() => setSelectedItemId(null)}
          onTradeClick={selectTrade}
          onImageOpen={setExpandedImage}
        />
      )}

      {expandedImage && (
        <ImageLightbox image={expandedImage} onClose={() => setExpandedImage(null)} />
      )}
    </div>
  );
}

function TradeCard({ trade, itemById, onOpen, onItemClick }: {
  trade: Trade;
  itemById: Map<string, ItemRecord>;
  onOpen: () => void;
  onItemClick: (id: string) => void;
}) {
  const primaryReward = primaryRewardFor(trade);
  const rewardItem = primaryReward ? itemById.get(primaryReward.id) : null;
  const imageLabel = rewardItem ? imageKindLabel(rewardItem.imageKind) : null;
  return (
    <article className="trade-card">
      <button className="trade-card-summary" type="button" onClick={onOpen} aria-label={`查看交易 ${primaryName(trade.name)}`}>
        <ClassifiedImageFrame
          className="trade-card-image-stage"
          imageClassName="trade-card-image"
          src={rewardItem?.imagePath}
          alt={primaryReward ? primaryName(primaryReward.name) : primaryName(trade.name)}
          preferredShape={preferredMediaShape(rewardItem?.category ?? trade.category)}
          badge={imageLabel ? <small className={`reference-badge ${rewardItem?.imageKind}`}>{imageLabel}</small> : null}
        />
        <span className="trade-card-heading">
          <span className="trade-card-topline"><span className="category-chip">{trade.status === "inactive" && "未发布 · "}{categoryLabel(trade.category)}</span></span>
          <strong>{primaryName(trade.name)}</strong>
          {secondaryName(trade.name) && <small className="trade-card-en">{secondaryName(trade.name)}</small>}
          {primaryReward && <span className="trade-card-reward">奖励：{primaryName(primaryReward.name)}{trade.rewards.length > 1 ? ` 等 ${trade.rewards.length} 项` : ""}</span>}
        </span>
      </button>

      <section className="trade-card-requirements" aria-label={`${primaryName(trade.name)}所需材料`}>
        <div className="trade-card-section-title"><strong>需要上交</strong><span>{trade.requirements.length} 项</span></div>
        <div className="material-chips">
          {trade.requirements.length ? trade.requirements.map((entry) => (
            <button type="button" key={entry.id} onClick={() => onItemClick(entry.id)} aria-label={`${primaryName(entry.name)}，${formatAmount(entry.quantity)} ${entry.unit}，查看获取方式`}>
              <strong>{formatAmount(entry.quantity)} {entry.unit}</strong><span>{primaryName(entry.name)}</span>
            </button>
          )) : <span className="no-requirements">无需上交物品</span>}
        </div>
      </section>

      <footer className="trade-card-footer">
        <span>{trade.reputationGain === null ? "声望增量暂无" : `+${formatAmount(trade.reputationGain)} 声望`}</span>
        <span>最低声望：{reputationLabel(trade.minReputation)}</span>
        <button type="button" onClick={onOpen}>查看详情 <ChevronRight size={15} /></button>
      </footer>
    </article>
  );
}

function TradeDetail({ trade, itemById, onItemClick, onImageOpen }: {
  trade: Trade;
  itemById: Map<string, ItemRecord>;
  onItemClick: (id: string) => void;
  onImageOpen: (image: ExpandedImage) => void;
}) {
  const primaryReward = primaryRewardFor(trade);
  const rewardItem = primaryReward ? itemById.get(primaryReward.id) : null;
  const rewardImage = rewardItem?.imagePath ?? null;
  const imageLabel = rewardItem ? imageKindLabel(rewardItem.imageKind) : null;
  const imageAlt = primaryReward ? primaryName(primaryReward.name) : primaryName(trade.name);
  return (
    <>
      <div className="detail-hero">
        <ClassifiedImageFrame
          className="detail-hero-visual"
          imageClassName="reward-hero"
          src={rewardImage}
          alt={imageAlt}
          preferredShape={preferredMediaShape(rewardItem?.category ?? trade.category)}
          onOpen={rewardImage ? () => onImageOpen({ src: rewardImage, alt: imageAlt }) : undefined}
          badge={imageLabel ? <small className={`reference-badge ${rewardItem?.imageKind}`}>{imageLabel}</small> : null}
        />
        <div className="detail-heading">
          <h2>{primaryName(trade.name)}</h2>
          {secondaryName(trade.name) && <p>{secondaryName(trade.name)}</p>}
          <span className="category-chip">{trade.status === "inactive" && "未发布 · "}{categoryLabel(trade.category)}</span>
        </div>
        <small className="detail-credit">制作：Ayuan</small>
      </div>

      <div className="detail-content">
        <section className="detail-section">
          <div className="section-heading"><h3>需要上交</h3><span>{trade.requirements.length} 项</span></div>
          <div className="entry-list">
            {trade.requirements.length ? trade.requirements.map((entry) => (
              <EntryRow key={entry.id} entry={entry} itemById={itemById} isRequirement onClick={() => onItemClick(entry.id)} />
            )) : <p className="field-empty">暂无</p>}
          </div>
        </section>

        <section className="detail-section">
          <div className="section-heading"><h3>全部奖励</h3><span>{trade.rewards.length} 项</span></div>
          <div className="entry-list reward-list">
            {trade.rewards.length ? trade.rewards.map((entry) => (
              <EntryRow key={entry.id} entry={entry} itemById={itemById} isRequirement={false} onClick={() => onItemClick(entry.id)} />
            )) : <p className="field-empty">暂无</p>}
          </div>
        </section>

        <dl className="facts-grid">
          <div><dt>交易地点</dt><dd>{trade.station.zh || trade.station.en || "暂无"}</dd></div>
          <div><dt>最低声望</dt><dd>{reputationLabel(trade.minReputation)}</dd></div>
          <div><dt>声望增量</dt><dd>{trade.reputationGain === null ? "暂无" : `+${formatAmount(trade.reputationGain)}`}</dd></div>
          <div><dt>适用版本</dt><dd>{formatVersion(trade.gameVersion)}</dd></div>
        </dl>
      </div>
    </>
  );
}

function EntryRow({ entry, itemById, isRequirement, onClick }: {
  entry: TradeEntry;
  itemById: Map<string, ItemRecord>;
  isRequirement: boolean;
  onClick: () => void;
}) {
  const item = itemById.get(entry.id);
  return (
    <button className="entry-row" type="button" onClick={onClick} aria-label={`${primaryName(entry.name)}，${formatAmount(entry.quantity)} ${entry.unit}，查看获取方式`}>
      <ItemImage className="entry-image" src={item?.imagePath} alt={primaryName(entry.name)} />
      <span className="entry-name"><strong>{primaryName(entry.name)}</strong>{secondaryName(entry.name) && <small>{secondaryName(entry.name)}</small>}</span>
      {isRequirement ? (
        <span className="entry-amount required">
          <strong>{formatAmount(entry.quantity)} {entry.unit}</strong>
          <small>上交数量</small>
        </span>
      ) : <span className="entry-amount reward"><strong>{formatAmount(entry.quantity)} {entry.unit}</strong><small>{entry.isBlueprint ? "蓝图奖励" : entry.isGameBound ? "游戏绑定" : "奖励"}</small></span>}
      <ChevronRight size={16} aria-hidden="true" />
    </button>
  );
}

function BlueprintLink({ id, mission }: { id: string; mission?: string }) {
  return (
    <a className="blueprint-link" href={`https://lantu.gvyvoyagers.vip/#${mission ? "mission" : "blueprint"}=${id}`}
      target="_blank" rel="noopener noreferrer" title={mission}
      aria-description={mission ? `在蓝图站打开任务：${mission}` : "在蓝图站打开这件物品的制作页"}>
      {mission ? "任务详情" : "查看制作蓝图"} <ExternalLink size={13} aria-hidden="true" />
    </a>
  );
}

function MissionList({ ids, linkedUnlocks, commonAction, costs, onTradeClick }: {
  ids: string[];
  linkedUnlocks?: Set<string>;
  commonAction?: boolean;
  costs?: ItemRecord["requiredBy"];
  onTradeClick: (id: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const limit = ids.length === 4 && linkedUnlocks && ids.every(id => tradeIndex.has(id)) ? 4 : 3;
  return (
    <div className="item-missions" role="group" aria-label={linkedUnlocks ? "解锁蓝图" : "获取物品"}>
      {(expanded ? ids : ids.slice(0, limit)).map(id => {
        const mission = !linkedUnlocks || linkedUnlocks.has(id) ? blueprintLinks?.missions[id] : undefined;
        const trade = linkedUnlocks ? tradeIndex.get(id) : undefined;
        const cost = costs?.find(relation => relation.tradeId === id);
        const action = !linkedUnlocks ? "相关" : mission?.trigger === "accept" ? "接受" : mission?.trigger === "complete" ? "完成" : "相关";
        return (
          <div className="item-mission" key={id}>
            {trade ? (
              <button className="crafting-unlock-trade" type="button" onClick={() => onTradeClick(id)}
                aria-description="查看本站交易详情">
                <span>{!commonAction && `${action}交易：`}{primaryName(trade.name)}</span>
                {secondaryName(trade.name) && <small>{secondaryName(trade.name)}</small>}
                {cost && <strong>上交 {formatAmount(cost.quantity)} {readableUnit(cost.unit)}</strong>}
                <ChevronRight size={15} aria-hidden="true" />
              </button>
            ) : <span>{linkedUnlocks && !commonAction && `${action}任务：`}{mission?.title}</span>}
            {mission && <BlueprintLink id={id} mission={mission.title} />}
          </div>
        );
      })}
      {ids.length > limit && (
        <button className="mission-toggle" type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? "收起任务" : `展开其余 ${ids.length - limit} 个任务`}
        </button>
      )}
    </div>
  );
}

function ingredientGroups(ingredients: Crafting["ingredients"]) {
  const groups = new Map<string | number, Crafting["ingredients"]>();
  ingredients.forEach((ingredient, index) => {
    const key = ingredient.choiceGroup || index;
    const group = groups.get(key);
    if (group) group.push(ingredient);
    else groups.set(key, [ingredient]);
  });
  return [...groups.values()];
}

function ItemDialog({ item, tradeById, onClose, onTradeClick, onImageOpen }: {
  item: ItemRecord;
  tradeById: Map<string, Trade>;
  onClose: () => void;
  onTradeClick: (id: string) => void;
  onImageOpen: (image: ExpandedImage) => void;
}) {
  const requiredBy = item.requiredBy.filter(relation => tradeById.get(relation.tradeId)?.status === "active");
  const pendingCrafting = pendingCraftingIds.has(item.id);
  const links = blueprintLinks?.items[item.id];
  const matchingRecipe = !pendingCrafting && (!item.crafting?.blueprintId || item.crafting.blueprintId === links?.blueprintId);
  const blueprintId = matchingRecipe && links?.blueprintId && uuid.test(links.blueprintId) ? links.blueprintId : null;
  const knownMission = (id: string) => uuid.test(id) && blueprintLinks?.missions[id]?.title?.trim() && tradeIndex.get(id)?.status !== "inactive";
  const linkedUnlocks = new Set(matchingRecipe ? links?.unlocks?.filter(knownMission) : []);
  const unlocks = new Set<string>();
  for (const unlock of item.crafting?.unlocks ?? []) {
    const id = unlock.sourceUrl?.match(/\/missions\/([^/?#]+)/)?.[1];
    if (id && tradeById.get(id)?.status === "active") unlocks.add(id);
  }
  for (const id of linkedUnlocks) unlocks.add(id);
  const unlockIds = [...unlocks];
  const trigger = blueprintLinks?.missions[unlockIds[0]]?.trigger;
  const sharedTrigger = trigger && unlockIds.every(id => linkedUnlocks.has(id) &&
    blueprintLinks?.missions[id]?.trigger === trigger);
  // A transaction can both unlock a recipe on acceptance and consume its
  // output later. Combine only an exact one-to-one match, never a subset.
  const combineCosts = item.crafting && sharedTrigger && trigger === "accept" && requiredBy.length === unlockIds.length &&
    unlockIds.every(id => requiredBy.filter(r => r.tradeId === id).length === 1);
  const unlockHeading = !sharedTrigger ? "先解锁制作蓝图"
    : combineCosts ? (unlocks.size > 1 ? "接取任一交易解锁蓝图" : "接取交易解锁蓝图")
    : trigger === "accept" ? "蓝图来源 · 任务接取时" : "蓝图来源 · 任务完成时";
  const missions = [...new Set(links?.missions)].filter(id => knownMission(id) && !links?.unlocks?.includes(id) && !unlocks.has(id));
  const isBlueprintReward = item.id.startsWith("bp_reward_");
  const rewardedBy = item.rewardedBy.filter(({ tradeId }) => tradeById.get(tradeId)?.status === "active" &&
    !(isBlueprintReward && linkedUnlocks.has(tradeId)));
  const groups = ingredientGroups(item.crafting?.ingredients ?? []);
  const imageLabel = imageKindLabel(item.imageKind);
  const rewardCount = new Set(rewardedBy.map(relation => relation.tradeId)).size;
  const otherAcquisition = item.acquisition.flatMap(method => {
    if (item.crafting && method.type === "craft") return [];
    if (missions.length && method.type === "unknown") return [];
    if (method.type !== "wikelo" && method.type !== "barter") return [method];
    if (isBlueprintReward || !rewardCount) return [];
    const location = method.type === "barter"
      ? `可从 ${rewardCount} 笔兑换合同获得，具体合同与数量见下方`
      : `可从 ${rewardCount} 笔交易获得，具体交易见下方`;
    return [{ ...method, location }];
  });
  const acquisitionHeading = (
    <div className="section-heading acquisition-heading">
      <h3>{item.crafting ? "制作方式" : "怎么获得"}</h3>
      {blueprintId && <BlueprintLink id={blueprintId} />}
    </div>
  );
  return (
    <div className="overlay" role="presentation" onMouseDown={(event) => closeOnBackdrop(event, onClose)}>
      <section className="modal item-modal" role="dialog" aria-modal="true" aria-labelledby="item-title">
        <button className="modal-close" type="button" aria-label="关闭物品详情" onClick={onClose}><X /></button>
        <div className="item-modal-head">
          <ClassifiedImageFrame
            className="item-modal-visual"
            imageClassName="item-modal-image"
            src={item.imagePath}
            alt={primaryName(item.name)}
            preferredShape={preferredMediaShape(item.category)}
            onOpen={item.imagePath ? () => onImageOpen({ src: item.imagePath!, alt: primaryName(item.name) }) : undefined}
            badge={imageLabel ? <span className={`image-kind-badge ${item.imageKind}`}>{imageLabel}</span> : null}
          />
          <div>
            <span className="category-chip">{categoryLabel(item.category)}</span>
            <h2 id="item-title">{primaryName(item.name)}</h2>
            {secondaryName(item.name) && <p>{secondaryName(item.name)}</p>}
          </div>
        </div>

        <div className="item-modal-body" tabIndex={0} role="region" aria-labelledby="item-title">
          {item.descriptionZh && <p className="item-description">{cleanGameMarkup(item.descriptionZh.split("\n\n").slice(-1)[0])}</p>}
          {!item.crafting && (!isBlueprintReward || !rewardCount || blueprintId || unlocks.size > 0 ||
            pendingCrafting || otherAcquisition.length > 0) && <section>
            {acquisitionHeading}
            {pendingCrafting && <p className="item-description">当前版本制作配方待确认</p>}
            {unlocks.size > 0 && (
              <>
                <h3>解锁蓝图</h3>
                <MissionList ids={[...unlocks]} linkedUnlocks={linkedUnlocks} onTradeClick={onTradeClick} />
              </>
            )}
            {otherAcquisition.length ? (
              <div className="acquisition-list">
                {otherAcquisition.map((method, index) => (
                  <div className="acquisition" key={`${method.type}-${index}`}>
                    <span><CheckCircle2 size={16} />{method.label}</span>
                    <strong>{method.location || (method.price !== null ? `${formatAmount(method.price)} ${method.currency ?? ""}` : "具体地点暂无")}</strong>
                  </div>
                ))}
              </div>
            ) : !pendingCrafting && !missions.length && !unlocks.size && !(isBlueprintReward && rewardCount) && <p className="field-empty">暂无可靠的公开获取方式</p>}
          </section>}

          {item.crafting && (
            <section>
              {acquisitionHeading}
              <div className="crafting-card">
                <div className="crafting-step">
                  <span className="step-number">1</span>
                  <div className="crafting-step-content">
                    <strong>{unlockHeading}</strong>
                    {!unlocks.size && <small>请在游戏内查看蓝图解锁条件</small>}
                  </div>
                </div>
                {unlocks.size > 0 && <MissionList ids={unlockIds} linkedUnlocks={linkedUnlocks}
                  commonAction={sharedTrigger} costs={combineCosts ? requiredBy : undefined} onTradeClick={onTradeClick} />}
                <div className="crafting-step crafting-step-materials">
                  <span className="step-number">2</span>
                  <div className="crafting-step-content">
                    <strong>准备材料并开始制作</strong>
                    <small>共 {groups.length} {groups.some(group => group.length > 1) ? "组材料" : "种材料"}</small>
                  </div>
                  <span className="crafting-time"><Clock3 size={13} aria-hidden="true" />
                    {item.crafting.craftTimeSeconds
                      ? <span aria-label={`预计制作耗时：${item.crafting.craftTimeSeconds} 秒`}>{item.crafting.craftTimeSeconds} 秒</span>
                      : "耗时暂无"}
                  </span>
                </div>
                <div className="crafting-ingredients">
                  {groups.map((group, index) => (
                    <div className="ingredient-group" key={index}>
                      {group.length > 1 && <small>{group.length === 2 ? "二选一" : "任选一项"}</small>}
                      {group.map(ingredient => (
                        <div className="ingredient-line" key={ingredient.id || ingredient.name.en}>
                          <span>{primaryName(ingredient.name)}
                            {secondaryName(ingredient.name) && <small>{secondaryName(ingredient.name)}</small>}
                            {(ingredient.minQuality ?? 0) > 0 && <small className="ingredient-quality">最低品质 {ingredient.minQuality}</small>}
                          </span>
                          <strong>{formatAmount(ingredient.quantity)} {readableUnit(ingredient.unit)}</strong>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            </section>
          )}

          {item.crafting && otherAcquisition.length > 0 && (
            <section>
              <h3>其他获取方式</h3>
              <div className="acquisition-list">
                {otherAcquisition.map((method, index) => (
                  <div className="acquisition" key={`${method.type}-${index}`}>
                    <span><CheckCircle2 size={16} />{method.label}</span>
                    <strong>{method.location || (method.price !== null ? `${formatAmount(method.price)} ${method.currency ?? ""}` : "具体地点暂无")}</strong>
                  </div>
                ))}
              </div>
            </section>
          )}

          {missions.length > 0 && (
            <section>
              <h3>获取物品的任务</h3>
              <MissionList ids={missions} onTradeClick={onTradeClick} />
            </section>
          )}

          {requiredBy.length > 0 && !combineCosts && (
            <section>
              <div className="section-heading"><div><h3>可用于哪些交易</h3><p>以下交易会消耗这个物品</p></div><span>{requiredBy.length} 笔交易</span></div>
              <div className="relation-list">
                {requiredBy.map((relation) => (
                  <button type="button" key={relation.tradeId} onClick={() => onTradeClick(relation.tradeId)}>
                    <span>{primaryName(relation.tradeName)}{secondaryName(relation.tradeName) && <small>{secondaryName(relation.tradeName)}</small>}</span>
                    <strong>需要 {formatAmount(relation.quantity)} {readableUnit(relation.unit)}</strong><ChevronRight size={15} />
                  </button>
                ))}
              </div>
            </section>
          )}

          {rewardedBy.length > 0 && (
            <section>
              <div className="section-heading">
                {isBlueprintReward ? <h3>关联交易</h3> : <div><h3>可以从哪些交易获得</h3><p>完成以下交易会获得这个物品</p></div>}
                <span>{rewardedBy.length} 笔交易</span>
              </div>
              <div className="relation-list">
                {rewardedBy.map((relation) => (
                  <button type="button" key={relation.tradeId} onClick={() => onTradeClick(relation.tradeId)}>
                    <span>{primaryName(relation.tradeName)}{secondaryName(relation.tradeName) && <small>{secondaryName(relation.tradeName)}</small>}</span>
                    <strong>获得 {formatAmount(relation.quantity)} {readableUnit(relation.unit)}</strong><ChevronRight size={15} />
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>

      </section>
    </div>
  );
}

function ClassifiedImageFrame({ className, imageClassName, src, alt, preferredShape, onOpen, badge }: {
  className: string;
  imageClassName: string;
  src: string | null | undefined;
  alt: string;
  preferredShape: MediaShape;
  onOpen?: () => void;
  badge?: ReactNode;
}) {
  const [shape, setShape] = useState(preferredShape);
  const [failedSrc, setFailedSrc] = useState<string>();
  const availableSrc = src === failedSrc ? null : src;

  useEffect(() => setShape(preferredShape), [preferredShape, src]);

  const image = (
    <ItemImage
      className={imageClassName}
      src={availableSrc}
      alt={alt}
      onImageError={setFailedSrc}
      onNaturalSize={(width, height) => setShape(sourceAwareMediaShape(preferredShape, width, height))}
    />
  );

  return (
    <span className={`classified-image ${className} media-${shape}`}>
      {onOpen && availableSrc ? (
        <button className="image-zoom-trigger" type="button" aria-label={`放大查看${alt}图片`} onClick={onOpen}>
          {image}
          <Maximize2 className="image-zoom-icon" aria-hidden="true" />
        </button>
      ) : <span className="image-frame-surface">{image}</span>}
      {availableSrc && badge}
    </span>
  );
}

function ImageLightbox({ image, onClose }: { image: ExpandedImage; onClose: () => void }) {
  return (
    <div
      className="image-lightbox"
      data-testid="image-lightbox-backdrop"
      role="presentation"
      onMouseDown={(event) => closeOnBackdrop(event, onClose)}
    >
      <section className="image-lightbox-content" role="dialog" aria-modal="true" aria-label={`${image.alt}图片预览`}>
        <button className="image-lightbox-close" type="button" aria-label="关闭图片预览" onClick={onClose}><X /></button>
        <img className="image-lightbox-image" src={image.src} alt={image.alt} onError={onClose} />
      </section>
    </div>
  );
}

function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="footer-brand">
        <img src="/assets/gvy-logo.png?v=f2df3e742db8" alt="星远 GVY" width="34" height="34" />
        <span><strong>星远</strong><small>GALACTIC VOYAGERS / GVY</small></span>
      </div>
      <p>玩家自建非商业资料站，数据仅供参考；非 Star Citizen 官方网站，相关名称、商标与素材归其权利方所有。</p>
      <div className="footer-filings">
        <a href="https://beian.miit.gov.cn/" target="_blank" rel="noreferrer">陕ICP备2026017597号-1</a>
        <i aria-hidden="true" />
        <a href="https://beian.mps.gov.cn/#/query/webSearch?code=61019702000690" target="_blank" rel="noreferrer">
          <img src="/assets/beian/beian.png" alt="" />
          陕公网安备61019702000690号
        </a>
      </div>
    </footer>
  );
}
