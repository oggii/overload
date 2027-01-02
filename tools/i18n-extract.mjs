// Lists the English interface text in src/ that has no German entry yet (src/lib/de.ts).
//   node tools/i18n-extract.mjs            -> the missing texts, one per line as JSON strings
//   node tools/i18n-extract.mjs --all      -> every text found
// Text with values in it is listed with {0}, {1} where the values stand, the way de.ts keys are written.
// It reads the source, so it also finds text of states that are hard to reach on screen (errors, empty lists).
// Text that the Rust side sends ready-made is not in src/: find that with the running app (window.__i18nMissed).
import ts from 'typescript';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const files = [];
(function walk(d) { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (/\.tsx?$/.test(f) && !/(^|\/)(de|i18n|host-preview)\.ts$/.test(p) && !p.endsWith('.d.ts')) files.push(p); } })(path.join(root, 'src'));

const SKIP_ATTR = new Set(['className', 'class', 'key', 'id', 'type', 'role', 'viewBox', 'd', 'href', 'src', 'name', 'value', 'tone', 'lane', 'k', 'htmlFor', 'strokeWidth', 'x', 'y', 'width', 'height', 'fill', 'stroke', 'style', 'draggable', 'step', 'min', 'max']);
const SKIP_CALL = new Set(['call', 'useCall', 'useEvent', 'go', 'getItem', 'setItem', 'addEventListener', 'removeEventListener', 'dispatchEvent', 'Event', 'RegExp', 'test', 'exec', 'replace', 'split', 'join', 'includes', 'startsWith', 'endsWith', 'indexOf', 'closest', 'querySelector', 'querySelectorAll', 'getAttribute', 'setAttribute', 'createElement', 'matchMedia', 'get', 'set', 'has', 'log', 'warn', 'error', 'find', 'padStart', 'toLocaleString', 'toFixed', 'match', 'listen', 'invoke', 'observe', 'import', 'require', 'lastIndexOf', 'localeCompare', 'createTreeWalker']);
const looksLikeText = (s) => {
  const t = s.replace(/\{\d\}/g, '').trim();
  if (t.length < 2 || !/[A-Za-z]{2}/.test(t)) return false;
  if (/^[a-z0-9_:.#/\-[\]!%@&=,>*()'|+\s]+$/.test(t) && !/^[a-z]+( [a-z']+)+[.:?]?$/.test(t)) return /^[a-z]+( [a-z']+){1,}$/.test(t) && !/(^| )(flex|grid|text|bg|border|px|py|mt|mb|gap|items|justify|rounded|font|num|hidden|block|absolute|relative|w|h|min|max|overflow|btn|input|card|kicker|hair|rise)( |-|$)/.test(t);
  if (/(^| )(flex|grid|px-\d|py-\d|text-\[|bg-|border-|rounded-|font-|items-|justify-|gap-\d|min-\[|!h-)/.test(t)) return false; // class lists
  if (/^[A-Z0-9_]+$/.test(t) && t.length <= 4) return false; // EUW1, KDA handled by hand
  if (/^https?:|^\/|^#[0-9a-f]{3,8}$|^[\w-]+\.(png|svg|json|ts|tsx)$/i.test(t)) return false;
  return true;
};
const found = new Map(); // text -> first place
const add = (s, sf, node) => { const t = s.replace(/\s+/g, ' ').trim(); if (!looksLikeText(t)) return; if (!found.has(t)) { const { line } = sf.getLineAndCharacterOfPosition(node.getStart()); found.set(t, `${path.relative(root, sf.fileName)}:${line + 1}`); } };

for (const f of files) {
  const sf = ts.createSourceFile(f, fs.readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true, f.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const visit = (n) => {
    if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n) || ts.isTypeNode(n) || ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n)) return;
    if (ts.isJsxAttribute(n) && SKIP_ATTR.has(n.name.getText())) return;
    if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
      const callee = n.expression; const name = ts.isPropertyAccessExpression(callee) ? callee.name.text : callee.getText();
      if (SKIP_CALL.has(name)) { // the arguments of these are names and patterns, not text. Later arguments of call() can still be text.
        n.arguments?.forEach((a, i) => { if (!(ts.isStringLiteralLike(a) || ts.isTemplateExpression(a) || ts.isRegularExpressionLiteral(a)) || (i > 0 && name === 'toast')) visit(a); });
        visit(callee); return;
      }
    }
    if (ts.isBinaryExpression(n) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken].includes(n.operatorToken.kind)) { for (const side of [n.left, n.right]) if (!ts.isStringLiteralLike(side)) visit(side); return; }
    if (ts.isCaseClause(n)) { n.statements.forEach(visit); return; }
    if (ts.isPropertyAssignment(n)) { visit(n.initializer); return; }
    if (ts.isElementAccessExpression(n)) { visit(n.expression); return; }
    if (ts.isJsxText(n)) add(n.text, sf, n);
    else if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) add(n.text, sf, n);
    else if (ts.isTemplateExpression(n)) {
      let s = n.head.text; n.templateSpans.forEach((sp, i) => { s += `{${i}}` + sp.literal.text; });
      if (n.templateSpans.length <= 9) add(s, sf, n);
      n.templateSpans.forEach((sp) => visit(sp.expression));
      return;
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
}

// the dictionary itself, read by running it (several entries share a line, so a line pattern would miss most)
const dePath = path.join(root, 'src/lib/de.ts');
const DE = fs.existsSync(dePath) ? (await import('data:text/javascript;base64,' + Buffer.from(ts.transpileModule(fs.readFileSync(dePath, 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText).toString('base64'))).DE : {};
const have = new Set(Object.keys(DE));
// identical in both languages, or not interface text at all
const SAME = /^(OG Overload|OG OVERLOAD|Dashboard|Lens|Draft|Scout|Live|Builds|Meta|Lobby|Client|Patch|Update|Coach|Standard|Skins|Baron|Flex|Blind|Swiftplay|Quickplay|Arena|Solo\/Duo|Ranked Solo\/Duo|Ryze|Master Yi|English|Deutsch|App|League|Version|Overlay|Plan|Off-meta|Remake|Matchups|Team|Teams|Champion|Champions|Item|Items|Build|Start|Top|Jungle|Mid|Bot|Support|Lane|Lanes|Kills|Assists|Gold|Level|Steals|Tank|Tanks|Burst|Engage|Aura|Server|Pick|Inhibitor|Riot ID|Gold\+|CS@15|Gold@15|Gold @15|CS @15|KDA ·|· CS|· lv|Lens ·|% KP|\{0\}% KP|\{0\} MVP · \{1\} ACE|\{0\} · \{1\}% KP|\{0\}\{1\} \{2\} LP ·|Was ist neu|Flash|Ignite|Teleport|Heal|Barrier|Exhaust|Ghost|Cleanse|Smite|Null-Magic Mantle|Mercury's Treads|JUNGLE|MIDDLE|BOTTOM|UTILITY|BRONZE|SILVER|PLATINUM|EMERALD|DIAMOND|MASTER|GRANDMASTER|CHALLENGER|de-DE|en-US|de-CH|__TAURI_INTERNALS__|in one minute|Item \{0\})$|^url\(|^\.no-drag/;
const covered = (t) => have.has(t) || SAME.test(t) || [...have].some((k) => /\{\d\}/.test(k) && new RegExp('^' + k.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\\?\{\d\\?\}/g, '.+?') + '$').test(t.replace(/\{\d\}/g, 'x')));
const all = process.argv.includes('--all');
const where = process.argv.includes('--where');
let n = 0;
for (const [t, at] of found) if (all || !covered(t)) { n++; console.log(JSON.stringify(t) + (where ? `  // ${at}` : '')); }
console.error(`${found.size} texts in src, ${n} listed${all ? '' : ' (no German entry)'}`);
