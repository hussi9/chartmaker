import { describe, it, expect } from 'vitest';
import { detect, detectCsvFile } from '@/insights/intake';

const SAMPLE = 'USA        87\nItaly      20\nUK         12\nIreland    15';

describe('detect()', () => {
  it('reads space-aligned cells', () => {
    const d = detect(SAMPLE);
    expect(d.kind).toBe('cells');
    expect(d.rows.map((r) => [r.label, r.value])).toEqual([['USA', 87], ['Italy', 20], ['UK', 12], ['Ireland', 15]]);
    expect(d.unit).toBeUndefined();
    expect(d.warnings).toEqual([]);
  });

  it('reads tab-separated spreadsheet cells with a header', () => {
    const d = detect('Country\tVisits\nUSA\t87\nItaly\t20');
    expect(d.kind).toBe('cells');
    expect(d.columns).toEqual(['Country', 'Visits']);
    expect(d.rows).toHaveLength(2);
    expect(d.rows[0]).toMatchObject({ label: 'USA', value: 87 });
  });

  it('reads comma-separated text as csv', () => {
    const d = detect('label,value\nMobile,62\nDesktop,30\nTablet,8');
    expect(d.kind).toBe('csv');
    expect(d.columns).toEqual(['label', 'value']);
    expect(d.rows.map((r) => r.value)).toEqual([62, 30, 8]);
  });

  it('parses a growth sentence into two dated rows with compact units', () => {
    const d = detect('Revenue grew from 12k in Jan to 34k in Jun');
    expect(d.kind).toBe('sentence');
    expect(d.rows.map((r) => [r.label, r.value])).toEqual([['Jan', 12000], ['Jun', 34000]]);
    expect(d.unit).toBe('compact');
    expect(d.title).toBe('Revenue');
  });

  it('parses an inline list sentence', () => {
    const d = detect('Tesla 1.8M, Ford 4.4M, GM 6.2M');
    expect(d.kind).toBe('sentence');
    expect(d.rows.map((r) => [r.label, r.value])).toEqual([['Tesla', 1_800_000], ['Ford', 4_400_000], ['GM', 6_200_000]]);
    expect(d.unit).toBe('compact');
  });

  it('keeps negatives and percent units', () => {
    const d = detect('Q1 -12%\nQ2 4%\nQ3 9%');
    expect(d.rows.map((r) => r.value)).toEqual([-12, 4, 9]);
    expect(d.unit).toBe('percent');
  });

  it('strips thousands separators and currency', () => {
    const d = detect('Rent $1,200\nFood $640\nTravel $310');
    expect(d.rows.map((r) => r.value)).toEqual([1200, 640, 310]);
    expect(d.unit).toBe('currency');
  });

  it('warns on mixed units and uses the majority', () => {
    const d = detect('A 10%\nB 20%\nC $30');
    expect(d.unit).toBe('percent');
    expect(d.warnings.some((w) => /mixed units/i.test(w))).toBe(true);
  });

  it('truncates past 500 rows with a warning', () => {
    const big = Array.from({ length: 620 }, (_, i) => `Row ${i}\t${i}`).join('\n');
    const d = detect(big);
    expect(d.rows).toHaveLength(500);
    expect(d.warnings.some((w) => /500/.test(w))).toBe(true);
  });

  it('returns empty for blank or number-free text', () => {
    expect(detect('').kind).toBe('empty');
    expect(detect('   \n ').kind).toBe('empty');
    expect(detect('hello there friend').kind).toBe('empty');
    expect(detect('hello there friend').rows).toEqual([]);
  });

  it('reads label: value pairs and "label - value" pairs', () => {
    expect(detect('Coffee: 4\nTea: 2').rows.map((r) => r.value)).toEqual([4, 2]);
    expect(detect('Coffee - 4\nTea - 2').rows.map((r) => r.label)).toEqual(['Coffee', 'Tea']);
  });

  it('gives every row a unique id', () => {
    const ids = detect(SAMPLE).rows.map((r) => r.id);
    expect(new Set(ids).size).toBe(4);
  });
});

