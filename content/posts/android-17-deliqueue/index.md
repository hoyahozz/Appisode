+++
title = "Android 17 의 lock-free MessageQueue, DeliQueue"
date = 2026-03-16T00:00:00+09:00
draft = false
description = "Android 17 에 도입된 lock-free MessageQueue 구현체인 DeliQueue 의 설계 배경과 Treiber Stack, Min Heap, Tombstone 동작 원리를 살펴봅니다."
tags = ["Android", "MessageQueue", "DeliQueue", "Lock-Free"]
series = ["Android Threading"]
+++

[1편](/posts/looper-handler/)에서 `Handler`, `Looper`, `MessageQueue` 가 어떻게 돌아가는지 살펴봤고, [2편](/posts/coroutines-dispatcher-main/)에서는 코루틴의 `Dispatchers.Main` 이 내부적으로 `Handler` 를 어떻게 쓰는지 정리했다. 이 구조는 안드로이드 초창기부터 약 20년 동안 거의 그대로 유지됐다.

그런데 2026년 2월 17일, Google 이 공식 기술 블로그를 통해 큰 변화를 발표했다. Android 17(`targetSdk` 37 이상)부터 `MessageQueue` 의 내부 구현이 **`DeliQueue`** 라는 새로운 `Lock-free` 구현체로 바뀐다는 내용이다. 20년 동안 큐 전체를 묶고 있던 `synchronized` 락을 걷어내고, 메시지를 넣는 곳과 실행 순서를 관리하는 곳을 아예 다른 자료구조로 분리했다.

이번 포스팅에서는 기존 `MessageQueue` 에 어떤 문제가 있었는지, 그리고 `DeliQueue` 를 읽다 보면 나오는 `Treiber Stack`, `Min Heap`, `Tombstone` 이 뭔지 하나씩 살펴보려 한다.

---

## 기존 `MessageQueue` 는 왜 바뀌어야 했을까?

기존 `MessageQueue` 는 실행 예정 시각(`when`) 순으로 정렬된 단방향 연결 리스트다. 여러 백그라운드 스레드가 동시에 메시지를 밀어 넣고 메인 스레드의 `Looper` 가 하나씩 꺼내 처리하기 때문에, 모든 스레드가 `MessageQueue` 인스턴스 하나의 모니터 락(`synchronized (this)`)을 공유했다.

`enqueueMessage()` 의 핵심만 추려 보면 대략 이런 모양이다.

```java
// 한 스레드가 이 블록에 진입하면 빠져나갈 때까지 다른 스레드는 대기한다.
synchronized (this) {
    Message p = mMessages; // when 기준으로 정렬된 리스트의 헤드

    if (p == null || when < p.when) {
        // 큐가 비어 있거나 새 메시지의 when 값이 헤드의 when 값보다 작으면 맨 앞에 넣는다.
        msg.next = p;
        mMessages = msg;
    } else {
        // 실행 시각에 맞는 위치를 찾을 때까지 리스트를 순회한다.
        // 대기 메시지가 많을수록 탐색 시간이 길어지는 O(N) 구간이다.
        Message prev;
        do {
            prev = p;
            p = p.next;
        } while (p != null && when >= p.when);

        // 탐색한 위치(prev 와 p 사이)에 새 노드를 연결한다.
        msg.next = p;
        prev.next = msg;
    }
}
```

싱글 코어 시절에는 별문제가 없었다. 하지만 멀티 코어 환경이 기본이 되고 120Hz 같은 고주사율 화면이 보편화되면서 이 구조의 한계가 드러나기 시작했다.

먼저 **`Lock Contention` (락 경합)** 이다. 백그라운드 스레드 여럿이 작업 결과를 UI 로 넘기려고 동시에 `Handler.post()` 를 호출하면, 모두 메인 스레드와 같은 락을 두고 경쟁한다.

여기에 삽입 비용이 **`O(N)`** 이라는 점도 걸린다. 새 메시지를 넣을 때마다 `when` 에 맞는 위치를 찾으려고 리스트를 처음부터 따라가야 한다. 대기 메시지가 많을수록 탐색이 길어지고, 그동안 락도 계속 잡혀 있다.

가장 골치 아픈 건 **`Priority Inversion` (우선순위 역전)** 이다. 우선순위가 낮은 백그라운드 스레드가 `MessageQueue` 락을 잡은 직후, OS 스케줄러가 중간 우선순위 스레드에게 CPU 를 넘겨줄 수 있다. 이때 가장 우선순위가 높은 메인 스레드가 큐에서 다음 메시지를 꺼내려고 하면, 락을 쥐고 있던 백그라운드 스레드가 다시 CPU 를 받아 락을 풀 때까지 대기해야 한다. 급한 UI 스레드가 덜 급한 백그라운드 스레드 때문에 멈추는 것이다.

세 가지 문제가 실제로 어떻게 벌어지는지 아래 그림의 탭에서 하나씩 볼 수 있다.

{{< viz "mq-legacy-problems" >}}

