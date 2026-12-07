'use strict';
const $ = x => document.getElementById(x);

/* ---------- login compartilhado com os outros apps ---------- */
const OWN_KEY = 'compasso-auth-v1';
function pickAuthKey() {
  try {
    if (localStorage.getItem(OWN_KEY) || localStorage.getItem('compasso-no-share')) return OWN_KEY;
    const ok = k => { try { const v = JSON.parse(localStorage.getItem(k)); return !!(v && v.refresh_token && v.user && v.user.id); } catch { return false; } };
    const pref = localStorage.getItem('compasso-shared-key');
    if (pref && ok(pref)) return pref;
    const keys = Object.keys(localStorage).filter(k => k !== OWN_KEY && (/-auth-v\d+$/.test(k) || /^sb-xnqhbicvmjzqxzqnatqp-auth-token$/.test(k)) && ok(k));
    keys.sort((a, b) => (b.startsWith('ritual') ? 1 : 0) - (a.startsWith('ritual') ? 1 : 0));
    if (keys[0]) { localStorage.setItem('compasso-shared-key', keys[0]); return keys[0]; }
  } catch {}
  return OWN_KEY;
}
const AUTH_KEY = pickAuthKey();
const sb = window.supabase?.createClient('https://xnqhbicvmjzqxzqnatqp.supabase.co', 'sb_publishable_mVvI7bFqNltSEXdX_qjPGw_zyK8v6Q4', { auth: { storageKey: AUTH_KEY } });
const TABLE = 'compasso_state';

/* ---------- utilidades ---------- */
const pad = n => String(n).padStart(2, '0');
const iso = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12); };
const today = () => iso(new Date());
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
const wd = s => parse(s).getDay();
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random()).replace(/[^a-zA-Z0-9-]/g, '');
const esc = x => String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clone = x => JSON.parse(JSON.stringify(x));
const longDate = s => { const t = parse(s).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }); return t[0].toUpperCase() + t.slice(1); };
const short = s => parse(s).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' });
const WD = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SRC = { ritual: 'Ritual', cuidado: 'Cuidado', ninho: 'Ninho' };
const SRC_URL = { ritual: 'https://ventinjadi.github.io/Ritual/', cuidado: 'https://ventinjadi.github.io/cuidado/', ninho: 'https://ventinjadi.github.io/Ninho/' };
const daysLabel = d => { const s = [...d].sort().join(','); if (s === '0,1,2,3,4,5,6') return 'Todo dia'; if (s === '1,2,3,4,5') return 'Dias úteis'; if (s === '0,6') return 'Fim de semana'; if (!d.length) return 'Nenhum dia'; return WEEK_ORDER.filter(x => d.includes(x)).map(x => WD[x]).join(', '); };

/* ---------- estado do app (Sequência; tabela e chaves internas continuam com o nome antigo "compasso") ---------- */
let user = null, state = null, revision = null, day = today(), tab = 'Hoje', blocked = false;
// A rotina é guardada em versões: cada versão vale a partir de uma data, e os dias anteriores continuam com a rotina da época.
const FIRST_DAY = '2026-12-01';
const empty = () => ({ v: 2, versions: [{ id: 'v1', from: FIRST_DAY, name: '', blocks: [], items: [], pos: {} }], checks: {}, housePos: {}, placement: { ritual: {}, cuidado: {}, ninho: {} } });
function validVersion(v) {
  return v && typeof v.id === 'string' && DATE.test(v.from) && Array.isArray(v.blocks) && Array.isArray(v.items) &&
    v.blocks.every(b => b && typeof b.id === 'string' && typeof b.name === 'string') &&
    v.items.every(i => i && typeof i.id === 'string' && typeof i.block === 'string' && typeof i.name === 'string' && Array.isArray(i.days));
}
function valid(d) {
  if (!d || typeof d !== 'object' || typeof d.checks !== 'object' || !d.checks || !Object.keys(d.checks).every(k => DATE.test(k))) return false;
  if (Array.isArray(d.versions)) return d.versions.length > 0 && d.versions.every(validVersion);
  return validVersion({ id: 'v1', from: FIRST_DAY, blocks: d.blocks, items: d.items }); // formato antigo, sem versões
}
function normalize(d) {
  if (!Array.isArray(d.versions)) { d.versions = [{ id: 'v1', from: FIRST_DAY, name: '', blocks: d.blocks, items: d.items, pos: d.pos || {} }]; delete d.blocks; delete d.items; delete d.pos; d.v = 2; }
  d.versions.sort((a, b) => a.from.localeCompare(b.from));
  d.housePos = d.housePos && typeof d.housePos === 'object' ? d.housePos : {};
  d.placement = d.placement || {}; for (const k of ['ritual', 'cuidado', 'ninho']) d.placement[k] = d.placement[k] || {};
  for (const v of d.versions) {
    v.name = v.name || ''; v.pos = v.pos && typeof v.pos === 'object' ? v.pos : {};
    for (const i of v.items) { i.links = Array.isArray(i.links) ? i.links : []; i.note = i.note || ''; i.parent = i.parent || null; i.order = Number(i.order) || 0; }
    v.blocks.forEach((b, n) => { b.window = b.window || ''; b.order = Number.isFinite(b.order) ? b.order : n; });
  }
  return d;
}
// versão em vigor numa data; a versão que está sendo editada na aba Rotina
const ver = (d, st = state) => { let v = st.versions[0]; for (const x of st.versions) if (x.from <= d) v = x; return v; };
let editVid = null;
const ed = () => state.versions.find(v => v.id === editVid) || ver(today());
const vOf = (st, id) => st.versions.find(v => v.id === id);
const fmtDay = s => parse(s).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });

/* salvar com controle de concorrência: cada mudança vira uma operação que é reaplicada se outro aparelho salvou antes */
let ops = [], saving = false;
function change(op) { op(state); ops.push(op); render(); flush(); }
async function flush() {
  if (saving || blocked || !ops.length) return;
  saving = true; status('Salvando…');
  try {
    for (let attempt = 0; attempt < 4 && ops.length; attempt++) {
      const batch = ops.slice(), next = new Date().toISOString();
      const q = await sb.from(TABLE).update({ data: state, updated_at: next }).eq('user_id', user.id).eq('updated_at', revision).select('updated_at');
      if (q.error) throw q.error;
      if (q.data && q.data.length) { revision = q.data[0].updated_at; ops = ops.slice(batch.length); continue; }
      // outro aparelho salvou: pega a versão nova e reaplica só as mudanças daqui
      const r = await sb.from(TABLE).select('data,updated_at').eq('user_id', user.id).maybeSingle();
      if (r.error) throw r.error;
      if (!r.data || !valid(r.data.data)) { blocked = true; throw new Error('Os dados mudaram em outro aparelho. Recarregue antes de editar.'); }
      const fresh = normalize(r.data.data); for (const op of ops) op(fresh);
      state = fresh; revision = r.data.updated_at;
    }
    if (ops.length) throw new Error('Os dados mudaram em outro aparelho. Recarregue antes de editar.');
    status('Salvo');
  } catch (e) { status('Não salvo: ' + esc(e.message)); }
  finally { saving = false; if (ops.length && !blocked) setTimeout(flush, 1500); render(); }
}
function status(t) { const el = $('status'); if (el) el.innerHTML = t; }

/* ---------- fontes: Ritual ---------- */
const src = { ritual: { ok: false, err: '', data: null, rev: null }, cuidado: { ok: false, err: '', records: [] }, ninho: { ok: false, err: '', data: null, version: null, home: null } };
const R = {
  product: id => src.ritual.data?.products?.find(p => p.id === id),
  visible(t, d) { const w = wd(d); return t.mode !== 'pending' && ((t.mode === 'optional' && !(t.days || []).length) || (t.days || []).includes(w)) && !!R.product(t.product); },
  entries(d) {
    if (!src.ritual.ok) return [];
    const order = { 'Pré-academia': 0, 'Manhã': 1, 'Noite': 2 };
    return (src.ritual.data.steps || []).filter(t => R.visible(t, d)).sort((a, b) => (order[a.period] - order[b.period]) || (a.order - b.order)).map(t => {
      const p = R.product(t.product);
      return { s: 'ritual', id: t.id, etq: p.etiquetaId || '', name: p.name, sub: (t.period === 'Manhã' ? 'Pós-academia' : t.period) + (t.note ? ' · ' + t.note : ''), group: t.period, optional: t.mode === 'optional', photo: p.photo || '', done: !!src.ritual.data.checks?.[d]?.[t.id] };
    });
  },
  catalog() { return (src.ritual.data?.steps || []).map(t => ({ s: 'ritual', id: t.id, etq: R.product(t.product)?.etiquetaId || '', photo: R.product(t.product)?.photo || '', name: (R.product(t.product)?.name || 'Produto removido'), sub: (t.period === 'Manhã' ? 'Pós-academia' : t.period) + ' · ' + (t.mode === 'optional' ? 'opcional' : daysLabel(t.days || [])) })); },
  async set(d, e, val) {
    const id = e.id;
    for (let a = 0; a < 4; a++) {
      const r = await sb.from('ritual_state').select('data,updated_at').eq('user_id', user.id).maybeSingle();
      if (r.error) throw r.error; if (!r.data) throw new Error('Ritual sem dados.');
      const data = r.data.data; data.checks = data.checks || {}; data.checks[d] = { ...(data.checks[d] || {}), [id]: val };
      const q = await sb.from('ritual_state').update({ data, updated_at: new Date().toISOString() }).eq('user_id', user.id).eq('updated_at', r.data.updated_at).select('data,updated_at');
      if (q.error) throw q.error;
      if (q.data?.length) { src.ritual.data = q.data[0].data; return; }
    }
    throw new Error('O Ritual mudou ao mesmo tempo. Tente de novo.');
  }
};

