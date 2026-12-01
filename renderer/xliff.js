// Nova IDE - XLIFF editor (.xlf / .xliff: Angular i18n, Multilingual App Toolkit, XLIFF 1.2 and 2.0): a grid of
// ID / Source / Target / State / Notes over the XML, kept in the same document (Ctrl+S saves, Ctrl+Z undoes,
// "View Code" shows the XML). Inline placeholders (<x/>, <ph/>, <g>, <pc>...) stay as tags in the text and are
// checked against the source. "Untranslated only", progress, Copy Source, and ✨ Translate with AI for the empty
// targets (marked for review).
'use strict';

const XL = { tab: null, filter: '', untranslated: false, busy: false };
const xlIsXliff = (tab) => tab && /\.(xlf|xliff)$/i.test(tab.path);
const XL_INLINE = /<\/?(?:x|g|ph|pc|bpt|ept|it|mrk|sc|ec|bx|ex|sm|em|cp)\b[^>]*>/g;
const xlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const xlUnesc = (s) => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, '&');
// inner XML <-> editable text: text unescaped, inline tags kept as they are
function xlToText(inner) {
  let out = '', last = 0;
  for (const m of String(inner).matchAll(XL_INLINE)) { out += xlUnesc(inner.slice(last, m.index)) + m[0]; last = m.index + m[0].length; }
  return out + xlUnesc(inner.slice(last));
}
function xlToXml(text) {
  let out = '', last = 0;
  for (const m of String(text).matchAll(XL_INLINE)) { out += xlEsc(text.slice(last, m.index)) + m[0]; last = m.index + m[0].length; }
  return out + xlEsc(text.slice(last));
}
const xlTags = (s) => (String(s).match(XL_INLINE) || []).map((t) => t.replace(/\s+/g, ' ')).sort();
const xlInner = (el) => (el ? new XMLSerializer().serializeToString(el).replace(/^<[^>]*?\/>$/, '').replace(/^<[^>]*>/, '').replace(/<\/[^>]*>$/, '').replace(/ xmlns="[^"]*"/g, '') : null);

function xlParse(xml) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.querySelector('parsererror') || !/xliff/i.test(doc.documentElement.localName)) return { error: 'The file is not valid XLIFF: fix it in View Code' };
  const root = doc.documentElement;
  const v2 = /^2\./.test(root.getAttribute('version') || '');
  const kids = (el, name) => [...el.children].filter((c) => c.localName === name);
  const rows = [];
  let src, trg;
  if (v2) {
    src = root.getAttribute('srcLang') || ''; trg = root.getAttribute('trgLang') || '';
    for (const u of root.getElementsByTagNameNS('*', 'unit')) {
      const notes = kids(u, 'notes').flatMap((n) => kids(n, 'note')).map((n) => n.textContent.trim()).filter(Boolean);
      kids(u, 'segment').forEach((sg, i) => {
        const s = kids(sg, 'source')[0], t = kids(sg, 'target')[0];
        rows.push({ id: u.getAttribute('id'), seg: i, key: `${u.getAttribute('id')}${i ? `#${i + 1}` : ''}`, source: xlToText(xlInner(s) || ''), target: t ? xlToText(xlInner(t)) : null, state: sg.getAttribute('state') || (t ? 'translated' : 'initial'), notes });
      });
    }
  } else {
    const file = root.getElementsByTagNameNS('*', 'file')[0];
    src = file ? file.getAttribute('source-language') || '' : ''; trg = file ? file.getAttribute('target-language') || '' : '';
    for (const u of root.getElementsByTagNameNS('*', 'trans-unit')) {
      const s = kids(u, 'source')[0], t = kids(u, 'target')[0];
      const notes = kids(u, 'note').map((n) => `${n.getAttribute('from') ? `${n.getAttribute('from')}: ` : ''}${n.textContent.trim()}`).filter((x) => x.trim());
      rows.push({ id: u.getAttribute('id'), seg: 0, key: u.getAttribute('id'), source: xlToText(xlInner(s) || ''), target: t ? xlToText(xlInner(t)) : null, state: t ? t.getAttribute('state') || 'translated' : 'new', notes });
    }
  }
  const done = rows.filter((r) => r.target && r.target.trim() && !/^(new|initial|needs-translation)$/.test(r.state)).length;
  return { v2, src, trg, rows, done };
}
const XL_STATES = { 1: ['new', 'needs-translation', 'needs-review-translation', 'translated', 'signed-off', 'final'], 2: ['initial', 'translated', 'reviewed', 'final'] };
const xlRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// set a target (and its state) in the XML text: the rest of the file stays as it is
function xlSetTarget(xml, v2, id, seg, text, state) {
  const unitRe = v2 ? new RegExp(`(<unit\\b[^>]*\\bid="${xlRe(xlEsc(id))}"[^>]*>)([\\s\\S]*?)(</unit>)`) : new RegExp(`(<trans-unit\\b[^>]*\\bid="${xlRe(xlEsc(id))}"[^>]*>)([\\s\\S]*?)(</trans-unit>)`);
  const m = xml.match(unitRe);
  if (!m) return xml;
  let body = m[2];
  const inner = xlToXml(text);
  const put = (part) => {
    const indent = (part.match(/\n([ \t]*)<source\b/) || [, '      '])[1];
    if (/<target\b[^>]*\/>|<target\b[^>]*>[\s\S]*?<\/target>/.test(part)) {
      return part.replace(/<target\b([^>]*?)\s*\/>|<target\b([^>]*)>[\s\S]*?<\/target>/, (_, a1, a2) => {
        let attrs = (a1 != null ? a1 : a2) || '';
        if (!v2 && state) attrs = /\bstate="/.test(attrs) ? attrs.replace(/\bstate="[^"]*"/, `state="${state}"`) : `${attrs} state="${state}"`;
        return `<target${attrs}>${inner}</target>`;
      });
    }
    return part.replace(/(<\/source>)/, `$1\n${indent}<target${!v2 && state ? ` state="${state}"` : ''}>${inner}</target>`);
  };
  if (v2) {
    let i = -1;
    body = body.replace(/(<segment\b)([^>]*)(>)([\s\S]*?)(<\/segment>)/g, (all, a, attrs, b, segBody, c) => {
      if (++i !== seg) return all;
      if (state) attrs = /\bstate="/.test(attrs) ? attrs.replace(/\bstate="[^"]*"/, `state="${state}"`) : `${attrs} state="${state}"`;
      return `${a}${attrs}${b}${put(segBody)}${c}`;
    });
  } else body = put(body);
  return xml.slice(0, m.index) + m[1] + body + m[3] + xml.slice(m.index + m[0].length);
}

function xlEdit(fn) {
  const m = XL.tab.model;
  const next = fn(m.getValue());
  if (next === m.getValue()) return;
  m.pushStackElement();
  m.pushEditOperations([], [{ range: m.getFullModelRange(), text: next }], () => null);
  m.pushStackElement();
}
function xlRender() {
  const tab = XL.tab;
  if (!tab) return;
  const p = xlParse(tab.model.getValue());
  const host = $('#xlBody');
  host.innerHTML = '';
  $('#xlMsg').textContent = p.error || `${p.src || '?'} → ${p.trg || '?'} · ${p.done} of ${p.rows.length} translated · XLIFF ${p.v2 ? '2.0' : '1.2'}`;
  $('#xlProgress').style.width = p.error || !p.rows.length ? '0' : `${Math.round((p.done / p.rows.length) * 100)}%`;
  if (p.error) return p;
  const states = XL_STATES[p.v2 ? 2 : 1];
  const q = XL.filter.toLowerCase();
  const untranslated = (r) => !r.target || !r.target.trim() || /^(new|initial|needs-translation)$/.test(r.state);
  for (const r of p.rows.filter((x) => (!q || `${x.key} ${x.source} ${x.target || ''} ${x.notes.join(' ')}`.toLowerCase().includes(q)) && (!XL.untranslated || untranslated(x)))) {
    const tr = document.createElement('tr');
    tr.dataset.key = r.key;
    const idTd = document.createElement('td'); idTd.className = 'xl-id'; idTd.textContent = r.key; idTd.title = r.key;
    const srcTd = document.createElement('td'); srcTd.className = 'xl-src'; srcTd.textContent = r.source;
    const tTd = document.createElement('td');
    const ta = document.createElement('textarea');
    ta.className = 'xl-target'; ta.value = r.target || ''; ta.placeholder = '(not translated)'; ta.rows = Math.min(4, Math.max(1, Math.ceil((r.target || r.source).length / 60)));
    ta.spellcheck = true;
    const check = () => { const bad = ta.value && xlTags(ta.value).join() !== xlTags(r.source).join(); ta.classList.toggle('xl-bad', !!bad); ta.title = bad ? `The placeholders must match the source: ${xlTags(r.source).join(' ') || '(none)'}` : ''; return !bad; };
    check();
    ta.oninput = check;
    ta.onchange = () => {
      if (!check()) { status(`${r.key}: the placeholders must match the source`); return; }
      const st = ta.value.trim() ? (/^(new|initial|needs-translation)$/.test(r.state) ? 'translated' : r.state) : (p.v2 ? 'initial' : 'new');
      xlEdit((x) => xlSetTarget(x, p.v2, r.id, r.seg, ta.value, st));
      xlRender();
    };
    tTd.appendChild(ta);
    const sTd = document.createElement('td');
    const sel = document.createElement('select');
    sel.className = 'xl-state';
    sel.innerHTML = [...new Set([...states, r.state])].map((s) => `<option${s === r.state ? ' selected' : ''}>${s}</option>`).join('');
    sel.onchange = () => { xlEdit((x) => xlSetTarget(x, p.v2, r.id, r.seg, ta.value, sel.value)); xlRender(); };
    sTd.appendChild(sel);
    const nTd = document.createElement('td'); nTd.className = 'dlg-desc xl-notes'; nTd.textContent = r.notes.join(' · ');
    const aTd = document.createElement('td');
    aTd.innerHTML = '<button class="git-mini" title="Copy the source into the target">⇥</button>';
    aTd.firstChild.onclick = () => { xlEdit((x) => xlSetTarget(x, p.v2, r.id, r.seg, r.source, p.v2 ? 'translated' : 'needs-review-translation')); xlRender(); };
    tr.append(idTd, srcTd, tTd, sTd, nTd, aTd);
    if (untranslated(r)) tr.classList.add('xl-todo');
    host.appendChild(tr);
  }
  return p;
}
// ✨ fill the untranslated targets with the AI (placeholders checked; marked for review)
async function xlTranslate() {
  if (!XL.tab || XL.busy) return null;
  const p = xlParse(XL.tab.model.getValue());
  if (p.error) return null;
  const todo = p.rows.filter((r) => !r.target || !r.target.trim() || /^(new|initial|needs-translation)$/.test(r.state));
  if (!todo.length) { status('Everything is translated'); return { count: 0 }; }
  XL.busy = true;
  $('#xlAi').disabled = true;
  $('#xlMsg').textContent = `Translating ${todo.length} unit(s) into ${p.trg || 'the target language'}...`;
  const out = {};
  try {
    for (let i = 0; i < todo.length; i += 40) {
      const batch = Object.fromEntries(todo.slice(i, i + 40).map((r) => [r.key, r.source]));
      const r = await api.ai.turn(null, {
        system: `You translate user-interface strings from ${p.src || 'the source language'} to ${p.trg || 'the target language'}. Keep every XML tag such as <x id="..."/> or <ph .../> exactly as it is, in a natural position. Keep the meaning, tone and punctuation style; do not translate product names. Answer with ONLY a JSON object mapping each key to its translation.`,
        messages: [{ role: 'user', content: JSON.stringify(batch, null, 1) }], maxTokens: 4000
      });
      if (r.error) throw new Error(r.error);
      const t = String(r.text || '');
      const j = JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1));
      Object.assign(out, j);
    }
  } catch (e) {
    XL.busy = false; $('#xlAi').disabled = false;
    $('#xlMsg').textContent = `✗ Translate with AI: ${e.message}`;
    return { error: e.message };
  }
  let n = 0, skipped = 0;
  xlEdit((xml) => {
    for (const r of todo) {
      const v = out[r.key];
      if (typeof v !== 'string' || !v.trim()) continue;
      if (xlTags(v).join() !== xlTags(r.source).join()) { skipped++; continue; }
      xml = xlSetTarget(xml, p.v2, r.id, r.seg, v, p.v2 ? 'translated' : 'needs-review-translation');
      n++;
    }
    return xml;
  });
  XL.busy = false; $('#xlAi').disabled = false;
  xlRender();
  status(`Translated ${n} unit(s) — marked for review${skipped ? `; ${skipped} skipped (placeholders changed)` : ''}`);
  bus.emit('xliffTranslated', { count: n, skipped });
  return { count: n, skipped };
}
function xlShow(tab) {
  XL.tab = tab;
  $('#xliffView').classList.remove('hidden');
  $('#xlTitle').textContent = baseName(tab.path);
  xlRender();
}
function xlHide() { $('#xliffView').classList.add('hidden'); XL.tab = null; }

