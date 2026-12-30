# 상용 시스템 분석 · 시스템 아키텍처 · 실시간 엣지 배포 · 하드웨어

> 한 줄 요약: Hawk-Eye, Statcast, TrackMan, PITCHf/x, KBO PTS 같은 상용 판정·추적 시스템이 **공개 자료 기준으로** 어떻게 만들어졌는지 역분석하고, 우리가 만들 "다중 카메라 → 3D 추적 → 규칙 판정 → 출력" 파이프라인의 참조 아키텍처, 하드웨어, 배포·운영 방법을 정리한다.

## 1. 개요와 핵심 개념

- **상용 판정 시스템의 공통 골격**: 고정 카메라 N대(또는 레이더) → 프레임 타임스탬프 동기화 → 2D 검출(공·관절) → 다시점 삼각측량 또는 운동방정식 피팅 → 3D 궤적 → 규칙 모델(스트라이크 존, 라인, 오프사이드)과 교차 판정 → 심판·방송·앱 출력.
- **두 가지 3D 복원 방식**
  - *동기 삼각측량*: 같은 시각의 2대 이상 카메라에서 공을 찾아 광선 교차 (Hawk-Eye 특허 WO0141884 방식).
  - *비동기 운동방정식 피팅*: 카메라 동기 없이 각 카메라의 (시각, 픽셀) 관측을 등가속도 모델에 최소제곱 피팅 (PITCHf/x 9P 모델, Sportvision 특허 US8335345). 카메라 2대로도 동작하지만 피팅 모델이 물리를 단순화함.
- **레이더 vs 광학**: 도플러 레이더는 속도·회전은 직접 재지만 위치 분해능이 낮고 약한 타구·우천에 약함. 광학은 위치·자세·배트까지 보이지만 카메라 수, 동기, 캘리브레이션 부담이 크다. MLB가 2020년 TrackMan→Hawk-Eye로 간 이유가 바로 이 트레이드오프다.
- **"정확도"는 한 숫자가 아니다**: 투구 위치 오차(mm), 타구 추적률(%), 관절 위치 오차(mm), 판정 오류율(%)이 서로 다른 지표다. 비교표에서 어떤 지표인지 항상 명시한다.
- **판정 시스템의 안전 축**: 자동 판정은 항상 "사람이 최종 책임"인 구조(챌린지·리뷰어·이어피스) 위에 올라간다. 지연 예산보다 **폴백과 감사 로그**가 먼저다.

## 2. 상용 시스템 분석 (공개 자료 기준)

### 2.1 시스템별 요약

