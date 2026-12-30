# 행동·이벤트 인식, 규칙 판정 엔진, 경기 시뮬레이션·디지털 트윈

> 한 줄 요약: 추적 모듈이 뱉은 "공 3D 궤적 + 선수 3D 위치·포즈 + 필드 기하"를 **야구 규칙 이벤트(스트라이크, 보크, 파울, 홈런, 아웃)** 로 바꾸는 층과, 같은 데이터를 다시 경기로 재구성·예측하는 **시뮬레이션(디지털 트윈)** 층. 이 위키에서 "인식"이 "판정"으로 넘어가는 지점이다.

## 1. 개요와 핵심 개념

**세 가지 다른 문제가 섞여 있다.**

1. **행동 인식(action recognition)**: 클립 하나 → 라벨 하나(투구/스윙/슬라이딩). 백본은 SlowFast, X3D, TimeSformer, VideoMAE 계열. 야구 특화 데이터셋은 MLB-YouTube가 사실상 유일한 공개물.
2. **시간적 이벤트 검출(temporal action localization / action spotting)**: 긴 영상 안에서 "언제" 일어났는지 프레임 단위로 찍기. TAL(ActionFormer)은 구간을, spotting(SoccerNet 계열, E2E-Spot, T-DEED)은 **단일 시점**을 맞춘다. 야구의 투구 릴리스·컨택·태그는 모두 "시점" 이벤트라 spotting 공식이 더 맞다.
3. **규칙 판정(rule adjudication)**: 영상 라벨이 아니라 **기하·시간 측정값**을 규칙 문장에 대입하는 결정론적 문제. 스트라이크 존 통과 여부는 분류기가 아니라 좌표 비교다. 여기서 딥러닝은 입력(궤적·포즈)을 만들고, 판정은 규칙 엔진이 한다.

**왜 어려운가.**
- 야구 규칙은 "완전 정지", "보통의 수비로 잡을 수 있는", "속이려는 의도" 같은 **심판 재량 문구**가 많다. 기하로 환원되는 조항과 안 되는 조항을 먼저 가려야 한다.
- 정밀도 요구가 극단적이다. 공 속도 150 km/h ≈ 41.7 m/s → **1 ms에 4.2 cm** 이동. 주자 ~9 m/s → 1 ms에 9 mm. 포스 플레이 판정은 프레임 간격(30 fps = 33 ms)으로는 불가능하고, 궤적 모델 보간이나 고속 카메라가 필요하다.
- 이벤트는 **상태 의존**이다. 같은 투구 동작도 주자가 없으면 보크가 아니다(OBR 6.02(a) "If there is a runner"). 규칙 엔진은 반드시 경기 상태(이닝·아웃·카운트·주자)를 들고 있어야 한다.

**한눈에 보는 수치(확인된 것만).**
- KBO 2026 ABS 존: 상단 55.75% / 하단 27.04%(타자 신장 비율), 좌우 43.18 cm + 양쪽 2 cm = 47.18 cm, 중간면·전면 두 평면 모두 통과 조건. 2024년은 56.35% / 27.64%였고 2025년부터 0.6%p 하향(180 cm 타자 기준 약 1 cm).
- MLB ABS 챌린지(2026 정식): 존 상단 53.5% / 하단 27%, 폭 17 in, 2D 평면. 팀당 2회, 요청 주체는 타자·투수·포수, 2025 스프링캠프 평균 13.8초.
- KBO 2026 체크스윙 비디오 판독: 배트 끝이 90° 기준선을 투수 쪽으로 넘으면 스윙. 팀당 2회, 번복 시 횟수 유지, 번트 제외.
- OBR 홈런 기준: 페어 타구가 홈에서 250 ft 이상 지점에서 펜스를 넘어야 홈런(5.05(a)(5)). 그 미만이면 2루타.

**용어.**
- *action spotting*: 시점 단위 이벤트 검출, 허용 오차(tolerance) δ 안에 들면 정답. SoccerNet은 tight(1~5 s)와 loose(5~60 s) mAP를 쓴다. 야구는 투구 릴리스·컨택에 **≤ 1 프레임** 수준의 tight 평가가 필요하다.
- *rule engine / state machine*: 입력 이벤트 스트림을 받아 상태 전이와 판정을 내는 결정론적 모듈. 감사 가능해야 한다.
- *digital twin*: 실측 추적 데이터와 동기화된 가상 복제. 재생(replay) → 반사실 시뮬레이션(what-if) → 예측 순으로 단계가 올라간다.

## 규칙 판정 형식화 (이 페이지 전용 섹션)

### 설계 원칙

- **입력은 측정값, 출력은 판정 + 불확실성.** 모든 판정은 `(판정, 신뢰도, 근거 측정값, 규칙 조항, 타임스탬프)` 튜플로 기록한다.
- **기하 조항과 재량 조항을 분리한다.** 기하 조항은 자동 판정 후보, 재량 조항은 "심판 보조 정보"로만 제공한다.
- **경기 상태 기계(state machine)가 중심.** 투구 사이클 상태: `PRE_PITCH → SET → DELIVERY → BALL_IN_FLIGHT → PLATE_CROSS → PITCH_OUTCOME → (BATTED_BALL → FIRST_CONTACT → PLAY_LIVE) → DEAD_BALL`. 각 상태에서만 유효한 판정이 있다(보크는 `SET`/`DELIVERY`, 파울/페어는 `FIRST_CONTACT`).
- **규칙 출처는 조항 번호로 고정.** 아래 조항 번호는 2026 OBR 원문(PDF 텍스트 추출)에서 확인했다.

