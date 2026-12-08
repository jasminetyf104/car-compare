// Search filters: fuel efficient, electric, large boot, 7 seats, wheelchair
// friendly, number of owners and more. Combines what the listing states (fuel
// type, km/L, engine size, owners, words in its title) with what's known about
// the model (models.js).
//
// When neither the listing nor the model says something, the car is KEPT:
// a filter only hides a car that is known not to match, so nothing is missed
// just because a seller left a detail out.
//
// Works in the browser (window.CarFilters) and in Node (require).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./models'));
  else root.CarFilters = factory(root.CarModels);
})(typeof self !== 'undefined' ? self : this, function (CarModels) {
  // Filter groups shown in the Filters sheet. `hint` explains how it's decided.
  const NEEDS = [
    { id: 'efficient', label: 'Fuel efficient', hint: 'Electric or hybrid, 17+ km/L listed, or a 1.3-litre engine or smaller' },
    { id: 'bigBoot', label: 'Large boot', hint: 'MPVs, estates, vans, mid-size and large SUVs, and large sedans (by model)' },
    { id: 'sevenSeats', label: '7 seats or more', hint: 'Seats listed, or the model’s usual seating' },
    { id: 'wheelchair', label: 'Wheelchair friendly', hint: 'MPVs and vans with sliding doors, or listings that mention a wheelchair, ramp or lift seat' },
    { id: 'easyPark', label: 'Easy to park', hint: 'Small hatchbacks, sedans and SUVs (by model)' },
  ];
  const POWER = ['Petrol', 'Hybrid', 'Electric', 'Diesel'];
  const BODIES = ['Hatchback', 'Sedan', 'SUV', 'MPV', 'Estate', 'Coupe', 'Van'];
  const OWNERS = [1, 2, 3];
  const EMPTY = { power: [], needs: [], body: [], autoOnly: false, maxMileage: null, minCoeYears: null, minRegYear: null, maxOwners: null };

  const WHEELCHAIR_WORDS = /wheel\s?chair|welcab|friendmatic|wheelchair ramp|lift[- ]?up seat|swivel seat|handicap|disabled access/i;

  /**
   * Everything the filters need to know about one listing.
   * `known.<x>` is false when neither the listing nor the model tells us x.
   */
  function traitsOf(l) {
    const title = String(l.title || '');
    const id = CarModels.identify(title);
    const t = (id && id.traits) || {};
    const knowModel = !!(id && id.traits);

    // fuel / power
    let power = null;
    const fuel = String(l.fuelType || '').toLowerCase();
    if (/electric/.test(fuel) && !/hybrid|petrol/.test(fuel)) power = 'Electric';
    else if (/hybrid|petrol-electric/.test(fuel)) power = 'Hybrid';
    else if (/diesel/.test(fuel)) power = 'Diesel';
    else if (/petrol/.test(fuel)) power = 'Petrol';
    else if (t.ev || /\b(ev|electric|e-tron)\b/i.test(title)) power = 'Electric';
    else if (t.hybrid || /hybrid|\be:?hev\b|\bphev\b|e-?power/i.test(title)) power = 'Hybrid'; // Nissan e-Power is a hybrid
    else if (/diesel|\btdi\b|crdi|bluetec/i.test(title)) power = 'Diesel';
    else if (knowModel) power = 'Petrol'; // a known petrol model with no hybrid/EV wording

    const cc = l.engineCc || null;
    const seats = l.seats || t.seats || null;
    const body = (l.vehicleType && normalBody(l.vehicleType)) || t.body || null;
    const size = t.size || null;
    const wheelchairMentioned = WHEELCHAIR_WORDS.test(title) || WHEELCHAIR_WORDS.test(String(l.notes || ''));

    const efficientYes = power === 'Electric' || power === 'Hybrid' || (l.fuelEconomy || 0) >= 17 || (cc != null && cc <= 1350);
    const efficientKnown = efficientYes || power != null || l.fuelEconomy != null || cc != null;

    let bigBoot = null;
    if (body) {
      if (['Estate', 'Van', 'Pickup'].includes(body)) bigBoot = true;
      else if (body === 'MPV') bigBoot = size ? size !== 's' || (seats || 0) >= 7 : true;
      else if (body === 'SUV') bigBoot = size ? size !== 's' : null;
      else if (body === 'Sedan') bigBoot = size ? size === 'l' : null;
      else bigBoot = false; // hatchbacks, coupes
    }

    return {
      model: id ? id.label : null,
      known: knowModel,
      power,
      body,
      size,
      seats,
      efficient: efficientYes,
      bigBoot: bigBoot === true,
      sevenSeats: (seats || 0) >= 7,
      wheelchair: wheelchairMentioned || (!!t.sliding && ['MPV', 'Van'].includes(t.body)),
      wheelchairMentioned,
      easyPark: size === 's' && ['Hatchback', 'Sedan', 'SUV'].includes(body),
      knownFor: {
        power: power != null,
        body: body != null,
        efficient: efficientKnown,
        bigBoot: bigBoot != null,
        sevenSeats: seats != null,
        wheelchair: wheelchairMentioned || knowModel,
        easyPark: size != null && body != null,
      },
    };
  }

  function normalBody(s) {
    const v = String(s).toLowerCase();
    if (/hatch/.test(v)) return 'Hatchback';
    if (/sedan|saloon/.test(v)) return 'Sedan';
    if (/suv|crossover/.test(v)) return 'SUV';
    if (/mpv|multi/.test(v)) return 'MPV';
    if (/wagon|estate/.test(v)) return 'Estate';
    if (/coupe|convertible|cabrio|sports/.test(v)) return 'Coupe';
    if (/van/.test(v)) return 'Van';
    if (/pick ?up|truck/.test(v)) return 'Pickup';
    return null;
  }

  // Gearbox from the listing or its title ("1.6A" auto, "1.6M" / "(M)" manual); null if not stated.
  function gearbox(l) {
    if (/manual/i.test(l.transmission || '')) return 'Manual';
    if (/auto|cvt|dct|dsg/i.test(l.transmission || '')) return 'Auto';
    const title = String(l.title || '');
    if (/\b\d\.\dM\b|\(M\)|\bmanual\b/i.test(title)) return 'Manual';
    if (/\b\d\.\dA\b|\(A\)|\bauto\b|\bcvt\b|\bdct\b|\bdsg\b/i.test(title)) return 'Auto';
    return null;
  }

  /** Does this listing pass every chosen filter? Unknown details never fail a filter. */
  function passes(l, f) {
    if (!f || isEmpty(f)) return true;
    const t = traitsOf(l);
    if (f.power?.length && t.knownFor.power && !f.power.includes(t.power)) return false;
    if (f.body?.length && t.knownFor.body && !f.body.includes(t.body)) return false;
    for (const n of f.needs || []) if (t.knownFor[n] && !t[n]) return false;
    if (f.autoOnly && gearbox(l) === 'Manual') return false;
    if (f.maxMileage && l.mileage != null && l.mileage > f.maxMileage) return false;
    if (f.minCoeYears && l.coeYearsLeft != null && l.coeYearsLeft < f.minCoeYears) return false;
    if (f.minRegYear && l.regDate && Number(String(l.regDate).slice(0, 4)) < f.minRegYear) return false;
    if (f.maxOwners && l.owners != null && l.owners > f.maxOwners) return false;
    return true;
  }

  /** Which chosen filters this car passes only because the detail isn't stated (for a gentle "not stated" note). */
  function unconfirmed(l, f) {
    if (!f || isEmpty(f)) return [];
    const t = traitsOf(l);
    const out = [];
    if (f.power?.length && !t.knownFor.power) out.push('fuel type');
    if (f.body?.length && !t.knownFor.body) out.push('body type');
    for (const n of f.needs || []) if (!t.knownFor[n]) out.push(NEEDS.find((x) => x.id === n).label.toLowerCase());
    if (f.autoOnly && !gearbox(l)) out.push('gearbox');
    if (f.maxMileage && l.mileage == null) out.push('mileage');
    if (f.minCoeYears && l.coeYearsLeft == null) out.push('COE left');
    if (f.minRegYear && !l.regDate) out.push('registration date');
    if (f.maxOwners && l.owners == null) out.push('owners');
    return out;
  }

  function isEmpty(f) {
    return !f || (!f.power?.length && !f.needs?.length && !f.body?.length && !f.autoOnly && !f.maxMileage && !f.minCoeYears && !f.minRegYear && !f.maxOwners);
  }

  function count(f) {
    if (isEmpty(f)) return 0;
    return (f.power?.length || 0) + (f.needs?.length || 0) + (f.body?.length || 0) + ['autoOnly', 'maxMileage', 'minCoeYears', 'minRegYear', 'maxOwners'].filter((k) => f[k]).length;
  }

  const ownersLabel = (n) => (n === 1 ? '1 owner only' : `Up to ${n} owners`);

  /** Each active filter as a short label, for chips and summaries. */
  function chips(f) {
    if (isEmpty(f)) return [];
    const out = [];
    (f.power || []).forEach((p) => out.push({ key: 'power', value: p, label: p }));
    (f.needs || []).forEach((n) => out.push({ key: 'needs', value: n, label: NEEDS.find((x) => x.id === n)?.label || n }));
    (f.body || []).forEach((b) => out.push({ key: 'body', value: b, label: b }));
    if (f.maxOwners) out.push({ key: 'maxOwners', label: ownersLabel(f.maxOwners) });
    if (f.autoOnly) out.push({ key: 'autoOnly', label: 'Auto only' });
    if (f.maxMileage) out.push({ key: 'maxMileage', label: `Under ${Math.round(f.maxMileage).toLocaleString('en-SG')} km` });
    if (f.minCoeYears) out.push({ key: 'minCoeYears', label: `${f.minCoeYears}+ yrs COE` });
    if (f.minRegYear) out.push({ key: 'minRegYear', label: `From ${f.minRegYear}` });
    return out;
  }

  function clean(input) {
    const f = { ...EMPTY };
    if (!input) return f;
    f.power = (input.power || []).filter((p) => POWER.includes(p));
    f.needs = (input.needs || []).filter((n) => NEEDS.some((x) => x.id === n));
    f.body = (input.body || []).filter((b) => BODIES.includes(b));
    f.autoOnly = !!input.autoOnly;
    for (const k of ['maxMileage', 'minCoeYears', 'minRegYear', 'maxOwners']) {
      const v = Number(input[k]);
      f[k] = Number.isFinite(v) && v > 0 ? v : null;
    }
    return f;
  }

  return { NEEDS, POWER, BODIES, OWNERS, EMPTY, traitsOf, passes, unconfirmed, isEmpty, count, chips, clean, ownersLabel };
});
