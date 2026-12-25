// Phase 46: MySQL / MariaDB, Oracle, MongoDB and Redis in the Database Explorer (SSMS-like Object Explorer)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const srv = require('../main/dbserver');
const oracle = require('../main/db/oracle');
const redis = require('../main/db/redis');

test('connection URLs for every engine round-trip', () => {
  for (const u of ['mysql://nova@127.0.0.1:3306/shop', 'oracle://scott@db:1521/ORCLPDB1?schema=HR', 'oracle://sys@db:1521/FREEPDB1?sid=XE&privilege=sysdba', 'mongodb+srv://u@cluster0.x.net/app?authSource=admin', 'mongodb://127.0.0.1:27017/shop', 'rediss://default@cache:6380/1?trust=true', 'redis://127.0.0.1:6379/0', 'mssql://sa@h/master?instance=SQLEXPRESS', 'postgres://u@h:5432/d']) {
    assert.strictEqual(srv.makeUrl(srv.parseUrl(u)), u, u);
  }
  assert.deepStrictEqual(['mysql://x/y', 'mariadb://x/y', 'oracle://x/y', 'mongodb://x/y', 'mongodb+srv://x/y', 'redis://x/0', 'rediss://x/0', 'postgresql://x/y'].map(srv.kindOf), ['mysql', 'mysql', 'oracle', 'mongo', 'mongo', 'redis', 'redis', 'postgres']);
  assert.ok(srv.isServer('mongodb+srv://a/b') && srv.isServer('redis://a/0') && !srv.isServer('C:\\data\\app.db'));
  const o = srv.parseUrl('oracle://sys@db/FREEPDB1?sid=XE&privilege=sysdba');
  assert.deepStrictEqual([o.kind, o.sid, o.privilege, o.port], ['oracle', 'XE', 'sysdba', null]);
  assert.strictEqual(srv.parseUrl('redis://h').database, '0');
});

test('connection strings: ODP.NET (Oracle), MySQL Connector/NET, MongoDB / Redis URIs', () => {
  assert.deepStrictEqual(srv.parseConnectionString('Data Source=dbhost:1521/XEPDB1;User Id=hr;Password=secret'), { kind: 'oracle', host: 'dbhost', port: 1521, database: 'XEPDB1', sid: '', user: 'hr', password: 'secret' });
  const d = srv.parseConnectionString('Data Source=(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=ora1)(PORT=1522))(CONNECT_DATA=(SID=ORCL)));User Id=a;Password=b');
  assert.deepStrictEqual([d.kind, d.host, d.port, d.sid], ['oracle', 'ora1', 1522, 'ORCL']);
  const m = srv.parseConnectionString('Server=localhost;Port=3306;Database=shop;Uid=root;Pwd=x;SslMode=None');
  assert.deepStrictEqual([m.kind, m.database, m.user, m.password, m.ssl], ['mysql', 'shop', 'root', 'x', 'disable']);
  const g = srv.parseConnectionString('mongodb://admin:p%40ss@localhost:27017/app?authSource=admin&tls=true');
  assert.deepStrictEqual([g.kind, g.user, g.password, g.authSource, g.tls, g.database], ['mongo', 'admin', 'p@ss', 'admin', true, 'app']);
  assert.strictEqual(srv.parseConnectionString('Server=.\\SQLEXPRESS;Database=x;User Id=sa;Password=y').kind, 'mssql', 'SQL Server strings stay SQL Server');
});

test('grid edits for MySQL (backticks, ?) and Oracle ("X", :n)', () => {
  const ops = [{ op: 'update', table: { schema: null, name: 'customers' }, set: [['name', 'Bo']], key: [['id', 2]] }, { op: 'insert', table: { name: 'customers' }, values: [] }];
  const my = srv.buildEdits('mysql', ops);
  assert.deepStrictEqual(my.map((x) => x.sql), ['UPDATE `customers` SET `name` = ? WHERE `id` = ?', 'INSERT INTO `customers` () VALUES ()']);
  const ora = srv.buildEdits('oracle', [{ op: 'update', table: { schema: 'HR', name: 'EMP' }, set: [['SAL', 10], ['ENAME', 'X']], key: [['EMPNO', 7]] }]);
  assert.strictEqual(ora[0].sql, 'UPDATE "HR"."EMP" SET "SAL" = :1, "ENAME" = :2 WHERE "EMPNO" = :3');
  assert.deepStrictEqual(ora[0].params, [10, 'X', 7]);
});

