import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import LiveApp from "../src/App";
import itemsData from "../src/data/generated/items.json";
import metadataData from "../src/data/generated/metadata.json";
import tradesData from "../src/data/generated/trades.json";
import { formatAmount } from "../src/lib/display";
import type { Metadata } from "../src/types";
import { queryDataset } from "./fixtures/query-data";

// LiveApp keeps the real static imports; interaction scenarios use small in-memory fixtures.
vi.resetModules();
const blueprintId = "b4b94507-305b-4884-81dd-e3813b24c5e7";
const wolfId = "d4d26850-d4f4-4549-a0af-a478ee0be480";
const acceptId = "41231c57-f186-4c5e-ae51-524fc1e1d9a3";
const extraId = "c62bb3cd-b71a-419f-b660-df7efa850aa4";
const fourthId = "49e002d4-3699-4a28-b82e-5d8d1ef9ac38";
const rewardId = "5b1c4812-4fda-4e6c-9540-905d99c72dc8";
const externalId = "f6f90f0d-7916-4901-821d-8d0ff4129901";
const externalFourthId = "1dcfe63d-c3bd-4d07-8f3f-8f37e5e13934";
const fixtureLinks: NonNullable<Metadata["blueprintLinks"]> = {
  gameVersion: queryDataset.gameVersion,
  items: {
    crafted: { blueprintId, unlocks: [wolfId, acceptId, externalId, externalFourthId, externalId], missions: [rewardId, externalId, rewardId] },
    bp_reward_armor: { blueprintId, unlocks: [acceptId, wolfId, extraId, fourthId] },
    sample: { blueprintId: "not-an-id", missions: ["bad", blueprintId] },
  },
  missions: {
    [wolfId]: { title: "狼", trigger: "complete" },
    [acceptId]: { title: "阿斯加德", trigger: "accept" },
    [extraId]: { title: "制备护甲" },
    [fourthId]: { title: "造一个改款天蝎座" },
    [externalId]: { title: "外部解锁" },
    [externalFourthId]: { title: "第四笔解锁" },
    [rewardId]: { title: "单独获取任务", trigger: "complete" },
    bad: { title: "无效任务" },
  },
};
const linkedDataset = structuredClone(queryDataset);
const recipe = linkedDataset.items.find(item => item.id === "crafted")!.crafting!;
recipe.blueprintId = blueprintId;
recipe.ingredients[0].minQuality = 700;
recipe.ingredients[1].minQuality = 0;
recipe.ingredients[1].choiceGroup = recipe.ingredients[2].choiceGroup = "same";
recipe.unlocks[0].sourceUrl = `/missions/${wolfId}`;
const blueprint = linkedDataset.items.find(item => item.id === "armor")!;
blueprint.category = "blueprint";
blueprint.id = "bp_reward_armor";
blueprint.acquisition = [{ ...linkedDataset.items.find(item => item.id === "favor")!.acquisition[0], type: "wikelo", label: "完成维科洛合同" }];
linkedDataset.trades[2].rewards[0].id = blueprint.id;
for (const [oldId, id] of [["wolf", wolfId], ["asgard", acceptId], ["armor", extraId], ["scorpius", fourthId]]) {
  linkedDataset.trades.find(trade => trade.id === oldId)!.id = id;
  for (const item of linkedDataset.items) {
    for (const relation of [...item.requiredBy, ...item.rewardedBy]) if (relation.tradeId === oldId) relation.tradeId = id;
  }
}
vi.doMock("../src/data/generated/versioned-data.json", () => ({ default: { datasets: [linkedDataset] } }));
vi.doMock("../src/data/generated/metadata.json", () => ({
  default: { gameVersion: linkedDataset.gameVersion, blueprintLinks: fixtureLinks },
}));
const { default: LinkedApp } = await import("../src/App");
vi.resetModules();
const combined = structuredClone(linkedDataset);
const combinedItem = combined.items.find(i => i.id === "crafted")!;
combinedItem.crafting!.unlocks = [extraId, acceptId].map(id => ({ title: id, sourceUrl: "/missions/" + id }));
combinedItem.requiredBy.push({ tradeId: acceptId, tradeName: combined.trades[0].name, quantity: 11, unit: "x" });
combined.trades[0].requirements.push({ ...combined.trades[2].requirements[1], quantity: 11 });
const combinedLinks = structuredClone(fixtureLinks);
combinedLinks.items.crafted.unlocks = [extraId, acceptId];
combinedLinks.missions[extraId].trigger = "accept";
const generic = combined.items.find(i => i.id === blueprint.id)!;
generic.name = { ...generic.name, zh: "蓝图", en: "Blueprint" };
generic.rewardedBy.push({ tradeId: acceptId, tradeName: combined.trades[0].name, quantity: 1, unit: "x" });
const rewardEntry = combined.trades[2].rewards[0];
Object.assign(rewardEntry, { name: generic.name, category: "blueprint", isBlueprint: true });
combined.trades[0].rewards.push({ ...rewardEntry });
combined.trades[0].hasBlueprint = combined.trades[2].hasBlueprint = true;
combinedLinks.items[generic.id].unlocks = [acceptId, extraId];
vi.doMock("../src/data/generated/versioned-data.json", () => ({ default: { datasets: [combined] } }));
vi.doMock("../src/data/generated/metadata.json", () => ({
  default: { gameVersion: combined.gameVersion, blueprintLinks: combinedLinks },
}));
const { default: CombinedApp } = await import("../src/App");
vi.resetModules();
vi.doMock("../src/data/generated/metadata.json", () => ({
  default: { gameVersion: combined.gameVersion, blueprintLinks: { ...combinedLinks, gameVersion: "1.0.0 LIVE.2" } },
}));
const { default: StalePoolApp } = await import("../src/App");
vi.resetModules();
vi.doMock("../src/data/generated/versioned-data.json", () => ({ default: { datasets: [linkedDataset] } }));
vi.doMock("../src/data/generated/metadata.json", () => ({
  default: { gameVersion: linkedDataset.gameVersion, blueprintLinks: { ...fixtureLinks, gameVersion: "1.0.0 LIVE.2" } },
}));
const { default: StaleApp } = await import("../src/App");
vi.doUnmock("../src/data/generated/metadata.json");
vi.doUnmock("../src/data/generated/versioned-data.json");
vi.resetModules();
const inactiveGear = { ...queryDataset.trades[0], id: "inactive-gear", category: "gear", status: "inactive" };
vi.doMock("../src/data/generated/versioned-data.json", () => ({
  default: { datasets: [{ ...queryDataset, trades: [...queryDataset.trades, inactiveGear] }] },
}));
const { default: App } = await import("../src/App");
vi.doUnmock("../src/data/generated/versioned-data.json");

