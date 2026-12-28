import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CustomSelect } from "../src/components/CustomSelect";

const options = Array.from({ length: 40 }, (_, index) => ({ value: String(index), label: `物品 ${index}` }));

describe("select keyboard navigation", () => {
  it("scrolls the active option inside the menu and exposes its accessible identity", () => {
    const onChange = vi.fn();
    render(<CustomSelect label="所需物品" value="0" options={options} onChange={onChange} />);
    const trigger = screen.getByRole("combobox", { name: "所需物品 物品 0" });
    trigger.focus();
    fireEvent.click(trigger);
    const menu = screen.getByRole("listbox");
    Object.defineProperty(menu, "clientHeight", { value: 80 });
    screen.getAllByRole("option").forEach((option, index) => {
      Object.defineProperty(option, "offsetTop", { value: index * 40 });
      Object.defineProperty(option, "offsetHeight", { value: 40 });
    });
    for (let index = 0; index < 5; index++) fireEvent.keyDown(trigger, { key: "ArrowDown" });
    expect(menu.scrollTop).toBe(165);
    expect(trigger).toHaveAttribute("aria-activedescendant", screen.getByRole("option", { name: "物品 5" }).id);
    const hovered = screen.getByRole("option", { name: "物品 4" });
    fireEvent.pointerOver(hovered);
    expect(trigger).toHaveAttribute("aria-activedescendant", screen.getByRole("option", { name: "物品 5" }).id);
    fireEvent.pointerMove(hovered, { pointerType: "mouse" });
    expect(trigger).toHaveAttribute("aria-activedescendant", hovered.id);
    fireEvent.keyDown(trigger, { key: "ArrowDown", repeat: true });
    expect(trigger).toHaveFocus();
    fireEvent.keyDown(trigger, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("5");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("opens at either end, scrolls within the list and cancels without changing the selection", () => {
    const onChange = vi.fn();
    render(<CustomSelect label="所需物品" value="7" options={options} onChange={onChange} />);
    const trigger = screen.getByRole("combobox");
    trigger.focus();
    expect(fireEvent.keyDown(trigger, { key: "Home" })).toBe(false);
    const menu = screen.getByRole("listbox");
    const rows = screen.getAllByRole("option");
    expect(trigger).toHaveAttribute("aria-activedescendant", rows[0].id);
    Object.defineProperty(menu, "clientHeight", { value: 80 });
    Object.defineProperty(rows.at(-1), "offsetTop", { value: 1560 });
    Object.defineProperty(rows.at(-1), "offsetHeight", { value: 40 });
    expect(fireEvent.keyDown(trigger, { key: "End" })).toBe(false);
    expect(menu.scrollTop).toBe(1525);
    expect(trigger).toHaveAttribute("aria-activedescendant", rows.at(-1)!.id);
    expect(rows[7]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(trigger, { key: "Home" });
    expect(menu.scrollTop).toBe(0);
    fireEvent.keyDown(trigger, { key: "Escape" });
    expect(onChange).not.toHaveBeenCalled();
    expect(trigger).not.toHaveAttribute("aria-activedescendant");
    expect(trigger).toHaveFocus();
    fireEvent.keyDown(trigger, { key: "End" });
    fireEvent.keyDown(trigger, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("39");
  });

  it.each(["Enter", " "])("ignores repeated %j without committing or reopening the menu", (key) => {
    const onChange = vi.fn();
    render(<CustomSelect label="所需物品" value="0" options={options} onChange={onChange} />);
    const trigger = screen.getByRole("combobox");
    fireEvent.keyDown(trigger, { key });
    expect(fireEvent.keyDown(trigger, { key, repeat: true })).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    fireEvent.keyDown(trigger, { key });
    expect(fireEvent.keyDown(trigger, { key, repeat: true })).toBe(false);
    expect(onChange).toHaveBeenCalledExactlyOnceWith("1");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
  });

  it("closes on Tab and returns focus to the trigger after a pointer selection", () => {
    render(<CustomSelect label="所需物品" value="0" options={options} onChange={vi.fn()} />);
    const trigger = screen.getByRole("combobox");
    fireEvent.click(trigger);
    fireEvent.keyDown(trigger, { key: "Tab" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(trigger);
    const option = screen.getByRole("option", { name: "物品 2" });
    option.focus();
    fireEvent.click(option);
    expect(trigger).toHaveFocus();
    expect(trigger).not.toHaveAttribute("aria-activedescendant");
  });

  it("keeps internal scrolling open but closes when the page moves away from its trigger", () => {
    render(<CustomSelect label="所需物品" value="0" options={options} onChange={vi.fn()} />);
    const trigger = screen.getByRole("combobox");
    fireEvent.click(trigger);
    fireEvent.scroll(screen.getByRole("listbox"));
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    fireEvent.scroll(document);
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    const rect = trigger.getBoundingClientRect();
    vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue({ ...rect, top: rect.top - 20 });
    fireEvent.scroll(document);
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });
});
