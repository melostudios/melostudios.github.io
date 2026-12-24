import { afterEach, describe, expect, it, vi } from 'vitest'
// @ts-expect-error The app does not use the types of Node.
import { readFileSync } from 'node:fs'
import { openJapanese } from '../src/lyrics/dictionaries'
import { spellJapanese } from '../src/lyrics/japanese'
import { spellByRules } from '../src/lyrics/european'
import { spellEnglish } from '../src/lyrics/english'
import { findLyrics, rank, readAnswer, songWords, type FoundLyrics } from '../src/lyrics/find'
import { spellFrench } from '../src/lyrics/french'
import { guessLanguage, lineAt, parseLyrics, readText, setSound, setTime, shiftTimes, withText, type LyricLine } from '../src/lyrics/lyrics'
import { pronounceLines } from '../src/lyrics/phonetics'
import { newProject, parseProject, toStored } from '../src/studio/model'
import { koreanSounds, spellKorean } from '../src/lyrics/korean'

const table = (text: string) => text.trim().split('\n').map((line) => line.trim().split(' = '))

describe('Korean pronunciation', () => {
  // Examples of the Standard Pronunciation of Korean, and words that are common in songs.
  it.each(table(`
    있다 = 읻따
    먹는 = 멍는
    좋다 = 조타
    같이 = 가치
    합니다 = 함니다
    신라 = 실라
    독립 = 동닙
    꽃잎 = 꼰닙
    못해 = 모태
    않아요 = 아나요
    괜찮아 = 괜차나
    없어요 = 업써요
    읽어요 = 일거요
    밝게 = 발께
    밝다 = 박따
    닭과 = 닥꽈
    값이 = 갑씨
    닫혀 = 다처
    묻히다 = 무치다
    축하해 = 추카해
    좋아해 = 조아해
    좋아하는 = 조아하는
    어떻게 = 어떠케
    옷이 = 오시
    밖에 = 바께
    앉아 = 안자
    앉다 = 안따
    많이 = 마니
    심리 = 심니
    국물 = 궁물
    십리 = 심니
    설날 = 설랄
    학교 = 학꾜
    갔다 = 갇따
    희망 = 히망
    나의 = 나에
    거의 = 거이
    의자 = 의자
    여덟 = 여덜
    넓다 = 널따
    밟다 = 밥따
    밟아 = 발바
    핥아 = 할타
    읊다 = 읍따
    굳이 = 구지
    붙여 = 부처
    놓고 = 노코
    놓는 = 논는
    잃는 = 일른
    끝나 = 끈나
    빛나 = 빈나
    맛있어 = 마시써
    맛없어 = 마덥써
    못 가 = 몯 까
    못 해 = 모 태
    옷 안 = 옫 안
    할 거야 = 할 꺼야
    할게 = 할께
    길게 = 길게
    볼 수 = 볼 쑤
    내 맘 같아 = 내 맘 가타
    한국어 = 한구거
    일요일 = 이료일
    서울역 = 서울력
    듣는다 = 든는다
    갈등 = 갈뜽
    전화 = 전화
    못 잊어 = 몬 니저
    별빛이 = 별삐치
    사랑, 노래 = 사랑, 노래
  `))('%s is said %s', (word, sound) => expect(koreanSounds(word)).toBe(sound))

  it('is written for the reader, one syllable per note', () => {
    expect(spellKorean('사랑해요', 'en')).toBe('sa-rang-hae-yo')
    expect(spellKorean('사랑해요', 'fr')).toBe('sa-rang-hè-yô')
    expect(spellKorean('괜찮아, 시작!', 'en')).toBe('gwaen-cha-na, shi-jak!')
    expect(spellKorean('기억은 그대', 'fr')).toBe('gui-o-gueunn gueu-dè')
    expect(spellKorean('옷 안', 'en')).toBe('od an')
    expect(spellKorean('빨리 빨리', 'en')).toBe('ppal-li ppal-li')
  })
})