// Exercise auxiliary data that can lag behind the LIVE contracts without changing the shared fixture.
vi.resetModules();
const pendingDataset = structuredClone(queryDataset);
const pending = pendingDataset.items.find(item => item.id === "crafted")!;
const water = pendingDataset.items.find(item => item.id === "water")!;
const craftMethod = { ...water.acquisition[0], type: "craft", label: "使用蓝图制作", location: "地点：过期工坊" };
pending.acquisition = [craftMethod, { ...craftMethod, type: "unknown", label: "获取方式暂无", location: null }];
water.acquisition.push(craftMethod);
const [ship, ground] = pendingDataset.trades;
ground.category = "ground_vehicle";
for (const trade of [ship, ground]) trade.rewards[0].category = "vehicle";
pendingDataset.items.find(item => item.id === "asgard")!.category = "运输船";
pendingDataset.items.find(item => item.id === "scorpius")!.category = "vehicle";
const mixed = pendingDataset.items.find(item => item.id === "sample")!;
mixed.category = "vehicle";
const nonVehicle = pendingDataset.items.find(item => item.id === "armor")!;
for (const trade of [ship, ground]) {
  trade.rewards.push({ ...trade.rewards[0], id: mixed.id, name: mixed.name });
  mixed.rewardedBy.push({ ...mixed.requiredBy[0], tradeId: trade.id, tradeName: trade.name });
}
ship.rewards.unshift({ ...pendingDataset.trades[2].rewards[0], category: "item" });
nonVehicle.rewardedBy.push({ ...nonVehicle.rewardedBy[0], tradeId: ship.id, tradeName: ship.name });
vi.doMock("../src/data/generated/versioned-data.json", () => ({ default: { datasets: [pendingDataset] } }));
vi.doMock("../src/data/generated/metadata.json", () => ({
  default: { gameVersion: pendingDataset.gameVersion, pendingCraftingIds: [pending.id, water.id], blueprintLinks: fixtureLinks },
}));
const { default: PendingApp } = await import("../src/App");
vi.doUnmock("../src/data/generated/versioned-data.json");
vi.doUnmock("../src/data/generated/metadata.json");
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

