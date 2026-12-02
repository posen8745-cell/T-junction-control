const assert = require('node:assert/strict');
const { makeComparison, makeGeometry, signals, metrics, mainlineQueues, PH, stillClearing } =
  require('../src/traffic-comparison.js');

const geometry = makeGeometry();
const pedestrians = [
  { crossing:'pedLeft', mode:'WALK', seconds:10 },
  { crossing:'pedLeft', mode:'CLEAR', seconds:6 },
  { crossing:'pedRight', mode:'WALK', seconds:10 },
  { crossing:'pedRight', mode:'CLEAR', seconds:6 },
  { crossing:'pedBottom', mode:'WALK', seconds:20 },
  { crossing:'pedBottom', mode:'CLEAR', seconds:8 },
];
const timing = { M1SG:26, M1TG:28, M2G:38, M1Y:3, M2Y:3, AR:2 };

function simulate(scenario, rate, overrides = {}){
  const comparison = makeComparison({ scenario, rate, timing, pedestrians, ...overrides }, geometry);
  const runs = [comparison.fixed, comparison.adaptive];
  let rightQueuesAtPeak;
  while (!comparison.done){
    const previous = runs.map(run => ({
      phase: run.phase, pedIndex: run.pedIndex, remaining: run.remaining,
      passed: run.passed, signal: signals(run),
    }));
    comparison.advance();
    if (scenario === 'morning' && comparison.seconds === 360){
      rightQueuesAtPeak = runs.map(run => mainlineQueues(run).right);
    }
    assert.equal(runs[0].arrived, runs[1].arrived);
    assert.equal(runs[0].mainArrived, runs[1].mainArrived);
    for (const [index, run] of runs.entries()){
      const prior = previous[index];
      assert(run.passed <= run.arrived);
      if (prior.signal.m1 !== 'GREEN' && prior.signal.m2 !== 'GREEN'){
        assert.equal(run.passed, prior.passed);
      }
      if (prior.phase === PH.PSEQ && (run.phase !== PH.PSEQ || run.pedIndex !== prior.pedIndex)){
        assert.equal(prior.remaining, 1);
      }
      if (run.phase === PH.PSEQ){
        assert(run.cars.every(car => !stillClearing(car, geometry)));
        assert.equal(signals(run).m1, 'RED');
        assert.equal(signals(run).m2, 'RED');
      }
    }
  }
  assert.equal(comparison.seconds, scenario === 'morning' ? 600 : 300);
  const result = {
    arrivals: runs[0].arrived, fixed: metrics(runs[0]), adaptive: metrics(runs[1]),
    decisions: runs[1].interventions, rightQueuesAtPeak,
  };
  comparison.advance();
  assert.equal(comparison.seconds, scenario === 'morning' ? 600 : 300);
  return result;
}

assert.deepEqual(mainlineQueues({
  pending: { M1L:[{}], M1R:[{}, {}] },
  cars: [
    { lane:'M1L', admitted:false },
    { lane:'M1L', admitted:true },
    { lane:'M1R', admitted:false },
    { lane:'M2_1', admitted:false },
  ],
}), { left:2, right:3 });

const rush = simulate('surge', 0.35);
assert(rush.adaptive.mean <= rush.fixed.mean - 5);
assert(rush.adaptive.worst < rush.fixed.worst);
assert(rush.adaptive.passed > rush.fixed.passed);
assert(rush.decisions > 0);
assert.deepEqual(rush, simulate('surge', 0.35));
console.log('主線突增，5 分鐘：', rush);

const balanced = simulate('balanced', 0.20);
assert(balanced.adaptive.mean < balanced.fixed.mean);
console.log('平峰，5 分鐘：', balanced);

assert.equal(simulate('balanced', 0).arrivals, 0);
assert.equal(simulate('morning', 0).arrivals, 0);
const morning = simulate('morning', 0.65);
assert.deepEqual(morning.rightQueuesAtPeak, [123, 15]);
assert(morning.adaptive.mean < morning.fixed.mean);
assert(morning.adaptive.passed > morning.fixed.passed);
console.log('早上主線右方壅塞，10 分鐘：', morning);
simulate('evening', 0.22);
simulate('surge', 1);
simulate('surge', 1, { timing:{ M1SG:10, M1TG:6, M2G:10, M1Y:2, M2Y:2, AR:1 }, pedestrians:[] });
console.log('相同來車、重現性、行人時段與紅黃燈放行檢查通過。');