const xlActivate = activate;
activate = function (tab) { // eslint-disable-line no-func-assign
  xlActivate(tab);
  if (xlIsXliff(tab) && tab.xlCode !== true) xlShow(tab); else xlHide();
  $('#xlBackToGrid').classList.toggle('hidden', !(xlIsXliff(tab) && tab.xlCode === true));
};
bus.on('tabOpened', (tab) => { if (xlIsXliff(tab)) tab.model.onDidChangeContent(() => { if (XL.tab === tab && !document.activeElement.closest('#xlBody')) xlRender(); }); });
bus.on('ready', () => {
  $('#xlCode').onclick = () => { if (XL.tab) { XL.tab.xlCode = true; xlHide(); editor.focus(); $('#xlBackToGrid').classList.remove('hidden'); } };
  $('#xlBackToGrid').onclick = () => { const t = state.active; if (xlIsXliff(t)) { t.xlCode = false; $('#xlBackToGrid').classList.add('hidden'); xlShow(t); } };
  $('#xlFilter').oninput = (e) => { XL.filter = e.target.value; xlRender(); };
  $('#xlUntranslated').onchange = (e) => { XL.untranslated = e.target.checked; xlRender(); };
  $('#xlAi').onclick = () => xlTranslate();
});
commands.xliffTranslateAi = () => xlTranslate();
commands.xliffViewDesigner = () => $('#xlBackToGrid').click();
