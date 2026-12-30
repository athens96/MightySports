# 카메라 캘리브레이션 · 동기화 · 다중 카메라 기하

> 한 줄 요약: 여러 대의 카메라가 찍은 2D 픽셀을 "운동장 좌표계의 3D 미터"로 바꾸는 기반 모듈. 공 궤적·선수 위치·스트라이크 존 판정의 정확도 상한은 전부 여기서 결정된다. 캘리브레이션 오차 1픽셀은 홈플레이트에서 수 mm, 외야에서 수십 cm 오차가 된다.

## 1. 개요와 핵심 개념

### 1.1 핀홀 모델과 파라미터
- 3D 점 `X`(월드) → 픽셀 `x`: `x ~ K [R | t] X`.
- **내부 파라미터 K**: 초점거리 `fx, fy`, 주점 `cx, cy`, (스큐). 렌즈/센서가 바뀌면 바뀐다. 줌을 쓰면 매 프레임 바뀐다 → 우리는 **고정 초점 렌즈** 전제.
- **외부 파라미터 [R|t]**: 카메라의 월드 좌표계 상 자세·위치. 카메라가 흔들리면 바뀐다 → 운영 중 드리프트 문제(1.6절).
- **렌즈 왜곡**: 방사(k1,k2,k3), 접선(p1,p2). 광각일수록 심하다. 야구장은 넓어서 광각을 쓰고 싶지만 왜곡 보정 품질이 외야 정확도를 좌우한다. 어안이면 Kannala-Brandt 모델 필요.

### 1.2 Zhang's method (체스보드)
- 평면 패턴을 여러 각도로 찍어 호모그래피에서 K를 닫힌 해로 구하고, 재투영 오차 최소화로 왜곡까지 정밀화. OpenCV `calibrateCamera`가 이것.
- 실무 대체재: ChArUco 보드(부분 가림에도 ID로 코너 식별), AprilGrid(Kalibr 계열).
- 한계: 체스보드는 카메라 1~2m 앞에서만 유효한 크기. 50m 떨어진 외야 카메라의 **외부 파라미터**를 체스보드로 잡을 수 없다 → 경기장 기준 캘리브레이션(1.3절) 필요.

### 1.3 스포츠 경기장 기준 캘리브레이션 (Sports Field Registration, SFR)
- 경기장 자체가 "거대한 캘리브레이션 패턴". 알려진 치수의 선·점(야구: 홈플레이트 5각형, 베이스 4개, 파울라인, 배터박스, 마운드 러버 60ft 6in, 베이스 간 90ft)을 영상에서 검출 → 월드-이미지 대응 → **호모그래피(평면 가정)** 또는 **PnP(3D 모델 가정)**.
- 평면(지면) 호모그래피만 쓰면 지면 위 위치는 잡히지만 공중의 공은 못 푼다. **우리는 PnP + 다중 뷰 삼각측량 조합이 필수.**
- 연구 흐름: 특징점 매칭+RANSAC → 딥 선분 분할 + 사전 검색(Chen & Little, Sha) → 키포인트 회귀(KpSFR, Citraro) → 선분/점 미분 가능 최적화(TVCalib, PnLCalib) → 시간적 추적(BroadTrack). 모두 **축구** 중심이다. 야구 전용 학술 논문은 이번 조사에서 찾지 못했다(7절).

### 1.4 다중 뷰 기하
- **에피폴라 기하**: 두 뷰의 대응점은 `x'^T F x = 0`. 공 대응 후보를 에피폴라 선 근방으로 제한 → 다중 공 후보 중 가짜 매칭 제거에 직접 사용.
- **삼각측량(DLT)**: N개 뷰의 투영 행렬과 픽셀 좌표로 선형 최소제곱, 이후 재투영 오차 최소화로 정밀화(Hartley & Sturm).
- **재투영 오차**: 캘리브레이션 품질 척도. 전체 RMS만 보지 말고 **영역별(홈플레이트 근방 vs 외야)** 분포를 봐야 한다.
- **번들 조정(BA)**: 모든 카메라 파라미터와 3D 점을 동시에 비선형 최적화. SfM(COLMAP/GLOMAP) 백엔드. 고정 설치 카메라의 최종 정밀화에도 사용.
- **공동 가시 영역이 없는 카메라 쌍**: 두 가지 해법. (a) 패턴을 들고 다니며 **연쇄적으로** 묶는다(MC-Calib, multical hand-eye 모드). (b) 경기장 자체를 공통 기준으로 쓴다 — 어느 카메라든 베이스/파울라인 중 일부는 보이므로 각자 PnP로 월드 좌표계에 붙이면 자동으로 상호 외부 파라미터가 나온다. **우리에겐 (b)가 기본, (a)는 검증용.**

### 1.5 삼각측량 정확도 vs 카메라 수·베이스라인
- 스테레오 깊이 오차 근사: `σ_Z ≈ Z² · σ_d / (f · B)` (Z 거리, B 베이스라인, f 픽셀 초점거리, σ_d 대응점 오차).
  - 거리의 **제곱**에 비례, 베이스라인에 **반비례**. 홈플레이트(Z≈20m)와 외야 펜스(Z≈120m)는 같은 카메라로 36배 오차 차이.
