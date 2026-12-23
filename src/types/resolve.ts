import { BASE_FIELDS, BUILTIN_TYPES, hasRelations, RELATION_FIELDS, REQUIRED_BASE_FIELDS, tableFor, type BuiltinType } from './builtin.js';
import { parseDefinition } from './definition.js';
import type { FieldSpec, NoteType, Template, TypeProblem, TypeSet } from './model.js';

const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const TYPES_DIR = 'types/';

export interface ResolveInput {
  schema: number;
  brainType: 'personal' | 'shared';
  /** `types/<name>.yaml` to its text. */
  typeFiles: ReadonlyMap<string, string>;
  /** Every brain-relative file and folder under `types/`. */
  typesEntries: readonly string[];
}

const corePath = (name: string): string => `.mesh/templates/notes/${name}.md`;

function fromBuiltin(b: BuiltinType, template: Template): NoteType {
  return {
    name: b.name,
    origin: 'builtin',
    structural: b.structural,
    description: b.description,
    home: b.home,
    fields: new Map(Object.entries(b.fields).map(([k, v]) => [k, { ...v }])),
    template,
  };
}

type Declared = { kind?: FieldSpec['kind']; required?: boolean; values?: string[] };

/** A field spec from a declaration that has a kind. */
function fieldSpec(d: Declared & { kind: FieldSpec['kind'] }): FieldSpec {
  const spec: FieldSpec = { kind: d.kind, required: d.required ?? false };
  if (d.values !== undefined) spec.values = d.values;
  return spec;
}

/** Fields of a custom type, or the reason the definition is invalid. */
function customFields(declared: [string, Declared][], schema: number): Map<string, FieldSpec> | string {
  const fields = new Map<string, FieldSpec>();
  for (const [name, d] of declared) {
    if (BASE_FIELDS.includes(name)) return `field ${name} is a base field of every note and cannot be declared by a custom type`;
    if (hasRelations(schema) && RELATION_FIELDS.includes(name)) return `field ${name} is a core relation of every knowledge type and cannot be declared by a custom type`;
    if (d.kind === undefined) return `field ${name} needs a kind`;
    fields.set(name, fieldSpec({ ...d, kind: d.kind }));
  }
  if (hasRelations(schema)) for (const name of RELATION_FIELDS) fields.set(name, { kind: 'links', required: false });
  return fields;
}

/** The built-in type's fields extended with `declared`, or the reason the extension is invalid. */
function extendFields(base: ReadonlyMap<string, FieldSpec>, declared: [string, Declared][], schema: number): Map<string, FieldSpec> | string {
  const fields = new Map([...base].map(([k, v]) => [k, { ...v }]));
  for (const [name, d] of declared) {
    if (REQUIRED_BASE_FIELDS.includes(name)) return `field ${name} is a required base field of every note and cannot be redefined`;
    if (BASE_FIELDS.includes(name)) {
      if (d.kind !== undefined) return `field ${name} is a base field; an extension can only set required: true on it, without a kind`;
      // The note schema validates base field values; the entry only records that the field is required.
      if (d.required === true) fields.set(name, { kind: 'any', required: true });
      continue;
    }
    const have = fields.get(name);
    if (hasRelations(schema) && have !== undefined && RELATION_FIELDS.includes(name) && have.kind === 'links') {
      if (d.kind !== undefined) return `field ${name} is a core relation; an extension can only set required: true on it, without a kind`;
      if (d.required === true) have.required = true;
      continue;
    }
    if (have === undefined) {
      if (d.kind === undefined) return `field ${name} needs a kind`;
      fields.set(name, fieldSpec({ ...d, kind: d.kind }));
      continue;
    }
    if (d.kind !== undefined && d.kind !== have.kind) return `field ${name} is a ${have.kind} field of the built-in type; an extension cannot change its kind`;
    if (d.kind === 'enum' && JSON.stringify(d.values) !== JSON.stringify(have.values)) return `field ${name}: an extension cannot change the values of a built-in field`;
    if (have.required && d.required === false) return `field ${name} is required by the built-in type; an extension cannot make it optional`;
    if (d.required === true) have.required = true;
  }
  return fields;
}