대기 시간 자체는 몇 밀리초 수준으로 짧을 수 있다. 문제는 메인 스레드의 프레임 마감 시간이다. 60Hz 화면은 16.6ms 마다, 120Hz 화면은 **약 8.3ms 마다** 새 프레임을 그려야 한다. 이 짧은 구간 안에 백그라운드 스레드 때문에 락 대기가 끼어들면 제때 화면을 못 그려 프레임 드랍(Jank)이 발생한다.

### `Perfetto` 로 잡힌 Launcher 프레임 드랍

Google 은 실제로 이 문제가 얼마나 자주 일어나는지 `Perfetto` 로 확인했다. `Perfetto` 는 안드로이드 시스템과 앱의 동작을 커널 레벨까지 추적해 주는 공식 프로파일링 도구다. 각 스레드가 언제 CPU 를 쓰고 언제 락에 막혀 잠들었는지, 프레임이 어느 지점에서 밀렸는지를 타임라인과 SQL 쿼리로 뜯어볼 수 있다.

실제 사례로 Pixel 폰에서 카메라 앱으로 사진을 찍고 홈 화면(Launcher)으로 빠져나올 때 프레임 드랍이 생긴 트레이스를 공개했다.

당시 Launcher 메인 스레드는 18ms 동안 멈춰 60Hz 한계선(16.6ms)을 넘겼다. 트레이스를 보니 메인 스레드가 `MessageQueue` 락 앞에서 잠들어 있었고, 그 락은 `BackgroundExecutor` 가 잡고 있었다.

`BackgroundExecutor` 는 `Process.THREAD_PRIORITY_BACKGROUND` 라는 아주 낮은 우선순위로 앱 사용 시간 제한 확인 같은 비긴급 작업을 처리 중이었다. 하필 그때 카메라 앱의 중간 우선순위 스레드들이 CPU 를 가져가면서 `BackgroundExecutor` 가 선점당했고, 락이 풀리지 않아 Launcher 메인 스레드까지 같이 밀린 것이다.

`BackgroundExecutor` 가 밀려난 건 CPU 코어가 한정되어 있고, 스케줄러가 실행을 기다리는 스레드 중 우선순위가 높은 쪽에 CPU 를 먼저 주기 때문이다. 카메라 스레드는 락과 상관없이 CPU 가 필요했을 뿐이고, 스케줄러는 누가 락을 쥐고 있는지 모른다. 메인 스레드는 CPU 를 받아도 락이 풀리기 전에는 할 일이 없었다. 스케줄러는 메인이 `BackgroundExecutor` 를 기다린다는 사실도 모르니, `BackgroundExecutor` 를 먼저 실행해 줄 이유가 없었다.

CPU 코어와 락을 나눠서 보면 메인 스레드가 왜 멈췄는지 보인다.

{{< viz "mq-priority-inversion" >}}

Google 은 `BigTrace` 와 `PerfettoSQL` 로 수백만 건의 트레이스를 돌려 이런 케이스를 전수 조사했다.

```sql
-- 락 경합 테이블과 프레임 드랍(Jank) 판정 모듈을 로드한다.
INCLUDE PERFETTO MODULE android.monitor_contention;
INCLUDE PERFETTO MODULE android.frames.jank_type;

SELECT
  process_name,
  SUM(dur) / 1000000 AS sum_dur_ms,  -- 락 대기 누적 시간 (ns -> ms)
  COUNT(*) AS count_contention       -- 락 경합 횟수
FROM android_monitor_contention
WHERE is_blocked_thread_main                    -- 메인 스레드 블로킹만 필터링
AND short_blocked_method LIKE "%MessageQueue%"  -- MessageQueue 락 경합 대상
AND upid IN (                                    -- 프레임 드랍이 발생한 프로세스만 추출
  SELECT DISTINCT(upid)
  FROM actual_frame_timeline_slice
  WHERE android_is_app_jank_type(jank_type) = TRUE
)
GROUP BY process_name
ORDER BY SUM(dur) DESC;                          -- 누적 대기 시간이 긴 순으로 정렬
```

확인 결과 `MessageQueue` 락 경합은 특정 앱의 문제가 아니라 안드로이드 전반에서 프레임 드랍을 일으키는 원인이었다.

---

## `DeliQueue` : 삽입과 정렬을 나누다

`DeliQueue` 라는 이름은 델리 카운터(Deli Counter)에서 왔다. 손님이 몰릴 때 도착 순서대로 번호표만 빠르게 뽑아 주고, 실제 호출과 처리는 카운터 안쪽에서 정리해 나가는 방식과 닮아서다.

Google 은 하나의 연결 리스트가 삽입, 정렬, 조회, 제거를 모두 감당하던 기존 구조를 두 개의 자료구조로 쪼개 버렸다.

| 역할 | 자료구조 | 접근 스레드 | 동기화 방식 |
| --- | --- | --- | --- |
| 메시지 등록 (`Producer`) | `Treiber Stack` | 모든 스레드 | `Lock-free` (`CAS`) |
| 실행 순서 관리 (`Consumer`) | `Min Heap` | `Looper` 스레드 단독 | 동기화 불필요 (`Thread Confinement`) |

흐름을 단순하게 그려보면 아래와 같다.

