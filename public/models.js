// Car makes and models commonly sold in Singapore, for search suggestions.
// Works in the browser (window.CarModels) and in Node (require).
// To add a model, add it to its make's list; aliases cover nicknames and
// model codes people type ("merc", "altis", "c200").
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CarModels = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const MAKES = {
    Toyota: ['Corolla Altis', 'Corolla Cross', 'Camry', 'Vios', 'Yaris Cross', 'C-HR', 'RAV4', 'Harrier', 'Prius', 'Sienta', 'Wish', 'Noah', 'Voxy', 'Alphard', 'Vellfire', 'Estima', 'Hiace', 'bZ4X'],
    Honda: ['Vezel', 'Civic', 'City', 'Jazz', 'Fit', 'HR-V', 'CR-V', 'Freed', 'Shuttle', 'Odyssey', 'Stepwagon', 'Accord', 'ZR-V', 'e:Ny1'],
    Mazda: ['Mazda2', 'Mazda3', 'Mazda6', 'CX-3', 'CX-30', 'CX-5', 'CX-8', 'CX-60', 'MX-30', 'MX-5'],
    Nissan: ['Qashqai', 'X-Trail', 'Sylphy', 'Note', 'Serena', 'Kicks', 'Leaf', 'Juke', 'Elgrand'],
    Hyundai: ['Avante', 'Elantra', 'Ioniq 5', 'Ioniq 6', 'Ioniq Electric', 'Kona', 'Kona Electric', 'Tucson', 'Santa Fe', 'Staria', 'Venue'],
    Kia: ['Cerato', 'K5', 'Niro', 'Niro EV', 'Seltos', 'Sportage', 'Sorento', 'Carnival', 'Stonic', 'EV6', 'EV9', 'EV5'],
    'Mercedes-Benz': ['A-Class A180', 'A-Class A200', 'A-Class A250', 'B-Class', 'C-Class C180', 'C-Class C200', 'C-Class C300', 'E-Class E200', 'E-Class E250', 'E-Class E300', 'S-Class', 'CLA', 'GLA', 'GLB', 'GLC', 'GLE', 'GLS', 'EQA', 'EQB', 'EQE', 'EQS', 'V-Class'],
    BMW: ['1 Series 116i', '1 Series 118i', '2 Series 216i', '2 Series 218i', '3 Series 318i', '3 Series 320i', '3 Series 330i', '4 Series', '5 Series 520i', '5 Series 530i', '7 Series', 'X1', 'X2', 'X3', 'X4', 'X5', 'X7', 'i4', 'i5', 'iX', 'iX1', 'iX3'],
    Audi: ['A1', 'A3', 'A4', 'A5', 'A6', 'Q2', 'Q3', 'Q5', 'Q7', 'Q8', 'Q4 e-tron', 'e-tron GT'],
    Volkswagen: ['Polo', 'Golf', 'Golf GTI', 'Jetta', 'Passat', 'Tiguan', 'Touran', 'Scirocco', 'Arteon', 'T-Cross', 'ID.4'],
    Volvo: ['XC40', 'XC60', 'XC90', 'S60', 'S90', 'V40', 'V60', 'EX30', 'C40'],
    Lexus: ['ES', 'IS', 'NX', 'RX', 'UX', 'LBX', 'LM', 'CT'],
    Subaru: ['Impreza', 'XV', 'Crosstrek', 'Forester', 'Levorg', 'WRX', 'Outback', 'BRZ'],
    Mitsubishi: ['Attrage', 'Lancer', 'ASX', 'Outlander', 'Xpander', 'Eclipse Cross'],
    Suzuki: ['Swift', 'Jimny', 'Vitara', 'S-Cross'],
    Peugeot: ['208', '2008', '308', '3008', '5008', '408', 'e-208'],
    Porsche: ['Macan', 'Cayenne', 'Panamera', '911', 'Taycan', '718 Cayman', '718 Boxster'],
    MINI: ['Cooper', 'Cooper S', 'Countryman', 'Clubman', 'Aceman'],
    BYD: ['Atto 3', 'Dolphin', 'Seal', 'Sealion 7', 'M6', 'e6'],
    Tesla: ['Model 3', 'Model Y'],
    Skoda: ['Octavia', 'Superb', 'Kodiaq', 'Karoq', 'Kamiq', 'Enyaq'],
    MG: ['MG4', 'MG5', 'ZS EV', 'HS'],
    Chery: ['Omoda 5', 'Omoda E5', 'Tiggo 8'],
    Ford: ['Focus', 'Fiesta', 'Kuga', 'Ranger', 'Mustang Mach-E'],
    Opel: ['Corsa', 'Astra', 'Grandland', 'Mokka'],
    Renault: ['Captur', 'Kadjar', 'Kangoo'],
    Citroen: ['C3 Aircross', 'C5 Aircross', 'Berlingo'],
    'Land Rover': ['Range Rover', 'Range Rover Sport', 'Range Rover Evoque', 'Range Rover Velar', 'Discovery Sport', 'Defender'],
    Jaguar: ['XE', 'XF', 'F-Pace', 'E-Pace', 'I-Pace'],
    Polestar: ['Polestar 2', 'Polestar 4'],
    Xpeng: ['G6', 'P7'],
    Zeekr: ['X', '001', '009'],
  };

  // Model traits: body, size, seats, then flags.
  // body: H hatchback, S sedan, U SUV, M MPV, E estate, C coupe/convertible, V van, P pickup
  // size: s small, m medium, l large.  flags: ev (electric only), hy (hybrid only), sl (sliding doors)
  // These describe the model in general, not a particular car.
  const TRAITS_SRC = `
Toyota Corolla Altis|S m 5;Toyota Corolla Cross|U m 5;Toyota Camry|S l 5;Toyota Vios|S s 5;Toyota Yaris Cross|U s 5;Toyota C-HR|U s 5;Toyota RAV4|U m 5;Toyota Harrier|U m 5;Toyota Prius|H m 5 hy;Toyota Sienta|M s 7 sl;Toyota Wish|M m 7;Toyota Noah|M m 7 sl;Toyota Voxy|M m 7 sl;Toyota Alphard|M l 7 sl;Toyota Vellfire|M l 7 sl;Toyota Estima|M l 7 sl;Toyota Hiace|V l 10 sl;Toyota bZ4X|U m 5 ev
Honda Vezel|U s 5;Honda Civic|S m 5;Honda City|S s 5;Honda Jazz|H s 5;Honda Fit|H s 5;Honda HR-V|U s 5;Honda CR-V|U m 5;Honda Freed|M s 6 sl;Honda Shuttle|E s 5;Honda Odyssey|M l 7 sl;Honda Stepwagon|M m 7 sl;Honda Accord|S l 5;Honda ZR-V|U m 5;Honda e:Ny1|U s 5 ev
Mazda2|H s 5;Mazda3|H m 5;Mazda6|S l 5;Mazda CX-3|U s 5;Mazda CX-30|U s 5;Mazda CX-5|U m 5;Mazda CX-8|U l 7;Mazda CX-60|U l 5;Mazda MX-30|U s 5 ev;Mazda MX-5|C s 2
Nissan Qashqai|U m 5;Nissan X-Trail|U m 7;Nissan Sylphy|S m 5;Nissan Note|H s 5;Nissan Serena|M m 7 sl;Nissan Kicks|U s 5;Nissan Leaf|H m 5 ev;Nissan Juke|U s 5;Nissan Elgrand|M l 7 sl
Hyundai Avante|S m 5;Hyundai Elantra|S m 5;Hyundai Ioniq 5|U m 5 ev;Hyundai Ioniq 6|S l 5 ev;Hyundai Ioniq Electric|H m 5 ev;Hyundai Kona|U s 5;Hyundai Kona Electric|U s 5 ev;Hyundai Tucson|U m 5;Hyundai Santa Fe|U l 7;Hyundai Staria|M l 9 sl;Hyundai Venue|U s 5
Kia Cerato|S m 5;Kia K5|S l 5;Kia Niro|U s 5 hy;Kia Niro EV|U s 5 ev;Kia Seltos|U s 5;Kia Sportage|U m 5;Kia Sorento|U l 7;Kia Carnival|M l 8 sl;Kia Stonic|U s 5;Kia EV6|U m 5 ev;Kia EV9|U l 7 ev;Kia EV5|U m 5 ev
Mercedes-Benz A-Class A180|H s 5;Mercedes-Benz A-Class A200|H s 5;Mercedes-Benz A-Class A250|H s 5;Mercedes-Benz B-Class|M s 5;Mercedes-Benz C-Class C180|S m 5;Mercedes-Benz C-Class C200|S m 5;Mercedes-Benz C-Class C300|S m 5;Mercedes-Benz E-Class E200|S l 5;Mercedes-Benz E-Class E250|S l 5;Mercedes-Benz E-Class E300|S l 5;Mercedes-Benz S-Class|S l 5;Mercedes-Benz CLA|S m 5;Mercedes-Benz GLA|U s 5;Mercedes-Benz GLB|U m 7;Mercedes-Benz GLC|U m 5;Mercedes-Benz GLE|U l 5;Mercedes-Benz GLS|U l 7;Mercedes-Benz EQA|U s 5 ev;Mercedes-Benz EQB|U m 7 ev;Mercedes-Benz EQE|S l 5 ev;Mercedes-Benz EQS|S l 5 ev;Mercedes-Benz V-Class|M l 7 sl
BMW 1 Series 116i|H s 5;BMW 1 Series 118i|H s 5;BMW 2 Series 216i|H s 5;BMW 2 Series 218i|H s 5;BMW 3 Series 318i|S m 5;BMW 3 Series 320i|S m 5;BMW 3 Series 330i|S m 5;BMW 4 Series|C m 4;BMW 5 Series 520i|S l 5;BMW 5 Series 530i|S l 5;BMW 7 Series|S l 5;BMW X1|U s 5;BMW X2|U s 5;BMW X3|U m 5;BMW X4|U m 5;BMW X5|U l 5;BMW X7|U l 7;BMW i4|S m 5 ev;BMW i5|S l 5 ev;BMW iX|U l 5 ev;BMW iX1|U s 5 ev;BMW iX3|U m 5 ev
Audi A1|H s 5;Audi A3|H s 5;Audi A4|S m 5;Audi A5|C m 4;Audi A6|S l 5;Audi Q2|U s 5;Audi Q3|U s 5;Audi Q5|U m 5;Audi Q7|U l 7;Audi Q8|U l 5;Audi Q4 e-tron|U m 5 ev;Audi e-tron GT|S l 4 ev
Volkswagen Polo|H s 5;Volkswagen Golf|H s 5;Volkswagen Golf GTI|H s 5;Volkswagen Jetta|S m 5;Volkswagen Passat|S l 5;Volkswagen Tiguan|U m 5;Volkswagen Touran|M m 7;Volkswagen Scirocco|C s 4;Volkswagen Arteon|S l 5;Volkswagen T-Cross|U s 5;Volkswagen ID.4|U m 5 ev
Volvo XC40|U s 5;Volvo XC60|U m 5;Volvo XC90|U l 7;Volvo S60|S m 5;Volvo S90|S l 5;Volvo V40|H s 5;Volvo V60|E m 5;Volvo EX30|U s 5 ev;Volvo C40|U s 5 ev
Lexus ES|S l 5;Lexus IS|S m 5;Lexus NX|U m 5;Lexus RX|U l 5;Lexus UX|U s 5;Lexus LBX|U s 5;Lexus LM|M l 4 sl;Lexus CT|H s 5 hy
Subaru Impreza|H s 5;Subaru XV|U s 5;Subaru Crosstrek|U s 5;Subaru Forester|U m 5;Subaru Levorg|E m 5;Subaru WRX|S m 5;Subaru Outback|E l 5;Subaru BRZ|C s 4
Mitsubishi Attrage|S s 5;Mitsubishi Lancer|S m 5;Mitsubishi ASX|U s 5;Mitsubishi Outlander|U m 7;Mitsubishi Xpander|M m 7;Mitsubishi Eclipse Cross|U s 5
Suzuki Swift|H s 5;Suzuki Jimny|U s 4;Suzuki Vitara|U s 5;Suzuki S-Cross|U s 5
Peugeot 208|H s 5;Peugeot 2008|U s 5;Peugeot 308|H m 5;Peugeot 3008|U m 5;Peugeot 5008|U m 7;Peugeot 408|S m 5;Peugeot e-208|H s 5 ev
Porsche Macan|U m 5;Porsche Cayenne|U l 5;Porsche Panamera|S l 4;Porsche 911|C s 4;Porsche Taycan|S l 4 ev;Porsche 718 Cayman|C s 2;Porsche 718 Boxster|C s 2
MINI Cooper|H s 4;MINI Cooper S|H s 4;MINI Countryman|U s 5;MINI Clubman|E s 5;MINI Aceman|U s 5 ev
BYD Atto 3|U m 5 ev;BYD Dolphin|H s 5 ev;BYD Seal|S l 5 ev;BYD Sealion 7|U m 5 ev;BYD M6|M m 7 ev;BYD e6|E m 5 ev
Tesla Model 3|S m 5 ev;Tesla Model Y|U m 5 ev
Skoda Octavia|E m 5;Skoda Superb|S l 5;Skoda Kodiaq|U l 7;Skoda Karoq|U m 5;Skoda Kamiq|U s 5;Skoda Enyaq|U m 5 ev
MG4|H m 5 ev;MG5|E m 5 ev;MG ZS EV|U s 5 ev;MG HS|U m 5
Chery Omoda 5|U s 5;Chery Omoda E5|U s 5 ev;Chery Tiggo 8|U l 7
Ford Focus|H m 5;Ford Fiesta|H s 5;Ford Kuga|U m 5;Ford Ranger|P l 5;Ford Mustang Mach-E|U m 5 ev
Opel Corsa|H s 5;Opel Astra|H m 5;Opel Grandland|U m 5;Opel Mokka|U s 5
Renault Captur|U s 5;Renault Kadjar|U m 5;Renault Kangoo|V m 5 sl
Citroen C3 Aircross|U s 5;Citroen C5 Aircross|U m 5;Citroen Berlingo|V m 5 sl
Land Rover Range Rover|U l 5;Land Rover Range Rover Sport|U l 5;Land Rover Range Rover Evoque|U s 5;Land Rover Range Rover Velar|U m 5;Land Rover Discovery Sport|U m 7;Land Rover Defender|U l 5
Jaguar XE|S m 5;Jaguar XF|S l 5;Jaguar F-Pace|U m 5;Jaguar E-Pace|U s 5;Jaguar I-Pace|U m 5 ev
Polestar 2|S m 5 ev;Polestar 4|U m 5 ev
Xpeng G6|U m 5 ev;Xpeng P7|S l 5 ev
Zeekr X|U s 5 ev;Zeekr 001|E l 5 ev;Zeekr 009|M l 7 ev sl`;
  const BODY = { H: 'Hatchback', S: 'Sedan', U: 'SUV', M: 'MPV', E: 'Estate', C: 'Coupe', V: 'Van', P: 'Pickup' };
  const TRAITS = {};
  for (const item of TRAITS_SRC.split(/[;\n]/)) {
    const [label, code] = item.split('|').map((x) => x && x.trim());
    if (!label || !code) continue;
    const [b, size, seats, ...flags] = code.split(/\s+/);
    TRAITS[label] = { body: BODY[b], size, seats: Number(seats), ev: flags.includes('ev'), hybrid: flags.includes('hy'), sliding: flags.includes('sl') };
  }

  // The models most often bought used in Singapore rank first when several match.
  const POPULAR = new Set(['Honda Vezel', 'Toyota Corolla Altis', 'Honda Civic', 'Honda Jazz', 'Honda Fit', 'Toyota Sienta', 'Toyota Camry', 'Mazda3', 'Mazda CX-5', 'Mercedes-Benz C-Class C200', 'Mercedes-Benz A-Class A200', 'Mercedes-Benz E-Class E200', 'BMW 3 Series 320i', 'BMW 5 Series 520i', 'BMW X1', 'Tesla Model 3', 'Tesla Model Y', 'BYD Atto 3', 'Hyundai Avante', 'Kia Cerato', 'Toyota Alphard', 'Honda Freed', 'Nissan Qashqai', 'Volkswagen Golf', 'Audi A4']);

  // What people type -> what to search for
  const ALIASES = {
    merc: 'Mercedes-Benz', benz: 'Mercedes-Benz', mercedes: 'Mercedes-Benz', vw: 'Volkswagen', beemer: 'BMW', bimmer: 'BMW',
    altis: 'Toyota Corolla Altis', corolla: 'Toyota Corolla Altis', vezel: 'Honda Vezel', jazz: 'Honda Jazz', fit: 'Honda Fit',
    rangerover: 'Land Rover Range Rover', evoque: 'Land Rover Range Rover Evoque', mazda3: 'Mazda3', mazda2: 'Mazda2',
  };

  // Flat list: { make, model, label, keys } where keys are lower-case words to match
  const ENTRIES = [];
  Object.entries(MAKES).forEach(([make, models], mi) => {
    ENTRIES.push({ make, model: '', label: make, rank: mi, keys: words(make) });
    models.forEach((model, i) => {
      const label = model.toLowerCase().startsWith(make.toLowerCase()) ? model : `${make} ${model}`;
      ENTRIES.push({ make, model, label, rank: mi + i / 100, keys: words(label), popular: POPULAR.has(label) });
    });
  });

  function words(s) {
    return String(s).toLowerCase().replace(/[^a-z0-9.\s-]/g, ' ').split(/[\s-]+/).filter(Boolean);
  }
  const squash = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

  /** Score how well the typed text matches an entry (0 = no match). */
  function score(q, e) {
    const qw = words(q);
    if (!qw.length) return 0;
    const label = e.label.toLowerCase();
    const flat = squash(e.label);
    let s = 0;
    for (const w of qw) {
      const hit = e.keys.findIndex((k) => k.startsWith(w));
      if (hit >= 0) s += (hit === 0 ? 3 : 2) + (e.keys.includes(w) ? 1 : 0);
      // mid-word match only for codes ("cx5" -> "CX-5") or 3+ letters, so "ve" doesn't match "Rover"
      else if ((/\d/.test(w) || w.length >= 3) && flat.includes(squash(w))) s += 1;
      else return 0;
    }
    if (label.startsWith(q.toLowerCase().trim())) s += 3;
    if (!e.model) s += qw.length === 1 ? 0.5 : -1;
    if (e.popular) s += 0.8; // a bare make is useful for a one-word query
    return s - e.rank / 1000;
  }

  /**
   * Suggestions for what the user has typed.
   * @param {string} q
   * @param {{recent?: string[], limit?: number}} opts
   * @returns {{label: string, kind: 'recent'|'model'|'make', make?: string}[]}
   */
  function suggest(q, { recent = [], limit = 8 } = {}) {
    const t = String(q || '').trim();
    const out = [];
    const seen = new Set();
    const push = (label, kind, make) => {
      const k = label.toLowerCase();
      if (seen.has(k) || out.length >= limit) return;
      seen.add(k);
      out.push({ label, kind, make });
    };
    if (!t) {
      recent.slice(0, limit).forEach((r) => push(r, 'recent'));
      return out;
    }
    recent.filter((r) => words(t).every((w) => r.toLowerCase().includes(w))).slice(0, 3).forEach((r) => push(r, 'recent'));
    const alias = ALIASES[squash(t)];
    if (alias) push(alias, 'model', alias.split(' ')[0]);
    ENTRIES.map((e) => [score(t, e), e])
      .filter(([s]) => s > 0)
      .sort((a, b) => b[0] - a[0])
      .forEach(([, e]) => push(e.label, e.model ? 'model' : 'make', e.make));
    return out;
  }

  /**
   * Which model is this listing? ("HONDA VEZEL 1.5G CVT" -> Honda Vezel, with its traits)
   * Picks the most specific model whose name appears in the title.
   */
  function identify(title) {
    const t = String(title || '').toLowerCase();
    const flat = squash(t);
    const tw = words(t);
    let best = null;
    for (const e of ENTRIES) {
      if (!e.model) continue;
      const makeHit = flat.includes(squash(e.make)) || (e.make === 'Mercedes-Benz' && /\bmerc|benz/.test(t)) || (e.make === 'Volkswagen' && /\bvw\b/.test(t));
      const mw = words(e.model);
      const last = mw[mw.length - 1];
      // the whole model name, or its distinctive last word (a code like c200 / 320i), must appear
      const whole = mw.every((w) => tw.some((x) => x === w || (w.length > 2 && x.startsWith(w)))) || flat.includes(squash(e.model));
      const code = /\d/.test(last) && last.length >= 3 && tw.some((x) => x.startsWith(last));
      if (!(whole || (code && makeHit))) continue;
      if (!makeHit && squash(e.model).length < 4) continue; // "X1", "ES": need the make too
      const scoreId = squash(e.model).length + (makeHit ? 5 : 0);
      if (!best || scoreId > best.score) best = { score: scoreId, e };
    }
    if (!best) return null;
    const e = best.e;
    return { make: e.make, model: e.model, label: e.label, traits: TRAITS[e.label] || null };
  }

  /** The make named in a query, if any ("honda vezel" -> "Honda"). */
  function makeOf(q) {
    const t = squash(q);
    const alias = ALIASES[t] || Object.entries(ALIASES).find(([k]) => t.startsWith(k))?.[1];
    const names = Object.keys(MAKES).sort((a, b) => b.length - a.length);
    const direct = names.find((m) => t.startsWith(squash(m)));
    if (direct) return direct;
    if (alias) return names.find((m) => alias.startsWith(m)) || null;
    const byModel = ENTRIES.find((e) => e.model && score(q, e) > 0 && words(q).every((w) => e.keys.some((k) => k.startsWith(w)) || squash(e.label).includes(w)));
    return byModel ? byModel.make : null;
  }

  return { MAKES, ALIASES, TRAITS, suggest, makeOf, identify, labels: () => ENTRIES.filter((e) => e.model).map((e) => e.label) };
});
