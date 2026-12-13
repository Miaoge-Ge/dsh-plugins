// Shared balance helpers. `scripts/build.mjs` inlines this file into client.js,
// so keep it free of Node-only APIs: the browser only needs normalizeBalance.
// Match dsh-deepseek-account's decimal grammar, including zero amounts like 0E-16.
const ACCOUNT_DECIMAL = /^-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

// Use the authenticated account Remote shared by Desktop and Web. Never expose
// a separate HTTP route or read API credentials inside this plugin.
export function normalizeBalance(result) {
  if (!result?.ok) return {ok:false,reason:'network'};
  const balance=result.value;
  if (balance===null) return {ok:false,reason:'unconfigured'};
  if (balance?.status!=='ready') return {ok:false,reason:'network'};
  const wallets=balance.value??[], bonuses=balance.bonusWallets??[];
  const currencies=[...new Set([...wallets,...bonuses].map(w=>w.currency))];
  const infos=[];
  for (const currency of currencies) {
    if (!['CNY','USD'].includes(currency)) continue;
    const sum=list=>list.filter(w=>w.currency===currency).reduce((n,w)=>{
      if (typeof w.balance!=='string' || !ACCOUNT_DECIMAL.test(w.balance)) return NaN;
      return n+Number(w.balance);
    },0);
    const topped=sum(wallets),granted=sum(bonuses);
    if (![topped,granted,topped+granted].every(Number.isFinite)) return {ok:false,reason:'payload'};
    infos.push({currency,totalBalance:String(topped+granted),grantedBalance:String(granted),toppedUpBalance:String(topped)});
  }
  return infos.length?{ok:true,available:true,infos}:{ok:false,reason:'payload'};
}

// A POSIX shell identifier, the credential-reference grammar dsh-credentials
// accepts. Anything else is skipped instead of throwing from resolve().
const CREDENTIAL_REF = /^[A-Za-z_][A-Za-z0-9_]*$/;

// Resolve the first configured reference. A mounted credentials service is
// authoritative, exactly like resolveCredentialRef in @deepseek-ai/dsh-credentials:
// the launch environment is read only when no service is mounted. The value is
// never returned to a caller that could log it; only the reference name is.
export async function resolveCredential(ctx, names) {
  for (const name of names) {
    if (!CREDENTIAL_REF.test(name)) continue;
    const credentials = ctx?.get?.('credentials');
    if (credentials) {
      try {
        const found = await credentials.resolve(name);
        if (found?.value) return {name, value: found.value};
      } catch {}
      continue;
    }
    const value = globalThis.process?.env?.[name];
    if (value) return {name, value};
  }
  return undefined;
}

// Read a dot path such as `data.balance` or `data.0.quota` out of a JSON body.
export function readPath(value, path) {
  let current = value;
  for (const key of String(path ?? '').replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean)) {
    if (current === null || current === undefined) return undefined;
    current = Array.isArray(current) && /^\d+$/.test(key) ? current[Number(key)] : current[key];
  }
  return current;
}