{{< viz "deliqueue-overview" >}}

메시지를 넣는 백그라운드 스레드는 `Looper` 의 눈치를 보지 않고 `Treiber Stack` 에 메시지를 꽂아 넣고 빠진다. 반대로 `Looper` 는 자기만 접근할 수 있는 `Min Heap` 에서 실행 순서를 정리한다.

여기서부터는 안드로이드 앱 개발만 해왔다면 다소 생소할 수 있는 `Treiber Stack`, `Min Heap`, `Tombstone` 세 가지 개념을 하나씩 짚고 넘어간다.

---

## `Treiber Stack` 과 `CAS` : 락 없이 안전하게 밀어 넣기

일반적인 `Stack` 부터 떠올려 보자. `Stack` 은 마지막에 넣은 데이터를 가장 먼저 꺼내는 `LIFO` 구조다. 연결 리스트로 만들면 맨 앞을 가리키는 `head` 참조 하나만 바꾸면 되므로 삽입 비용이 `O(1)` 이다.

```kotlin
class Node<T>(
    val value: T,
    var next: Node<T>? = null
)

var head: Node<Int>? = null

fun push(value: Int) {
    val node = Node(value)
    node.next = head
    head = node
}
```

스레드가 하나라면 완벽하다. 하지만 `Thread A` 와 `Thread B` 가 동시에 `push()` 를 부르면 이야기가 달라진다. 둘 다 같은 `head` 를 읽은 뒤 각자 `head = node` 를 덮어써 버리면 먼저 넣은 데이터가 허공으로 증발한다. 보통은 `synchronized` 로 막지만, 그러면 한 스레드가 끝날 때까지 다른 스레드가 기다려야 한다.

### `CAS` 는 어떻게 락 없이 이를 막을까?

`Treiber Stack` 은 1986년 R. K. Treiber 가 발표한 자료구조로, `synchronized` 대신 하드웨어가 제공하는 `Compare-And-Swap(CAS)` 연산을 사용한다. `CAS` 는 세 가지를 받는다.

- 현재 값이 들어 있는 메모리 위치
- 내가 알고 있는 기존 값 (`expected`)
- 새로 바꾸고 싶은 값 (`update`)

`head.compareAndSet(expected, update)` 를 말로 풀면 이렇다. **"지금 `head` 가 내가 읽었던 `expected` 와 그대로 같다면 `update` 로 바꿔줘. 누가 그새 바꿨다면 건드리지 말고 `false` 를 돌려줘."**

일반 `if (head == expected)` 와 결정적으로 다른 점은 비교와 교체가 CPU 차원에서 **단 하나의 원자적 연산**으로 묶여 있다는 것이다. 비교를 통과한 직후 값을 바꾸려는 찰나에 다른 스레드가 끼어들 틈이 없다.

### `Treiber Stack` 동작 따라가기

Kotlin 으로 개념을 단순화하면 아래와 같다.

```kotlin
class TreiberStack<T> {

    private class Node<T>(
        val value: T,
        var next: Node<T>? = null
    )

    private val head = AtomicReference<Node<T>?>(null)

    fun push(value: T) {
        val node = Node(value)

        do {
            val oldHead = head.get()
            node.next = oldHead
        } while (!head.compareAndSet(oldHead, node)) // 다른 스레드가 head 를 변경했으면 새 값으로 재시도
    }
}
```

`head` 가 `B` 인 상태에서 두 스레드가 동시에 `push()` 를 호출했다고 해보자.

1. `Thread 1` 과 `Thread 2` 가 동시에 `oldHead = B` 를 읽는다.
2. `Thread 1` 이 먼저 `head.compareAndSet(B, node1)` 에 성공하면서 `head` 가 `node1 -> B` 로 바뀐다.
3. `Thread 2` 가 시도한 `head.compareAndSet(B, node2)` 는 현재 `head` 가 `B` 가 아니므로 실패한다.
4. `Thread 2` 는 루프를 한 바퀴 더 돌아 새 `oldHead` 인 `node1` 을 읽고, `node2.next = node1` 로 이어 붙인 뒤 `head.compareAndSet(node1, node2)` 에 성공한다.

두 스레드가 동시에 `head` 를 노릴 때 실패한 쪽이 어떻게 다시 따라붙는지 단계별로 돌려보면 훨씬 직관적이다.

{{< viz "treiber-cas" >}}

여기서 중요한 사실이 하나 있다. `Thread 2` 가 실패했다고 해서 `Thread 1` 이 어떤 락을 풀기를 기다리는 것이 아니라는 점이다. 그냥 바뀐 최신 상태를 다시 읽어 바로 재시도할 뿐이다.

### `CAS` 도 결국 기다리는 것 아닐까? (`Lock-free` vs `Wait-free`)

많은 개발자가 여기서 헷갈린다. 경합이 심하면 `do-while` 루프를 여러 번 돌 텐데, 이것도 대기 아닌가 싶기 때문이다.

차이는 **의존성**에 있다. `synchronized` 는 락을 쥔 스레드가 스케줄러에 의해 선점되어 멈추면 나머지 스레드도 같이 멈춘다. 반면 `CAS` 는 특정 소유자가 없다. 한 스레드가 중간에 멈춰 서도 다른 스레드는 자기 작업을 계속 진행할 수 있다.

