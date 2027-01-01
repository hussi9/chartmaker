// How-to body for the three chart-tool pages. Every number and limit here is what the
// engine draws today (src/chart/plots, src/chart/format.ts); brand-and-tool-pages.test.ts checks them.
import type { GuideSection } from "./guideContent.ts";

export const TOOL_SECTIONS = {
  "/pie-chart-maker": [
    {
      heading: "A worked example",
      paragraphs: [
        "Say a month of spending is 1,500 on rent, 600 on food, 300 on travel and 600 on everything else, 3,000 in total. ChartGenie labels the slices Rent 1,500 · 50%, Food 600 · 20%, Travel 300 · 10% and Other 600 · 20%. You enter the amounts and the shares are worked out for you.",
        "Shares are rounded to whole percents, so three equal slices read 33%, 33% and 33%, which adds up to 99. If that will bother your readers, show the values without percentages.",
      ],
    },
    {
      heading: "Pie or donut?",
      paragraphs: [
        "Both show the same shares. The donut also prints the total in the middle, which helps when the size of the whole matters as much as the split. Either one reads best with five parts or fewer, so group the small ones into “Other”.",
      ],
    },
    {
      heading: "What a pie chart cannot show",
      paragraphs: [
        "A pie needs at least two rows, and none of them can be negative: a loss has no slice. For profit and loss, or for values that do not add up to one whole, use a bar graph.",
      ],
    },
  ],
  "/bar-graph-maker": [
    {
      heading: "Bars, ranked bars or stacked bars",
      paragraphs: [
        "Bars stand side by side and suit a handful of short labels. Ranked bars run left to right, which leaves room for long names; use the Sort button under the rows to put the largest first. A stacked look turns your rows into one bar split into its parts, so it shows a total and what it is made of.",
      ],
    },
    {
      heading: "Setting up your rows",
      paragraphs: [
        "Put one category on each row with its value next to it. The paste box and the row editor take one label and one value per row. Keep every value in the same unit: a chart that mixes dollars and percentages has no honest scale.",
        "Negative values are allowed, so a bar graph can show profit and loss. A chart draws the first 60 rows, and far fewer than that is easier to read.",
      ],
    },
    {
      heading: "Before you export",
      paragraphs: [
        "Each bar carries its value, and by default its share of the total. Turn the share off when the categories are not parts of one whole, such as temperatures or ratings. Then check the chart at the size you will post it, because labels that fit a slide may be too small on a phone.",
      ],
    },
  ],
  "/line-graph-maker": [
    {
      heading: "Setting up your points",
      paragraphs: [
        "Put one point on each row: the date or period first, then the value. Points are drawn in the order of the rows and spaced evenly, so keep them in time order and leave no gaps. If March is missing, April sits right next to February and the slope looks steeper than it was.",
        "A line needs at least two points. With only two, a before-and-after chart often says it better.",
      ],
    },
    {
      heading: "One line per chart",
      paragraphs: [
        "For a single series, the Growth Line look labels the last point, which is usually the number people want. Rows you paste or type hold one label and one value, so they draw one line. To compare two series, make two charts at the same post size and keep the units the same.",
      ],
    },
    {
      heading: "Line or area?",
      paragraphs: [
        "An area chart is the same line with the space below it filled. The fill gives weight to the amount, which suits totals such as revenue or visits. A plain line keeps attention on the direction, which suits rates and prices.",
      ],
    },
  ],
} satisfies Record<string, GuideSection[]>;
