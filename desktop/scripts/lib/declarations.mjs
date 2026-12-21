// Declarations of TypeScript sources outside desktop/ (the UI's contract, the root libraries),
// in a form desktop/'s NodeNext code can import.
//
//   const { files, sources } = emitDeclarations({ repoRoot, entries, outDir });
//
// - Runs desktop's own `typescript` on a generated configuration: Bundler resolution (as the
//   UI compiles), declarations only, comments removed, strict, `@jfox/<name>` mapped to
//   packages/<name>/src/index.ts. A type error in the sources is an error here.
// - Keeps the declarations reachable from `entries` through the emitted imports, and
//   rewrites every module specifier to NodeNext ESM form: a relative one to the emitted
//   file it names (`./types` -> `./types/index.js`, `./titles` -> `./titles.js`),
//   `@jfox/<name>` to the relative path of packages/<name>/src/index.js in the output tree.
// - Output mirrors repository paths: <repoRoot>/apps/ui/src/data/api.ts is declared in
//   <outDir>/apps/ui/src/data/api.d.ts. Nothing under outDir is removed first.
//
// Returns `files` (path relative to outDir -> text, sorted) and `sources` (repository path of
// each declared source -> SHA-256 of its bytes, sorted). Deterministic: the same sources give
// the same bytes. `write: false` only returns them.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { sha256, toPosix } from './fsx.mjs';

export const TYPESCRIPT_VERSION = ts.version;

/** `@jfox/<name>` -> packages/<name>/src/index.ts, as every workspace of the repository resolves it. */
export const DEFAULT_PATHS = { '@jfox/*': ['./packages/*/src/index.ts'] };

/** Emitted files are named under this virtual folder, then made relative to it. */
const VIRTUAL_OUT = resolve('/__jfox_declarations__');

const formatHost = {
  getCanonicalFileName: (name) => name,
  getCurrentDirectory: () => process.cwd(),
  getNewLine: () => '\n',
};

/** String literals naming a module in a declaration file: imports, exports and `import('…')` types. */
function moduleSpecifiers(file) {
  const found = [];
  const visit = (node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      found.push(node.moduleSpecifier);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
      found.push(node.argument.literal);
    } else if (ts.isModuleDeclaration(node) && ts.isStringLiteral(node.name)) {
      found.push(node.name);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

const asRelativeSpecifier = (fromFile, toFile) => {
  const path = toPosix(relative(dirname(fromFile), toFile));
  return path.startsWith('.') ? path : './' + path;
};

export function emitDeclarations({ repoRoot, entries, outDir, paths = DEFAULT_PATHS, write = true }) {
  const root = resolve(repoRoot);
  const config = ts.parseJsonConfigFileContent(
    {
      compilerOptions: {
        target: 'ES2022',
        lib: ['ES2023', 'DOM', 'DOM.Iterable'],
        module: 'ESNext',
        moduleResolution: 'Bundler',
        declaration: true,
        emitDeclarationOnly: true,
        removeComments: true,
        strict: true,
        skipLibCheck: true,
        isolatedModules: true,
        verbatimModuleSyntax: true,
        types: [],
        newLine: 'lf',
        rootDir: '.',
        outDir: VIRTUAL_OUT,
        paths,
      },
      files: entries,
    },
    ts.sys,
    root,
  );
  if (config.errors.length) throw new Error(ts.formatDiagnostics(config.errors, formatHost));
  const program = ts.createProgram({ rootNames: config.fileNames, options: config.options });
  const diagnostics = ts.getPreEmitDiagnostics(program);
  if (diagnostics.length) throw new Error('the declared sources do not type-check:\n' + ts.formatDiagnostics(diagnostics, formatHost));

  /** Emitted declaration (absolute, under VIRTUAL_OUT) -> { text, source } and source -> declaration. */
  const emitted = new Map();
  const declarationOf = new Map();
  const result = program.emit(undefined, (fileName, text, _bom, _onError, sourceFiles) => {
    if (!fileName.endsWith('.d.ts')) return;
    const source = resolve(sourceFiles?.[0]?.fileName ?? '');
    emitted.set(resolve(fileName), { text, source });
    declarationOf.set(source, resolve(fileName));
  });
  if (result.emitSkipped || result.diagnostics.length) {
    throw new Error('declarations were not emitted:\n' + ts.formatDiagnostics(result.diagnostics, formatHost));
  }

  // Rewrite every specifier to the emitted file it names, and collect the import graph.
  const edges = new Map();
  const rewritten = new Map();
  for (const [declaration, { text, source }] of emitted) {
    const file = ts.createSourceFile(declaration, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const targets = [];
    const edits = [];
    for (const literal of moduleSpecifiers(file)) {
      const resolved = ts.resolveModuleName(literal.text, source, config.options, ts.sys).resolvedModule;
      const target = resolved && declarationOf.get(resolve(resolved.resolvedFileName));
      if (!target) {
        throw new Error(`${toPosix(relative(root, source))}: '${literal.text}' names nothing these declarations contain`);
      }
      targets.push(target);
      const specifier = asRelativeSpecifier(declaration, target.replace(/\.d\.ts$/, '.js'));
      // The literal's text sits between its quotes.
      edits.push({ start: literal.getStart(file) + 1, end: literal.getEnd() - 1, specifier });
    }
    let output = text;
    for (const edit of edits.sort((a, b) => b.start - a.start)) {
      output = output.slice(0, edit.start) + edit.specifier + output.slice(edit.end);
    }
    rewritten.set(declaration, output);
    edges.set(declaration, targets);
  }

  // What the entries reach through the emitted imports; nothing else is part of the output.
  const reached = new Set();
  const queue = entries.map((entry) => {
    const declaration = declarationOf.get(resolve(root, entry));
    if (!declaration) throw new Error(`${entry} was not declared`);
    return declaration;
  });
  while (queue.length) {
    const next = queue.pop();
    if (reached.has(next)) continue;
    reached.add(next);
    queue.push(...(edges.get(next) ?? []));
  }

  const files = new Map();
  const sources = new Map();
  for (const declaration of [...reached].sort()) {
    const path = toPosix(relative(VIRTUAL_OUT, declaration));
    if (path.startsWith('..') || path.split('/').includes('..')) throw new Error(`a declaration falls outside the output: ${path}`);
    files.set(path, rewritten.get(declaration));
    const source = emitted.get(declaration).source;
    sources.set(toPosix(relative(root, source)), sha256(readFileSync(source)));
  }
  const sortedSources = new Map([...sources].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

  if (write) {
    for (const [path, text] of files) {
      const target = join(outDir, ...path.split('/'));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, text);
    }
  }
  return { files, sources: sortedSources };
}
