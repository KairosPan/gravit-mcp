// face/client/js/host/desk-strategies.js — the Desk's Memory strategies (strategies-in-memory plan 1): the list of cards and
// the record a route names, read through a source (host/strategy-sources.js folderSource, plan 4's memorySource) into the
// store's `strategies` slice (reducers/strategies.js). Read on entering and when the record shown changes, never polled;
// only the latest-started list read and record read land, and a record answer for a name no longer shown is dropped (the
// reducers take an answer for any name). Impure; nothing here draws.

const text = v => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);
// a refusal's words: its body's error, else its message
const wordsOf = err => text(err?.body?.error) ?? text(err?.message);
// a record the source refused as no strategy: unknown (404) or ill-shaped (400), which no retry can find
const isMissing = err => err?.status === 404 || err?.status === 400;

/**
 * @param {{ store: { get(): any, dispatch(type: string, payload?: object): void },
 *   source: { list(): Promise<any>, record(name: string): Promise<any> }, now?: () => number }} deps
 * @returns {{ show(on: boolean, name?: string | null): void, reread(): Promise<void>, dispose(): void }}
 */
export function startStrategies({ store, source, now = Date.now }) {
  let listSeq = 0; // only the latest-started list read lands
  let recordSeq = 0; // only the latest-started record read lands
  let on = false; // whether the Memory shows
  let shown = null; // the record's name shown, null on the list or when off
  let disposed = false;

  async function readList() {
    const mine = ++listSeq;
    store.dispatch('strategiesLoading');
    try {
      const data = await source.list();
      if (disposed || mine !== listSeq) return;
      store.dispatch('strategiesLoaded', { data, at: now() });
    } catch (err) {
      if (disposed || mine !== listSeq) return;
      store.dispatch('strategiesFailed', { at: now(), message: wordsOf(err) });
    }
  }

  async function readRecord(name) {
    const mine = ++recordSeq;
    store.dispatch('strategyLoading', { name });
    const lands = () => !disposed && mine === recordSeq && shown === name;
    try {
      const data = await source.record(name);
      if (!lands()) return;
      store.dispatch('strategyLoaded', { name, data, at: now() });
    } catch (err) {
      if (!lands()) return;
      store.dispatch('strategyFailed', { name, at: now(), message: wordsOf(err), missing: isMissing(err) });
    }
  }

  // off to on reads the list, and the record when a name is set; on, a name other than the last shown reads that record;
  // off forgets what was shown, so the next entry reads again
  function show(next, name = null) {
    if (disposed) return;
    const want = typeof name === 'string' && name !== '' ? name : null;
    if (!next) { on = false; shown = null; return; }
    const entering = !on;
    on = true;
    const changed = want !== shown;
    shown = want;
    if (entering) void readList();
    if (want !== null && (entering || changed)) void readRecord(want);
  }

  // the record shown read again, else the list
  function reread() {
    if (disposed) return Promise.resolve();
    return shown !== null ? readRecord(shown) : readList();
  }

  function dispose() { disposed = true; on = false; shown = null; }

  return { show, reread, dispose };
}
