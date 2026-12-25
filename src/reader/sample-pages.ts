import type { Book, SearchHit } from '../bridge/types';
import {
  buildSearchSnippet,
  LruPageCache,
  normalizeSpread,
  type PageSource,
} from './pdf-engine';
import type { WordBox } from './text-select';
import { ARABIC_FONT_STACK, detectRtl } from '../typeset/styles';

const CHAPTER_THEMES: Record<
  string,
  {
    epigraph: string;
    epigraphSource: string;
    chapters: string[];
    paragraphs: string[];
  }
> = {
  architecture: {
    epigraph:
      'A room is not a box of walls; it is a vessel shaped to hold stillness, daylight, and the cadence of footsteps.',
    epigraphSource: 'Notebook IV, Stockholm',
    chapters: [
      'Thresholds of Daylight',
      'Timber, Lime, and Acoustic Calm',
      'The Proportion of Reading Rooms',
      'Courtyards and Borrowed Views',
      'Materials That Age with Grace',
      'On Shadow as a Building Material',
    ],
    paragraphs: [
      'When daylight enters a quiet room through a deep timber reveal, it does not arrive all at once. It brushes the plaster cheek of the jamb, softens into a pale gradient, and settles across the oak floorboards like water finding its level.',
      'Good proportions are rarely noticed directly. One senses them instead as an absence of haste: the ceiling sits neither too low to press upon the shoulders nor too high to scatter the warmth of a desk lamp in winter.',
      'Across northern libraries and monastic cloisters alike, builders understood that silence has a texture. Heavy lime plaster, oiled wood, woven wool, and rows of cloth-bound volumes absorb the brittle edges of sound without deadening the room.',
      'A well-placed window bench invites the reader to pause between chapters. Looking up from the printed leaf to a strip of sky or a courtyard birch tree restores the eye and anchors the memory of what was just read.',
      'Stone thresholds worn smooth by a century of visits carry a quiet reassurance. Architecture endures best when its surfaces welcome touch rather than demanding to remain untouched behind glass.',
      'Between the public hall and the private study lies the threshold—a slight narrowing, a drop in ceiling height, or a shift from stone to timber that signals to the body that it is time to slow down.',
    ],
  },
  observatory: {
    epigraph:
      'Far from the lamps of the harbor, the sea and the meridian become a single instrument.',
    epigraphSource: 'Logbook of the North Point',
    chapters: [
      'Arrival on the Autumn Ferry',
      'Brass, Glass, and the Meridian Circle',
      'Winter Gales and Clear Air',
      'Notes on Variable Stars',
      'The Keeper of the Chronometer',
      'Spring Tides and Returning Birds',
    ],
    paragraphs: [
      'The shutter of the dome opens with a low iron groan, revealing a band of frost-sharp sky above the breakwater. Within minutes the brass tube cools to match the night air, and the first stars settle into steady points.',
      'Living on a small island alters one’s sense of distance. The mainland ferry appears twice a week, yet through the eyepiece the moons of Jupiter complete their silent circuits with punctual fidelity every evening.',
      'In the logbook I record barometric pressure, wind direction, and the clarity of the horizon before entering a single transit time. Even on overcast nights, the rhythm of keeping watch steadies the mind.',
      'Salt mist finds its way into every hinge and screw thread, so the mornings belong to linen rags, light machine oil, and the quiet maintenance that keeps delicate instruments faithful through the winter.',
      'Sometimes at dawn, after closing the dome, I walk down to the jetty with a mug of black coffee and watch the lighthouse lamp blink out against the pale apricot rim of the eastern sea.',
    ],
  },
  cartography: {
    epigraph:
      'To map the heavens is to draw a bridge between the fleeting hour and the long turning of the spheres.',
    epigraphSource: 'Preface to the Star Atlas',
    chapters: [
      'Early Astrolabes and Brass Horizons',
      'The Great Observatories of Samarkand and Baghdad',
      'Copperplate Constellations of the Seventeenth Century',
      'Projections of the Celestial Sphere',
      'Catalogues of Faint Nebulae',
      'Color, Engraving, and the Art of the Atlas',
    ],
    paragraphs: [
      'Long before photographic plates captured faint dust lanes, celestial cartographers translated painstaking angular measurements into copperplate engravings of extraordinary poise and clarity.',
      'Each star magnitude required its own burin cut and symbol, allowing an observer working by a shielded lantern to distinguish first-magnitude beacons from sixth-magnitude companions at a single glance.',
      'The choice of projection was both mathematical and aesthetic. A stereographic chart preserves local shapes and angles across the sky, letting constellations retain the familiar silhouettes recognized by navigators.',
      'Marginal tables of right ascension, declination, and precession remind the reader that even the fixed stars drift slowly across centuries, turning every atlas into a dated portrait of an epoch.',
      'In the finest folio editions, subtle hand-tinting along the ecliptic and Milky Way guided the eye without obscuring the delicate grid of celestial coordinates beneath.',
    ],
  },
  joinery: {
    epigraph:
      'A joint cut cleanly with a sharp chisel needs neither nail nor boast; gravity and grain hold it together.',
    epigraphSource: 'Workshop Notes, Kyoto',
    chapters: [
      'Reading the Grain of Hinoki and Keyaki',
      'The Discipline of the Pull Saw',
      'Mortise, Tenon, and Wedged Keys',
      'Splicing Beams: Kanawa-tsugi',
      'Planes, Stones, and Translucent Shavings',
      'Movement with the Seasons',
    ],
    paragraphs: [
      'Wood never truly stops breathing. Even decades after felling, a cedar beam swells gently during the summer rains and contracts in the dry weeks of January; honest joinery anticipates this motion and turns it into strength.',
      'Before a single layout line is struck in ink, the carpenter studies the end grain and heartwood orientation so that natural cupping locks the joint tighter rather than prying it apart.',
      'The Japanese pull saw cuts on the draw stroke, keeping the thin blade in tension. Its narrow kerf removes very little fiber, leaving crisp shoulders that mate with scarcely a whisper of daylight between them.',
      'Sharpening is not an interruption to woodworking but its foundation. A plane iron lapped flat on a fine natural waterstone leaves a cedar surface so lustrous that it sheds rain without varnish.',
      'When a complex scarf joint finally slides home under the tap of a wooden mallet, the crisp sound changes pitch—a quiet acoustic signature telling the craftsman that every hidden bearing face has seated.',
    ],
  },
  typography: {
    epigraph:
      'Typography exists to honor content: when letterforms, margins, and paper agree, the reader forgets the page and enters the voice.',
    epigraphSource: 'Milan Lectures on the Book',
    chapters: [
      'The Rhythm of Proportions and Margins',
      'Old-Style Serifs and the Broad-Nibbed Pen',
      'Leading, Measure, and the Eye’s Return',
      'Cotton Rag, Laid Lines, and Grain Direction',
      'Running Heads, Folios, and Quiet Structure',
      'Binding, Sewing, and How a Book Opens',
    ],
    paragraphs: [
      'A comfortable line of text holds roughly sixty to seventy characters. Shorter lines break the cadence of thought into choppy fragments; longer lines tire the eye on its return sweep to the left margin.',
      'Paper grain should always run parallel to the spine. When folded against the grain, leaves resist turning and spring shut; when folded with the grain, an open volume lies calm and welcoming on the desk.',
      'Generous outer and bottom margins are not wasted paper. They frame the text block, give thumbs a clean place to rest without covering a word, and create the calm white space that lets ink breathe.',
      'True italic began not as slanted roman, but as a lively cursive companion cut to save space in portable pocket editions. Paired thoughtfully, roman and italic create a natural dialogue on the page.',
      'Even the faint impression of metal type into dampened cotton rag catches raking afternoon light, reminding us that a printed book is a three-dimensional sculpture built from ink, thread, and fiber.',
    ],
  },
  botany: {
    epigraph:
      'Along dry limestone terraces where little else endures, rosemary, olive, and wild fig turn sunlight into scent.',
    epigraphSource: 'Field Herbarium, Andalusia',
    chapters: [
      'Limestone Slopes and Silver Leaves',
      'The Olive Groves of the Foothills',
      'Aromatic Scrub: Thyme, Sage, and Cistus',
      'Coastal Pines and Salt Winds',
      'Pressing and Drawing Specimens in the Field',
      'Rain After the Long Summer',
    ],
    paragraphs: [
      'Mediterranean flora speaks the language of conservation. Fine silvery hairs on the underside of an olive leaf reflect harsh midday glare while trapping a microscopic layer of still air over the stomata.',
      'In April, before the summer heat seals the hillsides, rockrose and wild lavender embroider the stony paths with brief, luminous color. By July, the same slopes hold their strength deep in woody roots and fragrant oils.',
      'Drawing a specimen from life reveals structures a hasty glance misses: the subtle twist of a petiole, the papery bract sheltering a bud, and the exact branching angle that gives each species its silhouette.',
      'After the first October squall sweeps off the sea, dry earth releases an unmistakable resinous perfume, and dormant bulbs push pale green spears through the red clay within a single week.',
      'Old herbarium sheets preserve not only pressed petals and seeds, but the handwriting, altitude, and date of the botanist who knelt beside a hillside wall to gather them.',
    ],
  },
  time: {
    epigraph:
      'Memory does not store the past in a locked vault; it revisits and re-illuminates it each time we turn back.',
    epigraphSource: 'Essays on Duration',
    chapters: [
      'Clocks and Experienced Duration',
      'The Architecture of Recollection',
      'Why Certain Afternoons Remain Vivid',
      'Reading as a Folding of Time',
      'Habit, Novelty, and the Pace of Years',
      'Returning to an Old Margin Note',
    ],
    paragraphs: [
      'Two hours spent waiting in an unfamiliar station can feel endless, yet a month of identical routines vanishes almost without trace. Clock time marches evenly; human duration expands with attention.',
      'When we open a book we first read ten years ago, we encounter two texts at once: the printed sentences of the author and the quieter palimpsest of who we were when we last underlined a passage.',
      'Philosophers and neuroscientists alike note that remembering is an act of reconstruction. Each recollection carries the warmth of the present moment, subtly braiding yesterday into today.',
      'A slow afternoon with a physical volume restores a rarer tempo. Unlike a scrolling feed, the stack of pages beneath the left thumb and right fingers makes duration tangible and calm.',
      'To mark a page, pause at a sentence, and look out the window is to step briefly outside the rush of schedules into what the ancients called leisure—the unhurried space in which understanding ripens.',
    ],
  },
  default: {
    epigraph:
      'A library is a quiet conversation conducted across centuries, waiting patiently for the next reader to pull up a chair.',
    epigraphSource: 'Reading Room Commonplace Book',
    chapters: [
      'On Opening a New Volume',
      'The Quiet Discipline of Attention',
      'Notes Kept in the Margins',
      'Light, Paper, and the Desk',
      'Chapters Remembered Years Later',
      'Returning the Book to the Shelf',
    ],
    paragraphs: [
      'Every book begins with a small physical ceremony: lifting the volume from its shelf, feeling its weight settle into the palms, and parting the boards until the title page meets the light.',
      'In a quiet reading room, time slows to the cadence of turned leaves. Each paragraph invites a measured breath, offering space to weigh an idea before moving onward to the next.',
      'Careful readers develop an instinct for landmarks—a memorable phrase near the top of a verso page, a sudden shift of tone at a chapter break, or a quiet sentence that lingers long after closing the cover.',
      'Between the author’s intent and the reader’s experience lies a generous collaboration. No two readers walk away with the exact same mental map, yet the shared ink keeps them in conversation.',
      'When evening gathers and the reading lamp casts a warm pool across the desk, the open spread becomes a small sanctuary—self-contained, tactile, and unhurried.',
    ],
  },
  arabicArchitecture: {
    epigraph:
      'العمارة والخط العربي ينبعان من هندسة واحدة: تناغم النسبة، وسكينة الضوء، وإيقاع الفراغ.',
    epigraphSource: 'دفاتر قرطبة والقاهرة',
    chapters: [
      'هندسة النور في الفناء الداخلي',
      'إيقاع القلم وجماليات خط الثلث',
      'المقرنصات والقباب: الحساب والشعر',
      'المشربية والظل المتحرك عبر النهار',
      'الأحبار الطبيعية وورق الكتان المعتّق',
      'الحرف العربي في عمارة المكتبات',
    ],
    paragraphs: [
      'حين ينساب ضوء الصباح عبر المشربية الخشبية إلى قاعة المطالعة، لا يدخل دفعة واحدة، بل يتكسّر إلى نقوش ناعمة تمنح العين راحةً وتُضفي على الجدران الجيرية دفئاً هادئاً يرافق القارئ طوال النهار.',
      'لقد أدرك المعماريون والخطاطون في العصور الإسلامية أن النسبة الذهبية ليست قاعدة جامدة، بل إيقاع حيّ يصل بين امتداد الألف المرسومة بقصبة القصب وبين ارتفاع القوس المدبب في الأروقة الهادئة.',
      'في صناعة المخطوطات، كان اختيار الورق المصقول بالنشا وبياض البيض يسبق كتابة السطر الأول؛ فكلما استقام سطح الورق، جرى حبر الجوز الأسود بسلاسة تحفظ للحرف وضوحه وبهاءه قروناً طويلة.',
      'الفناء الداخلي بمائه الساكن وظلّ شجرة النارنج يُعيد ترتيب إيقاع الوقت، فيتحوّل المكان من ممرّ عابر إلى خلوة فكرية يتجاور فيها الكتاب والضوء والصمت في وئام بديع.',
      'وما تزال المكتبات التاريخية في فاس ودمشق والقاهرة تشهد بأن الجمال الأصيل يولد من الصدق في الخامات: حجرٌ مصقول، وخشب أرز معطّر، ورفوف تحمل ذاكرة الأجيال بوقار.',
    ],
  },
  arabicAlexandria: {
    epigraph:
      'في كل رسالةٍ تُحفظ بين دفّتي كتاب، يعبر صوتٌ إنسانيٌّ البحر والزمن ليصل إلى قارئ لم يلتقِ به قط.',
    epigraphSource: 'أوراق من ميناء الإسكندرية',
    chapters: [
      'نسمات المتوسط عند الفجر',
      'النسّاخون وأسرار الرقوق القديمة',
      'فهارس النجوم وخرائط الملاحين',
      'حوارات المساء في رواق القراءة',
      'رحلة المخطوطات بين الشرق والغرب',
      'الكتاب بوصفه منارةً لا تنطفئ',
    ],
    paragraphs: [
      'عندما تهدأ أمواج البحر المتوسط في ساعات الصباح الأولى، تنعكس زرقة السماء على نوافذ القاعة الكبرى، فيجلس القارئ أمام منضدة الخشب الدافئة وكأنه يستعد لرحلة بحرية هادئة عبر الصفحات.',
      'كان أمناء المكتبة القديمة يجمعون الرسائل العلمية والقصائد وأطالس السماء بشغفٍ لا يعرف الملل، مؤمنين بأن حفظ المعرفة أمانةٌ تتوارثها القلوب قبل أن تتوارثها الرفوف.',
      'في هوامش المخطوطات النادرة نعثر أحياناً على تعليقات صغيرة بخطٍ رقيق، كتبها قارئ منذ مئات السنين ليشير إلى بيت شعر أدهشه أو فكرةٍ أضاءت له طريقاً جديداً في الفهم.',
      'القراءة المتأنية في كتاب مفتوح تعيد للإنسان قدرته على الإصغاء العميق؛ فمع كل صفحةٍ تُقلب، ينتقل الفكر بخطوةٍ واثقة بعيداً عن صخب العجلة نحو صفاء التأمل.',
      'ومهما تبدّلت أدوات العصر، يبقى الكتاب الصادق منارةً دافئة تضيء العتمة وتجمع القراء من كل لغةٍ وثقافة حول مائدةٍ واحدة من الفكر والجمال.',
    ],
  },
};

