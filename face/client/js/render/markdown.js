// face/client/js/render/markdown.js — gravit's markdown renderer, set once: the app hands in the DOM-built renderer
// (wire/markdown.js) at boot, tests a stub, and with none set the text is escaped. The thread, the Desk's feed and the
// strategy record draw through it (its own module, so none of them imports another for it).
import { esc } from '../html.js';

let markdown = null;
export function setMarkdown(fn) { markdown = typeof fn === 'function' ? fn : null; }
// any markdown the screens draw (a message, a strategy's thesis), escaped when none is set
export const markdownHtml = text => (markdown ? markdown(text ?? '') : esc(text ?? ''));