/* ---------- fontes: Cuidado (mesmas regras do app Cuidado) ---------- */
const C = (() => {
  const areas = ['Pés e calcanhares', 'Coxas', 'Braços e cotovelos', 'Glúteos', 'Meia perna e joelhos', 'Abdômen e colo', 'Costas e ombros'];
  const dep = ['', 'Axilas', 'Meia perna', '', 'Virilha', 'Coxas', 'Braços'];
  const GROUPS = ['Ao acordar', 'Após o café da manhã', 'Manhã · Banho', 'Manhã · Fora do banho', 'Após o almoço', 'Antes do banho noturno', 'Noite · Banho', 'Noite · Fora do banho', 'Cuidados personalizados'];
  const recs = () => src.cuidado.records;
  const lensMode = () => recs().find(r => r.kind === 'lensprefs')?.data?.mode || 'unknown';
  function base(d, catalog = false) {
    const w = new Date(d + 'T12:00:00').getDay(), week = Math.floor((Date.parse(d + 'T12:00:00Z') - Date.parse('2026-11-29T12:00:00Z')) / 604800000);
    const g = [['Ao acordar', ['Lavar o rosto', 'Raspar a língua', 'Desodorante', 'Higienizar as mãos e colocar as lentes']], ['Após o café da manhã', ['Escovar os dentes']], ['Manhã · Banho', ['Esfoliar: ' + areas[w], 'Óleo no banho: ' + areas[w], ...(dep[w] ? ['Depilar: ' + dep[w]] : [])]], ['Manhã · Fora do banho', ['Desodorante', ...([1, 3, 5].includes(w) ? ['Cotonete apenas na parte externa da orelha'] : []), ...(w === 3 ? ['Depilar o queixo'] : [])]], ['Após o almoço', ['Escovar os dentes', 'Fio dental, se necessário']], ['Antes do banho noturno', ['Higienizar as mãos antes de retirar as lentes de contato', ...(catalog || lensMode() !== 'daily' ? ['Higienizar o estojo das lentes (se reutilizáveis)'] : [])]], ['Noite · Banho', ['Higienizar os pés']], ['Noite · Fora do banho', ['Escovar os dentes', 'Listerine', 'Desodorante']]];
    if (w === 6) g.push(['Cuidados semanais', ['Limpeza de pele suave', 'Limpar os óculos', 'Limpar escovas e pentes', 'Higienizar cuidadosamente o raspador de língua']]);
    if (w === 0) g.push(['Cuidados periódicos', ['Manicure', 'Limpar aparelho de depilação', ...(week % 2 === 0 ? ['Pedicure', 'Sobrancelhas'] : [])]]);
    return g;
  }
  const habits = () => recs().filter(r => r.kind === 'habit' && !r.data?.archived);
  const byToken = s => typeof s === 'string' && s.startsWith('custom:') ? recs().find(r => r.kind === 'habit' && r.id === s.slice(7)) : null;
  const name = s => byToken(s)?.data?.name || s;
  function habitDue(h, d) { const p = h.data; if (!p.active || !p.start || d < p.start) return false; const diff = Math.round((Date.parse(d + 'T12:00:00Z') - Date.parse(p.start + 'T12:00:00Z')) / 86400000); const w = new Date(d + 'T12:00:00Z').getUTCDay(); const n = Math.max(1, Number(p.interval) || 1); if (p.freq === 'daily') return true; if (p.freq === 'weekly') return (p.days || []).includes(w); if (p.freq === 'interval') return diff % n === 0; if (p.freq === 'monthly') { const [y, m, k] = d.split('-').map(Number), [sy, sm, sk] = p.start.split('-').map(Number), delta = (y - sy) * 12 + m - sm; const end = new Date(Date.UTC(y, m, 0)).getUTCDate(); return delta >= 0 && delta % n === 0 && k === Math.min(sk, end); } return false; }
  const slot = s => { if (s === 'Higienizar as mãos e colocar as lentes') return 'Higienizar as mãos antes de colocar as lentes de contato'; if (byToken(s)) return s; return s.startsWith('Esfoliar: ') ? 'Esfoliar' : s.startsWith('Óleo no banho: ') ? 'Óleo no banho' : s.startsWith('Depilar: ') ? 'Depilar região' : s; };
  const oid = (group, s) => group + '|' + slot(s);
  const hidden = id => (recs().find(r => r.kind === 'originalprefs')?.data?.hidden || []).includes(id);
  function routines(d, catalog = false) {
    const g = base(d, catalog).map(([group, items]) => [group, catalog ? items : items.filter(s => !hidden(oid(group, s)))]);
    for (const h of habits()) { if (!catalog && !habitDue(h, d)) continue; const group = GROUPS.includes(h.data.group) ? h.data.group : 'Cuidados personalizados'; let e = g.find(x => x[0] === group); if (!e) { e = [group, []]; g.push(e); } e[1].push('custom:' + h.id); }
    return g;
  }
  function key(i, s) { if (i === 0 && s === 'Higienizar as mãos e colocar as lentes') return '0-Higienizar as mãos antes de colocar as lentes de contato'; if (byToken(s)) return s; if (i === 1) return '0-Escovar os dentes'; if (i === 5) return 'lens-pre-' + s; if (i === 7 && s === 'Listerine') return '5-Listerine (separado da escovação)'; return (i === 0 ? 0 : i < 5 ? i - 1 : i - 2) + '-' + s; }
  function icon(s) { const h = byToken(s); if (h) return Number.isInteger(h.data.icon) && h.data.icon >= 0 && h.data.icon < 16 ? h.data.icon : 'health'; s = String(s).toLowerCase(); if (s.includes('estojo')) return 7; if (s.includes('lentes')) return 6; if (s.includes('rasp') || s.includes('língua')) return 1; if (s.includes('fio dental')) return 'floss'; if (s.includes('dentes') || s.includes('escova de dentes')) return 2; if (s.includes('listerine')) return 3; if (s.includes('cotonete')) return 4; if (s.includes('desodorante')) return 5; if (s.includes('esfoliar')) return 8; if (s.includes('óleo')) return 9; if (s.includes('depil') || s.includes('lâmina')) return 10; if (s.includes('manicure')) return 11; if (s.includes('pedicure')) return 12; if (s.includes('limpeza de pele')) return 13; if (s.includes('óculos')) return 14; if (s.includes('podóloga') || s.includes('pés')) return 15; if (s.includes('lavar o rosto')) return 0; if (s.includes('pentes')) return 'brush'; if (s.includes('sobrancelhas')) return 'brow'; return 'health'; }
  return {
    entries(d) {
      if (!src.cuidado.ok) return [];
      const out = [];
      routines(d).forEach(([group, items], i) => items.forEach(s => { const k = key(i, s); out.push({ s: 'cuidado', id: oid(group, s), key: k, name: name(s), sub: group, group, icon: icon(s), done: recs().some(r => r.kind === 'task' && r.day === d && r.data?.key === k) }); }));
      return out;
    },
    catalog() {
      const all = new Map();
      for (let j = 0; j < 14; j++) { const d = addDays('2026-11-29', j); routines(d, true).forEach(([group, items]) => items.forEach(s => { const id = oid(group, s); if (!all.has(id)) all.set(id, { s: 'cuidado', id, icon: icon(s), name: slot(s) === 'Esfoliar' ? 'Esfoliar (rodízio de áreas)' : slot(s) === 'Óleo no banho' ? 'Óleo no banho (rodízio)' : slot(s) === 'Depilar região' ? 'Depilação (rodízio)' : name(s), sub: group }); })); }
      return [...all.values()];
    },
    async set(d, e, val) {
      if (val) { const q = await sb.from('cuidado_records').insert({ user_id: user.id, kind: 'task', day: d, data: { key: e.key } }).select('*'); if (q.error) throw q.error; src.cuidado.records.push(...q.data); }
      else { const ids = recs().filter(r => r.kind === 'task' && r.day === d && r.data?.key === e.key).map(r => r.id); if (ids.length) { const q = await sb.from('cuidado_records').delete().in('id', ids); if (q.error) throw q.error; } src.cuidado.records = recs().filter(r => !ids.includes(r.id)); }
    }
  };
})();

/* ---------- fontes: Ninho (mesmas regras do app Ninho; mostra só as tarefas da Jadi) ---------- */
const N = (() => {
  const start = '2026-12-01';
  const dist = (a, b) => Math.round((parse(b) - parse(a)) / 864e5);
  const weekStart = s => addDays(s, -((wd(s) + 6) % 7));
  const st = () => src.ninho.data;
  function due(t, s) { if (s < start || t.disabled) return false; const d = parse(s), w = d.getDay(), n = dist(start, s); switch (t.kind) { case 'daily': return true; case 'alt': return n % 2 === 0; case 'weekly': return t.days.includes(w); case 'fortnight': return t.days.includes(w) && Math.floor(dist(weekStart(start), weekStart(s)) / 7) % 2 === 0; case 'monthly': { const m = (d.getFullYear() - 2026) * 12 + d.getMonth() - 11; return m >= 0 && m % t.period === (t.offset || 0) % t.period && t.days.includes(w) && Math.ceil(d.getDate() / 7) === t.week; } case 'laundry': return st().tasks.some(x => x.room === 'Área de serviço' && /^Lavar /.test(x.name) && due(x, s)); case 'manual': return st().manual?.[t.id] === s; default: return false; } }
  function owner(t, s) { if (t.owner !== 'A') return t.owner; if (t.kind === 'laundry') { const loads = st().tasks.filter(x => x.room === 'Área de serviço' && /^Lavar /.test(x.name) && due(x, s)); const j = loads.filter(x => x.owner === 'J').length, r = loads.filter(x => x.owner === 'R').length; if (j !== r) return j > r ? 'J' : 'R'; } return (dist(start, s) + (t.id % 2)) % 2 === 0 ? 'J' : 'R'; }
  function entry(t, s) { const k = t.id + '@' + s; return { t, k, day: st().moves?.[k] || s, owner: owner(t, s), done: !!st().done?.[k] }; }
  function occurrences(s) { const out = []; for (const t of st().tasks) { if (t.disabled) continue; if (due(t, s)) { const e = entry(t, s); if (e.day === s) out.push(e); } for (const [k, v] of Object.entries(st().moves || {})) { if (v !== s) continue; const [id, b] = k.split('@'); if (+id === t.id && b !== s && due(t, b)) out.push(entry(t, b)); } } return out; }
  const freq = t => t.kind === 'daily' ? 'Diária' : t.kind === 'alt' ? 'Dia sim, dia não' : t.kind === 'weekly' ? (t.days.length === 1 ? 'Semanal' : t.days.length + 'x por semana') : t.kind === 'fortnight' ? 'Quinzenal' : t.kind === 'manual' ? 'Conforme fabricante' : ({ 1: 'Mensal', 2: 'Bimestral', 3: 'Trimestral', 6: 'Semestral', 12: 'Anual' })[t.period] || 'Periódica';
  function pending(s) { if (s <= start) return []; const latest = new Map(); for (let d = start; d < s; d = addDays(d, 1)) for (const e of occurrences(d)) { if (e.done) latest.delete(e.t.id); else latest.set(e.t.id, e); } return [...latest.values()]; }
  const view = (e, late) => ({ s: 'ninho', id: e.t.id, k: e.k, name: e.t.name, room: e.t.room, mins: e.t.mins, owner: e.owner, sub: e.t.room + ' · ' + e.t.mins + ' min · ' + freq(e.t), morning: e.t.periodOfDay === 'morning', done: e.done, late: late ? e.day : '' });
  return {
    house(d) {
      if (!src.ninho.ok) return { today: [], late: [] };
      const all = occurrences(d), ids = new Set(all.map(e => e.t.id));
      return { today: all.map(e => view(e)), late: d <= today() ? pending(d).filter(e => !ids.has(e.t.id)).map(e => view(e, true)) : [] };
    },
    entries(d) {
      if (!src.ninho.ok) return [];
      return occurrences(d).filter(e => e.owner === 'J').map(e => ({ s: 'ninho', id: e.t.id, k: e.k, name: e.t.name, room: e.t.room, sub: e.t.room + ' · ' + e.t.mins + ' min' + ' · ' + freq(e.t), morning: e.t.periodOfDay === 'morning', done: e.done }));
    },
    catalog() { return (st()?.tasks || []).filter(t => !t.disabled && t.owner !== 'R').map(t => ({ s: 'ninho', id: t.id, room: t.room, name: t.name, sub: t.room + ' · ' + freq(t) + (t.owner === 'A' ? ' · alternada' : '') })); },
    async set(d, e, val) {
      for (let a = 0; a < 4; a++) {
        const r = await sb.from('ninho_state').select('data,version').eq('household_id', src.ninho.home).maybeSingle();
        if (r.error) throw r.error; if (!r.data) throw new Error('Casa do Ninho não encontrada.');
        const data = r.data.data; data.done = data.done || {};
        if (val) data.done[e.k] = today(); else delete data.done[e.k];
        const q = await sb.from('ninho_state').update({ data, version: Number(r.data.version) + 1 }).eq('household_id', src.ninho.home).eq('version', r.data.version).select('data,version');
        if (q.error) throw q.error;
        if (q.data?.length) { src.ninho.data = q.data[0].data; src.ninho.version = q.data[0].version; return; }
      }
      throw new Error('O Ninho mudou ao mesmo tempo. Tente de novo.');
    }
  };
})();
const ADAPTER = { ritual: R, cuidado: C, ninho: N };

