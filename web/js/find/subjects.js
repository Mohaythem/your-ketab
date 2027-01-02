// What a text is about, and when it was written. For Project Gutenberg's its own catalogue says so (assets/about, made by tools/catalogue/about.py);
// Standard Ebooks has the same works; the Greek and Latin libraries say nothing, so for them it is known by the author, from the table
// here. A period is the time an author was at work in, not a date of the text: a book by Goethe is of the 18th century and the 19th.
import { fold } from './words.js';

export const SUBJECTS = { n: 'Novels', s: 'Short stories', c: 'Crime', f: 'Science fiction & fantasy', a: 'Adventure', l: 'Romance', o: 'Historical novels', u: 'Humour', k: 'For children', p: 'Poetry', d: 'Drama', g: 'Myths & folklore', h: 'Philosophy', r: 'Religion', i: 'History', b: 'Biography', t: 'Travel', e: 'Essays, letters & speeches', w: 'Politics & society', x: 'Science', m: 'Medicine & psychology', y: 'Nature', v: 'Art & architecture', q: 'Music', j: 'Language & reference', z: 'Crafts & technology', J: 'Magazines' };
/** A book of several kinds is, above all, of the first of these. */
export const FIRST = 'cfknsoalgudpqvmyxztbhriwejJ';
export const mainOf = (sub) => [...(sub || '')].sort((a, b) => FIRST.indexOf(a) - FIRST.indexOf(b))[0] || null;
export const ERAS = { anc: 'Antiquity', med: 'Middle Ages', c15: '15th–16th century', c17: '17th century', c18: '18th century', c19: '19th century', c20: '20th century' };
const SPANS = [['anc', -3000, 600], ['med', 600, 1400], ['c15', 1400, 1600], ['c17', 1600, 1700], ['c18', 1700, 1800], ['c19', 1800, 1900], ['c20', 1900, 2100]];

/** The periods of somebody born in b, dead in d (or at work from b to d: active). */
export function erasOf(b, d, active = false) {
  let from = active ? b : b !== null ? b + 20 : d - 40;
  let to = active ? d : d !== null ? d : b + 60;
  if (to < from) to = from;
  if (!active && d !== null && b !== null) to = Math.min(to, b + 85);
  const long = to - from || 1;
  // (fifteen years of work, or a good part of it)
  return SPANS.filter(([, a, z]) => {
    const n = Math.min(to, z) - Math.max(from, a);
    return n >= 15 || (n >= 0 && n >= 0.45 * long);
  }).map(([k]) => k);
}

/** The one of them most of their work fell in. */
export function mostOf(b, d, active = false) {
  const from = active ? b ?? d : b !== null ? b + 20 : d - 40;
  const to = Math.max(from + 1, active ? d ?? b : Math.min(d ?? 9999, (b ?? d - 60) + 70));
  return SPANS.map(([k, a, z]) => [k, Math.min(to, z) - Math.max(from, a)]).sort((x, y) => y[1] - x[1])[0][0];
}