const ARABIC_ORDINALS = [
  'الأول',
  'الثاني',
  'الثالث',
  'الرابع',
  'الخامس',
  'السادس',
  'السابع',
  'الثامن',
  'التاسع',
  'العاشر',
];

function selectTheme(book: Book, isRtl: boolean) {
  const haystack = `${book.title} ${book.filePath}`.toLowerCase();
  if (isRtl) {
    if (
      haystack.includes('الإسكندرية') ||
      haystack.includes('alexandria') ||
      haystack.includes('رسائل')
    ) {
      return CHAPTER_THEMES.arabicAlexandria;
    }
    return CHAPTER_THEMES.arabicArchitecture;
  }
  if (haystack.includes('architecture') || haystack.includes('quiet spaces')) {
    return CHAPTER_THEMES.architecture;
  }
  if (haystack.includes('observatory') || haystack.includes('island')) {
    return CHAPTER_THEMES.observatory;
  }
  if (haystack.includes('celestial') || haystack.includes('cartography')) {
    return CHAPTER_THEMES.cartography;
  }
  if (haystack.includes('joinery') || haystack.includes('japanese')) {
    return CHAPTER_THEMES.joinery;
  }
  if (haystack.includes('typography') || haystack.includes('paper')) {
    return CHAPTER_THEMES.typography;
  }
  if (haystack.includes('botanical') || haystack.includes('mediterranean')) {
    return CHAPTER_THEMES.botany;
  }
  if (haystack.includes('time') || haystack.includes('memory')) {
    return CHAPTER_THEMES.time;
  }
  return CHAPTER_THEMES.default;
}