async function loadSources() {
  const jobs = [
    (async () => { const r = await sb.from('ritual_state').select('data,updated_at').eq('user_id', user.id).maybeSingle(); if (r.error) throw r.error; if (!r.data) throw new Error('Sem dados no Ritual'); src.ritual.data = r.data.data; })().then(() => { src.ritual.ok = true; src.ritual.err = ''; }, e => { src.ritual.ok = false; src.ritual.err = e.message; }),
    (async () => { const a = []; for (let from = 0; ; from += 1000) { const q = await sb.from('cuidado_records').select('*').eq('user_id', user.id).range(from, from + 999); if (q.error) throw q.error; a.push(...q.data); if (q.data.length < 1000) break; } src.cuidado.records = a; })().then(() => { src.cuidado.ok = true; src.cuidado.err = ''; }, e => { src.cuidado.ok = false; src.cuidado.err = e.message; }),
    (async () => { const h = await sb.from('ninho_households').select('owner_id,member_id'); if (h.error) throw h.error; const row = (h.data || []).find(x => x.member_id === user.id) || (h.data || [])[0]; if (!row) throw new Error('Nenhuma casa no Ninho'); src.ninho.home = row.owner_id; const q = await sb.from('ninho_state').select('data,version').eq('household_id', row.owner_id).maybeSingle(); if (q.error) throw q.error; if (!q.data || !Array.isArray(q.data.data?.tasks)) throw new Error('Casa sem tarefas'); src.ninho.data = q.data.data; src.ninho.version = q.data.version; })().then(() => { src.ninho.ok = true; src.ninho.err = ''; }, e => { src.ninho.ok = false; src.ninho.err = e.message; })
  ];
  await Promise.all(jobs);
  catCache = null;
}

/* ---------- montagem do dia ---------- */
let catCache = null;
function catalogEntry(l) {
  if (!catCache) { catCache = new Map(); for (const x of [...(src.ritual.ok ? R.catalog() : []), ...(src.cuidado.ok ? C.catalog() : []), ...(src.ninho.ok ? N.catalog() : [])]) catCache.set(linkKey(x), x); }
  return catCache.get(linkKey(l));
}
const blocksSorted = (v = ed()) => [...v.blocks].sort((a, b) => a.order - b.order);
const linkKey = l => l.s + ':' + l.id;
function plan(d) {
  const w = wd(d), V = ver(d);
  const sources = [...R.entries(d), ...C.entries(d), ...N.entries(d)];
  const byKey = new Map(sources.map(e => [linkKey(e), e]));
  const linked = new Set(V.items.flatMap(i => i.links.map(linkKey)));
  const checks = state.checks[d] || {};
  const blocks = blocksSorted(V).map(b => ({ b, rows: [], extras: [] }));
  const find = id => blocks.find(x => x.b.id === id) || blocks[blocks.length - 1];
  const due = V.items.filter(i => i.days.includes(w)).sort((a, b) => a.order - b.order);
  for (const i of due) {
    const ent = i.links.map(l => byKey.get(linkKey(l))).filter(Boolean);
    const done = checks[i.id] === true || (ent.length > 0 && ent.every(e => e.done));
    const skip = !done && checks[i.id] && typeof checks[i.id] === 'object' ? checks[i.id] : null;
    const row = { i, ent, done, skip, linksAll: i.links.map(l => catalogEntry(l)).filter(Boolean) };
    const bx = blocks.find(x => x.b.id === i.block); if (!bx) continue;
    if (i.parent) { const p = bx.rows.find(r => r.i.id === i.parent); if (p) { (p.kids = p.kids || []).push(row); continue; } }
    bx.rows.push(row);
  }
  for (const e of sources) {
    if (linked.has(linkKey(e))) continue;
    const sk = checks['x:' + linkKey(e)]; e.skip = !e.done && sk && typeof sk === 'object' ? sk : null;
    let target;
    if (e.s === 'ritual') target = state.placement.ritual[e.group];
    else if (e.s === 'cuidado') target = state.placement.cuidado[e.group] || state.placement.cuidado['Cuidados personalizados'];
    else target = (w === 0 || w === 6) ? (state.placement.ninho[String(w)] || state.placement.ninho.weekday) : e.morning ? state.placement.ninho.morning : state.placement.ninho.weekday;
    if (V.blockOf?.[linkKey(e)]) target = V.blockOf[linkKey(e)]; // movido para outro bloco pelos pontinhos
    if (target) find(target).extras.push(e);
  }
  const pos = V.pos || {};
  for (const x of blocks) {
    x.list = [...x.rows.map(r => ({ k: 'i:' + r.i.id, o: r.i.order, r })), ...x.extras.filter(e => Number.isFinite(pos[linkKey(e)])).map(e => ({ k: linkKey(e), o: pos[linkKey(e)], e }))].sort((a, b) => a.o - b.o);
    const base = Math.max(-1, ...V.items.filter(i => i.block === x.b.id).map(i => i.order), ...x.list.map(z => z.o)) + 1;
    x.tail = x.extras.filter(e => !Number.isFinite(pos[linkKey(e)])).map((e, n) => ({ k: linkKey(e), o: base + n, e }));
    const flat = x.rows.flatMap(r => [r, ...(r.kids || [])]);
    const req = x.extras.filter(e => !e.optional);
    x.total = flat.length + req.length; x.done = flat.filter(r => r.done).length + req.filter(e => e.done).length; x.skipped = flat.filter(r => r.skip).length + req.filter(e => e.skip).length;
  }
  return blocks.filter(x => x.rows.length || x.extras.length);
}
const startMin = win => { const m = String(win || '').match(/(\d{1,2})\s*h\s*(\d{2})?/); return m ? (+m[1]) * 60 + (+(m[2] || 0)) : null; };
function currentBlockId(blocks) {
  if (day !== today()) return null;
  const now = new Date(), mins = now.getHours() * 60 + now.getMinutes();
  let cur = null; for (const x of blocks) { const s = startMin(x.b.window); if (s !== null && s <= mins) cur = x.b.id; }
  return cur || blocks.find(x => x.done < x.total)?.b.id || null;
}

