// face/tests/client/helpers/inventory.js — the face's listings as Discover reads them (/data/abilities.json,
// /data/plugins.json, /data/bots.json, /data/agents.json, /data/memory.json), each as a loaded shelf.
import { readFileSync } from 'node:fs';

const shelf = data => ({ status: 'ready', data, at: 1 });

// /data/abilities.json as the face answers it on a booted tree (src/abilities.ts abilityListing): the two shipped
// declarations, read from their files once, in the face's folder order, both on — every row enabled and active, every tool
// registered, every role and skill present
const DECLARED = ['analog', 'readthrough'].map(folder => JSON.parse(readFileSync(new URL(`../../../plugins/${folder}/ability.json`, import.meta.url), 'utf8')));
const served = a => ({
  id: a.id, name: a.name, blurb: a.blurb, icon: a.icon ?? null, about: a.about, asks: a.asks ?? [], limits: a.limits ?? [], zh: a.zh ?? null,
  state: 'on',
  rows: a.rows.map(id => ({ id, enabled: true, phase: 'active' })),
  tools: a.tools.map(name => ({ name, registered: true })),
  roles: (a.roles ?? []).map(id => ({ id, present: true })),
  skills: (a.skills ?? []).map(name => ({ name, present: true })),
});
export const abilitiesListing = () => ({ abilities: structuredClone(DECLARED).map(served) });

export const buffett = {
  id: 'buffett', name: 'Buffett Type', description: 'Buys cheap, holds long', dir: '/r/bots/buffett', homeCwd: '/r/bots/buffett/home',
  soul: '# Buffett\nBuy cheap.', revision: 'r1', allow: [], compositionSoul: null, soulInSync: true,
  skills: [{ name: 'value', description: 'Value screens', path: '/r/bots/buffett/skills/value' }], setupIssues: ['skills/notes missing'],
  model: 'deepseek/deepseek-chat', isDefault: false, listed: true,
};

export const listings = () => ({
  abilities: shelf(abilitiesListing()),
  plugins: shelf({ ok: true, mcp: [
    { server: 'alpaca-kit', phase: 'active', tools: [{ name: 'mcp__alpaca-kit__account', description: 'The paper account' }, { name: 'mcp__alpaca-kit__screen', description: 'Screen' }] },
    { server: 'akshare', phase: 'failed', tools: [] },
  ], agentTools: [], rows: [] }),
  bots: shelf({ ok: true, bots: [
    { id: 'gravit', name: 'gravit', description: 'host', isDefault: true, listed: true },
    buffett,
  ] }),
  agents: shelf({ ok: true, main: { name: 'gravit', runtime: 'dsh 0.2.0-rc.2' },
    local: [{ bin: 'codex', label: 'Codex', found: true, version: '0.9', auth: { state: 'ok', account: 'pan' }, tool: 'agent_codex' }, { bin: 'gone', label: 'Gone', found: false, auth: { state: 'unknown' } }],
    candidates: [{ bin: 'claude', label: 'Claude Code', version: '2.1' }] }),
  memory: shelf({ ok: true, groups: [
    { name: 'mechanics', skills: [{ name: 'rules', description: 'The five honest-eval rules' }] },
    { name: 'style-gravit', skills: [{ name: 'voice', description: 'How gravit writes' }] },
  ] }),
});
