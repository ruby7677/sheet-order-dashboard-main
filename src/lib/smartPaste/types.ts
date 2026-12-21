import type { ManualOrderFields } from '@/components/ManualOrderFormSections';

export type SmartPasteSource = 'line' | 'facebook' | 'other';
export type SmartPasteConfidence = 'high' | 'low';
export type SpeakerMode = 'resolved' | 'partial' | 'unknown';
export type SmartPasteField = keyof ManualOrderFields | 'quantities' | 'paymentChoice';
export type ParsedPaymentChoice = 'cash-on-delivery' | 'bank-unpaid';

export interface SmartPasteCandidate {
  field: SmartPasteField;
  value: string | number;
  /** 商品候選時的 productId。 */
  productId?: string;
  /** 原句（給接單者對照）。 */
  source: string;
}

export interface RecipientCard {
  customerName?: string;
  phone?: string;
  district?: string;
  area?: string;
  address?: string;
  source: string;
}

export interface DateMention {
  text: string;
  parsed?: string;
  inPeriod?: boolean;
}

export interface SmartPasteResult {
  fields: Partial<ManualOrderFields>;
  quantities: Record<string, number>;
  storeQuery?: string;
  paymentChoice?: ParsedPaymentChoice;
  paidClaim?: string;
  phoneCandidates?: string[];
  overLimit?: Array<{ productId: string; requested: number; limit: number }>;
  candidates: SmartPasteCandidate[];
  recipientCard?: RecipientCard;
  dateMentions: DateMention[];
  amountMentions: Array<{ text: string; amount: number }>;
  speakerMode: SpeakerMode;
  confidence: Partial<Record<SmartPasteField, SmartPasteConfidence>>;
  warnings: string[];
  /** true 表示沒有任何可用資訊（含過長未解析）。 */
  empty: boolean;
}

/** 分段後的文字：customer＝確定是客人；ambiguous＝發話者不明但不像店家。 */
export interface SpeakerSegment {
  speaker: 'customer' | 'ambiguous';
  lines: string[];
}
