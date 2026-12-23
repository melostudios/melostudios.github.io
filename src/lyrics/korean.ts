import type { Reader } from './lyrics'

/**
 * Korean as it is really pronounced. Consonants change when they meet the next syllable, so a letter by
 * letter transcription misleads a singer. The rules come from the Standard Pronunciation of Korean.
 */
const ONSETS = [...'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ']
const VOWELS = [...'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ']
const CODAS = ['', ...'ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ']
const PAIRS: Record<string, string> = { ㄳ: 'ㄱㅅ', ㄵ: 'ㄴㅈ', ㄶ: 'ㄴㅎ', ㄺ: 'ㄹㄱ', ㄻ: 'ㄹㅁ', ㄼ: 'ㄹㅂ', ㄽ: 'ㄹㅅ', ㄾ: 'ㄹㅌ', ㄿ: 'ㄹㅍ', ㅀ: 'ㄹㅎ', ㅄ: 'ㅂㅅ' }
const ASPIRATED: Record<string, string> = { ㄱ: 'ㅋ', ㄷ: 'ㅌ', ㅂ: 'ㅍ', ㅈ: 'ㅊ' }
const TENSE: Record<string, string> = { ㄱ: 'ㄲ', ㄷ: 'ㄸ', ㅂ: 'ㅃ', ㅅ: 'ㅆ', ㅈ: 'ㅉ' }
const NASAL: Record<string, string> = { ㄱ: 'ㅇ', ㄷ: 'ㄴ', ㅂ: 'ㅁ' }
/** The seven sounds that can close a syllable. */
const CLOSED: Record<string, string> = {
  ㄲ: 'ㄱ', ㅋ: 'ㄱ', ㄳ: 'ㄱ', ㄺ: 'ㄱ', ㅅ: 'ㄷ', ㅆ: 'ㄷ', ㅈ: 'ㄷ', ㅊ: 'ㄷ', ㅌ: 'ㄷ', ㅎ: 'ㄷ',
  ㅍ: 'ㅂ', ㅄ: 'ㅂ', ㄿ: 'ㅂ', ㄼ: 'ㄹ', ㄽ: 'ㄹ', ㄾ: 'ㄹ', ㅀ: 'ㄹ', ㄵ: 'ㄴ', ㄶ: 'ㄴ', ㄻ: 'ㅁ',
}

/** Words the rules cannot guess, written so that the rules then give the right sound. */
const WORDS: [RegExp, string][] = ([
  // Compound words whose second part hardens.
  ['별빛', '별삧'], ['눈빛', '눈삧'], ['달빛', '달삧'], ['불빛', '불삧'], ['눈길', '눈낄'], ['손길', '손낄'], ['발길', '발낄'],
  ['밤길', '밤낄'], ['물결', '물껼'], ['숨결', '숨껼'], ['바람결', '바람껼'], ['꿈속', '꿈쏙'], ['맘속', '맘쏙'], ['가슴속', '가슴쏙'],
  ['눈동자', '눈똥자'], ['봄비', '봄삐'], ['강가', '강까'], ['길가', '길까'], ['술집', '술찝'], ['글자', '글짜'], ['한숨에', '한수메'],
  ['갈등', '갈뜽'], ['결정', '결쩡'], ['열정', '열쩡'], ['절대', '절때'], ['발전', '발쩐'], ['일생', '일쌩'], ['결심', '결씸'],
  ['실수', '실쑤'], ['열심', '열씸'], ['절실', '절씰'], ['활동', '활똥'], ['갈증', '갈쯩'], ['질주', '질쭈'], ['솔직', '솔찍'], ['물질', '물찔'],
  ['안고', '안꼬'], ['안다가', '안따가'],
  // A consonant appears between two words.
  ['꽃잎', '꼰닢'], ['나뭇잎', '나문닢'], ['깻잎', '깬닢'], ['풀잎', '풀맆'], ['한여름', '한녀름'], ['서울역', '서울력'], ['별일', '별릴'],
  ['무슨 일', '무슨 닐'], ['그런 일', '그런 닐'], ['이런 일', '이런 닐'], ['어떤 일', '어떤 닐'], ['할 일', '할 릴'],
  ['못 잊', '몬 닞'], ['못 일', '몬 닐'], ['옷 입', '온 닙'], ['맛없', '마덦'], ['멋없', '머덦'], ['첫인상', '처딘상'],
  // "I will …" and "that I will …" harden after ㄹ.
] as [string, string][]).map(([word, sound]) => [new RegExp(word, 'g'), sound])

interface Syllable { onset: string; vowel: string; coda: string; first: boolean; linked?: boolean }

const isHangul = (c: string) => c >= '가' && c <= '힣'
const codaOf = (c: string) => (isHangul(c) ? CODAS[(c.charCodeAt(0) - 0xac00) % 28] : '')
export const HANGUL = /[가-힣]/

