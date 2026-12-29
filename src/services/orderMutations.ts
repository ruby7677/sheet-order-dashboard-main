import { adminFetch } from './adminApi';
import type {OrderItem}from '@/types/order';
export interface MutationReceipt {
  success: boolean;
  id: string;
  revision: string | number;
  items?: OrderItem[];
  total?: number;
  subtotal_cents?: number;
  shipping_cents?: number;
  adjustment_cents?: number;
  total_cents?: number;
  amount_state?: 'exact' | 'total_only' | 'unknown';
  warning?: string;
  message?: string;
  reused?: boolean;
}
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const isValidRevision=(rev:unknown):rev is string|number=>(typeof rev==='number'&&Number.isSafeInteger(rev)&&rev>=1)||(typeof rev==='string'&&/^[a-f0-9]{64}$/.test(rev));
/** Carries the server error code so callers can tell retryable rate limits from real failures. */
export class OrderMutationError extends Error {constructor(message:string,public code?:string){super(message);this.name='OrderMutationError';}}
/** Codes for per-minute limits: nothing was applied, or a held delete resumes with the same operation_id. */
export const RATE_LIMIT_CODES=['ADMIN_RATE_LIMITED','SHEETS_RATE_LIMITED'];
const DEFINITIVE_PREWRITE_REJECTIONS=[
 'INVALID_ORDER_MUTATION','INVALID_STATUS_MUTATION','INVALID_PAYMENT_MUTATION','INVALID_ITEMS_MUTATION',
 'INVALID_PRICING_MUTATION','INVALID_ORDER_ID','INVALID_JSON','INVALID_REQUEST',
 'STALE_ORDER','PRICE_SNAPSHOT_REQUIRED','PRICE_TOTAL_MISMATCH','ORDER_NOT_EDITABLE',
 'ORDER_ARCHIVED','ORDER_MIGRATION_PENDING','DUPLICATE_PRODUCT','OPERATION_ID_REUSED','OPERATION_REJECTED',
 'OPERATION_FORBIDDEN','ADMIN_RATE_LIMITED','ADMIN_LIMIT_UNAVAILABLE','CANCELLED_ORDER_CLOSED','ORDER_WRITE_BUSY',
 'PRICING_ALREADY_CONFIRMED','PRICING_CONFIRMATION_REQUIRED','PRICING_ITEMS_REQUIRED','EMPTY_PRICING_UPDATE',
 'UNKNOWN_PRODUCT','PRICE_MAPPING_REQUIRED','INVALID_AMOUNT','INVALID_TOTAL_AMOUNT',
 'INVALID_TOTAL_AFTER_ADJUSTMENT','UNMAPPED_ITEM_PRESENT','DELIVERY_RULE_REQUIRED','ORDER_STOCK_REJECTED',
 'ORDER_PHYSICAL_DELETE_DISABLED','ORDER_NOT_FOUND','LEGACY_ORDER_READ_ONLY','CATALOG_CONFLICT',
 'D1_ORDERS_NOT_ENABLED','RESHIP_PRICING_FORBIDDEN','ORDER_ALREADY_ARCHIVED','ORDER_NOT_ARCHIVED','RESHIP_COD_FORBIDDEN'
];
export async function mutateOrder(id:string,revision:string|number|undefined,intent:Record<string,unknown>,options:{deferRenumber?:boolean}={}):Promise<MutationReceipt>{
 if(!uuid.test(id))throw new Error('此訂單缺少 Q 欄識別，後台無法安全修改；請先在 Google Sheets 核對或清除舊訂單');
 if(!isValidRevision(revision))throw new Error('訂單資料版本不足，請重新載入後再操作');
 const fingerprint=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({id,...intent}))))).map(x=>x.toString(16).padStart(2,'0')).join('');
 const key='lopokao-admin-operation:'+id;let saved:{operation_id:string;expected_revision:string|number;fingerprint:string}|null=null;
 try{saved=JSON.parse(sessionStorage.getItem(key)||'null');}catch{throw new Error('操作紀錄無法確認，請先至待辦對帳頁核對');}
 if(saved&&typeof saved.expected_revision!==typeof revision)throw new Error('系統儲存模式已切換，此訂單先前操作結果尚未確認，請先至待辦對帳頁核對');
 if(saved&&saved.fingerprint!==fingerprint)throw new Error('此訂單先前操作結果尚未確認，請先對帳再修改');
 if(!saved){saved={operation_id:crypto.randomUUID(),expected_revision:revision,fingerprint};sessionStorage.setItem(key,JSON.stringify(saved));}
 const kind=String(intent.kind),path=kind==='delete'?(options.deferRenumber?'/api/orders?defer_renumber=1':'/api/orders'):`/api/orders/${kind}`;
 const {kind:ignored,...fields}=intent;
 const res=await adminFetch(path,{method:kind==='delete'?'DELETE':kind==='pricing'?'POST':'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,...fields,expected_revision:saved.expected_revision,operation_id:saved.operation_id})});
 if(!(res.headers.get('content-type')||'').includes('application/json'))throw new Error('管理登入或操作结果尚待確認，請重新登入後核對');
 const data=await res.json();
 if(!res.ok||!data.success){
  // Only explicit pre-write rejections allow a different intent; ambiguity stays recorded.
  if(DEFINITIVE_PREWRITE_REJECTIONS.includes(data.code))sessionStorage.removeItem(key);
  throw new OrderMutationError(data.message||'操作結果尚待確認，請先對帳',typeof data.code==='string'?data.code:undefined);
 }
 if(data.id!==id||!isValidRevision(data.revision))throw new Error('完成結果格式不符，請保留操作識別並先對帳');
 sessionStorage.removeItem(key);return data as MutationReceipt;
}
export function clearResolvedOperation(orderId:string):void{sessionStorage.removeItem('lopokao-admin-operation:'+orderId);}
