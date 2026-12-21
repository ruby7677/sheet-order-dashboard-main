import { STORE_PHONES } from '@/config/smartPasteConfig';
import { SELF_PICKUP_ADDRESS, TAIWAN_CITIES, TAIWAN_DISTRICTS } from '@/data/taiwanDistricts';
import { maskPattern } from './normalize';

const MOBILE = /(?<!\d)(?:\+?886[\s-]?|0)9(?:[\s-]?\d){8}(?!\d)/g;
const LANDLINE = /(?<!\d)(?:\(0\d{1,2}\)|0[2-8]\d?)[\s-]?\d{3,4}[\s-]?\d{4}(?!\d)/g;
const SHORT_MOBILE = /(?<!\d)09\d{6,7}(?!\d)/g;
const storePhones = new Set(STORE_PHONES);

export interface PhoneScan {
  phones: string[];
  incomplete: string[];
}

function toDomestic(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  return digits.startsWith('886') ? `0${digits.slice(3)}` : digits;
}

/** 找出手機與市話（國內格式），排除店家電話；位數不足的手機另列。 */
export function scanPhones(lines: string[]): PhoneScan {
  const phones: string[] = [];
  const incomplete: string[] = [];
  const add = (value: string) => {
    if (!storePhones.has(value) && !phones.includes(value)) phones.push(value);
  };
  const role = senderRoleMask(lines);
  lines.forEach((line, index) => {
    if (role[index]) return;
    let rest = line;
    for (const match of line.match(MOBILE) ?? []) add(toDomestic(match));
    rest = maskPattern(rest, MOBILE);
    for (const match of rest.match(LANDLINE) ?? []) add(toDomestic(match));
    rest = maskPattern(rest, LANDLINE);
    // 斷行切開的手機：兩段單獨都無效、合併後才有效時合併。
    const tail = /(\d{2,9})$/.exec(rest);
    const head = /^(\d{2,9})/.exec(lines[index + 1] ?? '');
    if (tail && head) {
      const joined = tail[1] + head[1];
      if (/^09\d{8}$/.test(joined)) {
        add(joined);
        rest = rest.slice(0, -tail[1].length);
      }
    }
    for (const match of rest.match(SHORT_MOBILE) ?? []) if (!incomplete.includes(match)) incomplete.push(match);
  });
  return { phones, incomplete: incomplete.filter((value) => !phones.some((phone) => phone.startsWith(value))) };
}

export interface ParsedAddress {
  district?: string;
  area?: string;
  address: string;
  ambiguousArea?: boolean;
  raw: string;
  /** 原行中被認定為地址的片段（供商品解析時移除）。 */
  matched: string;
  /** 在第幾行（段落內），用於判斷出現順序。 */
  line?: number;
  /** 此地址綁定了更正語句（同一行或緊接在「打錯了／更正」之後）。 */
  corrected?: boolean;
}

const toTai = (text: string) => text.replace(/台/g, '臺');
const FLOOR_FRAGMENT = /^(?:\d+樓(?:之\d+)?|之\d+|\d+室)$/;
const CORRECTION = /(改成|改為|更正|打錯|寫錯)/;
const CORRECTION_LINE = /^(?:地址)?(?:打錯了?|寫錯了?|更正|改一下)[:：,，!！。]*$/;
/** 寄件人／訂購人等角色資料不是收件資料。 */
export const SENDER_ROLE = /(寄件人|寄件者|訂購人|訂購者|付款人)/;
const ROLE_LABEL_ONLY = /(寄件人|寄件者|訂購人|訂購者|付款人)[^0-9\u4e00-\u9fff]*(?:電話|手機|地址|姓名)?\s*[:：]?\s*$/;