- 두 광선이 만나는 **시차각(parallax)** 이 작으면 재투영 오차가 낮아도 3D 불확실성은 크다(SoccerNet-v3D가 이 점을 명시적으로 다룬다). 시차각 20~90°가 안전권.
- 카메라 수를 늘리면 (i) 가림 대비 여유, (ii) 최소제곱 분산 감소(≈1/√N), (iii) 이상치 제거(RANSAC 삼각측량) 가능. 다만 N이 늘수록 **동기화 오차가 지배적**이 된다(1.7절).
- 설계 원칙: 판정에 쓰이는 영역(스트라이크 존, 베이스, 파울라인·펜스)마다 **시차각이 충분한 카메라 쌍이 2쌍 이상** 보이게 배치.

### 1.6 자동 재캘리브레이션 / 드리프트 보정
- 고정 카메라도 움직인다: 바람·진동·열팽창·관중 발걸음·누군가 건드림. 외부 파라미터가 0.1° 틀어지면 50m 거리에서 약 9cm 어긋난다.
- 접근: (a) 매 N프레임 경기장 선·베이스를 재검출해 PnP를 다시 풀고 이전 값과 비교(SFR 기반 온라인 보정 — BroadTrack 류). (b) 배경의 정적 특징점(광고판 모서리, 펜스 기둥) 추적으로 프레임 간 회전 변화 추정. (c) 카메라에 IMU 부착(Kalibr 카메라-IMU 캘리브레이션).
- 판단 로직: 드리프트가 임계값 미만이면 지수 평활, 이상이면 "이벤트"로 기록하고 전체 재캘리브레이션. 재캘리브레이션 시각을 로그로 남겨 판정 기록과 연결.

### 1.7 시간 동기화
- 150km/h 공은 1ms에 **4.2cm** 움직인다. 카메라 간 1ms 어긋나면 삼각측량이 4cm 틀어진다. 120fps에서 1프레임(8.3ms) 어긋나면 35cm → 스트라이크 판정 불가. **동기화는 캘리브레이션과 같은 급의 1차 요구사항.**
- **하드웨어 동기화**: 외부 트리거(TTL 라인), GenLock, **IEEE 1588 PTP**(GigE Vision 2.0의 Scheduled Action Command). 산업용 카메라(Basler, FLIR, Lucid 등)는 대부분 지원. 정확도 μs 급.
- **소프트웨어 동기화**: (a) 오디오 파형 상관(타격음·포수 미트음 — 다만 음속 지연 보정 필요, 100m면 0.3s), (b) 카메라 플래시 등 급격한 밝기 변화 + 롤링셔터 행 지연(Šmíd & Matas, 0.3~0.5ms), (c) 움직임 기반 — 공·선수 궤적을 서브프레임 보간해 시간 오프셋을 기하와 함께 추정(Albl et al., Miyata et al., Choi et al.), (d) LED 클록 장치를 화면에 비춰 타임코드 삽입(RocSync).
- **글로벌 vs 롤링 셔터**: 롤링셔터는 행마다 노출 시각이 달라 빠른 공이 기울어지고 삼각측량이 틀어진다. 공 추적 카메라는 **글로벌 셔터** 필수. 롤링셔터를 써야 하면 행 시각을 모델에 넣어야 한다(Dai et al. 에피폴라 일반화, Kalibr 롤링셔터 캘리브레이션).
- 서브프레임 보정: 카메라별 타임스탬프를 PTP로 받고, 공 궤적을 시간 다항식/물리 모델로 피팅해 **공통 시각 격자**로 재샘플링한 뒤 삼각측량.

### 1.8 권장 캘리브레이션 절차 (설치 → 운영)
1. **실내 사전 캘리브레이션**: 카메라+렌즈 조합마다 ChArUco로 내부 파라미터·왜곡 추정. 영상 네 모서리까지 패턴 분포. 결과를 렌즈 시리얼과 묶어 저장. 조리개·포커스 링은 테이프로 고정.
2. **구장 측량**: 홈플레이트 꼭짓점 5개, 베이스 4개 모서리, 마운드 러버 양끝, 파울 폴 바닥, 펜스 기둥 하단, 백스톱 광고판 모서리 등 30~60점을 토탈스테이션/레이저 거리계 또는 Metashape 사진측량으로 측정. 원점은 홈플레이트 뒤꼭짓점, x축은 1루 방향 등으로 통일.
3. **초기 외부 파라미터**: 카메라별로 보이는 기준점을 수동 클릭 → `solvePnPRansac`. 이때 내부 파라미터는 1단계 값으로 고정.
4. **다중 뷰 정밀화**: 공통으로 보이는 기준점과 (빈 구장에서 던진) 공·막대 끝점 등을 추가해 전체 BA. 재투영 오차를 카메라별·영역별로 보고 1px 넘는 카메라는 재작업.
5. **동기화 검증**: LED 클록 또는 낙하 공 영상으로 카메라 쌍별 시간 오프셋을 측정. PTP 설정 후에도 노출 중심 시각 차이를 잔차로 기록.
6. **삼각측량 검증**: 알려진 위치에 공을 놓고(베이스 위, 티 위) 3D 복원 오차 측정. 스트라이크 존 영역에서 목표 오차(예: ≤1cm)를 확인.
7. **운영 중**: 매 이닝 정적 특징점 재검출 → 드리프트 판정 → 외부 파라미터 갱신. 경기 후 하루치 로그로 드리프트 추세 분석.

