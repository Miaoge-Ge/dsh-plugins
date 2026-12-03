// CNY / million tokens. Verified 2026-11-07 against the official pricing page.
export const PRICE_SOURCE = 'https://api-docs.deepseek.com/zh-cn/quick_start/pricing/';
export const PRICE_VERSION = '2026-11-07';
// The account Remote identifies the requesting UI. Report the running host's
// release (injected as `window.__DSH_BOOT__.release`) instead of pinning a
// version at build time, so the platform sees the real client after upgrades.
export const hostVersion = boot => {
  const version = boot?.release?.version;
  if (typeof version !== 'string' || !version) throw new Error('Harness client version is unavailable');
  return version;
};
export const TARIFFS = {
  'deepseek-flash': { input: 2, cacheRead: .04, cacheWrite: 2, output: 8 },
  'deepseek-v4-pro': { input: 9, cacheRead: .30, cacheWrite: 9, output: 27 },
};
// Third-party prices are CNY / million tokens and never take the DeepSeek peak
// multiplier. They ship as defaults so a profile that saved an older rates string
// still gets them: saved entries are merged over these, never replacing them.
export const DEFAULT_RATES = {
  'qwen/qwen3.8-flash': { input: .8, cacheRead: .1, cacheWrite: .8, output: 2.7 },
  'glm/glm5.3-flash': { input: .8, cacheRead: .23, cacheWrite: .8, output: 2.8 },
  'xiaomi/mimo-v2.6-pro': { input: 3, cacheRead: .025, cacheWrite: 3, output: 6 },
  'xiaomi/mimo-v2.6-flash': { input: 1, cacheRead: .02, cacheWrite: 1, output: 2 },
  'minimax/MiniMax-M3.1-Flash': { input: 1, cacheRead: .1, cacheWrite: 1, output: 4 },
  'midecode/gpt-6.2-astra': { input: .9792, cacheRead: .049, cacheWrite: 1.224, output: 4.896 },
  'midecode/gpt-6.1-terra': { input: .17, cacheRead: .0085, cacheWrite: .2125, output: .85 },
  'midecode/gpt-6.2-sol': { input: .2448, cacheRead: .0122, cacheWrite: .306, output: 1.224 },
};
// The same tariffs by exact model id, for a renamed provider route in the same
// relay. Only an exact id match applies: a model merely containing a known name
// (or "pro") must stay unpriced instead of inheriting an unrelated price.
export const KNOWN_MODEL_RATES = {
  'gpt-6.2-astra': DEFAULT_RATES['midecode/gpt-6.2-astra'],
  'gpt-6.1-terra': DEFAULT_RATES['midecode/gpt-6.1-terra'],
  'gpt-6.2-sol': DEFAULT_RATES['midecode/gpt-6.2-sol'],
};
const DEEPSEEK_PROVIDER = /^(deepseek|deepseek-account|deepseek-official)$/i;
const cloneRates = rates => Object.fromEntries(Object.entries(rates).map(([key, rate]) => [key, {...rate}]));
// User values win; defaults fill every key the saved profile never mentions.
export const mergeRates = userRates => ({...cloneRates(DEFAULT_RATES), ...cloneRates(userRates ?? {})});
// One parse for both the panel and the host: a saved string may predate the
// current defaults, and an unreadable string must not hide the built-in prices.
export function effectiveRates(raw) {
  let saved = {};
  try { saved = parseRates(raw); } catch {}
  return mergeRates(saved);
}
export const knownModelRate = model => KNOWN_MODEL_RATES[String(model ?? '').toLowerCase()];
export const isDeepSeekRoute = provider => DEEPSEEK_PROVIDER.test(provider);
// rc.5 persists tool outcomes, but not the selected Search/Fetch provider.
// Deduplicate exactly as dsh-tool-web does, then discard the query text.
function queryCount(raw) {
  try {
    const args = JSON.parse(raw);
    if (Array.isArray(args.queries) && args.queries.length && args.queries.every(q => typeof q === 'string' && q.trim())) return new Set(args.queries).size;
    if (typeof args.query === 'string' && args.query.trim()) return 1; // older logs
  } catch {}
  return null;
}
const HOLIDAYS = [['01-01','01-03'],['02-15','02-23'],['04-04','04-06'],['05-01','05-05'],['06-19','06-21'],['09-25','09-27'],['10-01','10-07']];
export const dateKey = time => new Date(time + 8 * 3600000).toISOString().slice(0, 10);
export const addDays = (key, days) => new Date(Date.parse(`${key}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
// Presentation helpers for the same keys. Slice month/day ranges explicitly:
// `Number(key.slice(5))` on a full date keeps the dash and yields NaN.
export const monthText = key => `${key.slice(0, 4)}年${Number(key.slice(5, 7))}月`;
export const dayText = key => `${Number(key.slice(5, 7))}月${Number(key.slice(8, 10))}日`;
export const shortDay = key => `${key.slice(5, 7)}-${key.slice(8, 10)}`;
export const dayAxis = key => `${Number(key.slice(5, 7))}/${Number(key.slice(8, 10))}`;
// Fill the days between actual usage days so sparse charts do not imply that
// two non-adjacent dates were consecutive. Newest `limit` days win.
export function dailyWindow(dayKeys, limit = 60) {
  if (!dayKeys.length) return {days: [], truncated: false};
  const first = dayKeys[0], last = dayKeys[dayKeys.length - 1];
  const from = first > addDays(last, -(limit - 1)) ? first : addDays(last, -(limit - 1));
  const span = Math.round((Date.parse(`${last}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1;
  return {days: Array.from({length: span}, (_, index) => addDays(from, index)), truncated: from > first};
}
export function isPeak(time) {
  const d = new Date(time + 8 * 3600000), key = dateKey(time), minutes = d.getUTCHours() * 60 + d.getUTCMinutes();
  const holiday = key.startsWith('2026-') && HOLIDAYS.some(([a,b]) => key.slice(5) >= a && key.slice(5) <= b);
  return !holiday && d.getUTCDay() > 0 && d.getUTCDay() < 6 && ((minutes >= 540 && minutes < 720) || (minutes >= 840 && minutes < 1080));
}
export function tariffFor(model, provider = 'deepseek') {
  // Never price an unrelated model merely because its name contains "pro".
  if (!/^(deepseek|deepseek-account|deepseek-official)$/i.test(provider)) return undefined;
  const aliases = ['deepseek-flash', 'deepseek-v4-flash', 'deepseek-v4-flash-vision-exp', 'deepseek-v4.1-flash', 'deepseek-v4.1-flash-1017'];
  const key = aliases.includes(model?.toLowerCase()) ? 'deepseek-flash' : model?.toLowerCase();
  return TARIFFS[key];
}
export function normalizeUsage(usage) {
  const result = {};
  for (const [key, field] of Object.entries({input:'inputTokens',cacheRead:'cacheReadTokens',cacheWrite:'cacheWriteTokens',output:'outputTokens'})) {
    const n = usage?.[field] ?? (key === 'input' || key === 'output' ? NaN : 0);
    if (!Number.isSafeInteger(n) || n < 0) return undefined;
    result[key] = n;
  }
  if (usage.totalTokens !== undefined && usage.totalTokens !== Object.values(result).reduce((a,b)=>a+b,0)) return undefined;
  return result;
}
export function parseRates(text) {
  const rates = JSON.parse(text);
  if (!rates || Array.isArray(rates) || typeof rates !== 'object') throw new Error('价格表必须是 JSON 对象');
  for (const [name, rate] of Object.entries(rates)) {
    if (!name.includes('/') || !rate || typeof rate !== 'object' || Array.isArray(rate)) throw new Error('键名应为 provider/model');
    for (const key of ['input','cacheRead','cacheWrite','output']) if (typeof rate[key] !== 'number' || !Number.isFinite(rate[key]) || rate[key] < 0) throw new Error('四项单价必须是非负数字（元 / 百万 tokens）');
  }
  return rates;
}
export function priceRecord(record, rates = {}) {
  const key = `${record.provider}/${record.model}`;
  const custom = Object.hasOwn(rates,key) ? rates[key] : undefined;
  const builtin = tariffFor(record.model, record.provider);
  // A renamed provider route keeps its price only through an exact model id;
  // DeepSeek routes never borrow a third-party tariff.
  const known = custom === undefined && builtin === undefined && !isDeepSeekRoute(record.provider) ? knownModelRate(record.model) : undefined;
  const tariff = custom ?? known ?? builtin;
  if (!tariff || !Number.isFinite(record.time)) return null;
  const multiplier = custom || known || isPeak(record.time) ? 1 : .5;
  return Object.fromEntries(['input','cacheRead','cacheWrite','output'].map(key => [key, record.tokens[key] * tariff[key] * multiplier / 1e6]));
}
// Keep accounting metadata only: no prompts, responses, paths or credentials.
export function compactEvent(event) {
  const {type,seq,time,data={}} = event;
  if (type === 'assistant/message' || type === 'assistant/attempt') {
    const sample = data.usage ?? [...(data.stream ?? [])].reverse().find(r => r.type === 'chunk' && r.chunk?.type === 'usage')?.chunk.usage;
    const source = data.message?.source;
    // Persisted assistant events carry the streamed chunk timeline. Its span is
    // the generation/decode window, so TPS does not inherit queueing or the
    // first-token wait. Keep only the scalar, never the chunks themselves.
    let first, last;
    for (const entry of Array.isArray(data.stream) ? data.stream : []) {
      if (!Number.isFinite(entry?.time)) continue;
      if (first === undefined || entry.time < first) first = entry.time;
      if (last === undefined || entry.time > last) last = entry.time;
    }
    const streamMs = first !== undefined && last !== undefined && last > first ? last - first : undefined;
    return {type,seq,time,data:{turn:data.turn,step:data.step,usage:sample,source:source ? {provider:source.provider,model:source.model} : undefined,streamMs}};
  }
  if (type === 'request/context') return {type,seq,time,data:{provider:data.provider,model:data.model}};
  if (type === 'step/start' || type === 'llm/retry-started') return {type,seq,time,data:{turn:data.turn,step:data.step}};
  if (type === 'session/end-seed') return {type,seq,time,data:{inherited:data.inherited}};
  if (type === 'web/deepseek-search-llm-request') {
    // Logged before dispatch. max_tokens and max_uses are limits, not usage.
    return {type,seq,time,data:{model:data.body?.model}};
  }
  if (type === 'tool/call') {
    if (data.name !== 'web_search' && data.name !== 'web_fetch') return null;
    return {type,seq,time,data:{callId:data.callId,tool:data.name === 'web_search' ? 'search' : 'fetch',
      queries:data.name === 'web_search' ? queryCount(data.arguments) : null}};
  }
  if (type === 'tool/result') {
    const message = data.message ?? {};
    return {type,seq,time,data:{callId:message.toolCallId ?? message.source?.callId,failed:message.isError === true}};
  }
  return null;
}
export function foldEvents(events, sessionId) {
  const ordered = [...new Map(events.map(e => [e.seq,e])).values()].sort((a,b)=>a.seq-b.seq);
  const inherited = ordered.filter(e => e.type === 'session/end-seed' && e.data.inherited).at(-1)?.seq ?? -1;
  const rows = new Map(), web = new Map(); let route = {}, attempt = 0, started, stepKey;
  for (const e of ordered) {
    const d = e.data;
    if (e.type === 'request/context') {route = d; continue;}
    if (e.type === 'step/start' || e.type === 'llm/retry-started') {
      const key = `${d.turn}:${d.step}`;
      attempt = e.type === 'llm/retry-started' && key === stepKey ? attempt + 1 : 0;
      stepKey = key; started = e.time; continue;
    }
    if (e.seq <= inherited) continue;
    if (e.type === 'web/deepseek-search-llm-request') {
      const id = `${sessionId}:messages-search:${e.seq}`;
      rows.set(id,{id,sessionId,time:e.time,provider:'deepseek-messages-search',model:d.model ?? 'unknown',invalid:true});
      continue;
    }
    if (e.type === 'tool/call') {
      web.set(d.callId,{id:`${sessionId}:web:${d.callId}`,sessionId,kind:'web',tool:d.tool,queries:d.queries,time:e.time});
      continue;
    }
    if (e.type === 'tool/result') {const call = web.get(d.callId); if (call) {call.settled=true;call.failed=d.failed;} continue;}
    if (!['assistant/message','assistant/attempt'].includes(e.type)) continue;
    const key = `${d.turn}:${d.step}`;
    if (key !== stepKey) {stepKey=key; attempt=0; started=undefined;}
    const id = `${sessionId}:${key}:${attempt}`;
    // Keep the recorded route even when the usage sample is unusable: an
    // aborted attempt should still appear under the model that produced it
    // instead of collapsing every such call into an `unknown` pseudo-model.
    const model = d.source?.model ?? route.model ?? 'unknown';
    const provider = d.source?.provider ?? route.provider ?? 'unknown';
    const tokens = normalizeUsage(d.usage);
    // Prefer the streamed chunk span (decode window) over the whole step; the
    // latter includes queueing, TTFT and any scheduling delay before the call.
    const durationMs = Number.isFinite(d.streamMs) && d.streamMs > 0
      ? d.streamMs
      : started !== undefined && e.time > started ? e.time - started : undefined;
    if (!tokens) {rows.set(id, {id,sessionId,invalid:true,time:started ?? e.time,model,provider}); continue;}
    rows.set(id, {id,sessionId,time:started ?? e.time,model,provider,tokens,durationMs});
  }
  return [...rows.values(), ...[...web.values()].filter(call => call.settled && !call.failed)];
}
const hourOf = time => new Date(time + 8 * 3600000).getUTCHours();
export function summarize(records, {day, month, sessionId, hour} = {}, rates = {}) {
  const rows = records.filter(r => (!day || dateKey(r.time) === day) && (!month || dateKey(r.time).startsWith(month)) && (!sessionId || r.sessionId === sessionId) && (hour === undefined || hourOf(r.time) === hour));
  const empty = () => ({cost:0,input:0,cacheRead:0,cacheWrite:0,output:0,totalTokens:0,calls:0,unpriced:0,invalid:0,durationMs:0,tpsOutput:0,tps:null,cacheRate:0,costs:{input:0,cacheRead:0,cacheWrite:0,output:0},web:{search:0,fetch:0,requests:0,queries:0,unknownBatches:0}});
  const total = empty(), models = new Map(), days = new Map();
  for (const row of rows) {
    const day = dateKey(row.time);
    if (!days.has(day)) days.set(day, {...empty(),day});
    if (row.kind === 'web') {
      for (const target of [total, days.get(day)]) {
        target.web[row.tool]++;
        target.web.requests++; // successful tool invocations, including batches
        if (row.tool === 'search') {
          if (row.queries == null) target.web.unknownBatches++;
          else target.web.queries += row.queries;
        }
      }
      continue;
    }
    const modelKey = `${row.provider ?? 'unknown'}/${row.model ?? 'unknown'}`;
    if (!models.has(modelKey)) models.set(modelKey, {...empty(),model:row.model ?? 'unknown',provider:row.provider ?? 'unknown'});
    const cost = row.invalid ? null : priceRecord(row, rates);
    for (const target of [total, models.get(modelKey), days.get(day)]) {
      target.calls++;
      if (row.invalid) {target.invalid++; continue;}
      if (!cost) target.unpriced++;
      for (const key of ['input','cacheRead','cacheWrite','output']) {
        target[key] += row.tokens[key]; target.totalTokens += row.tokens[key];
        target.costs[key] += cost?.[key] ?? 0; target.cost += cost?.[key] ?? 0;
      }
      if (Number.isFinite(row.durationMs) && row.durationMs > 0) {
        target.durationMs += row.durationMs;
        target.tpsOutput += row.tokens.output;
      }
    }
  }
  for (const entry of [total, ...models.values(), ...days.values()]) {
    entry.cacheRate = entry.input + entry.cacheRead + entry.cacheWrite ? entry.cacheRead / (entry.input + entry.cacheRead + entry.cacheWrite) : 0;
    entry.tps = entry.durationMs > 0 ? entry.tpsOutput / (entry.durationMs / 1000) : null;
  }
  return {...total,models:[...models.values()].sort((a,b)=>b.cost-a.cost),days:[...days.values()].sort((a,b)=>a.day.localeCompare(b.day))};
}
export function pricingStatus(summary) {
  const missing = summary.invalid + summary.unpriced;
  if (!missing && !summary.web.requests) return 'complete';
  return missing < summary.calls ? 'partial' : 'unknown';
}
export function toCSV(summary) {
  const cell = value => '"' + String(typeof value === 'string' && /^[=+@\-\t\r]/.test(value) ? "'" + value : value).replaceAll('"','""') + '"';
  const rows = [['provider','model','calls','input_tokens','cache_read_tokens','cache_write_tokens','output_tokens','total_tokens','cost_cny','unpriced_calls','invalid_calls','known_search_queries','unknown_query_batches','pricing_status']];
  for (const m of summary.models) {
    rows.push([m.provider,m.model,m.calls,m.input,m.cacheRead,m.cacheWrite,m.output,m.totalTokens,
      m.invalid + m.unpriced === m.calls ? '' : m.cost.toFixed(6),m.unpriced,m.invalid,'','',pricingStatus(m)]);
  }
  for (const kind of ['search','fetch']) {
    const calls = summary.web[kind];
    if (calls) rows.push(['provider-unknown',`web_${kind}`,calls,'','','','','','',calls,0,
      kind === 'search' ? summary.web.queries : '', kind === 'search' ? summary.web.unknownBatches : '','unknown']);
  }
  return '\uFEFF' + rows.map(r=>r.map(cell).join(',')).join('\r\n');
}
