// One person, many spellings. What the lists themselves have (Dostoevsky, Dostoyevsky) is brought together by how it sounds; what
// doesn't sound alike, or is written in another script, stands here: a line of forms for each.
import { fold } from './words.js';

const FORMS = `
homer homerus homeros homere omero homero Ὅμηρος | hesiod hesiodus hesiodos hesiode Ἡσίοδος | aeschylus aischylos eschyle eschylus Αἰσχύλος
sophocles sophokles sophocle Σοφοκλῆς | euripides euripide Εὐριπίδης | aristophanes aristophane Ἀριστοφάνης | menander menandros menandre Μένανδρος
pindar pindarus pindaros pindare Πίνδαρος | sappho sapho psappho Σαπφώ | bacchylides bakchylides Βακχυλίδης | theognis Θέογνις
herodotus herodotos herodot herodote Ἡρόδοτος | thucydides thukydides thucydide Θουκυδίδης | xenophon xenophone Ξενοφῶν | polybius polybios polybe Πολύβιος
plato platon platone Πλάτων | aristotle aristoteles aristote aristotele Ἀριστοτέλης | theophrastus theophrastos theophraste theophrast Θεόφραστος
demosthenes demosthene Δημοσθένης | lysias Λυσίας | isocrates isokrates isocrate Ἰσοκράτης | aeschines aischines Αἰσχίνης | isaeus isaios Ἰσαῖος | hyperides hypereides Ὑπερείδης
plutarch plutarchus plutarchos plutarque plutarco Πλούταρχος | lucian lucianus loukianos lucien lukian luciano Λουκιανός | plotinus plotinos plotin plotino Πλωτῖνος
proclus proklos proklus proclo Πρόκλος | porphyry porphyrius porphyrios porphyre Πορφύριος | iamblichus iamblichos jamblichus jamblich jamblique Ἰάμβλιχος
epictetus epiktetos epiktet epictete epitteto Ἐπίκτητος | epicurus epikouros epikur epicure Ἐπίκουρος | euclid euclides eukleides euklid euclide Εὐκλείδης
hippocrates hippokrates hippocrate Ἱπποκράτης | galen galenus galenos galien Γαληνός | archimedes archimede Ἀρχιμήδης | ptolemy ptolemaeus ptolemaios ptolemee Πτολεμαῖος
strabo strabon Στράβων | pausanias Παυσανίας | diodorus diodoros diodore Διόδωρος | josephus josephe iosephus Ἰώσηπος | philo philon Φίλων | aesop aesopus aisopos esope asop esopo Αἴσωπος
theocritus theokritos theokrit theocrite Θεόκριτος | callimachus kallimachos callimaque Καλλίμαχος | apollonius apollonios Ἀπολλώνιος | longus longos Λόγγος | heliodorus heliodoros heliodore Ἡλιόδωρος
heraclitus herakleitos heraklit heraclite Ἡράκλειτος | parmenides parmenide Παρμενίδης | empedocles empedokles empedocle Ἐμπεδοκλῆς | pythagoras pythagore Πυθαγόρας | anaxagoras anaxagore Ἀναξαγόρας
damascius damaskios Δαμάσκιος | simplicius simplikios Σιμπλίκιος | philostratus philostratos philostrate Φιλόστρατος | athenaeus athenaios athenee Ἀθήναιος | dionysius dionysios denys Διονύσιος
origen origenes origene Ὠριγένης | eusebius eusebios eusebe Εὐσέβιος | chrysostom chrysostomus chrysostomos chrysostome Χρυσόστομος | basil basilius basilios basile Βασίλειος | gregory gregorius gregorios gregoire gregor Γρηγόριος
clement clemens klemens Κλήμης | athanasius athanasios athanase Ἀθανάσιος | cavafy kavafis cavafis Καβάφης | papadiamantis papadiamantes Παπαδιαμάντης | palamas Παλαμάς
virgil vergil vergilius virgilius virgile virgilio | horace horatius horaz orazio horacio | ovid ovidius ovide ovidio | livy livius livio | cicero ciceron cicerone | tacitus tacite tacito
pliny plinius pline plinio | terence terentius terenz terenzio | plautus plaute plauto | lucretius lucrece lukrez lucrezio | catullus catulle catullo | juvenal juvenalis iuvenalis giovenale | martial martialis marziale
sallust sallustius salluste sallustio | seneca seneque | quintilian quintilianus quintilien | suetonius sueton suetone svetonio | caesar cesar cesare | propertius properce properz | tibullus tibulle tibull | lucan lucanus lucain lukan
augustine augustinus augustin agostino agustin | boethius boece boezio | jerome hieronymus | apuleius apulee apuleio | aquinas aquin aquino | erasmus erasme erasmo | descartes cartesius cartesio | petrarch petrarca petrarque
boccaccio boccace | machiavelli machiavel macchiavelli | ariosto arioste | tasso tasse | copernicus kopernikus kopernik | maimonides rambam
shakespeare shakspere shakspeare shakespear shakespere | chekhov tchekhov chekov tchekov tchekhoff tschechow cechov tsjechov Чехов | turgenev turgenieff turgeniev turgenjew turgenjev tourgueneff tourgenieff turgueniev Тургенев
tolstoy tolstoi Толстой | dostoevsky dostoyevsky Достоевский | pushkin puschkin pouchkine poushkin puskin Пушкин | gogol gogolj Гоголь | gorky gorki gorkij gorkii Горький | lermontov lermontoff lermontow Лермонтов
goncharov gontcharoff gontscharow Гончаров | kropotkin kropotkine Кропоткин | bakunin bakounine Бакунин | lenin Ленин | trotsky trotzki trotski Троцкий | marx Маркс | sienkiewicz sienkievicz
confucius konfuzius kongzi 孔子 | laozi laotse laotze 老子 | mencius mengzi 孟子 | zhuangzi chuangtzu 莊子 | rumi | hafiz hafez حافظ | omar khayyam
andersen | ibsen | strindberg | bjornson | holberg | kierkegaard | hesse | jeanne | zhukovsky joukovsky | rashi רש״י | bialik ביאליק`;

