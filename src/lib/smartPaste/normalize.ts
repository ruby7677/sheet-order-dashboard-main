/** 全形英數符號轉半形、移除零寬字元、統一換行。逐字元處理，線性時間。 */
export function normalizeText(input: string): string {
  let output = '';
  for (const char of input.replace(/\r\n?/g, '\n')) {
    const code = char.codePointAt(0) ?? 0;
    if (code === 0x200b || code === 0x200c || code === 0x200d || code === 0xfeff) continue;
    if (code === 0x3000) output += ' ';
    else if (code >= 0xff01 && code <= 0xff5e) output += String.fromCodePoint(code - 0xfee0);
    else output += char;
  }
  return output;
}

/** 依行切開並去除前後空白（保留空字串以表示空白行）。 */
export function splitLines(text: string): string[] {
  return text.split('\n').map((line) => line.trim());
}

const DIGITS: Record<string, number> = { 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

/** 解析阿拉伯數字（完整讀取，不截斷）或 1～99 的中文數字；無法解析回傳 null。 */
export function parseQuantityToken(token: string): number | null {
  if (/^\d{1,3}(?:,\d{3})*$|^\d+$/.test(token)) return Number(token.replace(/,/g, ''));
  if (token === '十') return 10;
  const tens = /^([一二兩三四五六七八九])?十([一二三四五六七八九])?$/.exec(token);
  if (tens) return (tens[1] ? DIGITS[tens[1]] : 1) * 10 + (tens[2] ? DIGITS[tens[2]] : 0);
  return token.length === 1 && DIGITS[token] ? DIGITS[token] : null;
}

export const QUANTITY_TOKEN = '((?<!\\d)(?<!\\d[,.])(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?!\\d)(?![,.]\\d)|[一二兩三四五六七八九]?十[一二三四五六七八九]?|[一二兩三四五六七八九])';
export const QUANTITY_UNIT = '(?:條|个|個|份|盒|包)';

/** 以等長空白遮蔽符合的片段，保留其他字元的位置。 */
export function maskPattern(text: string, pattern: RegExp): string {
  return text.replace(pattern, (match) => ' '.repeat(match.length));
}

/** 遮蔽金額、帳號末碼、日期、時間、天數區間等會被誤判成數量的數字。 */
export function maskNoiseNumbers(text: string): string {
  let masked = text;
  for (const pattern of [
    /(?:NT\s*\$?|\$)\s*\d[\d,]*/gi,
    /\d[\d,]*\s*(?:元|塊)/g,
    /(?:共|總共|合計)\s*\d[\d,]*/g,
    /(?:後五碼|末五碼|帳號|後5碼)\s*[:：]?\s*\d+/g,
    /\d{2,4}[-/]\d{1,2}[-/]\d{1,2}/g,
    /\d{1,2}\s*月\s*\d{1,2}\s*[日號号]?/g,
    /\d{1,2}\/\d{1,2}/g,
    /\d{1,2}:\d{2}/g,
    /\d+\s*[-~～到]\s*\d+\s*天/g,
    /\d+\s*(?:號|樓|巷|弄|段|鄰|室)/g,
  ]) {
    masked = maskPattern(masked, pattern);
  }
  return masked;
}

/** 店家語氣核心詞（短詞，容忍跨行選取時的掉字）。 */
const STORE_TONE = /(麻煩給我們|請提供|跟您確認|感謝您|幫您安排|到貨唷|預計星期|您這筆訂單|我們收到|為您保留)/;

export function hasStoreTone(text: string): boolean {
  return STORE_TONE.test(text.replace(/\s+/g, ''));
}