| 시스템 | 센서·구성(공개 자료) | 공개 수치 | 근거 링크 | 우리 목표와의 관련 |
|---|---|---|---|---|
| **Hawk-Eye (Sony)** – 테니스 ELC | 코트 주위 고정 카메라 8~10대(2013 ITF 보고서), 50/60 Hz, 카메라마다 전용 PC, 격리 유선망, 운영자 2~3명 | 광고 오차 2.6 mm / 사이트 주장 3.6 mm (Wikipedia 인용) | [ITF PAT 승인보고서 PDF](https://www.itftennis.com/media/6216/pat-13-002-pat-approval-report-hawk-eye-rev-6.pdf), [Wikipedia](https://en.wikipedia.org/wiki/Hawk-Eye), [officiating](https://www.hawkeyeinnovations.com/officiating) | "카메라 1대 = PC 1대 → 중앙 PC가 3D 복원" 구조가 가장 단순한 실전 토폴로지 |
| **Hawk-Eye** – MLB Statcast 2020~ | 구장당 12대. 5대 고속(투구·배트, 2023년 100→300 fps), 7대 선수·타구. 2020 발표 당시 투구용 5대(홈 뒤 4 + 중견 1), 100~500 fps 4K | MLB 주장: 오차 1~2 in → "0.1 in 근접 기대" (검증된 수치 아님) | [MLB 용어집](https://www.mlb.com/glossary/statcast), [Close Call Sports 2020](https://www.closecallsports.com/2020/07/mlb-announces-replay-improvements-hawk.html), [ESPN 2019](https://www.espn.com/mlb/story/_/id/26753650/robo-umps-not-fast-here-mlb-technology-upgrade-means) | 우리 목표의 상한 레퍼런스. 고속 소수 + 광각 다수 분리 설계 |
| **Hawk-Eye** – MLB ABS 챌린지 2026 | 12대 카메라, T-Mobile 5G 사설망, 챌린지 처리 약 15초, 존 = 홈플레이트 폭 17 in × 키의 27~53.5 % | 2025 ST: 경기당 챌린지 4회, 성공률 약 50 % | [SVG 2025-09](https://www.sportsvideo.org/2025/09/23/mlb-greenlights-automated-ball-strike-abs-system-for-2026-season/) | 규칙 엔진 입력(존 정의)과 "사람이 요청해야 작동" 폴백 설계의 교과서 |
| **Hawk-Eye SkeleTRACK** – NPB | 12구장 × 8대(투수·타자용 4대 300 fps + 전체 필드 4대), 29개 골격점, 2024 전 구장 완료 | 정확도 미공개 | [NPB 페이지](https://hawkeyeinnovations.com/npb), [기사](https://www.hawkeyeinnovations.com/news/4457223/one-data-foundation-new-fan-experiences-hawkeye-and-the-future-of-japanese-baseball) | 8대로 투구+타격+필드 전체를 커버한 "중간 규모" 구성. 우리 1차 목표에 가장 가까움 |
| **MLB Statcast 2015~2019** | TrackMan 도플러 레이더 + 선수 추적 카메라. 2017년 PITCHf/x를 공식 구속 측정에서 대체 | 타구 10개 중 9개만 추적(MLB 설명) → 전환 이유 | [SABR/Sarris](https://sabr.org/latest/sarris-mlb-moving-from-trackman-to-hawk-eye-tracking-system/), [Wikipedia Statcast](https://en.wikipedia.org/wiki/Statcast), [Baseball Savant](https://baseballsavant.mlb.com/) | 레이더 단독의 한계(약한 타구·내야 플라이) 사례. Savant는 라벨·검증용 공개 데이터 |
| **TrackMan** (V3 Game Tracking, B1) | 10.5 GHz + 24 GHz CW 도플러 레이더 2기 + 레이더 동기 고속 광학("OERT") | 수치 미공개("high accuracy") | [baseball](https://www.trackman.com/baseball), [B1 tech specs](https://www.trackman.com/baseball/Portable-B1/tech-specs) | 레이더+광학 하이브리드의 현실. 스핀축·회전수는 레이더가 유리 |
| **KinaTrax** (Sony/Hawk-Eye 산하) | 관중석에 다수 카메라, 275~300 fps, 약 350 ft 거리, 20개 관절 3D, 초기 테스트 8대 | 2026 JSS 논문: 관절 위치 오차 56.6 ± 9.4 mm (마커 기준) | [biomechanics](https://www.hawkeyeinnovations.com/biomechanics), [EAV 2017](https://www.edge-ai-vision.com/2017/10/using-markerless-motion-capture-to-win-baseball-games-a-presentation-from-kinatrax/), [TechGraphs 2015](https://techgraphs.fangraphs.com/kinatrax-gives-rays-in-game-markerless-motion-capture-data/), [Aguinaldo 2026](https://scholars.uky.edu/en/publications/assessing-the-accuracy-of-in-stadium-and-portable-multi-camera-ma/) | 마커리스 3D 포즈의 실전 정확도 기준값. 보크·투구 동작 판정 정밀도 설계에 직결 |
| **PITCHf/x (Sportvision→SMT)** | 카메라 2대, 1/60 s 간격, 9-파라미터 등가속도 피팅. 비동기 카메라 특허 | Nathan 통계 연구가 피팅 오차 분석 | [Nathan 페이지](http://baseball.physics.illinois.edu/pitchtracker.html), [Pendleton 9P PDF](http://baseball.physics.illinois.edu/PitchFX_9P_Model-4.pdf), [US8335345](https://patents.google.com/patent/US8335345B2/en) | 최소 구성(2대)으로 투구 궤적을 만든 선례. 우리 MVP 설계의 하한 |
| **Yakkertech (Magnus)** | 광학 볼 트래킹, 대학·고교·훈련장 | 수치 미공개 | [seemagnus.com](https://seemagnus.com/) | "Statcast급 광학을 저가로" 포지셔닝. 시장 참고 |
| **Pixellot DoublePlay** | 홈 뒤 + 중견 2개 멀티카메라 유닛, 자동 앵글 전환, MLB Draft League 17개 구장 | 추적 정확도 비공개 | [baseball](https://www.pixellot.tv/sports/baseball/), [SVG 2021](https://www.sportsvideo.org/2021/07/07/mlb-taps-pixellots-live-streaming-solutions-for-draft-league-appalachian-league-broadcasts/) | 무인 중계 파이프라인(캡처→스티칭→AI 연출→OTT) 구조 참고 |
| **Veo Cam 3** | 단일 유닛 AI 팔로우캠, Wi-Fi/5G 스트리밍 | 추적 정확도 비공개 | [veo.com](https://www.veo.com/) | 저가 단일 카메라 엣지 제품의 UX 기준 |
| **Second Spectrum (Genius Sports)** | 광학 선수 추적, Premier League(Football DataCo), 골격 추적 | 수치 미공개 | [geniussports.com](https://www.geniussports.com/) | 리그 단위 광학 선수 추적·데이터 라이선스 모델 |
| **Stats Perform (Opta)** | 1981 STATS + 2007 Perform → 2019 합병, 2015~ AI 투자 | – | [Wikipedia](https://en.wikipedia.org/wiki/Stats_Perform) | 이벤트 데이터 표준(Opta)이 규칙 이벤트 스키마 설계 참고 |
| **Catapult** | 웨어러블(Vector) + 영상 분석(Pro Video), 야구 포함 | – | [catapult.com](https://www.catapult.com/) | 광학 추적의 검증용 GT(웨어러블 GPS/IMU) 소스 가능성 |
| **스포츠투아이 PTS / KBO ABS** | 2024 세계 최초 1군 ABS. 개막 전 9구장 3D 스캔·캘리브레이션·레지스트레이션, 경기 4시간 전 점검, 심판 이어피스 전달 | KBO 공식 테스트(2024-04): 피칭머신+폼보드 실측 대비 평균 좌우 4.5 mm·상하 4.4 mm(구장별 2.5~6.7 mm). 칼럼 인용: 2024 55,026구 중 21구 오판(99.96 %) | [KBO 보도자료](https://www.koreabaseball.com/MediaNews/Notice/View.aspx?bdSe=10048), [노컷뉴스 2024](https://www.nocutnews.co.kr/news/6136307), [ddaily 칼럼](https://www.ddaily.co.kr/page/view/2026061111040644474), [arXiv 2407.15779](https://arxiv.org/abs/2407.15779) | 국내 구장 환경·운영 절차의 직접 레퍼런스. 존 정의(중간면+끝면, 끝면 1.5 cm 하향, 좌우 +2 cm) 그대로 규칙 엔진 테스트 케이스로 |

### 2.2 비교표

| 시스템 | 센서 | 카메라 수 | fps | 공개 정확도(지표) | 지연 | 비용대 | 비고 |
|---|---|---|---|---|---|---|---|
| Hawk-Eye 테니스 ELC | 광학 | 8~10 | 50/60 (2013) | 3.6 mm 평균(공 위치, 사측 주장) | 리플레이 수 초 | 리그급(비공개) | 운영자 2~3명 |
| Hawk-Eye MLB Statcast | 광학 | 12 (5 고속 + 7 광각) | 300 / 100 | "0.1 in 근접 기대"(투구 위치, MLB 주장) | 실시간 데이터 | 리그급(비공개) | 4K |
| Hawk-Eye MLB ABS 2026 | 광학 | 12 | – | 공개 없음 | 챌린지 ~15 s | 리그급 | 5G 사설망 |
| Hawk-Eye NPB SkeleTRACK | 광학 | 8 (4+4) | 300 / – | 공개 없음 | 준실시간 3D | 리그급 | 29 골격점 |
| TrackMan V3/B1 | 레이더 2기 + 광학 | 1 유닛 | – | 공개 없음 | 실시간 | 수천~수만 달러 (추정) | 10.5/24 GHz |
| KinaTrax | 광학 | 다수(초기 8) | 275~300 | 관절 56.6 mm (JSS 2026) | 수 초(포털) | 구장급(비공개) | 350 ft |
| PITCHf/x | 광학 | 2 | 60 | Nathan 통계 분석(수치는 논문 참조) | 실시간 | 단종 | 9P 피팅 |
| Pixellot DoublePlay | 광학 멀티유닛 | 2 유닛 | – | 해당 없음(중계) | 라이브 스트림 | CaaS(비공개) | 무인 연출 |
| Veo Cam 3 | 광학 1유닛 | 1 | – | 해당 없음(중계) | 라이브 | 소비자급(가격 페이지 비표시) | 구독형 |
| KBO ABS (PTS) | 광학 | 공식 미공개(칼럼: 3대) | – | 4.5/4.4 mm 평균(폼보드 실측, KBO 공식) | 심판 즉시 전달 | 리그급(비공개) | 9구장 |

- "비용대"는 공개 가격이 거의 없다. 리그급 계약은 모두 비공개. (추정) 표시 외 숫자는 넣지 않았다.
- 정확도는 **지표가 서로 다르다**(공 위치 mm / 관절 mm / 판정 오류율). 같은 열에 있다고 비교하면 안 된다.

### 2.3 특허·논문·기술문서 (읽는 순서)

| 연도 | 문서 | 저자/기관 | 링크 | 한 줄 요약 | 우리 목표와의 관련 |
|---|---|---|---|---|---|
| 2001 | GB 2357207 A "Ball tracking and trajectory prediction" | Sherry, Hawkins / Roke Manor | [Google Patents](https://patents.google.com/patent/GB2357207A/en) | 카메라 4대 이상(여유), 색 비의존 공 검출, 궤적 예측으로 LBW 판정. 상태: 철회 | Hawk-Eye 원형. "여유 카메라 1대"가 가림 폴백 |
| 2001 | WO 01/41884 A1 "Video processor systems for ball tracking in ball games" | Sherry, Hawkins / Roke Manor | [Google Patents](https://patents.google.com/patent/WO2001041884A1/en) | 고정 카메라 ≥4, 경기장 모델 + 규칙 저장소, 2대 이상에서 3D 위치 → 규칙 위반 검출 | "경기장 모델 + 규칙 저장소"가 우리 규칙 엔진 설계와 동일 구조 |
| 2003 | "Hawk-Eye tennis system" | N. Owens / VIE 2003 | [Crossref DOI](https://chooser.crossref.org/?doi=10.1049%2Fcp%3A20030517) | 초기 시스템 설계 고려사항 | 원문 접근은 IEEE 1341323 (본문 미확인) |
| 2008 | "A Statistical Study of PITCHf/x Pitched Baseball Trajectories" | A. Nathan / UIUC | [PDF](http://baseball.physics.illinois.edu/MCAnalysis.pdf) | 2대 카메라 60 Hz, 9P 등가속도 피팅의 타당성과 측정 잡음 전파 분석 | 2대 MVP의 오차 예산을 세울 때 그대로 재사용 |
| 2010 | "What the Heck is PITCHf/x?" | M. Fast / THT Annual | [PDF](http://baseball.physics.illinois.edu/FastPFXGuide.pdf) | 구장당 카메라 한 쌍, 2006 ALDS 데뷔, 데이터 필드 설명 | 데이터 스키마(릴리스, pfx_x/z, 플레이트 좌표) 참고 |
| 2011 | "Pitch f/x Nine Parameter Trajectory Model Fitting" | R. Pendleton / Sportvision | [PDF](http://baseball.physics.illinois.edu/PitchFX_9P_Model-4.pdf) | 2대 카메라 블롭 → 왜곡 보정 → 9P 최소제곱 피팅 수식 | 비동기 카메라 궤적 피팅 구현 레퍼런스 |
| 2012 | US 8,335,345 "Tracking an object with multiple asynchronous cameras" | White, Alt / Sportvision | [Google Patents](https://patents.google.com/patent/US8335345B2/en) | 동기 신호 없는 카메라들의 (시각, 픽셀) 관측으로 운동방정식 계수 해석 | 하드웨어 트리거 없이 시작할 때의 근거 |
| 2013 | ITF PAT-13-002 Hawk-Eye 승인 보고서 | ITF | [PDF](https://www.itftennis.com/media/6216/pat-13-002-pat-approval-report-hawk-eye-rev-6.pdf) | 카메라 8~10대 50/60 Hz, 카메라별 PC, 격리망, 체어엄파이어가 리플레이 승인, 운영자 2~3명 | 운영 토폴로지와 사람-인-더-루프 절차의 공식 기술문서 |
| 2015/2017 | KinaTrax 기사·발표 | FanGraphs TechGraphs, Embedded Vision Summit | [2015](https://techgraphs.fangraphs.com/kinatrax-gives-rays-in-game-markerless-motion-capture-data/), [2017](https://www.edge-ai-vision.com/2017/10/using-markerless-motion-capture-to-win-baseball-games-a-presentation-from-kinatrax/) | 275~300 fps, 350 ft, 20관절, 2016년 6만 투구 처리 | 장거리 고속 포즈 캡처의 수치 기준 |
| 2019 | ESPN "Robo umps? Not so fast…" | J. Passan | [ESPN](https://www.espn.com/mlb/story/_/id/26753650/robo-umps-not-fast-here-mlb-technology-upgrade-means) | 레이더가 타구 10개 중 9개만 추적, 최대 12대 카메라 추가 계획 | 센서 전환 의사결정 근거 |
| 2020 | MLB Statcast 2020 발표 정리 | Close Call Sports | [기사](https://www.closecallsports.com/2020/07/mlb-announces-replay-improvements-hawk.html) | 투구용 5대(홈 뒤 4 + CF 1), 100~500 fps, 4K, 오차 0.1 in 기대 | 투구 카메라 배치 레퍼런스 |
| 2024 | KBO ABS 정확성 테스트 보도자료 | KBO | [KBO](https://www.koreabaseball.com/MediaNews/Notice/View.aspx?bdSe=10048) | 9구장 폼보드 실측 대비 평균 4.5/4.4 mm, 3D 스캔·캘리브레이션·4시간 전 점검 | **우리 수락 테스트 프로토콜을 이 방식으로 설계** |
| 2024→2025 | "Analyzing the Impact of the ABS…KBO League Data" | Lee, Han, Ko | [arXiv](https://arxiv.org/abs/2407.15779) | 2,515경기 데이터로 사람 심판 vs ABS 경계 구역 판정 비교 | 판정 결과 평가 지표 설계 |
| 2025 | FOS "Home Run Derby Hawk-Eye tech" | Front Office Sports | [기사](https://frontofficesports.com/article/home-run-derby-hawk-eye-tech/) | 타구 거리 0.5 in 주장 vs Nathan "1 ft가 현실적" | 홈런 거리 추정의 한계 → 외삽 구간은 신뢰구간 표기 |
| 2026 | "Assessing the accuracy of in-stadium and portable multi-camera markerless motion capture…" | Aguinaldo et al. / J Sports Sci 44(10) | [UKY](https://scholars.uky.edu/en/publications/assessing-the-accuracy-of-in-stadium-and-portable-multi-camera-ma/) | Hawk-Eye 56.6 mm, Theia3D 52.0 mm 관절 오차. Hawk-Eye 연구비 지원 | 마커리스 포즈 목표 정확도 설정 |
| 2026 | ddaily 칼럼 "야구 심판을 대신한 로봇" | 디지털데일리 | [칼럼](https://www.ddaily.co.kr/page/view/2026061111040644474) | PTS 3대 vs Hawk-Eye 12대, 99.96 % 주장(21/55,026) | 칼럼이므로 수치 출처 재확인 필요 |

## 3. 참조 시스템 아키텍처

### 3.1 단계와 지연 예산

```mermaid
flowchart LR
  C[카메라 N대<br/>글로벌 셔터, PTP/HW 트리거] -->|GigE/10GigE| S[캡처 서버<br/>타임스탬프·링버퍼·녹화]
  S -->|배치 프레임| D[검출/추적 GPU<br/>공·선수·배트·관절 2D]
  D --> F[3D 융합<br/>삼각측량 / 궤적 피팅 / 3D 포즈]
  F --> R[규칙 엔진<br/>존·파울라인·베이스·보크 상태기계]
  R --> O1[심판 출력<br/>이어피스·태블릿]
  R --> O2[방송·앱<br/>그래픽·API]
  R --> L[(감사 로그·리플레이 저장)]
  S --> L
  F --> L
  H[사람 리뷰어] -. 폴백/승인 .-> O1
```

| 단계 | 역할 | 지연 예산(투구 1구 기준, 추정) | 장애 시 폴백 |
|---|---|---|---|
| 카메라 | 노출·리드아웃, 트리거 | 300 fps면 프레임당 3.3 ms, 노출 ≤1 ms | 1대 손실 시 나머지로 3D 유지(여유 카메라 원칙, GB2357207) |
| 캡처 서버 | 프레임 수집, PTP 타임스탬프, 링버퍼 | 10~20 ms | 디스크 녹화는 계속, 라이브 판정만 중단 |
| 검출/추적 | 2D 검출, ID 유지 | 배치당 5~15 ms (TensorRT FP16/INT8) | 검출 신뢰도 낮으면 "판독불가" 플래그 |
| 3D 융합 | 광선 교차, 궤적 피팅 | 플레이트 통과 후 20~50 ms | 관측 카메라 <2대면 판정 불가 |
| 규칙 엔진 | 존 교차, 상태기계 | <10 ms | 애매 구역은 사람 판정 |
| 출력 | 이어피스/태블릿 | 네트워크 50~200 ms | 심판은 항상 자체 판정 유지, 시스템은 보조 |

- 합계 목표: **투구 플레이트 통과 후 1초 이내 심판 전달**(KBO "즉시 전달"에 해당, 수치는 추정). MLB 챌린지는 그래픽 포함 ~15초.
- 규칙 엔진 상세와 이벤트 정의는 [[06-event-recognition-rules-simulation]], 3D 융합 수학은 [[01-camera-calibration-multiview-geometry]] 참조.

### 3.2 로깅·감사
- 모든 판정에 `event_id, 입력 프레임 범위, 카메라별 2D 관측, 3D 궤적 파라미터, 캘리브레이션 버전, 모델 버전, 판정 결과, 신뢰도, 사람 개입 여부`를 남긴다.
- 원본 프레임은 판정 전후 ±2초를 링버퍼에서 잘라 보관. 분쟁 시 KBO가 2024년 류현진 사례에서 했듯 좌표 그래픽으로 설명 가능해야 한다.
- 캘리브레이션 변경·모델 교체·수동 오버라이드는 별도 감사 테이블에 기록(누가·언제·왜).

### 3.3 배포 토폴로지와 GPU 스트림 분배

```mermaid
flowchart TB
  subgraph 구장
    CamA[투구 고속 카메라 ×4<br/>300 fps, CXP 또는 10GigE] --> E1[캡처·추론 노드 A<br/>GPU 1, FP16]
    CamB[광각 카메라 ×4<br/>60~120 fps, GigE/PTP] --> E2[캡처·추론 노드 B<br/>GPU 2, INT8]
    E1 --> FU[융합·규칙 노드<br/>CPU 중심, 저지연]
    E2 --> FU
    GM[PTP 그랜드마스터<br/>GPS] -. 시각 .-> CamA
    GM -. 시각 .-> CamB
    GM -. 시각 .-> E1
    GM -. 시각 .-> E2
    FU --> UMP[심판 단말]
    FU --> NAS[(로컬 녹화·로그)]
  end
  NAS -->|경기 후 업로드| CLOUD[중앙 저장·재학습·대시보드]
  FU -->|요약 이벤트 실시간| CLOUD
```

- **스트림-GPU 매핑 원칙**: 지연이 중요한 투구 카메라군은 한 GPU에 묶어 배치 크기를 작게(1~4) 유지한다. 선수 추적 광각군은 다른 GPU에서 큰 배치로 처리량을 우선한다. DeepStream `nvstreammux`가 카메라별 프레임을 배치로 묶고, 노드별로 `gpu-id`를 고정한다.
- **입력 대역폭 계산**: 2 MP 모노 8-bit × 300 fps ≈ 4.8 Gbit/s/카메라. 4대면 약 19 Gbit/s → 10GigE 2포트 또는 CXP-12 프레임그래버가 필요하다. 광각 5 MP × 60 fps ≈ 2.4 Gbit/s/카메라는 GigE Vision 2.5/5GigE로 충분. 이 계산이 카메라·인터페이스 선택을 결정한다.
- **엣지 vs 서버**: Jetson AGX Orin 1대는 광각 4대 60 fps 검출에는 적합하지만 300 fps 원본 4채널의 raw 수신·검출을 한 모듈에서 처리하기엔 I/O와 GPU 모두 빠듯하다(추정). 투구 고속군은 산업용 GPU 서버(x86 + 프레임그래버), 광각군은 Jetson 분산 배치가 현실적인 혼합안이다.
- **판정 노드는 분리**: 3D 융합·규칙 엔진은 GPU 없이 CPU에서 수 ms로 돈다. 추론 노드가 멎어도 규칙 노드는 "판독불가"를 출력하고 사람 폴백으로 넘어가야 하므로 프로세스·호스트를 분리한다.

### 3.4 양자화와 지연 측정

- **정밀도 정책**: TensorRT 11.x는 명시적 양자화(QDQ ONNX)만 지원한다. 투구 카메라 경로(작은 공, 고속)는 FP16 고정, 선수 검출·포즈는 INT8 후보. INT8 승격 조건은 "검증 세트에서 공 재현율 하락 < 0.5 %p, 관절 오차 증가 < 2 mm"처럼 수치로 둔다(값은 예시).
- **지연 측정 세 지점**: (1) 카메라 노출 시각(PTP 타임스탬프) → (2) 3D 궤적 확정 시각 → (3) 심판 단말 표시 시각. (1)~(2)는 파이프라인 지연, (2)~(3)은 네트워크·UI 지연. 전부 PTP 동기된 시계로 재야 의미가 있다.
- **도구**: 모델 단독 지연·처리량은 Triton `perf_analyzer`(동시성 스윕, p50/p99), 파이프라인 전체는 DeepStream 지연 측정 환경변수(프레임별 플러그인 지연 로그)와 OpenTelemetry 트레이스(Savant 내장). 벤치마크는 실제 300 fps 녹화 파일로 재생해야 디코드·전처리 비용이 포함된다.
- **합격 기준 예시**: 투구 1구당 (1)→(2) p99 < 150 ms, (1)→(3) p99 < 1 s, 프레임 드롭 0. 기준은 KBO "즉시 전달", MLB 챌린지 15초를 참고한 추정이며 리그 요구에 맞춰 조정한다.

## 4. 하드웨어·배포 도구

### 4.1 실시간 파이프라인·추론

| 이름 | 링크 | 언어 | 라이선스 | 상태 | 용도 | 비고 |
|---|---|---|---|---|---|---|
| NVIDIA DeepStream 9.2 | [GitHub](https://github.com/NVIDIA/DeepStream) | C/C++/Python | Apache-2.0(소스)/NVIDIA SDK(바이너리) | 9.2.0, Jetson JetPack 7.2.1·x86 CUDA 13.2 | GStreamer 기반 멀티스트림 추론, 디코드·추적·브로커 | Triton 연동 `gst-nvinferserver`, 캘리브레이션 도구 포함 |
| GStreamer 1.28 | [사이트](https://gstreamer.freedesktop.org/) | C | LGPL | 1.28.8 | 캡처·디코드·파이프라인 뼈대 | DeepStream의 기반. 카메라 SDK → appsrc 연결 |
| TensorRT 11.x | [GitHub](https://github.com/NVIDIA/TensorRT) | C++/Python | Apache-2.0(OSS 부분) | 11.4 GA | FP16/INT8 최적화 엔진, ONNX 파서 | 11.x에서 암시적 양자화 제거 → 명시적(QDQ) 양자화만 |
| ONNX Runtime | [GitHub](https://github.com/microsoft/onnxruntime) | C++/Python 등 | MIT | 22k★ | 벤더 중립 추론, EP 플러그인(CUDA 등) | GPU 벤더 바꿀 가능성 있으면 1차 포맷은 ONNX |
| Triton Inference Server | [GitHub](https://github.com/triton-inference-server/server) | C++/Python | BSD-3 | 활발 | 모델 리포지토리, 동적 배칭, 앙상블, HTTP/gRPC | 섀도 모델 병행 실행에 적합(모델 버전 동시 로드) |
| Triton perf_analyzer | [GitHub](https://github.com/triton-inference-server/perf_analyzer) | C++ | BSD-3 | 활발 | 동시성·요청률별 지연/처리량 측정 | 지연 예산 검증 도구 |
| Savant | [GitHub](https://github.com/insight-platform/Savant) | Python/YAML | Apache-2.0 | 864★, DeepStream 7.x | DeepStream 상위 프레임워크, GigE 소스 어댑터, OpenTelemetry·Prometheus | 빠른 프로토타이핑. 모니터링 내장 |
| deepstream_reference_apps | [GitHub](https://github.com/NVIDIA-AI-IOT/deepstream_reference_apps) | C++/Python | 레포 LICENSE 참조 | 갱신 중단(DS 9.0, 본 레포로 이관) | 다중 뷰 3D 추적, BodyPose3D, 런타임 소스 추가/삭제 샘플 | 멀티뷰 3D 추적 샘플이 우리 구조와 유사 |

### 4.2 카메라·인터페이스·동기화

| 이름 | 링크 | 핵심 사양(공개) | 용도 | 비고 |
|---|---|---|---|---|
| Basler 카메라 문서(ace 2 등) | [docs](https://docs.baslerweb.com/cameras) | ace 2: GigE/5GigE/10GigE/USB3/CXP/GMSL2 | 글로벌 셔터 머신비전 본체 | 제품 페이지는 접근 불가(406), 문서 사이트로 확인 |
| Basler PTP(IEEE 1588-2008) | [docs](https://docs.baslerweb.com/precision-time-protocol) | `GevIEEE1588` 활성화, Synchronous Free Run·Scheduled Action Command, PTP 스위치+GPS 그랜드마스터 권장, 오프셋 임계 예시 1 ms | 다중 카메라 소프트 동기 | 정밀도는 네트워크 장비가 결정 |
| Teledyne FLIR Blackfly S GigE | [제품](https://www.teledynevisionsolutions.com/products/blackfly-s-gige/) | 0.4 MP@291 fps ~ 24.5 MP@5 fps, Sony Pregius 글로벌 셔터, 온카메라 IEEE 1588 | 해상도-fps 트레이드오프 기준 | 무손실 압축(LLC) 모델로 대역폭 절감 |
| Sony Pregius S 설명(Teledyne) | [학습센터](https://www.teledynevisionsolutions.com/learn/learning-center/machine-vision/pregius-s/) | BSI 글로벌 셔터, 2.74 µm, QE 71.5 %, IMX530 24.6 MP@35 fps(10GigE) | 센서 선택 | Sony 공식 페이지는 미확인 |
| GigE Vision 표준 | [Wikipedia](https://en.wikipedia.org/wiki/GigE_Vision) | GVCP/GVSP over UDP, GenICam XML, A3 관리, 라이선스 필요 | 카메라 인터페이스 | 공식 A3 페이지는 403 |
| CoaXPress 표준 | [Wikipedia](https://en.wikipedia.org/wiki/CoaXPress) | CXP-12 = 12.5 Gbit/s/케이블, CXP-6 60 m·CXP-12 30 m(대표값), 고정밀 트리거 업링크 | 초고속 소수 카메라(투구용) | 프레임그래버 필요, 케이블 길이 제약 |
| linuxptp (ptp4l) | [사이트](https://linuxptp.sourceforge.net/) | IEEE 1588 OC/BC/TC, HW/SW 타임스탬프 | 서버·카메라 시각 동기 | GPL |
| NVIDIA Jetson Orin | [제품](https://www.nvidia.com/en-us/autonomous-machines/embedded-systems/jetson-orin/) | AGX Orin 최대 275 TOPS, 15~60 W, H.265 디코드 1080p30 ×22~23 | 엣지 추론 | 300 fps 원본 다중 카메라에는 디코드가 아닌 raw 입력 대역폭이 병목 |

### 4.3 MLOps·운영

| 이름 | 링크 | 라이선스 | 용도 | 비고 |
|---|---|---|---|---|
| MLflow | [GitHub](https://github.com/mlflow/mlflow) | Apache-2.0 | 실험 추적, 모델 레지스트리, 스테이지·롤백 | 28.6k★ |
| Evidently | [GitHub](https://github.com/evidentlyai/evidently) | Apache-2.0 | 데이터 드리프트(PSI 등 20+ 검정), 모니터링 UI | 8k★. 검출 신뢰도·공 크기 분포 드리프트에 적용 |

운영 절차 요약:
- **섀도 배포**: 새 모델을 Triton에 별도 버전으로 로드 → 같은 입력을 두 버전에 보내 결과를 로그에만 기록 → 판정 불일치율·지연 차이를 N경기 누적 → 임계 통과 시 레지스트리 스테이지 승격. 롤백은 스테이지 되돌리기로 끝낸다.
- **드리프트 모니터링 대상**: 카메라별 공 검출 신뢰도 분포, 공 픽셀 크기 분포(초점·줌 변화), 재투영 잔차(캘리브레이션 드리프트), PTP 오프셋, 프레임 드롭률, 판독불가율. 조명 조건(주간/야간)별로 참조 분포를 따로 둔다.
- **구장별 캘리브레이션 대시보드 항목**: 마지막 캘리브레이션 시각·담당자, 카메라별 재투영 RMSE(px) 및 베이스·플레이트 마커 3D 잔차(mm), 경기 중 드리프트 추세, 다음 점검 예정, 수락 테스트(폼보드) 결과 이력. KBO의 "경기 4시간 전 점검"을 체크리스트로 강제한다.
- **모델 레지스트리 메타데이터**: 학습 데이터 스냅샷 ID, 양자화 정밀도, 검증 지표(공 재현율·관절 오차), 대응 캘리브레이션 버전 범위, 승인자. 판정 로그의 `모델 버전`이 이 레지스트리를 가리켜야 감사가 닫힌다.

### 4.4 오픈소스 엔드투엔드 파이프라인(구조 참고)

| 이름 | 링크 | 라이선스 | 구조 | 참고 포인트 |
|---|---|---|---|---|
| roboflow/sports | [GitHub](https://github.com/roboflow/sports) | MIT | 축구 선수·공 검출, 피치 키포인트 데이터셋, 농구 코트 키포인트·등번호 OCR | 5.4k★. 키포인트→호모그래피 레이더 뷰 패턴 |
| football_analysis | [GitHub](https://github.com/abdullahtarek/football_analysis) | 미표기 | YOLO 검출→추적→K-means 팀 분류→광류 카메라 보정→원근변환 속도 | 1k★. 단일 방송 카메라 파이프라인의 전형 |
| BasketTracking | [GitHub](https://github.com/Basket-Analytics/BasketTracking) | MIT | Detectron2 + 호모그래피 코트 정규화, 템플릿 매칭 공 검출 | 76★. 코트 정규화 모듈 참고 |

## 5. 실전 팁과 한계

### 5.1 카메라 3대 vs 12대
- **3대(PTS형)**: 투구 구간만 커버. 모두 홈플레이트 근처를 보도록 배치하면 삼각측량 조건은 충분하고 비용·설치·캘리브레이션 부담이 가장 작다. 1대만 가려져도 2대로 유지되나 정밀도가 급락한다. 타구·선수·보크 판정은 불가. KBO 공식 테스트 기준 평균 4~5 mm 수준이 "3대로 가능한" 현실적 상한으로 보인다(카메라 수는 칼럼 인용).
- **8대(NPB형)**: 고속 4대(투수·타자) + 광각 4대(필드). 투구 판정 + 골격 + 타구·주자 추적을 한 시스템에서. 우리 1차 목표에 가장 적합한 중간점.
- **12대(MLB형)**: 고속 5대 + 광각 7대. 외야 깊은 타구, 가림 많은 주루 플레이까지 커버. 카메라 수가 늘면 **정확도보다 "추적률"과 "가림 복원력"이 오른다**. 비용은 카메라보다 설치(전원·광케이블·마운트)와 운영 인력에서 더 커진다.
- 결론: MVP는 투구용 고속 3~4대로 시작하고, 광각 4대를 2단계에 추가. 처음부터 PTP·시간 동기 설계는 12대를 가정해 둔다.

### 5.2 구장 설치 현실
- **전원·네트워크**: 카메라 위치(백네트 상단, 관중석 상단, 중견 펜스)마다 PoE 또는 별도 전원과 광케이블이 필요. 10GigE 동선은 수십 m 한계, 그 이상은 광 변환. ITF 보고서처럼 **격리된 유선망**이 기본(보안·지터).
- **높이·거리**: KinaTrax가 350 ft에서 300 fps로 관절을 찍었듯, 장초점 렌즈 + 큰 픽셀 센서가 필요. 공(직경 ~7.3 cm)이 최소 수 픽셀 이상 나오도록 초점거리를 역산한다.
- **흔들림**: 관중석·조명탑 마운트는 바람·관중 진동으로 움직인다. 경기 전 자동 캘리브레이션 점검(KBO: 경기 4시간 전)과 경기 중 고정 마커(베이스·파울라인) 기반 드리프트 보정이 필수. [[01-camera-calibration-multiview-geometry]] 참조.
- **조명·플리커**: 야간 LED/메탈할라이드 조명은 전원 주파수 플리커를 만든다. 300 fps면 프레임마다 밝기가 변하므로 노출 시간을 플리커 주기의 정수배로 맞추거나 조명 사양을 확인. 글로벌 셔터는 필수(롤링 셔터는 고속 공이 기울어짐).
- **방진방수·온도**: 야외 하우징(IP66급), 히터·팬, 렌즈 와이퍼. 여름 직사광선에서 카메라 과열로 fps 저하가 발생한다.

### 5.3 시즌 운영 인력
- ITF 문서 기준 Hawk-Eye 테니스는 운영자 2~3명/코트. 야구 ABS는 KBO가 "전담 운영자가 경기 4시간 전 점검"을 명시. 최소 구성: 현장 운영자 1명(캘리브레이션·장비), 원격 모니터링 1명(판독불가·드리프트 대응), 시즌 전 설치·수락 테스트 팀.
- 운영 지표 정의(예): 투구 추적률, 판독불가율(관측 카메라 <2대 또는 신뢰도 미달), 판정 지연 p50/p99, 캘리브레이션 잔차(px·mm), 카메라 PTP 오프셋, 프레임 드롭률, 사람 오버라이드율, 챌린지 번복률.

### 5.4 판정 시스템의 안전 설계
- **폴백은 항상 사람**: MLB는 "선수가 요청해야 작동"하는 챌린지로, KBO는 "심판이 이어피스로 듣고 콜"하는 구조로 사람을 최종 책임자로 둔다. 시스템은 "판정 불가"를 명시적으로 출력할 수 있어야 하고, 그 경우 사람 판정이 자동 유효화돼야 한다.
- **존 정의는 규칙 엔진 바깥에서 주입**: MLB(17 in × 키 27~53.5 %, 2D 면)와 KBO(중간면+끝면, 끝면 1.5 cm 하향, 좌우 +2 cm, 선수별 키)가 다르다. 리그 설정 파일로 분리.
- **감사 가능성**: KBO가 2024년 분쟁에서 "중간면 0.15 cm 위 통과, 끝면 0.78 cm 아래"로 설명한 것처럼 판정마다 좌표·그래픽을 재생성할 수 있어야 한다.
- **섀도 배포**: 새 모델·새 캘리브레이션은 Triton에 병행 로드해 결과만 로그로 비교(판정에는 미반영). 불일치율이 임계 이하일 때 승격. 롤백은 모델 레지스트리 스테이지 전환 한 번으로.
- **외삽 구간 표기**: 홈런 거리처럼 관측 밖을 추정하는 값은 신뢰구간과 함께 출력(FOS 기사의 Nathan 비판 참고).

### 5.5 흔한 실패
- 카메라별 PC 시계가 PTP 없이 NTP만 쓰면 수 ms 오차 → 300 fps에서 1프레임 이상 어긋나 삼각측량이 깨진다.
- INT8 양자화 후 작은 공 검출 재현율이 떨어진다. 투구 카메라 경로는 FP16 유지, 광각 선수 검출만 INT8이 안전하다(추정, 벤치마크 필수).
- 레이더 단독은 약한 타구·내야 플라이를 놓친다(MLB 2019 사례). 광학과 섞거나 광학 우선.

## 6. 우리 파이프라인에서의 위치

- 입력: [[01-camera-calibration-multiview-geometry]](캘리브레이션·동기), [[02-ball-detection-tracking-trajectory]](공 2D→3D), [[03-player-detection-mot-reid]](선수 추적), [[04-pose-3d-human]](골격), [[05-datasets-benchmarks-synthetic]](학습·검증 데이터), [[06-event-recognition-rules-simulation]](규칙 엔진·시뮬레이션).
- 이 문서는 위 모듈을 **하나의 실시간 시스템으로 묶는 껍데기**(캡처 서버, 추론 서빙, 규칙 엔진 배치, 출력, 운영)를 정의한다.
- 출력: 심판 보조 콜, 방송 그래픽/API, 감사 로그, 디지털 트윈 입력(3D 궤적·포즈 스트림).

## 7. 다음에 읽을 것 / 미확인 사항

- Rapsodo 제품 페이지 — HTTP 429 반복으로 (미확인). 레이더+카메라 하이브리드 훈련 장비로 알려져 있으나 본문 표에서 제외.
- MLB Technology Blog "Introducing Statcast 2020: Hawk-Eye and Google Cloud" — 403 (미확인). Close Call Sports 2차 인용으로 대체.
- MLB 공식 ABS 보도자료(mlb.com) — 406 (미확인). SVG 기사로 대체.
- IEEE Xplore 1341323 (Owens 2003) 본문·공저자 — (미확인). Crossref 메타데이터만 확인.
- Sportvision 계속출원 US 8,705,799 — 3자 목록 기반 (미확인).
- 스포츠투아이 공식 사이트(sports2i.com) — JS 렌더링으로 내용 미확인. VIS-ONE 제품 설명 (미확인). PTS 카메라 3대는 칼럼 인용이며 공식 확인 안 됨.
- KBO ABS 99.96 % — 칼럼·기술매체 인용, KBO 공식 수치인지 (미확인).
- Hawk-Eye MLB 투구 위치 "0.1 in" — MLB의 기대치 발언이며 독립 검증 (미확인). 타구 "0.5 in" 주장도 동일.
- KinaTrax 정확한 카메라 대수 — 공개 자료 없음 (미확인).
- Second Spectrum 상세 페이지(Wikipedia 404, 제품 페이지 404) — (미확인). Genius Sports 홈의 언급만 확인.
- Stats Perform 공식 사이트 — 403 (미확인). Wikipedia로 대체.
- Basler ace 2 제품 페이지(406), Sony Pregius S 공식 페이지(404), A3 GigE Vision/CoaXPress 공식 페이지(403) — 모두 (미확인), 대체 출처 사용.
- NVIDIA DeepStream 공식 dev-guide URL(404) — (미확인). GitHub 레포로 대체.
- 다음 읽기: Nathan `TrackingAsynchronousCameras.pdf`(특허 사본), `Movement.pdf`, `Magnus.pdf`; Hawk-Eye SAOT/SkeleTRACK 공개 기술 발표; Triton 모델 앙상블로 "검출→3D→규칙"을 한 그래프로 묶는 설계; Jetson AGX Orin에서 GigE 300 fps ×4 입력 실측.

## 출처 확인 로그

- 2026-10-27: 본문에 실린 고유 링크 59개를 WebFetch로 접근 확인(상용 시스템 14종, 특허·논문·기술문서 16건, 도구·하드웨어 20건). 모두 HTTP 200 또는 리다이렉트 최종 페이지의 내용을 읽어 확인했고, PDF 3건(ITF 보고서, Pendleton, Nathan)은 내려받아 본문 텍스트를 추출해 확인.
- 미확인 13건(위 7절). 특히 Rapsodo(429), MLB 공식 블로그·보도자료(403/406), Sony·Basler·A3 공식 제품 페이지(404/406/403)는 대체 출처로 갈음.
- 정확도·카메라 대수 수치는 모두 출처 문서에 적힌 값만 사용. 비용대·지연 예산은 (추정) 표기.
