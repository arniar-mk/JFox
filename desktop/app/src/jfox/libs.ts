// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// The repository's own libraries the backend uses (spec M8 7.4), from their Node bundles
// in app/shared/ (scripts/build-shared-libs.mjs: @jfox/codes, @jfox/names and
// @jfox/subtitle-core, bundled with esbuild, declarations beside them). The UI imports the
// same sources, so a code or a name is the same one on both sides.
//
// This module does not import 'electron'.
import { readFileSync } from 'node:fs';

export { normalizeCode, parseCode } from '../../shared/codes/index.js';
export {
  cleanName,
  createNameIndex,
  foldName,
  foldTyped,
  genreConcept,
  genreLabel,
  genreWords,
  groupKey,
  isNobody,
  nameParts,
  shownName,
  type NameGroup,
  type NameKind,
} from '../../shared/names/index.js';
export {
  MAX_FILE_BYTES,
  MAX_LINE_HITS,
  createImportedPackage,
  dialogueShare,
  foldText,
  guessLanguage,
  parseSubtitles,
  searchCues,
  shareHits,
  type Cue,
  type Diagnostic,
  type LanguageCode,
  type ParsedCue,
  type SubtitlePackage,
  type SubtitleTrack,
} from '../../shared/subtitle-core/index.js';

/** SHA-256 of the @jfox/codes bundle (written beside it): a change re-keys the title index. */
export function codesHash(): string {
  return readFileSync(new URL('../../shared/codes/index.js.sha256', import.meta.url), 'utf8').trim();
}
