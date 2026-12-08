// 路名與 CSV 規則須與潮吉站一致（共用同一份共享區）；案例沿用潮吉 tests/frontend/cvs-road-name.test.mjs。
import { describe, expect, it } from 'vitest';
import { roadName, toCsv, toFinalRows } from './cvs-road-name.js';
import { CITY_SLUGS, parseCsv, planStoreUpload } from './cvs-stores-data.js';
import { buildFetchedCsv, fetchOfficialStores } from './cvs-stores-fetch.js';
import { prepareSharedCsv } from './cvs-stores-shared.js';

describe('cvs-road-name', () => {
  it.each([
    ['台北市中山區民權東路二段96號98號1樓', '民權東路'],
    ['新北市板橋區21鄰復興路3號', '復興路'],
    ['高雄市路竹區路科十路11號1樓', '路科十路'],
    ['台北市中山區中原街37號.吉林路168巷22號', '中原街'],
    ['新北市三峽區鳶山里21鄰復興路447號', '復興路'],
    ['南投縣仁愛鄉大同村定遠新村路18-1號', '定遠新村路'],
    ['台中市大里區大里路97號1樓', '大里路'],
    ['台中市南區美村路二段188號', '美村路'],
    ['南投縣仁愛鄉定遠新村26之1號', '定遠新村'],
    ['苗栗縣大湖鄉下員坑39之1號', '下員坑'],
    ['台北市中山區', ''],
  ])('%s → %s', (address, road) => {
    expect(roadName(address)).toBe(road);
  });

  it('排序、去重、略過標題列，且 CSV 可原樣讀回', () => {
    const rows = toFinalRows([
      ['縣市', '地區', '門市編號', '門市名稱', '門市地址'],
      ['高雄市', '苓雅區', '000002   ', '乙', '高雄市苓雅區四維路1號'],
      ['台北市', '中山區', '000001', '甲', '台北市中山區吉林路209號1樓,2樓"B棟"'],
      ['台北市', '中山區', '000001', '甲', '台北市中山區吉林路209號1樓,2樓"B棟"'],
    ]);
    expect(rows.map((row) => row[2])).toEqual(['000001', '000002']);
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });

  it('buildFetchedCsv 與單遍解析複用通過共享預檢', () => {
    const byCity = new Map<string, string[][]>();
    const cities = Object.keys(CITY_SLUGS);
    cities.forEach((city, idx) => {
      byCity.set(city, [[city, '甲區', String(200000 + idx), `測試店${idx}`, `${city}甲區中正路${idx + 1}號`]]);
    });
    const { csv } = buildFetchedCsv(byCity);
    const plan = planStoreUpload(csv, {});
    expect(plan.blockers).toHaveLength(0);
    expect(plan.total).toBe(22);
    const prepared = prepareSharedCsv(csv, plan, { minRows: 22, maxRows: 100 });
    expect(prepared.ok).toBe(true);
    expect(prepared.rows).toBe(22);
  });

  it('fetchOfficialStores 支援並發抓取並維持縣市順序', async () => {
    const cities = Object.keys(CITY_SLUGS).slice(0, 4);
    const result = await fetchOfficialStores(
      async ({ city }: { city: string }) => ({
        city,
        towns_total: 1,
        next_offset: null,
        rows: [['甲區', String(300000 + cities.indexOf(city)), `${city}店`, `${city}甲區路1號`]],
        failed: [],
      }),
      { cities, concurrency: 3, interval: 0, wait: async () => {} },
    );
    expect(result.failed).toEqual([]);
    expect([...result.byCity.keys()]).toEqual(cities);
  });
});
