import type { ManualOrderFields } from '@/components/ManualOrderFormSections';
import type { DateMention, ParsedPaymentChoice } from './types';

const compact = (text: string) => text.replace(/\s+/g, '');
/** 含關鍵字的那一句是否為問句（問號或「嗎／呢」可能不在行尾，如「可以宅配嗎?謝謝」）。 */
const isQuestion = (line: string, keyword: RegExp) =>
  line.split(/[。！!；;]/).some((part) => keyword.test(compact(part)) && /[嗎呢?]/.test(part));

export interface DeliverySignal {
  method?: ManualOrderFields['deliveryMethod'];
  storeQuery?: string;
  /** 只能當候選（問句、泛稱「超商」）。 */
  candidateOnly: boolean;
  conflict: boolean;
  otherStore: boolean;
  source?: string;
}

const PICKUP = /(自取|來店|到店拿|店裡拿|去拿|自己拿|過去拿|來拿)/;
const NO_PICKUP = /(不要|不用|沒辦法)(自取|來店|去拿|過去拿)/;
const SEVEN = /(?<![\d-])(7-?11|7-?eleven|小七|統一超商)(?![\d])/i;
const NO_SEVEN = /(不是|不要|不用)(7-?11|7-?eleven|小七|統一超商|超商)/i;
const GENERIC_CVS = /超商/;
const OTHER_CVS = /(全家|萊爾富|OK超商|ok\s*mart|蝦皮店到店)/i;
const HOME = /(宅配|寄到府|送到府|送到家|寄到家)/;
const NO_HOME = /(不要|不用)(宅配|寄)/;
const POLITE_TAIL = /(?:謝謝|感謝|多謝|取貨|取件|門市|店)+$/;

function storeQueryFrom(text: string): string | undefined {
  const match = SEVEN.exec(text);
  if (!match) return undefined;
  const before = /([\u4e00-\u9fff]{2,8})$/.exec(text.slice(0, match.index).replace(/[，,。\s]+$/, ''));
  const after = /^[\s-]*([\u4e00-\u9fff]{2,10})/.exec(text.slice(match.index + match[0].length));
  const pick = (value?: string) => value?.replace(/^(?:寄到|寄|送到|到|在)/, '').replace(POLITE_TAIL, '').trim();
  const candidate = pick(before?.[1]) || pick(after?.[1]);
  return candidate && candidate.length >= 2 ? candidate : undefined;
}

/** 由客人文字判斷配送方式；否定句先排除，問句與泛稱只當候選。只有地址時不判定。 */
export function detectDelivery(lines: string[]): DeliverySignal {
  const joined = compact(lines.join(''));
  const otherStore = OTHER_CVS.test(joined);
  const pickup = PICKUP.test(joined) && !NO_PICKUP.test(joined);
  const seven = SEVEN.test(joined) && !NO_SEVEN.test(joined);
  const generic = !seven && !otherStore && GENERIC_CVS.test(joined) && !NO_SEVEN.test(joined);
  const home = HOME.test(joined) && !NO_HOME.test(joined);
  const chosen = [pickup, seven || generic, home].filter(Boolean).length;
  if (chosen > 1) return { conflict: true, candidateOnly: true, otherStore };
  // 提到不支援的超商時不自動選任何配送方式，只提示。
  if (otherStore) return { conflict: false, candidateOnly: true, otherStore };
  const keyword = seven ? SEVEN : pickup ? PICKUP : generic ? GENERIC_CVS : HOME;
  const line = lines.find((item) => keyword.test(compact(item)));
  const question = line ? isQuestion(line, keyword) : false;
  if (seven) return { method: '7-11門市', storeQuery: line ? storeQueryFrom(line) : undefined, candidateOnly: question, conflict: false, otherStore, source: line };
  if (generic) return { method: '7-11門市', candidateOnly: true, conflict: false, otherStore, source: line };
  if (pickup) return { method: '來店自取', candidateOnly: question, conflict: false, otherStore, source: line };
  if (home) return { method: '宅配到府', candidateOnly: question, conflict: false, otherStore, source: line };
  return { candidateOnly: false, conflict: false, otherStore };
}

export interface PaymentSignal {
  choice?: ParsedPaymentChoice;
  /** 問句（「可以貨到付款嗎?」）只能當候選。 */
  candidateOnly?: boolean;
  /** 提到系統不支援的付款方式（刷卡等）。 */
  unsupported?: boolean;
  paidClaim?: string;
  conflict: boolean;
  source?: string;
}

