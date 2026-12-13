/* "Plan my week" runs in two places: in the app (src/lib/week*.ts, through
   Vite) and on the server, for an AI assistant the member connected
   (api/_week.js). A Vercel function cannot load a .ts file at runtime (see the
   note at the top of src/lib/elite.js), so this script compiles the planner's
   TypeScript into plain JavaScript in src/lib/compiled/: the types removed and
   the import paths made explicit, nothing else.

   The TypeScript stays the only source. Change it, then run
     npm run compile:week
   test/week-compiled.test.ts fails whenever a compiled file differs from what
   this script would write now, and checks the two build identical weeks.
   `node scripts/compile-week.mjs --check` makes the same comparison and exits 1
   on any difference, writing nothing. */
import ts from 'typescript';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The planner's files, in src/lib/. */
export const SOURCES = ['aisles', 'starter', 'week-foods', 'week-prices', 'week-recipes', 'week'];

/* Every import those files make, and what it becomes in src/lib/compiled/.
   Literal specifiers only; an import missing here stops the compile, so a new
   dependency of the planner cannot be left out by accident. engine.ts itself
   is not compiled: what the planner takes from it (num, round, calsFrom,
   addDays) is the plain-JavaScript basics.js that engine.ts re-exports. */
const IMPORTS = {
  './engine': '../basics.js',
  './aisles': './aisles.js',
  './starter': './starter.js',
  './week-foods': './week-foods.js',
  './week-prices': './week-prices.js',
  './week-recipes': './week-recipes.js',
};

export const sourcePath = (name) => join(root, 'src', 'lib', `${name}.ts`);
export const outPath = (name) => join(root, 'src', 'lib', 'compiled', `${name}.js`);

const header = (name) =>
  `/* GENERATED from src/lib/${name}.ts by scripts/compile-week.mjs. Do not edit:\n` +
  '   change the TypeScript and run `npm run compile:week`. test/week-compiled.test.ts\n' +
  '   fails if this file and the TypeScript ever differ. */\n';

/* Rewrites the specifier of each import and export declaration that is left
   once the types are gone, through the syntax tree (never the text, where a
   comment could look like an import). */
const rewriteImports = (name) => (context) => (sourceFile) => {
  const f = context.factory;
  const target = (node) => {
    const spec = node.moduleSpecifier.text;
    if (!Object.prototype.hasOwnProperty.call(IMPORTS, spec)) {
      throw new Error(`src/lib/${name}.ts imports "${spec}", which scripts/compile-week.mjs has no mapping for. Add it to IMPORTS.`);
    }
    return f.createStringLiteral(IMPORTS[spec], true);
  };
  const visit = (node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      return f.updateImportDeclaration(node, node.modifiers, node.importClause, target(node), node.attributes);
    }
    if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      return f.updateExportDeclaration(node, node.modifiers, node.isTypeOnly, node.exportClause, target(node), node.attributes);
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      throw new Error(`src/lib/${name}.ts has a dynamic import(), which scripts/compile-week.mjs does not handle.`);
    }
    return ts.visitEachChild(node, visit, context);
  };
  return ts.visitNode(sourceFile, visit);
};

/** The compiled text for one source (read from disk unless `source` is given). */
export function compile(name, source = readFileSync(sourcePath(name), 'utf8')) {
  const { outputText } = ts.transpileModule(source.replace(/\r\n/g, '\n'), {
    fileName: `${name}.ts`,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      isolatedModules: true,
      removeComments: false,
      newLine: ts.NewLineKind.LineFeed,
    },
    transformers: { after: [rewriteImports(name)] },
  });
  return header(name) + outputText;
}

/** Whether `text` is what compile() gives for `name` now, line endings aside:
 *  a Windows checkout (core.autocrlf) turns these files' LF into CRLF. */
export const isCurrent = (name, text) => text.replace(/\r\n/g, '\n') === compile(name);

/** Names whose compiled file differs from what compile() gives now. */
export function drift() {
  return SOURCES.filter((name) => !existsSync(outPath(name)) || !isCurrent(name, readFileSync(outPath(name), 'utf8')));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (process.argv.includes('--check')) {
    const off = drift();
    if (off.length) { console.error(`out of date: ${off.map((n) => `src/lib/compiled/${n}.js`).join(', ')}. Run npm run compile:week.`); process.exit(1); }
    console.log('src/lib/compiled/ matches the TypeScript.');
  } else {
    mkdirSync(join(root, 'src', 'lib', 'compiled'), { recursive: true });
    for (const name of SOURCES) writeFileSync(outPath(name), compile(name));
    console.log(`wrote ${SOURCES.length} files to src/lib/compiled/`);
  }
}
