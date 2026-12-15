// How many columns a character takes in a terminal. Shared by the server's screen model and the page.

/** East Asian wide and full-width characters, and emoji that are drawn as pictures. */
const WIDE = /^(?:[\u1100-\u115f\u2329\u232a\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\ua960-\ua97f\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff01-\uff60\uffe0-\uffe6]|\p{Emoji_Presentation}|[\u{1f200}-\u{1f265}\u{20000}-\u{3fffd}])/u;
/** Accents and other marks drawn onto the character before them. */
const MARK = /^\p{M}/u;
/** Characters that draw nothing, or change the order others are drawn in: they could make a command look like another one. */
const UNSEEN = /^(?:\p{Cf}|[\u2028\u2029\u115f\u1160\u3164\uffa0])/u;

export const isUnseen = (ch: string) => UNSEEN.test(ch);
export const charWidth = (ch: string) => (ch >= " " && ch <= "~" ? 1 : MARK.test(ch) || UNSEEN.test(ch) ? 0 : WIDE.test(ch) ? 2 : 1);
/** A character put together from several (an emoji with a skin tone, a family, a flag) takes two columns, as Claude Code counts it. */
const JOINED = /\p{Emoji_Modifier}|\u200d|\ufe0f|^\p{Regional_Indicator}{2}/u;
const parts = new Intl.Segmenter("en", { granularity: "grapheme" });
export function columns(text: string) {
  if (/^[ -~]*$/.test(text)) return text.length;
  let n = 0;
  for (const { segment } of parts.segment(text)) {
    if (JOINED.test(segment) && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(segment)) n += 2;
    else for (const ch of segment) n += charWidth(ch);
  }
  return n;
}

/**
 * Every character is one that all terminals count alike. With any other (accents of their own, joined or recent
 * emoji, rare symbols) the words after it can be drawn in the wrong place, and one could cover another.
 */
const CERTAIN = /^(?:[ -~\u00a0-\u00ac\u00ae-\u02ff\u0370-\u0377\u037a-\u037f\u0384-\u03ff\u0400-\u0482\u048a-\u052f\u05d0-\u05ea\u0621-\u064a\u10d0-\u10ff\u1e00-\u1eff\u2010-\u2027\u2030-\u205e\u20a0-\u20bf\u2122\u2190-\u21ff\u2200-\u22ff\u2500-\u25fc\u2605\u2606\u276f\u3001-\u3029\u3041-\u3096\u30a1-\u30fa\u30fc\u4e00-\u9fff\uac00-\ud7a3\uff01-\uff5e]|(?=\p{Emoji_Presentation})[\u{2600}-\u{27bf}\u{1f300}-\u{1f3fa}\u{1f400}-\u{1f64f}\u{1f680}-\u{1f6cf}\u{1f910}-\u{1f96b}]|[\u2610-\u2612\u2713-\u2718])*$/u;
export const certain = (text: string) => CERTAIN.test(text);
