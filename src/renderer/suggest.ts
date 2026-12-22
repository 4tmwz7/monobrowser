// Draws the address bar suggestion rows; focus stays in the address field, only clicks are reported back.
type Row = { kind: "search" | "shortcut" | "tab" | "bookmark" | "history" | "url"; title: string; detail: string };
type Feature = {
  invoke: (channel: string, ...args: unknown[]) => Promise<unknown>;
  on: (channel: string, callback: (data: unknown) => void) => () => void;
};

const feature = (window as unknown as { browserApi: { feature: Feature } }).browserApi.feature;
const list = document.getElementById("list") as HTMLDivElement;
const MARKS: Record<Row["kind"], string> = { search: "?", shortcut: "!", tab: "⇥", bookmark: "★", history: "↺", url: "→" };

const span = (className: string, text: string): HTMLSpanElement => {
  const node = document.createElement("span");
  node.className = className;
  node.textContent = text;
  return node;
};

feature.on("suggest:state", (data) => {
  const { items, selected } = data as { items: Row[]; selected: number };
  list.replaceChildren(...items.map((item, index) => {
    const row = document.createElement("div");
    row.className = "row";
    row.setAttribute("role", "option");
    row.setAttribute("aria-selected", String(index === selected));
    const mark = span("mark", MARKS[item.kind] ?? "");
    mark.setAttribute("aria-hidden", "true");
    row.append(mark, span("title", item.title), span("detail", item.detail));
    row.addEventListener("mousedown", (event) => {
      if (event.button > 1) return;
      event.preventDefault();
      void feature.invoke("suggest:pick", index, event.button === 1 || event.ctrlKey);
    });
    return row;
  }));
});