### 판정별 요구 입력·정밀도·실패 모드

| 판정 | 규칙 출처(확인) | 필요 입력 | 판정 로직 요약 | 정밀도 요구 | 주요 실패 모드 | 자동화 가능성 |
|---|---|---|---|---|---|---|
| 스트라이크/볼 (ABS) | OBR Definitions "STRIKE ZONE"; KBO 2026 주요 규정(ABS); MLB ABS 챌린지(2026) | 공 3D 궤적(홈플레이트 전면·중간면 교차점), 타자 신장(등록값), 홈플레이트 기준 좌표 | KBO: 상단 **55.75%**·하단 **27.04%** of 타자 신장, 중간면·전면 **두 면 모두** 높이 조건 충족 시 스트라이크. 좌우는 중간면에서 **43.18 cm + 양쪽 2 cm = 47.18 cm**. MLB ABS: 상단 53.5%·하단 27%, 폭 17 in, 2D 평면 | 공 중심 위치 오차 ≤ 1 cm 수준. 150 km/h에서 프레임 샘플이 아닌 **궤적 피팅 후 평면 교차 계산** 필수 | 신장 DB 오류, 포수 가림으로 플레이트 직전 관측 부족, 캘리브레이션 드리프트(플레이트 좌표가 1 cm 밀리면 존 전체가 밀림) | 높음 (KBO 1군 전면 운영, MLB 챌린지제) |
| 보크 | OBR 6.02(a)(1)~(13); 5.07(a)(2) Set Position "complete stop"; 6.02(a)(1) Comment(자유발이 투수판 뒤 모서리를 지나면 투구 의무, 2루 견제 예외); 6.02(a)(3)(베이스로 직접 스텝) | 투수 3D 포즈(축발·자유발·양손), 투수판 3D 평면, 베이스 좌표, 주자 존재 여부, 송구 발생 여부 | (a) 축발이 투수판 접촉 중인지, (b) 세트 후 양손 정지 구간 존재 여부, (c) 자유발이 투수판 뒤 모서리 평면을 넘었는데 투구가 아닌 송구인지, (d) 스텝 방향 벡터가 목표 베이스를 향하는지, (e) 페인트 후 미송구 | 발 위치 ±2~3 cm, 손 속도 추정 위해 ≥ 100 fps 권장. "완전 정지"에 **OBR은 수치 기준이 없음** → 임계치(예: 손목 속도 < v₀ for ≥ N ms)는 자체 정의하고 심판 검증 | 재량 문구("naturally associated with his pitch", 의도) 다수, 투수 몸에 가려지는 손, 마운드 경사로 발-판 접촉 오판 | 중간 — "축발 이탈·자유발 모서리 통과·정지 유무"는 기하로 보조 가능, 최종 판정은 심판 |
| 파울/페어 | OBR Definitions "FAIR BALL", "FOUL BALL" | 타구 3D 궤적, 최초 접촉점(지면/야수/펜스), 1·3루 베이스 통과 시 위치, 파울라인·파울폴 기하 | 내야 땅볼: 1·3루 베이스를 지날 때 위치 기준. 외야 플라이: **착지점 또는 야수 최초 접촉점**이 라인 위/안이면 페어(라인은 페어). 폴대 맞으면 페어 | 착지점 ±수 cm. 바운스 순간(접지) 검출이 핵심 | 잔디 위 공 대비 저하, 바운스 시점 모호, 라인 분필 재도포로 기하 변화, 폴대 위쪽 통과 시 관측 손실 | 높음 (기하 판정) |
| 홈런 | OBR 5.05(a)(5)(펜스 넘긴 페어 타구, 250 ft 이상), 5.05(a)(9)(야수 디플렉트), 5.06(b)(4)(A)(4개 베이스) | 타구 3D 궤적, **구장별 펜스 상단 3D 폴리라인 + 파울폴 평면**, 야수 접촉 여부 | 궤적이 펜스 상단 기준면을 페어 영역에서 통과하는지. 야수가 건드린 뒤 넘어가면 (9) 적용 | 공 직경 7.3 cm. 펜스 상단 근처에서 ±3 cm 분기. 공이 시야 밖으로 나가면 **외삽** 필요 | 펜스 상단 맞고 튕김(접촉 검출), 관중 방해(재량), 펜스 측량 오차, 야간 조명 노출 | 높음 (펜스 모델 정확하면) |
| 아웃/세이프 — 포스 | OBR 5.09(b)(6)(주자 또는 다음 베이스가 터치 전에 태그됨); Definitions "FORCE PLAY" | 공-글러브 "확보" 시각 t_ball, 야수 발-베이스 접촉 시각 t_fielder, 주자 발-베이스 접촉 시각 t_runner | `max(t_ball, t_fielder) < t_runner` → 아웃 | **ms·mm 수준**. 주자 9 m/s → 1 ms = 9 mm. ≥ 300 fps 또는 서브프레임 보간. "확보(secure possession)"는 재량 | 글러브 안 공 가림, 흙먼지, 발 접촉 순간의 압축 변형, 다중 카메라 시각 동기 오차(1 ms 이상이면 무의미) | 중간 — 측정은 가능하나 판정 근접(≤ 10 ms)은 사람 확인 |
| 아웃/세이프 — 태그 | OBR 5.09(b)(4)(살아있는 공으로 베이스 벗어난 주자를 태그) | 글러브(공 포함) 3D 위치, 주자 신체 3D 메시/키포인트, 베이스 접촉 상태 | 글러브-신체 접촉 시각 vs 주자 베이스 접촉 시각 | 접촉 판정은 포즈 키포인트로 부족 → 메시 복원(SMPL 계열) 필요. [[04-pose-3d-human]] 참조 | 글러브와 몸의 겹침 깊이 추정 오차, 슬라이딩 시 모션 블러 | 낮음~중간 |
| 체크스윙 | OBR 8.02(c)(하프스윙 어필, 기하 정의 없음); KBO 2026 체크스윙 비디오 판독(배트 끝이 **90° 기준선**을 투수 방향으로 넘으면 스윙) | 배트 3D 포즈(헤드·노브), 필드 고정 기준선, 어필 발생 여부 | KBO: 배트 끝의 기준선 통과 여부. 그립 위치·몸 회전·플레이트 전면 통과는 기준 아님. 번트는 제외 | 배트 헤드 궤적 ±2 cm, 고속(≥ 240 fps) | 배트가 얇고 빨라 검출 실패, 배트 길이 개인차 | 중간 (KBO가 기하 기준을 명문화) |
| 인필드 플라이 | OBR Definitions "INFIELD FLY"; 5.09(a)(5) | 주자 상태(1·2루 또는 만루, 2아웃 미만), 타구 궤적 예측 착지점, 내야수 위치 | 조건 충족 시 "보통의 수비로 잡을 수 있는가" 판단 | 착지점 예측 ±1 m 수준이면 충분 | "ordinary effort"는 재량. 바람·조명 상황 | 낮음 — 상태 조건만 자동, 선언은 심판 |
| 캐치/노캐치, 몸에 맞는 공, 수비·주루 방해 | OBR 5.09(a)(1), 5.09(a)(6), 5.09(a)(7) 등 | 접촉 검출, 공 확보 지속 시간 | 접촉·확보는 측정, 의도는 재량 | — | 접촉 가림 | 낮음 |