/* ---------- telas ---------- */
// desenhos vetoriais do Cuidado (ficam nítidos em qualquer tamanho)
const CARE_VECTORS = ["<circle cx=\"32\" cy=\"28\" r=\"19\" fill=\"#ffd6bb\"/><path d=\"M13 25Q10 6 32 6Q54 6 51 25L43 16H21Z\" fill=\"#aa826a\"/><path d=\"M22 29q4 5 8 0m5 0q4 5 8 0m-16 9q5 5 10 0\" fill=\"none\"/><circle cx=\"15\" cy=\"41\" r=\"7\" fill=\"#fff\"/><circle cx=\"49\" cy=\"41\" r=\"7\" fill=\"#fff\"/><path d=\"M7 21q-8 12 0 13 8-1 0-13\" fill=\"#add8e5\"/>", "<path d=\"M28 34C10 17 9 7 32 7S54 17 36 34L37 54Q32 63 27 54Z\" fill=\"#d9c5e8\"/><path d=\"M32 28Q12 12 32 13T32 28Z\" fill=\"#f2f5ea\"/>", "<path d=\"M10 20Q14 10 25 16Q35 10 39 20Q44 30 34 51Q30 58 26 40Q22 58 17 51Q7 33 10 20Z\" fill=\"#fffaf3\"/><g transform=\"rotate(20 47 32)\"><rect x=\"43\" y=\"12\" width=\"8\" height=\"46\" rx=\"4\" fill=\"#a7d1b5\"/><rect x=\"33\" y=\"8\" width=\"12\" height=\"20\" rx=\"3\" fill=\"#fff\"/><path d=\"M34 14h10m-10 6h10\" fill=\"none\"/></g>", "<rect x=\"23\" y=\"5\" width=\"18\" height=\"12\" rx=\"3\" fill=\"#99929e\"/><path d=\"M22 16h20l9 9v29q0 5-5 5H18q-5 0-5-5V25Z\" fill=\"#9cd5cf\"/><path d=\"M15 31q17 7 34 0\" fill=\"none\"/><circle cx=\"27\" cy=\"42\" r=\"3\" fill=\"white\"/><circle cx=\"38\" cy=\"48\" r=\"4\" fill=\"white\"/>", "<g transform=\"rotate(38 32 32)\"><rect x=\"29\" y=\"12\" width=\"6\" height=\"40\" rx=\"3\" fill=\"#efd3a5\"/><ellipse cx=\"32\" cy=\"10\" rx=\"7\" ry=\"10\" fill=\"#fffaf3\"/><ellipse cx=\"32\" cy=\"54\" rx=\"7\" ry=\"10\" fill=\"#fffaf3\"/></g>", "<path d=\"M17 29V23Q17 5 32 5T47 23v6Z\" fill=\"#dbc5ed\"/><path d=\"M17 29h30l-3 25q-12 7-24 0Z\" fill=\"#fffaf3\"/><path d=\"M26 46q1-12 14-11-1 13-14 11Z\" fill=\"#a7d1b5\"/>", "<path d=\"M8 48q7-18 21-13l10 4 13-10q7-4 7 3L43 50q-8 5-20 2l-9 8Z\" fill=\"#ffd6bb\"/><ellipse cx=\"32\" cy=\"17\" rx=\"15\" ry=\"5\" fill=\"#e4f4fc\"/><path d=\"M17 17q15 22 30 0\" fill=\"#a9d5e8\"/>", "<rect x=\"5\" y=\"23\" width=\"54\" height=\"24\" rx=\"12\" fill=\"#fffaf3\"/><ellipse cx=\"19\" cy=\"29\" rx=\"14\" ry=\"11\" fill=\"#acd3bf\"/><ellipse cx=\"45\" cy=\"29\" rx=\"14\" ry=\"11\" fill=\"#dbc5ed\"/>", "<path d=\"M9 30h46v21q-23 11-46 0Z\" fill=\"#dbc5ed\"/><ellipse cx=\"32\" cy=\"30\" rx=\"23\" ry=\"9\" fill=\"#fffaf3\"/><path d=\"M13 28q9-17 19-10 8-10 19 10\" fill=\"#efd9bd\"/><g fill=\"#9e795e\"><circle cx=\"24\" cy=\"26\" r=\"1\"/><circle cx=\"39\" cy=\"24\" r=\"1\"/><circle cx=\"33\" cy=\"30\" r=\"1\"/></g>", "<rect x=\"25\" y=\"15\" width=\"14\" height=\"12\" rx=\"3\" fill=\"#fffaf3\"/><path d=\"M31 15V8h16\" fill=\"none\"/><rect x=\"15\" y=\"25\" width=\"34\" height=\"34\" rx=\"8\" fill=\"#f0c979\"/><path d=\"M32 33q-14 17 0 20 14-3 0-20Z\" fill=\"#fff0bc\"/>", "<rect x=\"10\" y=\"8\" width=\"44\" height=\"18\" rx=\"6\" fill=\"#eeb2c0\"/><rect x=\"15\" y=\"13\" width=\"34\" height=\"8\" rx=\"2\" fill=\"#fff\"/><path d=\"M22 26l6 12-2 16q6 11 12 0l-2-16 6-12\" fill=\"#eeb2c0\"/>", "<path d=\"M13 57q-5-6 1-16L25 18q4-5 8-1l-5 14 10-20q5-6 9-1l-9 21 10-15q5-4 8 1L43 43l8-5q8-1 4 6L42 58Z\" fill=\"#ffd6bb\"/><path d=\"M29 18l-3 7m17-14-4 9m13-3-4 8\" stroke=\"#d66b94\" stroke-width=\"5\"/>", "<path d=\"M14 9h22l-1 22q3 8 17 12 10 5 2 13H23Q8 56 8 46Z\" fill=\"#ffd6bb\"/><path d=\"M39 45q2-4 5-1m3 4q3-4 6 0\" stroke=\"#d66b94\" stroke-width=\"5\"/>", "<circle cx=\"32\" cy=\"29\" r=\"19\" fill=\"#ffd6bb\"/><path d=\"M13 25Q10 6 32 6Q54 6 51 25L43 16H21Z\" fill=\"#a7d1b5\"/><path d=\"M22 29q4 5 8 0m5 0q4 5 8 0m-16 10q5 5 10 0\" fill=\"none\"/><circle cx=\"16\" cy=\"40\" r=\"9\" fill=\"#fffaf3\"/><path d=\"M11 49l-4 10\" stroke=\"#ffd6bb\" stroke-width=\"8\"/>", "<rect x=\"5\" y=\"19\" width=\"24\" height=\"19\" rx=\"9\" fill=\"#d0e4f3\"/><rect x=\"35\" y=\"19\" width=\"24\" height=\"19\" rx=\"9\" fill=\"#d0e4f3\"/><path d=\"M29 26h6\" fill=\"none\"/><path d=\"M37 37l14-10 10 16-15 15-17-9Z\" fill=\"#b9d6b2\"/>", "<path d=\"M21 12q10-9 18 5 5 9 0 21l-4 14q-9 12-19 1-7-10-2-22Z\" fill=\"#ffd6bb\"/><circle cx=\"17\" cy=\"10\" r=\"5\" fill=\"#ffd6bb\"/><circle cx=\"26\" cy=\"7\" r=\"5\" fill=\"#ffd6bb\"/><circle cx=\"35\" cy=\"9\" r=\"5\" fill=\"#ffd6bb\"/><path d=\"M46 36l-4 20q3 5 7 0l6-18\" fill=\"#d9c5e8\"/><ellipse cx=\"52\" cy=\"26\" rx=\"8\" ry=\"15\" fill=\"#ddd\"/>"];
const CARE_EXTRA = { floss: '<rect x="12" y="15" width="40" height="38" rx="10" fill="#d9c5e8"/><path d="M12 26h40M24 15V8h18v7" fill="none"/><path d="M39 8q20-10 18 13" fill="none"/><circle cx="32" cy="38" r="8" fill="#fffaf3"/>', brush: '<g transform="rotate(28 32 32)"><rect x="26" y="34" width="12" height="25" rx="6" fill="#d7a9ae"/><rect x="17" y="5" width="30" height="34" rx="10" fill="#c0d7c5"/><path d="M24 12v20m8-22v24m8-22v20" fill="none"/></g>', brow: '<path d="M9 28q16-14 42-5-23-2-39 11Z" fill="#ad8b76"/><path d="M13 41q18-13 36 0-19 12-36 0Z" fill="#fffaf3"/><circle cx="31" cy="41" r="5" fill="#96afba"/>', health: '<path d="M32 54C23 46 7 34 9 21 11 8 25 9 32 19 39 9 53 8 55 21 57 34 41 46 32 54Z" fill="#e6b1b1"/><path d="M21 31h22M32 20v22" fill="none" stroke="#fffaf3" stroke-width="5"/>' };
const ROOM = { 'Banheiro': '🛁', 'Quarto': '🛏️', 'Sala': '🛋️', 'Cozinha': '🍽️', 'Área de serviço': '🧺', 'Varanda': '🪴', 'Casa toda': '🏠' };
const EMOJI_END = /\s*((?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Emoji_Component}|‍|️)+)\s*$/u;
const NUM = /^\s*\d{1,3}\s*[-–—.)]\s*/;
const stripNum = n => String(n).replace(NUM, '');
const splitEmoji = n => { n = stripNum(n); const m = String(n).match(EMOJI_END); return m && /\p{Extended_Pictographic}/u.test(m[1]) ? [n.slice(0, m.index).trim(), m[1]] : [n, '']; };
function art(e) {
  if (!e) return '<span class="th empty"></span>';
  if (e.s === 'ritual') return e.photo ? '<span class="th"><img src="' + esc(e.photo) + '" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.parentNode.textContent=\'✦\'"></span>' : '<span class="th">✦</span>';
  if (e.s === 'cuidado') { const k = e.icon; return '<span class="th care"><svg viewBox="0 0 64 64" fill="none" stroke="#344b40" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + (Number.isInteger(k) && CARE_VECTORS[k] ? CARE_VECTORS[k] : (CARE_EXTRA[k] || CARE_EXTRA.health)) + '</svg></span>'; }
  if (e.s === 'ninho') return '<span class="th emo">' + (ROOM[e.room] || '🏠') + '</span>';
  if (e.s === 'emoji') return '<span class="th emo">' + esc(e.emoji) + '</span>';
  return '<span class="th empty"></span>';
}
const bar2 = (d, x, t, cls) => '<div class="bar' + (cls ? ' ' + cls : '') + '"><i style="width:' + (t ? 100 * d / t : 0) + '%"></i><i class="x" style="width:' + (t ? 100 * x / t : 0) + '%"></i></div>';
function itemPic(i, ent = []) {
  const m = i.img || {}, emoji = m.emoji || splitEmoji(i.name)[1];
  if (m.t === 'photo' && m.src) return '<span class="th own"><img src="' + esc(m.src) + '" alt=""></span>';
  if (m.t === 'emoji' && emoji) return art({ s: 'emoji', emoji });
  const all = [...ent, ...i.links.map(catalogEntry).filter(Boolean)];
  const lead = all.find(e => e.s === 'ritual' && e.photo) || all.find(e => e.s === 'cuidado') || all[0];
  return lead ? art(lead) : art(emoji ? { s: 'emoji', emoji } : null);
}
const chip = (s, t) => '<span class="src ' + s + '">' + esc(t) + '</span>';
let open = {};
function rowHtml(r, kid, num) {
  const [title, emoji] = splitEmoji(r.i.name);
  // imagem: a do item vinculado (foto do Ritual, ilustração do Cuidado, cômodo do Ninho); se não houver, o emoji do Todoist
  const pic = '<span class="picbtn" data-editpic="' + esc(r.i.id) + '" title="Trocar imagem">' + itemPic(r.i, r.ent) + '</span>';
  const desc = r.ent.length
    ? r.ent.map(e => '<small>' + chip(e.s, SRC[e.s] + (e.done ? ' ✓' : '')) + esc(e.name) + (e.sub ? ' · ' + esc(e.sub) : '') + '</small>').join('')
    : '<small>' + chip('rotina', 'Rotina') + esc(daysLabel(r.i.days)) + (r.i.note ? ' · ' + esc(r.i.note) : '') + '</small>';
  const k = (r.kids || []).map((x, n) => rowHtml(x, true, num ? num + '.' + (n + 1) : '')).join('');
  return line('item' + SEP + r.i.id, r.done, r.skip, pic, title, (r.ent.length && r.i.note ? '<small>' + esc(r.i.note) + '</small>' : '') + desc, kid ? 'kid' : '', '', num);
}
const SEP = '\u001f'; // separador das chaves (ids do Cuidado têm “|”)
const REASONS = { esqueci: 'Esqueci', acabou: 'Produto acabou', tempo: 'Sem tempo', naoprecisou: 'Não precisou', outro: 'Outro motivo' };
const skipText = x => '✗ ' + esc(REASONS[x.r] || 'Não feito') + (x.n ? ' · ' + esc(x.n) : '') + (x.et === 'added' ? ' · na lista do Etiqueta' : x.et === 'already' ? ' · já estava na lista do Etiqueta' : '');
// uma linha da lista: ✓ à esquerda (feito), ✗ à direita (não fiz, com o motivo)
function line(key, done, skip, pic, title, body, cls, tail, num) {
  return '<div class="it' + (cls ? ' ' + cls : '') + (done ? ' done' : '') + (skip ? ' skip' : '') + '">' +
    '<button type="button" class="ck" data-ck="' + esc(key) + '" aria-label="' + (done ? 'Desfazer' : 'Feito') + '" aria-pressed="' + !!done + '">' + (done ? '✓' : '') + '</button>' + pic +
    '<span class="nm" data-ck="' + esc(key) + '"><b>' + (num ? '<span class="num">' + num + '</span>' : '') + esc(title) + '</b>' + body + (skip ? '<small class="why">' + skipText(skip) + '</small>' : '') + '</span>' + (tail || '') +
    '<button type="button" class="xb" data-xb="' + esc(key) + '" aria-label="Não fiz" aria-pressed="' + !!skip + '">✗</button></div>';
}
function extraHtml(e, num) {
  return line('src' + SEP + e.s + SEP + e.id, e.done, e.skip, art(e), e.name, '<small>' + chip(e.s, SRC[e.s]) + (e.optional ? 'Opcional · ' : '') + esc(e.sub) + '</small>', 'extra', '', num);
}
function viewToday() {
  const blocks = plan(day), cur = currentBlockId(blocks);
  const total = blocks.reduce((n, x) => n + x.total, 0), done = blocks.reduce((n, x) => n + x.done, 0), skipped = blocks.reduce((n, x) => n + x.skipped, 0);
  const warn = ['ritual', 'cuidado', 'ninho'].filter(s => !src[s].ok).map(s => SRC[s] + ': ' + esc(src[s].err || 'não carregou')).join(' · ');
  let h = '<div class="hero"><div class="daynav"><button data-a="prev" aria-label="Dia anterior">‹</button><div><b>' + esc(longDate(day)) + '</b><small>' + (day === today() ? 'Hoje' : '<button class="today" data-a="today">Voltar para hoje</button>') + '</small></div><button data-a="next" aria-label="Próximo dia">›</button></div>' +
    '<div class="big">' + done + ' de ' + total + '</div>' + bar2(done, skipped, total) + '<div class="stats"><span>✓ <b>' + done + '</b> feitos</span><span>✗ <b>' + skipped + '</b> não feitos</span><span><b>' + (total - done - skipped) + '</b> sem registro</span></div>' + (warn ? '<p class="warn">Não consegui ler: ' + warn + '</p>' : '') + '</div>';
  if (!blocks.length) h += '<p class="empty">Nada planejado para este dia.</p>'; else h += '<small class="hint">Segure os seis pontinhos e arraste para mudar a ordem ou levar para outro bloco.</small>';
  for (const x of blocks) {
    const isOpen = open[day + x.b.id] ?? (x.b.id === cur || (cur === null && x.done < x.total));
    h += '<details class="block' + (x.b.id === cur ? ' now' : '') + (x.total && x.done === x.total ? ' full' : x.total && x.done + x.skipped === x.total ? ' reg' : '') + '" data-block="' + esc(x.b.id) + '"' + (isOpen ? ' open' : '') + '><summary><span class="bt">' + esc(x.b.name) + (x.b.id === cur ? ' <em>agora</em>' : '') + '<small>' + esc(x.b.window) + '</small></span><span class="cnt">' + x.done + '/' + x.total + (x.skipped ? ' <s>✗' + x.skipped + '</s>' : '') + '</span></summary>' + bar2(x.done, x.skipped, x.total, 'thin') +
      '<div class="sortlist" data-block="' + esc(x.b.id) + '">' + x.list.map((z, n) => srow(z.k, z.r ? rowHtml(z.r, false, n + 1) : extraHtml(z.e, n + 1))).join('') +
      (x.tail.length ? '<div class="sub">Também hoje, dos seus apps</div>' + x.tail.map((z, n) => srow(z.k, extraHtml(z.e, x.list.length + n + 1))).join('') : '') + '</div></details>';
  }
  return h;
}
function moveTo(key, to) {
  const vid = ver(day).id;
  change(s => {
    const v = vOf(s, vid); if (!v || !v.blocks.some(b => b.id === to)) return;
    if (key.startsWith('i:')) { const id = key.slice(2), it = v.items.find(i => i.id === id); if (!it) return; it.block = to; it.parent = null; v.items.filter(k => k.parent === id).forEach(k => { k.block = to; }); }
    else { v.blockOf = v.blockOf || {}; v.blockOf[key] = to; }
  });
  const b = ver(day).blocks.find(x => x.id === to); status('Movido para ' + esc(b?.name || 'outro bloco'));
}
function reorderHouse(keys) {
  const hp = state.housePos || {}, base = new Map(N.catalog().map((t, n) => [t.id, 1000 + n]));
  const ids = keys.map(k => Number(k.slice(2))), cur = ids.map(id => Number.isFinite(hp[id]) ? hp[id] : (base.get(id) ?? 9999)).sort((a, b) => a - b);
  const val = {}; ids.forEach((id, n) => { val[id] = cur[n] + n * 1e-4; });
  change(st => { st.housePos = st.housePos || {}; Object.assign(st.housePos, val); });
}
function reorder(blockId, keys) {
  if (blockId === 'casa') return reorderHouse(keys);
  const x = plan(day).find(b => b.b.id === blockId); if (!x) return;
  const rows = [...x.list, ...x.tail], slots = rows.map(z => z.o).sort((a, b) => a - b);
  const known = new Set(rows.map(z => z.k)); keys = keys.filter(k => known.has(k)); if (keys.length !== rows.length) return;
  const val = {}; keys.forEach((k, n) => { val[k] = slots[n] + n * 1e-4; });
  const vid = ver(day).id;
  change(s => { const v = vOf(s, vid); if (!v) return; v.pos = v.pos || {}; for (const [k, o] of Object.entries(val)) { if (k.startsWith('i:')) { const it = v.items.find(i => i.id === k.slice(2)); if (it) it.order = o; } else v.pos[k] = o; } });
}
const HANDLE = '<button type="button" class="handle" aria-label="Arrastar para mudar a ordem"><svg viewBox="0 0 10 16" width="10" height="16"><g fill="currentColor"><circle cx="2" cy="2" r="1.6"/><circle cx="8" cy="2" r="1.6"/><circle cx="2" cy="8" r="1.6"/><circle cx="8" cy="8" r="1.6"/><circle cx="2" cy="14" r="1.6"/><circle cx="8" cy="14" r="1.6"/></g></svg></button>';
const srow = (k, inner) => '<div class="srow" data-key="' + esc(k) + '">' + HANDLE + '<div class="scol">' + inner + '</div></div>';
function viewRoutine() {
  const E = ed(), live = ver(today()), vs = state.versions, idx = vs.indexOf(E), nextV = vs[idx + 1];
  const vname = v => (v.name ? v.name + ' · ' : '') + (v === vs[0] ? 'desde o início' : 'a partir de ' + fmtDay(v.from));
  let h = '<section class="card versions"><div class="row"><h3 class="grow">Versões da rotina</h3><button class="primary" data-a="newversion">+ Nova rotina</button></div>' +
    vs.map(v => '<button class="vline' + (v === E ? ' on' : '') + '" data-a="pickversion" data-id="' + esc(v.id) + '"><span>' + esc(vname(v)) + '<small>' + v.items.length + ' itens' + (v === live ? ' · em uso hoje' : v.from > today() ? ' · começa no futuro' : ' · encerrada') + '</small></span>' + (v === E ? '<b>editando</b>' : '<span>›</span>') + '</button>').join('') +
    '<p class="muted">Editando: <b>' + esc(vname(E)) + '</b>' + (nextV ? ', até ' + fmtDay(addDays(nextV.from, -1)) : '') + '. Mudanças aqui valem para todos os dias desta versão. Para mudar só daqui para frente, crie uma nova rotina a partir de uma data.</p>' +
    '<div class="row"><button data-a="editversion">Renomear / mudar data</button></div></section>';
  h += '<div class="row"><h2 class="grow">Blocos e itens</h2><button data-a="newblock">+ Bloco</button></div><p class="muted">Toque num item para mudar nome, dias, ordem ou vínculo com Ritual, Cuidado e Ninho.</p>';
  for (const b of blocksSorted(E)) {
    const items = E.items.filter(i => i.block === b.id).sort((a, c) => a.order - c.order);
    const tops = items.filter(i => !i.parent);
    h += '<section class="card"><div class="row"><h3 class="grow">' + esc(b.name) + '<small>' + esc(b.window) + ' · ' + items.length + ' itens</small></h3><button data-a="editblock" data-id="' + esc(b.id) + '">Editar</button><button data-a="newitem" data-id="' + esc(b.id) + '">+ Item</button></div>' +
      (tops.map(i => [i, ...items.filter(k => k.parent === i.id)]).flat().map(i => '<button class="line' + (i.parent ? ' kid' : '') + '" data-a="edititem" data-id="' + esc(i.id) + '">' + itemPic(i) + '<span>' + esc(splitEmoji(i.name)[0]) + '<small>' + esc(daysLabel(i.days)) + (i.links.length ? ' · ' + i.links.map(l => SRC[l.s]).join(', ') : '') + '</small></span><span>›</span></button>').join('') || '<p class="muted">Bloco vazio. Itens do Ritual, Cuidado e Ninho podem aparecer aqui conforme o dia.</p>') + '</section>';
  }
  h += '<section class="card"><h3>Atualizar a partir do Todoist</h3><p class="muted">No Todoist, abra o subprojeto (ex.: “Acordar 🌞”) → ⋯ → Exportar como CSV. Depois escolha o bloco e o arquivo aqui. A ordem e os dias são substituídos; vínculos de itens com o mesmo nome são mantidos.</p><label>Bloco<select id="csvblock">' + blocksSorted().map(b => '<option value="' + esc(b.id) + '">' + esc(b.name) + '</option>').join('') + '<option value="__new">Novo bloco (nome do arquivo)</option></select></label><input type="file" id="csvfile" accept=".csv,text/csv"><small id="csvmsg"></small></section>';
  h += '<section class="card"><h3>Backup</h3><div class="row"><button data-a="export">Exportar backup</button><button data-a="import">Importar backup</button><input type="file" id="importfile" accept="application/json,.json" hidden></div></section>';
  return h;
}
let houseWho = 'J';
const NAMES = { J: 'Jadi', R: 'Renan' };
function houseRow(e, num) {
  const sk = state.checks[day]?.['x:ninho:' + e.k], skip = !e.done && sk && typeof sk === 'object' ? sk : null;
  return line('house' + SEP + e.k, e.done, skip, art(e), e.name, '<small>' + chip('ninho', 'Ninho') + esc(e.sub) + (e.late ? ' · <span class="late">desde ' + esc(short(e.late)) + '</span>' : '') + '</small>', '', houseWho === 'all' ? '<span class="who ' + e.owner + '">' + esc(NAMES[e.owner] || e.owner) + '</span>' : '', num);
}
function viewHouse() {
  if (!src.ninho.ok) return '<h2>Casa</h2><p class="warn">Não consegui ler o Ninho: ' + esc(src.ninho.err || 'sem conexão') + '</p><p><button data-a="reload">Tentar de novo</button></p>';
  const { today: all, late } = N.house(day), mine = e => houseWho === 'all' || e.owner === houseWho;
  const vis = all.filter(mine), lateVis = late.filter(mine), open = vis.filter(e => !e.done), done = vis.filter(e => e.done);
  const mins = o => all.filter(e => e.owner === o && !e.done).reduce((n, e) => n + (e.mins || 0), 0);
  let h = '<div class="hero"><div class="daynav"><button data-a="prev" aria-label="Dia anterior">‹</button><div><b>' + esc(longDate(day)) + '</b><small>' + (day === today() ? 'Casa · hoje' : '<button class="today" data-a="today">Voltar para hoje</button>') + '</small></div><button data-a="next" aria-label="Próximo dia">›</button></div>' +
    '<div class="big">' + done.length + ' de ' + vis.length + '</div>' + bar2(done.length, vis.filter(e => !e.done && state.checks[day]?.['x:ninho:' + e.k]).length, vis.length) +
    '<div class="stats"><span>Jadi · <b>' + mins('J') + ' min</b> pendentes</span><span>Renan · <b>' + mins('R') + ' min</b> pendentes</span></div></div>' +
    '<div class="chips">' + [['J', 'Minhas'], ['R', 'Renan'], ['all', 'Todas']].map(([k, t]) => '<button data-a="who" data-id="' + k + '" class="' + (houseWho === k ? 'on' : '') + '">' + t + '</button>').join('') + '<a class="grow right" href="' + SRC_URL.ninho + '" target="_blank" rel="noopener">Abrir o Ninho</a></div>';
  // ordem própria da Casa (pontinhos); sem ordem salva, segue a ordem do Ninho
  const hp = state.housePos || {}, base = new Map(N.catalog().map((t, n) => [t.id, 1000 + n]));
  const key = e => Number.isFinite(hp[e.id]) ? hp[e.id] : (base.get(e.id) ?? 9999);
  const section = (title, list, cls) => list.length ? '<section class="card list' + (cls ? ' ' + cls : '') + '"><h3>' + title + ' <small>' + list.length + '</small></h3><div class="sortlist" data-block="casa">' + [...list].sort((a, b) => key(a) - key(b)).map((e, n) => srow('n:' + e.id, houseRow(e, n + 1))).join('') + '</div></section>' : '';
  h += '<small class="hint">Segure os seis pontinhos e arraste para mudar a ordem.</small>';
  const morning = open.filter(e => e.morning), rest = open.filter(e => !e.morning);
  h += section('☀ Manhã', morning) + section('Pendências anteriores', lateVis, 'late');
  const rooms = [...new Set(rest.map(e => e.room))];
  h += rooms.map(r => section((ROOM[r] || '🏠') + ' ' + esc(r), rest.filter(e => e.room === r))).join('');
  if (!open.length && !lateVis.length) h += '<p class="empty">Nada pendente na casa neste dia.</p>';
  h += section('Concluídas', done, 'donesec');
  return h;
}
function viewSources() {
  const blockOpts = (v, none) => '<option value="">' + (none || 'Não mostrar') + '</option>' + blocksSorted(ver(today())).map(b => '<option value="' + esc(b.id) + '"' + (b.id === v ? ' selected' : '') + '>' + esc(b.name) + '</option>').join('');
  const sel = (s, k, label, none) => '<label>' + esc(label) + '<select data-place="' + s + '" data-key="' + esc(k) + '">' + blockOpts(state.placement[s][k], none) + '</select></label>';
  const card = (s, desc, body) => '<section class="card"><div class="row"><h3 class="grow">' + SRC[s] + '</h3>' + (src[s].ok ? '<span class="ok">Conectado</span>' : '<span class="bad">' + esc(src[s].err || 'Sem conexão') + '</span>') + '</div><p class="muted">' + desc + '</p>' + body + '<p><a href="' + SRC_URL[s] + '" target="_blank" rel="noopener">Abrir o ' + SRC[s] + '</a></p></section>';
  const cuidadoGroups = ['Ao acordar', 'Após o café da manhã', 'Manhã · Banho', 'Manhã · Fora do banho', 'Após o almoço', 'Antes do banho noturno', 'Noite · Banho', 'Noite · Fora do banho', 'Cuidados semanais', 'Cuidados periódicos', 'Cuidados personalizados'];
  return '<h2>De onde vêm as informações</h2><p class="muted">O Sequência lê as etapas do Ritual, os cuidados do Cuidado e as suas tarefas da casa no Ninho. Ao marcar aqui, a marcação também vai para o app de origem. O que já está vinculado a um item da rotina aparece junto dele; o resto entra no bloco escolhido abaixo.</p>' +
    card('ritual', 'Etapas de pele, corpo e cabelo, com produto e foto.', sel('ritual', 'Pré-academia', 'Pré-academia') + sel('ritual', 'Manhã', 'Pós-academia') + sel('ritual', 'Noite', 'Noite')) +
    card('cuidado', 'Higiene, lentes, rodízio de esfoliação e depilação, cuidados semanais e periódicos.', cuidadoGroups.map(g => sel('cuidado', g, g)).join('')) +
    card('ninho', 'As tarefas da casa ficam na aba Casa. Itens da rotina vinculados ao Ninho (como lavar a louça) continuam no Hoje. Se quiser, suas tarefas do Ninho também podem aparecer num bloco do Hoje:', sel('ninho', 'morning', 'Tarefas da manhã (☀)', 'Só na aba Casa') + sel('ninho', 'weekday', 'Demais tarefas, seg. a sex.', 'Só na aba Casa') + sel('ninho', '6', 'Sábado', 'Só na aba Casa') + sel('ninho', '0', 'Domingo', 'Só na aba Casa')) +
    '<p><button data-a="reload">Recarregar dados dos apps</button></p>';
}
function viewHistory() {
  let h = '<h2>Últimos 21 dias</h2><p class="muted">Verde é o que foi feito; cinza é o que você registrou como não feito. “reg.” é quanto da rotina do dia ganhou um registro, ✓ ou ✗.</p>';
  const why = {}; for (let k = 0; k < 30; k++) { const c = state.checks[addDays(today(), -k)] || {}; for (const v of Object.values(c)) if (v && typeof v === 'object' && v.r) why[v.r] = (why[v.r] || 0) + 1; }
  if (Object.keys(why).length) h += '<section class="card"><h3>Por que não fiz · últimos 30 dias</h3>' + Object.entries(why).sort((a, b) => b[1] - a[1]).map(([r, n]) => '<div class="whyrow"><span>' + esc(REASONS[r] || r) + '</span><b>' + n + '</b></div>').join('') + '</section>';
  h += '<section class="card">';
  for (let k = 0; k < 21; k++) {
    const d = addDays(today(), -k), bl = plan(d), t = bl.reduce((n, x) => n + x.total, 0), dn = bl.reduce((n, x) => n + x.done, 0), sk = bl.reduce((n, x) => n + x.skipped, 0), p = t ? Math.round(100 * dn / t) : 0, rg = t ? Math.round(100 * (dn + sk) / t) : 0;
    h += '<button class="hist" data-a="goto" data-id="' + d + '"><span>' + esc(short(d)) + '</span>' + bar2(dn, sk, t) + '<b>' + p + '%<small>' + rg + '% reg.</small></b></button>';
  }
  return h + '</section>';
}
/* resumo do dia para o Mirante (rotina do Hoje e minhas tarefas da Casa) */
const sumSent = {}; let sumTimer = null;
function daySummary(d) {
  const bl = plan(d), t = bl.reduce((n, x) => n + x.total, 0), dn = bl.reduce((n, x) => n + x.done, 0), sk = bl.reduce((n, x) => n + x.skipped, 0);
  let house = null;
  if (src.ninho.ok) { const mine = N.house(d).today.filter(e => e.owner === 'J'); house = { total: mine.length, done: mine.filter(e => e.done).length, skip: mine.filter(e => !e.done && state.checks[d]?.['x:ninho:' + e.k]).length }; }
  return { today: { total: t, done: dn, skip: sk }, house, sources: { ritual: src.ritual.ok, cuidado: src.cuidado.ok, ninho: src.ninho.ok } };
}
async function saveSummary(force) {
  if (!user || !state) throw Error('Entre na sua conta');
  if (!(src.ritual.ok || src.cuidado.ok || src.ninho.ok)) throw Error('Os apps (Ritual, Cuidado, Ninho) ainda não carregaram');
  for (const d of [...new Set([today(), day])]) {
    if (d > today()) continue;
    const data = daySummary(d), key = JSON.stringify(data);
    if (!force && sumSent[d] === key) continue;
    const q = await sb.from('sequencia_daily').upsert({ user_id: user.id, day: d, data, updated_at: new Date().toISOString() });
    if (q.error) throw Error(q.error.message);
    sumSent[d] = key;
  }
}
function queueSummary() {
  clearTimeout(sumTimer);
  sumTimer = setTimeout(() => { saveSummary(false).catch(() => {}); }, 1500);
}
$('savesum').onclick = async () => {
  const b = $('savesum'); if (b.disabled) return;
  b.disabled = true; b.textContent = 'Salvando…';
  try { await saveSummary(true); b.textContent = 'Salvo ✓'; }
  catch (err) { b.textContent = 'Salvar'; alert('Não consegui salvar o resumo: ' + err.message); return void (b.disabled = false); }
  setTimeout(() => { b.textContent = 'Salvar'; b.disabled = false; }, 2000);
};
function render() {
  if (!user || !state || drag) return;
  queueSummary();
  $('nav').innerHTML = ['Hoje', 'Casa', 'Rotina', 'Apps', 'Histórico'].map(t => '<button data-tab="' + t + '" class="' + (tab === t ? 'on' : '') + '">' + t + '</button>').join('');
  const keep = window.scrollY, el = $('content');
  el.innerHTML = tab === 'Hoje' ? viewToday() : tab === 'Casa' ? viewHouse() : tab === 'Rotina' ? viewRoutine() : tab === 'Apps' ? viewSources() : viewHistory();
  window.scrollTo(0, keep);
}

/* ---------- marcar ---------- */
let busy = 0;
async function writeSource(e, val) {
  const a = ADAPTER[e.s];
  e.done = val;
  try { await a.set(day, e, val); }
  catch (err) { alert('Não consegui marcar no ' + SRC[e.s] + ': ' + err.message); await loadSources(); }
}
async function toggleItem(id, val) {
  const d = day, it = ver(d).items.find(i => i.id === id); if (!it) return;
  const ent = plan(d).flatMap(x => x.rows.flatMap(r => [r, ...(r.kids || [])])).find(r => r.i.id === id)?.ent || [];
  setMark(d, id, val ? true : undefined);
  busy++; status('Marcando nos apps…');
  for (const e of ent) if (e.done !== val) await writeSource(e, val);
  busy--; render(); if (!busy && !saving) status('Salvo');
}
const setMark = (d, key, v) => change(s => { s.checks[d] = s.checks[d] || {}; if (v === undefined) delete s.checks[d][key]; else s.checks[d][key] = v; if (!Object.keys(s.checks[d]).length) delete s.checks[d]; });
const findRow = id => plan(day).flatMap(x => x.rows.flatMap(r => [r, ...(r.kids || [])])).find(r => r.i.id === id);
const findExtra = (s, sid) => plan(day).flatMap(x => x.extras).find(x => x.s === s && String(x.id) === sid);
const findHouse = k => { const h = N.house(day); return [...h.today, ...h.late].find(x => x.k === k); };
const markKey = (kind, a, b) => kind === 'item' ? a : kind === 'src' ? 'x:' + a + ':' + b : 'x:ninho:' + a;
async function tapDone(key) {
  const [kind, a, b] = key.split(SEP);
  if (kind === 'item') { const r = findRow(a); if (r) await toggleItem(a, !r.done); }
  else if (kind === 'src') { const e = findExtra(a, b); if (!e) return; if (!e.done) setMark(day, markKey(kind, a, b), undefined); await toggleExtra(a, b, !e.done); }
  else if (kind === 'house') { const e = findHouse(a); if (!e) return; if (!e.done) setMark(day, markKey(kind, a), undefined); busy++; status('Marcando no Ninho…'); await writeSource(e, !e.done); busy--; render(); status('Salvo no Ninho'); }
}
async function saveSkip(key, rec) {
  const [kind, a, b] = key.split(SEP), d = day;
  const e = kind === 'src' ? findExtra(a, b) : kind === 'house' ? findHouse(a) : null, r = kind === 'item' ? findRow(a) : null;
  if (!e && !r) return;
  setMark(d, markKey(kind, a, b), rec);
  if (!rec) return;
  busy++;
  if (r) { for (const x of r.ent) if (x.done) await writeSource(x, false); } else if (e.done) await writeSource(e, false);
  busy--; render();
}
let etiq = null;
async function loadEtiqueta() { if (etiq) return etiq; const q = await sb.from('etiqueta_state').select('data').eq('user_id', user.id).maybeSingle(); if (q.error) throw q.error; etiq = (q.data?.data?.products || []).filter(p => p && p.id && p.name); return etiq; }
async function skipDialog(key) {
  const [kind, a, b] = key.split(SEP), mk = markKey(kind, a, b), d = day;
  let name = '', guess = '';
  if (kind === 'item') { const r = findRow(a); if (!r) return; name = splitEmoji(r.i.name)[0]; guess = (r.ent.find(e => e.etq) || r.linksAll.find(e => e.etq))?.etq || ''; }
  else if (kind === 'src') { const e = findExtra(a, b); if (!e) return; name = e.name; guess = e.etq || ''; }
  else { const e = findHouse(a); if (!e) return; name = e.name; }
  const c0 = state.checks[d]?.[mk], cur = c0 && typeof c0 === 'object' ? c0 : null, r0 = cur?.r || '';
  dialog('Não fiz', '<p class="muted"><b>' + esc(name) + '</b> · ' + esc(longDate(d)) + '</p><fieldset class="reasons"><legend>Por quê?</legend>' +
    Object.entries(REASONS).map(([k, t]) => '<label class="rs"><input type="radio" name="r" value="' + k + '"' + (r0 === k ? ' checked' : '') + ' required><span>' + t + '</span></label>').join('') + '</fieldset>' +
    '<div id="etqbox" hidden><label>Produto no Etiqueta<select name="et" id="etsel"><option value="">Carregando…</option></select></label><label class="inline"><input type="checkbox" name="addlist" checked> Pôr na lista de compras do Etiqueta</label></div>' +
    '<label>Observação (opcional)<input name="n" maxlength="200" value="' + esc(cur?.n || '') + '" placeholder="ex.: acabou ontem; comprar o de 300 ml"></label>' +
    (cur ? '<p><button type="button" id="unskip">Apagar este registro</button></p>' : ''),
    f => {
      const r = String(f.get('r') || ''); if (!REASONS[r]) throw new Error('Escolha um motivo.');
      const rec = { x: 1, r, n: String(f.get('n') || '').trim(), at: new Date().toISOString() };
      const et = r === 'acabou' ? String(f.get('et') || '') : '';
      if (et) { rec.p = et; if (cur?.p === et && cur.et) rec.et = cur.et; }
      saveSkip(key, rec);
      if (et && f.get('addlist') && !rec.et) sb.rpc('compasso_repor', { p_product_id: et, p_note: 'Acabou: ' + name + ' (' + fmtDay(d) + ') — registrado no Sequência' }).then(({ data, error }) => {
        if (error) { status('Não consegui pôr no Etiqueta: ' + esc(error.message)); return; }
        setMark(d, mk, { ...rec, et: data });
        status(data === 'already' ? 'Já estava na lista do Etiqueta' : 'Adicionado à lista de compras do Etiqueta');
      });
    });
  if (cur) $('unskip').onclick = () => { saveSkip(key, undefined); modal.close(); };
  const box = $('etqbox'); let filled = false;
  async function fill() {
    if (filled) return; filled = true;
    try { const list = await loadEtiqueta(), sel = cur?.p || guess; $('etsel').innerHTML = '<option value="">— não registrar no Etiqueta —</option>' + [...list].sort((x, y) => x.name.localeCompare(y.name, 'pt-BR')).map(p => '<option value="' + esc(p.id) + '"' + (p.id === sel ? ' selected' : '') + '>' + esc(p.name + (p.brand ? ' · ' + p.brand : '')) + '</option>').join(''); }
    catch (e) { $('etsel').innerHTML = '<option value="">Não consegui abrir o Etiqueta</option>'; }
  }
  const sync = () => { box.hidden = modal.querySelector('input[name=r]:checked')?.value !== 'acabou'; if (!box.hidden) fill(); };
  modal.querySelectorAll('input[name=r]').forEach(x => x.onchange = sync); sync();
}
async function toggleExtra(s, sid, val) {
  const e = findExtra(s, sid); if (!e) return;
  busy++; status('Marcando no ' + SRC[s] + '…'); render();
  await writeSource(e, val);
  busy--; render(); status(val ? 'Marcado no ' + SRC[s] : 'Desmarcado no ' + SRC[s]);
}

/* ---------- diálogos ---------- */
const modal = $('modal');
function dialog(title, body, onSave, onDelete) {
  modal.innerHTML = '<form id="dlg" method="dialog"><h2>' + esc(title) + '</h2>' + body + '<p class="err" id="dlgerr"></p><div class="row end">' + (onDelete ? '<button type="button" id="dlgdel" class="danger">Excluir</button><span class="grow"></span>' : '') + '<button type="button" id="dlgcancel">Cancelar</button><button class="primary">Salvar</button></div></form>';
  $('dlgcancel').onclick = () => modal.close();
  if (onDelete) $('dlgdel').onclick = () => { if (confirm('Excluir?')) { onDelete(); modal.close(); } };
  $('dlg').onsubmit = e => { e.preventDefault(); try { onSave(new FormData(e.target)); modal.close(); } catch (err) { $('dlgerr').textContent = err.message; } };
  modal.showModal();
}
const daysField = sel => '<fieldset class="days"><legend>Dias</legend>' + WEEK_ORDER.map(d => '<label><input type="checkbox" name="day" value="' + d + '"' + (sel.includes(d) ? ' checked' : '') + '>' + WD[d] + '</label>').join('') + '<span class="quick"><button type="button" data-q="0,1,2,3,4,5,6">Todo dia</button><button type="button" data-q="1,2,3,4,5">Dias úteis</button></span></fieldset>';
function linkPicker(links) {
  const has = l => links.some(x => x.s === l.s && String(x.id) === String(l.id));
  const all = [...(src.ritual.ok ? R.catalog() : []), ...(src.cuidado.ok ? C.catalog() : []), ...(src.ninho.ok ? N.catalog() : [])];
  // vínculos de itens que sumiram do app de origem continuam salvos e visíveis
  for (const l of links) if (!all.some(x => x.s === l.s && String(x.id) === String(l.id))) all.push({ s: l.s, id: l.id, name: String(l.id), sub: 'não encontrado no ' + SRC[l.s] });
  return '<fieldset><legend>Vínculos com seus apps</legend><input id="linkfilter" placeholder="Buscar (ex.: protetor, lentes, louça)"><div class="picker">' + ['ritual', 'cuidado', 'ninho'].map(s => '<div class="pg"><b>' + SRC[s] + '</b>' + all.filter(x => x.s === s).map(x => '<label class="pk' + (has(x) ? ' sel' : '') + '"><input type="checkbox" name="link" value="' + esc(x.s + '\u0001' + x.id) + '"' + (has(x) ? ' checked' : '') + '>' + art(x) + '<span>' + esc(x.name) + '<small>' + esc(x.sub) + '</small></span></label>').join('') + '</div>').join('') + '</div></fieldset>';
}
// reduz a foto para caber leve no banco (lado maior 240 px)
function shrink(file) {
  return new Promise((ok, no) => {
    const url = URL.createObjectURL(file), im = new Image();
    im.onload = () => { const k = Math.min(1, 240 / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(url); ok(c.toDataURL('image/jpeg', 0.82)); };
    im.onerror = () => { URL.revokeObjectURL(url); no(new Error('Não consegui abrir essa imagem.')); };
    im.src = url;
  });
}
function picField(it) {
  const m = it.img || {}, t = m.t || 'auto', emoji = m.emoji || splitEmoji(it.name)[1] || '';
  const hasLink = it.links.length > 0;
  return '<fieldset class="picfield"><legend>Imagem</legend><div class="picrow"><span id="picprev">' + itemPic(it) + '</span><div class="picopts">' +
    '<label class="inline"><input type="radio" name="pict" value="auto"' + (t === 'auto' ? ' checked' : '') + '> ' + (hasLink ? 'Do app vinculado' : 'Emoji do nome') + '</label>' +
    '<label class="inline"><input type="radio" name="pict" value="emoji"' + (t === 'emoji' ? ' checked' : '') + '> Emoji <input name="emoji" id="emojiin" maxlength="16" value="' + esc(emoji) + '" class="emoji-in" aria-label="Emoji"></label>' +
    '<label class="inline"><input type="radio" name="pict" value="photo"' + (t === 'photo' ? ' checked' : '') + '> Foto minha</label>' +
    '<div class="row"><label class="filebtn">Escolher foto<input type="file" id="picfile" accept="image/*" hidden></label><small id="picmsg"></small></div></div></div><input type="hidden" name="picsrc" id="picsrc" value="' + esc(m.src || '') + '"></fieldset>';
}
function itemDialog(it, blockId, vidIn) {
  const V = (vidIn && state.versions.find(v => v.id === vidIn)) || ed(), vid = V.id;
  const isNew = !it; it = it || { id: uid(), block: blockId, name: '', note: '', days: [0, 1, 2, 3, 4, 5, 6], order: Math.max(-1, ...V.items.filter(i => i.block === blockId).map(i => i.order)) + 1, parent: null, links: [] };
  const tops = V.items.filter(i => i.block === it.block && !i.parent && i.id !== it.id).sort((a, b) => a.order - b.order);
  dialog(isNew ? 'Novo item' : 'Editar item',
    picField(it) + '<label>Nome<input name="name" required maxlength="160" value="' + esc(it.name) + '"></label><label>Observação<input name="note" maxlength="300" value="' + esc(it.note) + '"></label>' +
    '<label>Bloco<select name="block">' + blocksSorted().map(b => '<option value="' + esc(b.id) + '"' + (b.id === it.block ? ' selected' : '') + '>' + esc(b.name) + '</option>').join('') + '</select></label>' +
    '<label>Dentro de<select name="parent"><option value="">— item principal —</option>' + tops.map(i => '<option value="' + esc(i.id) + '"' + (i.id === it.parent ? ' selected' : '') + '>' + esc(i.name) + '</option>').join('') + '</select></label>' +
    '<label>Posição no bloco<input name="order" type="number" step="0.5" value="' + it.order + '"></label>' + daysField(it.days) + linkPicker(it.links),
    f => {
      const name = stripNum(String(f.get('name'))).trim(); if (!name) throw new Error('Dê um nome ao item.');
      const days = f.getAll('day').map(Number); if (!days.length) throw new Error('Escolha pelo menos um dia.');
      const links = f.getAll('link').map(v => { const [s, id] = String(v).split('\u0001'); return { s, id: s === 'ninho' ? Number(id) : id }; });
      const block = String(f.get('block')), parent = block === it.block ? (f.get('parent') || null) : null;
      const pt = String(f.get('pict') || 'auto'), em = String(f.get('emoji') || '').trim(), src = String(f.get('picsrc') || '');
      if (pt === 'photo' && !src) throw new Error('Escolha uma foto ou outra opção de imagem.');
      if (pt === 'emoji' && !em) throw new Error('Digite um emoji.');
      const img = pt === 'photo' ? { t: 'photo', src } : pt === 'emoji' ? { t: 'emoji', emoji: em } : null;
      const upd = { name, note: String(f.get('note')).trim(), block, parent, order: Number(f.get('order')) || 0, days, links, img };
      const id = it.id;
      change(s => { const v = vOf(s, vid); if (!v) return; const x = v.items.find(i => i.id === id); if (x) Object.assign(x, upd); else v.items.push({ id, ...upd }); });
    },
    isNew ? null : () => { const id = it.id; change(s => { const v = vOf(s, vid); if (v) v.items = v.items.filter(i => i.id !== id).map(i => i.parent === id ? { ...i, parent: null } : i); }); });
  modal.querySelectorAll('[data-q]').forEach(b => b.onclick = () => { const q = b.dataset.q.split(',').map(Number); modal.querySelectorAll('input[name=day]').forEach(c => c.checked = q.includes(+c.value)); });
  $('linkfilter').oninput = e => { const t = e.target.value.toLowerCase(); modal.querySelectorAll('.pk').forEach(l => l.hidden = t && !l.textContent.toLowerCase().includes(t) && !l.querySelector('input').checked); };
  modal.querySelectorAll('.pk input').forEach(c => c.onchange = () => c.closest('.pk').classList.toggle('sel', c.checked));
  const prev = () => { const f = new FormData($('dlg')), pt = f.get('pict'), tmp = { ...it, name: String(f.get('name') || it.name), links: it.links, img: pt === 'photo' ? { t: 'photo', src: $('picsrc').value } : pt === 'emoji' ? { t: 'emoji', emoji: $('emojiin').value.trim() } : null }; $('picprev').innerHTML = itemPic(tmp); };
  modal.querySelectorAll('input[name=pict]').forEach(r => r.onchange = prev);
  $('emojiin').oninput = () => { modal.querySelector('input[name=pict][value=emoji]').checked = true; prev(); };
  $('emojiin').onfocus = () => { modal.querySelector('input[name=pict][value=emoji]').checked = true; prev(); };
  $('picfile').onchange = async e => { const file = e.target.files[0]; if (!file) return; $('picmsg').textContent = 'Preparando…'; try { $('picsrc').value = await shrink(file); modal.querySelector('input[name=pict][value=photo]').checked = true; $('picmsg').textContent = ''; prev(); } catch (err) { $('picmsg').textContent = err.message; } };
}
function versionDialog(v) {
  const isNew = !v, vs = state.versions;
  const tomorrow = addDays(today(), 1);
  dialog(isNew ? 'Nova rotina' : 'Versão da rotina',
    (isNew ? '<p class="muted">A rotina atual fica salva como está, valendo até a véspera. A nova começa como uma cópia da rotina dessa data, e aí você ajusta o que mudou.</p>' : '') +
    '<label>A partir de<input type="date" name="from" required value="' + esc(isNew ? tomorrow : v.from) + '"' + (!isNew && v === vs[0] ? ' disabled' : '') + '></label>' +
    '<label>Nome (opcional)<input name="name" maxlength="60" placeholder="ex.: Férias, Rotina de verão" value="' + esc(isNew ? '' : v.name) + '"></label>',
    f => {
      const name = String(f.get('name') || '').trim();
      if (isNew) {
        const from = String(f.get('from')); if (!DATE.test(from)) throw new Error('Escolha a data.');
        if (vs.some(x => x.from === from)) throw new Error('Já existe uma rotina começando nesse dia. Edite essa.');
        const base = ver(from), id = uid(), copy = clone({ blocks: base.blocks, items: base.items, pos: base.pos });
        change(s => { s.versions.push({ id, from, name, ...clone(copy) }); s.versions.sort((a, b) => a.from.localeCompare(b.from)); });
        editVid = id; render();
      } else {
        const id = v.id, from = v === vs[0] ? v.from : String(f.get('from'));
        if (!DATE.test(from)) throw new Error('Escolha a data.');
        if (vs.some(x => x !== v && x.from === from)) throw new Error('Já existe outra rotina começando nesse dia.');
        change(s => { const x = vOf(s, id); if (x) { x.name = name; x.from = from; } s.versions.sort((a, b) => a.from.localeCompare(b.from)); });
      }
    },
    !isNew && v !== vs[0] ? () => { const id = v.id; editVid = null; change(s => { s.versions = s.versions.filter(x => x.id !== id); }); } : null);
}
function blockDialog(b) {
  const V = ed(), vid = V.id;
  const isNew = !b; b = b || { id: uid(), name: '', window: '', order: Math.max(-1, ...V.blocks.map(x => x.order)) + 1 };
  dialog(isNew ? 'Novo bloco' : 'Editar bloco',
    '<label>Nome<input name="name" required maxlength="80" value="' + esc(b.name) + '"></label><label>Horário<input name="window" maxlength="60" placeholder="ex.: 6h40 - 7h20" value="' + esc(b.window) + '"></label><label>Ordem no dia<input name="order" type="number" step="0.5" value="' + b.order + '"></label>',
    f => { const name = String(f.get('name')).trim(); if (!name) throw new Error('Dê um nome ao bloco.'); const upd = { name, window: String(f.get('window')).trim(), order: Number(f.get('order')) || 0 }, id = b.id; change(s => { const v = vOf(s, vid); if (!v) return; const x = v.blocks.find(k => k.id === id); if (x) Object.assign(x, upd); else v.blocks.push({ id, ...upd }); }); },
    isNew ? null : () => { if (V.items.some(i => i.block === b.id)) { alert('Mova ou exclua os itens do bloco antes.'); return; } const id = b.id; change(s => { const v = vOf(s, vid); if (v) v.blocks = v.blocks.filter(k => k.id !== id); }); });
}

/* ---------- importar CSV do Todoist ---------- */
function parseCsv(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) { const c = text[i]; if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; } else if (c === '"') q = true; else if (c === ',') { row.push(cur); cur = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; } else cur += c; }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows;
}
const DAYNAMES = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6, domingo: 0, segunda: 1, 'terça': 2, terca: 2, quarta: 3, quinta: 4, sexta: 5, 'sábado': 6, sabado: 6 };
function recurDays(s) {
  s = String(s || '').toLowerCase().replace(/-feira/g, '');
  if (/every day|todo dia(?! útil)|todos os dias|daily/.test(s) && !/útil|weekday/.test(s)) return [0, 1, 2, 3, 4, 5, 6];
  if (/weekday|dia útil|dias úteis|workday/.test(s)) return [1, 2, 3, 4, 5];
  if (/weekend|fim de semana/.test(s)) return [0, 6];
  const d = [...new Set(Object.entries(DAYNAMES).filter(([k]) => new RegExp('\\b' + k + '\\b').test(s)).map(([, v]) => v))].sort();
  return d.length ? d : null;
}
async function importCsv(file, blockSel) {
  const rows = parseCsv(await file.text()); const head = rows.shift() || [];
  const col = n => head.indexOf(n); const T = col('TYPE'), CT = col('CONTENT'), DS = col('DESCRIPTION'), IN = col('INDENT'), DT = col('DATE');
  if (T < 0 || CT < 0 || DT < 0) throw new Error('Este arquivo não parece um CSV exportado do Todoist.');
  const meta = rows.find(r => r[T] === 'meta'); const tasks = rows.filter(r => r[T] === 'task' && r[CT]);
  if (!tasks.length) throw new Error('Nenhuma tarefa no arquivo.');
  const blockId = blockSel === '__new' ? uid() : blockSel, blockName = file.name.replace(/\.csv$/i, '');
  const V = ed(), vid = V.id, old = V.items.filter(i => i.block === blockId); let parent = null, skipped = 0;
  const items = tasks.map((r, n) => {
    const days = recurDays(r[DT]); if (!days) skipped++;
    const name = stripNum(r[CT]).trim(), id = (old.find(o => stripNum(o.name) === name))?.id || uid(), sub = Number(r[IN]) > 1;
    const it = { id, block: blockId, name, note: (r[DS] || '').trim(), days: days || [0, 1, 2, 3, 4, 5, 6], order: n, parent: sub ? parent : null, links: old.find(o => stripNum(o.name) === name)?.links || [] };
    if (!sub) parent = id; return it;
  });
  const win = meta && DS >= 0 ? (meta[DS] || '').trim() : '';
  change(st => {
    const s = vOf(st, vid); if (!s) return;
    if (!s.blocks.some(b => b.id === blockId)) s.blocks.push({ id: blockId, name: blockName, window: win, order: Math.max(-1, ...s.blocks.map(b => b.order)) + 1 });
    else if (win) s.blocks.find(b => b.id === blockId).window = win;
    s.items = s.items.filter(i => i.block !== blockId).concat(items);
  });
  return items.length + ' itens importados.' + (skipped ? ' ' + skipped + ' sem repetição reconhecida ficaram como “todo dia”.' : '');
}

