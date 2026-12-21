/** The kinds a type definition can declare (spec 5.9). */
export type FieldKind = 'string' | 'number' | 'boolean' | 'date' | 'list' | 'enum' | 'link' | 'links';

/**
 * One declared field. Kind `any` is core-only: a built-in field whose values vary between
 * notes (person's `responsibilities`), or a base field an extension made required. Only
 * presence is checked for it; base field values are validated by the note schema.
 */
export interface FieldSpec {
  kind: FieldKind | 'any';
  required: boolean;
  /** Allowed values, for kind `enum`; always strings. */
  values?: string[];
}

/** Where a type's body template lives. */
export type Template =
  | { kind: 'core'; path: string } // `.mesh/templates/notes/<type>.md`
  | { kind: 'brain'; path: string } // `types/<type>.md`
  | null;

export interface NoteType {
  name: string;
  origin: 'builtin' | 'extended' | 'custom';
  structural: boolean;
  description: string;
  /** Where notes of the type live, as the types block words it. */
  home: string;
  /** Declared fields beyond the required base fields (type, summary, updated). */
  fields: Map<string, FieldSpec>;
  template: Template;
}

export interface TypeProblem {
  code: 'type-definition-invalid' | 'type-template-orphan' | 'types-schema-too-old';
  /** Brain-relative POSIX path. */
  path: string;
  message: string;
}

export interface TypeSet {
  types: Map<string, NoteType>;
  /** Names of the knowledge types (built-in knowledge plus valid custom), sorted. */
  knowledge: string[];
  problems: TypeProblem[];
}