### 추적 모듈이 규칙 엔진에 넘겨야 하는 입력 명세

| 입력 | 형식 | 요구 정밀도 | 생산 모듈 | 소비 판정 |
|---|---|---|---|---|
| 공 궤적 | 시간 함수 p(t)=(x,y,z) + 공분산, 릴리스·플레이트 통과·최초 접촉 이벤트 시각 | 플레이트 부근 ≤ 1 cm, 시각 ≤ 1 ms | [[02-ball-detection-tracking-trajectory]] | 스트라이크/볼, 파울/페어, 홈런, 포스 |
| 타자 신장·타석 좌우 | 등록값(cm), 좌/우타 | 등록 DB | 운영 입력 | 스트라이크/볼 |
| 홈플레이트·투수판·베이스·파울라인·폴대·펜스 | 필드 좌표계 3D 모델(버전 번호 포함) | ≤ 1 cm(플레이트·베이스), ≤ 3 cm(펜스 상단) | [[01-camera-calibration-multiview-geometry]] | 전부 |
| 선수 ID·위치 | 트랙 ID, 발 접지점 3D, 역할(투수·포수·주자·야수) | ≤ 5 cm | [[03-player-detection-mot-reid]] | 보크(주자 유무), 인필드 플라이, 포스/태그 |
| 선수 3D 포즈 | 키포인트(발·발목·손목·손), 가능하면 메시 | 발 ≤ 2~3 cm, 손목 속도 추정 가능 fps | [[04-pose-3d-human]] | 보크, 태그, 베이스 접촉 |
| 배트·글러브 | 헤드·노브 3D, 글러브 중심·개폐 상태 | ≤ 2 cm | [[04-pose-3d-human]] | 체크스윙, 포스/태그(확보) |
| 경기 상태 | 이닝·아웃·카운트·주자·점수 | 정확(오류 시 전 판정 오염) | 규칙 엔진 자체 유지 + 운영 보정 | 전부 |

### 이벤트 사전(spotting 클래스) 초안

규칙 엔진의 상태 전이를 유발하는 "시점 이벤트"는 spotting 모델 또는 기하 규칙으로 검출한다. MLB-YouTube 라벨(Ball/Strike/Swing/Hit/Foul/In Play/Bunt/HBP)을 포함하되 더 세분한다.

- 투수: `set_start`, `hands_still_start`, `hands_still_end`, `release`, `pickoff_throw`, `step_off`
- 타자: `swing_start`, `bat_contact`, `check_swing_apex`, `bunt_attempt`, `hbp_contact`
- 공: `plate_cross`, `ground_contact_first`, `fielder_contact_first`, `fence_contact`, `out_of_play`
- 수비: `glove_secure`, `fielder_base_contact`, `tag_contact`, `throw_release`, `throw_receive`
- 주루: `runner_base_contact`, `runner_leave_base`, `slide_start`

이 사전이 곧 라벨링 가이드가 된다. [[05-datasets-benchmarks-synthetic]]의 합성 데이터는 이 이벤트의 **정확한 시각**을 공짜로 준다는 점이 최대 장점이다.

### 상태 기계 스케치

```text
GameState {inning, half, outs, balls, strikes, runners{1B,2B,3B}, score}
PitchCycle:
  PRE_PITCH --(pitcher on rubber, hands together)--> SET
  SET --(hand velocity < v0 for >= N ms)--> SET_STOPPED      # 보크 검사 입력
  SET* --(ball release detected)--> BALL_IN_FLIGHT
  SET* --(throw to base)--> PICKOFF  --> PLAY_LIVE
  BALL_IN_FLIGHT --(plane crossing)--> PLATE_CROSS            # ABS 판정 시점
  PLATE_CROSS --(no contact)--> PITCH_OUTCOME{ball|strike|hbp}
  PLATE_CROSS --(bat contact)--> BATTED_BALL
  BATTED_BALL --(first contact: ground|fielder|fence|stands)--> FIRST_CONTACT  # 파울/페어·홈런
  FIRST_CONTACT --> PLAY_LIVE  --(all runners stopped, ball to pitcher)--> DEAD_BALL
  DEAD_BALL --> PRE_PITCH (GameState 갱신)
```

