// Singapore car ownership cost maths. Works in the browser (window.CarCosts)
// and in Node (require). Rules as published by LTA / MAS, checked Dec 2026:
//  - Road tax: LTA engine-capacity / power-rating formulas, x0.782 rebate,
//    +10%/yr age surcharge after 10 years (max 50%), EV flat component $700/yr.
//  - PARF: % of ARF by age at deregistration. Cars with COE from Feb 2026's
//    2nd bidding exercise: 30%..5%, cap $30k. 15 Feb 2023 - Feb 2026: 75%..50%,
//    cap $60k. Before 15 Feb 2023: 75%..50%, no cap.
//  - Loans (MAS): max 70% of price if applicable OMV <= $20k, else 60%;
//    max 7 years; applicable OMV = OMV x (1 - age in months / 120).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CarCosts = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const YEAR_MS = 365.25 * 24 * 3600 * 1000;

  const DEFAULTS = {
    annualKm: 17500, // Singapore average is roughly 17,000-18,000 km/yr
    fuelPrice: 2.85, // S$/L, 95-octane after discounts
    electricityPrice: 0.55, // S$/kWh, public charging blend
    loanPct: 'max', // 'max' = most MAS allows, or a number 0-70
    interestRate: 2.48, // % p.a. flat
    loanYears: 7, // capped by COE left
    maintenanceOverride: null, // your own maintenance budget, S$/yr, applied to every car
    workshop: 'independent', // 'independent' or 'dealer' (authorised dealers charge ~30-40% more labour)
    parkingPerMonth: 110, // HDB season parking, roughly
    insuranceOverride: null, // user's own quote, S$/yr, applied to every car
  };

  function ageYears(regDate, at = new Date()) {
    if (!regDate) return null;
    const a = (at - new Date(regDate)) / YEAR_MS;
    return isFinite(a) ? Math.max(0, a) : null;
  }

  // ---------- road tax ----------
  function roadTaxByCc(cc) {
    let six;
    if (cc <= 600) six = 200;
    else if (cc <= 1000) six = 200 + 0.125 * (cc - 600);
    else if (cc <= 1600) six = 250 + 0.375 * (cc - 1000);
    else if (cc <= 3000) six = 475 + 0.75 * (cc - 1600);
    else six = 1525 + 1 * (cc - 3000);
    return six * 0.782 * 2;
  }

  function roadTaxByKw(kw) {
    let six;
    if (kw <= 7.5) six = 200;
    else if (kw <= 30) six = 200 + 2 * (kw - 7.5);
    else if (kw <= 230) six = 250 + 3.75 * (kw - 30);
    else six = 1525 + 10 * (kw - 230);
    return six * 0.782 * 2;
  }

  function ageSurcharge(age) {
    if (age == null || age <= 10) return 0;
    return Math.min(0.5, Math.ceil(age - 10) * 0.1);
  }

  /** Annual road tax. Returns { amount, basis } or null if not enough data. */
  function roadTax(car) {
    const fuel = String(car.fuelType || '').toLowerCase();
    const isEv = /electric/.test(fuel) && !/hybrid|petrol/.test(fuel);
    const isHybrid = /hybrid/.test(fuel);
    let base = null;
    let basis = '';
    if (isEv && car.powerKw) {
      base = roadTaxByKw(car.powerKw) + 700;
      basis = `${car.powerKw} kW EV + $700 EV levy`;
    } else if (car.engineCc) {
      base = roadTaxByCc(car.engineCc);
      basis = `${car.engineCc} cc`;
      if (isHybrid && car.powerKw && roadTaxByKw(car.powerKw) > base) {
        base = roadTaxByKw(car.powerKw);
        basis = `${car.powerKw} kW (hybrid, higher of cc/kW)`;
      }
    } else if (car.powerKw && isEv) {
      base = roadTaxByKw(car.powerKw) + 700;
    }
    if (base == null) return null;
    const sur = ageSurcharge(ageYears(car.regDate));
    if (sur) basis += `, +${Math.round(sur * 100)}% age surcharge`;
    return { amount: Math.round(base * (1 + sur)), basis };
  }

  // ---------- PARF ----------
  const OLD_PCT = [75, 70, 65, 60, 55, 50];
  const NEW_PCT = [30, 25, 20, 15, 10, 5];

  /** PARF rebate if the car is scrapped at `ageAtDereg` years old. */
  function parfRebate(arf, regDate, ageAtDereg) {
    if (!arf || !regDate || ageAtDereg == null || ageAtDereg > 10) return 0;
    const reg = new Date(regDate);
    const newRules = reg >= new Date('2026-02-13');
    const pcts = newRules ? NEW_PCT : OLD_PCT;
    const band = ageAtDereg <= 5 ? 0 : Math.min(5, Math.ceil(ageAtDereg - 5));
    let v = (arf * pcts[band]) / 100;
    const cap = newRules ? 30000 : reg >= new Date('2023-02-15') ? 60000 : Infinity;
    return Math.round(Math.min(v, cap));
  }

  /** PARF you'd get when the current COE runs out (0 if COE was renewed). */
  function parfAtCoeEnd(car) {
    if (car.parf != null) return car.parf;
    const age = ageYears(car.regDate);
    if (age == null || car.arf == null) return null;
    if (age > 10) return 0; // COE renewed: no PARF
    const ageAtEnd = age + (car.coeYearsLeft ?? 10 - age);
    return parfRebate(car.arf, car.regDate, Math.min(ageAtEnd, 10));
  }

  // ---------- COE ----------
  /**
   * Where the car's COE stands:
   *  ok       more than a year left
   *  ending   under a year left: plan to renew (pay the PQP) or scrap soon
   *  expired  no COE left: it must be renewed or scrapped before it can be driven
   *  unknown  over 10 years old and the listing doesn't say how long the renewed COE runs
   */
  function coeStatus(car) {
    const age = ageYears(car.regDate);
    const left = car.coeYearsLeft;
    if (left == null) return { state: age != null && age >= 10 ? 'unknown' : 'ok', months: null, renewed: age != null && age >= 10 };
    const months = Math.max(0, Math.floor(left * 12));
    const renewed = age != null && age > 10.1;
    if (left <= 0.02) return { state: 'expired', months: 0, renewed };
    if (left < 1) return { state: 'ending', months, renewed };
    return { state: 'ok', months, renewed };
  }

  /**
   * COE left today for a car whose "COE left" was noted earlier. The stored figure is only true on the
   * day it was noted, so a saved car would otherwise seem to keep the same COE for ever.
   */
  function coeLeftNow(coeYearsLeft, notedAt, now = Date.now()) {
    const at = typeof notedAt === 'number' ? notedAt : Date.parse(notedAt || '');
    if (coeYearsLeft == null || !isFinite(at) || now - at < 864e5) return coeYearsLeft;
    return Math.round(Math.max(0, coeYearsLeft - (now - at) / YEAR_MS) * 100) / 100;
  }

  // Which COE category a car renews in. Cat A: up to 1,600 cc and 97 kW (130 bhp), or an EV up to 110 kW.
  function coeCategory(car) {
    const stated = String(car.category || '').match(/\b([AB])\b/i);
    if (stated) return { category: stated[1].toUpperCase(), estimated: false };
    const kw = car.powerKw || (car.powerBhp ? car.powerBhp * 0.7457 : null);
    const ev = /electric/i.test(car.fuelType || '') && !/hybrid|petrol/i.test(car.fuelType || '');
    if (ev) return kw ? { category: kw <= 110 ? 'A' : 'B', estimated: false } : null;
    if (!car.engineCc) return null;
    if (car.engineCc > 1600 || (kw && kw > 97.5)) return { category: 'B', estimated: false };
    return { category: 'A', estimated: !kw }; // a small turbo engine can still be Cat B
  }

  /**
   * What it would cost to keep the car after its COE ends, at today's Prevailing Quota Premium:
   * the average premium over the last 3 full months. 10 years costs all of it, 5 years half.
   * `results` are the COE rows from /api/coe. Null if the category or premiums aren't known.
   */
  function renewal(car, results, now = new Date()) {
    const cat = coeCategory(car);
    if (!cat || !results) return null;
    const thisMonth = new Date(now.getTime() + 8 * 36e5).toISOString().slice(0, 7); // Singapore time
    const rows = results.filter((r) => r.category === cat.category && r.month < thisMonth && r.premium > 0);
    const months = [...new Set(rows.map((r) => r.month))].sort().slice(-3);
    if (months.length < 3) return null;
    const used = rows.filter((r) => months.includes(r.month));
    const pqp = Math.round(used.reduce((a, r) => a + r.premium, 0) / used.length);
    const left = car.coeYearsLeft;
    const option = (years, cost) => ({
      years,
      cost,
      // Price plus renewal, spread over all the years you'd have the car. No PARF: renewing gives it up.
      perYear: car.price && left != null ? Math.round((car.price + cost) / (left + years)) : null,
    });
    return { ...cat, pqp, months, options: [option(10, pqp), option(5, Math.round(pqp / 2))] };
  }

  // ---------- loan ----------
  // A car loan can't run past the end of the COE, and lenders rarely finance a car with under a
  // year of COE left. The tenure is counted in months, so 1y 11m left allows a 23-month loan.
  function loan(car, s = DEFAULTS) {
    if (!car.price) return null;
    const age = ageYears(car.regDate) || 0;
    const applicableOmv = car.omv != null ? Math.max(0, car.omv * (1 - (age * 12) / 120)) : null;
    const maxPct = applicableOmv == null ? 70 : applicableOmv <= 20000 ? 70 : 60;
    const pct = s.loanPct === 'max' ? maxPct : Math.min(Number(s.loanPct) || 0, maxPct);
    const coe = coeStatus(car);
    const coeMonths = coe.months != null ? coe.months : coe.state === 'unknown' ? 0 : 84;
    const months = Math.max(0, Math.min((s.loanYears || 7) * 12, 84, coeMonths));
    const principal = Math.round((car.price * pct) / 100);
    if (pct > 0 && months < 12) {
      const why = coe.state === 'unknown' ? 'COE renewal period not stated' : coe.state === 'expired' ? 'COE has run out' : `COE ends in ${months} month${months === 1 ? '' : 's'}`;
      return { pct: 0, maxPct, years: 0, months: 0, principal: 0, downpayment: car.price, monthly: 0, interestTotal: 0, interestPerYear: 0, omvKnown: car.omv != null, cashOnly: true, reason: `${why}: usually needs paying in full` };
    }
    if (!principal || !months) {
      return { pct: 0, maxPct, years: 0, months: 0, principal: 0, downpayment: car.price, monthly: 0, interestTotal: 0, interestPerYear: 0, omvKnown: car.omv != null };
    }
    const years = months / 12;
    const interestTotal = principal * (s.interestRate / 100) * years; // flat rate, SG convention
    return {
      pct,
      maxPct,
      years: Math.round(years * 10) / 10,
      months,
      principal,
      downpayment: car.price - principal,
      monthly: Math.round((principal + interestTotal) / months),
      interestTotal: Math.round(interestTotal),
      interestPerYear: Math.round(interestTotal / years),
      omvKnown: car.omv != null,
    };
  }

  // ---------- insurance (rough) ----------
  // Comprehensive cover for an experienced driver with NCD. Real quotes vary a
  // lot with age, NCD and claims, so the app lets you replace this.
  function insuranceEstimate(car, s = DEFAULTS) {
    if (s.insuranceOverride) return { amount: Number(s.insuranceOverride), estimated: false };
    if (car.insurance) return { amount: car.insurance, estimated: false };
    const value = car.omv ? car.omv * 3 : car.price;
    if (!value) return null;
    let amt = 900 + 0.012 * value;
    if (/electric/i.test(car.fuelType || '')) amt *= 1.15;
    const age = ageYears(car.regDate);
    if (age != null && age > 10) amt *= 0.85; // often third-party-fire-theft by then
    return { amount: Math.round(Math.min(Math.max(amt, 1000), 8000) / 10) * 10, estimated: true };
  }

  // ---------- fuel ----------
  function fuelCost(car, s = DEFAULTS) {
    const ev = /electric/i.test(car.fuelType || '') && !/hybrid/i.test(car.fuelType || '');
    if (ev) {
      const kmPerKwh = car.kmPerKwh || 6.5;
      return { amount: Math.round((s.annualKm / kmPerKwh) * s.electricityPrice), estimated: !car.kmPerKwh, unit: 'kWh' };
    }
    let kmL = car.fuelEconomy;
    let estimated = false;
    if (!kmL) {
      estimated = true;
      const cc = car.engineCc || 1600;
      kmL = /hybrid/i.test(car.fuelType || '') ? 22 : cc <= 1300 ? 17 : cc <= 1600 ? 15 : cc <= 2000 ? 12.5 : cc <= 3000 ? 10 : 8;
      kmL *= 0.85; // real-world vs. brochure
    }
    return { amount: Math.round((s.annualKm / kmL) * s.fuelPrice), estimated, kmL: Math.round(kmL * 10) / 10 };
  }

  // ---------- maintenance ----------
  // Singapore workshop prices (2026 guides): a routine service is about S$120-200
  // for a Japanese/Korean car and S$200-350 for a Continental one, twice a year;
  // dealers charge ~30-40% more. Tyres S$100-400 each, brake pads S$150-600 an
  // axle, batteries S$150-350. EVs skip oil, filters and spark plugs.
  // Repairs rise with age; the allowance below is a rough reserve, not a quote.
  const MAKE_TIER = {
    mainstream: ['Toyota', 'Honda', 'Mazda', 'Nissan', 'Hyundai', 'Kia', 'Subaru', 'Mitsubishi', 'Suzuki', 'BYD', 'MG', 'Chery', 'Xpeng'],
    premium: ['Lexus', 'Volkswagen', 'Skoda', 'Peugeot', 'Citroen', 'Opel', 'Renault', 'Ford', 'MINI', 'Volvo', 'Zeekr', 'Polestar', 'Tesla'],
    continental: ['Mercedes-Benz', 'BMW', 'Audi'],
    luxury: ['Porsche', 'Land Rover', 'Jaguar'],
  };
  const TIER = {
    //             servicing/yr  tyres S$/km  brakes S$/km  battery/yr  repair reserve by age band (<3, 3-6, 6-8, 8-10, 10+)
    mainstream: { service: 320, tyres: 0.012, brakes: 0.008, battery: 70, reserve: [0, 150, 350, 550, 800] },
    premium: { service: 450, tyres: 0.018, brakes: 0.012, battery: 90, reserve: [0, 300, 600, 900, 1300] },
    continental: { service: 560, tyres: 0.026, brakes: 0.018, battery: 110, reserve: [0, 400, 900, 1400, 2000] },
    luxury: { service: 900, tyres: 0.04, brakes: 0.028, battery: 140, reserve: [0, 700, 1500, 2300, 3200] },
  };
  const TIER_LABEL = { mainstream: 'Mainstream brand', premium: 'European mainstream', continental: 'Continental', luxury: 'Luxury' };

  function makeOf(car) {
    if (car.make) return car.make;
    const M = typeof CarModels !== 'undefined' ? CarModels : typeof require === 'function' ? safeRequire('./models') : null;
    const id = M && M.identify ? M.identify(car.title || '') : null;
    return id ? id.make : null;
  }
  function safeRequire(p) {
    try { return require(p); } catch { return null; }
  }

  /** Yearly maintenance: servicing, wear items (tyres, brakes, battery) and a repair allowance. */
  function maintenance(car, s = DEFAULTS) {
    s = { ...DEFAULTS, ...s };
    if (car.maintenance) return { amount: Math.round(car.maintenance), estimated: false, basis: 'your figure for this car' };
    if (s.maintenanceOverride) return { amount: Math.round(s.maintenanceOverride), estimated: false, basis: 'your budget' };
    const make = makeOf(car);
    const tier = (make && Object.keys(MAKE_TIER).find((t) => MAKE_TIER[t].includes(make))) || 'mainstream';
    const t = TIER[tier];
    const fuel = String(car.fuelType || '').toLowerCase();
    const title = String(car.title || '');
    const ev = (/electric/.test(fuel) && !/hybrid/.test(fuel)) || (!fuel && /\b(ev|electric|e-tron)\b/i.test(title)) || (!fuel && /^(BYD|Tesla|Polestar|Zeekr|Xpeng)$/.test(make || ''));
    const hybrid = /hybrid|petrol-electric/.test(fuel) || (!fuel && /hybrid|e:?hev|e-?power/i.test(title));
    const km = s.annualKm || DEFAULTS.annualKm;
    const age = ageYears(car.regDate);
    const band = age == null ? 1 : age < 3 ? 0 : age < 6 ? 1 : age < 8 ? 2 : age < 10 ? 3 : 4;

    let servicing = t.service * (s.workshop === 'dealer' ? 1.35 : 1);
    let tyres = t.tyres * km;
    let brakes = t.brakes * km;
    let reserve = t.reserve[band];
    if (ev) {
      servicing *= 0.5; // no oil, filters or spark plugs
      tyres *= 1.2; // heavier cars wear tyres faster
      brakes *= 0.5; // regenerative braking
      reserve *= 0.7;
    } else if (hybrid) {
      brakes *= 0.7;
    }
    if (car.mileage && age && car.mileage / age > 25000) reserve *= 1.25; // hard-driven
    const parts = { servicing, tyres, brakes, battery: t.battery, repairs: reserve };
    for (const k of Object.keys(parts)) parts[k] = Math.round(parts[k] / 10) * 10;
    const amount = Object.values(parts).reduce((a, b) => a + b, 0);
    return {
      amount,
      estimated: true,
      tier,
      basis: `${TIER_LABEL[tier]}${ev ? ', electric' : hybrid ? ', hybrid' : ''}${age != null ? `, ${Math.floor(age)} yrs old` : ''}`,
      parts,
      underWarranty: band === 0,
    };
  }

  // ---------- everything ----------
  function ownership(car, s = DEFAULTS) {
    s = { ...DEFAULTS, ...s };
    const age = ageYears(car.regDate);
    const parf = parfAtCoeEnd(car);
    const rt = car.roadTaxStated ? { amount: Math.round(car.roadTaxStated), basis: 'as listed', stated: true } : roadTax(car);
    const ins = insuranceEstimate(car, s);
    const fuel = fuelCost(car, s);
    const ln = loan(car, s);
    const maint = maintenance(car, s);
    const coe = coeStatus(car);
    let dep = car.depreciation;
    if (dep == null && car.price && car.coeYearsLeft > 0) dep = Math.round((car.price - (parf || 0)) / car.coeYearsLeft);
    // With no COE left (or its length unknown) there's no period to spread the price over.
    if (coe.state === 'expired' || (coe.state === 'unknown' && car.depreciationComputed)) dep = null;

    const yearly = {
      depreciation: dep,
      interest: ln ? ln.interestPerYear : 0,
      roadTax: rt ? rt.amount : null,
      insurance: ins ? ins.amount : null,
      fuel: fuel ? fuel.amount : null,
      maintenance: maint.amount,
      parking: s.parkingPerMonth * 12,
    };
    const known = Object.values(yearly).filter((v) => v != null);
    const total = known.reduce((a, b) => a + b, 0);
    return {
      age,
      coe,
      parf,
      roadTax: rt,
      insurance: ins,
      fuel,
      loan: ln,
      maintenance: maint,
      yearly,
      // Costs left out of the total because the listing doesn't say enough to work them out
      missing: [rt == null && 'road tax', ins == null && 'insurance'].filter(Boolean),
      totalPerYear: dep != null ? Math.round(total) : null,
      totalPerMonth: dep != null ? Math.round(total / 12) : null,
      cashOutPerMonth: Math.round(((ln ? ln.monthly * 12 : 0) + total - (dep || 0) - (ln ? ln.interestPerYear : 0)) / 12),
      upfront: ln ? ln.downpayment : car.price,
      kmPerYear: car.mileage && age > 0.25 ? Math.round(car.mileage / age) : null,
    };
  }

  /**
   * What a car costs per month to pay for: the loan instalment, plus (optionally)
   * insurance and road tax spread over 12 months. Used by the Search budget filter.
   */
  function monthlyBudget(car, s = DEFAULTS, includeRunning = false) {
    s = { ...DEFAULTS, ...s };
    const ln = loan(car, s);
    if (!ln) return null;
    if (ln.cashOnly) return { cashOnly: true, reason: ln.reason, total: null, instalment: null, downpayment: car.price, years: 0, months: 0 };
    const rtAmount = car.roadTaxStated || roadTax(car)?.amount || null;
    const ins = insuranceEstimate(car, s);
    const insurance = ins ? Math.round(ins.amount / 12) : null;
    const road = rtAmount ? Math.round(rtAmount / 12) : null;
    const total = ln.monthly + (includeRunning ? (insurance || 0) + (road || 0) : 0);
    return {
      instalment: ln.monthly,
      insurance,
      roadTax: road,
      total,
      downpayment: ln.downpayment,
      years: ln.years,
      months: ln.months,
      // true when part of the figure is a guess (no OMV for the loan cap, or estimated road tax/insurance)
      estimated: !ln.omvKnown || (includeRunning && (!car.roadTaxStated || (ins && ins.estimated))),
      missing: includeRunning && road == null ? 'road tax' : null,
    };
  }

  /**
   * Highest price that could still fit a monthly budget, used to narrow the
   * search on the sites themselves. Assumes the cheapest case (60% loan over
   * the full 7 years), so no car that fits is ever cut off.
   */
  function maxPriceForMonthly(maxMonthly, s = DEFAULTS) {
    s = { ...DEFAULTS, ...s };
    if (!maxMonthly) return null;
    const pct = s.loanPct === 'max' ? 60 : Number(s.loanPct) || 0;
    if (!pct) return null;
    const years = Math.min(s.loanYears || 7, 7);
    return Math.ceil((maxMonthly * years * 12) / ((pct / 100) * (1 + (s.interestRate / 100) * years)));
  }

  return { DEFAULTS, coeStatus, coeLeftNow, coeCategory, renewal, ownership, maintenance, monthlyBudget, maxPriceForMonthly, roadTax, roadTaxByCc, roadTaxByKw, parfRebate, parfAtCoeEnd, loan, insuranceEstimate, fuelCost, ageYears };
});