describe("simple material query flow", () => {
  it("hides pending recipes, unlocks and craft-only locations, preserving purchases and trade usage", () => {
    render(<PendingApp />);
    const message = "当前版本制作配方待确认";
    expect(screen.queryByText(message)).not.toBeInTheDocument();
    const search = screen.getByRole("textbox");
    fireEvent.change(search, { target: { value: "过期工坊" } });
    expect(screen.queryAllByRole("article")).toHaveLength(0);
    fireEvent.change(search, { target: { value: "十字军探索中心餐饮处" } });
    fireEvent.click(screen.getByRole("button", { name: /维斯塔水.*查看获取方式/ }));
    const shop = screen.getByRole("dialog");
    expect(shop).toHaveTextContent(message);
    expect(shop).toHaveTextContent("十字军探索中心餐饮处");
    expect(shop).not.toHaveTextContent(/过期工坊|使用蓝图制作/);
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.change(search, { target: { value: "Metamaterial Test #146" } });
    fireEvent.click(screen.getByRole("button", { name: /超材料测试 #146.*查看获取方式/ }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(message)).toBeInTheDocument();
    expect(dialog).toHaveTextContent("可用于哪些交易");
    expect(within(dialog).queryByRole("link", { name: "查看制作蓝图" })).not.toBeInTheDocument();
    expect(dialog).toHaveTextContent("单独获取任务");
    expect(dialog).not.toHaveTextContent(/解锁|完成交易：|制作耗时|材料并开始制作|钛|使用蓝图制作|获取方式暂无|暂无可靠的公开获取方式/);
  });

  it("shows the vehicle on both covers without reordering its bonus rewards", () => {
    render(<PendingApp />);
    const card = screen.getByRole("button", { name: "查看交易 阿斯加德战斗改款" });
    expect(card).toHaveTextContent("奖励：阿斯加德 等 3 项");
    expect(within(card).getByAltText("阿斯加德")).toHaveAttribute("src", "/images/asgard.webp");
    fireEvent.click(card);
    const dialog = screen.getByRole("dialog");
    expect(dialog.querySelector(".detail-hero-visual img")).toHaveAttribute("src", "/images/asgard.webp");
    expect(dialog.querySelector(".reward-list img")).toHaveAttribute("src", "/images/armor.webp");
  });

  it("uses only the unique vehicle reward category for the same item, including card and detail frames", () => {
    render(<PendingApp />);
    for (const [title, name, category] of [
      ["阿斯加德战斗改款", "阿斯加德", "飞船"],
      ["造一个改款天蝎座", "天蝎座", "地面载具"],
      ["阿斯加德战斗改款", "RCMBNT-XTL-1", "载具"],
      ["阿斯加德战斗改款", "护甲", "护甲"],
    ]) {
      const card = screen.getByRole("button", { name: `查看交易 ${title}` });
      expect(card.querySelector(".trade-card-image-stage")).toHaveClass("media-landscape");
      fireEvent.click(card);
      const dialog = screen.getByRole("dialog");
      expect(dialog.querySelector(".detail-hero-visual")).toHaveClass("media-landscape");
      const rewards = within(dialog.querySelector<HTMLElement>(".reward-list")!);
      fireEvent.click(rewards.getByRole("button", { name: new RegExp(`^${name}，`) }));
      const item = screen.getByRole("dialog", { name });
      expect(item).not.toHaveTextContent("当前版本制作配方待确认");
      expect(item.querySelector(".category-chip")?.textContent).toBe(category);
      expect(item.querySelector(".item-modal-visual")).toHaveClass(category === "护甲" ? "media-portrait" : "media-landscape");
      fireEvent.keyDown(window, { key: "Escape" });
      fireEvent.keyDown(window, { key: "Escape" });
    }
  });
  it("uses released LIVE trades by default and preserves marked records", () => {
    render(<LiveApp />);
    expect(screen.getAllByRole("article")).toHaveLength(tradesData.trades.filter(t => t.status === "active").length);
    fireEvent.click(screen.getByRole("combobox", { name: /交易状态/ }));
    fireEvent.click(screen.getByRole("option", { name: "含未发布" }));
    expect(screen.getAllByRole("article")).toHaveLength(tradesData.trades.length);
    expect(screen.queryAllByText(/^未发布 ·/)).toHaveLength(tradesData.trades.filter(t => t.status === "inactive").length);
  });

  it("resets a now-empty category, but keeps a valid category and search when hiding unpublished trades", () => {
    render(<App />);
    const status = screen.getByRole("combobox", { name: /交易状态/ });
    const setStatus = (name: string) => {
      fireEvent.click(status);
      fireEvent.click(screen.getByRole("option", { name }));
    };
    const categories = within(screen.getByRole("region", { name: "交易类别" }));
    const gear = categories.getByRole("button", { name: /^装备/ });
    expect(gear).toBeDisabled();
    setStatus("含未发布");
    fireEvent.click(gear);
    expect(screen.getAllByRole("article")).toHaveLength(1);
    setStatus("已发布");
    expect(gear).toBeDisabled();
    expect(categories.getByRole("button", { name: /^全部/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getAllByRole("article")).toHaveLength(queryDataset.trades.length);
    setStatus("含未发布");
    const ships = categories.getByRole("button", { name: /^飞船/ });
    fireEvent.click(ships);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Scorpius" } });
    setStatus("已发布");
    expect(ships).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("textbox")).toHaveValue("Scorpius");
    expect(screen.getByRole("status")).toHaveTextContent("共显示 1 笔交易");
  });

  it("returns focus to search when the clear or empty-state button disappears", () => {
    render(<App />);
    const search = screen.getByRole("textbox");
    for (const name of ["清空搜索", "重置筛选"]) {
      fireEvent.change(search, { target: { value: "no-such-trade" } });
      const button = screen.getByRole("button", { name });
      button.focus();
      fireEvent.click(button);
      expect(search).toHaveFocus();
      expect(search).toHaveValue("");
    }
  });

  it("searches shop locations and clears the query", () => {
    render(<App />);
    const search = screen.getByRole("textbox");
    fireEvent.change(search, { target: { value: "十字军探索中心餐饮处" } });
    expect(screen.getAllByRole("article")).toHaveLength(1);
    expect(screen.getByText("Extra Special Wolf")).toBeInTheDocument();
    fireEvent.change(search, { target: { value: "" } });
    expect(screen.getAllByRole("article")).toHaveLength(queryDataset.trades.length);
  });

  it("opens a current LIVE requirement by its English name and displays its own image and name", () => {
    const requiredIds = new Set(tradesData.trades.filter(t => t.status === "active")
      .flatMap(t => t.requirements.map(entry => entry.id)));
    const item = itemsData.items.find(candidate => requiredIds.has(candidate.id) && candidate.imagePath)!;
    expect(item).toBeDefined();
    render(<LiveApp />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: item.name.en } });
    const name = item.name.zh || item.name.en;
    fireEvent.click(screen.getAllByRole("button", { name: new RegExp(`^${escapeRegExp(name)}，.*查看获取方式$`) })[0]);
    const dialog = screen.getByRole("dialog", { name });
    expect(within(dialog).getByRole("img", { name })).toHaveAttribute("src", item.imagePath);
    expect(dialog).not.toHaveTextContent(/公开来源|内部任务占位|物品资料版本/);
    const metadata = metadataData as Metadata;
    const index = metadata.gameVersion === tradesData.gameVersion && metadata.blueprintLinks?.gameVersion === tradesData.gameVersion
      ? metadata.blueprintLinks : undefined;
    const targets = index?.items[item.id];
    const pendingRecipe = metadata.pendingCraftingIds?.includes(item.id);
    const allowed = new Set<string>();
    if (!pendingRecipe && targets?.blueprintId) allowed.add(`#blueprint=${targets.blueprintId}`);
    for (const id of [...(targets?.missions ?? []), ...(pendingRecipe ? [] : targets?.unlocks ?? [])]) {
      if (index?.missions[id]?.title) allowed.add(`#mission=${id}`);
    }
    if (!allowed.size) expect(within(dialog).queryByRole("link")).not.toBeInTheDocument();
    for (const link of within(dialog).queryAllByRole("link")) {
      const href = link.getAttribute("href")!;
      expect(href).toMatch(/^https:\/\/lantu\.gvyvoyagers\.vip\/#(?:blueprint|mission)=[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i);
      expect(allowed.has(new URL(href).hash)).toBe(true);
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
    }
  });

  it("finds contracts via material locations without matching unrelated recipe text", () => {
    render(<App />);
    const search = screen.getByRole("textbox");
    fireEvent.change(search, { target: { value: "玛瑙设施" } });
    expect(screen.queryByText("Asgard Fight Mod")).toBeInTheDocument();
    fireEvent.change(search, { target: { value: "反应物-01代码" } });
    expect(screen.queryByText("Asgard Fight Mod")).not.toBeInTheDocument();
    fireEvent.change(search, { target: { value: "样本采集区" } });
    expect(screen.getByText("Armor with Vanduul")).toBeInTheDocument();
  });

  it("opens linked trades outside the search without replacing the query", () => {
    render(<App />);
    const search = screen.getByRole("textbox");
    fireEvent.change(search, { target: { value: "Scorpius" } });
    fireEvent.click(screen.getByRole("button", { name: /维科洛人情.*查看获取方式/ }));
    fireEvent.click(screen.getByRole("button", { name: /Asgard Fight Mod/ }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Asgard Fight Mod");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(search).toHaveValue("Scorpius");
  });
  it("preserves scroll on return but starts linked trades at the top", () => {
    render(<App />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Scorpius" } });
    const card = screen.getByRole("button", { name: /查看交易/ });
    card.focus();
    fireEvent.click(card);
    const trade = screen.getByRole("dialog", { name: "交易详情" });
    const content = trade.querySelector(".detail-content")!;
    content.scrollTop = 100;
    const favor = within(trade).getByRole("button", { name: /维科洛人情.*查看获取方式/ });
    favor.focus();
    fireEvent.click(favor);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(trade.querySelector(".detail-content")?.scrollTop).toBe(100);
    expect(favor).toHaveFocus();
    fireEvent.click(favor);
    fireEvent.click(screen.getByRole("button", { name: /Asgard Fight Mod/ }));
    const linked = screen.getByRole("dialog", { name: "交易详情" });
    expect(linked).toHaveTextContent("Asgard Fight Mod");
    expect(linked.querySelector(".detail-content")?.scrollTop).toBe(0);
    expect(within(linked).getByRole("button", { name: "关闭详情" })).toHaveFocus();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(card).toHaveFocus();
  });

  it("does not offer zoom on failed images or leak the failure to a linked trade", () => {
    render(<App />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Scorpius" } });
    fireEvent.click(screen.getByRole("button", { name: /查看交易/ }));
    const trade = screen.getByRole("dialog", { name: "交易详情" });
    const zoom = within(trade).getByRole("button", { name: /放大查看/ });
    fireEvent.error(within(zoom).getByRole("img"));
    expect(trade.querySelector(".detail-hero")).toHaveTextContent("暂无可靠实图");
    expect(within(trade).queryByRole("button", { name: /放大查看/ })).not.toBeInTheDocument();
    fireEvent.click(within(trade).getByRole("button", { name: /维科洛人情.*查看获取方式/ }));
    fireEvent.click(screen.getByRole("button", { name: /Asgard Fight Mod/ }));
    const nextZoom = screen.getByRole("button", { name: /放大查看/ });
    expect(within(nextZoom).getByRole("img")).toHaveAttribute("src");
    nextZoom.focus();
    fireEvent.click(nextZoom);
    const preview = screen.getByRole("dialog", { name: /图片预览/ });
    fireEvent.error(within(preview).getByRole("img"));
    expect(preview).not.toBeInTheDocument();
    expect(nextZoom).toHaveFocus();
  });

  it("contains keyboard focus in the top dialog and restores each nested opener", () => {
    render(<App />);
    const card = within(screen.getAllByRole("article")[0]).getByRole("button", { name: /查看交易/ });
    card.focus();
    fireEvent.click(card);
    const trade = screen.getByRole("dialog", { name: "交易详情" });
    const closeTrade = within(trade).getByRole("button", { name: "关闭详情" });
    expect(closeTrade).toHaveFocus();
    // jsdom doesn't synthesize native button clicks; check that the repeat is cancelled.
    expect(fireEvent.keyDown(closeTrade, { key: "Enter", repeat: true })).toBe(false);
    expect(fireEvent.keyDown(closeTrade, { key: "Enter" })).toBe(true);
    expect(screen.getByRole("main", { hidden: true })).toHaveAttribute("inert");
    const controls = within(trade).getAllByRole("button");
    fireEvent.keyDown(closeTrade, { key: "Tab", shiftKey: true });
    expect(controls.at(-1)).toHaveFocus();
    fireEvent.keyDown(controls.at(-1)!, { key: "Tab" });
    expect(closeTrade).toHaveFocus();

    const material = within(trade).getAllByRole("button", { name: /查看获取方式/ })[0];
    material.focus();
    fireEvent.click(material);
    const item = screen.getByRole("dialog");
    expect(item).not.toBe(trade);
    expect(within(item).getByRole("button", { name: "关闭物品详情" })).toHaveFocus();
    const zoom = within(item).getByRole("button", { name: /放大查看/ });
    zoom.focus();
    fireEvent.click(zoom);
    expect(screen.getByRole("button", { name: "关闭图片预览" })).toHaveFocus();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(zoom).toHaveFocus();
    fireEvent.keyDown(window, { key: "Escape", repeat: true });
    expect(zoom).toHaveFocus();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(material).toHaveFocus();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(card).toHaveFocus();
    expect(screen.getByRole("main")).not.toHaveAttribute("inert");
  });

  it("keeps focus inside a dialog after an attempted background focus and outside close", () => {
    render(<App />);
    const search = screen.getByPlaceholderText("搜索合同、物品、奖励、飞船或地点");
    const material = screen.getAllByRole("button", { name: /查看获取方式/ })[0];
    material.focus();
    fireEvent.click(material);
    search.focus();
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "关闭物品详情" })).toHaveFocus();
    const body = within(dialog).getByRole("region", { name: "维科洛人情" });
    expect(body).toHaveAttribute("tabindex", "0");
    fireEvent.mouseDown(body);
    fireEvent.mouseDown(dialog.parentElement!, { button: 2 });
    expect(dialog).toBeInTheDocument();
    expect(fireEvent.mouseDown(dialog.parentElement!)).toBe(false);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(material).toHaveFocus();
    expect(search.closest("header")).not.toHaveAttribute("aria-hidden");
  });

  it("can jump from a material to its trade without leaving a stale focus boundary", () => {
    render(<App />);
    const material = screen.getAllByRole("button", { name: /查看获取方式/ })[0];
    material.focus();
    fireEvent.click(material);
    const item = screen.getByRole("dialog");
    fireEvent.click(within(item).getAllByRole("button", { name: /需要 .* 个/ })[0]);
    const trade = screen.getByRole("dialog", { name: "交易详情" });
    expect(within(trade).getByRole("button", { name: "关闭详情" })).toHaveFocus();
    fireEvent.click(within(trade).getByRole("button", { name: "关闭详情" }));
    expect(material).toHaveFocus();
    expect(screen.getByRole("main")).not.toHaveAttribute("inert");
  });

  it("keeps the compact header links and removes the obsolete data strip", () => {
    render(<LiveApp />);

    expect(screen.getByRole("link", { name: "星远舰队" })).toHaveAttribute("href", "https://www.gvyvoyagers.vip");
    expect(screen.getByRole("link", { name: "蓝图站" })).toHaveAttribute("href", "https://lantu.gvyvoyagers.vip");
    expect(screen.getByRole("link", { name: "蓝图站" })).not.toHaveAttribute("target", "_blank");
    expect(screen.getByText("星远", { selector: ".footer-brand strong" })).toBeInTheDocument();
    expect(screen.getAllByText("星远舰队")).toHaveLength(1);
    expect(document.querySelector(".site-footer")).not.toHaveTextContent("星际远航者");
    expect(screen.getByRole("banner")).not.toHaveTextContent("星际远航者");
    expect(screen.queryByText("数据说明")).not.toBeInTheDocument();
  });

  it("shows the single LIVE version after search and removes the version filter", () => {
    render(<LiveApp />);

    const versionBadge = screen.getByLabelText(/^\d+\.\d+\.\d+ LIVE，更新 \d{4}\/\d{2}\/\d{2} \d{2}:\d{2}$/);
    expect(versionBadge).toHaveTextContent(/^\d+\.\d+\.\d+ LIVE/);
    expect(within(versionBadge).getByRole("tooltip")).toHaveTextContent(/^更新 \d{4}\/\d{2}\/\d{2} \d{2}:\d{2}$/);
    expect(screen.queryByRole("listbox", { name: "游戏版本" })).not.toBeInTheDocument();
    expect(screen.queryByText("PTU")).not.toBeInTheDocument();
    for (const card of screen.getAllByRole("article")) {
      expect(within(card).queryByText(/^\d+\.\d+\.\d+ LIVE$/)).not.toBeInTheDocument();
    }
  });

  it("keeps public pages free of source links and internal validation language", () => {
    render(<App />);

    fireEvent.click(screen.getAllByRole("button", { name: /查看交易/ })[0]);
    const tradeDialog = screen.getByRole("dialog", { name: "交易详情" });
    for (const internalCopy of ["已交叉校验", "单一来源", "待核验", "结构化来源", "主数据"]) {
      expect(within(tradeDialog).queryByText(new RegExp(internalCopy))).not.toBeInTheDocument();
    }

    fireEvent.click(within(tradeDialog).getAllByRole("button", { name: /查看获取方式/ })[0]);
    const itemDialog = screen.getByRole("dialog", { name: "维科洛人情" });
    expect(itemDialog).toHaveTextContent("可从 1 笔兑换合同获得");
    expect(within(itemDialog).queryByRole("link", { name: /图片来源|资料来源|配方来源/ })).not.toBeInTheDocument();
    expect(itemDialog).not.toHaveTextContent(/公开来源|内部任务占位|物品资料版本/);

    const allowedLinks = screen.getAllByRole("link", { hidden: true }).map((link) => link.textContent?.trim());
    expect(allowedLinks).toEqual(expect.arrayContaining(["星远舰队", "蓝图站", "陕ICP备2026017597号-1", "陕公网安备61019702000690号"]));
    expect(allowedLinks).toHaveLength(4);
  });

  it("shows exact requirements and opens a material acquisition dialog without inventory states", () => {
    render(<App />);

    for (const removedLabel of ["我的库存", "编辑库存", "标记为已完成", "可完成", "部分满足", "缺少"]) {
      expect(screen.queryByText(removedLabel)).not.toBeInTheDocument();
    }

    const firstCard = screen.getAllByRole("article")[0];
    const materialLinks = within(firstCard).getAllByRole("button", { name: /查看获取方式/ });
    expect(materialLinks.length).toBeGreaterThan(0);
    expect(within(materialLinks[0]).getByText(/\d/)).toBeInTheDocument();

    fireEvent.click(materialLinks[0]);

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("怎么获得")).toBeInTheDocument();
    expect(within(dialog).queryByText("我的库存")).not.toBeInTheDocument();
    expect(within(dialog).getByText("可用于哪些交易")).toBeInTheDocument();
    expect(within(dialog).getByText("以下交易会消耗这个物品")).toBeInTheDocument();
    expect(within(dialog).queryByText("作为上交物")).not.toBeInTheDocument();
    expect(dialog).not.toHaveTextContent("<EM4>");
    expect(within(dialog).getAllByText(/\d+ 笔交易/).length).toBeGreaterThan(0);
  });

  it("keeps the GVY filing footer and opens a complete trade detail", () => {
    render(<LiveApp />);

    expect(screen.getByText("陕ICP备2026017597号-1")).toBeInTheDocument();
    expect(screen.getByText("陕公网安备61019702000690号")).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: /查看交易/ })[0]);
    const dialog = screen.getByRole("dialog", { name: "交易详情" });
    expect(within(dialog).getByText("需要上交")).toBeInTheDocument();
    expect(within(dialog).getByText("全部奖励")).toBeInTheDocument();
  });

  it("enlarges images only inside detail dialogs and closes the preview safely", () => {
    render(<App />);

    expect(screen.queryByRole("button", { name: /放大查看.*图片/ })).not.toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("搜索合同、物品、奖励、飞船或地点"), {
      target: { value: "Armor with Vanduul" },
    });
    fireEvent.click(screen.getByRole("button", { name: /查看交易/ }));

    const tradeDialog = screen.getByRole("dialog", { name: "交易详情" });
    const zoomButton = within(tradeDialog).getByRole("button", { name: /放大查看.*图片/ });
    fireEvent.click(zoomButton);
    expect(screen.getByRole("dialog", { name: /图片预览/ })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: /图片预览/ })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "交易详情" })).toBeInTheDocument();

    fireEvent.click(zoomButton);
    fireEvent.mouseDown(screen.getByTestId("image-lightbox-backdrop"));
    expect(screen.queryByRole("dialog", { name: /图片预览/ })).not.toBeInTheDocument();
  });

  it("shows every requirement on all LIVE cards, including long and inactive trades", () => {
    render(<LiveApp />);
    fireEvent.click(screen.getByRole("combobox", { name: /交易状态/ }));
    fireEvent.click(screen.getByRole("option", { name: "含未发布" }));
    const cards = screen.getAllByRole("article").map(card => {
      expect(within(card).queryByText(/还有\s+\d+\s+项/)).not.toBeInTheDocument();
      return [
        card.querySelector(".trade-card-heading strong")?.textContent,
        ...within(card).queryAllByRole("button", { name: /查看获取方式/ }).map(button => button.getAttribute("aria-label")),
      ];
    });
    const expected = tradesData.trades.map(trade => [
      trade.name.zh || trade.name.en,
      ...trade.requirements.map(({ name, quantity, unit }) =>
        `${name.zh || name.en}，${formatAmount(quantity)} ${unit}，查看获取方式`),
    ]);
    expect(cards.sort()).toEqual(expected.sort());
  });

  it("explains a crafted material as a short unlock, materials, and usage flow", () => {
    render(<LinkedApp />);

    fireEvent.change(screen.getByPlaceholderText("搜索合同、物品、奖励、飞船或地点"), {
      target: { value: "Metamaterial Test #146" },
    });
    fireEvent.click(screen.getAllByRole("button", { name: /超材料测试 #146.*查看获取方式/ })[0]);

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("先解锁制作蓝图")).toBeInTheDocument();
    const unlockTrade = queryDataset.trades.find(trade => trade.name.en === "Extra Special Wolf")!;
    expect(within(dialog).getByText(new RegExp(`完成交易：${escapeRegExp(unlockTrade.name.zh || unlockTrade.name.en)}`))).toBeInTheDocument();
    expect(within(dialog).getByText("准备材料并开始制作")).toBeInTheDocument();
    expect(within(dialog).getByText("钛")).toBeInTheDocument();
    expect(within(dialog).getByText("Titanium")).toBeInTheDocument();
    expect(within(dialog).getByText("愈金")).toBeInTheDocument();
    expect(within(dialog).getByText("约曼迪之眼")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("预计制作耗时：70 秒")).toHaveTextContent("70 秒");
    expect(within(dialog).getByText("可用于哪些交易")).toBeInTheDocument();
    expect(within(dialog).getAllByText("需要 1 个").length).toBeGreaterThan(0);
    expect(within(dialog).getByText("共 2 组材料")).toBeInTheDocument();
    const choice = within(dialog).getByText("二选一").parentElement!;
    expect(choice).toHaveTextContent("愈金");
    expect(choice).toHaveTextContent("约曼迪之眼");
    expect(choice).not.toHaveTextContent("钛");
    expect(within(dialog).getAllByText(/最低品质/)).toHaveLength(1);
    expect(dialog).toHaveTextContent("最低品质 700");
  });

  it("shows an identical accept/consume list only once, retaining each cost and both actions", () => {
    render(<CombinedApp />);
    fireEvent.click(screen.getAllByRole("button", { name: /超材料测试 #146.*查看获取方式/ })[0]);
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText("接取任一交易解锁蓝图")).toBeVisible();
    expect(dialog.queryByText("可用于哪些交易")).not.toBeInTheDocument();
    const list = within(dialog.getByRole("group", { name: "解锁蓝图" }));
    expect(list.getAllByRole("button")).toHaveLength(2);
    expect(list.getByRole("button", { name: /制备护甲.*上交 1 个/ })).toBeVisible();
    expect(list.getByTitle("阿斯加德")).toHaveAttribute("href", `https://lantu.gvyvoyagers.vip/#mission=${acceptId}`);
    fireEvent.click(list.getByRole("button", { name: /阿斯加德战斗改款.*上交 11 个/ }));
    expect(screen.getByRole("dialog", { name: "交易详情" })).toHaveTextContent("Asgard Fight Mod");
  });

  it("identifies a generic blueprint by its verified LIVE recipe and unlock pool", () => {
    render(<CombinedApp />);
    fireEvent.click(screen.getByRole("button", { name: "查看交易 制备护甲" }));
    const row = screen.getByRole("button", { name: /^超材料测试 #146 蓝图，/ });
    expect(row).toHaveTextContent("Metamaterial Test #146 Blueprint");
    fireEvent.click(row);
    const dialog = screen.getByRole("dialog", { name: "超材料测试 #146 蓝图" });
    expect(dialog).toHaveTextContent("Metamaterial Test #146 Blueprint");
    expect(within(dialog).getByRole("link", { name: "查看制作蓝图" }))
      .toHaveAttribute("href", `https://lantu.gvyvoyagers.vip/#blueprint=${blueprintId}`);
    expect(dialog).not.toHaveTextContent(/完成维科洛合同|完成以下交易|关联交易/);
  });

  it("keeps generic blueprint names and neutral trade navigation when the index is stale", () => {
    render(<StalePoolApp />);
    fireEvent.click(screen.getByRole("button", { name: "查看交易 制备护甲" }));
    fireEvent.click(screen.getByRole("button", { name: /^蓝图，/ }));
    const dialog = screen.getByRole("dialog", { name: "蓝图" });
    expect(dialog).not.toHaveTextContent(/超材料测试|Metamaterial Test|完成维科洛合同|完成以下交易/);
    expect(within(dialog).queryByRole("link")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("heading", { name: /关联交易/ })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: /阿斯加德战斗改款/ }));
    expect(screen.getByRole("dialog", { name: "交易详情" })).toHaveTextContent("Asgard Fight Mod");
  });

  it("separates unlocks from item missions, deduplicates links and keeps the local trade action", () => {
    render(<LinkedApp />);
    fireEvent.click(screen.getByRole("button", { name: /超材料测试 #146.*查看获取方式/ }));
    const modal = within(screen.getByRole("dialog"));
    expect(modal.getByRole("link", { name: "查看制作蓝图" })).toHaveAttribute("href", `https://lantu.gvyvoyagers.vip/#blueprint=${blueprintId}`);
    const unlocks = within(modal.getByRole("group", { name: "解锁蓝图" }));
    expect(unlocks.getAllByRole("link", { name: "任务详情" })).toHaveLength(3);
    expect(unlocks.getByText("相关任务：外部解锁")).toBeInTheDocument();
    expect(unlocks.queryByText(/第四笔解锁/)).not.toBeInTheDocument();
    fireEvent.click(unlocks.getByRole("button", { name: "展开其余 1 个任务" }));
    expect(unlocks.getByText(/第四笔解锁/)).toBeInTheDocument();
    const missions = within(modal.getByRole("group", { name: "获取物品" }));
    expect(missions.getByRole("link")).toHaveAttribute("href", `https://lantu.gvyvoyagers.vip/#mission=${rewardId}`);
    expect(unlocks.getByTitle("阿斯加德")).toHaveAttribute("href", `https://lantu.gvyvoyagers.vip/#mission=${acceptId}`);
    for (const link of modal.getAllByRole("link")) {
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
    }
    fireEvent.click(unlocks.getByRole("button", { name: "收起任务" }));
    expect(unlocks.queryByText(/第四笔解锁/)).not.toBeInTheDocument();
    fireEvent.click(unlocks.getByRole("button", { name: /接受交易：阿斯加德战斗改款/ }));
    expect(screen.getByRole("dialog", { name: "交易详情" })).toHaveTextContent("Asgard Fight Mod");
  });

  it("allows a linked blueprint reward without a recipe, skips invalid and unlisted mission IDs", () => {
    render(<LinkedApp />);
    fireEvent.click(screen.getByRole("button", { name: "查看交易 制备护甲" }));
    fireEvent.click(screen.getByRole("button", { name: /^护甲，.*查看获取方式/ }));
    const reward = screen.getByRole("dialog", { name: "护甲" });
    expect(within(reward).getByRole("link", { name: "查看制作蓝图" })).toHaveAttribute("href", `https://lantu.gvyvoyagers.vip/#blueprint=${blueprintId}`);
    expect(within(reward).getAllByRole("link", { name: "任务详情" })).toHaveLength(4);
    expect(reward).not.toHaveTextContent(/以下交易会获得|完成维科洛合同|展开其余/);
    expect(reward).not.toHaveTextContent(/准备材料|按 2 步制作/);
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: /RCMBNT-XTL-1.*查看获取方式/ }));
    expect(within(screen.getByRole("dialog")).queryByRole("link")).not.toBeInTheDocument();
  });

  it("retains neutral local unlocks without trusting another LIVE build's links or triggers", () => {
    render(<StaleApp />);
    fireEvent.click(screen.getByRole("button", { name: /超材料测试 #146.*查看获取方式/ }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByRole("link")).not.toBeInTheDocument();
    expect(dialog).not.toHaveTextContent(/接受交易：|完成交易：|外部解锁|单独获取任务/);
    expect(within(dialog).getByRole("button", { name: /相关交易：狼/ })).toBeInTheDocument();
  });

  it("renders the full AAA pearl grade, image path, and acquisition route", () => {
    render(<App />);
    fireEvent.change(screen.getByPlaceholderText("搜索合同、物品、奖励、飞船或地点"), {
      target: { value: "Irradiated Valakkar Pearl (Grade AAA)" },
    });
    const pearlName = "受辐射的瓦拉卡珍珠（AAA 级）";
    fireEvent.click(screen.getAllByRole("button", { name: new RegExp(`${escapeRegExp(pearlName)}.*查看获取方式`) })[0]);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: pearlName })).toBeInTheDocument();
    expect(within(dialog).getByText("Irradiated Valakkar Pearl (Grade AAA)")).toBeInTheDocument();
    expect(within(dialog).getByRole("img", { name: pearlName })).toHaveAttribute("src", expect.stringContaining("irradiated-valakkar-pearl-grade-aaa"));
    expect(within(dialog).getByText(/AAA 是稀有等级，不能把 AA 当作 AAA 上交/)).toBeInTheDocument();
  });

  it("uses official RCMBNT codes and explains Hyperion synthesis without upstream labels", () => {
    render(<App />);
    fireEvent.change(screen.getByPlaceholderText("搜索合同、物品、奖励、飞船或地点"), {
      target: { value: "RCMBNT-XTL-1" },
    });
    fireEvent.click(screen.getAllByRole("button", { name: /RCMBNT-XTL-1.*查看获取方式/ })[0]);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "RCMBNT-XTL-1" })).toBeInTheDocument();
    expect(dialog).not.toHaveTextContent("ASD Extract Module");
    expect(within(dialog).getByText(/任务：约里特卷宗：海伯利安项目/)).toBeInTheDocument();
    expect(within(dialog).getByText(/材料：反应物-01代码 \+ 催化剂-XTL代码/)).toBeInTheDocument();
    expect(within(dialog).getByText(/产出：RCMBNT-XTL-1/)).toBeInTheDocument();
  });
});