const COD = /(貨到付款|到付|收現|付現)/;
const COD_NEGATED = /(不是|不要|不用|沒有)(貨到付款|到付|付現)/;
const TRANSFER = /(匯款|轉帳|匯錢|轉錢|我轉\d|轉過去|匯過去|匯好了|轉好了)/;
const OTHER_PAYMENT = /(刷卡|信用卡|line\s*pay|街口|悠遊付|全支付)/i;
const TRANSFER_NEGATED = /(不是|不要|不用|不想|不能|沒辦法)(匯款|轉帳|匯錢|轉錢|匯|轉)/;
const PAID = /(已經?(匯款|匯|轉帳|轉|付款|付)|匯好了|轉好了|付好了|匯過去了|轉過去了)/;
const PAID_NEGATED = /(還沒|尚未|沒有|未)(匯|轉|付)/;

/** 付款方式：只採肯定語句；「已付款」只給待對帳提示，永不自動設為已收費。 */
export function detectPayment(lines: string[]): PaymentSignal {
  const joined = compact(lines.join(''));
  const codLine = lines.find((line) => COD.test(compact(line)) && !COD_NEGATED.test(compact(line)));
  const transferLine = lines.find((line) => TRANSFER.test(compact(line)) && !TRANSFER_NEGATED.test(compact(line)));
  const paidLine = PAID_NEGATED.test(joined) ? undefined : lines.find((line) => PAID.test(compact(line)));
  // 「已付款」本身不能證明是轉帳；刷卡等系統不支援的方式只提示。
  if (OTHER_PAYMENT.test(joined)) return { conflict: false, unsupported: true, source: lines.find((line) => OTHER_PAYMENT.test(line)) };
  if (codLine && transferLine) return { conflict: true, source: codLine };
  if (codLine) return { choice: 'cash-on-delivery', conflict: false, source: codLine, candidateOnly: isQuestion(codLine, COD) };
  if (transferLine) {
    return {
      choice: 'bank-unpaid',
      paidClaim: paidLine,
      conflict: false,
      source: transferLine,
      candidateOnly: isQuestion(transferLine, TRANSFER),
    };
  }
  return paidLine ? { conflict: false, paidClaim: paidLine } : { conflict: false };
}

/** 時段：先移除否定片段；「晚上」無對應選項，只提示不填。 */
export function detectTimeSlot(lines: string[]): { value?: ManualOrderFields['preferredTime']; evening: boolean } {
  const joined = compact(lines.join('')).replace(/(不要|不用|不能|沒辦法)(上午|早上|下午|晚上)/g, '');
  const morning = /(上午|早上)(送|到|拿|收)/.test(joined);
  const afternoon = /下午(送|到|拿|收)/.test(joined);
  const evening = /晚上(送|到|拿|收)/.test(joined);
  if (morning && !afternoon) return { value: '上午', evening };
  if (afternoon && !morning) return { value: '下午', evening };
  return { evening };
}

export function scanAmounts(lines: string[]): Array<{ text: string; amount: number }> {
  const output: Array<{ text: string; amount: number }> = [];
  for (const line of lines) {
    for (const match of line.matchAll(/(?:NT\s*\$?|\$)\s*(\d[\d,]{0,8})|(\d[\d,]{0,8})\s*(?:元|塊)/gi)) {
      const amount = Number((match[1] ?? match[2]).replace(/,/g, ''));
      if (amount > 0) output.push({ text: line, amount });
    }
  }
  return output;
}

const iso = (time: number) => new Date(time).toISOString().slice(0, 10);
const validDate = (year: number, month: number, day: number) => {
  const time = Date.UTC(year, month - 1, day);
  const date = new Date(time);
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? time : undefined;
};

/**
 * 只列客人段落的日期句。明確日期才換算（台北時間的今天，無年份推最近的未來日）；
 * 「明天」「週六」等相對日期無法得知訊息當天，只保留原句。
 */
export function scanDates(lines: string[], availableDates: readonly string[]): DateMention[] {
  const today = Date.parse(iso(Date.now() + 8 * 3600000));
  const year = new Date(today).getUTCFullYear();
  const output: DateMention[] = [];
  for (const line of lines) {
    const full = /(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(line);
    const monthDay = /(\d{1,2})\s*月\s*(\d{1,2})\s*[日號号]?/.exec(line) ?? /(?<![\d:/])(\d{1,2})\/(\d{1,2})(?![\d/])/.exec(line);
    let time: number | undefined;
    if (full) time = validDate(Number(full[1]), Number(full[2]), Number(full[3]));
    else if (monthDay) {
      const [month, day] = [Number(monthDay[1]), Number(monthDay[2])];
      time = validDate(year, month, day);
      if (time !== undefined && time < today) time = validDate(year + 1, month, day);
    } else if (!/(今天|明天|後天|大後天|(?:這|下)?(?:週|星期|禮拜)[一二三四五六日天])/.test(line)) continue;
    output.push(time === undefined ? { text: line } : { text: line, parsed: iso(time), inPeriod: availableDates.includes(iso(time)) });
  }
  return output;
}
