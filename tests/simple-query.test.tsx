import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import LiveApp from "../src/App";
import itemsData from "../src/data/generated/items.json";
import tradesData from "../src/data/generated/trades.json";
import { formatAmount } from "../src/lib/display";
import { queryDataset } from "./fixtures/query-data";

// LiveApp keeps the real static imports; only the second instance uses known interaction examples.
vi.resetModules();
const inactiveGear = { ...queryDataset.trades[0], id: "inactive-gear", category: "gear", status: "inactive" };
vi.doMock("../src/data/generated/versioned-data.json", () => ({
  default: { datasets: [{ ...queryDataset, trades: [...queryDataset.trades, inactiveGear] }] },
}));
const { default: App } = await import("../src/App");
vi.doUnmock("../src/data/generated/versioned-data.json");
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

describe("simple material query flow", () => {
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
    expect(within(dialog).queryByRole("link")).not.toBeInTheDocument();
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
    render(<App />);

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
    expect(within(dialog).getByText("预计制作耗时：70 秒")).toBeInTheDocument();
    expect(within(dialog).getByText("可用于哪些交易")).toBeInTheDocument();
    expect(within(dialog).getAllByText("需要 1 个").length).toBeGreaterThan(0);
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