function toRoman(num: number): string {
  const numerals: [number, string][] = [
    [50, 'L'],
    [40, 'XL'],
    [10, 'X'],
    [9, 'IX'],
    [5, 'V'],
    [4, 'IV'],
    [1, 'I'],
  ];
  let n = Math.max(1, Math.floor(num));
  let out = '';
  for (const [val, sym] of numerals) {
    while (n >= val) {
      out += sym;
      n -= val;
    }
  }
  return out;
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  firstLineIndent = 0,
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const limit = lines.length === 0 ? maxWidth - firstLineIndent : maxWidth;
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= limit || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

const PAGES_PER_CHAPTER = 16;

function parseFontSizePx(font: string): number {
  const m = /(\d+(?:\.\d+)?)px/.exec(font);
  return m ? Number.parseFloat(m[1]) : 22;
}

function recordDrawnTextWords(
  collector: WordBox[],
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  w: number,
  h: number,
  maxWidth?: number,
): void {
  const trimmed = text.trim();
  if (!trimmed) return;
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length === 0) return;

  const fontSize = parseFontSizePx(ctx.font || '22px serif');
  const rawTotalW = Math.max(1, ctx.measureText(trimmed).width);
  const scaleX =
    typeof maxWidth === 'number' && maxWidth > 0 && rawTotalW > maxWidth
      ? maxWidth / rawTotalW
      : 1;
  const totalW = rawTotalW * scaleX;
  const spaceW = Math.max(2, ctx.measureText(' ').width * scaleX);

  const isRtl = ctx.direction === 'rtl';
  const align = ctx.textAlign || (isRtl ? 'right' : 'left');

  const y0 = Math.max(0, Math.min(1, (y - fontSize * 0.82) / h));
  const y1 = Math.max(y0, Math.min(1, (y + fontSize * 0.22) / h));

  if (isRtl) {
    let cursor =
      align === 'center'
        ? x + totalW * 0.5
        : align === 'left'
          ? x + totalW
          : x;

    for (const word of words) {
      const wordW = Math.max(4, ctx.measureText(word).width * scaleX);
      const wx1 = cursor;
      const wx0 = cursor - wordW;
      collector.push({
        text: word,
        x0: Math.max(0, Math.min(1, wx0 / w)),
        y0,
        x1: Math.max(0, Math.min(1, wx1 / w)),
        y1,
      });
      cursor -= wordW + spaceW;
    }
    return;
  }

  let cursor =
    align === 'center'
      ? x - totalW * 0.5
      : align === 'right'
        ? x - totalW
        : x;

  for (const word of words) {
    const wordW = Math.max(4, ctx.measureText(word).width * scaleX);
    const wx0 = cursor;
    const wx1 = cursor + wordW;
    collector.push({
      text: word,
      x0: Math.max(0, Math.min(1, wx0 / w)),
      y0,
      x1: Math.max(0, Math.min(1, wx1 / w)),
      y1,
    });
    cursor += wordW + spaceW;
  }
}

