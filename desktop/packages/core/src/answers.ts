// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// What a source answered, put in order before upstream's catalogue reads it. That reading
// is strict: a line break in one title, a name that is no text or an address it does not
// take ends the whole list with PARSE. Here a text is brought onto one line, what still
// cannot be read is left out of its entry, an entry without an id or without anything to
// call it by is left out of its list, and the rest stands. An answer of which nothing can
// be read stays an error.
import { contentUrl, publicMetadata, stableContentUrl } from '@hentai-park/api/content-model';
import { sourceContract } from '@hentai-park/source-contract';
import { HostError, SourceHost } from '@hentai-park/source-host';

type Row = Record<string, unknown>;

/** The most characters upstream takes: of a title, and of a name (also an id, a tag, a word to search for). */
const TITLE = 2048;
const NAME = 512;
const CONTROL = /[\u0000-\u001f\u007f]+/;

const isRow = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A text on one line: line breaks, tabs and other control characters, with the space around them, become one space. */
function line(text: string): string {
  return CONTROL.test(text) ? text.split(CONTROL).map((part) => part.trim()).filter(Boolean).join(' ') : text;
}

/** What something is called: the first of the texts that says anything. */
function called(max: number, ...texts: unknown[]): string | undefined {
  for (const text of texts) {
    const name = typeof text === 'string' ? line(text).slice(0, max) : '';
    if (name.trim()) return name;
  }
  return undefined;
}

/** An id goes back to the source as it came: it is taken as it stands or not at all. */
const isId = (value: unknown): value is string => typeof value === 'string' && value !== '' && value.length <= NAME && !CONTROL.test(value);

/** An address upstream takes. */
function address(value: unknown): string | undefined {
  try {
    return contentUrl(value);
  } catch {
    return undefined;
  }
}

const each = (value: unknown, max: number, read: (item: unknown) => unknown) => (Array.isArray(value) ? value.slice(0, max).flatMap((item) => read(item) ?? []) : undefined);

const names = (value: unknown) => each(value, 1000, (name) => (typeof name === 'string' ? line(name).slice(0, NAME) : undefined));

/** A tag: its text, or { name or label, keyword, ... }. */
function tag(value: unknown): unknown {
  if (!isRow(value)) return called(NAME, value);
  const name = called(NAME, value.name, value.label);
  return name && { ...value, name, keyword: typeof value.keyword === 'string' ? line(value.keyword).slice(0, NAME) : undefined };
}

/** Tags stand alone or in groups, { namespace, tags }. */
const tags = (value: unknown) => each(value, 1000, (item) => (isRow(item) && Array.isArray(item.tags) ? { ...item, tags: each(item.tags, 1000, tag) } : tag(item)));

const measure = (value: unknown, least = -Infinity) => (typeof value === 'number' && value >= least ? value : undefined);

/** Pictures: their addresses, or { url, thumbnail } with the place in a sheet of small ones. */
const pictures = (max: number) => (value: unknown) =>
  each(value, max, (picture) => {
    if (!isRow(picture)) return address(picture);
    const url = address(picture.url);
    return (
      url && {
        url,
        thumbnail: address(picture.thumbnail),
        index: Number.isInteger(picture.index) ? measure(picture.index, 0) : undefined,
        width: measure(picture.width, 1),
        height: measure(picture.height, 1),
        offsetX: measure(picture.offsetX),
        offsetY: measure(picture.offsetY),
      }
    );
  });

/** The parts of a title. When none can be read they stay as they came: upstream then refuses the page. */
function chapters(value: unknown): unknown {
  const parts = each(value, 100_000, (chapter) => (isRow(chapter) && isId(chapter.id) ? { ...chapter, title: called(TITLE, chapter.title) } : undefined));
  return parts?.length === 0 ? value : parts;
}

/** Where upstream takes a missing value but not null. */
const given = (value: unknown) => value ?? undefined;

