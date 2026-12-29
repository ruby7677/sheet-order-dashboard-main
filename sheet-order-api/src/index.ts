import {catalogVersionDiagnostic,checkoutGateway,checkoutMutationSchema,CheckoutGatewayError,storeSyncApplySchema,storeSyncPreviewSchema}from './services/CheckoutGateway';
import {backfillDeletedJournals,canAutoBackfillDeletedJournals}from './services/DeletedJournalBackfill';
import {listSharedCvsStores,saveSharedCvsStores,SHARED_CVS_MAX_BYTES}from './services/SharedStores';
import {getLatestSharedCatalog,resetEdgeStoreCatalogCache,searchSharedStoresAtEdgeDetailed}from './services/StoreCatalogEdge';
import type {CheckoutServiceBinding} from './services/CheckoutGateway';
import {z}from 'zod';
import {manualOrderInputSchema,manualGatewayResultSchema} from './services/ManualOrderContract';
import {CacheService} from './services/CacheService';
import {adminPolicy} from './security/adminPolicy';
import {readOrders,findDuplicateOrders,mutateOrder,deleteBatch,pendingOrders,auditOrders,reconcileOrder,renumberOrders} from './endpoints/orderManagement';
import {d1ArchiveOrders,d1CreateReshipOrder,d1CustomerOrdersByPhoneOrNext,d1GetCustomerDetail,d1GetOrderDetail,d1ListCustomersOrNext,d1PricingOrder,d1UnarchiveOrder,d1UpdateCustomer,d1UpdateOrderDetails} from './endpoints/d1AdminRoutes';
import {getSheetsMirrorStatus,runScheduledJobs,triggerSheetsMirrorSync} from './endpoints/sheetsMirrorRoutes';
import { CatalogService, CatalogError, visibleProducts } from './services/CatalogService';
import { OrderConflict } from './services/OrderContract';
import { parseOperationsPageQuery, safeOperationsPaginationError } from './services/OperationsPagination';
import type { OperationsPageEnvelope } from './services/OperationsPagination';
import {isWebp,productImageFileName,pruneOrphanProductImages,MAX_PRODUCT_IMAGE_BYTES,PRODUCT_ID_PATTERN,PROCESS_IMAGE_SLOTS,PROCESS_SLOT_PATTERN,processImageKey}from './services/ProductImageService';
import { bodyLimit } from 'hono/body-limit';
import { fromHono } from 'chanfana';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { allowedOrigins, requireAdmin } from './security/access';
import { GetCustomersFromSheet } from './endpoints/getCustomersFromSheet';
import { GetCustomerOrders } from './endpoints/getCustomerOrders';
import { GetAdminDashboard } from './endpoints/getAdminDashboard';
const app = new Hono<{ Bindings: Env }>();
const checkoutGatewayFailure=(route:'pending'|'reconcile'|'catalog-health'|'stores-sync',error:unknown):CheckoutGatewayError=>{
 const failure=error instanceof CheckoutGatewayError?error:new CheckoutGatewayError(503,'CATALOG_GATEWAY_UNEXPECTED_FAILURE');
 console.error(JSON.stringify({event:'checkout_gateway_failure',route,code:failure.code,status:failure.status}));
 return failure;
};
app.use('*', async (c, next) => {
  c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
  const origin = c.req.header('Origin');
  if (origin && !allowedOrigins(c.env).includes(origin)) return c.json({ success: false, code: 'ORIGIN_NOT_ALLOWED' }, 403);
  await next();
});
app.use('*', cors({ origin: (origin, c) => allowedOrigins(c.env).includes(origin) ? origin : null, allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'], allowHeaders: ['Content-Type', 'X-Requested-With', 'Cache-Control', 'Pragma', 'Expires'], credentials: true }));
app.get('/health', c => c.json({ success: true }));
app.use('*', requireAdmin);
app.use('/api/*',adminPolicy);
app.get('/api/auth/me', c => { const user=c.get('admin'); return c.json({ success:true, logged_in:true, user:{ id:user.id, username:user.email, email:user.email, full_name:user.email, role:user.role } }); });
app.post('/api/product-images/:id',bodyLimit({maxSize:MAX_PRODUCT_IMAGE_BYTES,onError:c=>c.json({success:false,message:'圖片超過 2MB'},413)}),async c=>{
 const id=c.req.param('id');if(!PRODUCT_ID_PATTERN.test(id))return c.json({success:false,message:'商品 ID 格式不正確'},400);
 if(!c.env.PRODUCT_IMAGES||!c.env.PRODUCT_IMAGE_BASE)return c.json({success:false,message:'圖片儲存尚未設定'},503);
 if((c.req.header('Content-Type')||'').split(';')[0]?.trim().toLowerCase()!=='image/webp')return c.json({success:false,message:'圖片格式須為 WebP'},415);
 const bytes=new Uint8Array(await c.req.arrayBuffer());if(!isWebp(bytes))return c.json({success:false,message:'圖片格式須為 WebP'},400);
 const file=productImageFileName(id,Date.now());
 try{await c.env.PRODUCT_IMAGES.put('products/'+file,bytes,{httpMetadata:{contentType:'image/webp'}});}catch{console.error('product_image_put_failed');return c.json({success:false,message:'圖片儲存暫時無法使用'},503);}
 return c.json({success:true,url:`${c.env.PRODUCT_IMAGE_BASE}/media/products/${file}`});
});
app.get('/api/process-images', async c => {
  if (!c.env.PRODUCT_IMAGES || !c.env.PRODUCT_IMAGE_BASE) return c.json({ success: false, message: '圖片儲存尚未設定' }, 503);
  const base = c.env.PRODUCT_IMAGE_BASE.replace(/\/+$/, '');
  try {
    const data = await Promise.all(PROCESS_IMAGE_SLOTS.map(async (item) => {
      const head = await c.env.PRODUCT_IMAGES!.head(processImageKey(String(item.slot)));
      return {
        ...item,
        url: `${base}/media/process/${item.slot}.webp`,
        updated_at: head?.uploaded instanceof Date ? head.uploaded.toISOString() : null,
      };
    }));
    return c.json({ success: true, data });
  } catch {
    console.error('process_image_list_failed');
    return c.json({ success: false, message: '圖片儲存暫時無法使用' }, 503);
  }
});
app.post('/api/process-images/:slot', bodyLimit({ maxSize: MAX_PRODUCT_IMAGE_BYTES, onError: c => c.json({ success: false, message: '圖片超過 2MB' }, 413) }), async c => {
  const slot = c.req.param('slot');
  if (!PROCESS_SLOT_PATTERN.test(slot)) return c.json({ success: false, message: '圖片位置不正確' }, 400);
  if (!c.env.PRODUCT_IMAGES || !c.env.PRODUCT_IMAGE_BASE) return c.json({ success: false, message: '圖片儲存尚未設定' }, 503);
  if ((c.req.header('Content-Type') || '').split(';')[0]?.trim().toLowerCase() !== 'image/webp') return c.json({ success: false, message: '圖片格式須為 WebP' }, 415);
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  if (!isWebp(bytes)) return c.json({ success: false, message: '圖片格式須為 WebP' }, 400);
  const base = c.env.PRODUCT_IMAGE_BASE.replace(/\/+$/, '');
  try {
    await c.env.PRODUCT_IMAGES.put(processImageKey(slot), bytes, { httpMetadata: { contentType: 'image/webp' } });
  } catch {
    console.error('process_image_put_failed');
    return c.json({ success: false, message: '圖片儲存暫時無法使用' }, 503);
  }
  return c.json({ success: true, slot: Number(slot), url: `${base}/media/process/${slot}.webp`, updated_at: new Date().toISOString() });
});
app.get('/api/stores/shared', async c => {
  const bucket = (c.env as Env & { SHARED_CVS_STORES?: R2Bucket }).SHARED_CVS_STORES;
  if (!bucket) return c.json({ success: false, message: '共享門市儲存空間（R2）尚未設定' }, 503);
  try {
    const { versions } = await listSharedCvsStores(bucket);
    return c.json({ success: true, versions });
  } catch {
    console.error('shared_stores_list_failed');
    return c.json({ success: false, message: '共享門市儲存空間暫時無法使用' }, 503);
  }
});
app.post('/api/stores/shared', bodyLimit({ maxSize: SHARED_CVS_MAX_BYTES, onError: c => c.json({ success: false, message: '門市 CSV 超過 2 MB 上限' }, 413) }), async c => {
  const bucket = (c.env as Env & { SHARED_CVS_STORES?: R2Bucket }).SHARED_CVS_STORES;
  if (!bucket) return c.json({ success: false, message: '共享門市儲存空間（R2）尚未設定' }, 503);
  if ((c.req.header('Content-Type') || '').split(';')[0]?.trim().toLowerCase() !== 'text/csv') {
    return c.json({ success: false, message: '內容格式須為 text/csv' }, 415);
  }
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  try {
    const saved = await saveSharedCvsStores(bucket, bytes, c.req.header('X-Store-Fetched-At'));
    if (!saved.ok) return c.json({ success: false, message: saved.error }, saved.status);
    resetEdgeStoreCatalogCache(p => { try { c.executionCtx.waitUntil(p); } catch { /* test env */ } });
    return c.json({ success: true, version: saved.version, count: saved.count, sha256: saved.sha256, fetched_at: saved.fetched_at });
  } catch {
    console.error('shared_stores_save_failed');
    return c.json({ success: false, message: '共享門市儲存空間暫時無法使用' }, 503);
  }
});
app.use('/api/settings/*', bodyLimit({maxSize:32768,onError:c=>c.json({success:false,message:'請求過大'},413)}));
app.get('/api/settings/products', async c => {try {const s=await new CatalogService(c.env.CATALOG_DB).snapshot();return c.json({success:true,data:visibleProducts(s.products,true),revision:s.revision,read_only:s.read_only});}catch{return c.json({success:false,message:'目前商品設定無法讀取'},503);}});
app.get('/api/settings/delivery', async c => {try {const s=await new CatalogService(c.env.CATALOG_DB).snapshot();return c.json({success:true,data:s.delivery,revision:s.revision,read_only:s.read_only});}catch{return c.json({success:false,message:'目前到貨日期設定無法讀取'},503);}});
const settingsFailure=(error:unknown)=>({success:false,message:error instanceof CatalogError?error.message:'設定儲存失敗，請重新載入確認'});
const pruneImages=(env:Env,products:ReadonlyArray<Record<string,unknown>>)=>env.PRODUCT_IMAGES&&env.PRODUCT_IMAGE_BASE?pruneOrphanProductImages(env.PRODUCT_IMAGES,products,env.PRODUCT_IMAGE_BASE).catch(()=>console.error('product_image_prune_failed')):Promise.resolve();
app.post('/api/settings/products',async c=>{try{const v=await c.req.json<{product:{id:string};expected_revision:number}>();const s=await new CatalogService(c.env.CATALOG_DB!).saveProduct(v.product?.id,v.product,v.expected_revision,c.get('admin').email,true);await pruneImages(c.env,s.products);return c.json({success:true,revision:s.revision});}catch(e){return c.json(settingsFailure(e),e instanceof CatalogError?e.status:503);}});
app.put('/api/settings/products/:id',async c=>{try{const v=await c.req.json<{product:unknown;expected_revision:number}>();const s=await new CatalogService(c.env.CATALOG_DB!).saveProduct(c.req.param('id'),v.product,v.expected_revision,c.get('admin').email);await pruneImages(c.env,s.products);return c.json({success:true,revision:s.revision});}catch(e){return c.json(settingsFailure(e),e instanceof CatalogError?e.status:503);}});
app.delete('/api/settings/products/:id',async c=>{try{const v=await c.req.json<{expected_revision:number}>();const s=await new CatalogService(c.env.CATALOG_DB!).saveProduct(c.req.param('id'),{is_active:false},v.expected_revision,c.get('admin').email);return c.json({success:true,revision:s.revision});}catch(e){return c.json(settingsFailure(e),e instanceof CatalogError?e.status:503);}});
app.put('/api/settings/delivery',async c=>{try{const v=await c.req.json<{settings:unknown;expected_revision:number}>();const s=await new CatalogService(c.env.CATALOG_DB!).saveDelivery(v.settings,v.expected_revision,c.get('admin').email);return c.json({success:true,revision:s.revision});}catch(e){return c.json(settingsFailure(e),e instanceof CatalogError?e.status:503);}});
app.on(['POST','PUT','DELETE'],'/api/settings/*',c=>c.json({success:false,code:'SETTINGS_STORAGE_PENDING',message:'不支援的設定操作'},503));
app.post('/api/admin/login', c => c.json({ success:false, code:'USE_CLOUDFLARE_ACCESS' }, 410));
app.post('/api/admin_login.php', c => c.json({ success:false, code:'USE_CLOUDFLARE_ACCESS' }, 410));
app.use('/api/*',bodyLimit({maxSize:65536,onError:c=>c.json({success:false,message:'請求過大'},413)}));
app.get('/api/orders',readOrders);app.get('/api/get_orders_from_sheet.php',readOrders);
app.get('/api/manual-orders/options',async c=>{try{const s=await new CatalogService(c.env.CATALOG_DB).snapshot();return c.json({success:true,data:{products:visibleProducts(s.products),delivery:s.delivery},revision:s.revision,read_only:s.read_only||(c.env as Env&{MANUAL_ORDER_READY?:string}).MANUAL_ORDER_READY!=='1'});}catch{return c.json({success:false,message:'手抄單設定目前無法讀取'},503);}});
app.post('/api/manual-orders/duplicates',findDuplicateOrders);
app.post('/api/manual-orders',async c=>{
 if(c.env.ORDER_WRITE_READY!=='1'||(c.env as Env&{MANUAL_ORDER_READY?:string}).MANUAL_ORDER_READY!=='1')return c.json({success:false,message:'手抄單尚未啟用',safe_to_restart:false},503);
 const parsed=manualOrderInputSchema.safeParse(await c.req.json().catch(()=>null));
 if(!parsed.success)return c.json({success:false,message:'請確認手抄單欄位與商品數量',safe_to_restart:false},400);
 try{const result=manualGatewayResultSchema.parse(await checkoutGateway((c.env as Env&{CATALOG_API?:CheckoutServiceBinding}).CATALOG_API,c.req.header('Cf-Access-Jwt-Assertion')||'',{action:'create_manual',...parsed.data},c.get('admin').email));if(result.result.success&&c.env.CACHE_KV)await Promise.all(['admin_dashboard_v2','admin_dashboard_v2_d1'].map((k)=>c.env.CACHE_KV.delete(CacheService.generateKey(k)).catch(()=>console.error('manual_dashboard_cache_clear_failed'))));return c.json(result.result,result.status);}
 catch(error){const failure=checkoutGatewayFailure('reconcile',error);return c.json({success:false,message:'入單結果尚待確認，請保留此頁並核對原單',safe_to_restart:false,code:failure.code},failure.status);}
});
app.get('/api/manual-orders/stores',async c=>{const query=c.req.query('query')||'';if(!query.trim()||query.length>100)return c.json({success:false,message:'請輸入門市名稱、地址或店號'},400);const sharedBucket=(c.env as Env&{SHARED_CVS_STORES?:R2Bucket}).SHARED_CVS_STORES;const waitUntil=(p:Promise<unknown>)=>{try{c.executionCtx.waitUntil(p);}catch{/* test env */}};if(sharedBucket){try{const edge=await searchSharedStoresAtEdgeDetailed(sharedBucket,query,{waitUntil});if(edge!==null){c.header('X-Store-Search-Source',`edge-${edge.source}`);c.header('Server-Timing',`load;dur=${edge.loadMs};desc="${edge.source}", search;dur=${edge.searchMs}`);return c.json({success:true,data:edge.data});}}catch{/* 共享區暫不可用時自動降級到既有 XAMPP 查詢 */}}try{const t0=Date.now();const data=await checkoutGateway((c.env as Env&{CATALOG_API?:CheckoutServiceBinding}).CATALOG_API,c.req.header('Cf-Access-Jwt-Assertion')||'',{action:'store_search',query});if(!Array.isArray(data))throw new Error('INVALID_STORES');c.header('X-Store-Search-Source','xampp-fallback');c.header('Server-Timing',`fallback;dur=${Date.now()-t0}`);return c.json({success:true,data});}catch{return c.json({success:false,message:'門市搜尋暫時無法完成，請稍後再試'},503);}});
app.get('/api/stores/catalog', async c => {
  const bucket = (c.env as Env & { SHARED_CVS_STORES?: R2Bucket }).SHARED_CVS_STORES;
  if (!bucket) return c.json({ success: false, message: '共享門市儲存空間（R2）尚未設定' }, 503);
  try {
    const latest = await getLatestSharedCatalog(bucket, p => { try { c.executionCtx.waitUntil(p); } catch { /* test env */ } });
    if (!latest) return c.json({ success: false, message: '尚無可用共享門市資料' }, 404);
    const etag = `"${latest.sha256 || latest.version}"`;
    if (c.req.header('If-None-Match') === etag) return new Response(null, { status: 304, headers: { ETag: etag, 'Cache-Control': 'private, max-age=300' } });
    return new Response(latest.text, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Cache-Control': 'private, max-age=300',
        ETag: etag,
        'X-Store-Version': latest.version,
        'X-Store-Sha256': latest.sha256,
      },
    });
  } catch {
    return c.json({ success: false, message: '共享門市儲存空間暫時無法使用' }, 503);
  }
});
app.get('/api/manual-orders/status',async c=>{const id=z.string().uuid().safeParse(c.req.query('id'));if(!id.success)return c.json({success:false,message:'訂單識別不正確'},400);try{const data=await checkoutGateway((c.env as Env&{CATALOG_API?:CheckoutServiceBinding}).CATALOG_API,c.req.header('Cf-Access-Jwt-Assertion')||'',{action:'manual_status',order_id:id.data});return c.json({success:true,data});}catch{return c.json({success:false,message:'原單資料尚無法恢復，請保留原頁或到待辦核對'},409);}});
app.get('/api/stores/sync', async c => {
  try {
    const binding = (c.env as Env & { CATALOG_API?: CheckoutServiceBinding }).CATALOG_API;
    const jwt = c.req.header('Cf-Access-Jwt-Assertion') || '';
    const data = await checkoutGateway(binding, jwt, { action: 'store_sync_status' });
    return c.json({ success: true, data });
  } catch (error) {
    const failure = checkoutGatewayFailure('stores-sync', error);
    return c.json({ success: false, message: '門市同步狀態暫時無法讀取', code: failure.code }, failure.status);
  }
});
app.get('/api/stores/sync/preview', async c => {
  const parsed = storeSyncPreviewSchema.safeParse({ action: 'store_sync_preview', version: c.req.query('version') || '' });
  if (!parsed.success) return c.json({ success: false, message: '版本代號不正確' }, 400);
  try {
    const binding = (c.env as Env & { CATALOG_API?: CheckoutServiceBinding }).CATALOG_API;
    const jwt = c.req.header('Cf-Access-Jwt-Assertion') || '';
    const data = await checkoutGateway(binding, jwt, parsed.data);
    return c.json({ success: true, data });
  } catch (error) {
    const failure = checkoutGatewayFailure('stores-sync', error);
    return c.json({ success: false, message: '門市同步預覽暫時無法讀取', code: failure.code }, failure.status);
  }
});
app.post('/api/stores/sync/apply', async c => {
  const raw = await c.req.json<{ version?: unknown; expected_sha256?: unknown }>().catch(() => null);
  const parsed = storeSyncApplySchema.safeParse(raw && typeof raw === 'object' && !Array.isArray(raw) ? { action: 'store_sync_apply', ...raw } : null);
  if (!parsed.success) return c.json({ success: false, message: '門市同步參數不正確' }, 400);
  try {
    const binding = (c.env as Env & { CATALOG_API?: CheckoutServiceBinding }).CATALOG_API;
    const jwt = c.req.header('Cf-Access-Jwt-Assertion') || '';
    const data = await checkoutGateway(binding, jwt, parsed.data);
    return c.json({ success: true, data });
  } catch (error) {
    const failure = checkoutGatewayFailure('stores-sync', error);
    return c.json({ success: false, message: '門市同步套用失敗，請稍後再試', code: failure.code }, failure.status);
  }
});
app.put('/api/orders/status',mutateOrder('status'));app.post('/api/update_order_status.php',mutateOrder('status'));
app.put('/api/orders/payment',mutateOrder('payment'));app.post('/api/update_payment_status.php',mutateOrder('payment'));
app.put('/api/orders/items',mutateOrder('items'));app.post('/api/update_order_items.php',mutateOrder('items'));
app.delete('/api/orders',mutateOrder('delete'));app.post('/api/delete_order.php',mutateOrder('delete'));
app.delete('/api/orders/batch',deleteBatch);app.post('/api/batch_delete_orders.php',deleteBatch);
app.post('/api/orders/pricing',mutateOrder('pricing'));
app.post('/api/orders/renumber',renumberOrders);
app.post('/api/orders/archive',d1ArchiveOrders);
app.get('/api/orders/pending',pendingOrders);app.post('/api/orders/reconcile',reconcileOrder);
app.get('/api/checkouts/pending',async c=>{
 let query;
 try{query=parseOperationsPageQuery(new URL(c.req.url).searchParams);}
 catch(error){const safe=error instanceof OrderConflict?safeOperationsPaginationError(error.code,error.status):null;return c.json({success:false,code:safe?.code||'OPERATIONS_PAGE_REQUEST_INVALID',message:safe?.message||'待辦分頁參數不正確'},safe?.status||400);}
 try{
  const binding=(c.env as Env&{CATALOG_API?:CheckoutServiceBinding}).CATALOG_API,jwt=c.req.header('Cf-Access-Jwt-Assertion')||'';
  const request=query.paginated?{action:'list_page' as const,page_size:query.pageSize,...(query.cursor?{cursor:query.cursor}:{})}:{action:'list' as const};
  const actor=c.get('admin').email;
  let result=await checkoutGateway(binding,jwt,request,actor);c.header('Cache-Control','no-store');
  if(!query.paginated&&!Array.isArray(result))throw new CheckoutGatewayError(503,'CATALOG_RESPONSE_INVALID');
  if(!query.paginated&&(result as unknown[]).length>100)throw new CheckoutGatewayError(409,'OPERATIONS_RELOAD_REQUIRED');
  const items=query.paginated?(result as OperationsPageEnvelope<unknown>).items:(result as unknown[]);
  // shortcut: 只檢查第一頁，殘留筆數超過一頁時再改成背景掃描
  if(!query.cursor&&canAutoBackfillDeletedJournals(c.env.ADMIN_WRITE_EMAILS,actor)){
   const backfill=await backfillDeletedJournals({
    db:c.env.CATALOG_DB,
    items:Array.isArray(items)?items:[],
    close:async(orderId)=>{await checkoutGateway(binding,jwt,{action:'close_missing_primary',order_id:orderId,reason:'後台刪除訂單自動補結案'});},
   });
   if(backfill.refetch){
    result=await checkoutGateway(binding,jwt,request,actor);
    if(!query.paginated&&!Array.isArray(result))throw new CheckoutGatewayError(503,'CATALOG_RESPONSE_INVALID');
    if(!query.paginated&&(result as unknown[]).length>100)throw new CheckoutGatewayError(409,'OPERATIONS_RELOAD_REQUIRED');
   }
  }
  if(query.paginated){const page=result as OperationsPageEnvelope<unknown>;return c.json({success:true,data:page.items,pagination:page.pagination});}
  return c.json({success:true,data:result});
 }catch(error){const failure=checkoutGatewayFailure('pending',error);return c.json({success:false,message:'下單／通知待辦清單暫時無法讀取',code:failure.code},failure.status);}
});
app.post('/api/checkouts/reconcile',async c=>{try{const v=checkoutMutationSchema.parse(await c.req.json());const binding=(c.env as Env&{CATALOG_API?:CheckoutServiceBinding}).CATALOG_API;const jwt=c.req.header('Cf-Access-Jwt-Assertion')||'';return c.json({success:true,data:await checkoutGateway(binding,jwt,v)});}catch(error){if(error instanceof z.ZodError)return c.json({success:false,message:'核對操作格式不正確'},400);const failure=checkoutGatewayFailure('reconcile',error);return c.json({success:false,message:'核對結果尚待確認，未自動補寫或重寄',code:failure.code},failure.status);}});
app.get('/api/checkouts/catalog-health',async c=>{try{const binding=(c.env as Env&{CATALOG_API?:CheckoutServiceBinding}).CATALOG_API;return c.json({success:true,data:await catalogVersionDiagnostic(binding)});}catch(error){const failure=checkoutGatewayFailure('catalog-health',error);return c.json({success:false,message:'商品服務目前無法讀取',code:failure.code},failure.status);}});
app.get('/api/orders/audit',auditOrders);
app.get('/api/orders/:id',d1GetOrderDetail);
app.put('/api/orders/:id/details',d1UpdateOrderDetails);
app.post('/api/orders/:id/pricing',d1PricingOrder);
app.post('/api/orders/:id/reship',d1CreateReshipOrder);
app.post('/api/orders/:id/unarchive',d1UnarchiveOrder);
app.get('/api/customers',d1ListCustomersOrNext);
app.get('/api/get_customers_from_sheet.php',d1ListCustomersOrNext);
app.get('/api/customers/orders',d1CustomerOrdersByPhoneOrNext);
app.get('/api/get_customer_orders.php',d1CustomerOrdersByPhoneOrNext);
const openapi = fromHono(app, { docs_url: null, redoc_url: null, openapi_url: null });
openapi.get('/api/customers', GetCustomersFromSheet);
openapi.get('/api/customers/orders', GetCustomerOrders);
openapi.get('/api/admin/dashboard', GetAdminDashboard);
openapi.get('/api/get_customers_from_sheet.php', GetCustomersFromSheet);
openapi.get('/api/get_customer_orders.php', GetCustomerOrders);
app.get('/api/customers/:id',d1GetCustomerDetail);
app.put('/api/customers/:id',d1UpdateCustomer);
app.get('/api/sheets-mirror/status',getSheetsMirrorStatus);
app.post('/api/sheets-mirror/sync',triggerSheetsMirrorSync);
const scheduled: ExportedHandlerScheduledHandler<Env> = (event, env, ctx) => {
  ctx.waitUntil(runScheduledJobs(event, env));
};
export default Object.assign(app, { scheduled });