// One operator-configured balance endpoint for relays that publish no fixed
// URL. Empty configuration disables it: the plugin never guesses an endpoint.
export function parseCustomBalance(raw) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return undefined;
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('自定义余额接口不是合法的 JSON'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('自定义余额接口配置必须是 JSON 对象');
  const url = typeof data.url === 'string' ? data.url.trim() : '';
  if (!/^https?:\/\//i.test(url)) throw new Error('自定义余额接口需要一个 http(s) URL');
  const map = data.map && typeof data.map === 'object' && !Array.isArray(data.map) ? data.map : {};
  const pick = (...values) => values.find(value => typeof value === 'string' && value.trim());
  const amountPath = pick(map.amount, data.amountPath);
  if (!amountPath) throw new Error('自定义余额接口缺少金额字段路径 map.amount');
  const apiKeyEnv = typeof data.apiKeyEnv === 'string' ? data.apiKeyEnv.trim() : '';
  if (apiKeyEnv && !CREDENTIAL_REF.test(apiKeyEnv)) throw new Error('apiKeyEnv 必须是环境变量名，例如 MIDECODE_API_KEY');
  const scale = data.scale === undefined ? 1 : Number(data.scale);
  if (!Number.isFinite(scale) || scale <= 0) throw new Error('scale 必须是正数');
  const currency = typeof data.currency === 'string' && /^[A-Za-z]{2,6}$/.test(data.currency.trim()) ? data.currency.trim().toUpperCase() : undefined;
  return {
    label: typeof data.label === 'string' && data.label.trim() ? data.label.trim() : '自定义接口',
    url,
    apiKeyEnv: apiKeyEnv || undefined,
    authHeader: typeof data.authHeader === 'string' && data.authHeader.trim() ? data.authHeader.trim() : 'Authorization',
    authScheme: typeof data.authScheme === 'string' ? data.authScheme : 'Bearer ',
    amountPath: amountPath.trim(),
    currencyPath: pick(map.currency, data.currencyPath)?.trim(),
    currency,
    scale,
  };
}

// Format a configured endpoint's body. A missing or non-numeric amount is an
// error, never a zero balance.
export function customBalanceText(body, spec) {
  const raw = readPath(body, spec.amountPath);
  const amount = Number(typeof raw === 'string' ? raw.trim() : raw);
  if (!Number.isFinite(amount)) throw new Error(`返回中没有数字字段 ${spec.amountPath}`);
  const currencyRaw = spec.currencyPath ? readPath(body, spec.currencyPath) : undefined;
  const currency = typeof currencyRaw === 'string' && /^[A-Za-z]{2,6}$/.test(currencyRaw.trim())
    ? currencyRaw.trim().toUpperCase()
    : spec.currency ?? 'CNY';
  return `可用 ${currency} ${(amount / spec.scale).toFixed(2)}`;
}

export async function requestJson(url, {key, authHeader = 'Authorization', authScheme = 'Bearer ', timeoutMs = 8000} = {}) {
  if (typeof fetch !== 'function') throw new Error('当前 Host 不支持 fetch');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const headers = {Accept: 'application/json'};
  if (key) headers[authHeader] = `${authScheme}${key}`;
  try {
    const response = await fetch(url, {headers, signal: controller.signal});
    const raw = await response.text();
    let body;
    try { body = raw ? JSON.parse(raw) : null; } catch { body = raw; }
    if (!response.ok) {
      const detail = body && typeof body === 'object'
        ? (body.error?.message ?? body.message ?? body.msg ?? (typeof body.error === 'string' ? body.error : undefined))
        : undefined;
      const error = new Error(`HTTP ${response.status}${typeof detail === 'string' && detail ? `：${detail}` : ''}`);
      error.status = response.status;
      throw error;
    }
    return body;
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error(`请求超时（${Math.round(timeoutMs / 1000)} 秒）`);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export function amountText(value, currency) {
  const number = Number(value);
  return Number.isFinite(number) ? `${currency} ${number.toFixed(2)}` : `${currency} ${value}`;
}

// DeepSeek `GET /user/balance`: {balance_infos:[{currency,total_balance,granted_balance,topped_up_balance}]}
export function walletText(body) {
  const infos = Array.isArray(body?.balance_infos) ? body.balance_infos : [];
  if (!infos.length) throw new Error('返回中没有 balance_infos');
  return infos.map(info => {
    const currency = info.currency ?? 'CNY';
    const available = info.total_available ?? info.total_balance ?? info.balance;
    const cash = info.cash_balance ?? info.topped_up_balance;
    const gift = info.gift_balance ?? info.granted_balance;
    const parts = [`可用 ${amountText(available, currency)}`];
    if (cash !== undefined) parts.push(`现金 ${amountText(cash, currency)}`);
    if (gift !== undefined) parts.push(`赠送 ${amountText(gift, currency)}`);
    return parts.join('，');
  }).join('；');
}

export function glmText(body) {
  if (body?.success === false || (body?.code !== undefined && Number(body.code) !== 200)) throw new Error(body?.msg ?? `接口返回 code ${body?.code}`);
  const limits = Array.isArray(body?.data?.limits) ? body.data.limits : [];
  if (!limits.length) throw new Error('返回中没有 limits');
  return limits.slice(0, 4).map(limit => {
    const parts = [limit.type ?? '额度'];
    if (limit.percentage !== undefined) parts.push(`已用 ${limit.percentage}%`);
    if (limit.remaining !== undefined) parts.push(`剩余 ${limit.remaining}`);
    if (limit.nextResetTime) {
      const reset = new Date(limit.nextResetTime);
      parts.push(`重置 ${Number.isNaN(reset.getTime()) ? limit.nextResetTime : reset.toLocaleString('zh-CN')}`);
    }
    return parts.join(' ');
  }).join('；');
}

export function minimaxText(body) {
  const status = body?.base_resp?.status_code;
  if (status !== undefined && Number(status) !== 0) throw new Error(`接口返回 ${status}：${body?.base_resp?.status_msg ?? '未知错误'}`);
  const data = body?.data ?? body ?? {};
  const fields = Object.entries(data).filter(([key, value]) => typeof value === 'number' && /count|remain|total|usage/i.test(key));
  if (!fields.length) throw new Error('返回中没有可识别的额度字段');
  return fields.slice(0, 6).map(([key, value]) => `${key}=${value}`).join(' · ');
}
