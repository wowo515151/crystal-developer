import assert from 'node:assert/strict';

const rejectAll = schema => schema.not && Object.keys(schema.not).length === 0;
async function declarations(schemas, compile) {
  const rewrite = (value, atRoot = false) => {
    if (Array.isArray(value)) return value.map(next => rewrite(next));
    if (!value || typeof value !== 'object') return value;
    const result = Object.create(null);
    for (const [key, next] of Object.entries(value)) {
      if (key === '$schema' || key === '$id') continue;
      if (key === '$ref') result[key] = '#/definitions/Generated' + next.slice('urn:crystal:v1:'.length);
      else if (key === 'title' && atRoot) result[key] = 'Generated' + next;
      else result[key] = rewrite(next);
    }
    return result;
  };
  const accepted = schemas.filter(schema => !rejectAll(schema));
  const aggregate = { title: 'GeneratedDtoCatalogue', type: 'object', additionalProperties: false,
    properties: Object.fromEntries(accepted.map(schema => [schema.title, { $ref: '#/definitions/Generated' + schema.title }])),
    required: accepted.map(schema => schema.title),
    definitions: Object.fromEntries(accepted.map(schema => ['Generated' + schema.title, rewrite(schema, true)])) };
  const body = await compile(aggregate, 'GeneratedDtoCatalogue', { bannerComment: '',
    $refOptions: { resolve: { external: false } }, unreachableDefinitions: true,
    enableConstEnums: false, unknownAny: true, format: true });
  // Type aliases infer structural JSON compatibility. Preserve the compiler's exact
  // object members without recursively remapping recursive JsonValue definitions.
  const { default: ts } = await import('typescript');
  assert.equal(ts.version, '5.9.3');
  const parsed = ts.createSourceFile('dtos.d.ts', body, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  assert.deepEqual(parsed.parseDiagnostics, []);
  let dataBody = body;
  for (const node of [...parsed.statements].reverse()) {
    if (!ts.isInterfaceDeclaration(node)) continue;
    assert.ok(!node.heritageClauses?.length && !node.typeParameters?.length, 'unexpected generated interface inheritance');
    const start = node.getStart(parsed), text = node.getText(parsed);
    assert.match(text, /^export interface Generated[A-Za-z0-9_]+\s*\{/);
    const brace = body.indexOf('{', node.name.end);
    assert.ok(brace < node.end && body[node.end - 1] === '}');
    const alias = 'export type ' + node.name.text + ' = ' + body.slice(brace, node.end) + ';';
    dataBody = dataBody.slice(0, start) + alias + dataBody.slice(node.end);
  }
  return '// Generated from checked-in JSON Schemas. Do not edit.\n' + dataBody.trim() + '\n\n' + schemas.map(schema =>
    `export type ${schema.title} = ${rejectAll(schema) ? 'never' : `GeneratedDtoCatalogue[${JSON.stringify(schema.title)}]`};`).join('\n') + '\n';
}

export { declarations };
