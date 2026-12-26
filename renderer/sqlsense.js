// Nova IDE - SQL IntelliSense for .sql editors and New Query windows: completions from the connection's schema
// (tables / views after FROM, JOIN, INTO, UPDATE; columns after "alias." or of the tables in the statement; keywords and
// functions of the dialect), hovers with a table's columns, and markers for tables the database doesn't have.
'use strict';

const SQS = { cache: new Map() }; // connection -> { at, schema }
const SQS_KEYWORDS = ['SELECT', 'FROM', 'WHERE', 'GROUP BY', 'ORDER BY', 'HAVING', 'LIMIT', 'OFFSET', 'JOIN', 'LEFT JOIN', 'RIGHT JOIN', 'INNER JOIN', 'FULL OUTER JOIN', 'CROSS JOIN', 'ON', 'USING', 'AS', 'AND', 'OR', 'NOT', 'IN', 'EXISTS', 'BETWEEN', 'LIKE', 'ILIKE', 'IS NULL', 'IS NOT NULL', 'DISTINCT', 'UNION', 'UNION ALL', 'INTERSECT', 'EXCEPT',
  'INSERT INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE FROM', 'RETURNING', 'CREATE TABLE', 'ALTER TABLE', 'DROP TABLE', 'CREATE INDEX', 'CREATE VIEW', 'PRIMARY KEY', 'FOREIGN KEY', 'REFERENCES', 'DEFAULT', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'WITH', 'BEGIN', 'COMMIT', 'ROLLBACK', 'EXPLAIN', 'ANALYZE', 'TOP', 'ASC', 'DESC', 'NULLS LAST'];