### 1.9 오차 예산 예시 (스트라이크 존, Z≈18m, 2대 삼각측량)
| 요인 | 가정 | 3D 오차 기여(근사) |
|---|---|---|
| 공 중심 검출 오차 | 0.3px, f=4000px, B=10m | `18²·0.3/(4000·10)` ≈ 2.4mm (깊이 방향) |
| 외부 파라미터 회전 드리프트 | 0.01° | 18m × 0.000175rad ≈ 3.1mm |
| 동기화 잔차 | 0.1ms, 공 150km/h | 4.2mm |
| 렌즈 왜곡 잔차 | 0.2px (영상 가장자리) | ≈1.6mm |
| 합계(RSS) | | ≈ 6mm |

같은 가정에서 동기화 잔차가 1ms면 단독으로 42mm → **동기화가 예산을 지배**한다. 외야(Z≈100m)는 검출 오차 항만 `100²·0.3/(4000·10)` ≈ 7.5cm로 커지므로 베이스라인을 늘리거나 망원 렌즈가 필요하다.

## 2. 기반 논문

| 연도 | 논문 | 저자/기관 | 링크 | 한 줄 요약 | 우리 목표와의 관련 |
|---|---|---|---|---|---|
| 1997 | Triangulation | Hartley, Sturm | [PDF](https://users.cecs.anu.edu.au/~hartley/Papers/triangulation/triangulation.pdf) | 두 뷰 최적 삼각측량(6차 다항식 해), DLT와 비교 | 공 3D 복원의 기본 수식. 노이즈 하에서 DLT가 왜 불충분한지 |
| 2000 | A Flexible New Technique for Camera Calibration | Zhang (MSR) | [MSR](https://www.microsoft.com/en-us/research/publication/a-flexible-new-technique-for-camera-calibration/) | 평면 패턴 2장 이상으로 K·왜곡 추정 | OpenCV `calibrateCamera`의 원형. 내부 파라미터 작업의 기준 |
| 2016 | Structure-from-Motion Revisited (COLMAP) | Schönberger, Frahm | [CVPR](https://openaccess.thecvf.com/content_cvpr_2016/html/Schonberger_Structure-From-Motion_Revisited_CVPR_2016_paper.html) | 증분 SfM의 견고한 재설계 | 구장 정적 구조로 전체 카메라 외부 파라미터+BA 일괄 추정 |
| 2016 | Panoptic Studio: A Massively Multiview System | Joo et al. (CMU) | [arXiv](https://arxiv.org/abs/1612.03153) | 480+31대 동기 카메라 돔, SfM+BA로 전 카메라 캘리브레이션 | 대규모 리그 캘리브레이션·동기화의 공학적 선례 |
| 2017 | Sports Field Localization via Deep Structured Models | Homayounfar, Fidler, Urtasun | [CVPR](https://openaccess.thecvf.com/content_cvpr_2017/html/Homayounfar_Sports_Field_Localization_CVPR_2017_paper.html) | 축구 방송 영상에서 선분 분할 + 구조화 추론으로 호모그래피 | SFR 딥러닝 흐름의 출발점, WorldCup 2014 데이터 |
| 2017 | On the Two-View Geometry of Unsynchronized Cameras | Albl et al. (CTU) | [arXiv](https://arxiv.org/abs/1704.06843) | 시간 오프셋과 에피폴라 기하를 동시 추정, 서브프레임 포함 | 소프트웨어 동기화 이론. 움직이는 공으로 오프셋 추정 가능 |
| 2017 | Rolling Shutter Camera Synchronization with Sub-millisecond Accuracy | Šmíd, Matas (CTU) | [arXiv](https://arxiv.org/abs/1902.11084) | 플래시+롤링셔터 행 지연으로 0.3~0.5ms 동기화, 아이스하키 검증 | 하드웨어 트리거 없는 보조 카메라(방송·스마트폰)의 동기화 |
| 2017 | Ball 3D Trajectory Reconstruction Without Preliminary Temporal and Geometrical Camera Calibration | Miyata, Saito et al. (Keio/NTT) | [CVPRW](https://openaccess.thecvf.com/content_cvpr_2017_workshops/w2/html/Miyata_Ball_3D_Trajectory_CVPR_2017_paper.html) | 공 자체를 대응점으로 써 시간 오프셋·기하를 추정 후 삼각측량 | 공 궤적 기반 자가 캘리브레이션. 재캘리브레이션 아이디어의 근거 |
| 2018 | Sports Camera Calibration via Synthetic Data | Chen, Little (UBC) | [arXiv](https://arxiv.org/abs/1810.10658) | 합성 카메라 포즈 DB + 2-GAN 선분 검출 + 검색·정밀화 | 야구장 3D 모델로 합성 학습 데이터 만들기의 선례 |
| 2020 | End-to-End Camera Calibration for Broadcast Videos | Sha et al. (Stats Perform) | [CVPR](https://openaccess.thecvf.com/content_CVPR_2020/html/Sha_End-to-End_Camera_Calibration_for_Broadcast_Videos_CVPR_2020_paper.html) | 영역 분할→사전 검색→STN 정밀화, 다종목(농구·축구 등) | 산업 현장(Stats Perform)의 실시간 SFR 설계 |
| 2020 | Real-Time Camera Pose Estimation for Sports Fields | Citraro et al. (EPFL/Second Spectrum) | [arXiv](https://arxiv.org/abs/2003.14109) | FCN 키포인트 검출로 초점거리·포즈 실시간 추정 | 실시간 PnP 기반 SFR, 선수 위치 동시 추정 |
| 2021 | A Robust and Efficient Framework for Sports-Field Registration | Nie, Chen, Hamid (Amazon) | [WACV](https://openaccess.thecvf.com/content/WACV2021/html/Nie_A_Robust_and_Efficient_Framework_for_Sports-Field_Registration_WACV_2021_paper.html) | 밀집 격자 키포인트 + 호모그래피, 효율·강건성 | 가림이 많은 장면에서 키포인트 밀도의 효과 |
| 2022 | Sports Field Registration via Keypoints-Aware Label Condition (KpSFR) | Chu et al. (NTHU 등) | [CVPRW](https://openaccess.thecvf.com/content/CVPR2022W/CVSports/html/Chu_Sports_Field_Registration_via_Keypoints-Aware_Label_Condition_CVPRW_2022_paper.html) | 동적 필터로 키포인트 인스턴스 분할, TS-WorldCup 데이터 | 시계열 영상에서의 SFR 평가 방식 |
| 2022 | TVCalib: Camera Calibration for Sports Field Registration in Soccer | Theiner, Ewerth (TIB) | [arXiv](https://arxiv.org/abs/2207.11709) | 호모그래피 대신 카메라 포즈+초점거리를 선분 대응으로 미분 가능 최적화 | 3D 캘리브레이션으로 문제를 재정의. 우리 PnP 설계와 가장 가까움 |
| 2023 | SoccerNet 2023 Challenges Results | Cioppa, Giancola et al. | [arXiv](https://arxiv.org/abs/2309.06006) | 캘리브레이션 트랙 포함 챌린지 결과, 평가 지표(JaC) | 평가 프로토콜 차용. 야구 벤치마크 설계 참고 |
| 2024 | PnLCalib: Sports Field Registration via Points and Lines Optimization | Gutiérrez-Pérez, Agudo (CSIC-UPC) | [arXiv](https://arxiv.org/abs/2404.08401) | 3D 필드 모델 키포인트 PnP → 선분 비선형 정밀화, 다중 뷰 평가 | 점+선 결합 최적화. 베이스(점)+파울라인(선) 조합에 직접 대응 |
| 2024 | Global Structure-from-Motion Revisited (GLOMAP) | Pan, Baráth, Pollefeys, Schönberger | [arXiv](https://arxiv.org/abs/2407.20219) | 글로벌 SfM으로 COLMAP 정확도·속도 개선 | 수십 대 카메라 초기 외부 파라미터를 빠르게 |
| 2024 | BroadTrack: Broadcast Camera Tracking for Soccer | Magera et al. (EVS/ULiège) | [arXiv](https://arxiv.org/abs/2412.01721) | 카메라·삼각대 모델로 프레임 간 캘리브레이션 추적, 재투영 오차 절반 | 시간적 일관성·드리프트 보정의 최신 레퍼런스 |
| 2024 | Humans as a Calibration Pattern | Choi et al. (SNU/NAVER) | [arXiv](https://arxiv.org/abs/2412.19089) | 사람 포즈로 비동기·비캘리브레이션 영상의 시간 오프셋+포즈 추정 | 선수 포즈를 캘리브레이션 패턴으로 쓰는 재캘리브레이션 |
| 2025 | SoccerNet-v3D | Gutiérrez-Pérez, Agudo | [arXiv](https://arxiv.org/abs/2504.10106) | 다중 리플레이 캘리브레이션+동기화로 공 3D GT 삼각측량, 시차각 불확실성 분석 | 공 3D GT 만드는 방법론. 카메라 쌍 선택 기준 |
| 2025 | RocSync: Millisecond-Accurate Temporal Synchronization | Meyer et al. (ETH/Balgrist) | [arXiv](https://arxiv.org/abs/2511.14948) | LED 클록 장치로 이종 카메라 25+대를 1.34ms RMSE 동기화 | 하드웨어 트리거 불가 카메라 혼합 리그의 동기화 검증 장치 |

읽는 순서: Hartley-Sturm → Zhang → COLMAP → Homayounfar → Chen&Little → Sha → Citraro → Nie → KpSFR → TVCalib → PnLCalib → SoccerNet 2023 → BroadTrack → (동기화) Albl → Šmíd → Miyata → Choi → RocSync → (대규모) Panoptic → GLOMAP → SoccerNet-v3D.

보조(확인됨, 표 외): Dai, Li, Kneip "Rolling Shutter Camera Relative Pose: Generalized Epipolar Geometry" CVPR 2016 [arXiv](https://arxiv.org/abs/1605.00475) — 롤링셔터를 써야 할 때 에피폴라 수식. Maglo et al. "KaliCalib: A Framework for Basketball Court Registration" 2022 [arXiv](https://arxiv.org/abs/2209.07795) — 축구 외 종목(농구) SFR.

## 3. 구현 레포·도구

| 이름 | 링크 | 언어 | 라이선스 | 상태(최근 커밋/스타) | 용도 | 비고 |
|---|---|---|---|---|---|---|
| OpenCV calib3d | [GitHub](https://github.com/opencv/opencv/tree/4.x/modules/calib3d) | C++/Python | Apache-2.0 | 활발 | `calibrateCamera`, `solvePnP(RANSAC)`, `stereoCalibrate`, `triangulatePoints`, `findHomography`, ChArUco | 1차 도구. 공식 docs 페이지는 봇 접근 403이라 GitHub 경로를 링크 |
| COLMAP | [GitHub](https://github.com/colmap/colmap) | C++, pycolmap | BSD | 13.1k★, 활발 | SfM/MVS, 구장 정적 구조로 전체 카메라 외부 파라미터·BA | 고정 카메라 리그에는 "사전 내부 파라미터 고정" 옵션 사용 |
| GLOMAP | [GitHub](https://github.com/colmap/glomap) | C++ | BSD-3 | 2.4k★, **유지보수 종료** | 글로벌 SfM | 기능이 COLMAP `global` 매퍼로 흡수됨 |
| OpenMVG | [GitHub](https://github.com/openMVG/openMVG) | C++ | MPL-2.0 | 6.6k★ | SfM 라이브러리 | COLMAP 대안, 라이브러리 임베딩에 유리 |
| Kalibr | [GitHub](https://github.com/ethz-asl/kalibr) | Python/C++ (ROS) | BSD | 5.8k★ | 다중 카메라(AprilGrid), 카메라-IMU, **롤링셔터 캘리브레이션** | 카메라 진동 감지용 IMU를 붙일 때 필수. [멀티카메라 위키](https://github.com/ethz-asl/kalibr/wiki/Multi-camera-calibration) |
| MC-Calib | [GitHub](https://github.com/rameau-fr/MC-Calib) | C++17 | MIT | 580★, 2026 커밋 | 다중 ChArUco 보드로 다중 카메라 리그, 어안/원근 혼합, 비중첩 카메라 | 동기화된 **글로벌 셔터** 전제. Docker 제공 |
| multical | [GitHub](https://github.com/oliver-batchelor/multical) | Python | (LICENSE 파일 확인 필요) | 465★ | 다중 보드(ChArUco/AprilGrid), 비중첩 카메라용 hand-eye 모드 | 어안 모델 미지원 |
| mrcal | [GitHub](https://github.com/dkogan/mrcal) | C/Python | Apache-2.0 | 활발 (NASA/JPL) | 스플라인 렌즈 모델, **투영 불확실성 시각화** | "어느 영역이 캘리브레이션이 덜 됐나"를 정량화. 외야 모서리 점검용 |
| BabelCalib | [GitHub](https://github.com/ylochman/babelcalib) | MATLAB | MIT | ICCV 2021 | 중심 투영 카메라 범용 캘리브레이션 | 어안·반사식까지 한 프레임워크 |
| Anipose / aniposelib | [anipose](https://github.com/lambdaloop/anipose) · [aniposelib](https://github.com/lambdaloop/aniposelib) | Python | BSD-2 | 472★ | 다중 카메라 캘리브레이션+삼각측량 라이브러리(동물 포즈용) | 소규모(4~8대) 리그 캘리브레이션·삼각측량 프로토타입에 가장 빠름 |
| EasyMocap | [GitHub](https://github.com/zju3dv/EasyMocap) | Python | (LICENSE 파일 확인 필요) | 활발 | 다중 뷰 모캡, 내부·외부 파라미터 캘리브레이션 앱 포함 | `apps/calibration` 참고. [[04-pose-3d-human]]과 공유 |
| flashvideosynchronization | [GitHub](https://github.com/smidm/flashvideosynchronization) | Python | MIT | 연구용 | 플래시 기반 오프라인 동기화, 롤링셔터 서브ms | Šmíd & Matas 구현 |
| SCCvSD | [GitHub](https://github.com/lood339/SCCvSD) | Python/PyTorch | BSD-2 | 연구용 | Chen & Little 합성 데이터 SFR | 합성 포즈 DB 생성 코드 참고 |
| KpSFR | [GitHub](https://github.com/ericsujw/KpSFR) | Python/PyTorch | MIT | 연구용 | 키포인트 SFR + TS-WorldCup 데이터 | |
| tvcalib | [GitHub](https://github.com/MM4SPA/tvcalib) | Python/PyTorch | MIT | 연구용 | 분할→선분 대응→카메라 파라미터 미분 최적화 | 야구장 3D 모델로 교체해 재사용 가능한 구조 |
| PnLCalib / No-Bells-Just-Whistles | [PnLCalib](https://github.com/mguti97/PnLCalib) · [NBJW](https://github.com/mguti97/No-Bells-Just-Whistles) | Python/PyTorch | (레포 확인) | 2024~2026 | 키포인트 PnP + 선분 정밀화, SoccerNet 평가 스크립트 | 현재 SFR 최신. 베이스+파울라인 모델로 포팅 1순위 |
| sn-calibration | [GitHub](https://github.com/SoccerNet/sn-calibration) | Python | (레포 확인) | 챌린지 베이스라인 | SoccerNet-Calibration 데이터 로더·평가(JaC@5px) | 평가 코드 차용 |
| Agisoft Metashape | [홈](https://www.agisoft.com/) | 상용 GUI | 상용 | - | 사진측량 SfM/MVS | 구장 정밀 3D 모델(선·베이스 좌표 GT) 제작용 |

## 4. 데이터셋·벤치마크

| 이름 | 링크 | 규모 | 라벨 종류 | 라이선스 | 비고 |
|---|---|---|---|---|---|
| SoccerNet-Calibration | [GitHub](https://github.com/SoccerNet/sn-calibration) · [soccer-net.org](https://www.soccer-net.org/data) | 축구 방송 400경기 기반 | 피치 선분 끝점(2D), 원은 점 리스트; 출력은 카메라 파라미터 | README에 라이선스 명시 없음(사이트 약관 확인) | 평가 JaC@5px × 완성도 |
| WorldCup 2014 (Soccer Data) | [nhoma.github.io](https://nhoma.github.io/) | 수백 장 | 호모그래피 GT | 연구용 | Homayounfar 2017 공개. 페이지에 대회명 명시 없음 |
| TS-WorldCup | [KpSFR 레포](https://github.com/ericsujw/KpSFR) | 3,812장, 43영상(WC 2014·2018) | 시계열 호모그래피 | MIT(코드) | 시계열 SFR 평가 |
| SoccerNet-v3D / ISSIA-3D | [GitHub](https://github.com/mguti97/SoccerNet-v3D) | SoccerNet-v3 확장, ISSIA 6카메라 | 카메라 캘리브레이션, 다중 뷰 동기화, 공 3D(삼각측량) | GPL-2.0 | **다중 카메라 공 3D GT 생성 파이프라인**의 참고 모델 |
| CMU Panoptic Studio | [panoptic-toolbox](https://github.com/CMU-Perceptual-Computing-Lab/panoptic-toolbox) | 480 VGA + 31 HD 동기 뷰 | 시퀀스별 캘리브레이션 JSON, 3D 포즈 | 연구 전용(상업 불가) | 대규모 리그 캘리브레이션 파일 포맷 참고 |

야구 전용 캘리브레이션 데이터셋은 공개된 것을 찾지 못했다. 야구 영상 데이터셋 전반은 [[05-datasets-benchmarks-synthetic]] 참고.

## 5. 실전 팁과 한계

### 5.1 야구장 특수성
- **홈플레이트 근처 가림**: 포수·심판·타자가 홈플레이트와 배터박스 선을 상시 가린다. 홈플레이트 자체를 키포인트로 쓰면 경기 중 재캘리브레이션이 불가능하다. → 경기 전 빈 구장에서 홈플레이트·베이스·파울라인으로 정밀 캘리브레이션하고, 경기 중에는 **가려지지 않는 정적 특징**(백스톱 광고판 모서리, 펜스 기둥, 더그아웃 모서리, 조명탑)을 보조 기준점으로 등록해 드리프트만 추적.
- **구장마다 다른 구조**: 내야 치수(베이스 90ft, 마운드 60ft 6in)는 규정으로 고정, 외야 펜스·파울 지역·백스톱 거리는 구장마다 다르다. → 내야 치수는 공통 3D 모델, 구장별로 외야 펜스 폴리라인과 정적 특징점 좌표를 **구장 프로파일**로 측량(레이저 거리계 또는 Metashape 사진측량)해 저장.
- **조명 변화·야간**: 데이게임에서 그림자 경계가 선과 혼동됨. 야간 조명은 플리커(50/60Hz 또는 LED PWM)가 노출 시간에 따라 밝기 줄무늬를 만든다. → 노출 시간을 플리커 주기 배수로, 선 검출기는 그림자·야간을 포함한 데이터로 학습. 조명탑이 켜지는 순간 자동 노출이 흔들리므로 **수동 노출·게인 고정**.
- **비·먼지·벌레**: 빗방울·날벌레가 렌즈 앞에서 "공 후보"로 잡히고, 먼지가 렌즈를 덮어 왜곡 보정과 무관한 흐림을 만든다. → 하우징+히터+와이퍼, 벌레는 조명과 카메라를 떨어뜨려 설치. 흙 먼지는 베이스 슬라이딩 시 내야 카메라를 수 초 가린다 → 다중 카메라 중복으로 대응.
- **카메라 진동**: 관중석 난간·조명탑에 거치하면 응원·바람에 수 픽셀 떨린다. → 강성 마운트, IMU 보조, 프레임별 정적 특징점 기반 회전 보정(1.6절). 진동 주파수가 프레임레이트 근처면 앨리어싱으로 "느린 드리프트"처럼 보이므로 IMU 로그로 구분.
- **그라운드 정비**: 이닝 사이 흙 정비·선 재도색으로 라인 위치가 수 cm 바뀐다. 파울라인은 백묵이어서 경기 후반엔 지워진다. → 선보다 **베이스 앵커·홈플레이트·펜스**처럼 물리 고정물을 우선 기준점으로.

### 5.2 카메라 선정·배치
- **프레임레이트**: 150km/h 공은 120fps에서 프레임당 35cm, 240fps에서 17cm 이동. 홈플레이트 통과 순간을 "관측"하려면 240fps 이상이 안전하고, 120fps면 물리 모델 피팅으로 보간해야 한다. 타구(최대 180km/h+)는 더 빠르다.
- **셔터**: 글로벌 셔터 필수(1.7절). 노출 시간은 모션 블러 억제를 위해 ≤0.5ms 권장(150km/h에서 2cm 블러). 그만큼 밝은 렌즈·높은 게인이 필요 → 야간 노이즈와의 트레이드오프.
- **해상도 vs 초점거리**: 공(직경 7.3cm)이 최소 6~8픽셀로 찍혀야 중심 추정이 안정적. 거리 Z에서 픽셀 크기 = `Z·픽셀피치/f`. 외야용은 망원, 내야용은 광각이 되므로 **역할별 다른 렌즈**가 현실적.
- **홈플레이트 통과면 직접 관측 vs 외삽**: (a) 홈플레이트 좌우·상부에서 통과면을 직접 보는 카메라 쌍을 두면 판정 정확도가 가장 높지만, 포수·심판 가림과 설치 위치 제약이 크다. (b) 투수-포수 축에 측면으로 배치된 고속 카메라들로 릴리스~홈플레이트 전 구간 궤적을 삼각측량하고 물리 모델(드래그·마그누스)로 통과면을 외삽. 상용 시스템이 (b) 계열을 쓴다(상용 아키텍처는 [[07-commercial-systems-architecture-deployment]]). **권장: (b)를 기본으로, (a)는 검증용 고속 카메라 1~2대.**
- **인터페이스**: 다수 카메라·고프레임레이트면 GigE Vision(PTP 동기 가능, 장거리) 또는 CoaXPress. USB3는 케이블 길이 한계로 구장 규모에선 비추천.
- **배치 체크리스트**: 각 판정 영역(스트라이크 존, 1·2·3루 베이스, 파울 폴, 펜스 상단)에 대해 시차각 20° 이상 카메라 쌍 ≥2, 가림 시나리오(포수·주자·심판)별 최소 2뷰 생존 확인, 역광(서향 외야) 시간대 확인.

### 5.3 흔한 실패
- 체스보드를 너무 작게/멀리 찍어 왜곡 계수가 과적합 → 외야 모서리 재투영 오차 폭증. 영상 **가장자리까지** 패턴이 분포해야 한다. mrcal의 불확실성 맵으로 확인.
- 전체 RMS 재투영 오차 0.3px에 만족했는데 특정 카메라 쌍의 시차각이 5°라 3D 오차가 수십 cm. 쌍별 시차각·공분산을 반드시 출력.
- 동기화를 "타임스탬프가 같다"로 확인하고 끝냄. 실제 노출 중심 시각은 트리거 지연·노출 시간 차이로 다르다. LED 클록(RocSync 류) 또는 떨어지는 공 영상으로 **종단 검증**.
- 호모그래피만으로 공 위치를 구함. 공은 지면 위에 없다. 공은 PnP+삼각측량, 선수 발 위치는 호모그래피 — 둘을 구분.
- 재캘리브레이션 후 이전 판정과의 좌표계 불일치. 모든 캘리브레이션에 버전·시각을 붙여 궤적 데이터와 함께 저장.

### 5.4 정확도·지연·비용 트레이드오프
- 카메라 수 ↑ → 가림·정확도 ↑, 동기화·대역폭·캘리브레이션 노동 ↑. 12대 240fps 2MP 비압축은 수십 Gbps → 엣지에서 공 후보만 추출해 전송하는 구조가 필요([[07-commercial-systems-architecture-deployment]]).
- 실시간 판정은 삼각측량+물리 피팅이 수 ms면 충분하지만, BA 기반 재캘리브레이션은 초 단위 → 백그라운드 스레드에서 돌리고 다음 투구부터 적용.

## 6. 우리 파이프라인에서의 위치

```
[구장 측량/3D 모델] ─┐
[체스보드/ChArUco]  ─┼→ (오프라인) 내부 파라미터 + 초기 외부 파라미터 + BA
[PTP/트리거 설정]   ─┘            ↓
카메라 N대 프레임(타임스탬프) → 왜곡 보정·시각 정렬 → [이 모듈: 투영 행렬 P_i(t), 동기 시각]
        ↓                                   ↓
[[02-ball-detection-tracking-trajectory]] : 2D 공 검출 → 에피폴라 매칭 → 삼각측량 → 3D 궤적
[[03-player-detection-mot-reid]]          : 2D 박스/발 위치 → 호모그래피로 운동장 좌표
[[04-pose-3d-human]]                      : 다중 뷰 2D 키포인트 → 삼각측량 → 3D 포즈(타자 무릎·어깨 = 스트라이크 존 높이)
        ↓
[[06-event-recognition-rules-simulation]] : 스트라이크 존 통과 판정, 베이스 터치, 파울/페어, 펜스 통과
        ↑
온라인 재캘리브레이션 루프: 정적 특징·베이스 재검출 → 드리프트 판정 → P_i(t) 갱신 → 버전 기록
```

- 입력: 원시 프레임 + 하드웨어 타임스탬프, 구장 프로파일(3D 기준점 좌표).
- 출력: 카메라별 `K_i, D_i, R_i(t), t_i(t)`, 공통 시각축, 쌍별 삼각측량 공분산, 캘리브레이션 버전 ID.
- 평가 데이터·합성 데이터 생성(야구장 3D 모델 렌더링 → SFR 학습)은 [[05-datasets-benchmarks-synthetic]].

## 7. 다음에 읽을 것 / 미확인 사항

- Triggs et al. "Bundle Adjustment — A Modern Synthesis" (1999/2000): Springer·HAL 모두 봇 차단으로 페이지 내용 미확인. BA 이론의 표준 레퍼런스 `(미확인 링크)`.
- Furgale et al. "Unified Temporal and Spatial Calibration for Multi-Sensor Systems" IROS 2013 (Kalibr 원 논문): IEEE 페이지 로딩만 확인, 본문 미확인 `(미확인)`.
- Rameau et al. "MC-Calib: A generic and robust calibration toolbox for multi-camera systems" CVIU 2022: 레포는 확인, 논문 DOI 페이지 직접 미확인 `(미확인)`.
- Meyer et al. "Subframe Temporal Alignment of Non-Stationary Cameras" BMVC 2008: 검색으로 존재만 확인, 원문 미확인 `(미확인)`.
- Basler 백서 "Multi-camera applications with GigE Vision 2.0"(PTP·Scheduled Action Command 정확도 수치): 사이트 봇 차단(406) `(미확인)`.
- ReliaSolve 사례 글(6카메라 야구 피치 트래킹, 홈플레이트·마운드 정렬 피듀셜, 1/4인치 이내): [블로그](https://reliasolve.com/?p=415) 접근·내용 확인. 단, 학술 검증 없는 업체 사례 — 기술 세부는 미공개.
- 야구 전용 SFR/캘리브레이션 **학술 논문·공개 데이터셋은 이번 조사에서 없음**. 다음 조사 키워드: "baseball broadcast homography", "pitch tracking calibration", KBO/NPB 방송 데이터. 상용(Hawk-Eye/Statcast, TrackMan, Rapsodo, YakkerTech) 카메라 수·배치는 [[07-commercial-systems-architecture-deployment]]에서 다루되 공개 수치는 대부분 미검증.
- 삼각측량 오차를 카메라 수·베이스라인의 함수로 **정량 측정한 스포츠 논문**은 찾지 못함. SoccerNet-v3D의 시차각 논의가 가장 가까움. 자체 시뮬레이션(구장 3D 모델 + 가상 카메라 + 노이즈)으로 채워야 한다.
- OpenCV 공식 docs 페이지(docs.opencv.org calib3d)는 봇 접근 403 — 존재는 알지만 본문 미확인. GitHub 모듈 경로로 대체.
- multical, EasyMocap, PnLCalib, sn-calibration의 라이선스는 레포 페이지에서 명시 확인 못 함 → LICENSE 파일 직접 확인 필요.

## 출처 확인 로그

- 2026-10-27: 논문 22편(표 20 + 보조 2) 링크 전부 접근 확인(arXiv abs 또는 CVF 공개 페이지, HTTP 200). 레포 19개 GitHub 페이지 200 확인. 데이터셋 5개 호스팅 페이지 200 확인. 기타 확인: Zhang MSR 페이지, Hartley 삼각측량 PDF, ReliaSolve 사례 글, agisoft.com.
- 미확인 7건(7절): Triggs BA, Kalibr IROS 2013 본문, MC-Calib CVIU 논문 페이지, Meyer BMVC 2008, Basler 백서, OpenCV docs 본문, 일부 레포 라이선스.
- 확인 방법: WebFetch(arXiv abs/GitHub) + curl HTTP 상태 코드(CVF openaccess, 기타). CVF 페이지는 WebFetch가 403이라 curl로 제목·저자 추출.