- 모든 전이는 **이벤트 소싱**으로 append-only 저장. 판정 번복은 새 이벤트로 기록하고 이전 이벤트를 지우지 않는다.
- 파이썬이면 `python-statemachine` 또는 `transitions`로 시작하면 충분하다. 성능 병목은 상태 기계가 아니라 그 앞의 추적이다.

### 심판 보조 시스템(VAR·비디오 판독) 설계 원칙

1. **사람이 최종 판정.** 시스템은 측정값과 권고를 내고, 심판이 확정한다. KBO 2026도 ABS 결과를 "심판에게 전달"하는 구조다.
2. **불확실성을 숫자로 보인다.** 존 경계 1 cm 이내, 포스 플레이 10 ms 이내는 "근접(close)" 플래그를 띄우고 신뢰도를 함께 표시한다.
3. **감사 로그.** 판정마다 원본 프레임 ID, 카메라 세트, 캘리브레이션 버전, 모델 버전, 입력 측정값, 적용 규칙 조항을 남긴다. 번복·이의 시 재계산이 가능해야 한다.
4. **실패 시 폴백.** KBO 피치클락 규정처럼 장비 고장 시 "미적용"을 명시하고, 다음 이닝에서 복구한다. ABS가 죽으면 심판 콜로 즉시 복귀.
5. **판독 횟수·요청 주체를 규칙으로 고정.** MLB ABS 챌린지는 팀당 2회(연장 시 추가), 요청 주체는 타자·투수·포수만, 투구 후 약 2초 내. KBO 체크스윙 판독은 팀당 2회, 번복 시 횟수 소모 없음.

## 2. 기반 논문