function createHeadlessMeasureContext(): CanvasRenderingContext2D {
  let currentFont = '22px serif';
  const noop = () => {};
  const grad = { addColorStop: noop };
  const ctx = {
    get font() {
      return currentFont;
    },
    set font(v: string) {
      currentFont = v;
    },
    direction: 'ltr',
    textAlign: 'left',
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    createLinearGradient: () => grad,
    fillRect: noop,
    strokeRect: noop,
    beginPath: noop,
    moveTo: noop,
    lineTo: noop,
    closePath: noop,
    arc: noop,
    fill: noop,
    stroke: noop,
    save: noop,
    restore: noop,
    scale: noop,
    fillText: noop,
    measureText: (str: string) => ({
      width: str.length * parseFontSizePx(currentFont) * 0.52,
    }),
  };
  return ctx as unknown as CanvasRenderingContext2D;
}

export class SamplePageSource implements PageSource {
  readonly pageCount: number;
  readonly aspect: number;
  readonly rtl: boolean;

  private readonly book: Book;
  private readonly theme: (typeof CHAPTER_THEMES)['default'];
  private readonly cache: LruPageCache<HTMLCanvasElement>;
  private readonly wordsCache = new Map<number, WordBox[]>();
  private disposed = false;

  constructor(book: Book, maxCacheEntries = 12) {
    this.book = book;
    this.rtl = Boolean(book.rtl || detectRtl(book.title));
    this.pageCount = Math.max(1, Math.floor(book.pageCount || 1));
    this.aspect =
      Number.isFinite(book.aspect) && book.aspect > 0
        ? Math.max(0.5, Math.min(1.1, book.aspect))
        : 0.707;
    this.theme = selectTheme(book, this.rtl);
    this.cache = new LruPageCache<HTMLCanvasElement>(maxCacheEntries, (canvas) => {
      canvas.width = 0;
      canvas.height = 0;
    });
  }

