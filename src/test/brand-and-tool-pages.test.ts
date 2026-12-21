import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { routeMetadata } from "../lib/routeMetadata";
import { searchContent, initialPageContent } from "../lib/searchContent";
import { structuredDataGraph } from "../lib/seo";
import { PLOTS } from "../chart/plots";
import { MAX_ROWS } from "../chart/plots/common";
import { formatValue } from "../chart/format";

// People search for the two-word spelling, so the name must be stated once in each place a search engine reads it.
describe("brand name spelling", () => {
  it("home carries a WebSite node with the two-word spelling; other pages do not repeat it", () => {
    const site = structuredDataGraph("/")["@graph"].filter((n) => n["@type"] === "WebSite");
    expect(site).toHaveLength(1);
    expect(site[0]).toMatchObject({ name: "ChartGenie", alternateName: "Chart Genie", url: "https://chartgenie.xyz/" });
    expect(structuredDataGraph("/pie-chart-maker")["@graph"].some((n) => n["@type"] === "WebSite")).toBe(false);
  });
  it("home crawler text states it", () => {
    expect(initialPageContent("/")).toContain("Chart Genie");
  });
});

const TOOLS = ["/pie-chart-maker", "/bar-graph-maker", "/line-graph-maker"] as const;
describe("chart tool pages", () => {
  for (const path of TOOLS) {
    it(`${path} has a title within the budget and a how-to body in crawler HTML`, () => {
      expect(routeMetadata[path].title.length).toBeLessThanOrEqual(60);
      expect(routeMetadata[path].title).toMatch(/^Free .* Maker/);
      const sections = searchContent[path].sections ?? [];
      expect(sections.length).toBeGreaterThanOrEqual(3);
      const html = initialPageContent(path);
      for (const s of sections) expect(html).toContain(`<h2>${s.heading}</h2>`);
    });
  }
  const text = (p: (typeof TOOLS)[number]) => JSON.stringify(searchContent[p].sections);

  it("pie numbers and limits match the engine", () => {
    const t = text("/pie-chart-maker");
    for (const [label, v] of [["Rent", 1500], ["Food", 600], ["Travel", 300], ["Other", 600]] as const)
      expect(t).toContain(`${label} ${formatValue(v, undefined, "number+pct", 3000)}`);
    expect(PLOTS.pie.accepts([{ id: "a", label: "a", value: 1 }]).ok).toBe(false);
    expect(PLOTS.pie.accepts([{ id: "a", label: "a", value: 1 }, { id: "b", label: "b", value: -1 }]).ok).toBe(false);
  });
  it("bar and line limits match the engine", () => {
    expect(PLOTS.bar.accepts([{ id: "a", label: "a", value: -1 }]).ok).toBe(true);
    expect(PLOTS.line.accepts([{ id: "a", label: "a", value: 1 }]).ok).toBe(false);
    expect(text("/bar-graph-maker")).toContain(`first ${MAX_ROWS} rows`);
  });
  it("does not promise several series: neither paste nor the row editor can set a group", () => {
    for (const file of ["src/insights/intake.ts", "src/components/editor/DataGrid.tsx", "src/components/intake/PasteBox.tsx"])
      expect(readFileSync(file, "utf8"), file).not.toMatch(/\bgroup\b/);
    const q = searchContent["/line-graph-maker"].questions.find((x) => /more than one series/.test(x.question));
    expect(q?.answer).toMatch(/^Not from your own rows/);
  });
});