| 연도 | 논문 | 저자/기관 | 링크 | 한 줄 요약 | 우리 목표와의 관련 |
|---|---|---|---|---|---|
| 2018 | SlowFast Networks for Video Recognition | Feichtenhofer, Fan, Malik, He (FAIR) | [arXiv](https://arxiv.org/abs/1812.03982) | 느린 경로(공간)+빠른 경로(모션) 이중 스트림 3D CNN | 투구·스윙 분류 백본의 출발점. PySlowFast와 함께 읽기 |
| 2020 | X3D: Expanding Architectures for Efficient Video Recognition | Feichtenhofer (FAIR) | [arXiv](https://arxiv.org/abs/2004.04730) | 축별 확장으로 경량 3D CNN 설계 | 엣지 실시간 행동 분류 후보 |
| 2021 | Is Space-Time Attention All You Need for Video Understanding? (TimeSformer) | Bertasius, Wang, Torresani | [arXiv](https://arxiv.org/abs/2102.05095) | 분할 시공간 어텐션 비디오 트랜스포머 | 트랜스포머 백본 비교 기준 |
| 2022 | VideoMAE | Tong, Song, Wang, Wang (NJU) | [arXiv](https://arxiv.org/abs/2203.12602) | 90%+ 마스킹 자기지도 사전학습 | 라벨 적은 야구 영상으로 백본 사전학습 |
| 2023 | VideoMAE V2: Scaling Video Masked Autoencoders with Dual Masking | Wang 외 (NJU/Shanghai AI Lab) | [arXiv](https://arxiv.org/abs/2303.16727) | 이중 마스킹으로 10억 파라미터 스케일 | 공개 체크포인트가 가장 강한 범용 비디오 특징 |
| 2022 | ActionFormer: Localizing Moments of Actions with Transformers | Zhang, Wu, Li | [arXiv](https://arxiv.org/abs/2202.07925) | 앵커 없는 단일 단계 시간적 행동 구간 검출 | 타석·플레이 구간 분할(TAL)의 기준 모델 |
| 2020 | SoccerNet-v2 | Deliège, Cioppa, Giancola 외 | [arXiv](https://arxiv.org/abs/2011.13367) | 500경기 30만 시간 라벨, action spotting 벤치마크 | 스포츠 spotting 평가 프로토콜(tight/loose mAP) 차용 |
| 2021 | Temporally-Aware Feature Pooling for Action Spotting (NetVLAD++) | Giancola, Ghanem (KAUST) | [arXiv](https://arxiv.org/abs/2104.06779) | 과거/미래 분리 풀링으로 spotting 성능 향상 | 2단계(특징→spotting) 베이스라인 |
| 2022 | Spotting Temporally Precise, Fine-Grained Events in Video (E2E-Spot) | Hong 외 (Stanford) | [arXiv](https://arxiv.org/abs/2207.10213) | 프레임 단위 end-to-end spotting, 1프레임 정밀 | 릴리스·컨택처럼 **1프레임 정밀** 이벤트에 직접 적용 가능 |
| 2024 | T-DEED | Xarles, Escalera, Moeslund, Clapés | [arXiv](https://arxiv.org/abs/2404.05392) | 시간 판별력 강화 인코더-디코더, 정밀 spotting SOTA 계열 | E2E-Spot의 후속, 비교 대상 |
| 2018 | Fine-grained Activity Recognition in Baseball Videos (MLB-YouTube) | Piergiovanni, Ryoo (Indiana) | [arXiv](https://arxiv.org/abs/1804.03247) | 야구 방송 영상 세분 활동 인식 데이터셋·베이스라인 | 야구 전용 공개 데이터셋. 라벨 체계(볼/스트라이크/스윙/히트/파울/번트/HBP)를 그대로 쓸 수 있음 |
| 2023 | Video-LLaMA | Zhang, Li, Bing (DAMO) | [arXiv](https://arxiv.org/abs/2306.02858) | 오디오-비주얼 명령 튠 비디오 LLM | 하이라이트 자동 해설·QA 보조. 판정에는 쓰지 않음 |
| 2025 | Qwen2.5-VL Technical Report | Bai 외 (Alibaba) | [arXiv](https://arxiv.org/abs/2502.13923) | 장시간 비디오 이해·절대 시간 인코딩 | 오픈 가중치 VLM으로 플레이 설명 생성 실험 |
| 2018 | Generating Multi-Agent Trajectories using Programmatic Weak Supervision | Zhan, Zheng, Yue, Sha, Lucey | [arXiv](https://arxiv.org/abs/1803.07612) | NBA 트래킹으로 다중 에이전트 궤적 생성 | 선수 행동 모델(수비 이동) 생성의 원형 |
| 2023 | TacticAI: an AI assistant for football tactics | Wang 외 (DeepMind/Liverpool) | [arXiv](https://arxiv.org/abs/2310.10553) | 트래킹 기반 세트피스 예측·대안 제안 | "추적 → 전술 what-if" 디지털 트윈 응용의 모범 |
| 2024 | SportsNGEN | Thorpe 외 | [arXiv](https://arxiv.org/abs/2403.12977) | 트랜스포머로 선수·공 트래킹 시퀀스 지속 생성 | 시뮬레이터의 에이전트 행동 생성기 |
| 2024 | Digital twins in sport: Concepts, Taxonomies, Challenges and Practical Potentials | Hliš, Fister, Fister Jr. | [arXiv](https://arxiv.org/abs/2407.11990) | 스포츠 디지털 트윈 개념·분류 서베이 | 우리 디지털 트윈 단계 정의(재생→what-if→예측)의 어휘 |
| 2020 | NeRF | Mildenhall 외 (Berkeley/Google) | [arXiv](https://arxiv.org/abs/2003.08934) | 신경 복사장으로 뷰 합성 | 자유시점 리플레이의 이론 기초 |
| 2023 | 3D Gaussian Splatting for Real-Time Radiance Field Rendering | Kerbl, Kopanas, Leimkühler, Drettakis (Inria) | [arXiv](https://arxiv.org/abs/2308.04079) | 가우시안 기반 실시간 뷰 합성 | 정적 구장 배경 자유시점 |
| 2023 | 4D Gaussian Splatting for Real-Time Dynamic Scene Rendering | Wu, Yi 외 (HUST) | [arXiv](https://arxiv.org/abs/2310.08528) | 동적 장면 가우시안 스플래팅 | 선수 움직임 포함 자유시점 리플레이의 다음 단계 |

읽는 순서: 백본(SlowFast → X3D → TimeSformer → VideoMAE/V2) → 시간 검출(ActionFormer → SoccerNet-v2 → NetVLAD++ → E2E-Spot → T-DEED) → 야구(MLB-YouTube) → VLM(Video-LLaMA → Qwen2.5-VL) → 시뮬레이션(Zhan → TacticAI → SportsNGEN → 디지털 트윈 서베이) → 렌더링(NeRF → 3DGS → 4DGS).

## 3. 구현 레포·도구

| 이름 | 링크 | 언어 | 라이선스 | 상태(최근 커밋/스타) | 용도 | 비고 |
|---|---|---|---|---|---|---|
| mmaction2 | https://github.com/open-mmlab/mmaction2 | Python | Apache-2.0 | ★5.2k, v1.2.0(2023-10) | 행동 인식·TAL·spotting 통합 프레임워크 | 모델 동물원 가장 넓음. 커밋 둔화 |
| PySlowFast | https://github.com/facebookresearch/SlowFast | Python | Apache-2.0 | ★7.4k | SlowFast/X3D/MViT 공식 | 공식 체크포인트 |
| VideoMAEv2 | https://github.com/OpenGVLab/VideoMAEv2 | Python | MIT | ★830, 체크포인트 HF 이전(2024-09) | 사전학습 백본 | v1 레포(MCG-NJU/VideoMAE)는 CC BY-NC 4.0 — 상용 주의 |
| actionformer_release | https://github.com/happyharrycn/actionformer_release | Python | MIT | ★578 | TAL 공식 구현 | THUMOS/ActivityNet 설정 포함 |
| sn-spotting | https://github.com/SoccerNet/sn-spotting | Python | 레포 내 LICENSE 확인 필요 | ★105 | SoccerNet action spotting 베이스라인·평가 | 평가 코드(tight/loose mAP) 재사용 |
| spot (E2E-Spot) | https://github.com/jhong93/spot | Python | BSD-3 | ★88 | 프레임 정밀 spotting 공식 | 테니스·피겨·축구 설정 → 야구로 이식 |
| T-DEED | https://github.com/arturxe2/T-DEED | Python | GPL-3.0 | ★39 | 정밀 spotting 공식 | GPL — 제품 코드 혼합 주의 |
| mlb-youtube | https://github.com/piergiaj/mlb-youtube | Python | 미표기 | ★102 | MLB-YouTube 데이터셋 스크립트 | 유튜브 영상 ID 기반, 다운로드 가능 여부 변동 |
| python-statemachine | https://github.com/fgmacedo/python-statemachine | Python | MIT | ★1.3k | 규칙 엔진 상태 기계 | 선언적 전이, 다이어그램 생성 |
| transitions | https://github.com/pytransitions/transitions | Python | MIT | ★6.6k, v0.9.4 | 규칙 엔진 상태 기계(대안) | 계층 상태·비동기 지원 |
| Baseball-Flight-Calculator (UMBA) | https://github.com/AndRoo88/Baseball-Flight-Calculator | Python | MIT | ★19 | 투구 비행 RK4 시뮬레이터(Magnus·심 효과) | Alan Nathan 스프레드시트 기반. 물리 시뮬레이터 시작점 |
| pybaseball | https://github.com/jldbc/pybaseball | Python | MIT | ★1.7k | Statcast 투구·타구 데이터 수집 | 우리 궤적 추정값의 외부 검증 레퍼런스 |
| ml-agents | https://github.com/Unity-Technologies/ml-agents | C#/Python | Apache-2.0 | ★19.8k | Unity 에이전트 기반 시뮬·RL | 선수 행동 에이전트 학습 환경 뼈대 |
| gaussian-splatting | https://github.com/graphdeco-inria/gaussian-splatting | Python/CUDA | 레포 LICENSE.md 확인(연구용 제한) | ★24.3k | 3DGS 공식 | 구장 정적 배경 재구성 |
| 4DGaussians | https://github.com/hustvl/4DGaussians | Python/CUDA | Apache-2.0 | ★4.0k | 동적 장면 4DGS 공식 | 선수 포함 리플레이 실험 |
| nerfstudio | https://github.com/nerfstudio-project/nerfstudio | Python | Apache-2.0 | ★12.1k | NeRF/3DGS 실험 프레임워크 | 다중 카메라 입력 파이프라인 재사용 |

보조 도구(표 외): Alan Nathan Trajectory Calculator(Excel, 타구 전용 2D, 3D 버전 준비 중) — http://baseball.physics.illinois.edu/trajectory-calculator-new.html ; Google Research Football(아카이브됨, RL 환경 참고) — https://github.com/google-research/football ; Gemini(비디오 이해 상용 API) — https://deepmind.google/models/gemini/ .

## 4. 데이터셋·벤치마크

| 이름 | 링크 | 규모 | 라벨 종류 | 라이선스 | 비고 |
|---|---|---|---|---|---|
| MLB-YouTube | https://github.com/piergiaj/mlb-youtube | 분할 클립 4,290(하드 네거티브 2,983 포함), 연속 클립 2,128(1~2분, 15k+ 인스턴스) | 멀티라벨 9종: No Activity, Ball, Strike, Swing, Hit, Foul, In Play, Bunt, Hit by Pitch | 미표기(유튜브 영상) | 번트 24·HBP 14개로 극소. 방송 단일 시점 |
| SoccerNet (v2 포함) | https://www.soccer-net.org/ | 550 전경기, 30만+ 시간 라벨, 100만+ 공간 라벨 | action spotting, ball action spotting, 트래킹, 캘리브레이션 등 13과제 | 연구용 | spotting 평가 프로토콜·베이스라인 차용 |
| Kinetics-400 | https://arxiv.org/abs/1705.06950 | 40만 클립, 400 클래스 | 클립 분류 | 유튜브 | 백본 사전학습 표준. 야구 클래스 일부 포함 |
| FineGym | https://arxiv.org/abs/2004.06704 | 체조, 계층 라벨 | 세분 동작·시간 구간 | 연구용 | 세분 동작 평가 설계 참고 |
| MultiSports | https://arxiv.org/abs/2105.07404 | 4종목 다인 시공간 라벨 | 선수별 action tube | 연구용 | 다인 동시 행동(주자+야수) 평가 참고 |

야구 자체 데이터는 없다고 봐야 한다. 규칙 판정 학습·검증용 데이터는 [[05-datasets-benchmarks-synthetic]]의 합성 파이프라인 + Statcast(pybaseball) 외부 검증 조합으로 만든다.

## 5. 실전 팁과 한계

**비전으로 판정 가능한 것 vs 심판 재량이 남는 것**

| 완전 자동 후보(기하·시간) | 보조 정보 제공(측정 가능, 판정은 재량) | 자동화 부적합(의도·맥락) |
|---|---|---|
| 스트라이크/볼, 파울/페어 착지점, 홈런 펜스 통과, 베이스 접촉 시각, 체크스윙(KBO 기하 기준) | 포스/태그 근접 플레이, 보크 중 축발 이탈·자유발 모서리·정지 유무, 인필드 플라이 조건 충족 | 수비·주루 방해, 고의 낙구, 구심 시야 방해, "속이려는 동작", 관중 방해 |

- 재량 조항에는 **"판정하지 않는다"가 기능**이다. 측정값만 올리고 결론 필드는 비운다.

**판정 지연 허용치**
- 자동 콜(스트라이크/볼)은 포수 포구 직후 심판이 콜하는 타이밍에 맞춰야 한다. 자체 설계 목표는 **플레이트 통과 후 1초 미만**에 심판 이어폰 전달(KBO ABS는 "트래킹 시스템이 판정을 심판에게 전달"하는 구조로 확인됨. 공식 지연 수치는 미확인).
- 챌린지형은 여유가 있다. MLB ABS 챌린지는 2025 스프링캠프에서 **평균 13.8초**, 요청은 투구 후 약 2초 내.
- 지연 예산 배분 예: 캡처+전송 100 ms → 검출·삼각측량 200 ms → 궤적 피팅·평면 교차 50 ms → 규칙 엔진 10 ms → 표시 100 ms. 추적 쪽([[02-ball-detection-tracking-trajectory]])이 예산의 대부분을 쓴다.

**정밀도 현실**
- 존 경계 1 cm는 카메라 캘리브레이션([[01-camera-calibration-multiview-geometry]])이 1 cm 이내여야 한다는 뜻이다. 플레이트 좌표가 흔들리면 모든 판정이 흔들린다. 매 이닝 플레이트 기준 재확인 루틴을 넣는다.
- 포스 플레이 ms 판정은 **카메라 간 시각 동기(≤ 1 ms)** 가 선행 조건이다. 소프트웨어 동기(NTP)는 부족하고 하드웨어 트리거가 필요하다.
- 타자 신장은 등록값을 쓰되, 신발·자세 변화는 무시한다(KBO·MLB 모두 비율 기반). 등록값 오류는 시스템이 아니라 운영 문제라는 점을 로그에 남긴다.

**오판 시 책임·감사 로그**
- 책임 소재를 명확히 하려면 "시스템 권고"와 "심판 확정"을 **다른 이벤트**로 기록한다. 번복은 세 번째 이벤트.
- 로그 필수 필드: 이벤트 ID, 경기 상태 스냅숏, 입력 측정값과 공분산, 사용 카메라 ID 집합, 캘리브레이션 버전, 모델 해시, 적용 규칙 조항, 신뢰도, 권고, 확정자, 타임스탬프(UTC, 카메라 클럭 오프셋 포함).
- 원본 프레임은 판정 전후 ±2초를 보존한다. 저장 비용보다 재판독 불가능의 비용이 크다.
- 장애 폴백을 규정으로 미리 적는다(KBO 피치클락 "장비 고장 시 미적용, 수리 후 다음 이닝 초부터 재적용"이 좋은 선례).

**행동 인식 쪽 흔한 실패**
- MLB-YouTube 같은 방송 단일 시점 데이터로 학습한 모델은 우리 다중 고정 카메라 시점에서 성능이 급락한다. 자체 시점 데이터로 재학습이 필수.
- spotting 평가에서 loose tolerance만 보면 릴리스·컨택 오차 10프레임도 정답으로 잡힌다. **tight(1~2프레임) mAP를 주 지표**로 둔다.
- 번트·HBP처럼 희귀 이벤트는 분류기가 아니라 규칙 엔진(배트 속도 낮음 + 접촉 / 공-신체 접촉)으로 잡는 편이 안정적이다.

**판정 엔진 평가 프로토콜(권장)**
- 이벤트 시각 정확도: 릴리스·컨택·접지는 tight tolerance(1~2 프레임) mAP. SoccerNet 평가 코드를 δ만 바꿔 재사용.
- 기하 판정 정확도: 스트라이크/볼은 심판 콜이 아니라 **외부 트래킹(Statcast 등) 좌표**와 비교. 심판 콜은 정답이 아니다.
- 근접 플레이 보고율: 포스/태그에서 "근접" 플래그가 뜬 비율과 그중 심판 번복 비율을 따로 본다. 플래그가 너무 적으면 과신, 너무 많으면 무용.
- 상태 일관성: 경기 종료 후 규칙 엔진의 최종 스코어·아웃 수가 공식 기록과 일치하는지. 하나라도 틀리면 어느 전이에서 갈라졌는지 이벤트 로그로 역추적.
- 지연: 플레이트 통과 → 판정 표시까지의 p50/p99. 평균이 아니라 p99를 운영 기준으로.

**시뮬레이션·디지털 트윈 단계**
1. 재생(replay): 추적 데이터 → Unity/Unreal 씬에 선수·공 리깅. 여기까지는 데이터 포맷 문제.
2. 물리 보간: 공은 UMBA식 RK4(드래그·Magnus)로 관측 사이를 채운다. 야수 이동은 측정값 우선.
3. what-if: 수비 위치를 바꾸면 결과가 어떻게 바뀌는지. 타구 분포 모델 + 수비수 도달 모델 필요. 야구 수비 위치 최적화는 Sloan 2026 Melville 외(게임이론) 같은 선행 연구가 있고, 강화학습 적용 사례는 이번 조사에서 확인하지 못했다.
4. 에이전트: SportsNGEN·Zhan 2018 계열 생성 모델을 야구 트래킹에 재학습. 공개 야구 트래킹이 없어 자체 데이터 축적 뒤에나 가능.
5. 자유시점: 정적 배경은 3DGS로 미리 만들고, 선수는 4DGS 또는 메시 기반으로 합성. 실시간은 아직 멀다.

## 6. 우리 파이프라인에서의 위치

```text
[[02-ball-detection-tracking-trajectory]] 공 3D 궤적(시간 함수) ─┐
[[03-player-detection-mot-reid]] 선수 ID·3D 위치        ├─> 이벤트 검출(spotting) ─> 규칙 엔진(상태 기계) ─> 판정+신뢰도+감사 로그 ─> 심판 UI / 방송 / [[07-commercial-systems-architecture-deployment]] 배포
[[04-pose-3d-human]] 선수·배트·글러브 3D 포즈 ┘            │
[[01-camera-calibration-multiview-geometry]] 필드·펜스·플레이트 기하 ──────────────┘
                                     └─> 시뮬레이터(재생·what-if·자유시점) ─> 코칭·팬 서비스
```

- 입력: [[01-camera-calibration-multiview-geometry]](플레이트·파울라인·펜스 3D 모델), [[02-ball-detection-tracking-trajectory]](궤적 함수와 공분산), [[03-player-detection-mot-reid]](누가 어디에), [[04-pose-3d-human]](발·손·배트·글러브).
- 출력: 판정 이벤트 스트림(이벤트 소싱), 경기 상태, 시뮬레이터 입력 포맷.
- 평가 데이터와 합성 데이터는 [[05-datasets-benchmarks-synthetic]], 운영·지연·장비는 [[07-commercial-systems-architecture-deployment]].

## 7. 다음에 읽을 것 / 미확인 사항

- KBO 「공식야구규칙」 원문 PDF 직접 링크 `(미확인)` — 규정·자료실(https://www.koreabaseball.com/Kbo/Board/Ebook/EbookPublication.aspx)은 접근됐지만 목록이 렌더되지 않음. 2026 주요 규정 페이지(https://www.koreabaseball.com/Kbo/League/GameManage2026.aspx)로 대체. 이 페이지 본문(55.75/27.04)과 도표(56.35/27.64)가 불일치 — 본문을 신뢰하고 KBO에 확인 필요.
- MLB ABS 공식 보도자료(2025-09) `(미확인, HTTP 406)` — mlb.com 뉴스(2026-04-13)로 대체 확인.
- ABS Hawk-Eye 카메라 대수(12대 설) `(미확인)`.
- ABS 자동 콜 지연 공식 수치 `(미확인)` — 본문의 "1초 미만"은 자체 설계 목표.
- MLB Replay Review Regulations(비디오 판독 규정) 원문 `(미확인)`. OBR 본문에는 Replay Review가 언급만 됨.
- Unity/Unreal 기반 오픈소스 야구 시뮬레이션 레포 `(미확인)` — 검색에서 적합한 공개 레포 없음. ml-agents + UMBA 조합으로 자체 구축 가정.
- 강화학습 기반 야구 수비 위치 최적화 논문 `(미확인)` — 게임이론·정수계획 접근(Sloan 2026 Melville 외, https://www.sloansportsconference.com/research-papers/optimizing-baseball-fielder-positioning-with-consideration-for-adaptable-hitters 확인)만 발견.
- Alan Nathan 투구(pitched ball) 궤적 계산기 — 현재 공개 Trajectory Calculator는 타구 전용 2D. 3D 버전 "준비 중" 문구만 확인.
- 추가로 읽을 것(확인됨): SoccerNet v1(https://arxiv.org/abs/1804.04527), VideoChat(https://arxiv.org/abs/2305.06355), Game Plan: What AI can do for Football(https://arxiv.org/abs/2011.09192), Simulating Tracking Data to Advance Sports Analytics Research(https://arxiv.org/abs/2503.19809), KBO 2025 ABS 존 조정 보도(https://www.dailian.co.kr/news/view/1437206/ , https://sports.khan.co.kr/article/202412041831003/amp), KBO 2025 체크스윙 퓨처스 시범·피치클락 보도(https://osen.co.kr/article/G1112468633), WBSC 2025-2026 규칙 발표(https://worldbaseball.com/news/wbsc-official-rules-of-baseball-new-edition-published-for-2025-2026-season).

### 공식 규칙 출처(확인)

| 문서 | 링크 | 비고 |
|---|---|---|
| MLB Official Baseball Rules 2026 Edition | https://mktg.mlbstatic.com/mlb/official-information/2026-official-baseball-rules.pdf | 192쪽. 본문 조항 번호는 이 PDF에서 추출. 2025판: https://mktg.mlbstatic.com/mlb/official-information/2025-official-baseball-rules.pdf |
| MLB Rules 안내 페이지 | https://www.mlb.com/glossary/rules | PDF 링크 제공 |
| MLB ABS 챌린지 설명(2026-04-13) | https://www.mlb.com/news/abs-challenge-system-mlb-2026 | 존 53.5%/27%, 17 in, 팀당 2회, 평균 13.8초 |
| KBO 2026 주요 규정·규칙 | https://www.koreabaseball.com/Kbo/League/GameManage2026.aspx | ABS 존, 체크스윙 판독, 피치클락, 비디오 판독 |
| WBSC Official Rules of Baseball 2025-2026 (영문 PDF) | https://static.wbsc.org/uploads/federations/0/cms/documents/d3d36a7c-4a8a-1cca-adc1-d4edff1efc30.pdf | 메타데이터 제목 "2025-2026_Baseball_Official_Rules_A4" 확인 |

## 출처 확인 로그

- 2026-10-27: WebFetch로 접근 확인 — 논문 arXiv 20편(표) + 추가 5편(SoccerNet v1, VideoChat, Game Plan, Simulating Tracking Data, Kinetics·FineGym·MultiSports 포함 시 8편), 레포 16개(표) + 2개(VideoMAE v1, google-research/football), 규칙 문서 5건(MLB 2026 PDF 본문 추출 포함), 뉴스·보조 페이지 7건. **확인 합계 58건.**
- 미확인 8건: KBO 공식야구규칙 PDF 직접 링크, MLB ABS 보도자료(406), Hawk-Eye 카메라 대수, ABS 자동 콜 지연 수치, MLB Replay Review Regulations, Unity/Unreal 야구 시뮬 공개 레포, RL 수비 위치 논문, Nathan 투구 궤적 3D 계산기.
- 주의: GitHub 스타 수는 당일 페이지 표시값. 최근 커밋 날짜는 WebFetch 결과에 노출되지 않아 생략. QwenLM/Qwen2.5-VL은 Qwen3-VL 레포로 리다이렉트됨.
