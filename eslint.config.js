/* npm run lint: mistakes, not style. Undefined and unused names, and a name from the data put into HTML without esc(). */
import globals from 'globals';

/* What people and the back office type and every page shows. In a template that makes HTML (`<b>${shop.name}</b>`) it has to
   go through esc(): a shop, a city or a bike type named with markup got into the pages that way (FIX-03, FIX-25). The rule
   sees `x.name` itself, not a name passed on through a variable or T(); it is a net with holes, not proof. */
const TYPED = new Set(['name', 'nameTh', 'nameEn', 'shopName', 'displayName', 'firstName', 'lastName', 'areaName', 'area', 'address', 'centre', 'reply', 'cancelReason']);
const unescapedName = {
  meta: { type: 'problem', schema: [], messages: { esc: '${{{code}}} goes into HTML as it is: wrap it in esc()' } },
  create(context) {
    const src = context.sourceCode;
    return {
      TemplateLiteral(node) {
        if (node.parent.type === 'TaggedTemplateExpression') return;
        node.expressions.forEach((e, i) => {
          const m = e.type === 'ChainExpression' ? e.expression : e;
          if (m.type !== 'MemberExpression' || m.computed || !TYPED.has(m.property.name)) return;
          const before = node.quasis.slice(0, i + 1).map((q) => q.value.raw).join('§'), after = node.quasis[i + 1].value.raw;
          if (/<[a-z][^>]*(>[^<]*|="[^"]*)$/i.test(before) || /^[^<`]*<\/[a-z]/i.test(after)) context.report({ node: e, messageId: 'esc', data: { code: src.getText(e) } });
        });
      },
    };
  },
};

const rules = {
  'no-undef': 'error', 'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none', ignoreRestSiblings: true, varsIgnorePattern: '^_' }],
  'no-dupe-keys': 'error', 'no-dupe-args': 'error', 'no-unreachable': 'error', 'no-const-assign': 'error', 'valid-typeof': 'error', 'no-unsafe-negation': 'error', 'no-self-assign': 'error',
};
export default [
  { ignores: ['dist/', 'node_modules/', 'vendor/', 'output/', 'mockups/', 'docs/', 'uploads/', '.local-db/', '.try/', 'public/photos/', '**/.vite*/'] },
  { files: ['**/*.{js,mjs}'], languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: { ...globals.node, ...globals.browser } }, linterOptions: { reportUnusedDisableDirectives: 'off' }, rules },
  { files: ['public/*.js'], languageOptions: { sourceType: 'script', globals: globals.browser } },
  { files: ['src/**/*.js'], languageOptions: { globals: { ...globals.browser, process: 'readonly' } }, plugins: { cn: { rules: { 'unescaped-name': unescapedName } } }, rules: { 'cn/unescaped-name': 'error' } },
];
