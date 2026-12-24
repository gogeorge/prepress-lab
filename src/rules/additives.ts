/**
 * Additive reference data, from automations/label-validation. Used to check
 * that additives are declared with their functional class (EU 1169/2011,
 * Annex VII, Part C) and that sweeteners carry their statements (Annex III).
 */
import type { Locale } from "../model/types";

export type AdditiveClass =
  | "acid" | "acidity regulator" | "anti-caking agent" | "antioxidant" | "bulking agent" | "colour" | "emulsifier" | "emulsifying salt"
  | "flavour enhancer" | "flour treatment agent" | "gelling agent" | "glazing agent" | "humectant" | "modified starch" | "preservative"
  | "raising agent" | "stabiliser" | "sweetener" | "thickener" | "firming agent" | "packaging gas" | "anti-foaming agent";

/** Class words as they appear on labels, normalised (no accents, lower case). Stems, matched anywhere before the additive. */
export const CLASS_WORDS: Record<AdditiveClass, Partial<Record<Locale, string[]>>> = {
  acid: { en: ["acid"], ro: ["acidifiant"], bg: ["киселина"], el: ["οξυ", "μεσο οξινισης"] },
  "acidity regulator": { en: ["acidity regulator"], ro: ["corector", "regulator de aciditate"], bg: ["регулатор"], el: ["ρυθμιστ"] },
  "anti-caking agent": { en: ["anti-caking", "anticaking"], ro: ["antiaglomerant"], bg: ["антислепващ", "против слепване"], el: ["αντισυσσωμ"] },
  "anti-foaming agent": { en: ["anti-foaming", "antifoaming"], ro: ["antispumant"], bg: ["антипен"], el: ["αντιαφρ"] },
  antioxidant: { en: ["antioxidant"], ro: ["antioxidant"], bg: ["антиоксидант"], el: ["αντιοξειδ"] },
  "bulking agent": { en: ["bulking"], ro: ["incarcare"], bg: ["обемообразу", "пълнител"], el: ["διογκωτικ"] },
  colour: { en: ["colour", "color"], ro: ["colorant"], bg: ["оцветител"], el: ["χρωστικ"] },
  emulsifier: { en: ["emulsifier"], ro: ["emulgator", "emulsifiant"], bg: ["емулгатор"], el: ["γαλακτωματοπ"] },
  "emulsifying salt": { en: ["emulsifying"], ro: ["sare de topire", "saruri de topire", "emulsifiere"], bg: ["емулгиращ", "емулгаторни"], el: ["γαλακτωματοπ"] },
  "firming agent": { en: ["firming"], ro: ["intarire"], bg: ["втвърд"], el: ["σκληρυντικ"] },
  "flavour enhancer": { en: ["flavour enhancer", "flavor enhancer"], ro: ["potentiator", "amplificator"], bg: ["овкусител"], el: ["ενισχυτικ"] },
  "flour treatment agent": { en: ["flour treatment"], ro: ["tratare a fainii"], bg: ["обработка на брашно"], el: ["αλευρ"] },
  "gelling agent": { en: ["gelling"], ro: ["gelifiant", "gelatinizant"], bg: ["желира"], el: ["πηκτωματογον"] },
  "glazing agent": { en: ["glazing"], ro: ["glazurare"], bg: ["глазир"], el: ["γλασαρισμα", "στιλβωτικ"] },
  humectant: { en: ["humectant"], ro: ["umectant", "umezire"], bg: ["влагозадърж"], el: ["υγροσκοπικ", "υγραντικ"] },
  "modified starch": { en: ["starch"], ro: ["amidon"], bg: ["нишесте"], el: ["αμυλο"] },
  "packaging gas": { en: ["gas", "protective atmosphere"], ro: ["gaz", "atmosfera protectoare"], bg: ["газ"], el: ["αερι"] },
  preservative: { en: ["preservative"], ro: ["conservant"], bg: ["консервант"], el: ["συντηρητικ"] },
  "raising agent": { en: ["raising"], ro: ["afanare", "afanator"], bg: ["набухвател"], el: ["διογκωτικ"] },
  stabiliser: { en: ["stabiliser", "stabilizer"], ro: ["stabilizator"], bg: ["стабилизатор"], el: ["σταθεροποιητ"] },
  sweetener: { en: ["sweetener"], ro: ["indulcitor"], bg: ["подсладител"], el: ["γλυκαντικ"] },
  thickener: { en: ["thickener"], ro: ["ingrosare", "agent de ingrosare"], bg: ["сгъстител"], el: ["πυκνωτικ"] },
};

