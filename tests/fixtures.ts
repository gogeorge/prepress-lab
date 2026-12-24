import type { ProductRow } from "../src/model/product";

const n = (per100: number) => ({ per100 });
/** Made-up products in 4caster's shape. */
export const rows: ProductRow[] = [
  {
    id: "11111111-1111-4111-8111-111111111111", sku: "SPR-350", name: "Hazelnut spread 350g", brand: "Exemplu", ean: "5941234567899",
    origin_country: "RO", net_quantity: 350, net_unit: "g", weight_label: null, allergens: ["nuts", "milk", "soy"], may_contain: ["gluten", "sesame"],
    nutrition: { basis: "100g", energyKj: n(2252), energyKcal: n(539), fat: n(31), saturates: n(5.6), carbohydrate: n(57), sugars: n(56), fibre: n(3.4), protein: n(6.3), salt: n(0.107) },
    updated_at: "2026-11-02T10:00:00+00:00",
    product_translations: [
      { locale: "en", name: "Hazelnut spread with cocoa", subtitle: null, ingredients: "Sugar, palm oil, hazelnuts 13%, low-fat cocoa 7.4%, skimmed milk powder 6.6%, whey powder (milk), emulsifier: lecithins (soya), vanillin", storage: "Store in a cool, dry place. Do not refrigerate.", updated_at: "2026-11-02T10:00:00+00:00" },
      { locale: "ro", name: "Cremă de alune cu cacao", subtitle: null, ingredients: "Zahăr, ulei de palmier, alune de pădure 13%, cacao cu conținut redus de grăsime 7,4%, lapte praf degresat 6,6%, zer praf (din lapte), emulsifiant: lecitine (din soia), vanilină", storage: "A se păstra la loc răcoros și uscat. A nu se ține la frigider.", updated_at: "2026-11-05T10:00:00+00:00" },
      { locale: "bg", name: "Крем с лешници и какао", subtitle: null, ingredients: "Захар, палмово масло, лешници 13%, нискомаслено какао 7,4%, обезмаслено сухо мляко 6,6%, суроватка на прах (мляко), емулгатор: лецитини (соя), ванилин", storage: "Да се съхранява на сухо и хладно място.", updated_at: "2026-11-05T10:00:00+00:00" },
      { locale: "el", name: "Επάλειμμα φουντουκιού με κακάο", subtitle: null, ingredients: "Ζάχαρη, φοινικέλαιο, φουντούκια 13%, κακάο με χαμηλά λιπαρά 7,4%, άπαχο γάλα σε σκόνη 6,6%, ορός γάλακτος σε σκόνη, γαλακτωματοποιητής: λεκιθίνες (σόγια), βανιλίνη", storage: "Φυλάσσεται σε δροσερό και ξηρό μέρος.", updated_at: "2026-11-05T10:00:00+00:00" },
    ],
  },
  {
    id: "22222222-2222-4222-8222-222222222222", sku: "CHO-100", name: "Dark chocolate maltitol 100g", brand: "Exemplu", ean: null,
    origin_country: "EU", net_quantity: "100", net_unit: "g", weight_label: null, allergens: ["milk"], may_contain: [],
    nutrition: { basis: "100g", energyKj: n(1900), energyKcal: n(454), fat: n(36), saturates: n(22), carbohydrate: n(46), sugars: n(1), protein: n(8), salt: n(0.02), extra: [{ name: "Polyols", unit: "g", per100: 38 }] },
    updated_at: "2026-10-01T10:00:00+00:00",
    product_translations: [{ locale: "en", name: "Dark chocolate", subtitle: null, ingredients: "Cocoa mass, maltitol, cocoa butter, E322 (soya)", storage: null, updated_at: "2026-10-01T10:00:00+00:00" }],
  },
];
