/* Runs the sim/*.js scripts in Node. They are written for macOS's JavaScriptCore shell (jsc), so this file supplies
   the few globals jsc has and Node doesn't: load, print, readFile, arguments.
     node sim/node.js sim/test_solver.js [args...]     same as: jsc sim/test_solver.js -- args...
   Exits with code 1 if the script throws or prints a line starting with FAIL or BAD. */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const file = process.argv[2];
if (!file) { console.error('usage: node sim/node.js <script.js> [args...]'); process.exit(2); }
const target = path.resolve(file);
process.chdir(path.resolve(__dirname, '..'));
globalThis.arguments = process.argv.slice(3);
globalThis.print = (...a) => {
  const line = a.map(String).join(' ');
  if (/^(FAIL|BAD|SYNTAX)\b/.test(line)) process.exitCode = 1;
  console.log(line);
};
globalThis.readFile = globalThis.read = (f) => fs.readFileSync(f, 'utf8');
globalThis.load = (f) => vm.runInThisContext(fs.readFileSync(f, 'utf8'), { filename: f });
globalThis.load(target);