const SQS_FUNCS = { common: ['COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'COALESCE', 'NULLIF', 'CAST', 'UPPER', 'LOWER', 'TRIM', 'LENGTH', 'SUBSTRING', 'ROUND', 'ABS', 'ROW_NUMBER', 'RANK', 'DENSE_RANK', 'LAG', 'LEAD'],
  postgres: ['NOW', 'CURRENT_DATE', 'DATE_TRUNC', 'EXTRACT', 'TO_CHAR', 'STRING_AGG', 'ARRAY_AGG', 'JSONB_BUILD_OBJECT', 'GENERATE_SERIES', 'AGE', 'CONCAT_WS', 'REGEXP_REPLACE'],
  mssql: ['GETDATE', 'DATEADD', 'DATEDIFF', 'ISNULL', 'LEN', 'CONVERT', 'FORMAT', 'STRING_AGG', 'NEWID', 'IIF'],
  mysql: ['NOW', 'CURDATE', 'DATE_FORMAT', 'DATE_ADD', 'IFNULL', 'GROUP_CONCAT', 'CONCAT', 'JSON_EXTRACT', 'UUID'],
  oracle: ['SYSDATE', 'NVL', 'NVL2', 'DECODE', 'TO_DATE', 'TO_CHAR', 'LISTAGG', 'TRUNC', 'ROWNUM'],
  sqlite: ['DATETIME', 'DATE', 'STRFTIME', 'IFNULL', 'GROUP_CONCAT', 'JSON_EXTRACT', 'RANDOM'] };

// the connection of an editor: a New Query window's own, else the Database Explorer's current one
function sqsConn(model) {
  const p = model && lspPathOf(model.uri);
  return (p && DBX.queryConns && (DBX.queryConns.get(normPathKey(p)) || DBX.queryConns.get(p))) || DBX.current || null;
}
async function sqsSchema(conn) {
  if (!conn) return null;
  const c = SQS.cache.get(conn);
  if (c && Date.now() - c.at < 60000) return c.schema;
  if (conn === DBX.current && DBX.schema && DBX.schema.objects) { SQS.cache.set(conn, { at: Date.now(), schema: DBX.schema }); return DBX.schema; }
  const s = await api.db.schema(conn).catch(() => null);
  if (s && s.objects) SQS.cache.set(conn, { at: Date.now(), schema: s });
  return s && s.objects ? s : null;
}
bus.on('dbQuery', () => SQS.cache.clear());
const sqsUnq = (n) => String(n).replace(/^[`"[]|[`"\]]$/g, '');
const sqsTables = (schema) => (schema.objects || []).filter((o) => ['table', 'view', 'BASE TABLE', 'VIEW', 'matview', 'collection'].includes(o.type) || (o.columns && o.columns.length));
function sqsFind(schema, name) {
  const n = sqsUnq(name).toLowerCase();
  const short = n.split('.').map(sqsUnq).join('.');
  return sqsTables(schema).find((o) => o.name.toLowerCase() === short || (o.schema && `${o.schema}.${o.name}`.toLowerCase() === short) || o.name.toLowerCase().split('.').pop() === short.split('.').pop() && !short.includes('.'));
}
// the statement around the cursor (between semicolons)
function sqsStatement(model, pos) {
  const text = model.getValue();
  const off = model.getOffsetAt(pos);
  const start = text.lastIndexOf(';', off - 1) + 1;
  const endI = text.indexOf(';', off);
  return { text: text.slice(start, endI < 0 ? text.length : endI), offset: off - start, base: start };
}
// tables used in a statement with their aliases: FROM a x, JOIN b AS y, UPDATE c, INTO d
function sqsRefs(stmt) {
  const refs = [];
  const re = /\b(from|join|update|into)\s+((?:[`"[]?[\w$]+[`"\]]?\.)?[`"[]?[\w$]+[`"\]]?)(?:\s+(?:as\s+)?(?!(?:where|on|join|left|right|inner|full|cross|group|order|limit|set|values|using|natural|outer|having|union|select)\b)([\w$]+))?/gi;
  let m;
  while ((m = re.exec(stmt))) {
    refs.push({ table: m[2], alias: m[3] || null });
    // FROM a x, b y
    if (/from/i.test(m[1])) {
      const rest = stmt.slice(re.lastIndex).match(/^\s*((?:,\s*[\w$."`[\]]+(?:\s+(?:as\s+)?[\w$]+)?)*)/i);
      if (rest && rest[1]) for (const p of rest[1].split(',').map((x) => x.trim()).filter(Boolean)) { const q = p.split(/\s+(?:as\s+)?/i); refs.push({ table: q[0], alias: q[1] || null }); }
    }
  }
  return refs;
}
function sqsDialect(schema, conn) { return (schema && schema.dialect) || (conn ? dbxKind(conn) : 'sqlite'); }

async function sqsComplete(model, pos) {
  const conn = sqsConn(model);
  const schema = await sqsSchema(conn);
  const word = model.getWordUntilPosition(pos);
  const range = { startLineNumber: pos.lineNumber, endLineNumber: pos.lineNumber, startColumn: word.startColumn, endColumn: word.endColumn };
  const K = monacoRef.languages.CompletionItemKind;
  const st = sqsStatement(model, pos);
  const before = st.text.slice(0, st.offset);
  const items = [];
  const colItems = (o, prefix = '') => (o.columns || []).map((c) => ({ label: c.name, kind: K.Field, detail: `${c.type || ''}${c.pk ? ' · primary key' : ''}${c.notNull ? ' · not null' : ''}`, documentation: `${o.name}.${c.name}`, insertText: c.name, range, sortText: `${prefix}0${c.name}` }));
  if (schema) {
    // alias. / table.  → its columns
    const dot = /([\w$"`[\]]+)\.\s*[\w$]*$/.exec(before);
    if (dot) {
      const q = sqsUnq(dot[1]).toLowerCase();
      const ref = sqsRefs(st.text).find((r) => (r.alias && r.alias.toLowerCase() === q) || sqsUnq(r.table).toLowerCase().split('.').pop() === q);
      const o = sqsFind(schema, ref ? ref.table : q);
      if (o) return { suggestions: colItems(o) };
      // schema. → its tables
      const inSchema = sqsTables(schema).filter((t) => (t.schema || '').toLowerCase() === q);
      if (inSchema.length) return { suggestions: inSchema.map((t) => ({ label: t.name.split('.').pop(), kind: K.Struct, detail: t.type, insertText: t.name.split('.').pop(), range })) };
    }
    const wantsTable = /\b(from|join|into|update|table|describe)\s+[\w$."`[\]]*$/i.test(before) || /\bfrom\s+[\w$."`[\]]+(\s+\w+)?\s*,\s*[\w$]*$/i.test(before);
    for (const t of sqsTables(schema)) items.push({ label: t.name, kind: /view/i.test(t.type) ? K.Interface : K.Struct, detail: `${t.type}${t.rows != null ? ` · ${t.rows} rows` : ''}`, documentation: (t.columns || []).map((c) => `${c.name} ${c.type || ''}`).join('\n'), insertText: t.name, range, sortText: wantsTable ? `0${t.name}` : `2${t.name}` });
    if (wantsTable) return { suggestions: items };
    // columns of the tables in the statement first
    const seen = new Set();
    for (const r of sqsRefs(st.text)) {
      const o = sqsFind(schema, r.table);
      if (!o || seen.has(o.name)) continue;
      seen.add(o.name);
      items.push(...colItems(o, '0'));
    }
    for (const r of (schema.objects || []).filter((o) => /procedure|function/i.test(o.type))) items.push({ label: r.name, kind: K.Function, detail: r.type, insertText: r.name, range, sortText: `4${r.name}` });
  }
  const dialect = sqsDialect(schema, conn);
  for (const k of SQS_KEYWORDS) items.push({ label: k, kind: K.Keyword, insertText: k, range, sortText: `5${k}` });
  for (const f of [...SQS_FUNCS.common, ...(SQS_FUNCS[dialect] || [])]) items.push({ label: f, kind: K.Function, detail: 'function', insertText: `${f}($0)`, insertTextRules: monacoRef.languages.CompletionItemInsertTextRule.InsertAsSnippet, range, sortText: `6${f}` });
  return { suggestions: items };
}
async function sqsHover(model, pos) {
  const w = model.getWordAtPosition(pos);
  if (!w) return null;
  const schema = await sqsSchema(sqsConn(model));
  if (!schema) return null;
  const line = model.getLineContent(pos.lineNumber);
  const pre = line.slice(0, w.startColumn - 1);
  const qual = /([\w$]+)\.$/.exec(pre);
  const st = sqsStatement(model, pos);
  // a column: alias.col or a column of a table in the statement
  const tablesIn = sqsRefs(st.text).map((r) => ({ r, o: sqsFind(schema, r.table) })).filter((x) => x.o);
  if (qual) {
    const q = qual[1].toLowerCase();
    const hit = tablesIn.find((x) => (x.r.alias || '').toLowerCase() === q || x.o.name.toLowerCase().split('.').pop() === q);
    const col = hit && (hit.o.columns || []).find((c) => c.name.toLowerCase() === w.word.toLowerCase());
    if (col) return { range: new monacoRef.Range(pos.lineNumber, w.startColumn, pos.lineNumber, w.endColumn), contents: [{ value: `**${hit.o.name}.${col.name}** \`${col.type || ''}\`${col.pk ? ' · primary key' : ''}${col.notNull ? ' · not null' : ''}${col.default ? ` · default ${col.default}` : ''}` }] };
  }
  const o = sqsFind(schema, qual ? `${qual[1]}.${w.word}` : w.word);
  if (o && !(qual && !o.schema)) {
    const cols = (o.columns || []).slice(0, 40).map((c) => `| ${c.pk ? '🔑 ' : ''}${c.name} | \`${c.type || ''}\` | ${c.notNull ? 'not null' : ''} |`).join('\n');
    const fks = (o.foreignKeys || []).map((f) => `${f.from} → ${f.table}.${f.to}`).join(', ');
    return { range: new monacoRef.Range(pos.lineNumber, w.startColumn, pos.lineNumber, w.endColumn), contents: [{ value: `**${o.name}** (${o.type}${o.rows != null ? `, ${o.rows} rows` : ''})` }, { value: `| Column | Type | |\n|---|---|---|\n${cols}` }, ...(fks ? [{ value: `Foreign keys: ${fks}` }] : [])] };
  }
  for (const x of tablesIn) {
    const col = (x.o.columns || []).find((c) => c.name.toLowerCase() === w.word.toLowerCase());
    if (col) return { range: new monacoRef.Range(pos.lineNumber, w.startColumn, pos.lineNumber, w.endColumn), contents: [{ value: `**${x.o.name}.${col.name}** \`${col.type || ''}\`${col.pk ? ' · primary key' : ''}` }] };
  }
  return null;
}
// tables named after FROM / JOIN / UPDATE / INTO that the database doesn't have: a warning (CTE names are allowed)
async function sqsCheck(model) {
  if (!model || model.isDisposed() || model.getLanguageId() !== 'sql') return;
  const conn = sqsConn(model);
  const schema = await sqsSchema(conn);
  if (!schema || model.isDisposed()) { monacoRef.editor.setModelMarkers(model, 'sql-schema', []); return; }
  const text = model.getValue();
  const ctes = new Set([...text.matchAll(/(?:\bwith|,)\s+(?:recursive\s+)?([\w$]+)\s+as\s*\(/gi)].map((m) => m[1].toLowerCase()));
  const markers = [];
  const masked = text.replace(/--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'/g, (m) => ' '.repeat(m.length));
  for (const m of masked.matchAll(/\b(from|join|update|into)\s+((?:[`"[]?[\w$]+[`"\]]?\.)?[`"[]?[\w$]+[`"\]]?)/gi)) {
    const name = m[2];
    if (ctes.has(sqsUnq(name).toLowerCase()) || /^(select|lateral|unnest|generate_series|json_\w+|dual|\()/i.test(name) || sqsFind(schema, name)) continue;
    const start = model.getPositionAt(m.index + m[0].length - name.length);
    markers.push({ severity: monacoRef.MarkerSeverity.Warning, message: `${sqsUnq(name)}: no such table or view in ${dbxLabel(conn)}`, source: 'Database', startLineNumber: start.lineNumber, startColumn: start.column, endLineNumber: start.lineNumber, endColumn: start.column + name.length });
  }
  monacoRef.editor.setModelMarkers(model, 'sql-schema', markers);
}
const sqsTimers = new WeakMap();
function sqsWatch(model) {
  if (!model || model.getLanguageId() !== 'sql' || sqsTimers.has(model)) return;
  sqsTimers.set(model, 0);
  model.onDidChangeContent(() => { clearTimeout(sqsTimers.get(model)); sqsTimers.set(model, setTimeout(() => sqsCheck(model), 700)); });
  sqsCheck(model);
}
bus.on('ready', () => {
  monacoRef.languages.registerCompletionItemProvider('sql', { triggerCharacters: ['.', ' '], provideCompletionItems: (model, pos) => sqsComplete(model, pos) });
  monacoRef.languages.registerHoverProvider('sql', { provideHover: (model, pos) => sqsHover(model, pos) });
  monacoRef.editor.onDidCreateModel((m) => setTimeout(() => sqsWatch(m), 0));
  for (const m of monacoRef.editor.getModels()) sqsWatch(m);
});
bus.on('dbQuery', () => { for (const m of monacoRef.editor.getModels()) if (m.getLanguageId() === 'sql') sqsCheck(m); });
