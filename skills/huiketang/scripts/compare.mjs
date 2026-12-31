#!/usr/bin/env node
// Explicit, aligned observations only. All rates/weights are decimals.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

function check(ok, reason) { if (!ok) throw new Error(reason); }
function row(o, names) {
  check(o && typeof o === 'object' && !Array.isArray(o)
    && Object.keys(o).length === names.length && names.every(k => Object.hasOwn(o, k)),
    'Expected exactly ' + names.join(', '));
}
function finite(x) {
  check(Number.isFinite(x), 'Expected a finite number, check size and units');
  return x;
}
function values(a, n) { check(Array.isArray(a) && a.length >= n, 'Need at least ' + n + ' observations'); }
function amount(x) { check(finite(x) > 0, 'Expected positive index / NAV'); return x; }
function rate(x) { check(finite(x) >= -1, 'A long-only position cannot lose more than 100%'); return x; }

export function stress(data) {
  row(data, ['weights','shocks']);
  const names = Object.keys(data.weights);
  values(names, 1);
  row(data.weights, names);
  check(names.every(k => k.trim() && finite(data.weights[k]) >= 0 && data.weights[k] <= 1), 'Invalid label or weight');
  check(Math.abs(names.reduce((s,k) => s + data.weights[k], 0) - 1) < 1e-9, 'Weights must sum to 1');
  const scenarios = Object.entries(data.shocks);
  values(scenarios, 1);
  row(data.shocks, scenarios.map(([k])=>k));
  return scenarios.map(([name, r]) => {
    row(r, names);
    check(name.trim(), 'Missing scenario name');
    const positions = names.map(asset => {
      const weight = data.weights[asset], shock = rate(r[asset]);
      return { asset, weight, shock, contribution: weight * shock };
    });
    const total = finite(positions.reduce((s,p)=>s+p.contribution,0));
    return {name, total, positions:positions.sort((a,b)=>a.contribution-b.contribution)};
  });
}

function drawdown(dates, x) {
  let high = 0, peak = 0, low = 0, depth = 0;
  for (let t = 1; t < x.length; t++) {
    if (x[t] >= x[high]) high = t;
    const loss = 1 - x[t] / x[high];
    if (loss > depth) { depth = loss; peak = high; low = t; }
  }
  if (!depth) return { depth: 0, peak: null, trough: null, recovery: null, underwater: false };
  const recovered = x.findIndex((v,t) => t > low && v >= x[peak]);
  return { depth, peak: dates[peak], trough: dates[low],
    recovery: dates[recovered] ?? null, underwater: recovered < 0 };
}

export function fund(data) {
  row(data, ['currency','frequency','series']);
  const {currency, frequency, series} = data;
  check(typeof currency === 'string' && /^[A-Z]{3}$/.test(currency), 'Use one three-letter currency');
  check(['daily','weekly','monthly','irregular'].includes(frequency), 'Specify frequency');
  values(series, 2);
  const dates=[], f=[], b=[], relative=[];
  for (const observation of series) {
    check(Array.isArray(observation) && observation.length === 3, 'Each row needs date, fund and benchmark');
    const [d,x,y] = observation;
    check(typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d) && Number.isFinite(Date.parse(d))
      && new Date(d).toISOString().startsWith(d) && (!dates.length || d>dates.at(-1)), 'Use strictly increasing real YYYY-MM-DD dates');
    dates.push(d); f.push(amount(x)); b.push(amount(y)); relative.push(amount(x/y));
  }
  const ret = x => amount(x.at(-1)/x[0])-1;
  const fr=ret(f), br=ret(b);
  const troughs = drawdown(dates, f);
  const p=dates.indexOf(troughs.peak), t=dates.indexOf(troughs.trough);
  const matched = p < 0 ? null : amount(b[t]/b[p])-1;
  return { currency, frequency, start: dates[0], end: dates.at(-1), observations: dates.length,
    fund_return: fr, benchmark_return: br, simple_excess: fr-br, relative_return: ret(relative),
    fund_drawdown: troughs, benchmark_return_during_fund_drawdown: matched,
    benchmark_drawdown: drawdown(dates,b), relative_drawdown: drawdown(dates,relative),
    warning: 'Observed dates only. Relative wealth = fund / benchmark. Not risk-adjusted alpha. Confirm total return, alignment and fee basis.' };
}

export function leverage(data) {
  row(data,['multiple','returns']);
  const {multiple,returns}=data;
  check(finite(multiple)>1, 'Positive leverage > 1 only');
  values(returns,1);
  let base=1, product=1;
  const path=returns.map((r,i) => {
    check(multiple*rate(r)>-1,'Leveraged daily loss reaches 100% or more. Check stop / termination rules instead.');
    base=amount(base*(1+r)); product=amount(product*(1+multiple*r));
    return {day:i+1, base, product};
  });
  return {path, underlying:base-1, daily_reset:product-1, naive_multiple:finite(multiple*(base-1)),
    warning:'Illustrative daily reset only. Excludes costs, FX, tracking error, intraday resets and product rules.'};
}

if (process.argv[1] && existsSync(process.argv[1]) &&
    realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    const modes = {stress,fund,leverage};
    const [mode, path, ...extra] = process.argv.slice(2);
    check(Object.hasOwn(modes,mode) && path && !extra.length,
      'Usage: node scripts/compare.mjs stress|fund|leverage FILE.json (or - for stdin)');
    const data=JSON.parse(readFileSync(path==='-'?0:path,'utf8'));
    console.log(JSON.stringify(modes[mode](data),null,2));
  } catch(e) {
    console.error(e.message); process.exitCode=1;
  }
}