const groups = new Map(); // a form, folded → the forms of its line
for (const line of FORMS.split(/[|\n]/)) {
  const all = [...new Set(line.trim().split(/\s+/).filter(Boolean).map((w) => fold(w).trim()))];
  if (all.length > 1 && !(all[0] === 'omar')) for (const w of all) groups.set(w, all);
}
export const formsOf = (w) => groups.get(w) || null;

/** How a name sounds, whatever alphabet it was brought over from: tolstoi, dostovski. */
export function sound(w) {
  if (w.length < 4 || !/^[a-z]+$/.test(w)) return w;
  return w
    .replace(/[yj]/g, 'i')
    .replace(/w/g, 'v')
    .replace(/ph/g, 'f')
    .replace(/ff\b|f\b/g, 'v')
    .replace(/th/g, 't')
    .replace(/c(?=[^eih]|$)/g, 'k')
    .replace(/(.)\1+/g, '$1')
    .replace(/(?<=[aeou])i(?=[aeou])/g, '')
    .replace(/oe/g, 'o')
    .replace(/ue/g, 'u')
    .replace(/ae/g, 'e');
}

const SMALL = /^(?:de|van|von|vom|du|la|le|di|da|del|della|der|den|ten|ter|st|saint|mac|of|the)$/;
/** Who it is, so that two spellings of one name are one: “d dostovski”. classic: one name is all they had. */
export function person(name, classic = false) {
  const w = fold(name.replace(/\s+(?:of|the|von|the)\s.*$/i, (m) => (classic ? '' : m)).replace(/\([^)]*\)|\b(?:jr|sr)\.?$/gi, '')).trim().split(' ').filter((x) => x && !SMALL.test(x));
  if (!w.length) return '';
  const last = w[w.length - 1];
  const known = classic || w.length === 1 ? w.find((x) => groups.has(x)) : groups.has(last) ? last : null;
  // (Homer; Plutarch and Plutarchus. But Samuel Butler and a Butler of another first name are two)
  const own = known ? sound(groups.get(known)[0]) : sound(last);
  return classic || w.length === 1 || (known && isAncient(known)) ? own : `${w[0][0]} ${own}`;
}
const NEWER = new Set(['shakespeare', 'chekhov', 'turgenev', 'tolstoy', 'dostoevsky', 'pushkin', 'gogol', 'gorky', 'lermontov', 'goncharov', 'kropotkin', 'bakunin', 'lenin', 'trotsky', 'marx', 'sienkiewicz', 'cavafy', 'papadiamantis', 'palamas', 'gregory', 'basil', 'clement', 'dionysius', 'apollonius', 'jerome', 'augustine', 'zhukovsky', 'aquinas', 'martial', 'horace', 'homer', 'virgil', 'terence']);
const isAncient = (w) => !NEWER.has(groups.get(w)[0]);

/** “A, B” or “A & B”: each of them. */
export const people = (author) => author.replace(/\s*\($/, '').split(/,\s+(?!(?:jr|sr|ii|iii|iv)\b)|\s+&\s+|\s+and\s+/i).map((s) => s.trim()).filter(Boolean);