이렇게 **개별 스레드가 재시도를 할 수는 있어도, 시스템 전체로 보면 최소 한 스레드는 반드시 앞으로 나아감을 보장하는 성질**을 `Lock-free` 라고 부른다. 모든 개별 스레드까지 정해진 횟수 안에 무조건 작업을 끝내도록 보장하는 더 엄격한 개념은 `Wait-free` 라고 따로 구분한다.

락 기반 방식과 `Lock-free` 방식에서 한 스레드가 선점당했을 때 나머지 스레드가 어떻게 움직이는지 비교해 보면 차이가 선명하다.

{{< viz "lock-vs-lockfree" >}}

### `ARM64` `LSE` 하드웨어 최적화

Java 코드에서 호출하는 `CAS` 는 결국 CPU 의 원자적 명령어로 실행된다. Android 17 은 이때 어떤 명령어를 쓸지까지 함께 손봤다. 구세대 `ARM64` CPU 는 원자적 연산을 구현할 때 `LL/SC`(Load-Link/Store-Conditional) 루프를 썼다. `ldxr` 로 주소를 감시하며 값을 읽은 뒤 `stxr` 로 쓸 때 다른 스레드가 건드렸으면 실패하고 다시 도는 방식이다.

```asm
; ARM64 LL/SC 루프
retry:
    ldxr    x0, [x1]        ; 주소를 독점 모드로 로드하며 감시 시작
    add     x0, x0, #1      ; 값에 1 을 더함
    stxr    w2, x0, [x1]    ; 다른 스레드의 쓰기가 없을 때만 저장 (실패 시 w2 = 1)
    cbnz    w2, retry       ; 저장 실패 시(w2 != 0) 처음부터 재시도
```

`ARMv8.1` 이상에서는 `Large System Extensions(LSE)` 를 지원해 루프 없이 단일 명령어로 `CAS` 나 `ldadd` 를 처리할 수 있다.

```asm
; ARMv8.1 LSE 원자적 연산
ldadd   x0, x1, [x2]        ; 루프 없이 단일 명령으로 원자적 load-add 연산 실행
```

Android 17 의 `ART` 컴파일러는 실행 기기가 `LSE` 를 지원하는지 감지해 최적화된 명령어를 만들어 내도록 개선되었다. Google 벤치마크에서는 경합이 심한 상황에서 `LSE` 기반 `CAS` 가 기존 `LL/SC` 보다 약 3배 빨랐다.

---

## 왜 `Min Heap` 을 함께 쓸까?

`Treiber Stack` 이 그렇게 좋다면 스택 하나로 끝내면 되지 왜 `Min Heap` 을 하나 더 붙였을까? 답은 간단하다. 스택은 `LIFO` 라서 나중에 들어온 1초 뒤 메시지와 먼저 들어온 3초 뒤 메시지의 **실행 시각(`when`) 순서를 맞출 수 없기 때문**이다.

그렇다고 처음부터 여러 스레드가 `Min Heap` 에 직접 데이터를 넣게 만들면, 힙 구조를 고칠 때마다 동시성 충돌이 나니 결국 다시 락을 걸어야 한다. 그래서 등록은 `Treiber Stack` 에서 락 없이 끝내고, 순서 정렬은 `Looper` 혼자만 건드리는 `Min Heap` 으로 넘겼다.

### `Min Heap` 간단 정리

`Min Heap` 은 최솟값을 가장 빨리 찾아내는 데 특화된 완전 이진 트리다. 규칙은 딱 두 가지뿐이다.

1. 마지막 줄을 제외한 모든 레벨이 차 있고, 마지막 줄은 왼쪽부터 채운다.
2. **부모 노드의 값은 항상 자식 노드의 값보다 작거나 같다.**

```text
          [10]           <-- Root (항상 최솟값)
         /    \
      [30]    [20]       <-- 30 과 20 끼리는 순서가 상관없다
      /  \    /  \
    [80][40][50][25]
```

잘 보면 `30` 이 `20` 보다 크고 `80` 이 `40` 보다 크다. 전체 데이터가 완벽히 정렬되어 있지는 않다. 하지만 `MessageQueue` 에서 궁금한 건 전체 목록의 순위가 아니라 **"지금 당장 꺼내 실행할 가장 빠른 메시지가 무엇인가"** 다. 부모가 자식보다 작거나 같다는 규칙만 지켜도 최솟값인 `Root` 는 언제든 `O(1)` 로 확인할 수 있다.

게다가 `Min Heap` 은 별도의 노드 객체를 만들지 않고 배열 하나로 표현한다. 레벨 순서대로 배열에 넣으면 인덱스 계산만으로 부모와 자식을 바로 찾아갈 수 있기 때문이다.

```text
배열 인덱스 :  0    1    2    3    4    5    6
배열 값     : [10,  30,  20,  80,  40,  50,  25]
```

```kotlin
val parent = (index - 1) / 2 // index > 0
val leftChild = index * 2 + 1
val rightChild = index * 2 + 2
```