/** 標出屬於寄件人等角色的行：標籤所在行；標籤後沒有值時，連下一個非空行一起排除。 */
export function senderRoleMask(lines: string[]): boolean[] {
  const mask = lines.map((line) => SENDER_ROLE.test(line));
  lines.forEach((line, index) => {
    if (!ROLE_LABEL_ONLY.test(line)) return;
    const next = lines.findIndex((item, i) => i > index && item.trim() !== '');
    if (next >= 0) mask[next] = true;
  });
  return mask;
}
const ADDRESS_HINT = /[路街巷弄段里村]|\d+\s*號/;
const AREA_INDEX: Array<{ city: string; area: string }> = TAIWAN_CITIES.flatMap((city) =>
  TAIWAN_DISTRICTS[city].map((area) => ({ city, area }))
);

/** 解析單行地址；不是地址回傳 null。 */
export function parseAddressLine(line: string): ParsedAddress | null {
  let text = line;
  const label = /(?:地址|收件地址|寄送地址|送貨地址)\s*[:：]\s*/.exec(text);
  if (label) text = text.slice(label.index + label[0].length);
  text = text.replace(/^\d{3}(?:\d{2,3})?\s*/, '');
  const search = toTai(text);
  const cutDetail = (from: number) => {
    const rest = text.slice(from);
    let end = rest.length;
    for (let i = 0; i < rest.length; i += 1) {
      if (/[，,。；;]/.test(rest[i])) { end = i; break; }
      if (/\s/.test(rest[i])) {
        const next = rest.slice(i).trimStart();
        const sofar = rest.slice(0, i);
        // 空白後只在「還沒寫到號」且接門牌字元，或「已寫到號」且接樓層時延續；手機號碼一律截斷。
        const continues = /^(?:\+?886|0)9/.test(next)
          ? false
          : /號/.test(sofar) ? /^(?:\d+樓|之\d+|\d+F|[A-Za-z]?\d+室)/.test(next) : /^[0-9之巷弄號樓段路街]/.test(next);
        if (!continues) { end = i; break; }
      }
    }
    return rest.slice(0, end).replace(/\s+/g, '').replace(/(?:謝謝|感謝|多謝|麻煩了?|喔|唷|哦)+$/, '');
  };
  for (const city of TAIWAN_CITIES) {
    const at = search.indexOf(city);
    if (at < 0 || at > 10) continue;
    const afterCity = search.slice(at + city.length);
    const area = TAIWAN_DISTRICTS[city].find((name) => afterCity.startsWith(name));
    const start = at + city.length + (area?.length ?? 0);
    const detail = cutDetail(start);
    if (!ADDRESS_HINT.test(detail)) return null;
    const matched = text.slice(at, start) + detail;
    return area ? { district: city, area, address: detail, raw: line, matched } : { district: city, address: detail, raw: line, matched };
  }
  const hits = AREA_INDEX.filter(({ area }) => area.length >= 2 && search.startsWith(area));
  if (!hits.length) return null;
  const detail = cutDetail(hits[0].area.length);
  if (!/[路街巷弄段]/.test(detail) || !/\d+\s*號/.test(detail)) return null;
  const matched = text.slice(0, hits[0].area.length) + detail;
  if (new Set(hits.map((hit) => hit.city)).size > 1) return { address: matched, ambiguousArea: true, raw: line, matched };
  return { district: hits[0].city, area: hits[0].area, address: detail, raw: line, matched };
}

export interface AddressScan {
  addresses: ParsedAddress[];
  floorMerged: boolean;
  floorAmbiguous: boolean;
}

