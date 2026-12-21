/*
 * @jfox/codes: catalogue codes as identity. Everything a consumer may
 * import is exported from this file. See README.md for the rules.
 */
export type {
  CatalogueCode,
  ContentId,
  ContentIdLinks,
  Cut,
  IgnoredPart,
  IgnoredReason,
  ParseNote,
  ParseOptions,
  ParsedCode,
  Span,
  Variant,
  VariantEvidence,
  VariantFlag,
} from './types';
export {
  CONTENT_ID_KEY_PREFIX,
  contentIdKey,
  extractCode,
  extractCodes,
  formatCode,
  normalizeCode,
  parseCode,
} from './parse';
export {
  PLAIN_VARIANT,
  compareVariants,
  isPlainVariant,
  makeVariant,
  variantFromEvidence,
  variantKey,
} from './variant';
export {
  collectLinks,
  compareCodes,
  contentIdOfKey,
  groupByWork,
  reconcileParts,
  relateCodes,
  sameVariant,
  sameWork,
  workKey,
  type CodeLike,
  type CodeRelation,
  type IdentityOptions,
  type WorkGroup,
  type WorkGrouping,
  type WorkMember,
} from './identity';
export {
  createPersonIndex,
  foldName,
  type AliasKind,
  type Person,
  type PersonAlias,
  type PersonIndex,
  type PersonIssue,
  type PersonIssueCode,
  type PersonMatch,
} from './people';
export { normalizeText, type NormalizedText } from './normalize';
export { STOP_LABELS } from './tables';
