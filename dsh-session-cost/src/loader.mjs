import {compactEvent, foldEvents} from './accounting.mjs';

const LEDGER_PAGE_MESSAGES = 150;
// A cold projection can trail disk. Bound the lifetime of a cache hit when the
// Host's persistence provider cannot supply a revision. Manual refresh probes it immediately.
const LEDGER_HINT_TTL = 5 * 60_000;
const validCursor = value => Number.isSafeInteger(value) && value >= -1;

function unwrap(result) {
  if (!result?.ok) throw new Error(result?.error?.message ?? 'Unable to read usage history');
  return result.value;
}

function ledgerAddress(item) {
  return item.origin === 'subagent'
    ? {kind:'subagent', parentSessionId:item.parentSessionId, childSessionId:item.sessionId, mode:'unknown'}
    : {kind:'session', sessionId:item.sessionId};
}

function ledgerStamp(item) {
  const hints = item.projections;
  // Attached projections track the durable event cursor. For a cold Session,
  // only the owner-side persistence adapter can supply the artifact revision.
  // updatedAt is last-prompt recency; title and projection values may contain user content.
  const kind = hints?.kind === 'sequenced' && validCursor(hints.asOfSeq) ? 'live'
    : typeof item.ledgerRevision === 'string' && item.ledgerRevision ? 'disk' : 'hint';
  const generation = Number.isFinite(item.ledgerCreatedAt) ? item.ledgerCreatedAt : null;
  const lineage = [item.origin ?? null, item.parentSessionId ?? null, generation];
  const witness = kind === 'disk' ? item.ledgerRevision : validCursor(hints?.asOfSeq) ? hints.asOfSeq : null;
  const stamp = JSON.stringify([...lineage, kind, witness, item.updatedAt ?? null, item.running ?? null,
    item.agentAvailable ?? null, item.blank ?? null]);
  return {kind, witness, stamp, lineage};
}

function readStamp(stamp) {
  try { const data = JSON.parse(stamp); return Array.isArray(data) && data.length === 9 ? data : null; }
  catch { return null; }
}

function sameLineage(stored, lineage) {
  return stored && stored[0] === lineage[0] && stored[1] === lineage[1]
    && (stored[2] == null || lineage[2] == null || stored[2] === lineage[2]);
}

async function sessionLedger(remote, item, previous, {ownerScope, forceVerify, signal, now, stats}) {
  const address = ledgerAddress(item);
  const marker = ledgerStamp(item);
  const previousMarker = readStamp(previous?.stamp);
  if (!sameLineage(previousMarker, marker.lineage) || !validCursor(previous?.cursor)
      || !Array.isArray(previous.events)) previous = undefined;

  const checkedAt = now();
  const age = checkedAt - previous?.checkedAt;
  const sameStamp = previous && marker.stamp === previous.stamp;
  const fresh = marker.kind === 'live' ? marker.witness === previous?.cursor
    : marker.kind === 'disk' || (!forceVerify && !item.running && age >= 0 && age < LEDGER_HINT_TTL);
  if (ownerScope && sameStamp && fresh) {
    stats.reused++;
    return previous;
  }

  async function page(options) {
    signal?.throwIfAborted();
    const result = unwrap(await remote.events({address, ...options}, signal));
    signal?.throwIfAborted();
    if (!validCursor(result.cursor) || !Array.isArray(result.records)) throw new Error('Invalid history page');
    return result;
  }

  let throughSeq;
  // Peers must prove events permission on every refresh: list permission alone
  // is insufficient. beforeSeq:0 asks the normal address-checked events endpoint
  // for the end cursor and sends no history content over the wire.
  if (previous) {
    stats.probed++;
    throughSeq = (await page({beforeSeq:0, maxMessages:1})).cursor;
    const changedRevision = marker.kind === 'disk' && previousMarker[3] === 'disk'
      && marker.witness !== previousMarker[4];
    if (throughSeq === previous.cursor && !changedRevision) {
      stats.reused++;
      return {...previous, stamp:marker.stamp, checkedAt};
    }
    if (throughSeq <= previous.cursor) previous = undefined;
  }

  const cursor = previous?.cursor ?? -1;
  const added = [];
  let beforeSeq;
  while (throughSeq === undefined || (beforeSeq ?? throughSeq + 1) > cursor + 1) {
    stats.pages++;
    const remaining = (beforeSeq ?? (throughSeq === undefined ? Infinity : throughSeq + 1)) - cursor - 1;
    // DSH pages backwards by *messages*. Start an incremental read with a single
    // message so a new tool event doesn't transfer up to 150 settled responses.
    const maxMessages = previous && beforeSeq === undefined ? 1 : Math.min(LEDGER_PAGE_MESSAGES, remaining);
    const result = await page({maxMessages, ...(throughSeq === undefined ? {} : {throughSeq}),
      ...(beforeSeq === undefined ? {} : {beforeSeq})});
    if (throughSeq !== undefined && result.cursor !== throughSeq) throw new Error('History cut changed during pagination');
    throughSeq = result.cursor;
    // The wire format is chronological, with `beforeSeq` exclusive. Record
    // only the suffix, including seed markers, so foldEvents can still remove
    // inherited usage when the child receives more events after its initial read.
    let first = Infinity;
    for (const {event} of result.records) {
      if (!Number.isSafeInteger(event?.seq) || event.seq < 0 || event.seq > throughSeq || event.seq >= (beforeSeq ?? Infinity)) {
        throw new Error('Invalid event position in history page');
      }
      first = Math.min(first, event.seq);
      if (event.seq <= cursor) continue;
      const compact = compactEvent(event);
      if (compact) added.push(compact);
    }
    if (!result.hasMore || first <= cursor + 1) break;
    if (!Number.isFinite(first)) throw new Error('History pagination did not advance');
    beforeSeq = first;
  }
  stats.indexed++;
  const events = added.length ? [...(previous?.events ?? []), ...added] : previous?.events ?? [];
  const records = previous && !added.length ? previous.records : undefined;
  return {cursor:throughSeq, events, records, stamp:marker.stamp, checkedAt};
}

export async function loadLedger(remote, {signal, progress = () => {}, cache = new Map(),
  ownerScope = false, forceVerify = false, now = Date.now} = {}) {
  signal?.throwIfAborted();
  const items = unwrap(await remote.list({}, signal)).items;
  signal?.throwIfAborted();
  const visible = new Set(items.map(item => item.sessionId));
  for (const id of cache.keys()) if (!visible.has(id)) cache.delete(id);
  const records = [], failures = [];
  const stats = {reused:0, indexed:0, probed:0, pages:0};
  let completed = 0;
  for (const item of items) {
    signal?.throwIfAborted();
    try {
      if (item.formatStatus === 'migration-required') throw new Error('History requires migration');
      const entry = await sessionLedger(remote, item, cache.get(item.sessionId),
        {ownerScope, forceVerify, signal, now, stats});
      signal?.throwIfAborted();
      entry.records ??= foldEvents(entry.events, item.sessionId);
      cache.set(item.sessionId, entry);
      for (const row of entry.records) records.push(row);
    } catch (error) {
      if (signal?.aborted) throw error;
      // A revoked address or partially read page must never publish old results.
      cache.delete(item.sessionId);
      failures.push({sessionId:item.sessionId, message:error.message});
    }
    progress(++completed, items.length);
  }
  return {records, failures, sessions:items.length, updatedAt:now(), stats};
}
