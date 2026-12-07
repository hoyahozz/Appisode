/*
  Figures for the post "Android 17 의 lock-free MessageQueue, DeliQueue".
*/
(() => {
  "use strict";
  const { register, kit } = window.Viz;
  const { node, text, rect, line, edge } = kit;

  // Lane timeline shared by the figures that draw threads over time.
  const timeline = ({ x0, x1, max, lanes, axisY }) => {
    const tx = (t) => x0 + (t / max) * (x1 - x0);
    const bar = (key, lane, a, b, barTone, label, o = {}) => {
      const y = lanes[lane];
      const out = [
        rect(key, tx(a), y - 11, tx(b) - tx(a), 22, {
          cls: "bar",
          tone: barTone,
          r: 4,
          hatch: o.hatch,
          enter: { w: 0, opacity: 1 },
        }),
      ];
      if (label) {
        out.push(text(`${key}-t`, (tx(a) + tx(b)) / 2, y, label, { size: "sm", tone: barTone, sans: true, bold: true }));
      }
      return out;
    };
    const now = (t) => line("now", tx(t), 34, tx(t), axisY, { tone: "accent" });
    return { tx, bar, now };
  };

  // 1-1. 락 경합: 워커 스레드와 메인 스레드가 락 하나를 두고 줄을 선다.
  const contentionSteps = () => {
    const LOCK = [300, 125];
    const ROWS = [50, 125, 200];

    const build = (states, extra = {}) => {
      const out = [
        node("c-lock", LOCK[0], LOCK[1], { w: 150, h: 52, label: "MessageQueue", sub: "lock", tone: "warn", fx: extra.lockFx }),
      ];
      const actors = [
        ["c-w1", 95, ROWS[0], "Worker 1", "post()"],
        ["c-w2", 95, ROWS[1], "Worker 2", "post()"],
        ["c-w3", 95, ROWS[2], "Worker 3", "post()"],
        ["c-main", 505, ROWS[1], "main", "next()"],
      ];
      actors.forEach(([key, x, y, label, sub], i) => {
        const state = states[i];
        const nodeTone = { want: "accent", hold: "warn", wait: "muted", done: "", run: "ok" }[state];
        out.push(node(key, x, y, { w: 130, h: 44, label, sub, tone: nodeTone, fx: state === "hold" ? "pop" : undefined }));
        if (state === "want" || state === "wait") {
          out.push(edge(`${key}-e`, key, "c-lock", { dashed: true, tone: state === "want" ? "accent" : "" }));
        } else if (state === "hold" || state === "run") {
          out.push(edge(`${key}-e`, key, "c-lock", { tone: state === "hold" ? "warn" : "ok" }));
        }
        const status = { hold: ["락 보유", "warn"], wait: ["대기", "muted"], done: ["완료", "muted"], run: ["락 보유", "ok"] }[state];
        if (status) out.push(text(`${key}-s`, x, y + 34, status[0], { size: "sm", tone: status[1], sans: true, bold: true }));
      });
      return out;
    };

    return [
      {
        caption:
          "워커 스레드 셋이 작업 결과를 UI 로 넘기려고 동시에 `Handler.post()` 를 부른다. 메인 스레드도 다음 메시지를 꺼내려고 `next()` 를 부른다. 넷 모두 같은 `MessageQueue` 락이 필요하다.",
        items: build(["want", "want", "want", "want"]),
      },
      {
        caption: "`Worker 1` 이 락을 먼저 잡았다. 나머지 셋은 락이 풀릴 때까지 아무 일도 하지 못하고 대기한다.",
        items: build(["hold", "wait", "wait", "wait"], { lockFx: "pulse" }),
      },
      {
        caption: "`Worker 1` 이 끝나자 `Worker 2` 가 락을 가져간다. 화면을 그려야 하는 메인 스레드는 아직 차례를 받지 못했다.",
        items: build(["done", "hold", "wait", "wait"]),
      },
      {
        caption: "모니터 락은 먼저 온 순서를 보장하지 않는다. 이번에는 `Worker 3` 이 들어가고 메인 스레드는 또 밀린다.",
        items: build(["done", "done", "hold", "wait"]),
      },
      {
        caption:
          "워커 셋이 모두 지나간 뒤에야 메인 스레드가 메시지를 꺼낸다. 락을 원하는 스레드가 많을수록 메인 스레드의 대기도 길어진다.",
        items: build(["done", "done", "done", "run"]),
      },
    ];
  };

  // CPU 코어와 MessageQueue 락을 따로 그린다.
  // 코어는 스케줄러가 우선순위로 나눠 주고, 락은 쥔 스레드만 내려놓을 수 있다.
  const cpuLockScene = ({ names, budget }) => {
    const CORES = [
      [112, 102],
      [270, 102],
    ];
    const QUEUE = [
      [74, 214],
      [190, 214],
      [306, 214],
    ];
    const LOCK = [491, 102];
    const SLEEP = [491, 214];
    const PLACE_TONE = { core: "accent", queue: "", sleep: "bad" };
    const tagAt = ([x, y]) => [x + 40, y - 27];
    const label = (key, x, y, value, o = {}) => text(key, x, y, value, { anchor: "start", size: "sm", tone: "muted", bold: true, sans: true, ...o });

    return ({ cores, queue = [], sleeping, key, request, cas, notes = {}, tones = {}, fx = {}, wait, lockFree }) => {
      const out = [
        rect("zone-cpu", 10, 28, 372, 252, { cls: "zone", r: 12 }),
        label("zone-cpu-t", 24, 46, "CPU 코어 : 스케줄러가 우선순위로 나눠 준다"),
        rect("zone-lock", 392, 28, 198, 252, { cls: "zone", tone: lockFree ? "ok" : "warn", r: 12 }),
        label("zone-lock-t", 406, 46, lockFree ? "락 : 쓰지 않는다" : "락 : 스케줄러는 모른다", { tone: lockFree ? "ok" : "warn" }),
        ...CORES.map(([x, y], i) => rect(`core${i}`, x - 66, y - 28, 132, 56, { cls: "slot", r: 10 })),
        ...CORES.map(([x], i) => label(`core${i}-t`, x - 62, 64, `코어 ${i + 1}`)),
        label("queue-t", 24, 172, "실행 대기"),
        rect("lock-slot", LOCK[0] - 66, LOCK[1] - 28, 132, 56, { cls: "slot", r: 10 }),
        label("lock-slot-t", LOCK[0] - 62, 64, "MessageQueue 락"),
        label("sleep-t", 406, 172, "락 기다리며 잠듦"),
      ];
      if (lockFree) out.push(text("lock-none", LOCK[0], LOCK[1], "없음", { size: "sm", tone: "ok", bold: true, sans: true }));

      const pos = {};
      cores.forEach((id, i) => {
        if (id) pos[id] = [CORES[i], "core"];
      });
      queue.forEach((id, i) => {
        pos[id] = [QUEUE[i], "queue"];
      });
      if (sleeping) pos[sleeping] = [SLEEP, "sleep"];

      for (const [id, [[x, y], place]] of Object.entries(pos)) {
        out.push(
          node(id, x, y, {
            w: 112,
            h: 42,
            label: names[id][0],
            sub: names[id][1],
            subSans: true,
            tone: tones[id] ?? PLACE_TONE[place],
            fx: fx[id],
            enter: { y: y + 30, opacity: 0 },
          })
        );
        if (notes[id]) out.push(text(`${id}-n`, x, y + 32, notes[id][0], { size: "sm", tone: notes[id][1], bold: true, sans: true }));
      }

      if (key) {
        const [kx, ky] = key === "home" ? LOCK : tagAt(pos[key][0]);
        out.push(node("key", kx, ky, { w: 46, h: 20, label: "lock", tone: "warn", shape: "pill", fx: fx.key }));
        if (request) out.push(edge("request", request, "key", { tone: "bad", dashed: true }));
      }
      if (cas) {
        const [cx, cy] = tagAt(pos[cas][0]);
        out.push(node("cas", cx, cy, { w: 46, h: 20, label: "CAS", tone: "ok", shape: "pill", fx: "pop" }));
      }

      if (budget) {
        const X0 = 110;
        const W = 450;
        const bx = (ms) => X0 + (W * ms) / 24;
        const ms = wait?.ms ?? 0;
        const waitTone = ms > 16.6 ? "bad" : ms ? "warn" : "ok";
        out.push(label("bud-t", 16, 322, "메인 대기"));
        out.push(rect("bud-track", X0, 316, W, 12, { cls: "track", r: 6 }));
        out.push(rect("bud-fill", X0, 316, bx(ms) - X0, 12, { cls: "bar", tone: waitTone, r: 6, enter: { w: 0, opacity: 1 } }));
        out.push(line("bud-deadline", bx(16.6), 308, bx(16.6), 336, { tone: "bad", dashed: true }));
        out.push(text("bud-deadline-t", bx(16.6), 300, "16.6ms 마감", { size: "sm", tone: "bad", bold: true, sans: true }));
        out.push(label("bud-v", bx(ms) + 8, 322, wait?.label ?? `${ms}ms`, { tone: waitTone }));
      }
      return out;
    };
  };

  // 1-3. 우선순위 역전: 코어는 넘어가도 락은 넘어가지 않는다.
  const inversionSteps = () => {
    const scene = cpuLockScene({
      names: {
        main: ["main", "우선순위 높음"],
        cam1: ["중간 1", "우선순위 중간"],
        cam2: ["중간 2", "우선순위 중간"],
        bg: ["background", "우선순위 낮음"],
      },
    });
    const held = ["락 쥔 채 대기", "warn"];
    return [
      {
        caption: "그림에서는 코어를 두 개로 줄였다. 우선순위가 낮은 `background` 가 코어 1 에서 `MessageQueue` 락을 잡았다.",
        items: scene({ cores: ["bg", "main"], key: "bg", notes: { bg: ["락 획득", "warn"] } }),
      },
      {
        caption: "중간 우선순위 스레드 둘이 실행을 기다린다. 이들에게 필요한 건 락이 아니라 코어 자리다.",
        items: scene({ cores: ["bg", "main"], queue: ["cam1", "cam2"], key: "bg", notes: { bg: ["락 획득", "warn"] } }),
      },
      {
        caption: "스케줄러는 우선순위가 가장 낮은 `background` 를 코어에서 내린다. 락은 쥔 채로 내려온다.",
        items: scene({ cores: ["cam1", "main"], queue: ["cam2", "bg"], key: "bg", notes: { bg: held }, fx: { bg: "shake" } }),
      },
      {
        caption: "메인 스레드가 다음 메시지를 꺼내려고 락을 요청한다. 코어에 앉아 있어도 락이 없으면 진행할 수 없다.",
        items: scene({
          cores: ["cam1", "main"],
          queue: ["cam2", "bg"],
          key: "bg",
          request: "main",
          tones: { main: "bad" },
          notes: { bg: held },
          fx: { main: "shake" },
        }),
      },
      {
        caption: "메인 스레드는 잠들고, 비운 코어는 중간 스레드가 가져간다. 스케줄러는 이 기다림을 모르니 `background` 는 계속 뒤로 밀린다.",
        items: scene({
          cores: ["cam1", "cam2"],
          queue: ["bg"],
          sleeping: "main",
          key: "bg",
          request: "main",
          notes: { bg: held, main: ["잠듦", "bad"] },
        }),
      },
      {
        caption: "중간 스레드들이 끝나야 `background` 가 코어를 받아 락을 풀고, 그제야 메인 스레드가 움직인다. 실제 사례는 바로 아래에서 다룬다.",
        items: scene({
          cores: ["bg", "main"],
          key: "main",
          tones: { main: "warn" },
          notes: { bg: ["락 해제", "ok"], main: ["이제 진행", "warn"] },
          fx: { key: "pop" },
        }),
      },
    ];
  };

  // 1. 기존 MessageQueue 의 세 가지 문제를 탭으로 묶는다.
  register("mq-legacy-problems", {
    title: "기존 MessageQueue 의 세 가지 문제",
    width: 600,
    height: (mode) => (mode === "inversion" ? 290 : 250),
    chainModes: true,
    modes: [
      { id: "contention", label: "1. 락 경합" },
      { id: "insert", label: "2. O(N) 삽입" },
      { id: "inversion", label: "3. 우선순위 역전" },
    ],
    steps: (mode) => {
      if (mode === "contention") return contentionSteps();
      if (mode === "inversion") return inversionSteps();
      return legacyInsertSteps();
    },
  });

  // 1-2. O(N) 삽입: 락 안에서 when 순 연결 리스트를 따라간다.
  function legacyInsertSteps() {
    const TOP_Y = 46;
    const M_Y = 112;
    const LIST_Y = 190;
    const lx = (i) => 70 + i * 90;
    const keyOf = (v) => (v === 45 ? "M" : `v${v}`);

    const threads = (holder, waiting, o = {}) => {
      const out = [
        node("lock", 64, TOP_Y, { w: 64, h: 32, label: "lock", tone: "warn" }),
        node(`t${holder}`, 168, TOP_Y, { w: 92, h: 32, label: `Thread ${holder}`, tone: "accent" }),
        edge("hold", `t${holder}`, "lock", { tone: "warn", arrow: false }),
      ];
      waiting.forEach((n, i) => {
        out.push(node(`t${n}`, 446 + i * 100, TOP_Y, { w: 92, h: 32, label: `Thread ${n}`, tone: "muted", fx: o.fx }));
      });
      out.push(text("wait", 446 + (waiting.length - 1) * 50, TOP_Y + 30, "락 대기", { size: "sm", tone: "warn", sans: true, bold: true }));
      return out;
    };

    const list = (values, mark = {}) => {
      const out = values.map((v, i) =>
        node(keyOf(v), lx(i), LIST_Y, { w: 56, h: 38, label: String(v), tone: mark[v] || "" })
      );
      values.slice(1).forEach((v, i) => out.push(edge(`e${values[i]}-${v}`, keyOf(values[i]), keyOf(v))));
      out.push(text("head", lx(0), LIST_Y + 34, "mMessages", { size: "sm", tone: "muted" }));
      return out;
    };

    const before = [10, 20, 35, 50, 70];
    const after = [10, 20, 35, 45, 50, 70];
    const seek = (i, v, n, o = {}) => [
      node("M", lx(i), M_Y, { w: 52, h: 34, label: "45", tone: "accent" }),
      text("cmp", lx(i), 150, `45 >= ${v}`, { size: "sm", tone: "accent", bold: true }),
      text("count", 586, M_Y, `비교 ${n}회`, { anchor: "end", size: "sm", tone: "muted", sans: true, bold: true }),
      ...threads(1, [2, 3], o),
      ...list(before, { [v]: "accent" }),
    ];

    return [
      {
        caption:
          "`Thread 1` 이 `synchronized (this)` 로 큐 전체를 잠근다. 새 메시지(`when = 45`)를 넣을 자리를 찾는 동안 `Thread 2`, `Thread 3` 은 락이 풀리기만 기다린다.",
        items: [
          ...threads(1, [2, 3]),
          node("M", 168, M_Y, { w: 52, h: 34, label: "45", tone: "accent" }),
          edge("own", "t1", "M", { dashed: true, arrow: false }),
          ...list(before),
        ],
      },
      {
        caption: "`mMessages` 부터 하나씩 비교한다. `45 >= 10` 이므로 다음 노드로 넘어간다.",
        items: seek(0, 10, 1),
      },
      {
        caption: "`45 >= 20`, 또 넘어간다. 앞에 쌓인 메시지가 많을수록 이 걸음 수가 늘어난다(`O(N)`).",
        items: seek(1, 20, 2),
      },
      {
        caption: "`45 >= 35`, 아직 자리를 찾지 못했다. 그동안 `Thread 2`, `Thread 3` 은 한 줄도 진행하지 못한다.",
        items: seek(2, 35, 3, { fx: "pulse" }),
      },
      {
        caption: "`45 < 50` 에서 멈추고 `35` 와 `50` 사이에 끼워 넣는다. 비교 4번 만에 자리를 찾았다.",
        items: [
          text("cmp", lx(3), 150, "45 < 50", { size: "sm", tone: "ok", bold: true }),
          text("count", 586, M_Y, "비교 4회", { anchor: "end", size: "sm", tone: "muted", sans: true, bold: true }),
          ...threads(1, [2, 3]),
          ...list(after, { 45: "ok" }),
        ],
      },
      {
        caption:
          "삽입이 끝나야 락이 풀리고 `Thread 2` 가 들어온다. 큐가 길수록 탐색이 길어지고, 줄 선 스레드의 대기도 그만큼 길어진다.",
        items: [
          node("t1", 168, TOP_Y - 22, { w: 92, h: 32, label: "Thread 1", opacity: 0 }),
          ...threads(2, [3]),
          ...list(after),
        ],
      },
    ];
  }

  // 2. Launcher 사례: 코어와 락을 나눠 그려 메인 스레드가 18ms 멈춘 이유를 보여 준다.
  register("mq-priority-inversion", {
    title: "CPU 코어와 락은 따로 움직인다",
    width: 600,
    height: 340,
    modes: [
      { id: "legacy", label: "기존 MessageQueue" },
      { id: "deli", label: "DeliQueue" },
    ],
    steps: (mode) => {
      const scene = cpuLockScene({
        budget: true,
        names: {
          main: ["main", "우선순위 높음"],
          cam1: ["camera 1", "우선순위 중간"],
          cam2: ["camera 2", "우선순위 중간"],
          bg: ["background", "우선순위 낮음"],
        },
      });

      if (mode === "deli") {
        const none = ["쥔 것 없음", "muted"];
        return [
          {
            caption: "`DeliQueue` 에서는 `background` 가 `CAS` 한 번으로 메시지를 넣는다. 쥐고 있는 락이 없다.",
            items: scene({ cores: ["bg", "main"], cas: "bg", lockFree: true, notes: { bg: ["CAS 로 삽입", "ok"] } }),
          },
          {
            caption: "카메라 스레드 둘이 코어를 기다리는 상황은 똑같다.",
            items: scene({ cores: ["bg", "main"], queue: ["cam1", "cam2"], lockFree: true }),
          },
          {
            caption: "`background` 가 코어에서 내려가는 것도 똑같다. 다만 손에 쥔 것이 없다.",
            items: scene({ cores: ["cam1", "main"], queue: ["cam2", "bg"], lockFree: true, notes: { bg: none }, fx: { bg: "shake" } }),
          },
          {
            caption:
              "메인 스레드는 자기만 쓰는 `Min Heap` 에서 바로 다음 메시지를 꺼낸다. 기다릴 락이 없으니 코어 2 에서 그대로 프레임을 마친다.",
            items: scene({
              cores: ["cam1", "main"],
              queue: ["cam2", "bg"],
              lockFree: true,
              tones: { main: "ok" },
              notes: { bg: none, main: ["바로 진행", "ok"] },
              fx: { main: "pop" },
              wait: { ms: 0, label: "0ms, 기다림 없음" },
            }),
          },
        ];
      }

      const held = ["락 쥔 채 대기", "warn"];
      return [
        {
          caption:
            "그림에서는 코어를 두 개로 줄였다. `background` 가 코어 1 에서 `MessageQueue` 락을 잡았고, 메인 스레드는 코어 2 에서 화면 작업을 하고 있다.",
          items: scene({ cores: ["bg", "main"], key: "bg", notes: { bg: ["락 획득", "warn"] } }),
        },
        {
          caption: "사진을 찍은 직후라 카메라 스레드 둘이 실행을 기다린다. 이들에게 필요한 건 락이 아니라 코어 자리다.",
          items: scene({ cores: ["bg", "main"], queue: ["cam1", "cam2"], key: "bg", notes: { bg: ["락 획득", "warn"] } }),
        },
        {
          caption:
            "빈 코어가 없자 스케줄러는 우선순위가 가장 낮은 `background` 를 내리고 카메라 스레드를 앉힌다. 락은 `background` 가 쥔 채로 내려온다.",
          items: scene({ cores: ["cam1", "main"], queue: ["cam2", "bg"], key: "bg", notes: { bg: held }, fx: { bg: "shake" } }),
        },
        {
          caption: "메인 스레드가 다음 메시지를 꺼내려고 락을 요청한다. 코어에 앉아 있어도 락이 없으면 더 진행할 수 없다.",
          items: scene({
            cores: ["cam1", "main"],
            queue: ["cam2", "bg"],
            key: "bg",
            request: "main",
            tones: { main: "bad" },
            notes: { bg: held },
            fx: { main: "shake" },
          }),
        },
        {
          caption:
            "락을 못 얻은 메인 스레드는 잠들고, 비운 코어 2 는 카메라 스레드가 가져간다. 스케줄러는 메인이 `background` 를 기다린다는 걸 모르니 `background` 는 계속 뒤로 밀린다.",
          items: scene({
            cores: ["cam1", "cam2"],
            queue: ["bg"],
            sleeping: "main",
            key: "bg",
            request: "main",
            notes: { bg: held, main: ["잠듦", "bad"] },
            wait: { ms: 8 },
          }),
        },
        {
          caption:
            "카메라 일이 끝나 코어가 비어서야 `background` 가 다시 앉아 남은 일을 마치고 락을 푼다. 메인 스레드는 이미 18ms 를 기다렸다.",
          items: scene({
            cores: ["bg", null],
            sleeping: "main",
            key: "home",
            notes: { bg: ["락 해제", "ok"], main: ["잠듦", "bad"] },
            fx: { key: "pop" },
            wait: { ms: 18 },
          }),
        },
        {
          caption: "그제야 메인 스레드가 깨어나 락을 받는다. 16.6ms 마감이 지나 이 프레임은 제때 그려지지 못한다(Jank).",
          items: scene({
            cores: ["bg", "main"],
            key: "main",
            tones: { main: "warn" },
            notes: { main: ["이제 진행", "warn"] },
            wait: { ms: 18, label: "18ms, 마감 초과" },
          }),
        },
      ];
    },
  });

  // 3. DeliQueue 전체 흐름: 등록은 Treiber Stack, 실행 순서는 Min Heap.
  register("deliqueue-overview", {
    title: "삽입은 Treiber Stack, 실행 순서는 Min Heap",
    width: 600,
    height: 320,
    steps: () => {
      const WX = 70;
      const WY = [110, 170, 230];
      const SX = 280;
      const SY = [136, 188, 240];
      const HEAP = [
        [475, 120],
        [418, 186],
        [532, 186],
      ];
      const RUN = [475, 266];
      const WHEN = { A: 3000, B: 1000, C: 2000 };
      const PUSH = ["A", "B", "C"];

      const chip = (key, id, x, y, o = {}) => node(key, x, y, { w: 88, h: 38, label: id, sub: `${WHEN[id]}ms`, ...o });

      const frame = (workerTone, workerFx) => [
        rect("zone-p", 10, 28, 336, 282, { cls: "zone", r: 12 }),
        rect("zone-c", 356, 28, 234, 282, { cls: "zone", tone: "accent", r: 12 }),
        text("zone-p-t", 26, 46, "Producer : 모든 스레드", { anchor: "start", size: "sm", tone: "muted", bold: true, sans: true }),
        text("zone-c-t", 372, 46, "Consumer : Looper 단독", { anchor: "start", size: "sm", tone: "accent", bold: true, sans: true }),
        ...WY.map((y, i) => node(`w${i}`, WX, y, { w: 96, h: 34, label: `Worker ${i + 1}`, tone: workerTone, fx: workerFx })),
        text("stack-t", SX, 70, "Treiber Stack", { size: "sm", bold: true, tone: "muted" }),
        text("heap-t", HEAP[0][0], 70, "Min Heap", { size: "sm", bold: true, tone: "accent" }),
        rect("run-slot", RUN[0] - 60, RUN[1] - 22, 120, 44, { cls: "slot", r: 10 }),
        text("run-t", RUN[0], RUN[1] + 34, "실행", { size: "sm", tone: "muted", sans: true, bold: true }),
      ];

      // Stack top first: C, B, A.
      const stack = (ids, o = {}) => {
        const out = [
          node("head", SX, 98, { w: 52, h: 22, label: "head", tone: "solid", shape: "pill" }),
          edge("head-e", "head", ids[0], { tone: "accent" }),
        ];
        ids.forEach((id, i) => {
          out.push(chip(id, id, SX, SY[i], { tone: o.tone || "", delay: o.delay ? o.delay(id) : 0 }));
          if (i) out.push(edge(`nx-${ids[i - 1]}`, ids[i - 1], id));
        });
        return out;
      };

      const heap = (ids, o = {}) => {
        const out = ids.map((id, i) =>
          chip(`h${id}`, id, HEAP[i][0], HEAP[i][1], {
            tone: i === 0 ? "accent" : "",
            delay: o.delay ? o.delay(id) : 0,
            enter: { x: SX, y: SY[["C", "B", "A"].indexOf(id)], opacity: 0.5 },
          })
        );
        ids.slice(1).forEach((id, i) => out.push(edge(`he-${i + 1}`, `h${ids[0]}`, `h${id}`, { arrow: false })));
        return out;
      };

      return [
        {
          caption: "세 워커 스레드가 거의 동시에 `postDelayed()` 를 부른다. 실행 예정 시각(`when`)은 제각각이다.",
          items: [
            ...frame(),
            ...PUSH.map((id, i) => chip(id, id, 176, WY[i], { tone: "accent", enter: { x: 120, opacity: 0 } })),
          ],
        },
        {
          caption:
            "각 스레드는 `CAS` 로 스택 꼭대기(`head`)에 메시지를 꽂고 바로 돌아간다. 누구도 다른 스레드가 끝나기를 기다리지 않는다.",
          items: [...frame("ok", "pop"), ...stack(["C", "B", "A"], { delay: (id) => PUSH.indexOf(id) * 140 })],
        },
        {
          caption:
            "`Looper` 가 깨어나 스택에 새로 쌓인 메시지를 훑어 자기만 쓰는 `Min Heap` 에 넣는다. 힙의 루트에는 `when` 값이 가장 작은 `B` 가 놓인다.",
          items: [
            ...frame(),
            ...stack(["C", "B", "A"], { tone: "muted" }),
            ...heap(["B", "C", "A"], { delay: (id) => ["C", "B", "A"].indexOf(id) * 160 }),
          ],
        },
        {
          caption: "루트의 `B` 를 꺼내 실행한다. 다음 실행 차례인 `C` 가 루트로 올라간다.",
          items: [
            ...frame(),
            chip("B", "B", SX - 40, SY[1], { tone: "muted", opacity: 0 }),
            ...stack(["C", "A"], { tone: "muted" }),
            ...heap(["C", "A"]),
            chip("hB", "B", RUN[0], RUN[1], { tone: "ok", fx: "pop" }),
          ],
        },
      ];
    },
  });

  // 4. Treiber Stack push 경합: CAS 재시도와, 동기화 없이 덮어쓸 때의 유실.
  register("treiber-cas", {
    title: "두 스레드가 동시에 push() 할 때",
    width: 600,
    height: 260,
    modes: [
      { id: "cas", label: "CAS 로 push" },
      { id: "plain", label: "동기화 없이 push" },
    ],
    steps: (mode) => {
      const TY = 44;
      const NY = 124;
      const LY = 212;
      const slot = (i) => [160 + i * 100, LY];
      const pending = { n1: [150, NY], n2: [450, NY] };
      const LABEL = { n1: "node1", n2: "node2", A: "A", B: "B" };

      const build = ({ pos, next, head, t1, t2, tones = {}, fx = {}, extra = [] }) => {
        const out = [
          node("t1", 150, TY, { w: 196, h: 48, label: "Thread 1", sub: t1[0], tone: t1[1], fx: t1[2] }),
          node("t2", 450, TY, { w: 196, h: 48, label: "Thread 2", sub: t2[0], tone: t2[1], fx: t2[2] }),
          node("head", 56, LY, { w: 56, h: 26, label: "head", tone: "solid", shape: "pill" }),
          edge("head-e", "head", head, { tone: "accent" }),
        ];
        for (const [key, [x, y]] of Object.entries(pos)) {
          const fresh = key.startsWith("n") && y !== LY;
          out.push(
            node(key, x, y, {
              w: 76,
              h: 34,
              label: LABEL[key],
              tone: tones[key] ?? (fresh ? "accent" : ""),
              fx: fx[key],
              opacity: tones[key] === "ghost" ? 0.75 : 1,
            })
          );
        }
        for (const [key, target] of Object.entries(next)) {
          const fresh = pos[key][1] !== LY;
          const edgeTone = tones[key] === "bad" || tones[key] === "ghost" ? "bad" : fresh ? "accent" : "";
          out.push(edge(`nx-${key}`, key, target, { dashed: fresh, tone: edgeTone }));
        }
        return [...out, ...extra];
      };

      if (mode === "plain") {
        return [
          {
            caption:
              "동기화 없는 `push()` 를 두 스레드가 동시에 부른다. 둘 다 `head` 를 `B` 로 읽고, 새 노드의 `next` 를 `B` 에 건다.",
            items: build({
              pos: { ...pending, B: slot(0), A: slot(1) },
              next: { n1: "B", n2: "B", B: "A" },
              head: "B",
              t1: ["next = head (B)", "accent"],
              t2: ["next = head (B)", "accent"],
            }),
          },
          {
            caption: "`Thread 1` 이 `head = node1` 을 쓴다. 여기까지는 문제없다.",
            items: build({
              pos: { n1: slot(0), n2: pending.n2, B: slot(1), A: slot(2) },
              next: { n1: "B", n2: "B", B: "A" },
              head: "n1",
              t1: ["head = node1", "ok", "pop"],
              t2: ["next = head (B)", "accent"],
            }),
          },
          {
            caption:
              "곧이어 `Thread 2` 가 `head = node2` 로 덮어쓴다. `node2.next` 는 여전히 `B` 라서 `node1` 은 사슬 밖으로 밀려난다.",
            items: build({
              pos: { n2: slot(0), n1: [260, NY], B: slot(1), A: slot(2) },
              next: { n1: "B", n2: "B", B: "A" },
              head: "n2",
              t1: ["head = node1", "ok"],
              t2: ["head = node2", "warn", "pop"],
              tones: { n1: "warn" },
            }),
          },
          {
            caption:
              "이제 `node1` 을 가리키는 참조가 하나도 없다. `Thread 1` 이 넣은 메시지가 그대로 사라진다. `synchronized` 로 막거나, `CAS` 로 덮어쓰기 직전에 확인해야 하는 이유다.",
            items: build({
              pos: { n2: slot(0), n1: [260, NY], B: slot(1), A: slot(2) },
              next: { n1: "B", n2: "B", B: "A" },
              head: "n2",
              t1: ["node1 유실", "bad", "shake"],
              t2: ["head = node2", "muted"],
              tones: { n1: "ghost" },
              extra: [text("lost", 322, NY, "참조 없음", { anchor: "start", size: "sm", tone: "bad", sans: true, bold: true })],
            }),
          },
        ];
      }

      return [
        {
          caption:
            "두 스레드가 거의 동시에 `head` 를 읽는다. 둘 다 `oldHead = B` 이고, 각자 새 노드의 `next` 를 `B` 에 걸어 둔다.",
          items: build({
            pos: { ...pending, B: slot(0), A: slot(1) },
            next: { n1: "B", n2: "B", B: "A" },
            head: "B",
            t1: ["oldHead = B", "accent"],
            t2: ["oldHead = B", "accent"],
          }),
        },
        {
          caption: "`Thread 1` 의 `compareAndSet(B, node1)` 이 먼저 성공한다. `head` 는 이제 `node1` 을 가리킨다.",
          items: build({
            pos: { n1: slot(0), n2: pending.n2, B: slot(1), A: slot(2) },
            next: { n1: "B", n2: "B", B: "A" },
            head: "n1",
            t1: ["CAS(B, node1) 성공", "ok", "pop"],
            t2: ["oldHead = B", "accent"],
          }),
        },
        {
          caption:
            "`Thread 2` 의 `compareAndSet(B, node2)` 는 실패한다. 지금 `head` 가 `B` 가 아니기 때문이다. 실패한 `CAS` 는 아무것도 바꾸지 않는다.",
          items: build({
            pos: { n1: slot(0), n2: pending.n2, B: slot(1), A: slot(2) },
            next: { n1: "B", n2: "B", B: "A" },
            head: "n1",
            t1: ["CAS(B, node1) 성공", "ok"],
            t2: ["CAS(B, node2) 실패", "bad", "shake"],
            tones: { n2: "bad" },
            fx: { n2: "shake" },
          }),
        },
        {
          caption:
            "`Thread 2` 는 누구의 락도 기다리지 않는다. 바로 `head` 를 다시 읽어 `oldHead = node1` 로 고치고, `node2.next` 도 `node1` 에 다시 건다.",
          items: build({
            pos: { n1: slot(0), n2: pending.n2, B: slot(1), A: slot(2) },
            next: { n1: "B", n2: "n1", B: "A" },
            head: "n1",
            t1: ["CAS(B, node1) 성공", "ok"],
            t2: ["oldHead = node1", "accent"],
          }),
        },
        {
          caption:
            "다시 시도한 `compareAndSet(node1, node2)` 가 성공한다. 두 노드가 모두 스택에 남았고, 어느 스레드도 멈춰 서지 않았다.",
          items: build({
            pos: { n2: slot(0), n1: slot(1), B: slot(2), A: slot(3) },
            next: { n2: "n1", n1: "B", B: "A" },
            head: "n2",
            t1: ["CAS(B, node1) 성공", "muted"],
            t2: ["CAS(node1, node2) 성공", "ok", "pop"],
          }),
        },
      ];
    },
  });

  // 5. Min Heap 직접 조작: Sift Up, Sift Down 을 트리와 배열로 함께 본다.
  register("min-heap", {
    title: "Min Heap 에 넣고 꺼내 보기",
    width: 600,
    height: 316,
    duration: 680,
    interval: 1200,
    setup(ctx) {
      const CAP = 15;
      const LEVEL_Y = [36, 94, 152, 210];
      const ARRAY_Y = 262;
      const OUT = [552, 36];
      const INITIAL = [10, 30, 20, 80, 40, 50, 25];
      const INTRO =
        "부모는 항상 자식보다 작거나 같다. 아래 버튼으로 메시지를 넣고 꺼내며 `Sift Up` 과 `Sift Down` 이 자리를 찾는 과정을 확인해 보자.";
      let heap = [];
      let seq = 0;

      const treePos = (i) => {
        const depth = Math.floor(Math.log2(i + 1));
        const order = i - (2 ** depth - 1);
        const span = 560 / 2 ** depth;
        return [20 + span * (order + 0.5), LEVEL_Y[depth]];
      };
      const cellX = (i) => 34 + i * 38;

      const draw = (arr, { mark = {}, out = null } = {}) => {
        const items = [];
        for (let i = 0; i < CAP; i++) {
          items.push(rect(`slot${i}`, cellX(i) - 17, ARRAY_Y - 15, 34, 30, { cls: "slot", r: 6 }));
          items.push(text(`idx${i}`, cellX(i), ARRAY_Y + 27, String(i), { size: "sm", tone: "muted" }));
        }
        for (let i = 1; i < arr.length; i++) {
          const [x1, y1] = treePos((i - 1) >> 1);
          const [x2, y2] = treePos(i);
          items.push(line(`tl${i}`, x1, y1, x2, y2));
        }
        arr.forEach((m, i) => {
          const nodeTone = mark[i] ?? (i === 0 ? "accent" : "");
          const [x, y] = treePos(i);
          items.push(node(`n${m.id}`, x, y, { w: 44, h: 30, label: String(m.v), tone: nodeTone, enter: { y: y - 24, opacity: 0 } }));
          items.push(
            node(`c${m.id}`, cellX(i), ARRAY_Y, { w: 34, h: 30, label: String(m.v), tone: nodeTone, enter: { y: ARRAY_Y - 24, opacity: 0 } })
          );
        });
        // The root moves during Sift Up/Down, so the label shows only while it stays put.
        if (arr.length && (mark[0] === undefined || mark[0] === "ok")) {
          items.push(text("root-note", 330, LEVEL_Y[0], "다음 실행", { anchor: "start", size: "sm", tone: "accent", sans: true, bold: true }));
        }
        if (out) {
          items.push(node(`n${out.id}`, OUT[0], OUT[1], { w: 44, h: 30, label: String(out.v), tone: "ok" }));
          items.push(text("out-t", OUT[0], OUT[1] + 26, "실행", { size: "sm", tone: "ok", sans: true, bold: true }));
        }
        return items;
      };

      const status = (arr) => `${arr.length} / ${CAP}`;

      const insert = () => {
        const used = new Set(heap.map((m) => m.v));
        const pool = [];
        for (let v = 5; v <= 95; v += 5) if (!used.has(v)) pool.push(v);
        const v = pool[Math.floor(Math.random() * pool.length)];
        const arr = heap.slice();
        arr.push({ id: ++seq, v });

        let i = arr.length - 1;
        let compares = 0;
        const frames = [
          {
            items: draw(arr, { mark: { [i]: "warn" } }),
            caption: `새 메시지 \`${v}\` 를 배열 끝 \`[${i}]\` 에 붙인다. 트리에서는 마지막 줄의 다음 빈자리다.`,
            status: status(arr),
          },
        ];

        let ending = "루트까지 올라왔다. 이제 가장 먼저 실행할 메시지다.";
        while (i > 0) {
          const p = (i - 1) >> 1;
          const parent = arr[p].v;
          compares++;
          frames.push({
            items: draw(arr, { mark: { [i]: "warn", [p]: "accent" } }),
            caption: `부모 \`[${p}] = ${parent}\` 와 비교한다.`,
          });
          if (parent <= v) {
            ending = `\`${v} >= ${parent}\` 이므로 멈춘다.`;
            break;
          }
          [arr[p], arr[i]] = [arr[i], arr[p]];
          frames.push({
            items: draw(arr, { mark: { [p]: "warn" } }),
            caption: `\`${v} < ${parent}\` 이므로 부모와 자리를 바꾼다(\`Sift Up\`).`,
          });
          i = p;
        }
        frames.push({
          items: draw(arr, { mark: { [i]: "ok" } }),
          caption: `${ending} 비교 ${compares}번으로 삽입이 끝났다.`,
        });
        heap = arr;
        ctx.run(frames);
      };

      const pop = () => {
        const arr = heap.slice();
        const top = arr[0];
        const frames = [
          {
            items: draw(arr, { mark: { 0: "ok" } }),
            caption: `현재 가장 작은 \`when\` 값은 \`${top.v}\` 다. 이 메시지를 루트에서 꺼내 실행한다.`,
          },
        ];
        const last = arr.pop();

        if (!arr.length) {
          frames.push({ items: draw(arr, { out: top }), caption: `\`${top.v}\` 를 꺼냈다. 힙이 비었다.`, status: status(arr) });
          heap = arr;
          ctx.run(frames);
          return;
        }

        arr[0] = last;
        frames.push({
          items: draw(arr, { out: top, mark: { 0: "warn" } }),
          caption: `빈 루트 자리에 맨 끝 \`${last.v}\` 를 옮긴다.`,
          status: status(arr),
        });

        let i = 0;
        let compares = 0;
        let ending = "자식이 없으니 멈춘다.";
        for (;;) {
          const l = 2 * i + 1;
          const r = l + 1;
          if (l >= arr.length) break;
          const c = r < arr.length && arr[r].v < arr[l].v ? r : l;
          const mark = { [i]: "warn", [l]: "accent" };
          if (r < arr.length) mark[r] = "accent";
          compares += r < arr.length ? 2 : 1;
          frames.push({
            items: draw(arr, { out: top, mark }),
            caption:
              r < arr.length
                ? `자식 \`${arr[l].v}\`, \`${arr[r].v}\` 중 더 작은 \`${arr[c].v}\` 와 비교한다.`
                : `하나뿐인 자식 \`${arr[l].v}\` 와 비교한다.`,
          });
          const self = arr[i].v;
          const child = arr[c].v;
          if (self <= child) {
            ending = `\`${self} <= ${child}\` 이므로 멈춘다.`;
            break;
          }
          [arr[i], arr[c]] = [arr[c], arr[i]];
          frames.push({
            items: draw(arr, { out: top, mark: { [c]: "warn" } }),
            caption: `\`${self} > ${child}\` 이므로 자리를 바꾼다(\`Sift Down\`).`,
          });
          i = c;
        }
        frames.push({
          items: draw(arr, { out: top, mark: { [i]: "ok" } }),
          caption: `${ending} 비교 ${compares}번 만에 새 루트 \`${arr[0].v}\` 가 정해졌다.`,
        });
        heap = arr;
        ctx.run(frames);
      };

      const reset = () => {
        heap = INITIAL.map((v) => ({ id: ++seq, v }));
        ctx.apply(draw(heap));
        ctx.caption(INTRO);
        ctx.status(status(heap));
        ctx.refresh();
      };

      ctx.action("메시지 넣기", "plus", insert, () => heap.length < CAP);
      ctx.action("다음 메시지 꺼내기", "pop", pop, () => heap.length > 0);
      ctx.action("처음 상태로", "replay", reset);
      reset();
    },
  });

  // 6. Looper 가 스택을 지난번에 확인한 노드까지 훑어 힙으로 옮기고, prev 링크를 채운다.
  register("deliqueue-collect", {
    title: "Looper 가 스택을 훑어 힙으로 옮기는 과정",
    width: 600,
    height: 330,
    steps: () => {
      const SX = 120;
      const Y = [88, 154, 220, 286];
      const HP = [
        [462, 96],
        [400, 162],
        [524, 162],
        [370, 228],
      ];
      const EXEC = [462, 290];
      const WHEN = { A: 3000, B: 1000, C: 2000, X: 5000 };
      const ORIGIN = ["C", "B", "A", "X"];

      const chip = (key, id, x, y, o = {}) => node(key, x, y, { w: 86, h: 38, label: id, sub: `${WHEN[id]}ms`, ...o });

      const build = ({ stack, backlinks = 0, last, looper, heap, tones = {}, exec, extra = [] }) => {
        const out = [
          node("head", SX, 46, { w: 56, h: 24, label: "head", tone: "solid", shape: "pill" }),
          edge("head-e", "head", stack[0], { tone: "accent" }),
          text("heap-t", HP[0][0], 46, "Min Heap", { size: "sm", bold: true, tone: "accent" }),
          rect("exec", EXEC[0] - 62, EXEC[1] - 22, 124, 44, { cls: "slot", r: 10 }),
          text("exec-t", EXEC[0] - 72, EXEC[1], "실행", { anchor: "end", size: "sm", tone: "muted", sans: true, bold: true }),
        ];

        stack.forEach((id, i) => {
          out.push(chip(id, id, SX, Y[i], { tone: tones[id] || "" }));
          if (i === 0) return;
          const above = stack[i - 1];
          const midY = (Y[i - 1] + Y[i]) / 2;
          out.push(edge(`nx-${above}`, above, id, { offset: 14 }));
          if (i === 1) out.push(text("next-label", SX - 22, midY, "next", { anchor: "end", size: "sm" }));
          if (i <= backlinks) {
            out.push(edge(`pv-${id}`, id, above, { offset: 14, dashed: true, tone: "accent" }));
            if (i === backlinks) out.push(text("prev-label", SX + 22, midY, "prev", { anchor: "start", size: "sm", tone: "accent" }));
          }
        });

        if (last) {
          out.push(node("last", 236, Y[stack.indexOf(last)], { w: 92, h: 24, label: "마지막 확인", tone: "warn", shape: "pill", sans: true }));
          out.push(edge("last-e", "last", last, { tone: "warn" }));
        }
        if (looper) {
          out.push(node("looper", 34, Y[stack.indexOf(looper)], { w: 58, h: 24, label: "Looper", tone: "solid", shape: "pill" }));
          out.push(edge("looper-e", "looper", looper, { tone: "accent" }));
        }

        heap.forEach((id, i) => {
          out.push(
            chip(`h${id}`, id, HP[i][0], HP[i][1], {
              tone: i === 0 ? "accent" : "",
              enter: { x: SX, y: Y[ORIGIN.indexOf(id)], opacity: 0.5 },
            })
          );
          if (i) out.push(edge(`he-${i}`, `h${heap[(i - 1) >> 1]}`, `h${id}`, { arrow: false }));
        });
        if (exec) out.push(chip(`h${exec}`, exec, EXEC[0], EXEC[1], { tone: "ok", fx: "pop" }));
        return [...out, ...extra];
      };

      const stack = ["C", "B", "A", "X"];
      return [
        {
          caption:
            "`postDelayed()` 세 번으로 스택에 `C → B → A` 가 쌓였다. 그 아래 `X` 는 `Looper` 가 지난번에 마지막으로 확인하고 힙으로 옮긴 노드다.",
          items: build({ stack, last: "X", heap: ["X"], tones: { X: "muted" } }),
        },
        {
          caption:
            "`next()` 에서 깨어난 `Looper` 가 `head` 인 `C` 부터 내려간다. `C`(2000ms)는 `X`(5000ms)보다 먼저 실행해야 하므로 힙에 넣으면 루트로 올라간다.",
          items: build({ stack, last: "X", looper: "C", heap: ["C", "X"], tones: { C: "accent", X: "muted" } }),
        },
        {
          caption: "`Looper` 가 실선 `C.next` 를 따라 `B` 로 내려간다. 아직 `B` 에서 `C` 로 돌아가는 링크는 없다.",
          items: build({ stack, last: "X", looper: "B", heap: ["C", "X"], tones: { B: "accent" } }),
        },
        {
          caption: "`B.prev = C` 를 기록하면 위로 향하는 점선이 생긴다. 이제 `C` 와 `B` 사이를 양방향으로 따라갈 수 있다.",
          items: build({ stack, backlinks: 1, last: "X", looper: "B", heap: ["C", "X"], tones: { B: "accent", C: "accent" } }),
        },
        {
          caption: "`B` 를 힙에 넣는다. `when` 값이 1000ms로 가장 작아서 루트로 올라간다.",
          items: build({ stack, backlinks: 1, last: "X", looper: "B", heap: ["B", "X", "C"], tones: { B: "accent" } }),
        },
        {
          caption: "`A` 를 힙에 넣고 `A.prev = B` 를 채운다. `A`(3000ms)는 부모인 `X`(5000ms)보다 먼저 실행해야 하므로 둘이 자리를 바꾼다.",
          items: build({
            stack,
            backlinks: 2,
            last: "X",
            looper: "A",
            heap: ["B", "A", "C", "X"],
            tones: { A: "accent", B: "muted", C: "muted", X: "muted" },
          }),
        },
        {
          caption:
            "`A.next` 를 따라 지난번에 확인한 `X` 에 닿으면 `X.prev = A` 를 채우고 멈춘다. 이제 네 노드가 이중 연결 리스트로 이어졌다. 다음 수집은 `C` 에서 멈춘다.",
          items: build({
            stack,
            backlinks: 3,
            last: "C",
            looper: "X",
            heap: ["B", "A", "C", "X"],
            tones: { A: "accent", X: "accent" },
          }),
        },
        {
          caption: "힙의 루트 `B` 를 꺼낸다. 스택에서 `B.prev` 를 따라가면 `C`, `B.next` 를 따라가면 `A` 다.",
          items: build({ stack, backlinks: 3, last: "C", heap: ["C", "A", "X"], exec: "B", tones: { B: "warn" } }),
        },
        {
          caption: "`C.next = A`, `A.prev = C` 로 두 이웃을 직접 잇는다. 스택을 다시 훑지 않고 `B` 를 떼어 냈다(`O(1)`).",
          items: build({
            stack: ["C", "A", "X"],
            backlinks: 2,
            last: "C",
            heap: ["C", "A", "X"],
            exec: "B",
            tones: { A: "accent", C: "accent", X: "muted" },
            extra: [chip("B", "B", SX - 60, Y[1], { tone: "muted", opacity: 0 })],
          }),
        },
      ];
    },
  });

  register("tombstone-removal", {
    title: "메시지 취소부터 Looper 의 물리 제거까지",
    width: 600,
    height: 300,
    steps: () => {
      const build = ({ removed = false, owner, unlinked = false, heapRemoved = false } = {}) => {
        const items = [
          text("stack-title", 28, 32, "Treiber Stack", { anchor: "start", bold: true }),
          node("head", 50, 83, { w: 62, h: 26, label: "head", shape: "pill", tone: "solid" }),
          edge("head-e", "head", "A"),
          node("A", 154, 83, { w: 68, h: 40, label: "A" }),
          node("C", unlinked ? 316 : 488, 83, { w: 68, h: 40, label: "C" }),
          rect("free-zone", 24, 145, 236, 70, { cls: "zone", r: 10 }),
          text("free-title", 42, 168, "freelist", { anchor: "start", size: "sm", bold: true }),
          node("owner", 94, 250, { w: 136, h: 30, label: owner === "looper" || unlinked ? "Looper" : "취소 스레드", shape: "pill", tone: "solid" }),
          text("heap-title", 415, 147, "Min Heap", { bold: true, tone: "accent" }),
          node("heap-A", 415, 190, { w: 68, h: 40, label: "A", sub: "10ms" }),
          node("heap-C", heapRemoved ? 345 : 485, 258, { w: 68, h: 40, label: "C", sub: "20ms" }),
          edge("heap-ac", "heap-A", "heap-C", { arrow: false }),
        ];
        if (!unlinked) {
          items.push(node("B", 316, 83, { w: 134, h: 46, label: "B", sub: `removed = ${removed}`, tone: removed ? "warn" : "accent" }));
        }
        const stack = unlinked ? ["A", "C"] : ["A", "B", "C"];
        for (let i = 1; i < stack.length; i++) {
          const left = stack[i - 1];
          const right = stack[i];
          items.push(edge(`next-${left}`, left, right, { offset: 8 }));
          items.push(edge(`prev-${right}`, right, left, { offset: 8, dashed: true, tone: "accent" }));
        }
        if (!heapRemoved) {
          items.push(node("heap-B", 345, 258, { w: 68, h: 40, label: "B", sub: "30ms", tone: removed ? "warn" : "accent" }));
          items.push(edge("heap-ab", "heap-A", "heap-B", { arrow: false }));
        }
        if (owner) {
          items.push(node("pending-B", owner === "freelist" ? 142 : 217, owner === "freelist" ? 193 : 250, {
            w: 48, h: 24, label: "B", tone: "warn", enter: { x: 316, y: 83, opacity: 0 },
          }));
        }
        if (owner === "looper") items.push(edge("owner-e", "owner", "pending-B", { tone: "accent" }));
        return items;
      };

      return [
        {
          caption: "취소할 메시지는 `B` 다. 스택에서 `A` 와 `C` 사이에 있고, 힙에는 실행 시각 30ms로 들어 있다.",
          items: build(),
        },
        {
          caption: "취소 스레드의 `CAS` 가 성공해 `B.removed` 가 `false` 에서 `true` 로 바뀐다. 이제 `B` 는 실행 대상에서 빠진다.",
          items: build({ removed: true }),
        },
        {
          caption: "취소 스레드가 `B` 를 `freelist` 에 넣고 돌아간다. 스택의 링크와 힙의 자리는 그대로다. 여기까지가 논리 제거다.",
          items: build({ removed: true, owner: "freelist" }),
        },
        {
          caption: "나중에 깨어난 `Looper` 가 `freelist` 에서 `B` 를 꺼낸다. `B.prev` 는 `A`, `B.next` 는 `C` 를 가리킨다.",
          items: build({ removed: true, owner: "looper" }),
        },
        {
          caption: "`Looper` 가 `A.next = C`, `C.prev = A` 로 두 이웃을 다시 잇는다. `B` 는 스택에서 빠졌고 힙에는 아직 남아 있다.",
          items: build({ removed: true, owner: "looper", unlinked: true }),
        },
        {
          caption: "마지막으로 힙에서도 `B` 를 지우고 맨 끝의 `C` 를 빈자리로 옮긴다. 물리 제거가 끝났다.",
          items: build({ unlinked: true, heapRemoved: true }),
        },
      ];
    },
  });

  // 7. Tombstone: 취소와 실행이 같은 removed 플래그에 CAS 를 시도한다.
  register("tombstone-race", {
    title: "취소와 실행이 같은 플래그를 두고 부딪히면",
    width: 600,
    height: 270,
    modes: [
      { id: "cancel", label: "취소가 먼저" },
      { id: "run", label: "실행이 먼저" },
    ],
    steps: (mode) => {
      const MY = 96;
      const RESULT_Y = 148;

      const result = (key, x, ok, fx) =>
        node(key, x, RESULT_Y, { w: 58, h: 24, shape: "pill", label: ok ? "성공" : "실패", tone: ok ? "ok" : "bad", sans: true, fx });

      const build = ({ removed = false, msg = {}, worker = {}, looper = {}, edges = true, extra = [] }) => {
        const out = [
          rect("free", 40, 196, 220, 58, { cls: "zone", r: 10 }),
          text("free-t", 54, 212, "freelist", { anchor: "start", size: "sm", tone: "muted", bold: true }),
          rect("done", 340, 196, 220, 58, { cls: "zone", r: 10 }),
          text("done-t", 354, 212, "실행됨", { anchor: "start", size: "sm", tone: "muted", bold: true, sans: true }),
          node("worker", 96, MY, { w: 150, h: 50, label: "Worker", sub: "removeCallbacks()", tone: worker.tone, fx: worker.fx }),
          node("looper", 504, MY, { w: 150, h: 50, label: "Looper", sub: "execute()", tone: looper.tone, fx: looper.fx }),
          node("msg", 300, MY + (msg.dy || 0), {
            w: 168,
            h: 56,
            label: "Message M",
            sub: `removed = ${removed}`,
            tone: msg.tone,
            fx: msg.fx,
            opacity: msg.opacity ?? 1,
          }),
        ];
        if (edges) {
          out.push(edge("w-e", "worker", "msg", { dashed: !worker.result, tone: worker.result || "accent" }));
          out.push(edge("l-e", "looper", "msg", { dashed: !looper.result, tone: looper.result || "accent" }));
        }
        if (worker.result) out.push(result("w-r", 96, worker.result === "ok", worker.fx));
        if (looper.result) out.push(result("l-r", 504, looper.result === "ok", looper.fx));
        return [...out, ...extra];
      };

      const opening = {
        caption:
          "메시지 `M` 의 `removed` 는 `false` 다. `Worker` 는 `removeCallbacks()` 로 취소를, `Looper` 는 실행을 거의 동시에 시도한다.",
        items: build({}),
      };

      if (mode === "run") {
        return [
          opening,
          {
            caption:
              "이번에는 `Looper` 의 `removed.compareAndSet(false, true)` 가 먼저 성공한다. 이 메시지를 처리할 권리는 `Looper` 가 가져간다.",
            items: build({ removed: true, msg: { tone: "accent", fx: "pop" }, looper: { tone: "ok", result: "ok", fx: "pop" } }),
          },
          {
            caption:
              "`Worker` 의 `compareAndSet(false, true)` 는 실패한다. 이미 실행에 들어간 작업이므로 손대지 않고 돌아간다.",
            items: build({
              removed: true,
              msg: { tone: "accent" },
              looper: { tone: "ok", result: "ok" },
              worker: { tone: "bad", result: "bad", fx: "shake" },
            }),
          },
          {
            caption:
              "`Looper` 는 `M` 을 큐에서 빼고 `task.run()` 을 호출한다. 두 스레드가 동시에 부딪혀도 실행과 취소 중 정확히 한쪽만 일어난다.",
            items: build({
              removed: true,
              msg: { tone: "accent", opacity: 0 },
              looper: { tone: "ok" },
              edges: false,
              extra: [
                node("done-m", 384, 232, { w: 44, h: 26, label: "M", tone: "ok", enter: { x: 300, y: MY, opacity: 0.4 } }),
                text("done-run", 416, 232, "task.run()", { anchor: "start", size: "sm", tone: "ok", bold: true }),
              ],
            }),
          },
        ];
      }

      return [
        opening,
        {
          caption:
            "`Worker` 의 `removed.compareAndSet(false, true)` 가 먼저 성공한다. `M` 을 큐에서 빼지 않고 `removed` 표시만 남긴다.",
          items: build({ removed: true, msg: { tone: "warn", fx: "pop" }, worker: { tone: "ok", result: "ok", fx: "pop" } }),
        },
        {
          caption: "한발 늦은 `Looper` 의 `compareAndSet(false, true)` 는 실패한다. 값이 이미 `true` 이므로 실행을 건너뛴다.",
          items: build({
            removed: true,
            msg: { tone: "warn" },
            worker: { tone: "ok", result: "ok" },
            looper: { tone: "bad", result: "bad", fx: "shake" },
          }),
        },
        {
          caption:
            "`Worker` 는 `M` 을 `freelist` 에 넣고 돌아간다. `M` 은 아직 스택과 힙에 묘비처럼 남아 있다(논리 제거).",
          items: build({
            removed: true,
            msg: { tone: "warn" },
            edges: false,
            extra: [
              text("tomb", 300, MY - 42, "Tombstone", { size: "sm", tone: "warn", bold: true }),
              node("free-m", 150, 232, { w: 44, h: 26, label: "M", tone: "warn", enter: { x: 300, y: MY, opacity: 0.4 } }),
            ],
          }),
        },
        {
          caption:
            "다음에 깨어난 `Looper` 가 `freelist` 를 비우면서 `M` 을 스택과 힙에서 실제로 떼어 낸다(물리 제거).",
          items: build({
            removed: true,
            msg: { tone: "warn", opacity: 0, dy: 18 },
            looper: { tone: "accent", fx: "pop" },
            edges: false,
            extra: [node("free-m", 150, 232, { w: 44, h: 26, label: "M", tone: "warn", opacity: 0 })],
          }),
        },
      ];
    },
  });

  // 8. Benign Data Race: 떼어 낸 노드의 next 를 남겨 둬서 읽기 스레드가 다시 합류한다.
  register("benign-race", {
    title: "끊긴 노드를 지나 다시 합류하는 읽기 스레드",
    width: 600,
    height: 260,
    steps: () => {
      const RY = 124;
      const DY = 214;
      const X = { A: 150, B: 260, C: 370, D: 480 };

      const build = ({ reader, cut = false, highlight = false, settled = false, readerTone = "accent", looper = false }) => {
        const out = [node("head", 52, RY, { w: 56, h: 26, label: "head", tone: "solid", shape: "pill" }), edge("head-e", "head", "A", { tone: "accent" })];
        for (const id of ["A", "B", "C", "D"]) {
          const off = cut && (id === "B" || id === "C");
          out.push(
            node(id, X[id], off ? DY : RY, {
              w: 64,
              h: 40,
              label: id,
              tone: off ? "ghost" : "",
              opacity: off && settled ? 0.5 : 1,
            })
          );
        }
        out.push(edge("nx-A", "A", cut ? "D" : "B", { tone: cut ? "warn" : "" }));
        const pathTone = highlight ? "accent" : "";
        out.push(edge("nx-B", "B", "C", { tone: pathTone, dashed: cut && !highlight }));
        out.push(edge("nx-C", "C", "D", { tone: pathTone, dashed: cut && !highlight }));

        const off = cut && (reader === "B" || reader === "C");
        out.push(node("reader", X[reader], off ? DY - 56 : RY - 56, { w: 88, h: 26, label: "읽기 스레드", tone: readerTone, shape: "pill", sans: true }));
        out.push(edge("reader-e", "reader", reader, { tone: readerTone }));

        if (looper) {
          out.push(node("looper", 300, 34, { w: 70, h: 24, label: "Looper", tone: "warn", shape: "pill", fx: "pop" }));
          out.push(edge("looper-e", "looper", "A", { tone: "warn", dashed: true }));
        }
        return out;
      };

      return [
        {
          caption: "읽기 스레드가 `head` 를 원자적으로 읽어 `A` 를 본다.",
          items: build({ reader: "A" }),
        },
        {
          caption: "`A.next` 를 따라 `B` 로 넘어간다.",
          items: build({ reader: "B" }),
        },
        {
          caption:
            "같은 순간 `Looper` 가 `B`, `C` 를 물리 제거하면서 `A.next` 를 `D` 로 바로 잇는다. 읽기 스레드는 이미 떨어져 나간 `B` 위에 서 있다.",
          items: build({ reader: "B", cut: true, looper: true }),
        },
        {
          caption:
            "떼어 낸 `B.next = C`, `C.next = D` 는 지우지 않고 그대로 둔다. 읽기 스레드는 `B.next` 를 따라 `C` 로 간다.",
          items: build({ reader: "C", cut: true, highlight: true }),
        },
        {
          caption:
            "`C.next` 를 따라 살아 있는 `D` 에 무사히 합류한다. 잠깐 옛 경로를 지났을 뿐, 끊긴 포인터를 만나지는 않는다.",
          items: build({ reader: "D", cut: true, settled: true, readerTone: "ok" }),
        },
      ];
    },
  });

  // 9. synchronized 와 Lock-free: 한 스레드가 선점됐을 때 나머지가 진행할 수 있는가.
  register("lock-vs-lockfree", {
    title: "한 스레드가 멈추면 나머지도 멈출까",
    width: 600,
    height: 230,
    modes: [
      { id: "lock", label: "synchronized" },
      { id: "cas", label: "CAS (Lock-free)" },
    ],
    steps: (mode) => {
      const X0 = 110;
      const X1 = 584;
      const AXIS_Y = 198;
      const LANES = { t1: 56, t2: 110, t3: 164 };
      const { bar, now } = timeline({ x0: X0, x1: X1, max: 12, lanes: LANES, axisY: AXIS_Y });

      const base = () => {
        const out = [];
        ["t1", "t2", "t3"].forEach((id, i) => {
          out.push(text(`ln-${id}`, 12, LANES[id], `Thread ${i + 1}`, { anchor: "start", bold: true }));
          out.push(rect(`tr-${id}`, X0, LANES[id] - 13, X1 - X0, 26, { cls: "track", r: 5 }));
        });
        out.push(line("axis", X0, AXIS_Y, X1, AXIS_Y));
        out.push(text("axis-t", X1, AXIS_Y + 14, "시간 →", { anchor: "end", size: "sm", tone: "muted", sans: true }));
        return out;
      };

      if (mode === "cas") {
        const read = () => bar("t1-read", "t1", 0, 2, "accent", "head 읽기");
        const race = () => [...bar("t2-cas", "t2", 2.5, 4, "ok", "성공"), ...bar("t3-cas", "t3", 3, 4, "bad", "실패")];
        return [
          {
            caption: "`Thread 1` 이 `head` 를 읽고 `CAS` 를 준비한다. 다른 스레드를 막는 락은 없다.",
            items: [...base(), ...read(), now(2)],
          },
          {
            caption:
              "`Thread 1` 이 `CAS` 직전에 선점된다. 그사이 `Thread 2` 와 `Thread 3` 이 같은 순간 `CAS` 를 시도하고, `Thread 2` 만 성공한다.",
            items: [...base(), ...read(), ...bar("t1-wait", "t1", 2, 4.2, "muted", "선점됨", { hatch: true }), ...race(), now(4.2)],
          },
          {
            caption:
              "실패한 `Thread 3` 은 바로 다시 읽고 재시도해 성공한다. `Thread 1` 이 멈춰 있어도 다른 스레드는 계속 앞으로 나아간다.",
            items: [
              ...base(),
              ...read(),
              ...bar("t1-wait", "t1", 2, 9, "muted", "선점됨", { hatch: true }),
              ...race(),
              ...bar("t3-retry", "t3", 4.2, 5.5, "ok", "성공"),
              ...bar("t2-next", "t2", 6, 7.5, "ok", "성공"),
              now(9),
            ],
          },
          {
            caption:
              "돌아온 `Thread 1` 의 `CAS` 는 `head` 가 바뀌어 한 번 실패한다. 다시 읽어 재시도하면 성공한다. 개별 스레드는 재시도할 수 있어도 시스템 전체는 멈추지 않는다. 이것이 `Lock-free` 다.",
            items: [
              ...base(),
              ...read(),
              ...bar("t1-wait", "t1", 2, 9, "muted", "선점됨", { hatch: true }),
              ...race(),
              ...bar("t3-retry", "t3", 4.2, 5.5, "ok", "성공"),
              ...bar("t2-next", "t2", 6, 7.5, "ok", "성공"),
              ...bar("t1-fail", "t1", 9, 10, "bad", "실패"),
              ...bar("t1-retry", "t1", 10.2, 11.5, "ok", "성공"),
              now(12),
            ],
          },
        ];
      }

      const lock = () => bar("t1-lock", "t1", 0, 2, "warn", "lock");
      return [
        {
          caption: "`Thread 1` 이 `synchronized` 블록에 들어가 락을 잡는다.",
          items: [...base(), ...lock(), now(2)],
        },
        {
          caption:
            "`Thread 1` 이 락을 쥔 채 스케줄러에게 선점된다. 같은 락이 필요한 `Thread 2`, `Thread 3` 은 그대로 멈춘다.",
          items: [
            ...base(),
            ...lock(),
            ...bar("t1-wait", "t1", 2, 6, "warn", "락 쥔 채 선점", { hatch: true }),
            ...bar("t2-wait", "t2", 2.5, 6, "bad", "대기", { hatch: true }),
            ...bar("t3-wait", "t3", 3, 6, "bad", "대기", { hatch: true }),
            now(6),
          ],
        },
        {
          caption: "`Thread 1` 이 멈춰 있는 동안 시스템 전체에서 앞으로 나아가는 스레드가 하나도 없다.",
          items: [
            ...base(),
            ...lock(),
            ...bar("t1-wait", "t1", 2, 9, "warn", "락 쥔 채 선점", { hatch: true }),
            ...bar("t2-wait", "t2", 2.5, 9, "bad", "대기", { hatch: true }),
            ...bar("t3-wait", "t3", 3, 9, "bad", "대기", { hatch: true }),
            now(9),
          ],
        },
        {
          caption:
            "`Thread 1` 이 다시 실행되어 락을 풀어야 나머지가 차례로 들어간다. 모두의 진행이 락을 쥔 스레드 하나에 달려 있다.",
          items: [
            ...base(),
            ...lock(),
            ...bar("t1-wait", "t1", 2, 9, "warn", "락 쥔 채 선점", { hatch: true }),
            ...bar("t1-release", "t1", 9, 10, "warn", "해제"),
            ...bar("t2-wait", "t2", 2.5, 10, "bad", "대기", { hatch: true }),
            ...bar("t2-run", "t2", 10, 11, "ok", "성공"),
            ...bar("t3-wait", "t3", 3, 11, "bad", "대기", { hatch: true }),
            ...bar("t3-run", "t3", 11, 12, "ok", "성공"),
            now(12),
          ],
        },
      ];
    },
  });

  // 10. Looper 종료: quitting 비트와 refcount 를 원자적 변수 하나에 담는다.
  register("looper-quit-refcount", {
    title: "quitting 비트와 refcount 로 안전하게 종료하기",
    width: 600,
    height: 260,
    steps: () => {
      const WORD_Y = 86;
      const ROW_Y = 206;
      const WORKERS = [
        ["w1", 80, "Worker 1"],
        ["w2", 200, "Worker 2"],
        ["w3", 320, "Worker 3"],
      ];

      const build = ({ count, quitting, workers, looper = {}, native = {}, fx = {} }) => {
        const out = [
          text("word-t", 290, 40, "원자적 변수 하나", { size: "sm", tone: "muted", sans: true, bold: true }),
          node("refcount", 230, WORD_Y, { w: 120, h: 58, r: 4, label: String(count), sub: "refcount", tone: count ? "accent" : "", fx: fx.count }),
          node("quitting", 350, WORD_Y, { w: 120, h: 58, r: 4, label: quitting ? "1" : "0", sub: "quitting 비트", tone: quitting ? "warn" : "", fx: fx.quit }),
          node("looper", 520, WORD_Y, { w: 110, h: 46, label: "Looper", sub: looper.sub || "", subSans: true, tone: looper.tone }),
          node("native", 510, ROW_Y, {
            w: 150,
            h: 50,
            label: "네이티브 메모리",
            sub: native.sub || "epoll 등",
            sans: true,
            subSans: true,
            tone: native.tone,
          }),
        ];
        if (looper.edge) out.push(edge("looper-e", "looper", "quitting", { tone: "warn" }));

        WORKERS.forEach(([id, x, label]) => {
          const state = workers[id] || "idle";
          const nodeTone = { idle: "", in: "accent", out: "muted", denied: "bad" }[state];
          out.push(node(id, x, ROW_Y, { w: 104, h: 44, label, tone: nodeTone, fx: state === "denied" ? "shake" : undefined }));
          if (state === "in") out.push(edge(`${id}-e`, id, "refcount", { tone: "accent" }));
          if (state === "denied") out.push(edge(`${id}-e`, id, "quitting", { tone: "bad", dashed: true }));
          const status = { in: ["사용 중", "accent"], out: ["완료", "muted"], denied: ["진입 안 함", "bad"] }[state];
          if (status) out.push(text(`${id}-s`, x, ROW_Y + 34, status[0], { size: "sm", tone: status[1], sans: true, bold: true }));
        });
        return out;
      };

      const quitLooper = { tone: "warn", sub: "refcount 0 대기", edge: true };
      return [
        {
          caption:
            "`Looper` 는 `quitting` 비트와 `refcount` 를 원자적 변수 하나에 함께 담는다. 지금은 종료 중이 아니고, 네이티브 영역을 쓰는 스레드도 없다.",
          items: build({ count: 0, quitting: false, workers: {} }),
        },
        {
          caption:
            "`Worker 1`, `Worker 2` 가 메시지를 넣으며 네이티브 영역에 들어간다. `quitting` 이 꺼져 있으니 `CAS` 로 `refcount` 를 1씩 올린다.",
          items: build({ count: 2, quitting: false, workers: { w1: "in", w2: "in" }, fx: { count: "pop" } }),
        },
        {
          caption:
            "`Looper` 가 `quit()` 을 부르며 `quitting` 비트를 켠다. 아직 `refcount` 가 2 라서 네이티브 메모리를 해제하지 않고 기다린다.",
          items: build({ count: 2, quitting: true, workers: { w1: "in", w2: "in" }, looper: quitLooper, fx: { quit: "pop" } }),
        },
        {
          caption:
            "뒤늦게 온 `Worker 3` 은 `quitting` 이 켜진 것을 보고 들어오지 않는다. 비트 확인과 `refcount` 증가가 같은 `CAS` 안에서 일어나서, 비트가 켜진 뒤 끼어드는 스레드는 없다.",
          items: build({ count: 2, quitting: true, workers: { w1: "in", w2: "in", w3: "denied" }, looper: quitLooper }),
        },
        {
          caption: "`Worker 1`, `Worker 2` 가 일을 마치며 `refcount` 를 1씩 내린다. 이제 `refcount` 는 0 이다.",
          items: build({
            count: 0,
            quitting: true,
            workers: { w1: "out", w2: "out", w3: "denied" },
            looper: quitLooper,
            fx: { count: "pop" },
          }),
        },
        {
          caption:
            "`refcount` 가 0 이 되자 `Looper` 가 네이티브 메모리를 해제한다. 기다림은 종료할 때 이 한 번뿐이고, 평소 메시지를 넣는 경로는 계속 `Lock-free` 다.",
          items: build({
            count: 0,
            quitting: true,
            workers: { w1: "out", w2: "out", w3: "denied" },
            looper: { tone: "ok", sub: "해제 완료" },
            native: { tone: "ghost", sub: "해제됨" },
          }),
        },
      ];
    },
  });
})();