새 값을 넣을 때는 배열 맨 끝에 붙인 뒤 부모와 비교하며 위로 올리고(`Sift Up`), `Root` 를 꺼낼 때는 맨 끝 노드를 `Root` 로 옮긴 뒤 더 작은 자식과 바꾸며 아래로 내린다(`Sift Down`).

직접 값을 넣고 빼며 트리 규칙이 어떻게 유지되는지 보면 구조가 금방 익는다.

{{< viz "min-heap" >}}

트리가 한 층 깊어질 때마다 담을 수 있는 노드가 두 배씩 늘어나므로, 메시지가 10,000개 쌓여 있어도 트리 높이는 약 13~14단계밖에 되지 않는다. 기존 연결 리스트가 최악의 경우 10,000번을 따라가야(`O(N)`) 했던 일을 `Min Heap` 은 최대 십수 번의 비교(`O(log N)`)로 끝낸다. Android 개발자에게 익숙한 Java 의 `PriorityQueue` 가 바로 이 `Min Heap` 으로 구현되어 있다.

### `DeliQueue` 에서 메시지가 옮겨지는 실제 방식

다음 코드가 순서대로 호출되었다고 해보자. (Sync Barrier 같은 특수 조건은 제외한 일반적인 상황이다.)

```kotlin
handler.postDelayed(taskA, 3000)
handler.postDelayed(taskB, 1000)
handler.postDelayed(taskC, 2000)
```

먼저 세 메시지는 실행 시간과 무관하게 `Treiber Stack` 앞쪽에 `C(2000ms) -> B(1000ms) -> A(3000ms)` 순서로 쌓인다. 이후 `Looper` 가 깨어나 `next()` 에서 다음 작업을 찾을 때 `head` 부터 아래로 내려가며 이전에 확인했던 마지막 노드를 만날 때까지 새 메시지를 훑는다. 그리고 이 메시지들을 자기 전용 `Min Heap` 에 넣는다. 만약 `when` 이 완전히 같은 메시지가 있다면 삽입 시퀀스(`insertSeq`)를 비교해 먼저 들어온 쪽을 앞으로 세운다. 결과적으로 `Min Heap` 은 `B(1000ms)` -> `C(2000ms)` -> `A(3000ms)` 순으로 실행 대상을 내어준다.

실제 `DeliQueue` 구현에서는 `Looper` 가 새 메시지를 힙에 넣었다고 해서 `Treiber Stack` 에서 곧바로 노드를 빼내 없애지 않는다. 대신 스택을 내려가며 **역방향 링크(`backlink`)를 채워 이중 연결 리스트**를 만들어 둔다. 아래쪽 `next` 링크는 `CAS` 로 안전하게 연결되고, 위쪽 `prev` 링크는 `Looper` 혼자 읽고 수정한다. 이 덕분에 나중에 특정 메시지를 스택 중간에서 지워야 할 때도 처음부터 다시 찾지 않고 `O(1)` 에 연결을 끊을 수 있다.

`Looper` 가 스택에서 새 메시지를 거둬 힙에 옮기며 역방향 링크를 채워 넣는 흐름은 다음과 같다.

{{< viz "deliqueue-collect" >}}

| 연산 | 기존 `MessageQueue` | `DeliQueue` |
| --- | --- | --- |
| `Producer` 삽입 | `O(N)` (최악) | `O(1)` ※ |
| 실행 순서 정렬 | 삽입할 때 정렬 | `Looper` 에서 `O(log N)` |
| Head 조회 | `O(1)` | `O(1)` |
| Head 제거 | `O(1)` | `O(log N)` |
| 전역 락 | 필요 | 불필요 |

※ `CAS` 재시도 비용을 제외한 자료구조 연산 기준이다.

꺼내는 비용은 `O(1)` 에서 `O(log N)` 으로 오히려 늘었다. 대신 여러 스레드가 몰리며 병목이 생기던 삽입 경로에서 전역 락과 `O(N)` 탐색을 없애는 쪽을 택했다.

---

## 메시지 취소와 `Tombstone` 패턴

실무에서는 예약한 작업을 취소하는 일도 흔하다.

```kotlin
handler.removeCallbacks(runnable)
handler.removeMessages(WHAT)
```

여기가 `DeliQueue` 에서 가장 까다로운 부분이다. 백그라운드 스레드가 메시지를 지우겠다고 `Min Heap` 이나 스택의 연결을 직접 끊어버리면, `Looper` 만 힙을 건드린다는 원칙이 무너지고 다시 락이 필요해진다.

### 지우지 않고 표시만 남긴다

`DeliQueue` 는 이 문제를 **`Tombstone` 패턴**으로 푼다. 직역하면 '묘비'라는 뜻인데, 데이터를 당장 물리적으로 날려버리는 대신 "이건 삭제된 상태"라는 표식만 남기는 기법이다. DB 에서 `DELETE` 대신 `is_deleted = true` 로 두는 Soft Delete 를 떠올리면 바로 이해된다.

실제 제거는 두 단계로 나뉜다.

