import {z}from 'zod';
import {Hono} from 'hono';
import {bodyLimit} from 'hono/body-limit';
import {CatalogService,CatalogError,visibleProducts} from './services/CatalogService';
import {CatalogOrderService} from './services/CatalogOrderService';
import {CatalogOrderError} from './services/CatalogOrderSchemas';
import {OrderConflict} from './services/OrderContract';
import {safeOperationsPaginationError} from './services/OperationsPagination';
import {verifyServiceRequest} from './security/serviceAuth';
import {AccessError,allowedOrigins,verifyAccessToken} from './security/access';
import type {AdminIdentity} from './security/access';
import {checkoutReconciliation} from './services/CheckoutReconciliation';
import {checkoutRequestSchema} from './services/CheckoutGateway';
import {getSharedCvsStoreObject, SHARED_CVS_VERSION_PATTERN} from './services/SharedStores';
import {findLatestSharedVersion} from './services/StoreCatalogEdge';
const app=new Hono<{Bindings:Env}>();
app.use('*',bodyLimit({maxSize:32768,onError:c=>c.json({success:false,message:'請求過大'},413)}));
app.use('*',async(c,next)=>{c.header('Cache-Control','no-store');c.header('X-Content-Type-Options','nosniff');await next();});
app.onError((e,c)=>{
 if(e instanceof CatalogOrderError)return c.json({success:false,code:e.code,message:e.message},e.status);
 return c.json({success:false,message:e instanceof CatalogError?e.message:'設定服務暫時無法使用'},e instanceof CatalogError?e.status:503);
});
app.get('/public/catalog',async c=>{const s=await new CatalogService(c.env.CATALOG_DB!).snapshot();const delivery=structuredClone(s.delivery);delete delivery.delivery_period.updated_by;return c.json({success:true,data:{products:visibleProducts(s.products),delivery},revision:s.revision});});
// Same day format as api/catalog_version.php (Asia/Taipei, Y-m-d) so clients roll over at local midnight.
const taipeiDay=(now=new Date()):string=>{const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now).map(x=>[x.type,x.value]));return `${p.year}-${p.month}-${p.day}`;};
app.get('/public/version',async c=>{const revision=await new CatalogService(c.env.CATALOG_DB!).version();return c.json({success:true,revision,day:taipeiDay()});});
app.post('/internal/checkout-reconciliation',async c=>{
 const origin=c.req.header('Origin');
 if(origin&&!allowedOrigins(c.env).includes(origin))return c.json({success:false,message:'來源不允許'},403);
 const admins=['ruby7677@gmail.com','wade7616@gmail.com'];
 const configured=(c.env.ADMIN_EMAILS||'').split(',').map(x=>x.trim().toLowerCase()).filter(Boolean).sort();
 if(c.env.ACCESS_TEAM_DOMAIN!=='767780.cloudflareaccess.com'||c.env.ACCESS_AUDIENCE!=='acba9bfaa5b6ea9abaac4bfd10b052aba1c0cec6a99166d995f5f95353099438'||JSON.stringify(configured)!==JSON.stringify([...admins].sort()))return c.json({success:false,message:'管理驗證尚未配置'},503);
 let identity:AdminIdentity;
 try{identity=await verifyAccessToken(c.req.header('Cf-Access-Jwt-Assertion')||'',c.env);}
 catch(error){const status=error instanceof AccessError?error.status:503;return c.json({success:false,message:'管理身分驗證失敗'},status);}
 if(((c.req.header('Content-Type')||'').split(';',1)[0]||'').trim().toLowerCase()!=='application/json')return c.json({success:false,message:'請使用 JSON 格式'},415);
 const raw=await c.req.text();if(new TextEncoder().encode(raw).byteLength>32768)return c.json({success:false,message:'請求過大'},413);
 let input:unknown;try{input=JSON.parse(raw);}catch{return c.json({success:false,message:'請求格式錯誤'},400);}
 const parsed=checkoutRequestSchema.safeParse(input);if(!parsed.success){
  if(input&&typeof input==='object'&&(input as {action?:unknown}).action==='list_page'){
   const code=parsed.error.issues.some(issue=>issue.path[0]==='cursor')?'OPERATIONS_PAGE_CURSOR_INVALID':'OPERATIONS_PAGE_REQUEST_INVALID';
   const safe=safeOperationsPaginationError(code,400)!;return c.json({success:false,code:safe.code,message:safe.message},400);
  }
  return c.json({success:false,message:'對帳操作格式錯誤'},400);
 }
 if(parsed.data.action==='create_manual'||parsed.data.action==='store_sync_apply'){
  const canWrite=(c.env as Env&{ADMIN_WRITE_EMAILS?:string}).ADMIN_WRITE_EMAILS?.split(',').map(email=>email.trim().toLowerCase()).includes(identity.email);
  if(!canWrite)return c.json({success:false,message:parsed.data.action==='create_manual'?'此帳號沒有手抄單建立權限':'此帳號沒有門市同步套用權限'},403);
 }
 try{const data=await checkoutReconciliation(c.env.SERVICE_HMAC_SECRET,identity.email,parsed.data);return c.json({success:true,data});}
 catch(error){const safe=error instanceof OrderConflict?safeOperationsPaginationError(error.code,error.status):null;if(safe)return c.json({success:false,code:safe.code,message:safe.message},safe.status);return c.json({success:false,message:'下單核對尚未完成，沒有自動補寫或重寄'},503);}
});
app.use('/service/*',async(c,next)=>{try{await verifyServiceRequest(c.req.raw,c.env.SERVICE_HMAC_SECRET,await c.req.text());}catch(e){if(e instanceof CatalogError)throw e;return c.json({success:false,message:'服務驗證失敗'},401);}await next();});
app.get('/service/snapshot',async c=>c.json({success:true,data:await new CatalogService(c.env.CATALOG_DB!).snapshot()}));
app.post('/service/reservations/status',async c=>{const v=z.object({ids:z.array(z.string().uuid()).max(100)}).strict().parse(await c.req.json());const service=new CatalogService(c.env.CATALOG_DB!);const data=[];for(const id of v.ids){const r=await service.reservation(id);data.push({id,state:r?.state||'missing'});}return c.json({success:true,data});});
app.post('/service/reserve',async c=>c.json({success:true,data:await new CatalogService(c.env.CATALOG_DB!).reserve(await c.req.json())}));
app.post('/service/transition',async c=>{const v=await c.req.json<{id:string;fingerprint:string;state:string}>();if(!['submitting','confirmed'].includes(v.state))throw new CatalogError(400,'狀態格式錯誤');await new CatalogService(c.env.CATALOG_DB!).transition(v.id,v.fingerprint,v.state as 'submitting'|'confirmed');return c.json({success:true});});
app.post('/service/release',async c=>{const v=await c.req.json<{id:string;fingerprint:string}>();await new CatalogService(c.env.CATALOG_DB!).release(v.id,v.fingerprint);return c.json({success:true});});
const parseJsonBody=async(c:{req:{json:()=>Promise<unknown>}})=>{try{return await c.req.json();}catch{throw new CatalogOrderError(400,'ORDER_INPUT_INVALID','請求 JSON 格式錯誤');}};
app.post('/service/orders',async c=>c.json({success:true,data:await new CatalogOrderService(c.env.CATALOG_DB!).createOrder(await parseJsonBody(c))}));
app.post('/service/orders/lookup',async c=>c.json({success:true,data:await new CatalogOrderService(c.env.CATALOG_DB!).lookupOrder(await parseJsonBody(c))}));
app.post('/service/orders/progress',async c=>c.json({success:true,data:await new CatalogOrderService(c.env.CATALOG_DB!).lookupProgress(await parseJsonBody(c))}));
app.post('/service/orders/status-batch',async c=>c.json({success:true,data:await new CatalogOrderService(c.env.CATALOG_DB!).statusBatch(await parseJsonBody(c))}));
app.post('/service/orders/sms-context',async c=>c.json({success:true,data:await new CatalogOrderService(c.env.CATALOG_DB!).smsContext(await parseJsonBody(c))}));
app.get('/service/shared-stores/latest',async c=>{
 const bucket=(c.env as Env&{SHARED_CVS_STORES?:R2Bucket}).SHARED_CVS_STORES;
 if(!bucket)return c.json({success:false,message:'共享門市儲存空間（R2）尚未設定'},503);
 const latest=await findLatestSharedVersion(bucket);
 if(!latest)return c.json({success:false,message:'尚無共享門市版本'},404);
 return c.json({success:true,data:{version:latest.version,sha256:latest.sha256}});
});
app.get('/service/shared-stores/:version',async c=>{
 const version=c.req.param('version');
 if(!SHARED_CVS_VERSION_PATTERN.test(version))return c.json({success:false,message:'版本代號不正確'},400);
 const bucket=(c.env as Env&{SHARED_CVS_STORES?:R2Bucket}).SHARED_CVS_STORES;
 if(!bucket)return c.json({success:false,message:'共享門市儲存空間（R2）尚未設定'},503);
 const object=await getSharedCvsStoreObject(bucket,version);
 if(!object)return c.json({success:false,message:'找不到指定版本的門市資料'},404);
 return new Response(object.body,{
  status:200,
  headers:{
   'Content-Type':'text/csv; charset=utf-8',
   'X-Store-Sha256':object.customMetadata?.sha256||'',
   'Cache-Control':'no-store',
  },
 });
});
app.notFound(c=>c.json({success:false},404));
export default app;
