import { ApiError, GoogleSheetsConfig, GoogleSheetsApiResponse, SpreadsheetInfo } from '../types';

const GOOGLE_SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
type CachedToken = { token: string; expires: number };
// Isolate-memory L1 only: bearer tokens are never written to KV or any shared store.
// Keys isolate client_email, private_key_id, scope and a SHA-256 of the whole key JSON so fixtures/rotated keys never collide.
const tokenCache = new Map<string, CachedToken>();

/** Test helper: drop every isolate-cached OAuth token. */
export function clearGoogleTokenCache(): void {
	tokenCache.clear();
}

/**
 * Google Sheets API 服務類別
 * 處理與 Google Sheets 的所有互動，包括認證、資料讀取和錯誤處理
 */
export class GoogleSheetsService {
	private serviceAccountKey: string;
	private spreadsheetId: string;
	private accessToken: string | null = null;
	private tokenExpiry: number = 0;
	private tokenCacheKey: string | null = null;

	constructor(serviceAccountKey: string | undefined, spreadsheetId: string | undefined) {
		if (!serviceAccountKey || typeof serviceAccountKey !== 'string' || serviceAccountKey.trim().length === 0) {
			throw new ApiError(500, 'Google Service Account Key is required but not provided or invalid', 'INVALID_SERVICE_ACCOUNT_KEY');
		}
		if (!spreadsheetId || typeof spreadsheetId !== 'string' || spreadsheetId.trim().length === 0) {
			throw new ApiError(500, 'Google Spreadsheet ID is required but not provided or invalid', 'INVALID_SPREADSHEET_ID');
		}
		this.serviceAccountKey = serviceAccountKey;
		this.spreadsheetId = spreadsheetId;
	}

	/**
	 * 獲取 Google Sheets API 存取權杖
	 * 使用 Service Account 進行 JWT 認證
	 */
	protected async getAccessToken(): Promise<string> {
		try {
			// 增加除錯資訊
			if (!this.serviceAccountKey) {
				throw new ApiError(500, '環境變數 GOOGLE_SERVICE_ACCOUNT_KEY 未設定', 'ENV_VAR_MISSING');
			}
			
			// 檢查 JSON 格式
			if (typeof this.serviceAccountKey !== 'string') {
				throw new ApiError(500, `Service account key 類型錯誤: ${typeof this.serviceAccountKey}`, 'INVALID_KEY_TYPE');
			}
			
			// 嘗試解析 JSON，提供更詳細的錯誤資訊
			let serviceAccount;
			try {
				serviceAccount = JSON.parse(this.serviceAccountKey);
			} catch (parseError) {
				throw new ApiError(500, '服務帳戶金鑰格式錯誤', 'JSON_PARSE_ERROR');
			}

			const cacheKey = await this.accessTokenCacheKey(serviceAccount);
			const cached = tokenCache.get(cacheKey);
			if (cached && Date.now() < cached.expires) {
				this.accessToken = cached.token;
				this.tokenExpiry = cached.expires;
				return cached.token;
			}

			// Do not share in-flight fetch Promises across Workers request contexts; workerd cancels I/O if the initiating request aborts.
			const fresh = await this.requestAccessToken(serviceAccount, cacheKey);
			this.accessToken = fresh.token;
			this.tokenExpiry = fresh.expires;
			return fresh.token;
		} catch (error) {
			if (error instanceof ApiError) {throw error;}
			throw new ApiError(500, `取得存取權杖失敗: ${error instanceof Error ? error.message : String(error)}`, 'TOKEN_ERROR');
		}
	}