1. 취소하려는 스레드가 `CAS` 로 메시지의 `removed` 플래그를 `false` 에서 `true` 로 바꾼다. (논리 제거)
    - 이때 스택이나 힙은 건드리지 않고, 해당 메시지를 별도의 `Lock-free` 정리용 스택(`freelist`)에 넣어 둔다.
2. 나중에 `Looper` 가 깨어나 `freelist` 를 비우면서, 역방향 링크를 이용해 스택에서 노드를 떼어 내고(`unlink`) `Min Heap` 에서도 지운다. (물리 제거)

{{< viz "tombstone-removal" >}}

### 실행과 취소가 동시에 부딪히면?

하필 `Looper` 가 어떤 메시지를 꺼내 실행하려는 찰나에 다른 스레드가 `removeCallbacks()` 를 부르면 어떻게 될까? `DeliQueue` 는 실행하는 쪽과 취소하는 쪽 모두 **같은 `removed` 플래그에 대해 `CAS` 를 시도**하게 만들어 이 경합을 정리한다.

```kotlin
class MessageNode(
    val task: Runnable,
    val removed: AtomicBoolean = AtomicBoolean(false)
)

// Worker Thread : 메시지 취소
fun cancel(message: MessageNode) {
    if (message.removed.compareAndSet(false, true)) {
        freelist.push(message)
    }
}

// Looper Thread : 메시지 실행
fun execute(message: MessageNode) {
    if (message.removed.compareAndSet(false, true)) {
        removeFromQueue(message)
        message.task.run()
    }
}
```

두 스레드가 동시에 `compareAndSet(false, true)` 를 호출해도 하드웨어 원자성 덕분에 **단 한쪽만 `true` 를 받는다.** 취소 스레드가 먼저 성공하면 `Looper` 는 `CAS` 에 실패하므로 실행을 건너뛰고, `Looper` 가 먼저 성공하면 취소 스레드는 이미 실행된 작업에 손대지 못한다. 누가 먼저 `CAS` 를 따내느냐에 따라 이후 경로가 어떻게 갈리는지 짚어보자.

{{< viz "tombstone-race" >}}

### 순회 비용과 `Benign Data Race`

다만 `Tombstone` 을 쓴다고 해서 `removeMessages(WHAT)` 의 탐색 비용까지 `O(1)` 로 줄어드는 것은 아니다. 코루틴의 `Job.cancel()` 처럼 작업 객체 하나만 콕 집어 취소할 수 있으면 편하겠지만, 안드로이드 초기에는 작업마다 객체를 하나씩 할당하기 부담스러워 조건(`what`, `obj`, `Runnable`)에 맞는 메시지를 일괄 제거하는 API 로 설계되었다. 그래서 `removeMessages()` 를 호출하면 그 시점까지 쌓인 스택을 쭉 훑으며 조건에 맞는 메시지를 찾아야 한다.

문제는 그 순회 도중에 생긴다. 한 스레드가 스택을 앞으로 따라가며 `next` 를 읽고 있는데, 같은 순간 `Looper` 가 `freelist` 에 있던 노드를 물리적으로 `unlink` 하면 읽기와 쓰기가 겹치는 데이터 레이스가 발생한다. 보통은 치명적인 버그지만, `DeliQueue` 는 이를 `Java Memory Model(JMM)` 의 좁은 조건 안에서 문제없이 돌아가는 **`Benign Data Race`** 로 활용한다.

예를 들어 스택이 `head -> A -> B -> C -> D` 로 이어져 있을 때, 읽기 스레드가 `A` 를 보고 `A.next` 를 따라 `B` 로 넘어가는 찰나 `Looper` 가 `B` 와 `C` 를 제거하며 `A.next` 를 `D` 로 바꿀 수 있다. 하지만 분리된 `B` 와 `C` 의 `next` 링크(`B.next = C`, `C.next = D`)는 그대로 남아 있으므로, 읽기 스레드는 제거된 노드를 지나 결국 살아 있는 `D` 로 다시 합류한다.

{{< viz "benign-race" >}}

물론 `Looper` 가 정리하기 전까지 취소된 객체가 메모리에 잠시 남아 있는 트레이드오프는 있다. 그래도 전역 락을 없애는 쪽이 훨씬 낫다고 판단한 설계다.

---

## 그 밖의 최적화와 안전장치

자료구조를 분리한 뒤에도 Google 팀이 프로파일링을 통해 다듬은 부분들이 있다.

### `Branchless` 비교기 최적화

`simpleperf` 와 `pprof` 로 `branch-misses` 를 찍어보니 `Min Heap` 안에서 두 메시지를 비교하는 코드가 병목으로 잡혔다.

```java
// 기존 분기 기반 비교기
// 반환값이 음수면 m1, 양수면 m2 가 힙에서 먼저 나온다.
static int compareMessages(@NonNull Message m1, @NonNull Message m2) {
    if (m1 == m2) return 0;

    final long whenDiff = m1.when - m2.when;
    if (whenDiff > 0) return 1;
    if (whenDiff < 0) return -1;

    // when 이 같으면 먼저 삽입된 메시지(insertSeq 가 작은 쪽)가 앞선다.
    final long insertSeqDiff = m1.insertSeq - m2.insertSeq;
    if (insertSeqDiff > 0) return 1;
    if (insertSeqDiff < 0) return -1;

    return 0;
}
```

