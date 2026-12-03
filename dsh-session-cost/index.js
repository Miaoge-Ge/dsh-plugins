import z from '@deepseek-ai/schemastery';
import { DEFAULT_RATES } from './src/accounting.mjs';
import { registerUsageIndex } from './src/usage-index.mjs';
import {
  resolveCredential, requestJson, parseCustomBalance, customBalanceText,
  walletText, glmText, minimaxText,
} from './src/balance.mjs';

// Third-party prices are CNY / million tokens. DeepSeek models are priced by
// accounting.mjs (peak/idle multipliers); these entries only cover providers
// whose prices are not part of the built-in DeepSeek tariff. The same list is
// merged into whatever rates a profile saved, so older saved strings keep
// working and new defaults take effect without clearing them.
export { DEFAULT_RATES };

const BALANCE_TIMEOUT = 8000;

const BALANCE_PROVIDERS = [
  {
    id: 'deepseek', label: 'DeepSeek', keys: ['DEEPSEEK_API_KEY'],
    run: async key => walletText(await requestJson('https://api.deepseek.com/user/balance', {key, timeoutMs: BALANCE_TIMEOUT})),
  },
  {
    id: 'mimo', label: 'MIMO', keys: ['XIAOMI_API_KEY'],
    run: async key => walletText(await requestJson('https://api.xiaomimimo.com/v1/platform/balance', {key, timeoutMs: BALANCE_TIMEOUT})),
  },
  {
    id: 'glm', label: 'GLM', keys: ['GLM_API_KEY', 'ZHIPU_API_KEY', 'ZAI_API_KEY'],
    run: async key => `Coding Plan ${glmText(await requestJson('https://open.bigmodel.cn/api/monitor/usage/quota/limit', {key, timeoutMs: BALANCE_TIMEOUT}))}`,
  },
  {
    id: 'minimax', label: 'MiniMax', keys: ['MINIMAX_API_KEY'],
    run: async key => `Token Plan ${minimaxText(await requestJson('https://api.minimax.io/v1/token_plan/remains', {key, timeoutMs: BALANCE_TIMEOUT}))}`,
  },
  { id: 'qwen', label: 'Qwen', message: 'QWEN_API_KEY 没有余额接口；需 qianwen CLI OAuth 或控制台查询' },
  { id: 'hunyuan', label: '腾讯混元', message: '需腾讯云 SecretId/SecretKey 调用财务 API；当前未配置' },
];
const CUSTOM_PROVIDER = { id: 'custom', label: '自定义接口' };

// Config values are volatile references on the Host; read them through get().
function volatileText(field) {
  if (typeof field?.get === 'function') {
    try { return field.get(); } catch { return undefined; }
  }
  return field;
}

function failureDetail(keyName, error) {
  const base = `查询失败：${error?.message ?? error}`;
  const status = Number(error?.status);
  if (status === 401 || status === 403) return `${base}。请检查 ${keyName} 是否有效、是否过期，以及该账号是否有余额查询权限。`;
  if (status === 404) return `${base}。该账号可能没有这个余额接口，或接口地址已变更。`;
  if (status === 429) return `${base}。请求过于频繁，稍后会自动重试。`;
  if (status >= 500) return `${base}。厂商服务暂时异常，稍后会自动重试。`;
  return base;
}

async function providerRow(ctx, provider) {
  if (provider.message) return {id: provider.id, label: provider.label, detail: provider.message, status: 'note'};
  const found = await resolveCredential(ctx, provider.keys);
  if (!found) {
    return {
      id: provider.id, label: provider.label, status: 'missing',
      detail: `未配置 ${provider.keys.join(' / ')}（在 设置 → 模型 中填写，或设置环境变量后重启）`,
    };
  }
  try {
    return {id: provider.id, label: provider.label, detail: await provider.run(found.value), status: 'ok'};
  } catch (error) {
    return {id: provider.id, label: provider.label, detail: failureDetail(found.name, error), status: 'error'};
  }
}