/* ---------- eventos ---------- */
document.addEventListener('click', e => {
  const t = e.target.closest('[data-tab]'); if (t) { tab = t.dataset.tab; window.scrollTo(0, 0); render(); return; }
  if (!e.target.closest('dialog')) {
    const pb = e.target.closest('[data-editpic]'); if (pb) { const V = ver(day), it = V.items.find(i => i.id === pb.dataset.editpic); if (it) itemDialog(it, null, V.id); return; }
    const ck = e.target.closest('[data-ck]'); if (ck) { tapDone(ck.dataset.ck); return; }
    const xb = e.target.closest('[data-xb]'); if (xb) { skipDialog(xb.dataset.xb); return; }
  }
  const b = e.target.closest('[data-a]'); if (!b) return;
  const a = b.dataset.a, id = b.dataset.id;
  if (a === 'prev') { day = addDays(day, -1); render(); }
  else if (a === 'next') { day = addDays(day, 1); render(); }
  else if (a === 'today') { day = today(); render(); }
  else if (a === 'who') { houseWho = id; render(); }
  else if (a === 'goto') { day = id; tab = 'Hoje'; window.scrollTo(0, 0); render(); }
  else if (a === 'newitem') itemDialog(null, id);
  else if (a === 'edititem') itemDialog(ed().items.find(i => i.id === id));
  else if (a === 'newblock') blockDialog(null);
  else if (a === 'editblock') blockDialog(ed().blocks.find(x => x.id === id));
  else if (a === 'pickversion') { editVid = id; render(); }
  else if (a === 'newversion') versionDialog(null);
  else if (a === 'editversion') versionDialog(ed());
  else if (a === 'reload') { status('Recarregando…'); loadSources().then(() => { render(); status('Dados dos apps atualizados'); }); }
  else if (a === 'export') { const blob = new Blob([JSON.stringify({ app: 'compasso', exported: new Date().toISOString(), data: state }, null, 2)], { type: 'application/json' }); const l = document.createElement('a'); l.href = URL.createObjectURL(blob); l.download = 'compasso-backup-' + today() + '.json'; l.click(); }
  else if (a === 'import') $('importfile').click();
});
let drag = null;
document.addEventListener('pointerdown', e => {
  const hd = e.target.closest('.handle'); if (!hd) return;
  e.preventDefault(); const row = hd.closest('.srow'), list = row.parentNode;
  drag = { row, list, cur: list, id: e.pointerId }; row.classList.add('dragging'); list.classList.add('sorting');
  try { hd.setPointerCapture(e.pointerId); } catch {}
});
document.addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.id) return; e.preventDefault();
  const y = e.clientY;
  // no Hoje dá para levar o item para outro bloco; passar por cima de um bloco fechado abre ele
  if (drag.list.dataset.block !== 'casa') {
    const det = document.elementFromPoint(e.clientX, y)?.closest('details.block');
    if (det) { if (!det.open) { det.open = true; open[day + det.dataset.block] = true; } const l = det.querySelector('.sortlist'); if (l && l !== drag.cur) { drag.cur.classList.remove('sorting'); drag.cur = l; l.classList.add('sorting'); } }
  }
  const list = drag.cur, rows = [...list.querySelectorAll(':scope > .srow, :scope > .sub')].filter(r => r !== drag.row);
  const next = rows.find(r => { const b = r.getBoundingClientRect(); return y < b.top + b.height / 2; });
  if (next) { if (drag.row.nextElementSibling !== next || drag.row.parentNode !== list) list.insertBefore(drag.row, next); } else if (list.lastElementChild !== drag.row) list.appendChild(drag.row);
  if (y < 70) window.scrollBy(0, -14); else if (y > innerHeight - 110) window.scrollBy(0, 14);
}, { passive: false });
function endDrag(e) {
  if (!drag || (e && e.pointerId !== drag.id)) return;
  const { row, list, cur } = drag; drag = null; row.classList.remove('dragging'); list.classList.remove('sorting'); cur.classList.remove('sorting');
  const keys = [...cur.querySelectorAll(':scope > .srow')].map(r => r.dataset.key);
  if (cur !== list) moveTo(row.dataset.key, cur.dataset.block);
  reorder(cur.dataset.block, keys);
}
document.addEventListener('pointerup', endDrag); document.addEventListener('pointercancel', endDrag);
document.addEventListener('click', e => { if (e.target.closest('.handle')) e.preventDefault(); }, true);
document.addEventListener('toggle', e => { const d = e.target; if (d.matches?.('details.block')) open[day + d.dataset.block] = d.open; }, true);
document.addEventListener('change', async e => {
  const el = e.target;
  if (el.dataset.place) { const s = el.dataset.place, k = el.dataset.key, v = el.value; change(st => { if (v) st.placement[s][k] = v; else delete st.placement[s][k]; }); }
  else if (el.id === 'csvfile' && el.files[0]) { try { $('csvmsg').textContent = await importCsv(el.files[0], $('csvblock').value); } catch (err) { $('csvmsg').textContent = err.message; } }
  else if (el.id === 'importfile' && el.files[0]) {
    try { const j = JSON.parse(await el.files[0].text()); const d = j && j.app === 'compasso' ? j.data : j; if (!valid(d)) throw new Error('Arquivo incompatível com o Sequência. Nada foi alterado.'); if (!confirm('Substituir toda a rotina pelo backup?')) return; const fresh = normalize(clone(d)); change(s => { Object.keys(s).forEach(k => delete s[k]); Object.assign(s, clone(fresh)); }); alert('Backup importado.'); }
    catch (err) { alert(err.message); } finally { el.value = ''; }
  }
});

