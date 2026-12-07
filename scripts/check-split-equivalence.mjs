#!/usr/bin/env node
// @ts-check
/**
 * Proves that a god-file split moved code without changing it (O22).
 *
 * The original file is read from a fixed git revision. Both it and the split files are passed through
 * esbuild's TypeScript transform, so type annotations, casts and formatting disappear, then parsed and
 * compared token by token:
 *
 *  1. Every function, class member and variable declared directly in the original top-level IIFE (or in the
 *     module body when `topLevel: true`) must exist with the same name and identical tokens somewhere in the
 *     split files.
 *     - A class method may become an object-literal method (installed on the prototype with
 *       src/core/install-methods.ts); getters and setters keep their kind.
 *     - `let x = v` may become a property `x: v` of a shared object or an assignment `env.x = v`.
 *  2. Every other statement of that IIFE (listeners, boot calls, guards) must appear unchanged, in the entry
 *     file unless the config sets statementsInEntry: false. Statements and side-effecting initialisers keep
 *     their original relative order within each file.
 *  3. Member access through a declared alias (`env.foo`, `state.foo`) reads as the bare name `foo`, so
 *     closure variables can become explicit shared objects. Aliases must not occur in the original.
 *  4. Split modules other than the entry may only declare things at the top level: no calls, DOM or
 *     global reads, listeners or timers before the entry runs (installMethods is allowed).
 *  5. Classes in the split may not gain runtime fields (use `declare` for TypeScript-only fields).
 *
 * Intended differences are listed under `allow` in the config with a reason. The checker fails on any
 * unlisted difference and on allow entries that no longer match anything.
 *
 * Usage:
 *   node scripts/check-split-equivalence.mjs [config ...]   (default: every scripts/split-equivalence/*.json)
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as acorn from 'acorn';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CONFIG_DIR = path.join(ROOT, 'scripts', 'split-equivalence');

/**
 * @typedef {'function' | 'variable' | 'statement' | 'member' | 'field'} UnitKind
 * @typedef {{ name: string, kind: UnitKind, reason: string }} AllowEntry
 * @typedef {{
 *   base: string, original: string, entry: string, files: string[],
 *   aliases?: string[], allow?: AllowEntry[], statementsInEntry?: boolean, topLevel?: boolean
 * }} SplitConfig
 * @typedef {{ name: string, kind: UnitKind, tokens: string, file: string, start: number, ordered?: boolean, owner?: string }} Unit
 */

const RUNTIME_GLOBALS = new Set([
  'globalThis',
  'window',
  'self',
  'document',
  'location',
  'navigator',
  'history',
  'chrome',
  'browser',
  'sessionStorage',
  'localStorage',
  'indexedDB',
  'performance',
  'matchMedia',
  'getComputedStyle',
  'requestAnimationFrame',
  'requestIdleCallback',
  'setTimeout',
  'setInterval',
  'queueMicrotask',
  'fetch',
  'addEventListener',
  'MutationObserver',
  'IntersectionObserver',
  'ResizeObserver'
]);
const PURE_CALLEES = new Set(['Object.freeze', 'Symbol', 'Symbol.for', 'String.raw', 'installMethods']);
const PURE_CONSTRUCTORS = new Set(['Set', 'Map', 'WeakMap', 'WeakSet', 'RegExp']);
// Built-ins a module may name at load time. Any other free identifier is a page or extension global.
const PURE_GLOBALS = new Set([
  'undefined', 'NaN', 'Infinity', 'Object', 'Array', 'Set', 'Map', 'WeakMap', 'WeakSet', 'RegExp', 'Symbol',
  'String', 'Number', 'Boolean', 'Math', 'JSON', 'Date', 'Error', 'TypeError', 'RangeError', 'Promise', 'BigInt'
]);

/** @param {string} code @param {string} file */
async function toJs(code, file) {
  const result = await esbuild.transform(code, {
    loader: file.endsWith('.ts') ? 'ts' : 'js',
    format: 'esm',
    target: 'esnext',
    legalComments: 'none',
    sourcefile: file
  });
  return result.code;
}

/**
 * esbuild renames a nested binding that shadows an outer one (`shown` → `shown2`) differently depending on
 * what else the file declares. Names that occur in the esbuild output but not in the file's own source are
 * those renames; reading them back as the source name compares the code as written.
 * @type {Set<string>}
 */