/** After a verb ending in ㄹ, these words harden: 할 거야 is said 할 꺼야. */
function hardened(text: string): string {
  const harden = (c: string) => String.fromCharCode(c.charCodeAt(0) + 588) // The next onset in Unicode order.
  return text
    .replace(/([가-힣]) ([거것건걸게겁수줄데듯바])/g, (all, a: string, b: string) => (codaOf(a) === 'ㄹ' ? `${a} ${harden(b)}` : all))
    .replace(/([가-힣])(거)(?=야|예요|에요|니까|라고|다)/g, (all, a: string, b: string) => (codaOf(a) === 'ㄹ' ? a + harden(b) : all))
    .replace(/([가-힣])수록/g, (all, a: string) => (codaOf(a) === 'ㄹ' ? `${a}쑤록` : all))
    // "I promise to …", but not adverbs such as 길게, "for long".
    .replace(/([가-힣])게(?=요?(?![가-힣]))/g, (all, a: string) => (codaOf(a) === 'ㄹ' && !'길멀달들글물칠늘'.includes(a) ? `${a}께` : all))
}

function split(word: string): Syllable[] {
  return [...word].map((c, i) => {
    const n = c.charCodeAt(0) - 0xac00
    return { onset: ONSETS[Math.floor(n / 588)], vowel: VOWELS[Math.floor(n / 28) % 21], coda: CODAS[n % 28], first: i === 0 }
  })
}

/** Applies what happens between a syllable and the next one. */
function meet(a: Syllable, b: Syllable, noun: boolean) {
  const sameWord = !b.first
  const [kept, moving] = PAIRS[a.coda] ?? ['', a.coda]

  if (b.onset === 'ㅇ' && sameWord) {
    if (!a.coda || a.coda === 'ㅇ') return
    if (moving === 'ㅎ') {
      a.coda = ''
      if (kept) b.onset = kept
      return
    }
    a.coda = kept
    const soft = b.vowel === 'ㅣ' || b.vowel === 'ㅕ'
    b.onset = soft && moving === 'ㄷ' ? 'ㅈ' : soft && moving === 'ㅌ' ? 'ㅊ' : kept && moving === 'ㅅ' ? 'ㅆ' : moving
    return
  }
  if (b.onset === 'ㅎ' && a.coda) {
    const sound = sameWord ? moving : (CLOSED[a.coda] ?? a.coda)
    const stop = sound === 'ㅈ' || ASPIRATED[sound] ? sound : NASAL[CLOSED[sound]] ? CLOSED[sound] : ''
    if (stop) {
      a.coda = sameWord ? kept : ''
      b.onset = stop === 'ㄷ' && sameWord && (b.vowel === 'ㅣ' || b.vowel === 'ㅕ') ? 'ㅊ' : ASPIRATED[stop]
      return
    }
  }
  if (moving === 'ㅎ' && b.onset !== 'ㅇ') {
    if (ASPIRATED[b.onset]) {
      a.coda = kept
      b.onset = ASPIRATED[b.onset]
      return
    }
    if (b.onset === 'ㅅ') {
      a.coda = kept
      b.onset = 'ㅆ'
      return
    }
  }

  const written = a.coda
  // Verbs in ㄺ keep the ㄹ before ㄱ: 읽고 is said 일꼬.
  a.coda = written === 'ㄺ' && b.onset === 'ㄱ' && !noun ? 'ㄹ' : (CLOSED[written] ?? written)
  if (TENSE[b.onset] && (NASAL[a.coda] || /[ㄺㄼㄾㄵㄻ]/.test(written))) b.onset = TENSE[b.onset]
  if (NASAL[a.coda] && /[ㄴㅁㄹ]/.test(b.onset)) {
    a.coda = NASAL[a.coda]
    if (b.onset === 'ㄹ') b.onset = 'ㄴ'
  } else if (/[ㅁㅇ]/.test(a.coda) && b.onset === 'ㄹ') b.onset = 'ㄴ'
  else if ((a.coda === 'ㄴ' && b.onset === 'ㄹ') || (a.coda === 'ㄹ' && b.onset === 'ㄴ')) a.coda = b.onset = 'ㄹ'
  if (b.onset === 'ㅇ' && a.coda) a.linked = true
}

/** 의 is said ui at the start of a word, e when it means "of", and i elsewhere. */
const softened = (text: string) =>
  text.replace(/(?<=[가-힣])의(?![가-힣])/g, (_, at: number) => (/(거|주|회|정|동|합|강|논|문|편|호|협)$/.test(text.slice(0, at)) ? '이' : '에')).replace(/(?<=[가-힣])의/g, '이')