const STORE_ADDRESS_CORE = toTai(SELF_PICKUP_ADDRESS.replace(/[（(].*$/, ''));

/** 是否為店家自己的地址（完整門牌相同，括號說明不計）。 */
function isStoreAddress(parsed: ParsedAddress): boolean {
  return toTai(`${parsed.district ?? ''}${parsed.area ?? ''}${parsed.address}`.replace(/[（(].*$/, '')) === STORE_ADDRESS_CORE;
}

/** 掃描段落內地址；樓層碎片只在「恰好一個相鄰地址」時併入，夾在兩個地址中間不歸屬。 */
export function scanAddresses(lines: string[]): AddressScan {
  const role = senderRoleMask(lines);
  const parsedByLine = lines.map((line, index) => {
    if (role[index] || /(門市地址|門市住址|超商地址|店址)/.test(line)) return null;
    const parsed = parseAddressLine(line);
    if (!parsed) return null;
    const before = line.slice(0, Math.max(0, line.indexOf(parsed.matched)));
    parsed.line = index;
    parsed.corrected = CORRECTION.test(before) || CORRECTION_LINE.test(lines[index - 1] ?? '');
    return parsed;
  });
  let floorMerged = false;
  let floorAmbiguous = false;
  lines.forEach((line, index) => {
    if (!FLOOR_FRAGMENT.test(line)) return;
    const neighbors = [parsedByLine[index - 1], parsedByLine[index + 1]].filter((item): item is ParsedAddress => Boolean(item));
    if (neighbors.length === 1) {
      const target = neighbors[0];
      if (/樓/.test(line) && /樓/.test(target.address)) {
        // 相同樓層是複述；不同樓層無法判斷
        if (!target.address.includes(line)) floorAmbiguous = true;
        return;
      }
      if (!target.address.endsWith(line)) target.address += line; // 「之1」「3室」接在樓層後
      floorMerged = true;
    } else if (neighbors.length > 1) {
      floorAmbiguous = true;
    }
  });
  const addresses = parsedByLine.filter((item): item is ParsedAddress => Boolean(item) && !isStoreAddress(item as ParsedAddress));
  return { addresses, floorMerged, floorAmbiguous };
}

export interface NameHit {
  name: string;
  kind: 'label' | 'receiver' | 'receiverPlain' | 'glued' | 'mention' | 'order';
  source: string;
}

const NAME = '([\\u4e00-\\u9fff]{2,4}?)';
const STOP_FIRST = /^[我你妳您他她想要請再也還就麻在好對謝哦喔]/;
const STOP_WORDS = /^(?:電話|手機|聯絡|號碼|地址|姓名|收件|老闆|謝謝|感謝|管理|警衛|櫃台|櫃檯|大樓|公司|門口)/;

/** 找出姓名線索：label／receiver 可直接填入，其餘只當候選。 */
export function scanNames(lines: string[]): NameHit[] {
  const hits: NameHit[] = [];
  const ok = (name: string) => !STOP_FIRST.test(name) && !STOP_WORDS.test(name);
  const role = senderRoleMask(lines);
  lines.forEach((line, index) => {
    if (role[index]) return;
    const compact = line.replace(/[，,。!！~～]+$/, '').trim();
    const labels = compact.matchAll(new RegExp(`(?:姓名|收件人|收件者|收貨人)\\s*[:：]\\s*${NAME}(?=$|[\\s,，、:：0-9]|電話|手機|地址|收件)`, 'g'));
    for (const label of labels) if (ok(label[1])) hits.push({ name: label[1], kind: 'label', source: line });
    // 「XX小姐收」可自動填；省略稱謂的「XX收」只當候選；「代收」不是人名。
    const receiver = new RegExp(`^${NAME}(小姐|先生|太太|女士)?收$`).exec(compact);
    if (receiver && ok(receiver[1]) && !/代$/.test(receiver[1]) && !/代收$/.test(compact)) {
      hits.push({ name: receiver[1], kind: receiver[2] ? 'receiver' : 'receiverPlain', source: line });
    }
    const glued = new RegExp(`(?:^|[，,、\\s])@?${NAME}\\s*(?=(?:\\+?886|0)9)`).exec(compact);
    if (glued && ok(glued[1])) hits.push({ name: glued[1], kind: 'glued', source: line });
    const mention = new RegExp(`^@${NAME}(?=$|\\s)`).exec(compact);
    if (mention && ok(mention[1])) hits.push({ name: mention[1], kind: 'mention', source: line });
    const order = new RegExp(`^@?${NAME}(?:要)?訂`).exec(compact);
    if (order && ok(order[1])) hits.push({ name: order[1], kind: 'order', source: line });
  });
  return hits;
}