test('Oracle scripts: ; ends SQL, / ends PL/SQL blocks; quotes and comments respected', () => {
  const s = oracle.splitScript(`SELECT 'a;b' FROM dual;
INSERT INTO t VALUES (1); -- one; two
CREATE OR REPLACE PROCEDURE p AS
BEGIN
  NULL; -- inside
END;
/
BEGIN DBMS_OUTPUT.PUT_LINE('hi'); END;
/
SELECT * FROM t`);
  assert.deepStrictEqual(s, ["SELECT 'a;b' FROM dual", 'INSERT INTO t VALUES (1)', 'CREATE OR REPLACE PROCEDURE p AS\nBEGIN\n  NULL; -- inside\nEND;', "BEGIN DBMS_OUTPUT.PUT_LINE('hi'); END;", 'SELECT * FROM t']);
  assert.strictEqual(oracle.connectString({ host: 'h', port: 1522, database: 'SVC' }), 'h:1522/SVC');
  assert.match(oracle.connectString({ host: 'h', sid: 'XE' }), /\(CONNECT_DATA=\(SID=XE\)\)/);
});

test('Oracle catalog rows -> the explorer (keys, foreign keys, identity, routines)', () => {
  const s = oracle.shape({
    owner: 'HR', user: 'HR', version: '23.4.0.24.05',
    objs: [['DEPT', 'TABLE', 4, null], ['EMP', 'TABLE', 14, null], ['EMP_V', 'VIEW', null, 'CREATE VIEW "HR"."EMP_V" AS SELECT 1 FROM dual']],
    cols: [['DEPT', 'DEPTNO', 'NUMBER', 0, 2, 0, 'N', null, 'NO'], ['DEPT', 'DNAME', 'VARCHAR2', 14, null, null, 'Y', null, 'NO'], ['EMP', 'EMPNO', 'NUMBER', 0, null, null, 'N', null, 'YES'], ['EMP', 'DEPTNO', 'NUMBER', 0, 2, 0, 'Y', null, 'NO']],
    cons: [['DEPT', 'PK_DEPT', 'P', null], ['EMP', 'PK_EMP', 'P', null], ['EMP', 'FK_DEPTNO', 'R', 'PK_DEPT']],
    consCols: [['DEPT', 'PK_DEPT', 'DEPTNO'], ['EMP', 'PK_EMP', 'EMPNO'], ['EMP', 'FK_DEPTNO', 'DEPTNO']],
    idx: [['DEPT', 'PK_DEPT', 'UNIQUE'], ['EMP', 'IX_EMP_DEPT', 'NONUNIQUE']],
    progs: [['RAISE_SAL', 'PROCEDURE', 'PROCEDURE raise_sal(p NUMBER) AS\nBEGIN\n  NULL;\nEND;\n'], ['EMP_SEQ', 'SEQUENCE', '-- sequence EMP_SEQ']]
  });
  assert.strictEqual(s.server, 'Oracle 23.4.0.24.05');
  const dept = s.objects[0];
  const emp = s.objects[1];
  assert.deepStrictEqual(dept.columns.map((c) => `${c.name}:${c.type}:${c.pk}:${c.notNull}`), ['DEPTNO:NUMBER(2):true:true', 'DNAME:VARCHAR2(14):false:false']);
  assert.deepStrictEqual(dept.indexes, [], 'the primary key index is not listed again');
  assert.strictEqual(dept.selectTop, 'SELECT * FROM "DEPT" FETCH FIRST 200 ROWS ONLY;');
  assert.deepStrictEqual(emp.foreignKeys, [{ from: 'DEPTNO', table: 'DEPT', to: 'DEPTNO' }]);
  assert.strictEqual(emp.columns[0].default, 'identity');
  assert.deepStrictEqual(emp.table, { schema: 'HR', name: 'EMP' });
  assert.strictEqual(s.objects[2].type, 'view');
  assert.deepStrictEqual(s.routines.map((r) => [r.type, r.name]), [['procedure', 'RAISE_SAL'], ['sequence', 'EMP_SEQ']]);
  assert.match(s.routines[0].sql, /^CREATE OR REPLACE PROCEDURE raise_sal[\s\S]*END;\n\/$/);
  assert.strictEqual(s.routines[0].exec, 'BEGIN\n  RAISE_SAL;\nEND;\n/');
});

