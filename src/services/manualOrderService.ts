import { adminFetch } from './adminApi';
import { clearOrderCache } from './orderService';
import { clearCustomerCache } from './customerService';
import type { DuplicateCandidate, ManualOrderInput } from '../../sheet-order-api/src/services/ManualOrderContract';
import { duplicateCandidateSchema, manualOrderInputSchema } from '../../sheet-order-api/src/services/ManualOrderContract';
export type { DuplicateCandidate, ManualOrderInput };
export interface ManualProduct { id:string;name:string;price:number;unit?:string;stock_quantity:number;stock_status:string;is_active:boolean }
export interface ManualOptions { products:ManualProduct[]; delivery:{delivery_period:{start_date:string;end_date:string};delivery_rules:{home_delivery:{advance_days:number;exclude_sunday:boolean};store_pickup:{advance_days:number;exclude_sunday:boolean}}};revision:number;readOnly:boolean }
export interface ManualReceipt {success:boolean;order_id?:string;message?:string;sms_sent?:boolean;reused?:boolean;safe_to_restart?:boolean;customer_sync_pending?:boolean;stock_confirmation_pending?:boolean}
export interface ManualStore {id:string;name:string;address:string}
let active:{email:string;input:ManualOrderInput;fingerprint:string}|null=null;
let completed:{email:string;fingerprint:string;receipt:ManualReceipt}|null=null;
let inFlight:Promise<ManualReceipt>|null=null;
const key=(email:string)=>`lopokao-manual-request:${email}`;
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
function metadata(email:string):{id:string;fingerprint:string}|null {
 const raw=sessionStorage.getItem(key(email));if(raw===null)return null;
 let parsed;try{parsed=JSON.parse(raw);}catch{throw new Error('待確認訂單識別無法核對，請到待辦對帳處理');}
 if(!parsed||!uuid.test(parsed.id||'')||!/^[a-f0-9]{64}$/.test(parsed.fingerprint||''))throw new Error('待確認訂單識別無法核對，請到待辦對帳處理');
 return parsed;
}
export const hasManualPending=(email:string)=>sessionStorage.getItem(key(email))!==null;
async function fingerprint(input:ManualOrderInput):Promise<string>{
 const {requestId:_id,catalogRevision:_revision,...fields}=input.order;
 const products=Object.fromEntries(Object.entries(fields.products).sort(([a],[b])=>a.localeCompare(b)));
 const ordered=Object.fromEntries(Object.entries({...fields,products}).sort(([a],[b])=>a.localeCompare(b)));
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({order:ordered,send_sms:input.send_sms})));
 return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}