/* ---------- login ---------- */
$('loginform').onsubmit = async e => {
  e.preventDefault(); $('loginmsg').textContent = 'Entrando…';
  try { const { data, error } = await sb.auth.signInWithPassword({ email: $('email').value.trim(), password: $('password').value }); if (error) throw error; $('loginmsg').textContent = ''; await load(data.user); }
  catch (err) { $('loginmsg').textContent = /invalid login/i.test(err.message) ? 'E-mail ou senha incorretos. Use a mesma conta dos seus outros apps.' : err.message; }
};
$('signup').onclick = async () => {
  if (!$('loginform').reportValidity()) return;
  try { const { data, error } = await sb.auth.signUp({ email: $('email').value.trim(), password: $('password').value, options: { emailRedirectTo: location.origin + location.pathname } }); if (error) throw error; if (data.session) await load(data.user); else $('loginmsg').textContent = 'Confira seu e-mail para confirmar a conta.'; }
  catch (err) { $('loginmsg').textContent = err.message; }
};
$('google').onclick = async () => { try { const { error } = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname } }); if (error) throw error; } catch (err) { $('loginmsg').textContent = err.message; } };
$('logout').onclick = async () => {
  if (saving || ops.length) { alert('Aguarde terminar de salvar.'); return; }
  if (AUTH_KEY !== OWN_KEY) { if (!confirm('Sair do Sequência? Você continua conectada nos outros apps.')) return; localStorage.setItem('compasso-no-share', '1'); location.reload(); return; }
  await sb.auth.signOut(); location.reload();
};

