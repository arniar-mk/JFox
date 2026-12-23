import type { Filter } from '../types';
import { eat, latinStart, sticky, type Found, type Rule } from './shared';

/*
 * How much is spoken: 对白多一点, 台词少, 几乎没有对白, 话痨, more dialogue,
 * mucho diálogo; and the same as a wish about the order: 对白最多, 按对白排序,
 * las de más diálogo.
 *
 * The subject is always a word for speech (对白, 台词, 对话, 话). 剧情 is a
 * genre: 剧情多 and 剧情向 never land here.
 */

const SPEECH = '(?:对白|台词|对话)';
const MEASURE = '的?(?:数量|占比|比例|比重|密度|含量|量)';
const AMOUNT = `(?:${MEASURE})?`;
const DEGREE =
  '(?: ?(?:应该|要|得|会|是))?(?: ?(?:尽可能|比较|相对|稍微|稍稍|略微|较为|尽量|非常|特别|超级|稍|略|较|很|更|挺|蛮|偏|太|超|巨|极|越|要))?';
const MUCH = '(?:密集|丰富|充足|很足|较多|多(?!少)|密)';
const LITTLE = '(?:稀少|稀疏|不多|不密|很少|较少|少|稀)';
const A_BIT = '(?: ?(?:一点点|一点|一些|点儿|点|些))?';
const TAIL = `${A_BIT}(?:越好)?`;
const EN_SPEECH = '(?:dialogue|dialog|talking|talk|conversation|dialogos?)';

const MOST = sticky(
  `${SPEECH}${AMOUNT} ?最(?:密集|丰富|多|密|高|大)|(?:按照?|根据) ?${SPEECH}${AMOUNT}(?:多少)? ?(?:(降序)|排序|排列|排)?|${SPEECH}${AMOUNT} ?(?:从多到少|由多到少|多的(?:在前|优先|排前面?)|降序)`,
);
const LEAST = sticky(
  `${SPEECH}${AMOUNT} ?最(?:稀少|稀疏|少|稀|低|小)|${SPEECH}${AMOUNT} ?(?:从少到多|由少到多|少的(?:在前|优先|排前面?)|升序)`,
);
const ORDER_TAIL = sticky(String.raw`(?: ?的)? ?(?:优先|在前面?|排前面?|排在前面|排最前|放前面|排序)`);
/** "más diálogo" is both more and most: with an article (las de más diálogo) it is the most. */
const EN_MOST = sticky(
  `most ${EN_SPEECH}(?![a-z])|(?:sort(?:ed)? |order(?:ed)? )?by (?:dialogue|dialog)(?![a-z])|(?:el|las?|los) (?:de|con) mas dialogos?(?![a-z])|(?:orden(?:ar|ad[oa]s?) )?por dialogos?(?![a-z])`,
);
const EN_LEAST = sticky(`least ${EN_SPEECH}(?![a-z])`);

const SAID = sticky(`${SPEECH}${DEGREE} ?(?:(${LITTLE})|${MUCH})${TAIL}`);
/** With a word for the measure, 高 and 大 count too: 对白占比高, 对白量大. */
const MEASURED = sticky(
  `${SPEECH}${MEASURE}${DEGREE} ?(?:(稀少|不多|不高|不大|很少|较少|少|低|小)|较多|多(?!少)|高|大)${TAIL}`,
);
const MAINLY = sticky(`${SPEECH}(?:为主|居多|驱动|向)|(?:以|重|主打|偏重|侧重|注重) ?${SPEECH}(?:为主)?`);
const MUCH_OF = sticky(`(?:更多|很多|许多|较多|大量|大段|满满的?|充满|全是|都是|密集的?) ?的?${SPEECH}`);
const MORE_OF = sticky(`多${A_BIT} ?的?${SPEECH}`);
const LITTLE_OF = sticky(`(?:更少|很少|较少|极少|少量|少许|少有) ?的?${SPEECH}`);
const LESS_OF = sticky(`少${A_BIT} ?的?${SPEECH}`);
/**
 * 没有对白, 几乎没对白. Not before a degree: 不要对白多的 is a negation of 对白多
 * (the look-ahead, and `degreeAt` for a degree after a space).
 */
const HARDLY = sticky(
  `(?:基本上|几乎|基本|差不多|完全|全程|通篇)? ?(?:没有什么|没有多少|没有太多|不怎么有|没有|没什么|没啥|没多少|没太多|不要有|不要|不带|别有|没|无|零) ?${SPEECH}(?!(?:数量|含量|占比|比例|比重|密度|为主|比较|多|少|密|稀|很|太|较|更|最|量|不|越))`,
);
const TALKS = sticky(`话 ?(?:比较|特别|非常|很|太|挺|蛮|超)? ?(?:(少|不多)|多(?!少)|密)${TAIL}`);
const TALKER = sticky('话痨|(?:很|特别|非常|比较)?(?:爱|能)(?:说话|讲话|聊天)');
const SILENT = sticky('(?:不怎么|不太|很少|几乎不|基本不|不爱|不) ?(?:说话|讲话)|沉默寡言|寡言少语');