/** Resolves the types that apply in a brain: the built-ins of its schema plus its own definitions. */
export function resolveTypes(i: ResolveInput, builtins: Readonly<Record<number, readonly BuiltinType[]>> = BUILTIN_TYPES): TypeSet {
  const table = tableFor(i.schema, builtins);
  const problems: TypeProblem[] = [];
  const types = new Map<string, NoteType>();
  const withTemplate = (b: BuiltinType): NoteType => fromBuiltin(b, { kind: 'core', path: corePath(b.name) });
  for (const b of table) types.set(b.name, withTemplate(b));
  const result = (): TypeSet => ({
    types,
    knowledge: [...types.values()].filter((t) => !t.structural).map((t) => t.name).sort(),
    problems,
  });

  if (i.schema < 2) {
    if (i.typesEntries.length > 0 || i.typeFiles.size > 0) {
      problems.push({ code: 'types-schema-too-old', path: 'types', message: 'type definitions need brain schema 2; the files in types/ are ignored' });
    }
    return result();
  }

  const invalid = (path: string, message: string): void => void problems.push({ code: 'type-definition-invalid', path, message });
  const templates = new Set<string>();
  const declared = new Set<string>();
  for (const entry of [...i.typesEntries].sort()) {
    if (!entry.startsWith(TYPES_DIR)) continue;
    const rest = entry.slice(TYPES_DIR.length);
    if (rest.includes('/')) invalid(entry, `${entry}: types/ is a flat folder; subfolders are not allowed`);
    else if (rest.endsWith('.yaml')) declared.add(rest.slice(0, -'.yaml'.length));
    else if (rest === 'README.md') continue;
    else if (rest.endsWith('.md') && KEBAB.test(rest.slice(0, -3))) templates.add(rest.slice(0, -3));
    else if (rest.endsWith('.md')) invalid(entry, `${entry}: a type name is lowercase kebab-case`);
    else invalid(entry, `${entry}: types/ holds README.md, <name>.yaml and <name>.md only`);
  }

  const defined = new Set<string>();
  for (const [path, text] of [...i.typeFiles].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const file = path.slice(TYPES_DIR.length);
    const name = file.replace(/\.yaml$/, '');
    defined.add(name);
    if (!KEBAB.test(name)) {
      invalid(path, `${path}: a type name is lowercase kebab-case`);
      continue;
    }
    const builtin = table.find((b) => b.name === name);
    if (builtin !== undefined && (builtin.extendable === 'no' || (builtin.extendable === 'personal-only' && i.brainType !== 'personal'))) {
      invalid(path, `${path}: ${name} is a built-in type; ${builtin.extendable === 'no' ? 'structural types cannot be extended' : 'person is extended in the personal brain only'}`);
      continue;
    }
    const def = parseDefinition(text, { extension: builtin !== undefined });
    if (!def.ok) {
      invalid(path, `${path}: ${def.message}`);
      continue;
    }
    const tooNew = def.fields.find(([, d]) => d.kind === 'links');
    if (tooNew !== undefined && i.schema < 3) {
      invalid(path, `${path}: field ${tooNew[0]}: kind links needs brain schema 3`);
      continue;
    }
    const brainTemplate: Template = templates.has(name) ? { kind: 'brain', path: `${TYPES_DIR}${name}.md` } : null;
    if (builtin !== undefined) {
      const fields = extendFields(withTemplate(builtin).fields, def.fields, i.schema);
      if (typeof fields === 'string') invalid(path, `${path}: ${fields}`);
      else types.set(name, { ...withTemplate(builtin), origin: 'extended', fields, template: brainTemplate ?? { kind: 'core', path: corePath(name) } });
    } else {
      const fields = customFields(def.fields, i.schema);
      if (typeof fields === 'string') invalid(path, `${path}: ${fields}`);
      else types.set(name, { name, origin: 'custom', structural: false, description: def.description ?? '', home: 'an area or `notes/`', fields, template: brainTemplate });
    }
  }

  for (const name of [...templates].sort()) {
    const builtin = table.find((b) => b.name === name);
    const path = `${TYPES_DIR}${name}.md`;
    if (builtin?.structural) {
      invalid(path, `${path}: structural types keep the core's templates; ${name} cannot have a brain template`);
    } else if (builtin !== undefined) {
      const t = types.get(name);
      if (t !== undefined && t.origin === 'builtin') t.template = { kind: 'brain', path };
    } else if (!defined.has(name) && !declared.has(name)) {
      problems.push({ code: 'type-template-orphan', path, message: `${path} has no type definition; add types/${name}.yaml or remove it` });
    }
  }
  return result();
}