describe('Japanese pronunciation', async () => {
  const words = await openJapanese(async (name) => new Uint8Array(readFileSync(`node_modules/@sglkc/kuromoji/dict/${name}.dat.gz`)).buffer)

  it.each(table(`
    君の声が聞こえる = ki-mi no ko-e ga ki-ko-e-ru
    私は今日も歌っている = wa-ta-shi wa kyō mo u-tat-te i-ru
    夜空へ飛んでいく = yo-zo-ra e ton-de i-ku
    あなたを忘れない = a-na-ta o wa-su-re-na-i
    明日はきっと晴れるでしょう = a-shi-ta wa kit-to ha-re-ru-de-shō
    一人で待っていた = hi-to-ri de mat-te i-ta
    二人の未来 = fu-ta-ri no mi-ra-i
    風に吹かれて = ka-ze ni fu-ka-re-te
    君が好きだと叫びたかった = ki-mi ga su-ki da to sa-ke-bi-ta-kat-ta
    LOVEを抱きしめて = LOVE o da-ki-shi-me-te
    行こうぜ = i-kō ze
    今、会いたくて = i-ma, a-i-ta-ku-te
    愛してるんだ = a-i-shi-te-run da
    思い出 = o-mo-i-de
    ティアラとチョコ = ti-a-ra to cho-ko
    夢 yeah = yu-me yeah
  `))('%s is said %s', (line, sound) => expect(spellJapanese(words(line), 'en')).toBe(sound))

  it.each(table(`
    君の夢 = ki-mi no you-mé
    ずっと一緒 = zout-to is-cho
    東京の月 = tô-kyô no tsou-ki
    元気 = guénn-ki
    自由になりたい = dji-yoû ni na-ri-ta-i
  `))('%s is written %s for a French reader', (line, sound) => expect(spellJapanese(words(line), 'fr')).toBe(sound))
})

const ENGLISH = new Map([['love', 'L AH1 V'], ['dreams', 'D R IY1 M Z'], ['about', 'AH0 B AW1 T'], ['singing', 'S IH1 NG IH0 NG'], ['heart', 'HH AA1 R T']])

describe('European languages', () => {
  it('writes English for a French reader', () => {
    expect(spellEnglish('Love, dreams about', 'fr', ENGLISH)).toBe('lave, drimmze eu-baote')
    expect(spellEnglish("singin' heart’s loooove", 'fr', ENGLISH)).toBe('sing-inne hartse lave')
    expect(spellEnglish('zxqv', 'fr', ENGLISH)).toBe('zxqv')
  })
  it.each([
    ['es', 'quiero mi corazón', 'kyé-ro mi ko-ra-sonne', 'kyeh-roh mee koh-rah-sohn'],
    ['es', 'lluvia, niño y guitarra', 'you-bya, ni-gno i gui-ta-rra', 'yoo-byah, nee-nyoh ee gee-tah-rrah'],
    ['it', 'ciao bella, che voglio', 'tcha-o bél-la, ké vo-lyo', 'chah-oh behl-lah, keh voh-lyoh'],
    ['de', 'ich liebe die Nacht', 'ich li-beu di nakhte', 'eekh lee-buh dee nahkht'],
    ['de', 'schöne Träume', 'cheu-neu troï-meu', 'shur-nuh troy-muh'],
  ] as const)('%s: %s', (language, line, fr, en) => {
    expect(spellByRules(line, language, 'fr')).toBe(fr)
    expect(spellByRules(line, language, 'en')).toBe(en)
  })
  it.each([
    ['les étoiles brillent', 'leh zeh-twahl breey'],
    ['un petit moment', 'an puh-tee maw-mahn'],
    ['toujours dans la nuit', 'too-zhoor dahn lah nwee'],
  ])('French links words and drops silent letters: %s', (line, sound) => expect(spellFrench(line, 'en')).toBe(sound))
})