async function json(response:Response):Promise<Record<string,unknown>>{
 if(!response.headers.get('content-type')?.includes('application/json'))throw new Error('服務回應尚無法核對，請保留原單');
 try{return await response.json();}catch{throw new Error('服務回應尚無法核對，請保留原單');}
}
export async function getManualOptions():Promise<ManualOptions>{
 const response=await adminFetch('/manual-orders/options'),result=await json(response);
 const data=result.data as Pick<ManualOptions,'products'|'delivery'>|undefined;
 if(!response.ok||result.success!==true||!data||!Array.isArray(data.products)||!data.delivery||!Number.isInteger(result.revision))throw new Error('手抄單設定目前無法讀取，請重新載入');
 return {...data,revision:result.revision as number,readOnly:result.read_only!==false};
}
const STORE_CATALOG_TTL_MS=5*60*1000;
const STORE_CATALOG_RETRY_COOLDOWN_MS=60*1000;
let storeCatalogCache:{text:string;lower:string;fetchedAt:number}|null=null;
let storeCatalogInFlight:Promise<boolean>|null=null;
let storeCatalogFailedUntil=0;
function parseStoreCsvLine(line:string):string[]{
 if(!line.includes('"'))return line.split(',');
 const cells:string[]=[];let cell='',quoted=false;
 for(let i=0;i<line.length;i+=1){
  const ch=line[i];
  if(ch==='"'&&quoted&&line[i+1]==='"'){cell+='"';i+=1;}
  else if(ch==='"')quoted=!quoted;
  else if(ch===','&&!quoted){cells.push(cell);cell='';}
  else cell+=ch;
 }
 cells.push(cell);
 return cells;
}
function filterLocalStoreCatalog(text:string,lower:string,rawQuery:string,limit=30):ManualStore[]{
 const query=rawQuery.trim();
 if(!query)return [];
 const needle=query.toLowerCase(),results:ManualStore[]=[],len=lower.length;
 let offset=0;
 while(offset<len){
  const hit=lower.indexOf(needle,offset);
  if(hit===-1)break;
  const ls=text.lastIndexOf('\n',hit),start=ls===-1?0:ls+1;
  const le=text.indexOf('\n',hit),end=le===-1?len:le;
  offset=end+1;
  const line=text.slice(start,end>start&&text.charCodeAt(end-1)===13?end-1:end);
  if(!line)continue;
  const row=parseStoreCsvLine(line);
  if(row.length!==6)continue;
  const code=row[2]?.trim()||'',name=row[4]?.trim()||'',address=row[5]?.trim()||'';
  if(!/^\d{6}$/.test(code))continue;
  if(!code.toLowerCase().includes(needle)&&!name.toLowerCase().includes(needle)&&!address.toLowerCase().includes(needle))continue;
  results.push({id:code,name,address});
  if(results.length>=limit)break;
 }
 return results;
}
export function resetManualStoreCatalogCache():void{
 storeCatalogCache=null;storeCatalogInFlight=null;storeCatalogFailedUntil=0;
}
export function searchManualStoresLocal(query:string,limit=30):ManualStore[]|null{
 if(!storeCatalogCache||Date.now()-storeCatalogCache.fetchedAt>=STORE_CATALOG_TTL_MS)return null;
 return filterLocalStoreCatalog(storeCatalogCache.text,storeCatalogCache.lower,query,limit);
}
export async function preloadManualStoreCatalog():Promise<boolean>{
 const now=Date.now();
 if(storeCatalogCache&&now-storeCatalogCache.fetchedAt<STORE_CATALOG_TTL_MS)return true;
 if(now<storeCatalogFailedUntil)return false;
 if(storeCatalogInFlight)return storeCatalogInFlight;
 storeCatalogInFlight=(async()=>{
  try{
   const response=await adminFetch('/stores/catalog');
   if(!response.ok){storeCatalogFailedUntil=Date.now()+STORE_CATALOG_RETRY_COOLDOWN_MS;return false;}
   const raw=await response.text();
   const text=raw.charCodeAt(0)===0xfeff?raw.slice(1):raw;
   if(!text.trim()){storeCatalogFailedUntil=Date.now()+STORE_CATALOG_RETRY_COOLDOWN_MS;return false;}
   storeCatalogCache={text,lower:text.toLowerCase(),fetchedAt:Date.now()};
   storeCatalogFailedUntil=0;
   return true;
  }catch{
   storeCatalogFailedUntil=Date.now()+STORE_CATALOG_RETRY_COOLDOWN_MS;
   return false;
  }finally{
   storeCatalogInFlight=null;
  }
 })();
 return storeCatalogInFlight;
}
export async function searchManualStores(query:string,signal?:AbortSignal):Promise<ManualStore[]>{
 const trimmed=query.trim();
 if(!trimmed)return [];
 const localHit=searchManualStoresLocal(trimmed);
 if(localHit!==null)return localHit;
 if(storeCatalogInFlight){
  await storeCatalogInFlight;
  if(signal?.aborted)throw new DOMException('Aborted','AbortError');
  const afterPreload=searchManualStoresLocal(trimmed);
  if(afterPreload!==null)return afterPreload;
 }
 const response=await adminFetch(`/manual-orders/stores?query=${encodeURIComponent(trimmed)}`,{signal}),result=await json(response);
 if(!response.ok||result.success!==true||!Array.isArray(result.data))throw new Error('門市搜尋暫時無法完成，請稍後再試');
 return result.data as ManualStore[];
}
export async function recoverManualDraft(email:string):Promise<ManualOrderInput|null>{
 const saved=metadata(email);if(!saved)return null;
 if(active?.email===email&&active.input.order.requestId===saved.id)return active.input;
 const response=await adminFetch(`/manual-orders/status?id=${encodeURIComponent(saved.id)}`),result=await json(response);
 const input=result.data as ManualOrderInput|undefined;
 if(!response.ok||result.success!==true||input?.order?.requestId!==saved.id||await fingerprint(input)!==saved.fingerprint)throw new Error('原單資料尚無法恢復，請保留原頁或到待辦對帳處理');
 active={email,input:JSON.parse(JSON.stringify(input)),fingerprint:saved.fingerprint};return active.input;
}
export async function submitManualOrder(email:string,order:Omit<ManualOrderInput['order'],'requestId'>,sendSms:boolean):Promise<ManualReceipt>{
 const saved=metadata(email);const input:ManualOrderInput={order:{...order,requestId:saved?.id||crypto.randomUUID()},send_sms:sendSms};
 if(!manualOrderInputSchema.safeParse(input).success)throw new Error('請確認手抄單欄位、日期與商品數量');
 const hash=await fingerprint(input);
 if(saved&&saved.fingerprint!==hash)throw new Error('上一筆結果尚待確認，請核對原單，勿變更內容建立新單');
 if(completed?.email===email&&completed.fingerprint===hash)return {...completed.receipt,reused:true};
 if(inFlight){if(active?.email!==email||active.fingerprint!==hash)throw new Error('另一筆手抄單仍在處理');return inFlight;}
 sessionStorage.setItem(key(email),JSON.stringify({id:input.order.requestId,fingerprint:hash}));
 active={email,input:JSON.parse(JSON.stringify(input)),fingerprint:hash};
 inFlight=sendActive();try{return await inFlight;}finally{inFlight=null;}
}
async function sendActive():Promise<ManualReceipt>{
 const pending=active;if(!pending)throw new Error('沒有可核對的原單');
 const response=await adminFetch('/manual-orders',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(pending.input)});
 const raw=await json(response);
 if(typeof raw.success!=='boolean')throw new Error('入單結果尚待確認，請核對原單');
 const result=raw as unknown as ManualReceipt;
 if(response.ok&&result.success===true&&result.order_id===pending.input.order.requestId){sessionStorage.removeItem(key(pending.email));active=null;completed={email:pending.email,fingerprint:pending.fingerprint,receipt:result};clearOrderCache();clearCustomerCache();return result;}
 if(response.status===400&&result.success===false&&result.safe_to_restart===true){sessionStorage.removeItem(key(pending.email));active=null;}
 const message=typeof result.message==='string'&&!/[<>]/.test(result.message)?result.message:'入單結果尚待確認，請保留原單並核對';
 throw new Error(message);
}
export async function retryManualOrder(email:string):Promise<ManualReceipt>{
 if(inFlight){if(active?.email!==email)throw new Error('另一位管理員的手抄單仍在處理');return inFlight;}
 const original=await recoverManualDraft(email);if(!original)throw new Error('沒有可核對的原單');
 inFlight=sendActive();try{return await inFlight;}finally{inFlight=null;}
}
/** Drop a pending marker whose original request cannot be recovered. Never touches a recoverable draft or a request in flight. */
export function discardUnrecoverableManualPending(email:string):void{
 if(inFlight)throw new Error('手抄單仍在處理，請稍後');
 if(active?.email===email)throw new Error('原單資料仍可核對，請使用「核對原手抄單」');
 sessionStorage.removeItem(key(email));completed=null;
}
export async function findDuplicateCandidates(phone:string,date:string,signal?:AbortSignal):Promise<DuplicateCandidate[]>{
 const response=await adminFetch('/manual-orders/duplicates',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({phone,date}),signal}),result=await json(response);
 if(!response.ok||result.success!==true)throw new Error('重複建單檢查暫時無法完成');
 const parsed=duplicateCandidateSchema.array().safeParse(result.data);
 if(!parsed.success)throw new Error('重複建單檢查暫時無法完成');
 return parsed.data;
}
export function beginAnotherManualOrder(email:string):void{
 if(hasManualPending(email)||inFlight)throw new Error('上一筆結果尚待確認');
 active=null;completed=null;
}