let sourceWords = new Set();
/** @param {string} source */
const wordsOf = (source) => new Set(source.match(/[A-Za-z_$][\w$]*/g) ?? []);
/** @param {string} name */
function unrenamed(name) {
  if (sourceWords.has(name)) return name;
  const base = name.match(/^(.*?)\d+$/)?.[1];
  return base && sourceWords.has(base) ? base : name;
}

/** @param {string} code */
function parse(code) {
  return acorn.parse(code, { ecmaVersion: 'latest', sourceType: 'module' });
}

/**
 * Token text of a source slice with aliases collapsed: `alias.name` and `alias?.name` read as `name`.
 * @param {string} code @param {number} start @param {number} end @param {Set<string>} aliases
 */
function tokensOf(code, start, end, aliases) {
  const out = [];
  const raw = [...acorn.tokenizer(code.slice(start, end), { ecmaVersion: 'latest', sourceType: 'module' })];
  /** @param {number} at */
  const textAt = (at) => (raw[at] ? code.slice(start + raw[at].start, start + raw[at].end) : undefined);
  let collapsed = false;
  for (let i = 0; i < raw.length; i += 1) {
    const text = textAt(i);
    const nextText = textAt(i + 1);
    const prevText = out[out.length - 1];
    if (
      raw[i].type.label === 'name' &&
      aliases.has(text) &&
      (nextText === '.' || nextText === '?.') &&
      prevText !== '.' &&
      prevText !== '?.'
    ) {
      i += 1;
      collapsed = true;
      continue;
    }
    const word = raw[i].type.label === 'name' ? unrenamed(text) : text;
    // `{ key: key2 }` (esbuild renamed a shorthand value) and `{ key: env.key }` (a shorthand of a closure
    // variable that moved to a shared object) read as the shorthand `{ key }`.
    if (
      (word !== text || collapsed) &&
      out.length >= 3 &&
      out[out.length - 1] === ':' &&
      out[out.length - 2] === word &&
      /^[{,]$/.test(out[out.length - 3]) &&
      (nextText === ',' || nextText === '}')
    )
      out.length -= 2;
    out.push(word);
    collapsed = false;
  }
  return out.join(' ');
}

/** @param {any} node */
function isFunctionNode(node) {
  return (
    node &&
    (node.type === 'FunctionExpression' ||
      node.type === 'ArrowFunctionExpression' ||
      node.type === 'FunctionDeclaration' ||
      node.type === 'ClassExpression' ||
      node.type === 'ClassDeclaration')
  );
}

/**
 * Visit every node; returning false from visit skips that node's children.
 * @param {any} node @param {(node: any, parent: any) => boolean | void} visit @param {any} [parent]
 */
function walk(node, visit, parent = null) {
  if (!node || typeof node.type !== 'string') return;
  if (visit(node, parent) === false) return;
  for (const key of Object.keys(node)) {
    const value = node[key];
    if (Array.isArray(value)) for (const child of value) walk(child, visit, node);
    else if (value && typeof value.type === 'string') walk(value, visit, node);
  }
}

/** Why evaluating an expression could have effects or read runtime state, or '' if it cannot. */
function sideEffect(/** @type {any} */ node, /** @type {string} */ code, /** @type {Set<string> | null} */ declared = null) {
  let reason = '';
  walk(node, (child, parent) => {
    if (reason || isFunctionNode(child)) return false;
    const reference =
      child.type === 'Identifier' &&
      !(parent?.type === 'MemberExpression' && parent.property === child && !parent.computed) &&
      !(parent?.type === 'Property' && parent.key === child && !parent.computed && !parent.shorthand);
    if (reference && RUNTIME_GLOBALS.has(child.name)) reason = `reads ${child.name}`;
    else if (reference && declared && !declared.has(child.name) && !PURE_GLOBALS.has(child.name))
      reason = `reads global ${child.name}`;
    else if (child.type === 'CallExpression') {
      const callee = code.slice(child.callee.start, child.callee.end);
      if (!PURE_CALLEES.has(callee)) reason = `calls ${callee}`;
    } else if (child.type === 'NewExpression') {
      const callee = code.slice(child.callee.start, child.callee.end);
      if (!PURE_CONSTRUCTORS.has(callee)) reason = `constructs ${callee}`;
    } else if (child.type === 'TaggedTemplateExpression') reason = 'calls a template tag';
  });
  return reason;
}

/** Find the single top-level IIFE body of the original file. @param {any} program */
function iifeBody(program) {
  const bodies = [];
  for (const statement of program.body) {
    const expression = statement.type === 'ExpressionStatement' ? statement.expression : null;
    const callee = expression?.type === 'CallExpression' ? expression.callee : null;
    if (callee && (callee.type === 'ArrowFunctionExpression' || callee.type === 'FunctionExpression'))
      bodies.push(callee.body.body);
  }
  if (bodies.length !== 1) throw new Error(`expected one top-level IIFE in the original, found ${bodies.length}`);
  return bodies[0];
}

/** @param {any} key */
function keyName(key) {
  if (key.type === 'Identifier') return key.name;
  if (key.type === 'Literal') return String(key.value);
  return null;
}

/** Method signature prefix shared by class and object-literal methods. @param {any} value @param {string} kind */
function methodPrefix(value, kind) {
  return `${kind} ${value.async ? 'async ' : ''}${value.generator ? '* ' : ''}`;
}

/**
 * Units of one class body. @param {any} classNode @param {string} code @param {string} file
 * @param {Set<string>} aliases @returns {Unit[]}
 */
function classUnits(classNode, code, file, aliases) {
  const className = classNode.id?.name ?? '(anonymous)';
  /** @type {Unit[]} */
  const units = [
    {
      name: `${className}.extends`,
      kind: 'member',
      tokens: classNode.superClass
        ? tokensOf(code, classNode.superClass.start, classNode.superClass.end, aliases)
        : '',
      file,
      start: classNode.start
    }
  ];
  for (const member of classNode.body.body) {
    const name = member.computed ? null : keyName(member.key);
    const label = `${className}.${member.static ? 'static ' : ''}${name ?? tokensOf(code, member.key.start, member.key.end, aliases)}`;
    if (member.type === 'MethodDefinition')
      units.push({
        name: label,
        kind: 'member',
        tokens:
          methodPrefix(member.value, member.kind === 'constructor' ? 'method' : member.kind) +
          tokensOf(code, member.value.start, member.value.end, aliases),
        file,
        start: member.start
      });
    else if (member.type === 'PropertyDefinition')
      units.push({
        name: label,
        kind: 'field',
        tokens: member.value ? tokensOf(code, member.value.start, member.value.end, aliases) : '',
        file,
        start: member.start
      });
    else
      units.push({
        name: label,
        kind: 'statement',
        tokens: tokensOf(code, member.start, member.end, aliases),
        file,
        start: member.start
      });
  }
  return units;
}

/**
 * Units of a statement list: declared functions and classes, variable declarators, other statements.
 * @param {any[]} statements @param {string} code @param {string} file @param {Set<string>} aliases
 * @returns {Unit[]}
 */
function statementUnits(statements, code, file, aliases) {
  /** @type {Unit[]} */
  const units = [];
  for (const raw of statements) {
    const statement =
      raw.type === 'ExportNamedDeclaration' || raw.type === 'ExportDefaultDeclaration' ? raw.declaration : raw;
    if (!statement || statement.type === 'ImportDeclaration' || statement.type === 'EmptyStatement') continue;
    if (statement.type === 'FunctionDeclaration')
      units.push({
        name: statement.id.name,
        kind: 'function',
        tokens: tokensOf(code, statement.start, statement.end, aliases),
        file,
        start: statement.start
      });
    else if (statement.type === 'ClassDeclaration') {
      // Members are collected by the class walk in splitUnits; the original IIFE collects them here.
    } else if (statement.type === 'VariableDeclaration') {
      for (const declarator of statement.declarations) {
        const init = declarator.init;
        units.push({
          name:
            declarator.id.type === 'Identifier'
              ? declarator.id.name
              : tokensOf(code, declarator.id.start, declarator.id.end, aliases),
          kind: init && isFunctionNode(init) ? 'function' : 'variable',
          tokens: init ? tokensOf(code, init.start, init.end, aliases) : '',
          file,
          start: declarator.start
        });
      }
    } else if (
      statement.type === 'ExpressionStatement' &&
      statement.expression.type === 'Literal' &&
      statement.expression.value === 'use strict'
    ) {
      // Modules are strict already.
    } else {
      const tokens = tokensOf(code, statement.start, statement.end, aliases);
      units.push({ name: tokens.slice(0, 80), kind: 'statement', tokens, file, start: statement.start });
      // `env.x = v;` stands in for `let x = v` of the original.
      const expression = statement.type === 'ExpressionStatement' ? statement.expression : null;
      if (
        expression?.type === 'AssignmentExpression' &&
        expression.operator === '=' &&
        expression.left.type === 'MemberExpression' &&
        !expression.left.computed &&
        expression.left.object.type === 'Identifier' &&
        aliases.has(expression.left.object.name)
      )
        units.push({
          name: expression.left.property.name,
          kind: isFunctionNode(expression.right) ? 'function' : 'variable',
          tokens: tokensOf(code, expression.right.start, expression.right.end, aliases),
          file,
          start: statement.start
        });
    }
  }
  return units;
}

/** Unit for an object-literal property: methods and accessors become members. @returns {Unit | null} */
function propertyUnit(/** @type {any} */ node, /** @type {string} */ code, /** @type {string} */ file, /** @type {Set<string>} */ aliases) {
  if (node.type !== 'Property' || node.computed || node.shorthand) return null;
  const name = keyName(node.key);
  if (name === null) return null;
  const value = node.value;
  if (node.method || node.kind === 'get' || node.kind === 'set')
    return {
      name: `*.${name}`,
      kind: 'member',
      tokens: methodPrefix(value, node.method ? 'method' : node.kind) + tokensOf(code, value.start, value.end, aliases),
      file,
      start: node.start
    };
  return {
    name,
    kind: isFunctionNode(value) ? 'function' : 'variable',
    tokens: tokensOf(code, value.start, value.end, aliases),
    file,
    start: node.start
  };
}

/**
 * Units at the top levels of a split file, where code from the original IIFE's top level may land: the module
 * body, the body of a module-level IIFE, the bodies of module-level functions (install functions, factories),
 * classes declared at those levels, and object literals assigned there (method groups, shared state). Code nested inside other functions
 * or methods never stands in for a top-level unit, so a dropped boot call cannot hide behind a nested copy.
 * @param {any} program @param {string} code @param {string} file @param {Set<string>} aliases
 */
function splitUnits(program, code, file, aliases) {
  /** @type {Unit[]} */
  const units = [];
  /** @param {any[]} statements @param {boolean} moduleLevel @param {string} [owner] module-level function */
  const level = (statements, moduleLevel, owner) => {
    for (const unit of statementUnits(statements, code, file, aliases)) units.push(owner ? { ...unit, owner } : unit);
    for (const raw of statements) {
      const statement =
        raw.type === 'ExportNamedDeclaration' || raw.type === 'ExportDefaultDeclaration' ? raw.declaration : raw;
      if (!statement) continue;
      if (statement.type === 'FunctionDeclaration') {
        if (moduleLevel) level(statement.body.body, false, statement.id.name);
      }
      else if (statement.type === 'ClassDeclaration') units.push(...classUnits(statement, code, file, aliases));
      else if (statement.type === 'VariableDeclaration') {
        for (const declarator of statement.declarations)
          value(declarator.init, moduleLevel, declarator.id.type === 'Identifier' ? declarator.id.name : undefined);
      } else if (statement.type === 'ExpressionStatement') {
        const expression = statement.expression;
        const callee = expression.type === 'CallExpression' ? expression.callee : null;
        if (callee && (callee.type === 'ArrowFunctionExpression' || callee.type === 'FunctionExpression'))
          if (callee.body.type === 'BlockStatement') level(callee.body.body, false);
        if (expression.type === 'AssignmentExpression') value(expression.right, moduleLevel);
      }
    }
  };
  /** @param {any} node @param {boolean} moduleLevel @param {string} [owner] */
  const value = (node, moduleLevel, owner) => {
    while (node && (node.type === 'TSAsExpression' || node.type === 'ParenthesizedExpression')) node = node.expression;
    if (!node) return;
    if (node.type === 'ObjectExpression') {
      for (const property of node.properties) {
        const unit = propertyUnit(property, code, file, aliases);
        if (unit) units.push(unit);
      }
    } else if (node.type === 'ClassExpression') units.push(...classUnits(node, code, file, aliases));
    else if (
      moduleLevel &&
      (node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression') &&
      node.body.type === 'BlockStatement'
    )
      level(node.body.body, false, owner);
  };
  level(program.body, true);
  return units;
}

/**
 * Top-level statements of a non-entry module that could run code before the entry does.
 * @param {any} program @param {string} code
 */
function moduleSideEffects(program, code) {
  const problems = [];
  /** @type {Set<string>} */
  const declared = new Set();
  for (const raw of program.body) {
    if (raw.type === 'ImportDeclaration') for (const spec of raw.specifiers) declared.add(spec.local.name);
    const statement = raw.declaration ?? raw;
    if ((statement.type === 'FunctionDeclaration' || statement.type === 'ClassDeclaration') && statement.id)
      declared.add(statement.id.name);
    if (statement.type === 'VariableDeclaration')
      for (const declarator of statement.declarations)
        walk(declarator.id, (id) => {
          if (id.type === 'Identifier') declared.add(id.name);
        });
  }
  for (const raw of program.body) {
    if (raw.type === 'ImportDeclaration' || raw.type === 'ExportAllDeclaration') continue;
    if (raw.type === 'ExportNamedDeclaration' && !raw.declaration) continue;
    const statement = raw.declaration ?? raw;
    if (statement.type === 'FunctionDeclaration') continue;
    if (statement.type === 'ClassDeclaration') {
      for (const member of statement.body.body) {
        if (member.type === 'StaticBlock' || (member.type === 'PropertyDefinition' && member.static))
          problems.push(`class ${statement.id.name} has a static block or field that runs on load`);
        else if (member.computed) {
          const reason = sideEffect(member.key, code, declared);
          if (reason) problems.push(`class ${statement.id.name} computed key ${reason}`);
        }
      }
      continue;
    }
    if (statement.type === 'VariableDeclaration') {
      for (const declarator of statement.declarations) {
        const reason =
          declarator.init && !isFunctionNode(declarator.init) ? sideEffect(declarator.init, code, declared) : '';
        if (reason) problems.push(`${code.slice(declarator.id.start, declarator.id.end)} ${reason}`);
      }
      continue;
    }
    if (
      statement.type === 'ExpressionStatement' &&
      statement.expression.type === 'CallExpression' &&
      code.slice(statement.expression.callee.start, statement.expression.callee.end) === 'installMethods' &&
      !statement.expression.arguments.some((/** @type {any} */ arg) => sideEffect(arg, code, declared))
    )
      continue;
    problems.push(`top-level ${statement.type}: ${code.slice(statement.start, statement.start + 60)}`);
  }
  return problems;
}

/**
 * Bare `name();` calls at the entry's top levels, by position; a name called more than once is left out.
 * @param {any} program
 */
function installCalls(program) {
  /** @type {Map<string, number>} */
  const calls = new Map();
  const repeated = new Set();
  /** @param {any[]} statements */
  const scan = (statements) => {
    for (const statement of statements) {
      const expression = statement.type === 'ExpressionStatement' ? statement.expression : null;
      if (expression?.type !== 'CallExpression') continue;
      if (expression.callee.type === 'Identifier') {
        if (calls.has(expression.callee.name)) repeated.add(expression.callee.name);
        calls.set(expression.callee.name, statement.start);
      } else if (
        (expression.callee.type === 'ArrowFunctionExpression' || expression.callee.type === 'FunctionExpression') &&
        expression.callee.body.type === 'BlockStatement'
      )
        scan(expression.callee.body.body);
    }
  };
  scan(program.body);
  for (const name of repeated) calls.delete(name);
  return calls;
}

/** @param {string} a @param {string} b */
function firstDifference(a, b) {
  const left = a.split(' '),
    right = b.split(' ');
  let i = 0;
  while (i < left.length && left[i] === right[i]) i += 1;
  /** @param {string[]} list */
  const context = (list) => list.slice(Math.max(0, i - 6), i + 8).join(' ');
  return `token ${i}: original «${context(left)}» vs split «${context(right)}»`;
}

/** @param {string} pattern @param {string} root */
function expandFiles(pattern, root) {
  if (!pattern.includes('*')) return [pattern];
  const dir = path.posix.dirname(pattern);
  const re = new RegExp(
    `^${path.posix
      .basename(pattern)
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*')}$`
  );
  const abs = path.join(root, dir);
  if (!fs.existsSync(abs)) return [];
  return fs
    .readdirSync(abs)
    .filter((name) => re.test(name))
    .sort()
    .map((name) => path.posix.join(dir, name));
}

/** @param {Unit} unit */
const matchKey = (unit) => `${unit.kind === 'statement' ? 'statement' : 'decl'}\u0000${unit.name}\u0000${unit.tokens}`;

/** @param {string} configPath @param {string} [root] repository root the config's paths are relative to */
export async function checkSplit(configPath, root = ROOT) {
  /** @type {SplitConfig} */
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const aliases = new Set(config.aliases ?? []);
  /** @type {string[]} */
  const errors = [];

  const originalSource = execFileSync('git', ['show', `${config.base}:${config.original}`], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  });
  const originalCode = await toJs(originalSource, config.original);
  sourceWords = wordsOf(originalSource);
  const originalProgram = parse(originalCode);
  for (const alias of aliases) {
    let seen = false;
    walk(originalProgram, (node) => {
      if (node.type === 'Identifier' && node.name === alias) seen = true;
    });
    if (seen) errors.push(`alias "${alias}" already occurs in the original; pick another name`);
  }
  const body = config.topLevel ? originalProgram.body : iifeBody(originalProgram);
  const none = new Set();
  /** @type {Unit[]} */
  const original = statementUnits(body, originalCode, config.original, none);
  for (const raw of body) {
    const statement =
      raw.type === 'ExportNamedDeclaration' || raw.type === 'ExportDefaultDeclaration' ? raw.declaration : raw;
    if (statement?.type === 'ClassDeclaration')
      original.push(...classUnits(statement, originalCode, config.original, none));
  }
  original.sort((a, b) => a.start - b.start);
  for (const unit of original) if (unit.kind === 'statement') unit.ordered = true;
  for (const statement of body)
    if (statement.type === 'VariableDeclaration')
      for (const declarator of statement.declarations)
        if (declarator.init && !isFunctionNode(declarator.init) && sideEffect(declarator.init, originalCode)) {
          const unit = original.find((u) => u.start === declarator.start);
          if (unit) unit.ordered = true;
        }

  const files = [...new Set([config.entry, ...config.files.flatMap((pattern) => expandFiles(pattern, root))])];
  /** @type {Unit[]} */
  const split = [];
  /** @type {Map<string, number>} */
  let entryCalls = new Map();
  /** @type {Array<[string, number]>} */
  const lineCounts = [];
  for (const file of files) {
    const abs = path.join(root, file);
    if (!fs.existsSync(abs)) {
      errors.push(`missing split file ${file}`);
      continue;
    }
    const source = fs.readFileSync(abs, 'utf8');
    if (/@ts-nocheck|@ts-ignore/.test(source)) errors.push(`${file} uses @ts-nocheck or @ts-ignore`);
    lineCounts.push([file, source.split('\n').length]);
    const code = await toJs(source, file);
    sourceWords = wordsOf(source);
    const program = parse(code);
    split.push(...splitUnits(program, code, file, aliases));
    if (file === config.entry) entryCalls = installCalls(program);
    if (file !== config.entry) for (const problem of moduleSideEffects(program, code)) errors.push(`${file}: ${problem}`);
  }

  /** @type {Map<string, Unit[]>} */
  const available = new Map();
  for (const unit of split) {
    const list = available.get(matchKey(unit)) ?? [];
    list.push(unit);
    available.set(matchKey(unit), list);
  }
  /** @param {Unit} unit */
  const take = (unit) => {
    const candidates = [{ ...unit }];
    if (unit.kind === 'member') candidates.push({ ...unit, name: `*.${unit.name.split('.').slice(1).join('.')}` });
    if (unit.kind === 'variable' && unit.tokens === '')
      candidates.push({ ...unit, tokens: 'void 0' }, { ...unit, tokens: 'undefined' });
    const entryOnly = unit.kind === 'statement' && config.statementsInEntry !== false;
    for (const candidate of candidates) {
      const list = available.get(matchKey(candidate)) ?? [];
      const at = list.findIndex((found) => !entryOnly || found.file === config.entry);
      if (at >= 0) return list.splice(at, 1)[0];
    }
    return null;
  };
  const allow = new Map((config.allow ?? []).map((entry) => [`${entry.kind}\u0000${entry.name}`, entry]));
  const usedAllow = new Set();
  /** @type {Map<string, number[][]>} */
  const orderedMatches = new Map();
  for (const [index, unit] of original.entries()) {
    const match = take(unit);
    if (match) {
      if (unit.ordered) {
        // Code inside a module-level function the entry calls once runs where that call stands.
        const call = match.owner && match.file !== config.entry ? entryCalls.get(match.owner) : undefined;
        const at = match.file === config.entry ? [match.start, 0] : call !== undefined ? [call, match.start] : null;
        const key = at ? config.entry : match.file;
        const matches = orderedMatches.get(key) ?? [];
        matches.push(at ? [at[0], at[1], index] : [match.start, 0, index]);
        orderedMatches.set(key, matches);
      }
      continue;
    }
    const allowKey = `${unit.kind}\u0000${unit.name}`;
    if (allow.has(allowKey)) {
      usedAllow.add(allowKey);
      continue;
    }
    const shortName = unit.kind === 'member' ? unit.name.split('.').slice(1).join('.') : unit.name;
    const sameName = split.find(
      (candidate) =>
        candidate.kind !== 'statement' &&
        (candidate.name === unit.name || candidate.name === `*.${shortName}` || candidate.name === shortName)
    );
    const hint = sameName
      ? `${firstDifference(unit.tokens, sameName.tokens)} (in ${sameName.file})`
      : 'nothing with this name in the split files';
    errors.push(`${unit.kind} ${unit.name.slice(0, 80)} changed or missing — ${hint}`);
  }
  for (const key of allow.keys())
    if (!usedAllow.has(key)) errors.push(`stale allow entry ${key.replace('\u0000', ' ')}`);
  for (const [file, matches] of orderedMatches) {
    matches.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    for (let i = 1; i < matches.length; i += 1)
      if (matches[i][2] < matches[i - 1][2]) {
        const unit = original[matches[i][2]];
        errors.push(`${file}: order changed — ${unit.kind} ${unit.name.slice(0, 60)} now runs before earlier code`);
        break;
      }
  }
  const originalClasses = new Set(original.filter((u) => u.kind === 'member').map((u) => u.name.split('.')[0]));
  for (const list of available.values())
    for (const unit of list)
      if (unit.kind === 'field' && originalClasses.has(unit.name.split('.')[0]))
        errors.push(`${unit.file}: class field ${unit.name} is new and runs on construction (use declare)`);

  // Every name the original binds anywhere, so nested helpers that moved with their parent are not "new".
  /** @type {Set<string>} */
  const originalNames = new Set();
  walk(originalProgram, (node) => {
    if ((node.type === 'FunctionDeclaration' || node.type === 'ClassDeclaration') && node.id) originalNames.add(node.id.name);
    else if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier') originalNames.add(node.id.name);
    else if ((node.type === 'Property' || node.type === 'MethodDefinition') && !node.computed) {
      const name = keyName(node.key);
      if (name) originalNames.add(name);
    }
  });
  const added = [
    ...new Set(
      [...available.values()]
        .flat()
        .filter((u) => (u.kind === 'function' || u.kind === 'member') && !originalNames.has(u.name.replace(/^[^.]*\./, '')))
        .map((u) => u.name)
    )
  ];
  lineCounts.sort((a, b) => b[1] - a[1]);
  const notes = [
    `${config.original}: ${original.length} original units, ${files.length} split files, largest: ${lineCounts
      .slice(0, 4)
      .map(([file, lines]) => `${path.basename(file)} ${lines}`)
      .join(', ')}`,
    `unmatched split functions to review (${added.length}): ${added.slice(0, 30).join(', ')}${added.length > 30 ? ', …' : ''}`
  ];
  return { errors, notes, lineCounts };
}

async function main() {
  const args = process.argv.slice(2);
  const configs = args.length
    ? args
    : fs.existsSync(CONFIG_DIR)
      ? fs
          .readdirSync(CONFIG_DIR)
          .filter((name) => name.endsWith('.json'))
          .sort()
          .map((name) => path.join(CONFIG_DIR, name))
      : [];
  let failed = false;
  for (const config of configs) {
    const { errors, notes } = await checkSplit(path.resolve(config));
    if (errors.length) {
      failed = true;
      console.error(`✗ ${path.basename(config)}: ${errors.length} problem(s)`);
      for (const error of errors.slice(0, 60)) console.error(`  - ${error}`);
      if (errors.length > 60) console.error(`  … ${errors.length - 60} more`);
    } else console.log(`✓ ${path.basename(config)}`);
    for (const note of notes) console.log(`  ${note}`);
  }
  if (failed) process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
