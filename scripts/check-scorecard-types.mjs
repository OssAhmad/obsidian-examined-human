/** Reproduce the five type-check families independently of project ESLint overrides.
 * This is not a hosted Obsidian directory scan. */
import { ESLint } from 'eslint';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import tseslint from 'typescript-eslint';
import { SCORECARD_TYPE_RULES } from './scorecard-type-rules.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const project = resolve(root, 'tsconfig.json');
const read = ts.readConfigFile(project, ts.sys.readFile);
const check = ts.parseJsonConfigFileContent(read.config ?? {}, ts.sys, root);
const problems = [read.error, ...check.errors].filter(Boolean);
const initialization = problems.map(d => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
if (initialization.length) throw new Error(initialization.join('\n'));
const files = check.fileNames.filter(path => /\.(?:[cm]?ts|tsx)$/u.test(path) && !path.includes('/node_modules/'));
if (!files.length) throw new Error('TypeScript project resolved no files to check.');
const eslint = new ESLint({
  cwd: root,
  overrideConfigFile: true,
  allowInlineConfig: false,
  overrideConfig: [{
    files: ['**/*.{ts,tsx,mts,cts}'],
    plugins: { '@typescript-eslint': tseslint.plugin },
    languageOptions: { parser: tseslint.parser, parserOptions: { project, tsconfigRootDir: dirname(project) } },
    rules: SCORECARD_TYPE_RULES,
  }],
});
const results = await eslint.lintFiles(files);
if (results.length !== files.length) throw new Error(`Expected to lint ${files.length} files, processed ${results.length}.`);
const counts = Object.fromEntries([...Object.keys(SCORECARD_TYPE_RULES), 'other'].map(rule => [rule, 0]));
for (const result of results) {
  for (const diagnostic of result.messages) {
    const rule = diagnostic.ruleId ?? 'other';
    counts[Object.hasOwn(counts, rule) ? rule : 'other']++;
    console.error(`${relative(root,result.filePath)}:${diagnostic.line}:${diagnostic.column} ${rule} ${diagnostic.message}`);
  }
}
console.log(`Scorecard-style type checks: ${files.length} files.`);
for (const [rule,total] of Object.entries(counts)) console.log(`  ${rule}: ${total}`);
if (Object.values(counts).some(total => total > 0)) process.exitCode = 1;