  async renderPage(pageNum: number, scale = 1): Promise<HTMLCanvasElement> {
    if (this.disposed) {
      throw new Error('SamplePageSource has been disposed');
    }

    const clampedPage = Math.max(1, Math.min(this.pageCount, Math.floor(pageNum)));
    const safeScale = Math.max(0.5, Math.min(2.5, Number.isFinite(scale) ? scale : 1));
    const scaleKey = safeScale.toFixed(2);
    const cacheKey = `${clampedPage}@${scaleKey}`;

    const cached = this.cache.get(cacheKey);
    if (cached) {
      return cached;
    }

    const baseHeight = 1280;
    const baseWidth = Math.round(baseHeight * this.aspect);
    const width = Math.max(240, Math.round(baseWidth * safeScale));
    const height = Math.max(320, Math.round(baseHeight * safeScale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d');
    if (ctx) {
      const collector: WordBox[] | null = this.wordsCache.has(clampedPage) ? null : [];
      ctx.save();
      ctx.scale(width / baseWidth, height / baseHeight);
      this.drawPageWithTracking(ctx, clampedPage, baseWidth, baseHeight, collector);
      ctx.restore();
      if (collector) {
        this.wordsCache.set(clampedPage, collector);
      }
    }

    this.cache.set(cacheKey, canvas);
    return canvas;
  }

  private drawPageWithTracking(
    ctx: CanvasRenderingContext2D,
    pageNum: number,
    w: number,
    h: number,
    collector: WordBox[] | null,
  ): void {
    if (!collector) {
      this.drawPage(ctx, pageNum, w, h);
      return;
    }

    const origFillText = ctx.fillText.bind(ctx);
    ctx.fillText = (text: string, x: number, y: number, maxWidth?: number) => {
      recordDrawnTextWords(collector, ctx, String(text), x, y, w, h, maxWidth);
      if (typeof maxWidth === 'number') {
        origFillText(text, x, y, maxWidth);
      } else {
        origFillText(text, x, y);
      }
    };
    try {
      this.drawPage(ctx, pageNum, w, h);
    } finally {
      ctx.fillText = origFillText;
    }
  }

  getPageWordsSync(pageNum: number): WordBox[] {
    if (this.disposed) return [];
    const clampedPage = Math.max(1, Math.min(this.pageCount, Math.floor(pageNum)));
    const cached = this.wordsCache.get(clampedPage);
    if (cached) return cached;

    const baseHeight = 1280;
    const baseWidth = Math.round(baseHeight * this.aspect);
    let ctx: CanvasRenderingContext2D | null = null;
    if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      canvas.width = 4;
      canvas.height = 4;
      ctx = canvas.getContext('2d');
    }
    if (!ctx) {
      ctx = createHeadlessMeasureContext();
    }

    const collector: WordBox[] = [];
    this.drawPageWithTracking(ctx, clampedPage, baseWidth, baseHeight, collector);
    this.wordsCache.set(clampedPage, collector);
    return collector;
  }

  async getPageWords(pageNum: number): Promise<WordBox[]> {
    return this.getPageWordsSync(pageNum);
  }

  prefetchAround(pageNum: number): void {
    if (this.disposed) return;
    const { left } = normalizeSpread(pageNum, this.pageCount);
    const candidates = [left, left + 1, left + 2, left + 3, left - 2, left - 1].filter(
      (p) => p >= 1 && p <= this.pageCount,
    );

    queueMicrotask(() => {
      if (this.disposed) return;
      for (const p of candidates) {
        if (this.disposed) break;
        if (!this.cache.has(`${p}@1.00`)) {
          void this.renderPage(p, 1).catch(() => {});
        }
      }
    });
  }

  async searchText(query: string): Promise<SearchHit[]> {
    const trimmed = query.trim();
    if (!trimmed || this.disposed) return [];
    const needle = trimmed.toLowerCase();
    const hits: SearchHit[] = [];
    const maxHits = 50;

    for (let pageNum = 1; pageNum <= this.pageCount; pageNum++) {
      if (hits.length >= maxHits) break;
      const text = this.getSearchablePageText(pageNum);
      const idx = text.toLowerCase().indexOf(needle);
      if (idx !== -1) {
        hits.push({
          page: pageNum,
          snippet: buildSearchSnippet(text, idx, trimmed.length),
        });
      }
    }

    return hits;
  }

  private getSearchablePageText(pageNum: number): string {
    if (pageNum === 1) {
      return `${this.book.title} ${this.book.author || 'Anonymous'}`.trim();
    }
    if (pageNum === 2) {
      return `${this.theme.epigraph} ${this.theme.epigraphSource} ${this.theme.chapters.join(' ')}`;
    }
    const chapterIndex = Math.floor((pageNum - 3) / PAGES_PER_CHAPTER);
    const chapterNumber = chapterIndex + 1;
    const chapterName =
      this.theme.chapters[chapterIndex % this.theme.chapters.length];
    const pool = this.theme.paragraphs;
    const startOffset = (pageNum * 3 + chapterNumber) % pool.length;
    const parts = [
      `Chapter ${toRoman(chapterNumber)} ${chapterName}`,
      pool[startOffset % pool.length],
      pool[(startOffset + 1) % pool.length],
      pool[(startOffset + 2) % pool.length],
    ];
    if (pageNum % 5 === 0) {
      parts.push(this.theme.epigraph);
    }
    return parts.join(' ');
  }

  dispose(): void {
    this.disposed = true;
    this.cache.clear();
    this.wordsCache.clear();
  }

  private drawPaperBackground(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    pageNum: number,
  ): void {
    // Warm archival cream paper
    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#faf6ec');
    bg.addColorStop(0.5, '#f6f0e2');
    bg.addColorStop(1, '#efe7d6');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Subtle gutter shadow on inner edge:
    // LTR: odd = left page -> gutter on right; even = right page -> gutter on left.
    // RTL: odd = right page -> gutter on left; even = left page -> gutter on right.
    const gutterOnRight = this.rtl ? pageNum % 2 === 0 : pageNum % 2 === 1;
    const gutterWidth = w * 0.085;
    const gutterGrad = gutterOnRight
      ? ctx.createLinearGradient(w - gutterWidth, 0, w, 0)
      : ctx.createLinearGradient(0, 0, gutterWidth, 0);
    if (gutterOnRight) {
      gutterGrad.addColorStop(0, 'rgba(65, 48, 30, 0)');
      gutterGrad.addColorStop(1, 'rgba(65, 48, 30, 0.09)');
      ctx.fillStyle = gutterGrad;
      ctx.fillRect(w - gutterWidth, 0, gutterWidth, h);
    } else {
      gutterGrad.addColorStop(0, 'rgba(65, 48, 30, 0.09)');
      gutterGrad.addColorStop(1, 'rgba(65, 48, 30, 0)');
      ctx.fillStyle = gutterGrad;
      ctx.fillRect(0, 0, gutterWidth, h);
    }

    // Very subtle warm paper fibers
    ctx.fillStyle = 'rgba(130, 108, 78, 0.028)';
    let seed = pageNum * 7919 + 17;
    for (let i = 0; i < 120; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const x = (seed % 1000) / 1000 * w;
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const y = (seed % 1000) / 1000 * h;
      const rw = 2 + (seed % 5);
      ctx.fillRect(x, y, rw, 1);
    }
  }

  private drawPage(
    ctx: CanvasRenderingContext2D,
    pageNum: number,
    w: number,
    h: number,
  ): void {
    this.drawPaperBackground(ctx, w, h, pageNum);
    ctx.direction = this.rtl ? 'rtl' : 'ltr';

    if (pageNum === 1) {
      if (this.rtl) {
        this.drawArabicTitlePage(ctx, w, h);
      } else {
        this.drawTitlePage(ctx, w, h);
      }
      return;
    }
    if (pageNum === 2) {
      if (this.rtl) {
        this.drawArabicContentsPage(ctx, w, h);
      } else {
        this.drawContentsPage(ctx, w, h);
      }
      return;
    }

    const chapterIndex = Math.floor((pageNum - 3) / PAGES_PER_CHAPTER);
    const isChapterStart = (pageNum - 3) % PAGES_PER_CHAPTER === 0;
    const chapterName =
      this.theme.chapters[chapterIndex % this.theme.chapters.length];

    if (this.rtl) {
      this.drawArabicBodyPage(
        ctx,
        pageNum,
        w,
        h,
        chapterIndex + 1,
        chapterName,
        isChapterStart,
      );
    } else {
      this.drawBodyPage(ctx, pageNum, w, h, chapterIndex + 1, chapterName, isChapterStart);
    }
  }

  private drawArabicTitlePage(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const accent = this.book.spineColor || '#1f4f3d';

    ctx.strokeStyle = 'rgba(92, 74, 54, 0.28)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(58, 58, w - 116, h - 116);
    ctx.strokeStyle = 'rgba(92, 74, 54, 0.16)';
    ctx.lineWidth = 1;
    ctx.strokeRect(68, 68, w - 136, h - 136);

    ctx.textAlign = 'center';
    ctx.fillStyle = '#7a6855';
    ctx.font = `600 19px ${ARABIC_FONT_STACK}`;
    ctx.fillText('إصدار مكتبة كتابك · طبعة قاعة المطالعة', w / 2, 162);

    ctx.fillStyle = accent;
    ctx.fillRect(w / 2 - 48, 192, 96, 2);

    ctx.fillStyle = '#241c15';
    ctx.font = `700 50px ${ARABIC_FONT_STACK}`;
    const titleLines = wrapLines(ctx, this.book.title, w - 190);
    let y = 344;
    for (const line of titleLines) {
      ctx.fillText(line, w / 2, y);
      y += 74;
    }

    // Ornamental divider
    y += 24;
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(w / 2 - 66, y);
    ctx.lineTo(w / 2 - 14, y);
    ctx.moveTo(w / 2 + 14, y);
    ctx.lineTo(w / 2 + 66, y);
    ctx.stroke();

    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.moveTo(w / 2, y - 6);
    ctx.lineTo(w / 2 + 6, y);
    ctx.lineTo(w / 2, y + 6);
    ctx.lineTo(w / 2 - 6, y);
    ctx.closePath();
    ctx.fill();

    // Author
    y += 74;
    ctx.fillStyle = '#4a3d31';
    ctx.font = `30px ${ARABIC_FONT_STACK}`;
    ctx.fillText(this.book.author || 'مؤلف مجهول', w / 2, y);

    // Colophon emblem
    const emblemY = h - 290;
    ctx.strokeStyle = 'rgba(92, 74, 54, 0.35)';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.arc(w / 2, emblemY, 26, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(w / 2, emblemY, 18, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(w / 2, emblemY, 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#7a6855';
    ctx.font = `18px ${ARABIC_FONT_STACK}`;
    ctx.fillText(`${this.pageCount} صفحة · أرشيف القراءة`, w / 2, h - 138);
    ctx.textAlign = 'left';
  }

  private drawArabicContentsPage(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const marginX = 96;
    const contentW = w - marginX * 2;
    const accent = this.book.spineColor || '#1f4f3d';

    ctx.textAlign = 'right';
    ctx.fillStyle = '#534538';
    ctx.font = `24px ${ARABIC_FONT_STACK}`;
    const epigraphLines = wrapLines(ctx, `«${this.theme.epigraph}»`, contentW - 30);
    let y = 180;
    for (const line of epigraphLines) {
      ctx.fillText(line, w - marginX - 16, y);
      y += 42;
    }

    ctx.fillStyle = '#7b6b59';
    ctx.font = `18px ${ARABIC_FONT_STACK}`;
    ctx.fillText(`— ${this.theme.epigraphSource}`, w - marginX - 16, y + 16);

    y += 78;
    ctx.fillStyle = accent;
    ctx.fillRect(w - marginX - 58, y, 58, 2);

    y += 58;
    ctx.fillStyle = '#241c15';
    ctx.font = `700 28px ${ARABIC_FONT_STACK}`;
    ctx.fillText('فهرس الفصول', w - marginX, y);
    y += 54;

    const maxChapters = Math.min(
      this.theme.chapters.length,
      Math.max(1, Math.ceil((this.pageCount - 2) / PAGES_PER_CHAPTER)),
    );

    // Measure the widest Arabic chapter prefix so every TOC row aligns cleanly with breathing room
    ctx.font = `600 20px ${ARABIC_FONT_STACK}`;
    let maxLabelWidth = 128;
    for (let i = 0; i < maxChapters; i++) {
      const ord = ARABIC_ORDINALS[i] ?? `${i + 1}`;
      const labelW = ctx.measureText(`الفصل ${ord}:`).width;
      if (labelW > maxLabelWidth) maxLabelWidth = labelW;
    }
    const titleOffsetX = Math.ceil(maxLabelWidth) + 20;
    const titleMaxWidth = Math.max(180, contentW - titleOffsetX - 54);

    for (let i = 0; i < maxChapters; i++) {
      const startPage = 3 + i * PAGES_PER_CHAPTER;
      if (startPage > this.pageCount) break;
      const ord = ARABIC_ORDINALS[i] ?? `${i + 1}`;
      const chapterTitle = this.theme.chapters[i];

      ctx.fillStyle = accent;
      ctx.font = `600 20px ${ARABIC_FONT_STACK}`;
      ctx.textAlign = 'right';
      ctx.fillText(`الفصل ${ord}:`, w - marginX, y);

      ctx.fillStyle = '#2c231b';
      ctx.font = `22px ${ARABIC_FONT_STACK}`;
      ctx.fillText(chapterTitle, w - marginX - titleOffsetX, y, titleMaxWidth);

      ctx.fillStyle = '#6f5f4e';
      ctx.font = `19px ${ARABIC_FONT_STACK}`;
      ctx.textAlign = 'left';
      ctx.fillText(String(startPage), marginX, y);

      ctx.fillStyle = 'rgba(110, 95, 78, 0.24)';
      ctx.fillRect(marginX, y + 14, contentW, 1);
      y += 58;
    }

    ctx.fillStyle = '#7a6855';
    ctx.font = `17px ${ARABIC_FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.fillText('2', w / 2, h - 72);
    ctx.textAlign = 'left';
  }

  private drawArabicBodyPage(
    ctx: CanvasRenderingContext2D,
    pageNum: number,
    w: number,
    h: number,
    chapterNumber: number,
    chapterName: string,
    isChapterStart: boolean,
  ): void {
    const gutterOnRight = pageNum % 2 === 0;
    const outerMargin = 92;
    const innerMargin = 108;
    const leftX = gutterOnRight ? outerMargin : innerMargin;
    const rightX = w - (gutterOnRight ? innerMargin : outerMargin);
    const contentW = rightX - leftX;
    const accent = this.book.spineColor || '#1f4f3d';
    const ord = ARABIC_ORDINALS[(chapterNumber - 1) % ARABIC_ORDINALS.length] ?? String(chapterNumber);

    if (!isChapterStart) {
      ctx.fillStyle = '#7b6b59';
      ctx.font = `17px ${ARABIC_FONT_STACK}`;
      ctx.textAlign = 'center';
      const headerText =
        pageNum % 2 === 1 ? this.book.title : `الفصل ${ord} · ${chapterName}`;
      ctx.fillText(headerText, (leftX + rightX) / 2, 86, contentW);

      ctx.strokeStyle = 'rgba(110, 95, 78, 0.2)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(leftX, 104);
      ctx.lineTo(rightX, 104);
      ctx.stroke();
    }

    let y = isChapterStart ? 176 : 158;

    if (isChapterStart) {
      ctx.textAlign = 'center';
      ctx.fillStyle = accent;
      ctx.font = `600 20px ${ARABIC_FONT_STACK}`;
      ctx.fillText(`الفصل ${ord}`, (leftX + rightX) / 2, y);
      y += 52;

      ctx.fillStyle = '#241c15';
      ctx.font = `700 34px ${ARABIC_FONT_STACK}`;
      const headingLines = wrapLines(ctx, chapterName, contentW - 30);
      for (const line of headingLines) {
        ctx.fillText(line, (leftX + rightX) / 2, y);
        y += 48;
      }

      ctx.fillStyle = accent;
      ctx.fillRect((leftX + rightX) / 2 - 36, y + 4, 72, 2);
      y += 56;
    }

    const bodyFont = `24px ${ARABIC_FONT_STACK}`;
    const lineHeight = 42;
    const paraGap = 20;
    const bottomLimit = h - 126;
    const pool = this.theme.paragraphs;
    let paraOffset = (pageNum * 3 + chapterNumber) % pool.length;

    ctx.textAlign = 'right';
    while (y + lineHeight * 3 < bottomLimit) {
      const text = pool[paraOffset % pool.length];
      paraOffset++;

      ctx.fillStyle = '#261e17';
      ctx.font = bodyFont;
      const lines = wrapLines(ctx, text, contentW);
      for (const line of lines) {
        if (y > bottomLimit) break;
        ctx.fillText(line, rightX, y);
        y += lineHeight;
      }
      y += paraGap;
    }

    ctx.fillStyle = '#6f5f4e';
    ctx.font = `17px ${ARABIC_FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.fillText(String(pageNum), (leftX + rightX) / 2, h - 68);
    ctx.textAlign = 'left';
  }

  private drawTitlePage(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const accent = this.book.spineColor || '#4f3829';

    // Double editorial frame
    ctx.strokeStyle = 'rgba(92, 74, 54, 0.25)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(58, 58, w - 116, h - 116);
    ctx.strokeStyle = 'rgba(92, 74, 54, 0.14)';
    ctx.lineWidth = 1;
    ctx.strokeRect(68, 68, w - 136, h - 136);

    // Top imprint label
    ctx.fillStyle = '#7a6855';
    ctx.font = '600 15px Georgia, "Times New Roman", serif';
    ctx.textAlign = 'center';
    ctx.fillText('Y O U R   K E T A B   E D I T I O N', w / 2, 160);

    // Accent rule
    ctx.fillStyle = accent;
    ctx.fillRect(w / 2 - 44, 186, 88, 2);

    // Book title (wrapped)
    ctx.fillStyle = '#241c15';
    ctx.font = '600 48px Georgia, "Times New Roman", serif';
    const titleLines = wrapLines(ctx, this.book.title, w - 200);
    let y = 340;
    for (const line of titleLines) {
      ctx.fillText(line, w / 2, y);
      y += 62;
    }

    // Subtle ornament divider
    y += 28;
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(w / 2 - 64, y);
    ctx.lineTo(w / 2 - 14, y);
    ctx.moveTo(w / 2 + 14, y);
    ctx.lineTo(w / 2 + 64, y);
    ctx.stroke();

    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.moveTo(w / 2, y - 6);
    ctx.lineTo(w / 2 + 6, y);
    ctx.lineTo(w / 2, y + 6);
    ctx.lineTo(w / 2 - 6, y);
    ctx.closePath();
    ctx.fill();

    // Author
    y += 68;
    ctx.fillStyle = '#4a3d31';
    ctx.font = 'italic 28px Georgia, "Times New Roman", serif';
    ctx.fillText(this.book.author || 'Anonymous', w / 2, y);

    // Colophon emblem near lower third
    const emblemY = h - 300;
    ctx.strokeStyle = 'rgba(92, 74, 54, 0.35)';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.arc(w / 2, emblemY, 26, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(w / 2, emblemY, 18, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(w / 2, emblemY, 4, 0, Math.PI * 2);
    ctx.fill();

    // Bottom publisher line
    ctx.fillStyle = '#7a6855';
    ctx.font = '15px Georgia, "Times New Roman", serif';
    ctx.fillText(`${this.pageCount} PAGES · READING ROOM ARCHIVE`, w / 2, h - 140);
    ctx.textAlign = 'left';
  }

  private drawContentsPage(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const marginX = 96;
    const contentW = w - marginX * 2;
    const accent = this.book.spineColor || '#4f3829';

    // Epigraph block
    ctx.fillStyle = '#534538';
    ctx.font = 'italic 21px Georgia, "Times New Roman", serif';
    const epigraphLines = wrapLines(ctx, `“${this.theme.epigraph}”`, contentW - 40);
    let y = 180;
    for (const line of epigraphLines) {
      ctx.fillText(line, marginX + 20, y);
      y += 33;
    }

    ctx.fillStyle = '#7b6b59';
    ctx.font = '16px Georgia, "Times New Roman", serif';
    ctx.fillText(`— ${this.theme.epigraphSource}`, marginX + 20, y + 14);

    // Divider
    y += 78;
    ctx.fillStyle = accent;
    ctx.fillRect(marginX, y, 56, 2);

    // Contents heading
    y += 58;
    ctx.fillStyle = '#241c15';
    ctx.font = '600 22px Georgia, "Times New Roman", serif';
    ctx.fillText('C O N T E N T S', marginX, y);
    y += 48;

    const maxChapters = Math.min(
      this.theme.chapters.length,
      Math.max(1, Math.ceil((this.pageCount - 2) / PAGES_PER_CHAPTER)),
    );

    for (let i = 0; i < maxChapters; i++) {
      const startPage = 3 + i * PAGES_PER_CHAPTER;
      if (startPage > this.pageCount) break;
      const roman = toRoman(i + 1);
      const chapterTitle = this.theme.chapters[i];

      ctx.fillStyle = accent;
      ctx.font = '600 17px Georgia, "Times New Roman", serif';
      ctx.fillText(roman, marginX, y);

      ctx.fillStyle = '#2c231b';
      ctx.font = '20px Georgia, "Times New Roman", serif';
      ctx.fillText(chapterTitle, marginX + 54, y);

      ctx.fillStyle = '#6f5f4e';
      ctx.font = '18px Georgia, "Times New Roman", serif';
      ctx.textAlign = 'right';
      ctx.fillText(String(startPage), w - marginX, y);
      ctx.textAlign = 'left';

      // Subtle dotted leader
      ctx.fillStyle = 'rgba(110, 95, 78, 0.28)';
      ctx.fillRect(marginX + 54, y + 12, contentW - 54, 1);

      y += 54;
    }

    // Folio at bottom
    ctx.fillStyle = '#7a6855';
    ctx.font = '16px Georgia, "Times New Roman", serif';
    ctx.textAlign = 'center';
    ctx.fillText('ii', w / 2, h - 72);
    ctx.textAlign = 'left';
  }

  private drawBodyPage(
    ctx: CanvasRenderingContext2D,
    pageNum: number,
    w: number,
    h: number,
    chapterNumber: number,
    chapterName: string,
    isChapterStart: boolean,
  ): void {
    const isLeftPage = pageNum % 2 === 1;
    const outerMargin = 92;
    const innerMargin = 108;
    const leftX = isLeftPage ? outerMargin : innerMargin;
    const rightX = w - (isLeftPage ? innerMargin : outerMargin);
    const contentW = rightX - leftX;
    const accent = this.book.spineColor || '#4f3829';

    // Running header (suppressed on chapter opening pages)
    if (!isChapterStart) {
      ctx.fillStyle = '#7b6b59';
      ctx.font = '14px Georgia, "Times New Roman", serif';
      ctx.textAlign = 'center';
      const headerText = isLeftPage
        ? this.book.title.toUpperCase()
        : `CHAPTER ${toRoman(chapterNumber)} · ${chapterName.toUpperCase()}`;
      ctx.fillText(headerText, (leftX + rightX) / 2, 86, contentW);

      ctx.strokeStyle = 'rgba(110, 95, 78, 0.2)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(leftX, 102);
      ctx.lineTo(rightX, 102);
      ctx.stroke();
      ctx.textAlign = 'left';
    }

    let y = isChapterStart ? 176 : 154;

    if (isChapterStart) {
      ctx.textAlign = 'center';
      ctx.fillStyle = accent;
      ctx.font = '600 15px Georgia, "Times New Roman", serif';
      ctx.fillText(`C H A P T E R   ${toRoman(chapterNumber)}`, (leftX + rightX) / 2, y);
      y += 46;

      ctx.fillStyle = '#241c15';
      ctx.font = '600 32px Georgia, "Times New Roman", serif';
      const headingLines = wrapLines(ctx, chapterName, contentW - 40);
      for (const line of headingLines) {
        ctx.fillText(line, (leftX + rightX) / 2, y);
        y += 42;
      }

      ctx.fillStyle = accent;
      ctx.fillRect((leftX + rightX) / 2 - 32, y + 6, 64, 2);
      y += 58;
      ctx.textAlign = 'left';
    }

    // Body paragraphs
    const bodyFont = '22px Georgia, "Times New Roman", serif';
    const lineHeight = 35;
    const paraGap = 18;
    const bottomLimit = h - 126;
    const pool = this.theme.paragraphs;
    let paraOffset = (pageNum * 3 + chapterNumber) % pool.length;
    let firstPara = true;

    while (y + lineHeight * 3 < bottomLimit) {
      const text = pool[paraOffset % pool.length];
      paraOffset++;

      if (firstPara && isChapterStart) {
        // Ornamental drop cap with measured horizontal clearance
        const initial = text.charAt(0);
        const rest = text.slice(1);

        ctx.fillStyle = accent;
        ctx.font = '600 66px Georgia, "Times New Roman", serif';
        const dropW = Math.max(46, Math.ceil(ctx.measureText(initial).width) + 14);
        ctx.fillText(initial, leftX, y + 48);

        ctx.fillStyle = '#2a221b';
        ctx.font = bodyFont;

        // First two lines beside drop cap
        const words = rest.split(/\s+/);
        let idx = 0;
        for (let row = 0; row < 2 && idx < words.length; row++) {
          let line = '';
          while (idx < words.length) {
            const next = line ? `${line} ${words[idx]}` : words[idx];
            if (ctx.measureText(next).width <= contentW - dropW || !line) {
              line = next;
              idx++;
            } else {
              break;
            }
          }
          ctx.fillText(line, leftX + dropW, y);
          y += lineHeight;
        }

        // Remaining lines full width
        const remainingText = words.slice(idx).join(' ');
        if (remainingText) {
          const restLines = wrapLines(ctx, remainingText, contentW);
          for (const line of restLines) {
            if (y > bottomLimit) break;
            ctx.fillText(line, leftX, y);
            y += lineHeight;
          }
        }
      } else {
        ctx.fillStyle = '#2a221b';
        ctx.font = bodyFont;
        const indent = firstPara ? 0 : 34;
        const lines = wrapLines(ctx, text, contentW, indent);
        for (let i = 0; i < lines.length; i++) {
          if (y > bottomLimit) break;
          ctx.fillText(lines[i], leftX + (i === 0 ? indent : 0), y);
          y += lineHeight;
        }
      }

      y += paraGap;
      firstPara = false;

      // Occasional tasteful editorial pull-quote every 5th page
      if (!isChapterStart && pageNum % 5 === 0 && y + 110 < bottomLimit && paraOffset % 2 === 0) {
        y += 8;
        ctx.fillStyle = accent;
        ctx.fillRect(leftX + 12, y - 16, 3, 66);

        ctx.fillStyle = '#4f4236';
        ctx.font = 'italic 20px Georgia, "Times New Roman", serif';
        const qLines = wrapLines(ctx, this.theme.epigraph, contentW - 44).slice(0, 2);
        for (const ql of qLines) {
          ctx.fillText(ql, leftX + 28, y);
          y += 30;
        }
        y += 22;
      }
    }

    // Page folio at bottom
    ctx.fillStyle = '#6f5f4e';
    ctx.font = '16px Georgia, "Times New Roman", serif';
    ctx.textAlign = 'center';
    ctx.fillText(String(pageNum), (leftX + rightX) / 2, h - 68);
    ctx.textAlign = 'left';
  }
}

/**
 * Computes normalized [0..1] WordBox layout for a given sample book and 1-indexed page number.
 */
export function getSamplePageWords(book: Book, pageNum: number): WordBox[] {
  const source = new SamplePageSource(book, 1);
  try {
    return source.getPageWordsSync(pageNum);
  } finally {
    source.dispose();
  }
}