	private async accessTokenCacheKey(serviceAccount: { client_email?: unknown; private_key_id?: unknown }): Promise<string> {
		if (this.tokenCacheKey) {return this.tokenCacheKey;}
		const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(this.serviceAccountKey));
		const keyHash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
		this.tokenCacheKey = `${String(serviceAccount.client_email ?? '')}|${String(serviceAccount.private_key_id ?? '')}|${GOOGLE_SHEETS_SCOPE}|${keyHash}`;
		return this.tokenCacheKey;
	}

	private async requestAccessToken(serviceAccount: { client_email: string; private_key: string }, cacheKey: string): Promise<CachedToken> {
		// 建立 JWT payload
		const now = Math.floor(Date.now() / 1000);
		const payload = {
			iss: serviceAccount.client_email,
			scope: GOOGLE_SHEETS_SCOPE,
			aud: 'https://oauth2.googleapis.com/token',
			exp: now + 3600, // 1 小時後過期
			iat: now
		};

		// 使用 Web Crypto API 建立 JWT
		const jwt = await this.createJWT(payload, serviceAccount.private_key);

		// 向 Google OAuth2 端點請求存取權杖
		const response = await fetch('https://oauth2.googleapis.com/token', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/x-www-form-urlencoded'
			},
			body: new URLSearchParams({
				grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
				assertion: jwt
			}), signal: AbortSignal.timeout(10000)
		});

		if (!response.ok) {
			await response.body?.cancel();
			throw new ApiError(401, 'Google OAuth 認證失敗', 'AUTH_FAILED');
		}

		const tokenData = await response.json() as { 
			access_token: string; 
			expires_in: number; 
			token_type: string;
		};
		
		if (!tokenData.access_token) {
			throw new ApiError(401, 'Google OAuth 回應中缺少 access_token', 'MISSING_ACCESS_TOKEN');
		}

		const expires = Date.now() + (tokenData.expires_in * 1000) - 60000; // 提前1分鐘過期
		const entry = { token: tokenData.access_token, expires };
		// Only cache a well-formed lifetime; a missing or very short expires_in is used for this request only.
		if (Number.isFinite(tokenData.expires_in) && tokenData.expires_in > 60) {
			tokenCache.set(cacheKey, entry);
		}
		return entry;
	}

	/**
	 * Drop this key's cached token after Google answers 401. Never retries a request by itself.
	 * Only evicts the entry this instance used, so a fresher token fetched concurrently survives.
	 */
	protected invalidateAccessTokenCache(): void {
		const used = this.accessToken;
		this.accessToken = null;
		this.tokenExpiry = 0;
		if (!this.tokenCacheKey) {return;}
		const cached = tokenCache.get(this.tokenCacheKey);
		if (cached && used !== null && cached.token === used) {tokenCache.delete(this.tokenCacheKey);}
	}

	/**
	 * 使用 Web Crypto API 建立 JWT
	 */
	private async createJWT(payload: { iss: string; scope: string; aud: string; exp: number; iat: number }, privateKey: string): Promise<string> {
		try {
			// JWT Header
			const header = {
				alg: 'RS256',
				typ: 'JWT'
			};

			// Base64URL 編碼
			const encodedHeader = this.base64UrlEncode(JSON.stringify(header));
			const encodedPayload = this.base64UrlEncode(JSON.stringify(payload));
			const signingInput = `${encodedHeader}.${encodedPayload}`;

			// 匯入私鑰
			const keyData = privateKey
				.replace(/-----BEGIN PRIVATE KEY-----/, '')
				.replace(/-----END PRIVATE KEY-----/, '')
				.replace(/\s/g, '');
			
			const binaryKey = Uint8Array.from(atob(keyData), c => c.charCodeAt(0));
			const cryptoKey = await crypto.subtle.importKey(
				'pkcs8',
				binaryKey,
				{
					name: 'RSASSA-PKCS1-v1_5',
					hash: 'SHA-256'
				},
				false,
				['sign']
			);

			// 簽名
			const signature = await crypto.subtle.sign(
				'RSASSA-PKCS1-v1_5',
				cryptoKey,
				new TextEncoder().encode(signingInput)
			);

			const encodedSignature = this.base64UrlEncode(new Uint8Array(signature));
			return `${signingInput}.${encodedSignature}`;
		} catch (error) {
			throw new ApiError(500, `JWT 建立失敗: ${error instanceof Error ? error.message : String(error)}`, 'JWT_ERROR');
		}
	}

	/**
	 * Base64URL 編碼
	 */
	private base64UrlEncode(data: string | Uint8Array): string {
		let base64: string;
		if (typeof data === 'string') {
			base64 = btoa(data);
		} else {
			base64 = btoa(String.fromCharCode(...data));
		}
		return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
	}

	/**
	 * 從 Google Sheets 讀取資料
	 * @param range 要讀取的範圍 (例如: 'Sheet1' 或 'Sheet1!A1:Z100')
	 * @param retryCount 重試次數
	 */
	async getSheetData(range: string, retryCount: number = 3): Promise<string[][]> {
		let lastError: ApiError | null = null;
		
		for (let attempt = 1; attempt <= retryCount; attempt++) {
			try {
				const accessToken = await this.getAccessToken();
				
				const response = await fetch(
					`https://sheets.googleapis.com/v4/spreadsheets/${this.spreadsheetId}/values/${encodeURIComponent(range)}`,
					{
						headers: {
							'Authorization': `Bearer ${accessToken}`,
							'Content-Type': 'application/json'
						}
					}
				);

				if (!response.ok) {
					const errorText = await response.text();
					
					// 如果是認證錯誤，清除快取的權杖並重試
					if (response.status === 401 && attempt < retryCount) {
						this.invalidateAccessTokenCache();
						continue;
					}
					
					throw new ApiError(
						response.status,
						`Google Sheets API 錯誤: ${errorText}`,
						'SHEETS_API_ERROR'
					);
				}

				const data = await response.json() as GoogleSheetsApiResponse;
				
				// 檢查是否有錯誤
				if (data.error) {
					throw new ApiError(
						data.error.code || 500,
						`Google Sheets API 錯誤: ${data.error.message}`,
						'SHEETS_API_ERROR'
					);
				}
				
				// 確保回傳的資料是字串陣列的陣列格式
				const values = data.values || [];
				return values.map(row => 
					row.map(cell => cell === null || cell === undefined ? '' : String(cell))
				);
			} catch (error) {
				lastError = error instanceof ApiError ? error : new ApiError(500, `網路錯誤: ${error instanceof Error ? error.message : String(error)}`, 'NETWORK_ERROR');
				
				if (error instanceof ApiError && error.statusCode === 401) {
					// 認證錯誤，清除權杖
					this.invalidateAccessTokenCache();
				}
				
				// 如果不是最後一次嘗試，等待後重試
				if (attempt < retryCount) {
					await this.delay(Math.pow(2, attempt) * 1000);
				}
			}
		}
		
		// 如果所有嘗試都失敗，拋出最後的錯誤
		throw lastError || new ApiError(500, '所有重試嘗試都失敗，無法讀取 Google Sheets 資料', 'ALL_RETRIES_FAILED');
	}

	/**
	 * 更新 Google Sheets 資料
	 * @param range 要更新的範圍
	 * @param values 要更新的值
	 * @param valueInputOption 值輸入選項
	 */
	async updateSheetData(range: string, values: (string | number)[][], valueInputOption: 'RAW' | 'USER_ENTERED' = 'RAW', retryCount: number = 3): Promise<void> {
		let lastError: ApiError | null = null;
		
		for (let attempt = 1; attempt <= retryCount; attempt++) {
			try {
				const accessToken = await this.getAccessToken();
				
				const response = await fetch(
					`https://sheets.googleapis.com/v4/spreadsheets/${this.spreadsheetId}/values/${encodeURIComponent(range)}?valueInputOption=${valueInputOption}`,
					{
						method: 'PUT',
						headers: {
							'Authorization': `Bearer ${accessToken}`,
							'Content-Type': 'application/json'
						},
						body: JSON.stringify({
							values: values
						})
					}
				);

				if (!response.ok) {
					const errorText = await response.text();
					
					if (response.status === 401 && attempt < retryCount) {
						this.invalidateAccessTokenCache();
						continue;
					}
					
					throw new ApiError(
						response.status,
						`Google Sheets 更新失敗: ${errorText}`,
						'SHEETS_UPDATE_ERROR'
					);
				}

				return; // 成功更新
			} catch (error) {
				lastError = error instanceof ApiError ? error : new ApiError(500, `網路錯誤: ${error instanceof Error ? error.message : String(error)}`, 'NETWORK_ERROR');
				
				if (error instanceof ApiError && error.statusCode === 401) {
					this.invalidateAccessTokenCache();
				}
				
				if (attempt < retryCount) {
					await this.delay(Math.pow(2, attempt) * 1000);
				}
			}
		}
		
		throw lastError || new ApiError(500, '所有重試嘗試都失敗，無法更新 Google Sheets 資料', 'ALL_RETRIES_FAILED');
	}

	/**
	 * 批次更新 Google Sheets 資料
	 * @param updates 批次更新的資料陣列
	 * @param valueInputOption 值輸入選項
	 * @param retryCount 重試次數
	 */
	async batchUpdateSheetData(
		updates: Array<{ range: string; values: (string | number)[][] }>,
		valueInputOption: 'RAW' | 'USER_ENTERED' = 'RAW',
		retryCount: number = 3
	): Promise<void> {
		let lastError: ApiError | null = null;
		
		for (let attempt = 1; attempt <= retryCount; attempt++) {
			try {
				const accessToken = await this.getAccessToken();
				
				// 準備批次更新請求體
				const requestBody = {
					valueInputOption: valueInputOption,
					data: updates.map(update => ({
						range: update.range,
						values: update.values
					}))
				};

				const response = await fetch(
					`https://sheets.googleapis.com/v4/spreadsheets/${this.spreadsheetId}/values:batchUpdate`,
					{
						method: 'POST',
						headers: {
							'Authorization': `Bearer ${accessToken}`,
							'Content-Type': 'application/json'
						},
						body: JSON.stringify(requestBody)
					}
				);

				if (!response.ok) {
					const errorText = await response.text();
					
					if (response.status === 401 && attempt < retryCount) {
						this.invalidateAccessTokenCache();
						continue;
					}
					
					throw new ApiError(
						response.status,
						`Google Sheets 批次更新失敗: ${errorText}`,
						'SHEETS_BATCH_UPDATE_ERROR'
					);
				}

				return; // 成功更新
			} catch (error) {
				lastError = error instanceof ApiError ? error : new ApiError(500, `網路錯誤: ${error instanceof Error ? error.message : String(error)}`, 'NETWORK_ERROR');
				
				if (error instanceof ApiError && error.statusCode === 401) {
					this.invalidateAccessTokenCache();
				}
				
				if (attempt < retryCount) {
					await this.delay(Math.pow(2, attempt) * 1000);
				}
			}
		}
		
		throw lastError || new ApiError(500, '所有重試嘗試都失敗，無法批次更新 Google Sheets 資料', 'ALL_RETRIES_FAILED');
	}

	/**
	 * 執行 Google Sheets batchUpdate 請求
	 * 支援各種批次操作，包括刪除行、插入行等
	 * @param requests 批次請求陣列
	 * @param retryCount 重試次數
	 */
	async batchUpdate(
		requests: Array<{
			deleteDimension?: {
				range: {
					sheetId: number;
					dimension: 'ROWS' | 'COLUMNS';
					startIndex: number;
					endIndex: number;
				};
			};
		}>,
		retryCount: number = 3
	): Promise<{ replies: unknown[] }> {
		let lastError: ApiError | null = null;
		
		for (let attempt = 1; attempt <= retryCount; attempt++) {
			try {
				const accessToken = await this.getAccessToken();
				
				// 準備 batchUpdate 請求體
				const requestBody = {
					requests: requests
				};

				const response = await fetch(
					`https://sheets.googleapis.com/v4/spreadsheets/${this.spreadsheetId}:batchUpdate`,
					{
						method: 'POST',
						headers: {
							'Authorization': `Bearer ${accessToken}`,
							'Content-Type': 'application/json'
						},
						body: JSON.stringify(requestBody)
					}
				);

				if (!response.ok) {
					const errorText = await response.text();
					
					if (response.status === 401 && attempt < retryCount) {
						this.invalidateAccessTokenCache();
						continue;
					}
					
					throw new ApiError(
						response.status,
						`Google Sheets batchUpdate 失敗: ${errorText}`,
						'SHEETS_BATCH_UPDATE_ERROR'
					);
				}

				const result = await response.json() as { replies: unknown[] };
				return result;
			} catch (error) {
				lastError = error instanceof ApiError ? error : new ApiError(500, `網路錯誤: ${error instanceof Error ? error.message : String(error)}`, 'NETWORK_ERROR');
				
				if (error instanceof ApiError && error.statusCode === 401) {
					this.invalidateAccessTokenCache();
				}
				
				if (attempt < retryCount) {
					await this.delay(Math.pow(2, attempt) * 1000);
				}
			}
		}
		
		throw lastError || new ApiError(500, '所有重試嘗試都失敗，無法執行 batchUpdate 操作', 'ALL_RETRIES_FAILED');
	}

	/**
	 * 獲取工作表的基本資訊，包括工作表 ID
	 * @param retryCount 重試次數
	 */
	async getSpreadsheetInfo(retryCount: number = 3): Promise<SpreadsheetInfo> {
		let lastError: ApiError | null = null;
		
		for (let attempt = 1; attempt <= retryCount; attempt++) {
			try {
				const accessToken = await this.getAccessToken();
				
				const response = await fetch(
					`https://sheets.googleapis.com/v4/spreadsheets/${this.spreadsheetId}`,
					{
						headers: {
							'Authorization': `Bearer ${accessToken}`,
							'Content-Type': 'application/json'
						}
					}
				);

				if (!response.ok) {
					const errorText = await response.text();
					
					if (response.status === 401 && attempt < retryCount) {
						this.invalidateAccessTokenCache();
						continue;
					}
					
					throw new ApiError(
						response.status,
						`Google Sheets API 錯誤: ${errorText}`,
						'SHEETS_API_ERROR'
					);
				}

				const data = await response.json() as SpreadsheetInfo;
				return data;
			} catch (error) {
				lastError = error instanceof ApiError ? error : new ApiError(500, `網路錯誤: ${error instanceof Error ? error.message : String(error)}`, 'NETWORK_ERROR');
				
				if (error instanceof ApiError && error.statusCode === 401) {
					this.invalidateAccessTokenCache();
				}
				
				if (attempt < retryCount) {
					await this.delay(Math.pow(2, attempt) * 1000);
				}
			}
		}
		
		throw lastError || new ApiError(500, '所有重試嘗試都失敗，無法獲取工作表資訊', 'ALL_RETRIES_FAILED');
	}

	/**
	 * 延遲函數，用於重試機制
	 */
	private delay(ms: number): Promise<void> {
		return new Promise(resolve => setTimeout(resolve, ms));
	}
}