/** Official names of the categories in Annex VII, Part C, for the fixes and messages. English is the key itself. */
export const CLASS_NAMES: Record<Exclude<AdditiveClass, "packaging gas">, Record<"ro" | "bg" | "el", string>> = {
  acid: { ro: "acidifiant", bg: "киселина", el: "μέσο οξίνισης" },
  "acidity regulator": { ro: "corector de aciditate", bg: "регулатор на киселинност", el: "ρυθμιστής οξύτητας" },
  "anti-caking agent": { ro: "agent antiaglomerant", bg: "антислепващ агент", el: "αντισυσσωματωτικό" },
  "anti-foaming agent": { ro: "antispumant", bg: "антипенител", el: "αντιαφριστικό" },
  antioxidant: { ro: "antioxidant", bg: "антиоксидант", el: "αντιοξειδωτικό" },
  "bulking agent": { ro: "agent de încărcare", bg: "пълнител", el: "διογκωτικό" },
  colour: { ro: "colorant", bg: "оцветител", el: "χρωστική ουσία" },
  emulsifier: { ro: "emulsifiant", bg: "емулгатор", el: "γαλακτωματοποιητής" },
  "emulsifying salt": { ro: "săruri de topire", bg: "емулгаторни соли", el: "γαλακτωματοποιητικά άλατα" },
  "firming agent": { ro: "agent de întărire", bg: "втвърдител", el: "σκληρυντικό" },
  "flavour enhancer": { ro: "potențiator de aromă", bg: "овкусител", el: "ενισχυτικό γεύσης" },
  "flour treatment agent": { ro: "agent de tratare a făinii", bg: "агент за обработка на брашното", el: "βελτιωτικό αλεύρων" },
  "gelling agent": { ro: "agent gelatinizant", bg: "желиращ агент", el: "πηκτωματογόνο" },
  "glazing agent": { ro: "agent de glazurare", bg: "глазиращ агент", el: "υλικό για γλασάρισμα" },
  humectant: { ro: "agent de umezire", bg: "влагозадържащ агент", el: "υγροσκοπικό μέσο" },
  "modified starch": { ro: "amidon modificat", bg: "модифицирано нишесте", el: "τροποποιημένο άμυλο" },
  preservative: { ro: "conservant", bg: "консервант", el: "συντηρητικό" },
  "raising agent": { ro: "agent de afânare", bg: "набухвател", el: "διογκωτικό αρτοποιίας" },
  stabiliser: { ro: "stabilizator", bg: "стабилизатор", el: "σταθεροποιητής" },
  sweetener: { ro: "îndulcitor", bg: "подсладител", el: "γλυκαντικό" },
  thickener: { ro: "agent de îngroșare", bg: "сгъстител", el: "πυκνωτικό μέσο" },
};
export const className = (c: AdditiveClass, locale: Locale) => (locale === "en" || c === "packaging gas" ? c : CLASS_NAMES[c][locale]);

/**
 * Whether an additive's function is clear from its number alone. The law asks
 * for the function it has in this food, so where there is a real choice (cocoa
 * with E501, say) the studio only gives an example and a person decides.
 */
export const hasOneFunction = (classes: AdditiveClass[]) => classes.length === 1 || classes[0] === "emulsifier" || (classes[0] === "sweetener" && classes.length === 2);