const EN_MUCH = sticky(
  `(?:(?:lots|plenty|a lot) of|heavy on|much|more|heavy|dense|constant) ${EN_SPEECH}(?![a-z])|(?:dialogue|dialog|talk)[- ]?(?:heavy|rich|dense|driven)(?![a-z])|(?:talky|talkative|chatty|wordy)(?![a-z])|(?:mas|muchos?|bastantes?) dialogos?(?![a-z])`,
);
const EN_LITTLE = sticky(
  `(?:little|less|few|minimal|light on|not much|sparse|barely any|hardly any|almost no|no|without|low) ${EN_SPEECH}(?![a-z])|(?:dialogue|dialog)[- ]?(?:light|sparse|free)(?![a-z])|(?:menos|pocos?|(?:casi )?sin) dialogos?(?![a-z])`,
);

/** A phrase about how much is spoken starts at `p` (对白 多, 对白比较少, 对白最多) and goes on past `after`. */
function degreeAt(text: string, p: number, after: number): boolean {
  for (const re of [SAID, MEASURED, MAINLY, MOST, LEAST]) {
    const m = eat(re, text, p);
    if (m && p + m[0].length > after) return true;
  }
  return false;
}

const HIGH: Filter = { type: 'dialogue', level: 'high' };
const LOW: Filter = { type: 'dialogue', level: 'low' };

/** 按对白排序, "by dialogue": a key and no direction, read as most dialogue first. */
const undirected = (m: RegExpExecArray): boolean =>
  /^(?:按|根据|sort|order|by|orden|por)/u.test(m[0]) && m[1] === undefined;

function order(text: string, end: number, direction: 'asc' | 'desc', assumed = false): Found {
  const tail = eat(ORDER_TAIL, text, end);
  return {
    end: tail ? end + tail[0].length : end,
    filters: [{ type: 'sort', by: 'dialogue', order: direction }],
    fixed: true,
    ...(assumed ? { assumed: 'order' as const } : {}),
  };
}

export const dialogueAt: Rule = (env, p, boundary) => {
  const text = env.text;

  if (text.charAt(p) <= 'z') {
    if (!latinStart(text, p)) return null;
    let m = eat(EN_MOST, text, p);
    if (m) return order(text, p + m[0].length, 'desc', undirected(m));
    m = eat(EN_LEAST, text, p);
    if (m) return order(text, p + m[0].length, 'asc');
    m = eat(EN_MUCH, text, p);
    if (m) return { end: p + m[0].length, filters: [HIGH] };
    m = eat(EN_LITTLE, text, p);
    return m ? { end: p + m[0].length, filters: [LOW] } : null;
  }

  let m = eat(LEAST, text, p);
  if (m) return order(text, p + m[0].length, 'asc');
  m = eat(MOST, text, p);
  if (m) return order(text, p + m[0].length, 'desc', undirected(m));

  m = eat(SAID, text, p) ?? eat(MEASURED, text, p);
  if (m) return { end: p + m[0].length, filters: [m[1] !== undefined ? LOW : HIGH] };
  m = eat(MAINLY, text, p) ?? eat(MUCH_OF, text, p);
  if (m) return { end: p + m[0].length, filters: [HIGH] };
  m = eat(LITTLE_OF, text, p);
  if (m) return { end: p + m[0].length, filters: [LOW] };
  m = eat(HARDLY, text, p);
  // The subject is the last two characters (对白, 台词, 对话).
  if (m && !degreeAt(text, p + m[0].length - 2, p + m[0].length)) return { end: p + m[0].length, filters: [LOW] };

  // One-character subjects and quantities: only where a phrase can start.
  if (!boundary) return null;
  m = eat(MORE_OF, text, p);
  if (m) return { end: p + m[0].length, filters: [HIGH] };
  m = eat(LESS_OF, text, p);
  if (m) return { end: p + m[0].length, filters: [LOW] };
  m = eat(TALKS, text, p);
  if (m) return { end: p + m[0].length, filters: [m[1] !== undefined ? LOW : HIGH] };
  m = eat(TALKER, text, p);
  if (m) return { end: p + m[0].length, filters: [HIGH] };
  m = eat(SILENT, text, p);
  return m ? { end: p + m[0].length, filters: [LOW] } : null;
};
