(() => {
  const PH = {
    M1S_G: 'M1S_G', M1S_Y: 'M1S_Y', AR1: 'AR1',
    M1T_G: 'M1T_G', M1T_Y: 'M1T_Y', AR1B: 'AR1B',
    M2_G: 'M2_G', M2_Y: 'M2_Y', AR2: 'AR2', PSEQ: 'PSEQ', AR3: 'AR3',
  };
  const NEXT = {
    M1S_G: PH.M1S_Y, M1S_Y: PH.AR1, AR1: PH.M1T_G,
    M1T_G: PH.M1T_Y, M1T_Y: PH.AR1B, AR1B: PH.M2_G,
    M2_G: PH.M2_Y, M2_Y: PH.AR2, AR2: PH.PSEQ, PSEQ: PH.AR3, AR3: PH.M1S_G,
  };
  const GREEN = {
    M1S_G: { timing: 'M1SG', min: 8, name: '主線直行' },
    M1T_G: { timing: 'M1TG', min: 9, name: '主線直行與轉彎' },
    M2_G: { timing: 'M2G', min: 15, name: '支線' },
  };
  const ALL_RED = [PH.AR1, PH.AR1B, PH.AR2, PH.AR3];
  const LANES = ['M1L', 'M1R', 'M2_0', 'M2_1'];
  const CAR_LENGTH = 22;
  const SPACING = CAR_LENGTH + 10;
  const STOP_OFFSET = CAR_LENGTH / 2 + 2;
  const STEPS_PER_SECOND = 20;
  const DURATION = 300;
  const MORNING_DURATION = 600;
  const MORNING_PEAK_SECONDS = 360;
  const STOP = { m1:'RED', m2:'RED', pedLeft:'STOP', pedRight:'STOP', pedBottom:'STOP' };

  function makeGeometry(){
    const W = 800, H = 680;

    const road = {
      y: Math.round(H*0.38),
      h: 150,
      x: Math.round(W*0.52),
      w: 240,
    };
    const inter = {
      x0: road.x-road.w/2,
      x1: road.x+road.w/2,
      y0: road.y-road.h/2,
      y1: road.y+road.h/2,
    };

    const lane = {
      m1_east_y: road.y + 22,
      m1_west_y: road.y - 22,
      stem_out_x: [road.x - 48, road.x - 20],
      stem_in_x:  [road.x + 20, road.x + 48],
    };

    const xwalk = {
      left:   { x: inter.x0 - 55, y: road.y-road.h/2 + 8, w: 42, h: road.h-16 },
      right:  { x: inter.x1 + 13, y: road.y-road.h/2 + 8, w: 42, h: road.h-16 },
      bottom: { x: road.x-road.w/2 + 8, y: inter.y1 + 14, w: road.w-16, h: 42 },
    };

    const stop = { m1_left:xwalk.left.x, m1_right:xwalk.right.x+xwalk.right.w, m2_in:xwalk.bottom.y+xwalk.bottom.h };
    return { W,H,road,lane,stop,xwalk };
  }



  function arrivals(scenario, rate, duration) {
    let seed = 8312026;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const schedule = Array.from({ length: duration }, () => []);
    if (scenario === 'morning' && rate > 0){
      for (let car = 0; car < 40; car++){
        schedule[0].push({ lane:'M1R', route:car % 4 === 3 ? 'straight' : 'down', speed:120 });
      }
    }
    for (let second = 0; second < duration; second++){
      const probability = random();
      const choice = random();
      const speed = 95 + random() * 50;
      let mainTurn = 0.35;
      let stemRight = 0.35;
      if (scenario === 'evening') { mainTurn = 0.30; stemRight = 0.40; }
      let limit = rate;
      if (scenario === 'morning'){
        mainTurn = 0.72;
        stemRight = 0.07;
        limit = Math.min(1, rate * (second < MORNING_PEAK_SECONDS ? 1.4 : 0.5));
      }
      if (scenario === 'surge'){
        const mainPeak = second < 45;
        if (mainPeak) {
          mainTurn = 0.78;
          stemRight = 0.04;
        }
        limit = Math.min(1, rate * (mainPeak ? 4 : 0.65));
      }
      if (probability >= limit) continue;
      let lane;
      let route;
      if (choice < mainTurn) { lane = 'M1R'; route = 'down'; }
      else if (choice < mainTurn + stemRight) { lane = 'M2_1'; route = 'toRight'; }
      else if (choice < 0.85) { lane = 'M1R'; route = 'straight'; }
      else if (choice < 0.955) { lane = 'M2_0'; route = 'toLeft'; }
      else { lane = 'M1L'; route = choice < 0.991 ? 'straight' : 'down'; }
      schedule[second].push({ lane, route, speed });
    }
    return schedule;
  }

  function createRun(adaptive, settings) {
    const run = {
      adaptive, settings, cars: [], pending: Object.fromEntries(LANES.map(lane => [lane, []])),
      phase: PH.M1S_G, pedIndex: 0, remaining: 0, elapsed: 0, idle: 0,
      arrived: 0, passed: 0, wait: 0, maxWait: 0, interventions: 0,
      mainWait: 0, stemWait: 0, mainArrived: 0, stemArrived: 0,
      decisions: [],
    };
    enter(run, PH.M1S_G);
    return run;
  }

  function enter(run, phase) {
    const { timing, pedestrians } = run.settings;
    run.phase = phase;
    run.elapsed = 0;
    run.idle = 0;
    if (GREEN[phase]){
      const { timing: key, min } = GREEN[phase];
      run.remaining = run.adaptive ? Math.min(timing[key], min) : timing[key];
      return;
    }
    if (phase === PH.PSEQ){
      run.pedIndex = 0;
      run.remaining = pedestrians[0].seconds;
      return;
    }
    run.remaining = phase === PH.M2_Y ? timing.M2Y :
      phase === PH.M1S_Y || phase === PH.M1T_Y ? timing.M1Y : timing.AR;
  }

  function signals(run) {
    switch (run.phase){
      case PH.M1S_G:
      case PH.M1T_G: return { ...STOP, m1:'GREEN' };
      case PH.M1S_Y:
      case PH.M1T_Y: return { ...STOP, m1:'YELLOW' };
      case PH.M2_G: return { ...STOP, m2:'GREEN' };
      case PH.M2_Y: return { ...STOP, m2:'YELLOW' };
      case PH.PSEQ: {
        const { crossing, mode } = run.settings.pedestrians[run.pedIndex];
        return { ...STOP, [crossing]: mode };
      }
      default: return STOP;
    }
  }

  function allows(phase, car) {
    if (car.lane.startsWith('M2')) return phase === PH.M2_G;
    return phase === PH.M1T_G || (phase === PH.M1S_G && car.route === 'straight');
  }

  function carPosition(car) {
    if (car.vx) return Math.sign(car.vx) * car.x;
    return Math.sign(car.vy) * car.y;
  }

  function approachDistance(car, g) {
    if (car.lane === 'M1L') return g.stop.m1_left - STOP_OFFSET - car.x;
    if (car.lane === 'M1R') return car.x - g.stop.m1_right - STOP_OFFSET;
    return car.y - g.stop.m2_in - STOP_OFFSET;
  }

  function arrive(run, descriptor) {
    run.arrived++;
    if (descriptor.lane.startsWith('M2')) run.stemArrived++;
    else run.mainArrived++;
    run.pending[descriptor.lane].push({ ...descriptor, wait: 0 });
  }

  function enterRoad(car, g) {
    const { lane, speed } = car;
    if (lane === 'M1L') return { ...car, kind:'M1L', x:-28, y:g.lane.m1_east_y, vx:speed, vy:0 };
    if (lane === 'M1R') return { ...car, kind:'M1R', x:g.W+28, y:g.lane.m1_west_y, vx:-speed, vy:0 };
    const laneIdx = Number(lane.at(-1));
    return { ...car, kind:'M2', x:g.lane.stem_in_x[laneIdx], y:g.H+28, vx:0, vy:-speed };
  }

  function currentLane(car) {
    if (!car.turned) return car.lane;
    if (car.route === 'down') return 'outBottom';
    return car.kind;
  }

  function stillClearing(car, g) {
    if (!car.admitted) return false;
    if (car.route === 'down'){
      return !car.turned || car.y - CAR_LENGTH / 2 < g.xwalk.bottom.y + g.xwalk.bottom.h;
    }
    if (car.kind === 'M2') return true;
    if (car.kind === 'M1L') return car.x - CAR_LENGTH / 2 < g.xwalk.right.x + g.xwalk.right.w;
    return car.x + CAR_LENGTH / 2 > g.xwalk.left.x;
  }

  function canEnter(run, car, g) {
    if (!allows(run.phase, car)) return false;
    if (!car.lane.startsWith('M1')) return true;
    return !run.cars.some(other => {
      if (other.lane === car.lane || !other.lane.startsWith('M1') ||
          !stillClearing(other, g)) return false;
      return (car.lane === 'M1R' && car.route === 'down') ||
        (other.lane === 'M1R' && other.route === 'down');
    });
  }

  function turn(car, g) {
    if (!car.admitted || car.turned) return;
    const crossedCenter = car.lane === 'M1L' ? car.x >= g.road.x : car.x <= g.road.x;
    if (car.route === 'down' && crossedCenter){
      car.turned = true;
      car.x = g.lane.stem_out_x[0];
      car.vx = 0;
      car.vy = car.speed;
    } else if (car.kind === 'M2' && car.y <= g.road.y + 10){
      car.turned = true;
      car.kind = car.route === 'toLeft' ? 'M1R' : 'M1L';
      car.y = car.kind === 'M1R' ? g.lane.m1_west_y : g.lane.m1_east_y;
      car.vx = car.kind === 'M1R' ? -car.speed : car.speed;
      car.vy = 0;
    }
  }

  function addWait(run, car) {
    car.wait++;
    run.wait++;
    run.maxWait = Math.max(run.maxWait, car.wait);
    if (car.lane.startsWith('M2')) run.stemWait++;
    else run.mainWait++;
  }

  function move(run, g) {
    const lanes = new Map();
    for (const car of run.cars){
      const lane = currentLane(car);
      if (!lanes.has(lane)) lanes.set(lane, []);
      lanes.get(lane).push(car);
    }
    for (const lane of LANES){
      const pending = run.pending[lane];
      if (!pending.length) continue;
      const car = enterRoad(pending[0], g);
      const laneCars = lanes.get(lane) || [];
      if (laneCars.every(other => carPosition(other) >= carPosition(car) + SPACING)){
        pending.shift();
        run.cars.push(car);
        laneCars.push(car);
        lanes.set(lane, laneCars);
      }
      for (const waiting of pending) addWait(run, waiting);
    }

    for (const laneCars of lanes.values()){
      laneCars.sort((a, b) => carPosition(b) - carPosition(a));
      let leaderPosition = Infinity;
      for (const car of laneCars){
        const position = carPosition(car);
        let advance = Math.min(car.speed / STEPS_PER_SECOND, Math.max(0, leaderPosition - position - SPACING));
        if (!car.admitted){
          const distance = Math.max(0, approachDistance(car, g));
          if (advance > distance){
            if (canEnter(run, car, g)){
              car.admitted = true;
              run.passed++;
            } else {
              advance = distance;
            }
          }
          if (advance < 0.01 && !car.admitted) addWait(run, car);
        }
        car.x += Math.sign(car.vx) * advance;
        car.y += Math.sign(car.vy) * advance;
        leaderPosition = position + advance;
      }
    }
    for (const car of run.cars) turn(car, g);
    run.cars = run.cars.filter(car => car.x > -45 && car.x < g.W+45 && car.y < g.H+45);
  }

  function greenDemand(run, g) {
    for (const lane of LANES){
      const head = run.cars.filter(car => car.lane === lane && !car.admitted)
        .reduce((nearest, car) => !nearest || approachDistance(car, g) < approachDistance(nearest, g) ? car : nearest, null);
      if (head && allows(run.phase, head) && approachDistance(head, g) <= head.speed * 2) return true;
    }
    return false;
  }

  function record(run, second, message) {
    run.interventions++;
    run.decisions.unshift({ second, message });
    if (run.decisions.length > 3) run.decisions.pop();
  }

  function tick(run, second, g) {
    run.elapsed++;
    run.remaining--;
    const green = GREEN[run.phase];
    if (run.adaptive && green){
      const standard = run.settings.timing[green.timing];
      const minimum = Math.min(standard, green.min);
      const maximum = Math.min(standard + 12, 120);
      const demand = greenDemand(run, g);
      run.idle = demand ? 0 : run.idle + 1;
      if (run.elapsed < minimum) return;
      if (run.elapsed < maximum && run.idle < 2){
        run.remaining = 1;
        if (run.elapsed === standard){
          const reason = demand ? '還有近車，延長綠燈。' : '暫無近車，再觀察 1 秒。';
          record(run, second, green.name + reason);
        }
        return;
      }
      if (run.elapsed < standard) record(run, second, `${green.name}已無可放行近車，提早 ${standard - run.elapsed} 秒換燈。`);
    } else if (run.remaining > 0){
      return;
    }

    if (ALL_RED.includes(run.phase) && run.cars.some(car => stillClearing(car, g))){
      run.remaining = 1;
      return;
    }
    if (run.phase === PH.PSEQ && run.pedIndex + 1 < run.settings.pedestrians.length){
      run.pedIndex++;
      run.remaining = run.settings.pedestrians[run.pedIndex].seconds;
      return;
    }
    const next = NEXT[run.phase];
    enter(run, next === PH.PSEQ && !run.settings.pedestrians.length ? PH.M1S_G : next);
  }

  function makeComparison(settings, geometry) {
    const duration = settings.scenario === 'morning' ? MORNING_DURATION : DURATION;
    const schedule = arrivals(settings.scenario, settings.rate, duration);
    const fixed = createRun(false, settings);
    const adaptive = createRun(true, settings);
    const runs = [fixed, adaptive];
    let frame = 0;
    return {
      fixed, adaptive, duration,
      get seconds(){ return frame / STEPS_PER_SECOND; },
      get done(){ return frame >= duration * STEPS_PER_SECOND; },
      advance(){
        if (this.done) return;
        if (frame % STEPS_PER_SECOND === 0){
          for (const car of schedule[frame / STEPS_PER_SECOND]){
            for (const run of runs) arrive(run, car);
          }
        }
        for (const run of runs) move(run, geometry);
        frame++;
        if (frame % STEPS_PER_SECOND === 0){
          for (const run of runs) tick(run, frame / STEPS_PER_SECOND, geometry);
        }
      },
    };
  }

  function mainlineQueues(run) {
    let left = run.pending.M1L.length;
    let right = run.pending.M1R.length;
    for (const car of run.cars){
      if (car.admitted) continue;
      if (car.lane === 'M1L') left++;
      if (car.lane === 'M1R') right++;
    }
    return { left, right };
  }

  function metrics(run) {
    const average = (wait, count) => count ? wait / STEPS_PER_SECOND / count : 0;
    return {
      mean: average(run.wait, run.arrived), worst: run.maxWait / STEPS_PER_SECOND,
      main: average(run.mainWait, run.mainArrived), stem: average(run.stemWait, run.stemArrived),
      queue: run.arrived - run.passed, passed: run.passed,
    };
  }

  const api = { PH, STEPS_PER_SECOND, DURATION, MORNING_PEAK_SECONDS, makeComparison, makeGeometry, signals, metrics, mainlineQueues, stillClearing };
  if (typeof module !== 'undefined') module.exports = api;
  else window.TrafficComparison = api;
})();