describe('pronunciation of a song', () => {
  const dictionaries = { japanese: async () => { throw new Error('not needed') }, english: async () => ENGLISH }
  it('reads Korean lines with English words', async () => {
    const lines = ['사랑 love', '[Chorus]', 'dreams', '']
    expect(Object.fromEntries(await pronounceLines(lines, 'en', 'fr', dictionaries))).toEqual({ '사랑 love': 'sa-rang lave', dreams: 'drimmze' })
    expect(Object.fromEntries(await pronounceLines(lines, 'auto', 'fr', dictionaries))).toEqual({ '사랑 love': 'sa-rang love' })
  })
  it('recognizes the language of a song', async () => {
    expect(guessLanguage(['I walk along the river', 'and you wait for me'])).toBe('en')
    expect(guessLanguage(['Je marche dans la nuit', 'et tu es avec moi'])).toBe('fr')
    expect(guessLanguage(['Camino por la noche', 'y tú estás con el mar'])).toBe('es')
    expect(guessLanguage(['Cammino nella notte', 'e tu sei con me'])).toBe('it')
    expect(guessLanguage(['Ich gehe durch die Nacht', 'und du bist bei mir'])).toBe('de')
    expect(guessLanguage(['La la la', '바다가 불러요'])).toBeUndefined()
    expect([...(await pronounceLines(['I dreams and you love', 'dreams'], 'auto', 'fr', dictionaries)).keys()]).toContain('dreams')
  })
  it('does not explain a language to its own readers', async () => {
    expect((await pronounceLines(['dreams'], 'en', 'en', dictionaries)).size).toBe(0)
  })
  it('does not take Chinese for Japanese', async () => {
    expect((await pronounceLines(['我的心'], 'auto', 'en', dictionaries)).size).toBe(0)
  })
})

