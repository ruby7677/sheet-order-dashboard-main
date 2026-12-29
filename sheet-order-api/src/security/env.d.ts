export {};
declare global { interface Env {
  SERVICE_HMAC_SECRET?: string;
  PRODUCT_IMAGES?: R2Bucket;
  PRODUCT_IMAGE_BASE?: string;
  ORDER_BACKUPS?: R2Bucket;
  ORDER_BACKUPS_BUCKET_NAME?: string;
  ORDERS_D1_ENABLED?: string;
  SHEETS_MIRROR_ENABLED?: string;
  SHEETS_MIRROR_CRON?: string;
  MIRROR_SHEET_NAME?: string;
  ORDER_SHEET_NAME?: string;
  CUSTOMER_SHEET_NAME?: string;
  WEEKLY_BACKUP_CRON?: string;
  WEEKLY_BACKUP_IN_MIRROR_CRON?: string;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUDIENCE?: string;
  ADMIN_EMAILS?: string;
  ALLOWED_ORIGINS?: string;
  TEST_SHEET_ID?: string;
  PRODUCTION_SHEET_ID?: string;

 APP_ENV?: string; } }
