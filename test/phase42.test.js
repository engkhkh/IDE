// Phase 42: New Solution Explorer View, Code Analysis page, Run Code Analysis
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const sol = require('../main/solution');

const src = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('solutionviews.js: views drawn like Scope to This without touching the main tree\'s scope', () => {
  const s = src('renderer/solutionviews.js');
  assert.doesNotMatch(s, /SX\.scope\s*=/, 'never changes the main tree\'s scope');
  assert.doesNotMatch(s, /\bSV\b|\bsv(Open|Close|Render)\b/, 'SV / svOpen belong to the split editor (splitview.js)');
  assert.match(s, /bus\.on\('treeRendered', \(node\) => \{ if \(!node\) for/, 'only full redraws (expand() emits with its node: no loop)');
  assert.match(s, /bus\.on\('folder'/);
  assert.match(src('renderer/index.html'), /solutionscope\.js"><\/script>\n\s*<script src="solutionviews\.js">/);
});

test('menus: project / folder New Solution Explorer View, Run Code Analysis (Build menu Alt+F11, project menu)', () => {
  const m = src('main.js');
  assert.match(m, /\{ label: 'Run Code Analysis on Solution', key: 'Alt\+F11', cmd: 'runCodeAnalysis' \}/);
  assert.match(m, /\{ label: 'New Solution Explorer View', cmd: 'newSolutionExplorerView' \}/);
  const s = src('renderer/solution.js');
  assert.match(s, /label: 'New Solution Explorer View', run: \(\) => commands\.newSolutionExplorerView\(\{ type: 'project', path: p\.path \}\)/);
  assert.match(s, /\['New Solution Explorer View', \(\) => commands\.newSolutionExplorerView\(\{ type: 'dir', path: node\.entry\.path \}\)\]/);
  assert.match(s, /label: 'Analyze and Code Cleanup > Run Code Analysis'/);
  assert.match(src('renderer/solutionviews.js'), /--no-incremental -p:RunAnalyzers=true -p:RunAnalyzersDuringBuild=true/);
});

test('Code Analysis page: its properties are read and written like the others', () => {
  const names = ['RunAnalyzersDuringBuild', 'RunAnalyzersDuringLiveAnalysis', 'EnableNETAnalyzers', 'AnalysisLevel', 'AnalysisMode', 'EnforceCodeStyleInBuild', 'CodeAnalysisTreatWarningsAsErrors'];
  for (const n of names) assert.ok(sol.PROPERTY_NAMES.includes(n), n);
  const base = '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n  </PropertyGroup>\n</Project>\n';
  const t = sol.setProps(base, { AnalysisMode: 'All', RunAnalyzersDuringBuild: 'false' });
  assert.deepStrictEqual(sol.readProps(t, names), { AnalysisMode: 'All', RunAnalyzersDuringBuild: 'false' });
  const s = src('renderer/slnexplorer.js');
  assert.match(s, /\['Code Analysis', \[/);
  // on by default in the SDK: a (default) / true / false choice, not a checkbox
  assert.match(s, /\['RunAnalyzersDuringBuild', 'Run on build', 'select', \['', 'true', 'false'\]\]/);
});
