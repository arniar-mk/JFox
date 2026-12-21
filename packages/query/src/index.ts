/*
 * @jfox/query: the public surface of the library. Everything a consumer may
 * import is exported from this file; the code is in the files beside it.
 */
export type {
  Assumption,
  Conflict,
  ConflictReason,
  ContentKind,
  Filter,
  FilterType,
  InterpretContext,
  Interpretation,
  Interpreter,
  LanguageCode,
  Locale,
  RuleInterpreter,
  SimilarRef,
  SortKey,
  SortOrder,
  Span,
  Token,
  TokenMeta,
  Vocabulary,
  VocabularyEntry,
} from './types';
export { RULES, createRuleInterpreter } from './interpret';
export { chain, toFilter, type ChainOptions } from './chain';
export { phraseOf, requestOf } from './phrase';
export { MAX_CONFLICTS, filterKey, findConflicts, sameFilter } from './conflicts';
export { ABOUT_MINUTES } from './rules/runtime';