/** The pieces of a line: words as syllables, and the rest as it is. */
function pronounce(line: string): (Syllable[] | string)[] {
  let text = softened(hardened(line.normalize('NFC')))
  for (const [word, sound] of WORDS) text = text.replace(word, sound)
  const pieces = text.split(/([가-힣]+)/).filter(Boolean).map((piece) => (HANGUL.test(piece) ? split(piece) : piece))
  pieces.forEach((word, w) => {
    if (typeof word === 'string') return
    // Words run into each other when nothing but a space separates them.
    const next = pieces[w + 1] === ' ' ? pieces[w + 2] : undefined
    word.forEach((s, i) => {
      const after = word[i + 1] ?? (typeof next === 'object' ? next[0] : undefined)
      // 밟다 is the exception among verbs in ㄼ, and 닭 and 흙 are not verbs.
      if (s.onset === 'ㅂ' && s.vowel === 'ㅏ' && s.coda === 'ㄼ' && after && after.onset !== 'ㅇ') s.coda = 'ㅂ'
      if (after) meet(s, after, (s.onset === 'ㄷ' && s.vowel === 'ㅏ') || s.onset === 'ㅎ')
      else s.coda = CLOSED[s.coda] ?? s.coda
      if (s.onset !== 'ㅇ' && s.vowel === 'ㅢ') s.vowel = 'ㅣ'
      if (/[ㅈㅉㅊ]/.test(s.onset)) s.vowel = { ㅑ: 'ㅏ', ㅕ: 'ㅓ', ㅛ: 'ㅗ', ㅠ: 'ㅜ', ㅖ: 'ㅔ' }[s.vowel] ?? s.vowel
      if (s.vowel === 'ㅖ' && !/[ㅇㄹ]/.test(s.onset)) s.vowel = 'ㅔ'
    })
  })
  return pieces
}

/** The pronunciation, written in Korean letters. */
export const koreanSounds = (line: string): string =>
  pronounce(line).map((piece) => (typeof piece === 'string' ? piece : piece.map((s) =>
    String.fromCharCode(0xac00 + (ONSETS.indexOf(s.onset) * 21 + VOWELS.indexOf(s.vowel)) * 28 + CODAS.indexOf(s.coda))).join(''))).join('')

const table = (keys: string[], values: string) => Object.fromEntries(values.split(' ').map((v, i) => [keys[i], v === '-' ? '' : v]))
const SPELLING = {
  en: {
    onsets: table(ONSETS, 'g kk n d tt r m b pp s ss - j jj ch k t p h'),
    vowels: table(VOWELS, 'a ae ya yae eo e yeo ye o wa wae oe yo u wo we wi yu eu ui i'),
    codas: { ㄱ: 'k', ㄴ: 'n', ㄷ: 't', ㄹ: 'l', ㅁ: 'm', ㅂ: 'p', ㅇ: 'ng' },
  },
  fr: {
    onsets: table(ONSETS, 'g kk n d tt r m b pp s ss - dj tj tch k t p h'),
    vowels: table(VOWELS, 'a è ya yè o é yo yé ô wa wè wè yô ou wo wè wi you eu eui i'),
    // Doubled, or a French reader would hear a nasal vowel.
    codas: { ㄱ: 'k', ㄴ: 'nn', ㄷ: 't', ㄹ: 'l', ㅁ: 'mm', ㅂ: 'p', ㅇ: 'ng' },
  },
} satisfies Record<Reader, object>
/** Before the vowel of the next word, a final consonant is voiced. */
const LINKED: Record<string, string> = { ㄱ: 'g', ㄷ: 'd', ㅂ: 'b', ㄹ: 'r' }

/** One syllable per note, separated by hyphens: 사랑해요 gives sa-rang-hae-yo. */
export function spellKorean(line: string, reader: Reader): string {
  const { onsets, vowels, codas } = SPELLING[reader]
  return pronounce(line).map((piece) => typeof piece === 'string' ? piece : piece.map((s, i) => {
    let onset = onsets[s.onset]
    if (s.onset === 'ㄹ' && piece[i - 1]?.coda === 'ㄹ') onset = 'l'
    if (s.onset === 'ㅅ' && /[ㅣㅑㅕㅛㅠㅒㅖㅟ]/.test(s.vowel)) onset = reader === 'fr' ? 'ch' : 'sh'
    let vowel = vowels[s.vowel]
    if (/^[sc]h$/.test(onset) && s.vowel !== 'ㅣ') vowel = vowel.replace(/^y/, '')
    if (reader === 'fr' && onset === 'g' && /^[eéèiy]/.test(vowel)) onset = 'gu'
    const coda = codas[s.coda as keyof typeof codas] ?? ''
    return onset + vowel + (s.linked ? LINKED[s.coda] ?? coda : coda)
  }).join('-')).join('')
}