test('MongoDB: mongosh-style text is recorded, not run, then replayed with the driver', () => {
  const mongo = require('../main/db/mongo');
  const calls = mongo.plan('use shop\ndb.orders.find({ total: { $gt: 10 } }, { item: 1 }).sort({ total: -1 }).limit(5)\nshow collections\ndb.getCollection("my-items").countDocuments({ _id: ObjectId("0123456789abcdef01234567") })', 'test');
  assert.deepStrictEqual(calls.map((c) => [c.db, c.coll, c.method]), [['shop', 'orders', 'find'], ['shop', undefined, 'getCollectionNames'], ['shop', 'my-items', 'countDocuments']]);
  // (the arguments come from the sandbox's realm: compare as JSON)
  assert.strictEqual(JSON.stringify(calls[0].args), JSON.stringify([{ total: { $gt: 10 } }, { item: 1 }]));
  assert.strictEqual(JSON.stringify(calls[0].chain), JSON.stringify([['sort', [{ total: -1 }]], ['limit', [5]]]));
  assert.strictEqual(calls[2].args[0]._id.toHexString(), '0123456789abcdef01234567');
  const r = mongo.toResult([{ a: 1, _id: 'x' }, { b: { c: 2 }, _id: 'y' }], 10);
  assert.deepStrictEqual(r.columns, ['_id', 'a', 'b']);
  assert.deepStrictEqual(r.rows, [['x', 1, undefined], ['y', undefined, '{"c":2}']].map((row) => row.map((v) => (v === undefined ? null : v))));
  assert.strictEqual(mongo.parseValue('ObjectId("0123456789abcdef01234567")').toHexString(), '0123456789abcdef01234567');
  assert.deepStrictEqual(mongo.parseValue('{"n":1}'), { n: 1 });
  assert.strictEqual(mongo.driverUrl({ host: 'h', port: 27018, user: 'u', database: 'd', authSource: 'admin' }, 'p@ss'), 'mongodb://u:p%40ss@h:27018/d?authSource=admin&directConnection=true');
});

test('Redis: redis-cli words, replies as result sets', () => {
  assert.deepStrictEqual(redis.words('SET "my key" \'a b\' EX 60'), ['SET', 'my key', 'a b', 'EX', '60']);
  assert.deepStrictEqual(redis.words('SET k "line\\nnext"'), ['SET', 'k', 'line\nnext']);
  assert.deepStrictEqual(redis.toResult('HGETALL', ['u'], ['name', 'Ann', 'age', '30'], 100), { columns: ['field', 'value'], rows: [['name', 'Ann'], ['age', '30']], more: false });
  assert.deepStrictEqual(redis.toResult('ZRANGE', ['z', '0', '-1', 'WITHSCORES'], ['a', '1'], 100).columns, ['member', 'score']);
  assert.deepStrictEqual(redis.toResult('GET', ['k'], null, 100), { columns: ['(nil)'], rows: [[null]] });
  assert.deepStrictEqual(redis.toResult('LRANGE', [], ['x', 'y'], 1), { columns: ['#', 'value'], rows: [[1, 'x']], more: true });
});

test('renderer: SSMS-like folders, result tabs, query windows; the drivers are dependencies', () => {
  const r = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'database.js'), 'utf8');
  for (const s of ["'Databases'", "'Tables'", "'Views'", "'Programmability'", "'Stored Procedures'", "'Collections'", "'Keys'", 'Script as INSERT', 'Script as UPDATE', 'Script as DELETE', "dbxExport('csv')", 'dbxNewQuery']) assert.ok(r.includes(s), s);
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  for (const d of ['mysql2', 'oracledb', 'mongodb', 'ioredis']) assert.ok(pkg.dependencies[d], d);
  // mongodb 6.x: Electron 33's Node 20.18 is too old for mongodb 7 (needs 20.19)
  assert.match(pkg.dependencies.mongodb, /^\^6\./);
});