describe('detectCsvFile()', () => {
  it('parses a CSV file with a header', async () => {
    const file = new File(['name,count\nA,1\nB,2\n'], 'data.csv', { type: 'text/csv' });
    const d = await detectCsvFile(file);
    expect(d.kind).toBe('csv');
    expect(d.columns).toEqual(['name', 'count']);
    expect(d.rows.map((r) => [r.label, r.value])).toEqual([['A', 1], ['B', 2]]);
  });
});

describe('thousands separators are not CSV commas', () => {
  it('parses "Revenue 3,400" lines as label + number, keeping every line', async () => {
    const { detect } = await import('@/insights/intake');
    const d = detect('Revenue 3,400\nGrowth 12%\nCosts 1,200');
    expect(d.rows.map((r) => [r.label, r.value])).toEqual([['Revenue', 3400], ['Growth', 12], ['Costs', 1200]]);
  });
  it('still reads a real CSV with a header', async () => {
    const { detect } = await import('@/insights/intake');
    const d = detect('label,value\nUSA,87\nItaly,20');
    expect(d.rows.map((r) => [r.label, r.value])).toEqual([['USA', 87], ['Italy', 20]]);
  });
});

// --- Multi-series intake (issue #7, slice 1) -------------------------------
// The spec addendum with fixtures A-E sits in a comment on #1 that is not pinned
// here, so the A/B/C/E inputs below are self-authored; they assert the shape the
// issue names. Fixture D values and the 73-character label are pinned.
describe('fromTable multi-series intake', () => {
  it('Fixture A gives 6 categories and 2 series in comma, tab and semicolon form', () => {
    const cells = [['Jan', '101', '201'], ['Feb', '102', '202'], ['Mar', '103', '203'], ['Apr', '104', '204'], ['May', '105', '205'], ['Jun', '106', '206']];
    const build = (delim: string) => [['month', 'revenue', 'costs'], ...cells].map((r) => r.join(delim)).join('\n');
    const comma = detect(build(','));
    expect(comma.kind).toBe('csv');
    expect(comma.droppedColumns).toEqual([]);
    expect(comma.rows).toHaveLength(12);
    expect([...new Set(comma.rows.map((r) => r.label))]).toEqual(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun']);
    expect([...new Set(comma.rows.map((r) => r.group))]).toEqual(['revenue', 'costs']);
    const key = (d: typeof comma) => d.rows.map((r) => [r.label, r.group, r.value]);
    expect(key(detect(build('\t')))).toEqual(key(comma));
    expect(key(detect(build(';')))).toEqual(key(comma));
  });

  it('Fixture B gives 4 series', () => {
    const d = detect('region,q1,q2,q3,q4\nEast,1,2,3,4\nWest,5,6,7,8');
    expect(d.rows).toHaveLength(8);
    expect([...new Set(d.rows.map((r) => r.group))]).toEqual(['q1', 'q2', 'q3', 'q4']);
    expect(d.droppedColumns).toEqual([]);
  });

  it('Fixture C keeps both series; the two missing cells are null with a warning', () => {
    const d = detect('month,revenue,costs\nJan,10,20\nFeb,11,21\nMar,12,\nApr,,22');
    expect(d.droppedColumns).toEqual([]);
    expect(d.rows.map((r) => `${r.label}/${r.group}=${r.value}`)).toEqual(['Jan/revenue=10', 'Jan/costs=20', 'Feb/revenue=11', 'Feb/costs=21', 'Mar/revenue=12', 'Apr/costs=22']);
    expect(d.warnings.some((w) => w.includes('Mar') && w.includes('costs'))).toBe(true);
    expect(d.warnings.some((w) => w.includes('Apr') && w.includes('revenue'))).toBe(true);
  });

  it('Fixture C leaves Mar costs and Apr revenue null in the grouped encoding', async () => {
    const { grouped } = await import('@/chart/plots/grouped');
    const d = detect('month,revenue,costs\nJan,10,20\nFeb,11,21\nMar,12,\nApr,,22');
    const g = grouped(d.rows, ['#111111', '#222222']);
    expect(g.categories).toEqual(['Jan', 'Feb', 'Mar', 'Apr']);
    expect(g.series.map((s) => s.name)).toEqual(['revenue', 'costs']);
    expect(g.series[0].values).toEqual([10, 11, 12, null]);
    expect(g.series[1].values).toEqual([20, 21, null, 22]);
  });

  it('Fixture D keeps per-series units and the pinned values', () => {
    const d = detect('channel,spend,conversion\nSearch,"$12,000",4.2%\nSocial,"$8,000",3.1%\nEmail,"$2,500",5.8%\nDirect,"$1,100",2.0%');
    const spend = d.rows.filter((r) => r.group === 'spend');
    const conv = d.rows.filter((r) => r.group === 'conversion');
    expect(spend.map((r) => r.value)).toEqual([12000, 8000, 2500, 1100]);
    expect(spend.every((r) => r.unit === 'currency')).toBe(true);
    expect(conv.map((r) => r.value)).toEqual([4.2, 3.1, 5.8, 2.0]);
    expect(conv.every((r) => r.unit === 'percent')).toBe(true);
  });

  it('Fixture E keeps a 73-character first label in full with one series', () => {
    const long = 'L'.repeat(73);
    const d = detect(`segment,value\n${long},10\nB,20\nC,30\nD,40`);
    expect(d.rows).toHaveLength(4);
    expect(d.rows[0].label).toBe(long);
    expect(d.rows.every((r) => r.group === undefined)).toBe(true);
    expect(d.droppedColumns).toEqual([]);
  });

  it('lists every skipped column with a reason', () => {
    expect(detect('month,revenue,notes\nJan,12000,n/a\nFeb,13000,n/a').droppedColumns).toEqual([{ name: 'notes', reason: 'non-numeric' }]);
    expect(detect('month,revenue,revenue\nJan,1,2\nFeb,3,4').droppedColumns).toEqual([{ name: 'revenue', reason: 'duplicate header' }]);
    expect(detect('month,revenue,extra\nJan,12000,\nFeb,13000,').droppedColumns).toEqual([{ name: 'extra', reason: 'empty column' }]);
    expect(detect('label,good,sparse\nA,1,1\nB,2,x\nC,3,\nD,4,').droppedColumns).toEqual([{ name: 'sparse', reason: 'few numeric cells' }]);
  });

  it('keeps thousands in a semicolon cell and reads a decimal comma only for 1-2 digits', () => {
    const d = detect('month;revenue\nJan;1,200\nFeb;1,300');
    expect(d.kind).toBe('csv');
    expect(d.rows.map((r) => r.value)).toEqual([1200, 1300]);
    expect(detect('metric;value\nA;4,2\nB;3,1').rows.map((r) => r.value)).toEqual([4.2, 3.1]);
    expect(detect('label,value\nA,"1,5"\nB,"2,5"').rows.map((r) => r.value)).toEqual([15, 25]);
  });
});

describe('fromLines and single-series warnings', () => {
  it('warns about a label with no value instead of dropping it silently', () => {
    const d = detect('Jan 10\nFeb 12\nMar');
    expect(d.rows.map((r) => r.label)).toEqual(['Jan', 'Feb']);
    expect(d.warnings.some((w) => w.includes('Mar'))).toBe(true);
    const csv = detect('month,revenue\nJan,10\nFeb,12\nMar');
    expect(csv.rows.map((r) => r.label)).toEqual(['Jan', 'Feb']);
    expect(csv.warnings.some((w) => w.includes('Mar'))).toBe(true);
  });

  it('warns when a single-series value cell cannot be parsed', () => {
    const d = detect('label,value\nA,1\nB,2\nC,x\nD,4');
    expect(d.rows.map((r) => r.label)).toEqual(['A', 'B', 'D']);
    expect(d.warnings.some((w) => w.includes('C'))).toBe(true);
  });
});