/** E-number → classes it may be declared under, the usual one first. */
export const E_NUMBERS: Record<string, AdditiveClass[]> = {};
const add = (classes: AdditiveClass[], codes: string) => { for (const c of codes.split(" ")) E_NUMBERS[c] = classes; };
add(["colour"], "E100 E101 E102 E104 E110 E120 E122 E124 E129 E131 E132 E133 E140 E141 E150a E150b E150c E150d E153 E160a E160b E160c E162 E163 E170 E171 E172");
add(["preservative"], "E200 E202 E203 E210 E211 E212 E220 E221 E222 E223 E224 E226 E227 E228 E249 E250 E251 E252 E280 E281 E282");
add(["antioxidant"], "E300 E301 E302 E304 E306 E307 E308 E309 E310 E319 E320 E321 E392");
add(["acid", "acidity regulator", "antioxidant"], "E260 E270 E296 E330 E334 E338");
add(["acidity regulator", "stabiliser", "emulsifying salt", "raising agent", "antioxidant"], "E261 E262 E325 E326 E327 E331 E332 E333 E335 E336 E339 E340 E341 E575");
add(["emulsifier", "stabiliser", "antioxidant"], "E322");
add(["emulsifier", "stabiliser", "thickener"], "E432 E433 E435 E442 E471 E472a E472b E472c E472e E473 E475 E476 E477 E481 E482 E491 E492");
add(["thickener", "stabiliser", "gelling agent", "emulsifier"], "E400 E401 E404 E406 E407 E407a E410 E412 E413 E414 E415 E417 E418 E440");
add(["humectant", "sweetener", "stabiliser", "bulking agent"], "E422 E1200 E1520");
add(["raising agent", "acidity regulator", "stabiliser", "emulsifying salt"], "E450 E451 E452 E500 E501 E503 E504");
add(["stabiliser", "thickener", "bulking agent", "anti-caking agent", "emulsifier"], "E460 E461 E464 E466 E468");
add(["firming agent", "stabiliser", "acidity regulator"], "E509 E516");
add(["acidity regulator", "acid", "firming agent", "raising agent"], "E524 E525 E526 E541");
add(["anti-caking agent"], "E535 E536 E551 E552 E553b E554");
add(["flavour enhancer"], "E620 E621 E627 E631 E635");
add(["anti-foaming agent", "emulsifier", "anti-caking agent"], "E900");
add(["glazing agent"], "E901 E902 E903 E904 E905");
add(["flour treatment agent"], "E920");
add(["packaging gas"], "E290 E938 E941 E942 E948");
add(["sweetener", "humectant", "bulking agent", "stabiliser"], "E420 E421 E953 E965 E966 E967 E968");
add(["sweetener", "flavour enhancer"], "E950 E951 E952 E954 E955 E957 E959 E960 E960a E960c E961 E962 E969");
add(["modified starch", "thickener", "stabiliser", "emulsifier"], "E1404 E1410 E1412 E1413 E1414 E1420 E1422 E1440 E1442 E1450 E1451");

/** Names, normalised, that mean a sweetener is present. Stems. */
export const SWEETENER_NAMES = [
  "maltitol", "sorbitol", "xylitol", "xilitol", "erythritol", "eritritol", "isomalt", "lactitol", "mannitol", "manitol", "aspartam", "sucralos", "sucraloz",
  "acesulfam", "saccharin", "zaharin", "steviol", "stevia",
  "малтитол", "сорбитол", "ксилитол", "еритритол", "изомалт", "аспартам", "сукралоз", "ацесулфам", "захарин", "стевиол",
  "μαλτιτολ", "σορβιτολ", "ξυλιτολ", "ερυθριτολ", "ισομαλτ", "ασπαρταμ", "σουκραλοζ", "ακεσουλφαμ", "σακχαριν", "στεβιολ",
];
export const POLYOL_CODES = ["E420", "E421", "E953", "E965", "E966", "E967", "E968"];
export const POLYOL_NAMES = ["maltitol", "sorbitol", "xylitol", "xilitol", "erythritol", "eritritol", "isomalt", "lactitol", "mannitol", "manitol", "poliol", "polyol",
  "малтитол", "сорбитол", "ксилитол", "еритритол", "изомалт", "полиол", "μαλτιτολ", "σορβιτολ", "ξυλιτολ", "ερυθριτολ", "ισομαλτ", "πολυολ"];
export const ASPARTAME = ["aspartam", "аспартам", "ασπαρταμ"];