CPU 는 `if` 문 결과를 미리 추측해 명령어 파이프라인을 채우는데, 힙 정렬처럼 결과가 매번 들쭉날쭉하면 예측이 자주 빗나간다. 그때마다 잘못 실행한 파이프라인을 통째로 비우고 다시 시작(`Pipeline Flush`)해야 하니 비용이 크다.

Google 은 `if` 분기를 없애고 `Long.signum()` 을 이용한 산술 연산(`Branchless`)으로 비교기를 고쳤다.

```java
// Branchless 비교기
static int compareMessages(@NonNull Message m1, @NonNull Message m2) {
    final int whenSign = Long.signum(m1.when - m2.when);
    final int insertSeqSign = Long.signum(m1.insertSeq - m2.insertSeq);

    // Long.signum 은 ((num >> 63) | (-num >>> 63)) 형태의 순수 산술 연산으로 -1, 0, 1 을 반환한다.
    // whenSign 이 0 이 아니면 whenSign * 2 가 전체 부호를 결정한다.
    // whenSign 이 0 인 경우(동일한 when)에만 insertSeqSign 으로 순서를 가른다.
    return whenSign * 2 + insertSeqSign;
}
```

이 변경만으로 비교기 마이크로벤치마크에서 최대 **5배** 성능 개선이 나왔다. 물론 분기 없는 코드가 언제나 빠른 건 아니지만, 결과를 예측하기 어려운 힙 비교에서는 효과가 컸다.

### `Looper` 종료 시 네이티브 메모리 안전성 (`Tagged Reference Counting`)

`Looper` 는 C++ 네이티브 계층의 메모리(`epoll` 대기 구조 등)를 함께 사용한다. 만약 `Looper` 가 `quit()` 으로 종료하면서 네이티브 메모리를 해제하는 찰나에 다른 스레드가 메시지를 넣으려고 네이티브 영역에 접근하면 메모리 오류가 난다.

이를 막으려고 하나의 원자적 변수에 **종료 상태 비트(`quitting bit`)와 현재 사용자 수(`refcount`)를 묶어 관리**한다. 외부 스레드는 진입 전 `quitting` 비트가 꺼져 있을 때만 `CAS` 로 `refcount` 를 1 올렸다가 작업 후 1 내린다. `Looper` 가 종료할 때는 `quitting` 비트를 켠 뒤 `refcount` 가 `0` 이 될 때만 기다렸다가 해제한다. 종료할 때 딱 한 번만 대기가 걸릴 뿐 평상시 메시지를 넣는 경로는 계속 `Lock-free` 로 돌아간다.

종료 시점과 메시지 삽입이 겹칠 때 `quitting` 비트와 `refcount` 가 어떻게 맞물려 안전한 해제를 보장하는지 아래 시뮬레이션으로 확인할 수 있다.

{{< viz "looper-quit-refcount" >}}

### 검증과 `Perfetto` 계측 확장

`Lock-free` 코드는 눈으로만 보고 맞다고 확신하기 어렵다. Google 은 수백만 건의 스트레스 테스트와 함께 `Java ThreadSanitizer(JTSan)` 로 데이터 레이스를 검사했다. 정작 `DeliQueue` 에서는 문제가 안 나왔는데, 이 과정에서 `Robolectric` 내부의 동시성 버그 2건을 찾아내 고쳤다고 한다. 또한 `system_server` 등 시스템 큐 적체를 추적할 수 있게 `Perfetto` 에 `"mq"` 카테고리 계측도 추가되었다.

---

## 실제 성능은 얼마나 좋아졌을까? 그리고 코루틴은?

Google 이 공개한 내부 벤치마크와 베타 테스트 수치는 이렇다.

| 측정 환경 | 지표 | 변화 |
| --- | --- | --- |
| 합성 벤치마크 | 혼잡한 큐의 다중 스레드 삽입 | 최대 **5,000배** 향상 |
| 내부 베타 트레이스 | 앱 메인 스레드 락 경합 시간 | **-15%** |
| 실제 기기 UX | 일반 앱 Missed Frame | **-4%** |
| 실제 기기 UX | System UI / Launcher Missed Frame | **-7.7%** |
| 실제 기기 UX | 앱 시작 후 첫 프레임까지 (P95) | **-9.1%** |

여기서 **5,000배**라는 숫자만 보고 앱 전체가 5,000배 빨라진다고 오해하면 안 된다. 메시지가 수만 개 쌓인 큐에 여러 스레드가 동시에 몰려드는 극단적인 합성 벤치마크에서 `O(N)` 락 경합이 사라진 결과다. 실제 기기에서는 메인 스레드 락 경합 시간 15% 감소와 프레임 드랍 감소로 나타난다.

### `Coroutine` 과 `Jetpack Compose` 에도 영향이 있을까?

영향이 있다. 앱 코드에서 `Handler` 를 직접 쓰지 않아도 거의 모든 UI 비동기 작업이 `MessageQueue` 를 지나가기 때문이다.

