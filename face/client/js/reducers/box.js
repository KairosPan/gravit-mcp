// face/client/js/reducers/box.js — the gravit box open or closed on the screens that show no conversation (host/sessions.js
// boxShown); a saved preference (app.js prefsOf). Detached: × on the page chip leaves the page tag off what the box sends
// from this page (its hash), until the page changes; never saved.
import { toHash } from '../router.js';
import { QUOTE_MAX } from '../host/desk-feed-view.js';

export const reducers = {
  boxOpen: s => ({ ...s, boxOpen: true }),
  boxClose: s => ({ ...s, boxOpen: false }),
  // × on the page chip also drops the standing quote: a quote is only ever sent under the tag
  boxDetach: s => ({ ...s, boxDetached: toHash(s.route), boxQuote: null }),
  // the Feed item Ask gravit quotes: one `> ` line of at most QUOTE_MAX characters; anything else is refused
  boxQuote: (s, { line } = {}) => (typeof line === 'string' && line.startsWith('> ') && line.length <= QUOTE_MAX && !/[\r\n]/.test(line) ? { ...s, boxQuote: line } : s),
  boxUnquote: s => ({ ...s, boxQuote: null }),
  boxAttach: s => ({ ...s, boxDetached: null }),
};