// One operator-configured endpoint for relays (OpenAI-compatible or not) that
// publish no fixed balance URL. Empty configuration disables it; the plugin
// never guesses an endpoint and never reports an unknown amount as zero.
async function customRow(ctx, config) {
  const raw = volatileText(config?.customBalance);
  let spec;
  try { spec = parseCustomBalance(raw); }
  catch (error) { return {id: 'custom', label: '自定义接口', detail: `配置无效：${error.message}`, status: 'error'}; }
  if (!spec) {
    return {
      id: 'custom', label: '自定义接口', status: 'note',
      detail: '未配置。可在本页「自定义余额接口」填写 URL、Key 环境变量名和字段路径；插件不会猜接口。',
    };
  }
  let key;
  if (spec.apiKeyEnv) {
    const found = await resolveCredential(ctx, [spec.apiKeyEnv]);
    if (!found) return {id: 'custom', label: spec.label, detail: `未配置 ${spec.apiKeyEnv}`, status: 'missing'};
    key = found.value;
  }
  try {
    const body = await requestJson(spec.url, {key, authHeader: spec.authHeader, authScheme: spec.authScheme, timeoutMs: BALANCE_TIMEOUT});
    return {id: 'custom', label: spec.label, detail: customBalanceText(body, spec), status: 'ok'};
  } catch (error) {
    return {id: 'custom', label: spec.label, detail: failureDetail(spec.apiKeyEnv ?? '自定义接口配置', error), status: 'error'};
  }
}

async function balanceRows(ctx, providers, config) {
  const rows = [];
  for (const provider of providers) rows.push(provider.id === 'custom' ? await customRow(ctx, config) : await providerRow(ctx, provider));
  return rows;
}

async function runBalance(ctx, rawInput, config) {
  const query = (rawInput ?? '').trim().toLowerCase();
  const all = [...BALANCE_PROVIDERS, CUSTOM_PROVIDER];
  const selected = query
    ? all.filter(provider => provider.id === query || provider.label.toLowerCase().includes(query))
    : all;
  if (!selected.length) {
    return { kind: 'error', text: `未知厂商：${rawInput}。可用：${all.map(provider => provider.id).join('、')}` };
  }
  const rows = await balanceRows(ctx, selected, config);
  return {
    kind: 'success',
    text: [
      '厂商余额（实时查询）',
      ...rows.map(row => `${row.label}  ${row.detail}`),
      '',
      '说明：DeepSeek / MIMO 为现金余额；GLM / MiniMax 为套餐额度；Qwen / 混元需要额外凭据；自定义接口按配置的字段路径读取。查询失败不会显示为 0。',
    ].join('\n'),
  };
}

async function collectBalances(ctx, config) {
  return {updatedAt: Date.now(), providers: await balanceRows(ctx, [...BALANCE_PROVIDERS, CUSTOM_PROVIDER], config)};
}

async function writeBalances(ctx, config) {
  const data = await collectBalances(ctx, config);
  const serialized = JSON.stringify(data);
  // A volatile field can be updated in place through its reference; this keeps
  // transient balances out of the profile file when the runtime supports it.
  const field = config?.balances;
  if (typeof field?.set === 'function') {
    try {
      if (field.get?.() === serialized) return;
      field.set(serialized);
      return;
    } catch {}
  }
  const editor = ctx.get('configEditor');
  const entry = ctx.fiber?.entry;
  if (!editor || !entry) return;
  let previous;
  try { previous = config?.balances?.get?.(); } catch {}
  if (previous === serialized) return;
  await editor.edit(entry, current => ({...current, balances: serialized}));
}

export const Config = z.object({
  rates:z.string().default(JSON.stringify(DEFAULT_RATES)).volatile(),
  balances:z.string().default('{}').volatile(),
  // JSON: {label,url,apiKeyEnv,map:{amount,currency},scale,authHeader,authScheme}.
  customBalance:z.string().default('').volatile(),
});
export function apply(ctx, config) {
  registerUsageIndex(ctx);
  ctx.inject(['settings','commands'], child => {
    child.effect(() => child.commands.register({
      name: 'provider-balance',
      description: '查询模型厂商余额或套餐额度',
      input: { hint: '[deepseek|mimo|glm|minimax|custom|qwen|hunyuan]' },
      handler: invocation => runBalance(ctx, invocation.rawInput, config),
    }));
    child.effect(() => child.settings.configure({auto:false},ctx.fiber));
  });
  const canUpdateBalances = typeof config?.balances?.set === 'function'
    || (ctx.get('configEditor') && ctx.fiber?.entry);
  if (canUpdateBalances) {
    ctx.effect(() => {
      let disposed = false, running = false;
      const refresh = async () => {
        if (disposed || running) return;
        running = true;
        try { await writeBalances(ctx, config); }
        catch (error) { ctx.logger?.warn?.('session-cost: balance refresh failed', error); }
        finally { running = false; }
      };
      const initial = setTimeout(() => void refresh(), 1500);
      const interval = setInterval(() => void refresh(), 5 * 60 * 1000);
      return () => {
        disposed = true;
        clearTimeout(initial);
        clearInterval(interval);
      };
    });
  }
}