describe('lyrics', () => {
  it('reads plain and timed text', () => {
    expect(readText('\n one \r\n\ntwo\n')).toEqual([{ text: 'one' }, { text: '' }, { text: 'two' }])
    expect(readText('[ar:Me]\n[00:12.50]one\n[01:05]<01:05.2>two')).toEqual([{ text: 'one', at: 12.5 }, { text: 'two', at: 65 }])
    expect(readText('[00:01.00][00:09.00]chorus\n[00:05.00]verse').map((l) => l.text)).toEqual(['chorus', 'verse', 'chorus'])
  })
  it('keeps times and corrections when the words change', () => {
    const old: LyricLine[] = [{ text: 'one', at: 1 }, { text: 'two', at: 2, sounds: { fr: 'tou' } }, { text: 'three', at: 3 }]
    expect(withText(old, 'one\nnew\ntwo\ntwo\nthree')).toEqual([
      { text: 'one', at: 1 }, { text: 'new' }, { text: 'two', at: 2, sounds: { fr: 'tou' } }, { text: 'two', sounds: { fr: 'tou' } }, { text: 'three', at: 3 },
    ])
  })
  it('keeps times in order', () => {
    const lines = [{ text: 'a', at: 1 }, { text: 'b', at: 2 }, { text: 'c', at: 3 }]
    expect(setTime(lines, 1, 5)).toEqual([{ text: 'a', at: 1 }, { text: 'b', at: 5 }, { text: 'c' }])
    expect(shiftTimes(lines, -1.5).map((l) => l.at)).toEqual([0, 0.5, 1.5])
  })
  it('finds the line being sung', () => {
    const lines = [{ text: 'a', at: 1 }, { text: '' }, { text: 'b', at: 4 }]
    expect([0, 1, 3.9, 4, 99].map((t) => lineAt(lines, t))).toEqual([-1, 0, 0, 2, 2])
  })
  it('corrects every identical line, for one reader', () => {
    const lines = setSound([{ text: 'la' }, { text: 'lo' }, { text: 'la' }], 'la', 'fr', ' là ')
    expect(lines).toEqual([{ text: 'la', sounds: { fr: 'là' } }, { text: 'lo' }, { text: 'la', sounds: { fr: 'là' } }])
    expect(setSound(lines, 'la', 'fr', '')).toEqual([{ text: 'la' }, { text: 'lo' }, { text: 'la' }])
  })
  it('is refused by versions that would lose it, and only then', () => {
    const song = { ...newProject(), lyrics: { language: 'auto' as const, lines: [{ text: 'La la la' }] } }
    expect(toStored(song).version).toBe(5)
    expect(toStored(newProject()).version).toBe(1)
    expect(parseProject(JSON.parse(JSON.stringify(toStored(song))))).toEqual(song)
    for (const version of [1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]) expect(parseProject({ ...song, version }).lyrics).toEqual(song.lyrics)
    for (const version of [0, 1.5, '5', undefined]) expect(() => parseProject({ ...song, version })).toThrow('This is not a Melo Studios project.')
    for (const version of [4, 16]) expect(() => parseProject({ ...song, version })).toThrow('newer version')
  })

  it('are saved with the project, and damaged ones do not prevent it from opening', () => {
    const lyrics = { language: 'es' as const, lines: [{ text: 'sol', at: 2, sounds: { en: 'sohl' } }] }
    expect(parseProject(JSON.parse(JSON.stringify({ ...newProject(), lyrics }))).lyrics).toEqual(lyrics)
    expect('lyrics' in parseProject(newProject())).toBe(false)
    for (const bad of [3, null, [], { lines: 4 }, { lines: [null, 5, {}] }]) expect(parseLyrics(bad)).toBeUndefined()
    expect(parseLyrics({ language: 'constructor', lines: [{ text: 'a', at: -4, sounds: { en: 7, xx: 'x' } }, { text: 'b'.repeat(9999), at: Infinity }] }))
      .toEqual({ language: 'auto', lines: [{ text: 'a' }, { text: 'b'.repeat(500) }] })
  })
  it('keeps the words that name a song', () => {
    expect(songWords('03 - Nobody - Test tide (Official Video).mp3')).toBe('Nobody Test tide')
    expect(songWords('Test_tide [Lyrics] feat. Somebody')).toBe('Test tide Somebody')
    expect(songWords('Test tide (Winter version) karaoke')).toBe('Test tide Winter version')
    expect(songWords('7 rivers')).toBe('7 rivers')
    expect(songWords('Karaoke')).toBe('Karaoke')
  })
  it('puts the song that was asked first, once per recording', () => {
    const song = (title: string, artist: string, duration = 200, timed = true): FoundLyrics => ({ title, artist, album: '', duration, text: 'la', timed })
    const titles = (words: string, songs: FoundLyrics[], length = 0) => rank(songs, words, length).map((s) => `${s.title}, ${s.artist}, ${s.duration}`)
    const tide = song('Tést Tide', 'Nobody')
    expect(titles('nobody test tide', [song('Test tide (Winter remix)', 'Nobody'), song('Nobody - Test tide', 'Nobody', 201, false), tide, song('Rain', 'Else')]))
      .toEqual(['Tést Tide, Nobody, 200', 'Test tide (Winter remix), Nobody, 200'])
    expect(titles('nobdy test tide', [song('Rain', 'Nobody'), tide])[0]).toBe('Tést Tide, Nobody, 200')
    expect(titles('test tide', [tide, song('Test tide', 'Nobody', 250)], 251)[0]).toBe('Test tide, Nobody, 250')
  })
  it('shows the songs that have the title before the name of an artist', () => {
    const song = (title: string, artist: string): FoundLyrics => ({ title, artist, album: '', duration: 200, text: 'la', timed: true })
    const all = [...['Rain', 'Snow', 'Wind'].map((name) => song(`Tide Makers - ${name}`, 'Tide Makers')), song('Tide', 'Somebody')]
    expect(rank(all, 'tide', 0)[0]).toBe(all[3])
    expect(rank(all, 'tide', 0)).toHaveLength(4)
  })
  describe('with a search service', () => {
    afterEach(() => void vi.unstubAllGlobals())
    it('offers the title when the artist is wrong, with few questions', async () => {
      const asked: string[] = []
      vi.stubGlobal('fetch', async (url: string) => {
        const query = [...new URL(url).searchParams][0].join('=')
        asked.push(query)
        return new Response(JSON.stringify(query === 'track_name=Tide' ? [{ trackName: 'Tide', artistName: 'Somebody', duration: 200, plainLyrics: 'la' }] : []))
      })
      const { songs, close } = await findLyrics('Tide by Nobody Else', 0)
      expect(songs.map((s) => s.artist)).toEqual(['Somebody'])
      expect(close).toBe(true)
      expect(asked.length).toBeLessThanOrEqual(12)
      asked.length = 0
      expect((await findLyrics('Tide', 0)).close).toBe(false)
      expect(asked).toEqual(['q=Tide', 'track_name=Tide'])
    })
  })
  it('checks what the search service answers', () => {
    expect(readAnswer({ error: 1 })).toEqual([])
    const song = { trackName: 'T', artistName: 'A', albumName: 'One', duration: 60, plainLyrics: 'la', syncedLyrics: '[00:01.00]la' }
    expect(readAnswer([null, { trackName: 'Empty' }, song, { ...song, albumName: 'Two' }, { trackName: 5, plainLyrics: 'lo', duration: 'x' }])).toEqual([
      { title: 'T', artist: 'A', album: 'One', duration: 60, text: '[00:01.00]la', timed: true },
      { title: '', artist: '', album: '', duration: 0, text: 'lo', timed: false },
    ])
  })
})
