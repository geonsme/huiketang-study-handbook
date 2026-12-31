import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stress, fund, leverage } from '../scripts/compare.mjs';
import { skillRoot } from '../scripts/corpus.mjs';

const close = (actual, expected) => assert.ok(Math.abs(actual-expected)<1e-12, `${actual} differs from ${expected}`);
const prices = {currency:'CNY', frequency:'monthly', series:[
  ['2025-01-31',1,100],['2025-02-28',1.2,110],['2025-03-31',.9,99],['2025-04-30',1.21,121],
]};
test('matching endpoints can mask fund and relative drawdowns', () => {
  const a=fund(prices);
  close(a.fund_return,.21);
  close(a.simple_excess,0);
  close(a.relative_return,0);
  close(a.fund_drawdown.depth,.25);
  close(a.benchmark_return_during_fund_drawdown,-.1);
  close(a.relative_drawdown.depth,1/6);
  assert.equal(a.relative_drawdown.recovery,null);
  assert.equal(a.relative_drawdown.underwater,true);
  assert.equal(a.fund_drawdown.recovery,'2025-04-30');
});
test('the comparison uses the fund peak and trough dates, even if the benchmark dropped elsewhere', () => {
  const a=fund({...prices,series:[
    ['2025-01-31',1,100],['2025-02-28',1.25,80],['2025-03-31',1,96],
  ]});
  close(a.fund_drawdown.depth,.2);
  close(a.benchmark_drawdown.depth,.2);
  close(a.benchmark_return_during_fund_drawdown,.2);
  close(a.simple_excess,.04);
  close(a.relative_return,1/.96-1);
  assert.equal(a.fund_drawdown.underwater,true);
});
test('no drawdown has no misleading peak, trough, or recovery dates', () => {
  const a=fund({...prices,series:prices.series.slice(0,2)});
  assert.equal(a.fund_drawdown.peak,null);
  assert.equal(a.fund_drawdown.trough,null);
  assert.equal(a.benchmark_return_during_fund_drawdown,null);
  assert.equal(a.fund_drawdown.underwater,false);
});
test('invalid, missing, and misaligned observations fail closed', () => {
  const first=prices.series[0];
  for (const other of [first,['2024-12-30',1,92],['2025-02-29',1,99],['2025-02-28',0,2],
    ['2025-02-28',2],['2025-02-28',1,null],['2025-02-28',1,Infinity]]) {
    assert.throws(()=>fund({...prices,series:[first,other]}));
  }
  assert.throws(()=>fund({...prices,series:[first]}));
});
test('two stress cases preserve risk contributors, signs and known offsets', () => {
  const [single,joint]=stress({weights:{a:.4,b:.3,c:.3}, shocks:{
    single:{a:-.3,b:0,c:0},joint:{a:-.3,b:.1,c:-.1}
  }});
  close(single.total,-.12); close(joint.total,-.12);
  close(joint.positions[0].contribution,-.12);
  close(joint.positions.at(-1).contribution,.03);
});
test('unknown weight or shock cannot be silently assigned to cash', () => {
  const valid={weights:{a:.4,b:.6},shocks:{s:{a:0,b:0}}};
  for (const bad of [{a:.3,b:.6},{a:-1,b:2},{a:40,b:60},{a:null,b:1}]) {
    assert.throws(()=>stress({...valid,weights:bad}));
  }
  for (const s of [{a:0},{a:-2,b:.1},{a:.1,b:0,c:0},{a:'0',b:0}]) {
    assert.throws(()=>stress({...valid,shocks:{s}}));
  }
});
test('daily leverage reflects reversal, trend and termination boundary', () => {
  const a=leverage({multiple:2,returns:[.2,-.15]});
  close(a.underlying,.02); close(a.daily_reset,-.02);
  const b=leverage({multiple:2,returns:[.1,.1]});
  close(b.daily_reset,.44); close(b.naive_multiple,.42);
  assert.throws(()=>leverage({multiple:2,returns:[-.5,.5]}));
  assert.throws(()=>leverage({multiple:2,returns:[]}));
});
test('documented calculations work on stdin', () => {
  const ref=readFileSync(join(skillRoot,'references/calculations.md'),'utf8');
  const results={};
  for(const [,mode,input] of ref.matchAll(/compare\.mjs (\w+) - <<'JSON'\n([^\n]+)\nJSON/g)) {
    const run=spawnSync(process.execPath,[join(skillRoot,'scripts/compare.mjs'),mode,'-'],{input,encoding:'utf8'});
    assert.equal(run.status,0,run.stderr);
    results[mode]=JSON.parse(run.stdout);
  }
  close(results.stress[0].total,-.154);
  close(results.fund.simple_excess,0);
  close(results.leverage.daily_reset,-1/55);
});
test('household cash flow example works on stdin', () => {
  const ref=readFileSync(join(skillRoot,'references/household.md'),'utf8');
  const input=ref.split('```json')[1].split('```')[0];
  const p=spawnSync(process.execPath,[join(skillRoot,'scripts/portfolio_check.mjs'),'--input','-'],{input,encoding:'utf8'});
  assert.equal(p.status,0,p.stderr);
  const r=JSON.parse(p.stdout);
  assert.equal(r.liquidity.reserve_target,140000);
  assert.equal(r.scenarios[0].net_loss,165000);
});
