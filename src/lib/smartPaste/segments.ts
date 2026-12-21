import { STORE_SENDER_NAMES } from '@/config/smartPasteConfig';
import { hasStoreTone } from './normalize';
import type { SmartPasteSource, SpeakerMode, SpeakerSegment } from './types';

type LineKind = 'blank' | 'time' | 'read' | 'staff' | 'separator' | 'card' | 'text';

const TIME_LINE = /^(?:上午|下午|早上|晚上)?\s*\d{1,2}:\d{2}$/;
// 只剝除有證據的分隔線：昨天／今天／前天，或帶星期的日期；單獨的「2月1日」可能是客人訊息，不剝除。
const SEPARATOR_LINE = /^(?:昨天|今天|前天|(?:\d{4}[/.-])?\d{1,2}[/.-]\d{1,2}\s*[(（][一二三四五六日][)）]|\d{1,2}月\d{1,2}日\s*[(（][一二三四五六日][)）])\s*[▼▾]?$/;
// 店家推送的商品卡片文字（價格與按鈕）。
const CARD_LINE = /^(?:NT\s*\$\s*\d[\d,]*|線上訂購|立即購買|查看更多)$/i;
const staffNames = new Set(STORE_SENDER_NAMES.map((name) => name.trim().toLowerCase()));

function classify(line: string): LineKind {
  if (!line) return 'blank';
  if (TIME_LINE.test(line)) return 'time';
  if (/^已讀(?:\s*\d+)?$/.test(line)) return 'read';
  if (staffNames.has(line.toLowerCase())) return 'staff';
  if (SEPARATOR_LINE.test(line)) return 'separator';
  if (CARD_LINE.test(line)) return 'card';
  return 'text';
}

/** 看起來像客人提供的收件資料（手機、地址標籤、@姓名、XX小姐收、門牌）。 */
export function hasCustomerData(line: string): boolean {
  return (
    /(?:\+?886|0)\s*9(?:[\s-]?\d){8}/.test(line) ||
    /^@/.test(line) ||
    /(?:地址|收件人|姓名)\s*[:：]/.test(line) ||
    /(?:小姐|先生|太太|女士)收$/.test(line) ||
    /[路街巷弄][^號]{0,20}\d\s*號/.test(line)
  );
}

export interface SegmentResult {
  segments: SpeakerSegment[];
  speakerMode: SpeakerMode;
  cancelTitle: boolean;
}

/**
 * 依 LINE 桌機複製格式切段。文字先暫存，遇到結尾標記才判定：
 * 無「已讀」的時間 → 客人；「已讀」→ 店家；店家名＋已讀＋時間之後的文字 → 發話者不明；
 * 沒有任何結尾標記（含整段無標記、選取不完整）→ 發話者不明。
 */
export function segmentConversation(lines: string[], source: SmartPasteSource): SegmentResult {
  let cancelTitle = false;
  const cleaned = lines.filter((line) => {
    if (/\/\s*取消/.test(line) && line.length <= 30) {
      cancelTitle = true;
      return false;
    }
    return true;
  });
  const kinds = cleaned.map(classify);
  const segments: SpeakerSegment[] = [];
  const emit = (speaker: SpeakerSegment['speaker'], block: string[]) => {
    const kept = speaker === 'ambiguous' ? block.filter((line) => !hasStoreTone(line)) : block;
    if (kept.length) segments.push({ speaker, lines: kept });
  };

  if (source !== 'line') {
    emit('ambiguous', cleaned.filter((_, index) => kinds[index] === 'text'));
    return { segments, speakerMode: 'unknown', cancelTitle };
  }

  let state = 'open' as 'open' | 'storeText' | 'storeLead' | 'afterLead';
  let expectReadTime = false;
  let buffer: string[] = [];
  const take = () => {
    const block = buffer;
    buffer = [];
    return block;
  };
  /** 店家名＋已讀＋時間之後的文字：有客人資料或由客人時間結尾才保留。 */
  const flushAfterLead = (closedByCustomerTime: boolean) => {
    const block = take();
    if (closedByCustomerTime || block.some(hasCustomerData)) emit('ambiguous', block);
  };

  for (let index = 0; index < cleaned.length; index += 1) {
    const kind = kinds[index];
    if (kind === 'blank' || kind === 'card') continue;
    if (kind === 'separator') {
      // 日期分隔線代表換日：先結束沒有結尾證據的舊文字，不讓後一天的時間戳把它變成客人訊息。
      if (state === 'open') emit('ambiguous', take());
      else if (state === 'afterLead') flushAfterLead(false);
      else take();
      state = 'open';
      expectReadTime = false;
      continue;
    }
    if (kind === 'text') {
      buffer.push(cleaned[index]);
      continue;
    }
    if (kind === 'staff') {
      if (state === 'open') emit('ambiguous', take());
      else if (state === 'afterLead') flushAfterLead(false);
      else take();
      const next = kinds.slice(index + 1).find((item) => item !== 'blank');
      state = next === 'read' ? 'storeLead' : 'storeText';
      expectReadTime = false;
      continue;
    }
    if (kind === 'read') {
      if (state === 'open' || state === 'storeText') {
        take(); // 已讀前的文字屬店家
        state = 'open';
      } else if (state === 'afterLead') {
        flushAfterLead(false);
        state = 'open';
      }
      expectReadTime = true;
      continue;
    }
    // time
    if (expectReadTime) {
      expectReadTime = false;
      if (state === 'storeLead') state = 'afterLead';
      continue;
    }
    if (state === 'open') emit('customer', take());
    else if (state === 'afterLead') flushAfterLead(true);
    else take(); // 未讀的店家訊息
    state = 'open';
  }
  if (state === 'open') emit('ambiguous', take());
  else if (state === 'afterLead') flushAfterLead(false);

  const hasCustomer = segments.some((segment) => segment.speaker === 'customer');
  const hasAmbiguous = segments.some((segment) => segment.speaker === 'ambiguous');
  const speakerMode: SpeakerMode = !hasAmbiguous ? 'resolved' : hasCustomer ? 'partial' : 'unknown';
  return { segments, speakerMode, cancelTitle };
}
