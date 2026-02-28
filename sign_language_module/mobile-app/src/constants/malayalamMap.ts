export const MALAYALAM_WORD_MAP: Record<string, string> = {
  Happy: 'സന്തോഷം',
  You: 'നീ',
  Sorry: 'ക്ഷമിക്കണം',
};

export const MALAYALAM_PHRASE_MAP: Record<string, string> = {
  'You|Sorry': 'നീ ക്ഷമിക്കണം',
};

export function signsToMalayalam(signs: string[]): string {
  if (signs.length === 0) {
    return '';
  }

  const phraseKey = signs.join('|');
  if (MALAYALAM_PHRASE_MAP[phraseKey]) {
    return MALAYALAM_PHRASE_MAP[phraseKey];
  }

  return signs.map((sign) => MALAYALAM_WORD_MAP[sign] ?? sign).join(' ');
}
