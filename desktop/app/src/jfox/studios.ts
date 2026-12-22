// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// Maps real JAV catalogue code prefixes (e.g. SNOS, IPZZ, MIDV) to their canonical
// studio/producer names and provides representative search prefixes for live lookup.
// Never maps test/fixture prefixes (MOCK, JFX, TEST, DEMO, FAKE).
//
// Sources write a studio in several ways (`E-BODY`, `ebody`): names are looked up in the
// form @jfox/names compares.
//
// Pure functions; this module does not import 'electron'.
import { foldName } from './libs.js';

interface StudioSpec {
  readonly studio: string;
  readonly prefixes: readonly string[];
  readonly searchPrefixes: readonly string[];
}

const STUDIO_SPECS: readonly StudioSpec[] = [
  { studio: 'S1 NO.1 STYLE', prefixes: ['SONE', 'SNOS', 'SSIS', 'SSNI', 'SNIS', 'SOE', 'ONSD'], searchPrefixes: ['SONE', 'SNOS'] },
  { studio: 'IdeaPocket', prefixes: ['IPZZ', 'IPX', 'IPZ', 'IPIT', 'IDBD', 'SUPD'], searchPrefixes: ['IPZZ', 'IPX'] },
  {
    studio: 'MOODYZ',
    prefixes: ['MIDV', 'MIDA', 'MIDE', 'MIDD', 'MIAA', 'MIAB', 'MIAD', 'MIAE', 'MIMK', 'MIRD', 'MIFD', 'MIZD', 'MIZ'],
    searchPrefixes: ['MIDV', 'MIDA'],
  },
  { studio: 'Madonna', prefixes: ['JUR', 'JUQ', 'JUL', 'JUY', 'JUX', 'ROE', 'URE', 'JUSD'], searchPrefixes: ['JUR', 'JUQ'] },
  { studio: 'Prestige', prefixes: ['ABF', 'ABW', 'ABP', 'ABS', 'BGN', 'CHN', 'SGA', 'PPT', 'DOCP'], searchPrefixes: ['ABF', 'ABW'] },
  {
    studio: 'SOD Create',
    prefixes: ['START', 'STARS', 'SDDE', 'SDMU', 'SDNM', 'SDJS', 'SDAB', 'SDAM', 'SDMM', 'SVDVD', 'MOGI'],
    searchPrefixes: ['START', 'STARS'],
  },
  { studio: 'Faleno', prefixes: ['FNS', 'FSDSS', 'FLNS', 'FADSS', 'FSDS'], searchPrefixes: ['FNS', 'FSDSS'] },
  { studio: 'Premium', prefixes: ['PRED', 'PRTD', 'PGD', 'PBD'], searchPrefixes: ['PRED'] },
  { studio: 'Attackers', prefixes: ['ADN', 'SAME', 'ATID', 'SHKD', 'RBD', 'RBK', 'YUJ'], searchPrefixes: ['ADN', 'SAME'] },
  { studio: 'E-BODY', prefixes: ['EBWH', 'EYAN', 'EBOD', 'MKCK'], searchPrefixes: ['EBWH', 'EYAN'] },
  { studio: 'Kawaii*', prefixes: ['CAWD', 'KAWD', 'KWBD'], searchPrefixes: ['CAWD'] },
  { studio: 'Fitch', prefixes: ['JUFE', 'JUNY', 'JUFD', 'JFB'], searchPrefixes: ['JUFE'] },
  { studio: 'Das!', prefixes: ['DASS', 'DASD'], searchPrefixes: ['DASS', 'DASD'] },
  { studio: 'Wanz Factory', prefixes: ['WAAA', 'WANZ', 'BMW'], searchPrefixes: ['WAAA'] },
  { studio: 'Oppai', prefixes: ['PPPE', 'PPPD', 'PPSD'], searchPrefixes: ['PPPE'] },
  { studio: 'Honnaka', prefixes: ['HMN', 'HND', 'HNDS'], searchPrefixes: ['HMN', 'HND'] },
  { studio: 'Tameike Goro', prefixes: ['MEYD', 'MDYD'], searchPrefixes: ['MEYD'] },
  { studio: 'Muku', prefixes: ['MUDR', 'MUM'], searchPrefixes: ['MUDR'] },
  { studio: 'Bi', prefixes: ['CJOD', 'BLK', 'BF'], searchPrefixes: ['CJOD'] },
  { studio: 'Dahlia', prefixes: ['DLDSS'], searchPrefixes: ['DLDSS'] },
  { studio: 'KM Produce', prefixes: ['MKMP', 'MDBK', 'MISM', 'REAL', 'BAZX'], searchPrefixes: ['MKMP'] },
  { studio: 'Hunter', prefixes: ['HUNTC', 'HUNTB', 'HUNTA'], searchPrefixes: ['HUNTC'] },
  { studio: 'Maxing', prefixes: ['MXGS'], searchPrefixes: ['MXGS'] },
  { studio: 'Alice Japan', prefixes: ['DVAJ', 'DV'], searchPrefixes: ['DVAJ'] },
  { studio: 'MGS / Shirouto', prefixes: ['SIRO', 'GANA', 'MIUM', 'LUXU', 'NTK', 'ARA', 'MAAN', 'JAC', 'OREC'], searchPrefixes: ['SIRO'] },
];

const PREFIX_TO_STUDIO = new Map<string, string>();
/** Folded name → studio. */
const NAME_TO_STUDIO = new Map<string, StudioSpec>();

for (const spec of STUDIO_SPECS) {
  NAME_TO_STUDIO.set(foldName('studio', spec.studio), spec);
  for (const prefix of spec.prefixes) {
    PREFIX_TO_STUDIO.set(prefix, spec.studio);
  }
}

export const KNOWN_STUDIOS: readonly string[] = STUDIO_SPECS.map((spec) => spec.studio);

/**
 * Infers a canonical studio name from a real catalogue code (e.g. `SNOS-458` -> `S1 NO.1 STYLE`,
 * `200GANA-123` -> `MGS / Shirouto`). Returns `null` for unknown or test/fixture codes.
 */
export function inferStudioFromCode(code: string | null | undefined): string | null {
  if (typeof code !== 'string') return null;
  const trimmed = code.trim();
  if (!trimmed) return null;
  const match = /^(?:\d+)?([A-Za-z]+)-/.exec(trimmed);
  if (!match) return null;
  const prefix = match[1]!.toUpperCase();
  return PREFIX_TO_STUDIO.get(prefix) ?? null;
}

/** The studio of the table that is written like this in some spelling, as the table writes it. */
export function knownStudio(name: string): string | null {
  return NAME_TO_STUDIO.get(foldName('studio', name))?.studio ?? null;
}

/** Primary live search code prefixes for a studio, in any spelling, or `null` when unmapped. */
export function studioSearchPrefixes(studio: string): readonly string[] | null {
  return NAME_TO_STUDIO.get(foldName('studio', studio))?.searchPrefixes ?? null;
}