const ANCIENT = {
  h: 'plato aristotle aristoteles plotinus proclus porphyry porphyrius iamblichus epicurus epictetus themistius philodemus philodemos aphrodisias simplicius olympiodorus philoponus damascius syrianus chrysippus zeno democritus heraclitus parmenides empedocles pythagoras theophrastus laertius boethius antisthenes teles musonius hierocles posidonius anaxagoras anaximander critias speusippus xenocrates xenophanes hermetica hermeticum areopagite philosopher philosophus sages gemistus asclepius ammonius elias priscianus cleanthes panaetius sallustius aristoxenus seneca julian julianus philo',
  i: 'herodotus thucydides xenophon polybius diodorus appian appianus arrian arrianus halicarnassus halicarnassensis josephus plutarch plutarchus dio procopius ctesias hecataeus hellanicus ephorus theopompus timaeus livy livius tacitus suetonius sallust sallustius caesar nepos malalas historian historici historical agathias eunapius theopompus phylarchus manetho berossus acropolites porphyrogenitus protector curtius ammianus eutropius justinus florus velleius hellenica memnon nicolaus alexandri',
  b: 'plutarch plutarchus suetonius nepos laertius philostratus lives vitae life',
  d: 'aeschylus sophocles euripides aristophanes menander plautus terentius terence cratinus eupolis alexis antiphanes philemon pherecrates epicharmus comic tragic tragica comica tragedian choerilus machon anaxandrides eubulus diphilus strattis herodas sophron timocles',
  p: 'homer homerus homeric homerici hesiod hesiodus pindar pindarus sappho alcaeus bacchylides theognis theocritus callimachus aratus moschus bion anacreon archilochus simonides vergilius virgil horatius horace ovidius ovid lucretius catullus propertius tibullus juvenal juvenalis martial martialis lucan lucanus statius claudian claudianus ausonius prudentius nonnus oppian nicander anthologia anthologiae hymni hymnic hymn epica epic rhianus euphorion corinna solon tyrtaeus mimnermus semonides hipponax ibycus stesichorus alcman quintus musaeus colluthus tryphiodorus babrius paean paeanes orphica orphic pisides antimachus erinna philetas hermesianax poet melodist christodorus silius valerius persius phaedrus poetry',
  e: 'demosthenes lysias isocrates isaeus aeschines antiphon andocides hyperides hypereides dinarchus lycurgus aristides libanius cicero quintilian quintilianus hermogenes himerius rhetor rhetorica rhetorical rhetorician orator sophist lucian lucianus alciphron chrysostom synesius fronto plinius pliny gorgias demades aphthonius longinus demetrius polemon choricius aelian gellius plutarch plutarchus seneca',
  m: 'galen galenus hippocrates hippocratic oribasius aretaeus soranus rufus dioscorides aetius medici medical tralles aegineta celsus erasistratus herophilus hippiatrica hippiatric palladius',
  x: 'euclid euclides archimedes archimede ptolemy ptolemaeus hero heron diophantus nicomachus hipparchus theon geminus eutocius pappus aristarchus autolycus cleomedes astrologica astrology alchemica alchemist dorotheus vettius eudoxus eratosthenes serenus hypsicles aelianus vitruvius frontinus palchus',
  r: 'septuaginta septuagint testament testamentum chrysostomus athanasius origenes origen eusebius basilius basil gregorius gregory nyssenus nazianzenus cyrillus cyril ephraem ephraem severianus hippolytus epiphanius theodoretus theodoret didymus amphilochius damascenus irenaeus tertullian tertullianus augustine augustinus jerome hieronymus methodius martyr macarius nestorius evagrius catenae sancti prophetarum apostol clemens clement ignatius polycarp hermas barnabas tatian athenagoras theophilus melito leontius maximus oecumenius romanus arius apollinaris apocalypsis acta evangelium metaphrastes philo thaumaturgus lactantius ambrose minucius cyprian apophthegmata bible scythopolis',
  j: 'scholia grammat grammatici grammarian grammaticus grammaticam herodian herodianus harpocration pollux suda lexicon lexicons lexicogr dyscolus choeroboscus hephaestion phrynichus aristonicus commentary commentaria orion moeris philol photius hesychius donatus servius priscian varro prolegomena paroemiogr',
  t: 'strabo pausanias agathemerus agatharchides dionysius periegetes scylax marcian geographi cosmas stephanus dicaearchus hanno',
  n: 'longus tatius chariton apuleius petronius erotic erotica narrative lollianus iamblichus achilles',
  g: 'apollodorus palaephatus antoninus parthenius hyginus conon aesop aesopus aesopica heraclitus',
};
// (who wrote after antiquity, among the Greek)
const LATER = 'photius psellus eustathius porphyrogenitus metaphrastes acropolites choeroboscus arethas codinus bessarion gemistus gennadius palaeologica damascenus suda tzetzes planudes comnena cedrenus zonaras theophanes nicephorus gregoras cantacuzenus pachymeres chalcocondyles ducas sphrantzes metochites italus blemmydes arethas'.split(' ');
const known = new Map();
for (const [code, names] of Object.entries(ANCIENT)) for (const n of names.split(' ')) known.set(n, (known.get(n) || '') + code);
const later = new Set(LATER);
/** An author of the Greek and Latin libraries: { sub, eras }. */
export function ancient(author) {
  const words = fold(author).split(' ');
  return { sub: [...new Set(words.flatMap((w) => [...(known.get(w) || '')]))].join(''), eras: words.some((w) => later.has(w)) ? ['med'] : ['anc'] };
}
export const IDEALISTS = /Hegel|Fichte|Schelling|Jacobi|Reinhold|Maimon|Schulze/;