async function load(u) {
  if (user) return; user = u;
  $('login').hidden = true; $('app').hidden = false; status('Carregando…');
  try {
    const q = await sb.from(TABLE).select('data,updated_at').eq('user_id', u.id).maybeSingle();
    if (q.error) throw q.error;
    if (q.data) {
      if (!valid(q.data.data)) { blocked = true; throw new Error('Os dados salvos não estão no formato esperado. Nada foi alterado.'); }
      state = normalize(q.data.data); revision = q.data.updated_at;
    } else {
      const ins = await sb.from(TABLE).insert({ user_id: u.id, data: empty() }).select('data,updated_at').single();
      if (ins.error) throw ins.error; state = normalize(ins.data.data); revision = ins.data.updated_at; tab = 'Rotina';
    }
    render(); await loadSources(); render(); status('');
  } catch (e) { state = state || normalize(empty()); render(); status('Erro: ' + esc(e.message)); }
}
async function refresh() {
  if (!user || saving || ops.length || busy || modal.open) return;
  const q = await sb.from(TABLE).select('data,updated_at').eq('user_id', user.id).maybeSingle();
  if (!q.error && q.data && q.data.updated_at !== revision && valid(q.data.data)) { state = normalize(q.data.data); revision = q.data.updated_at; }
  await loadSources(); render();
}
let lastToday = today();
document.addEventListener('visibilitychange', () => { if (document.hidden || !user) return; const t = today(); if (t !== lastToday) { if (day === lastToday) day = t; lastToday = t; } refresh(); });
(async () => {
  if (!sb) { $('login').hidden = false; $('loginmsg').textContent = 'Não foi possível carregar o Supabase. Confira sua conexão.'; return; }
  sb.auth.onAuthStateChange((ev, session) => { if (ev === 'SIGNED_IN' && session?.user && !user) load(session.user); });
  const { data } = await sb.auth.getSession();
  if (data.session?.user) await load(data.session.user); else $('login').hidden = false;
})();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