[2편](/posts/coroutines-dispatcher-main/)에서 봤듯 안드로이드에서 `Dispatchers.Main` 의 실체는 `HandlerContext` 다. `Dispatchers.IO` 같은 백그라운드 스레드에서 작업을 끝내고 메인 스레드로 돌아올 때 `HandlerContext.dispatch()` 가 내부적으로 `handler.post()` 를 호출한다.

```text
Coroutine (withContext(Dispatchers.IO) 완료 후 복귀)
    -> HandlerContext.dispatch()
    -> Handler.post(Runnable)
    -> MessageQueue (Android 17 에서는 DeliQueue)
    -> Main Looper 실행
```

따라서 코루틴의 메인 디스패치, `View.post()`, `Choreographer` 의 프레임 스케줄링, `Jetpack Compose` 의 프레임 단위 리컴포지션 예약까지 모두 `DeliQueue` 영향권에 들어간다. 물론 `Dispatchers.Main.immediate` 를 쓸 때 이미 메인 스레드 위라면 `handler.post()` 를 건너뛰고 현재 콜 스택에서 바로 실행된다. 이 경우에는 큐를 거치지 않는다.

---

## 안드로이드 개발자가 신경 써야 할 부분

일반적인 `Handler`, `Looper`, `Coroutine` 공개 API 만 쓰고 있다면 앱 코드를 바꿀 일은 없다. 문제는 **테스트 코드와 리플렉션**이다.

그동안 많은 UI 테스트 도구가 메인 스레드가 유휴 상태(Idle)인지 알아내려고 리플렉션으로 `MessageQueue.mMessages` 필드를 직접 들여다보곤 했다.

```java
// Android 17(DeliQueue) 에서는 더 이상 작동하지 않는 방식
Field field = MessageQueue.class.getDeclaredField("mMessages");
field.setAccessible(true);
Message head = (Message) field.get(queue); // 항상 null 반환
```

`DeliQueue` 에는 더 이상 단일 연결 리스트 헤드 포인터가 없다. Google 은 컴파일이나 바이너리 호환성이 깨지지 않도록 `mMessages` 필드 이름만 남겨두고 항상 `null` 을 돌려주게 막아 두었다. 구버전 테스트 라이브러리를 그대로 쓰면 큐가 텅 비었다고 착각해 테스트가 깨지거나 무한 대기에 빠질 수 있다.

대응할 항목을 표로 정리하면 다음과 같다.

| 대상 | 대응 방법 |
| --- | --- |
| `Handler` / `Looper` / `Coroutine` | 기존 방식 유지 |
| `mMessages` 리플렉션 | **제거 필요** (항상 `null` 반환) |
| 공식 대체 API | Android 16 부터 제공되는 `TestLooperManager` 사용 |
| `Espresso` | `3.7.0` 이상으로 업데이트 |
| `Robolectric` | `4.17` 이상으로 업데이트, `LEGACY` 모드를 `PAUSED` 모드로 이전 |

`targetSdk` 를 37로 올리기 전이라도 Android 17 기기나 에뮬레이터가 있다면 아래 명령어로 미리 `DeliQueue` 를 켜서 앱과 테스트가 멀쩡한지 확인해 볼 수 있다.

```bash
# DeliQueue 활성화
adb am compat enable USE_NEW_MESSAGEQUEUE com.example.app

# 기존 MessageQueue 로 복원
adb am compat disable USE_NEW_MESSAGEQUEUE com.example.app
```

---

## 마치며

지금까지 세 편에 걸쳐 `Looper`/`Handler`, 코루틴 `Dispatchers.Main`, 그리고 Android 17 의 `DeliQueue` 까지 살펴봤다.

이번 `DeliQueue` 에서 가장 인상 깊었던 건 `Treiber Stack` 이나 `Branchless` 같은 기법보다도 **공유 상태의 소유권을 나눈 방식**이다. 모든 연산을 억지로 `Lock-free` 로 짰다면 코드가 훨씬 복잡해졌을 것이다. 대신 여러 스레드가 겹칠 수밖에 없는 삽입과 취소 표시만 `Lock-free` 로 두고, 정렬과 실제 정리는 `Looper` 스레드 하나에 몰아서 동기화 자체가 필요 없게 만들었다.

우리가 앱을 만들면서 `Treiber Stack` 을 직접 구현할 일은 거의 없다. 그래도 동기화 비용을 줄이는 가장 확실한 방법은 동기화가 필요 없는 구조를 만드는 것이라는 점은 상태를 설계할 때 한 번쯤 떠올려 볼 만하다.

---

**References**

[Under the hood: Android 17's lock-free MessageQueue](https://android-developers.googleblog.com/2026/02/under-hood-android-17s-lock-free.html)</br>
[Android 17 MessageQueue behavior changes](https://developer.android.com/about/versions/17/changes/messagequeue)</br>
[Perfetto - Android Monitor Contention](https://perfetto.dev/docs/analysis/sql-tables/android-monitor-contention)</br>
[Java Concurrency in Practice](https://jcip.net/)</br>