/** The fields of an entry that are not simply one line of text. */
const FIELDS: Readonly<Record<string, (value: unknown, source: string) => unknown>> = {
  id: given,
  workId: given,
  source: given,
  description: given,
  summary: given,
  code: (value) => called(NAME, value),
  mediaKind: (value) => sourceContract.mediaKinds.find((kind) => kind === value),
  authors: names,
  actors: names,
  editions: names,
  tags,
  images: pictures(100),
  coverImages: pictures(100),
  thumbnails: pictures(10_000),
  related: (value, source) => each(value, 1000, (item) => entry(source, item)),
  chapters,
  singleChapterId: (value) => (isId(value) ? value : undefined),
};

function accepted(fields: Row): boolean {
  try {
    publicMetadata(fields);
    return true;
  } catch {
    return false;
  }
}

/** What can be read of an entry, which is called by its title or else by its code. */
function readable(source: string, value: Row): Row {
  const row: Row = { ...value, title: called(TITLE, value.title, value.workCode, value.code) };
  for (const [key, field] of Object.entries(value)) {
    if (key === 'title') continue;
    if (Object.hasOwn(FIELDS, key)) row[key] = FIELDS[key]!(field, source);
    else if (typeof field === 'string') row[key] = line(field);
  }
  const usable = accepted(row) ? () => true : (key: string) => accepted({ [key]: row[key] });
  return Object.fromEntries(Object.entries(row).filter(([key, field]) => field !== undefined && usable(key)));
}

function entry(source: string, value: unknown): Row | undefined {
  if (!isRow(value) || !isId(value.id ?? value.workId) || (value.source ?? source) !== source) return undefined;
  const row = readable(source, value);
  return row.title ? row : undefined;
}

/** A place of a chart: a film, or somebody who is named there. The plugin runtime sets `kind`. */
function place(value: unknown): Row | undefined {
  if (!isRow(value)) return undefined;
  const title = called(TITLE, value.title, value.name, value.code);
  if (!title || (value.kind === 'work' && !isId(value.workId ?? value.id))) return undefined;
  return { ...value, title, url: stableContentUrl(value.url), cover: address(value.cover) ?? address(value.avatar), avatar: undefined, keyword: called(NAME, value.keyword) };
}

/** A list: { items }, { sections: [{ items }] } or only its entries. The entries that can be read are the rows `read` gives. */
function list(answer: unknown, read: (value: unknown) => Row | undefined): unknown {
  let kept = 0;
  let lost = 0;
  const entries = (items: unknown[]) =>
    items.flatMap((item) => {
      const row = read(item);
      if (row) kept++;
      else lost++;
      return row ?? [];
    });
  const section = (value: unknown) => {
    if (isRow(value) && Array.isArray(value.items)) return { ...value, items: entries(value.items) };
    lost++;
    return [];
  };
  let result = answer;
  if (Array.isArray(answer)) result = entries(answer);
  else if (isRow(answer)) {
    const { items, sections } = answer;
    result = { ...answer, ...(Array.isArray(items) && { items: entries(items) }), ...(Array.isArray(sections) && { sections: sections.flatMap(section) }) };
  }
  if (lost > 0 && kept === 0) throw new HostError('PARSE', 'nothing in the list can be read');
  return result;
}

/** The answer of a source to one call, as upstream's catalogue can read it. */
export function readableAnswer(source: string, method: string, answer: unknown): unknown {
  switch (method) {
    case 'feed':
    case 'search':
    case 'searchLink':
    case 'metadataSearch':
      return list(answer, (value) => entry(source, value));
    case 'rankings':
      // Asked for the options of a chart, a source answers with a bare list of them.
      return isRow(answer) ? list(answer, place) : answer;
    case 'detail':
    case 'metadataDetail':
      return isRow(answer) ? readable(source, answer) : answer;
    case 'videos':
      // The streams themselves, never copies: the host knows by the object what each one needs.
      return list(answer, (stream) => (isRow(stream) && address(stream.url) ? stream : undefined));
    default:
      return answer;
  }
}

/** Upstream's plugin host, whose sources answer readably. */
export class ReadableSourceHost extends SourceHost {
  override async invoke(...call: Parameters<SourceHost['invoke']>): Promise<unknown> {
    const [manifest, , method] = call;
    return readableAnswer(manifest.key, method, await super.invoke(...call));
  }
}
