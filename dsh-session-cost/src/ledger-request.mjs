// The owner route keeps its checkpoint in the current DSH profile. Peers and
// older hosts use the existing session API, with its per-address permissions.
export async function readLedgerSnapshot(fetchIndex, readSessions, {signal, forceVerify = false} = {}) {
  if (!fetchIndex) return readSessions();
  const path = `api/session-cost/ledger${forceVerify ? '?verify=1' : ''}`;
  const response = await fetchIndex(path, {method:'GET', credentials:'same-origin', cache:'no-store', signal});
  if ([403, 404, 405, 501].includes(response.status)) return readSessions();
  if (!response.ok) throw new Error(`计费用量索引读取失败（HTTP ${response.status}）`);
  const result = await response.json();
  if (!Array.isArray(result?.records) || !Array.isArray(result.failures)
      || !Number.isSafeInteger(result.sessions) || !Number.isFinite(result.updatedAt)) {
    throw new Error('计费用量索引响应无效');
  }
  return result;
}
