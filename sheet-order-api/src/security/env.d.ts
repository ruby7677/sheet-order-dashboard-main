export {};
declare global { interface Env {
  SERVICE_HMAC_SECRET?: string;
  PRODUCT_IMAGES?: R2Bucket;
  PRODUCT_IMAGE_BASE?: string;
  ORDER_BACKUPS?: R2Bucket;
  ORDERS_D1_ENABLED?: string;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUDIENCE?: string;
  ADMIN_EMAILS?: string;
  ALLOWED_ORIGINS?: string;
  TEST_SHEET_ID?: string;
  PRODUCTION_SHEET_ID?: string;

 APP_ENV?: string; } }
