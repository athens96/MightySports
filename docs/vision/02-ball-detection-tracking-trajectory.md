# 공 검출·추적·3D 궤적 복원·물리 모델

> 한 줄 요약: 수 픽셀 크기로 날아가는 야구공을 각 카메라에서 찾아내고(검출), 프레임 간에 이어 붙이고(2D 추적), 여러 카메라를 합쳐 3D 궤적으로 만들고(삼각측량+시간 정합), 물리 모델(중력·항력·마그누스)로 보정·외삽해 홈플레이트 통과 위치·타구 착지점을 내는 모듈. 스트라이크/볼·파울/페어·홈런 판정의 입력이 여기서 나온다.

## 1. 개요와 핵심 개념

**왜 어려운가**
- **크기**: 야구공 지름 약 7.3 cm. 4K(3840px) 카메라, 수평 화각 60°(초점거리 ≈ 3,330 px)로 20 m 거리의 공을 보면 약 12 px. 1080p면 6 px. 투수판 뒤 외야 카메라에서는 그보다 작다.
- **속도와 블러**: 투구 160 km/h ≈ 44 m/s. 노출 1 ms면 4.4 cm, 공 지름의 절반이 흘러간다. 투구가 홈플레이트까지 가는 시간은 약 0.4 s. 120 fps면 ~50 프레임, 300 fps면 ~120 프레임이 전부다.
- **외형 불변성 없음**: 공은 텍스처가 거의 없는 흰 구. 흰 유니폼·흰 선·조명 반사와 구분할 단서는 "움직임"과 "궤적 일관성"뿐이다.
- **가림**: 릴리스 직전은 투수 손, 홈플레이트 근처는 타자·포수·심판이 가린다. 정확도가 가장 중요한 구간(홈플레이트 통과면)이 가장 많이 가려진다.

**용어**
- **Heatmap 기반 검출**: 박스 대신 공 중심에 가우시안 히트맵을 회귀. 소형 객체에 유리. TrackNet 계열, DeepBall, WASB가 이 방식.
- **MIMO(Multiple-In Multiple-Out)**: 연속 N프레임을 입력해 N프레임의 히트맵을 동시에 출력. TrackNetV2부터.
- **FMO(Fast Moving Object)**: 한 노출 동안 자기 크기보다 더 멀리 이동하는 객체. 블러 띠(streak) 자체를 검출·복원하는 연구 줄기.
- **9-파라미터(9P) 모델**: 궤적을 등가속 운동으로 근사. 초기 위치 3 + 초기 속도 3 + 평균 가속도 3 = 9개. PITCHf/x가 채택, Statcast·Baseball Savant의 `vx0, vy0, vz0, ax, ay, az`가 그대로 이것이다.
  - `x(t) = x0 + v0·(t−t0) + ½·a·(t−t0)²`
- **좌표계(PITCHf/x 관습)**: 원점 홈플레이트 꼭짓점, x축 포수 기준 오른쪽, y축 2루 방향, z축 위. 속도는 y=50 ft 지점에서의 값으로 보고된다.
- **움직임(movement)**: 궤적이 직선에서 벗어난 양에서 중력 효과를 뺀 것. 마그누스 힘 + 비(非)마그누스(seam-shifted wake) 성분.
- **힘 모델**
  - 중력: `a_g = −g ẑ`
  - 항력: `a_D = −K·C_D·v²·v̂`, `K = ρA/(2m)`
  - 마그누스: `a_M = K·C_L·v²·(ω̂ × v̂)`, `C_L`은 스핀 파라미터 `S = Rω/v`의 함수
  - 자이로스핀(진행 방향 축 회전)은 움직임을 만들지 않는다 → 궤적만으로는 스핀의 3D 축 전체를 알 수 없다. 이게 광학 추적에서 공 표면(실밥)을 봐야 하는 이유.

## 2. 기반 논문

### 2a. 검출·추적·3D 복원 (컴퓨터 비전)

| 연도 | 논문 | 저자/기관 | 링크 | 한 줄 요약 | 우리 목표와의 관련 |
|---|---|---|---|---|---|
| 2004 | A trajectory-based ball detection and tracking algorithm in broadcast tennis video | Yu, Sim, Wang, Cheong (I2R/NUS) | [ICIP 2004, DOI](https://doi.org/10.1109/ICIP.2004.1419482) | 프레임마다 후보를 여럿 뽑고, 시간축으로 "궤적이 되는 후보 조합"만 골라내는 고전 접근 | 딥러닝 이전의 기본기. 검출기가 무엇이든 후보→궤적 일관성 필터는 지금도 필요 |
| 2008 | Real-time modeling of 3-D soccer ball trajectories from multiple fixed cameras | Ren, Xu, Orwell, Jones (Kingston) | [TCSVT, Strathprints](https://strathprints.strath.ac.uk/29273/) | 고정 다중 카메라에서 공 3D 궤적을 실시간 복원. 상태(구름/공중/소유/아웃) 별 운동 모델, 3D 추정을 2D 검출에 피드백 | 다중 카메라 야구에 그대로 이식 가능한 구조(상태별 모델, 3D→2D 피드백) |
| 2016 | The World of Fast Moving Objects | Rozumnyi, Kotera, Sroubek, Novotny, Matas (CTU) | [arXiv 1611.07889](https://arxiv.org/abs/1611.07889) | 노출 중 자기 크기 이상 이동하는 FMO 정의, 블러 띠 검출·추적·외형/회전축 복원 | 저속 카메라에서 투구가 띠로 찍힐 때. 띠 길이로 속도, 띠 양끝으로 서브프레임 위치 |
| 2019 | DeepBall: Deep Neural-Network Ball Detector | Komorowski, Kurzejamski, Sarwas | [arXiv 1902.07304](https://arxiv.org/abs/1902.07304) | 완전 합성곱 + hypercolumn, 임의 크기 입력에서 공 신뢰도 맵 출력 | 롱샷(외야 카메라)에서 작은 공 검출의 기준선 |
| 2019 | TrackNet: A Deep Learning Network for Tracking High-speed and Tiny Objects in Sports Applications | Huang, Liao, Chen, İk, Peng (NCTU) | [arXiv 1907.03698](https://arxiv.org/abs/1907.03698) | 연속 프레임 입력 → 히트맵 출력으로 테니스공 위치 추정. 소형·고속 공 추적의 사실상 표준 출발점 | 모든 공 추적 논문이 이 위에 있다. 먼저 읽을 것 |
| 2020 | TrackNetV2: Efficient Shuttlecock Tracking Network | Sun, Chung, Yu, Hsu, Chuang, Lin, İk (NCTU) | [요약(hyper.ai)](https://hyper.ai/en/papers/tracknetv2-efficient-shuttlecock-tracking) | MIMO 구조, 2D 실수 히트맵 + weighted CE로 2.6→31.8 fps. 셔틀콕 55,563 프레임 데이터셋 | 실시간성 확보 방법. 원 저장소(nol.cs.nctu.edu.tw) 접속 불가 → 7절 |
| 2020 | Efficient Golf Ball Detection and Tracking Based on CNNs and Kalman Filter | Zhang, Zhang, Yang, Wang, Wang | [arXiv 2012.09393](https://arxiv.org/abs/2012.09393) | 칼만 예측 위치 주변 패치만 CNN 검출 → 갱신. YOLOv3/v4·Faster R-CNN·SSD 비교 | "예측→ROI 검출" 루프는 고해상도·고fps에서 연산량을 줄이는 실전 패턴 |
| 2020 | DeFMO: Deblurring and Shape Recovery of Fast Moving Objects | Rozumnyi, Oswald, Ferrari, Matas, Pollefeys (ETH/CTU) | [arXiv 2012.00595](https://arxiv.org/abs/2012.00595) | 블러 한 장 + 배경 → 서브프레임별 선명 외형·위치 생성 | 블러 띠에서 시간 해상도를 "되살리는" 접근. 저fps 보조 카메라 활용 아이디어 |
| 2022 | Slicing Aided Hyper Inference (SAHI) | Akyon, Altinuc, Temizel | [arXiv 2202.06934](https://arxiv.org/abs/2202.06934) | 이미지를 타일로 쪼개 추론·미세조정, 소형 객체 AP 개선 | 범용 검출기(YOLO)로 공을 찾을 때 가장 싼 개선책 |
| 2022 | Towards Large-Scale Small Object Detection: Survey and Benchmarks | Cheng et al. (NWPU) | [arXiv 2207.14096](https://arxiv.org/abs/2207.14096) | 소형 객체 검출 서베이 + 벤치마크 2종 | 소형 객체 검출 설계 선택지(해상도·앵커·손실) 지도 |
| 2022 | Ball 3D Localization From A Single Calibrated Image | Van Zandycke, De Vleeschouwer (UCLouvain) | [arXiv 2204.00003](https://arxiv.org/abs/2204.00003) | 캘리브레이션된 단안에서 공의 픽셀 지름 → 거리 → 3D | 카메라 1~2대만 공을 볼 때 깊이 보조 단서. 공 크기가 규격이라 야구에 유리 |
| 2022 | MonoTrack: Shuttle trajectory reconstruction from monocular badminton video | Liu, Wang | [arXiv 2204.01899](https://arxiv.org/abs/2204.01899) | 코트 기하 + 운동 물리 + 2D 추적을 묶어 단안에서 3D 궤적 | 방송 영상 1대로 3D를 복원하는 설계의 참고 |
| 2022 | Magnus-Forces Analysis of Pitched-Baseball Trajectories Using YOLOv3-Tiny | Wen, Chang, Lan, Zheng | [Applied Sciences, DOI](https://doi.org/10.3390/app12115540) | 방송 영상에서 YOLOv3-tiny로 투구 검출, 공기역학으로 속도·회전수 추정. 속도 오차 1.88%, 회전수 7.51% | **야구 특화**. 2D 궤적에서 물리 파라미터를 역산하는 가장 단순한 선례 |
| 2023 | TrackNetV3: Enhancing ShuttleCock Tracking with Augmentations and Trajectory Rectification | Chen, Wang (NYCU) | [MMAsia 2023 PDF](https://people.cs.nycu.edu.tw/~yushuen/data/TrackNetV3.pdf) | 배경 추정 입력 + mixup, 가림 구간을 예측 궤적으로 inpainting. 정확도 87.72→97.51% | 가림 구간 복구(rectification) 모듈은 포수 미트·심판 가림에 직접 대응 |
| 2023 | Widely Applicable Strong Baseline for Sports Ball Detection and Tracking (WASB) | Tarashima, Haq, Wang, Tagawa (NTT) | [arXiv 2311.05237](https://arxiv.org/abs/2311.05237) | 고해상도 특징 + 위치 인식 학습 + 시간 일관 추론. 5개 종목 데이터셋에서 6개 기존법 능가 | 현재 가장 범용적인 공 검출 기준선. 야구 미세조정의 출발점 |
| 2024 | Neural Network-Based Tracking and 3D Reconstruction of Baseball Pitch Trajectories from Single-View 2D Video | Hsieh | [arXiv 2405.16296](https://arxiv.org/abs/2405.16296) | CSRT로 공·기준점 2D 추적 → MLP로 3D 회귀 | **야구 특화** 단안 3D. 정량 지표 없음, 아이디어 수준으로만 참고 |
| 2025 | SoccerNet-v3D | Gutiérrez-Pérez, Agudo | [arXiv 2504.10106](https://arxiv.org/abs/2504.10106) | 동기화된 방송 뷰의 2D 공 라벨을 삼각측량해 3D GT 생성, 단안 베이스라인 제공 | "다중 뷰 삼각측량으로 GT 만들고 단안 모델 학습"은 우리 데이터셋 구축 전략과 같다 |

### 2b. 투구·타구 물리 모델 (Alan Nathan 외, 기술 문서)

| 연도 | 문서 | 저자 | 링크 | 한 줄 요약 | 우리 목표와의 관련 |
|---|---|---|---|---|---|
| 2006 | The Effect of Spin on the Flight of a Baseball | Nathan, Hopkins, Chong, Kaczmarski | [arXiv physics/0605041](https://arxiv.org/abs/physics/0605041) | 피칭머신+모션캡처로 50–110 mph, 1500–4500 rpm에서 양력 계수 측정. S=0.1–0.6 | C_L(S) 모델의 1차 출처 |
| 2009 | Determining the Drag Coefficient from PITCHf/x Data | Hall, Nathan | [PDF](http://baseball.physics.illinois.edu/LiftDrag-1.pdf) | 9P 데이터에서 C_D·C_L·스핀축을 빠르게 뽑는 절차. C_D를 "추적 시스템 건전성 지표"로 제안 | 우리 시스템의 자가 진단: 추정 C_D 분포가 튀면 캘리브레이션/동기화 문제 |
| 2011 | PITCHf/x Nine-Parameter Trajectory Model Fitting | Pendleton (Sportvision) | [PDF](http://baseball.physics.illinois.edu/PitchFX_9P_Model-4.pdf) | 2대 카메라, 프레임 타임스탬프+블롭 → 왜곡 보정 → 등가속 모델 최소제곱 적합 | **다중 카메라 3D 복원의 원형**. 그대로 구현 가능한 수준의 기술 메모 |
| 2012 | Determining Pitch Movement from PITCHf/x Data | Nathan | [PDF](http://baseball.physics.illinois.edu/Movement.pdf) | "움직임"의 정의와 중력 제거 방식. 기존 방식의 계통 편향 지적 | 변화량 지표를 낼 때 정의를 통일하기 위해 |
| 2014 | Simplified Models for the Drag Coefficient of a Pitched Baseball | Kagan, Nathan | [Physics Teacher, PDF](https://physics.csuchico.edu/kagan/professional/papers/drag.pdf) | 1D 모델로 드래그 길이(예: 186 ft) 계산, 공기 밀도의 온도·습도·고도 의존 | 구장별·날씨별 보정 상수의 출처 |
| 2015 | All Spin Is Not Alike | Nathan | [Baseball Prospectus](https://www.baseballprospectus.com/news/article/25915/prospectus-feature-all-spin-is-not-alike/) | 총 스핀 vs 유효(transverse) 스핀. 자이로스핀은 움직임 0. 측정 오차 약 2인치 | "회전수"를 출력할 때 무엇을 말하는지 정의 |
| 2015/2020 | Determining the 3D Spin Axis from Statcast Data | Nathan | [PDF](http://baseball.physics.illinois.edu/trackman/SpinAxis.pdf) | 총 스핀 크기 + 궤적의 스핀 유도 편향으로 스핀축 방향 추정 | 궤적만으로 가능한 스핀축 추정의 한계와 공식 |
| 2021 | What Is The Hawkeye Spin Data Teaching Us? I | Nathan | [PDF](https://baseball.physics.illinois.edu/HawkeyeSpinAnalysis-Part%20I-rev1.pdf) | Hawk-Eye는 ω의 3성분을 직접 측정 → 마그누스/비마그누스 분리 공식 정리 | 광학 스핀 측정의 목표 사양. seam-shifted wake를 다루려면 필요 |
| 2016–2026 | Trajectory Calculator (3D) | Nathan | [페이지](http://baseball.physics.illinois.edu/trajectory-calculator-new3D.html) | 투구·타구 3D 궤적 스프레드시트. 백/사이드/자이로스핀, 온도·고도·습도·바람, 스핀 감쇠(2026-06) | 홈런 비거리·착지점 예측 모듈의 레퍼런스 구현. 단위 테스트 기준값으로 쓸 것 |

### 2c. 특허 (상용 시스템의 공개 기술 설명)

| 연도 | 특허 | 출원인 | 링크 | 한 줄 요약 | 우리 목표와의 관련 |
|---|---|---|---|---|---|
| 1999 | Ball tracking and trajectory prediction (GB2357207A) | Roke Manor Research / Hawkins, Sherry | [Google Patents](https://patents.google.com/patent/GB2357207A/en) | Hawk-Eye 원조. 4대 이상 카메라, 색 무관 검출, 3D 위치 → 궤적 예측(크리켓 LBW) | 외삽으로 판정하는 구조가 20년 전부터 동일 |
| 2007 | Tracking an object with multiple asynchronous cameras (US8335345B2) | Sportvision / White, Alt | [Google Patents](https://patents.google.com/patent/US8335345B2/en) | 비동기 카메라들의 검출을 운동방정식에 함께 적합. 3대 이상이면 시선(line of position) 거리 최소화로 위치 | **하드웨어 동기화 없이** 삼각측량하는 방법. 저가 카메라 구성에 핵심 |
| 2021 | Methods and systems to track a moving sports object trajectory in 3D using multiple cameras (US12154284B2) | Maiden AI | [Google Patents](https://patents.google.com/patent/US12154284B2/en) | NN 2D 후보 + 투영행렬 + 3D 물리 모델을 함께 최적화. 비동기 허용 | 2020년대식 구현의 청사진. 후보 선택과 물리 적합을 한 최적화로 |

## 3. 구현 레포·도구

| 이름 | 링크 | 언어 | 라이선스 | 상태(최근 커밋/스타) | 용도 | 비고 |
|---|---|---|---|---|---|---|
| WASB-SBDT | https://github.com/nttcom/WASB-SBDT | Python | MIT | ★203, 2023-11 공개 | 공 검출·추적 기준선 + 5종목 데이터셋 다운로드 스크립트 | DeepBall·TrackNetV2·MonoTrack 평가 코드 포함. 미세조정 시작점 |
| TrackNetV3 | https://github.com/qaz812345/TrackNetV3 | Python | MIT(코드+체크포인트) | ★320 | 셔틀콕 추적 + 궤적 보정 | 배경 추정 입력·inpainting 모듈 재사용 |
| TrackNet (PyTorch, 비공식) | https://github.com/yastrebksv/TrackNet | Python | 미표기 | ★257 | 테니스공 TrackNet 재현 | 원 저장소(nol.cs.nctu.edu.tw) 접속 불가 시 대안 |
| DeFMO | https://github.com/rozumden/DeFMO | Python | MIT | ★179 | 블러 띠 → 서브프레임 복원 | 저fps 카메라 보조 실험용 |
| SAHI | https://github.com/obss/sahi | Python | (LICENSE 파일, 종류 미표기) | ★5.6k | 타일 추론으로 소형 객체 검출 | YOLO류와 바로 결합 |
| BaseballCV | https://github.com/dylandru/BaseballCV | Python 3.11+ | MIT / AGPL-3.0 이중 | ★20, 1,108 커밋 | **야구 특화** YOLO·RF-DETR·Florence2 공/배트/글러브/홈플레이트 모델 + 데이터셋 | 상업 사용은 별도 라이선스. 방송·아마추어 영상 라벨 보유 |
| baseball-tracking | https://github.com/pascalewalters/baseball-tracking | Python | 미표기 | ★10, 14 커밋 | YOLOv3 투구 검출→보간→릴리스 포인트, 스핀축 텍스처 정합 | README에 "흰 바지 앞에서 실패" 등 실패 기록이 유용. 회전수 추정은 미완 |
| pybaseball | https://github.com/jldbc/pybaseball | Python | MIT | ★1.7k | Baseball Savant Statcast 피치 단위 데이터(9P, plate_x/z, sz_top/bot, spin) 다운로드 | 우리 추정치의 비교 기준(ground truth 대용) |
| Baseball Savant CSV docs | https://baseballsavant.mlb.com/csv-docs | – | – | – | 필드 정의: `release_pos_*`, `vx0..az`(y=50 ft), `plate_x/z`, `sz_top/bot`, `release_spin`, `spin_axis`, `release_extension` | 2026부터 `plate_x/z`가 플레이트 앞면→중간면 기준으로 바뀜(ABS 일치) |
| Trajectory Calculator 3D | http://baseball.physics.illinois.edu/trajectory-calculator-new3D.html | Excel | – | 2026-06 갱신 | 투구·타구 궤적 수치 적분 | 물리 모듈 회귀 테스트의 기준값 생성 |
| OpenBiomechanics (Driveline) | https://github.com/drivelineresearch/openbiomechanics | 데이터 | 코드 MIT / 데이터 CC BY-NC-SA 4.0 + 프로구단 제한 | ★346 | 투구 411시행 mocap(`pitch_speed_mph`), 타격 677시행 + HitTrax 604행 | 공 자체 궤적은 없음. 타구 발사 조건 분포 참고 |
| MLB-YouTube | https://github.com/piergiaj/mlb-youtube | Python | 미표기 | ★102 | 2017 PS 20경기, 4,290 세그먼트 클립(Swing/Strike/Ball/Hit/Foul…) | 피치 속도·구종 예측 벤치마크. 공 좌표 라벨은 없음 |

## 4. 데이터셋·벤치마크

| 이름 | 링크 | 규모 | 라벨 종류 | 라이선스 | 비고 |
|---|---|---|---|---|---|
| TrackNet 테니스 | https://arxiv.org/abs/1907.03698 (레포 참조) | 2017 유니버시아드 1경기 방송 | 프레임별 공 중심 (x,y) + 가시성 | 미표기 | 작고 깨끗함. 파이프라인 연결 확인용 |
| TrackNetV2 셔틀콕 | 원 저장소 접속 불가 (7절) | 18경기 55,563 프레임 | 공 중심 + 가시성 | 미표기 | TrackNetV3 레포가 동일 데이터 사용 |
| WASB 멀티스포츠 | https://github.com/nttcom/WASB-SBDT | 축구·테니스·배드민턴·배구·농구 5종 | 공 중심 | 각 원 데이터셋 라이선스 | 종목 간 일반화 검증. 야구 없음 |
| BaseballCV datasets | https://github.com/dylandru/BaseballCV | 방송·아마추어 YOLO/COCO 라벨, 미라벨 원본, 2024-04 글러브 추적 수치 10만+ 플레이 | 공·배트·글러브·홈플레이트·투수판·베이스 박스 | MIT/AGPL 이중 | **현재 유일한 공개 야구공 박스 라벨**. 좌표계·fps는 방송 기준 |
| Baseball Savant / Statcast | https://baseballsavant.mlb.com/statcast_search | 2015~ 전 MLB 투구(2023년 72.5만 투구, 12.5만 타구) | 9P 궤적, 플레이트 통과점, 존 상하단, 스핀, 타구 속도·각·거리 | MLB 이용약관 | 영상 없음. 수치 GT로만 사용 |
| MLB-YouTube | https://github.com/piergiaj/mlb-youtube | 42시간+, 4,290 클립 | 행동 라벨, 피치 속도·구종 | 미표기 | 공 좌표 없음. 이벤트 인식용 → [[06-event-recognition-rules-simulation]] |
| OpenBiomechanics | https://github.com/drivelineresearch/openbiomechanics | 투구 411 / 타격 677 시행 | mocap C3D, 투구 속도, HitTrax 타구 | CC BY-NC-SA 4.0 + 제한 | 합성 데이터 생성 시 발사 조건 분포 |

야구 특화 **다중 카메라 + 공 3D GT** 공개 데이터셋은 확인하지 못했다. 자체 수집이 필요하다 → [[05-datasets-benchmarks-synthetic]].

## 5. 실전 팁과 한계

### 5.1 야구 특수성

- **흰 공 vs 흰 유니폼·흰 선**: 색/밝기 기반 검출은 홈 유니폼 앞에서 무너진다(baseball-tracking README의 "흰 바지 앞에서 실패"가 전형). 시간축 입력(연속 3~5프레임)과 배경 추정(TrackNetV3)으로 "움직이는 흰 점"만 남겨라. 정적 배경 차분은 카메라가 고정일 때만 쓰고, 타자·투수 몸 영역은 [[03-player-detection-mot-reid]]의 마스크로 제외.
- **릴리스 순간 가림**: 공이 손에서 나오는 첫 2~3프레임은 거의 못 본다. Hawk-Eye도 "손을 떠나는 순간을 본다"는 것이 레이더 대비 장점으로 홍보될 정도. 투수 손 위치는 [[04-pose-3d-human]]의 손목 키포인트로 대체하고, 릴리스 포인트는 궤적을 역외삽해 손목 궤적과 교차시키는 것이 안전하다. Statcast의 `release_extension`도 측정이 아니라 적합값에 가깝다.
- **포수 미트 근처**: 플레이트 통과 직후 공은 미트에 사라진다. 통과면 위치는 **마지막 관측 뒤로 외삽**이 아니라, 앉은 포수·심판보다 높은 카메라(1루·3루 측 상단, 중견수 방향 고정 카메라)에서 통과 전후를 직접 보는 배치로 해결하는 것이 먼저다. KBO ABS가 1루·3루·외야 중앙 3대를 쓰는 이유.
- **야간 조명 플리커**: LED/방전등은 전원 주파수(60 Hz)의 2배인 120 Hz로 깜빡인다. 120 fps 카메라는 비트 주파수가 0에 가까워 프레임마다 밝기가 달라 보인다. 노출을 1/120 s의 정수배로 두거나(그러면 블러가 커짐) 셔터 동기화·전역 셔터·고속 fps(240/300)로 평균화. 밝기 정규화된 차분 입력을 쓰면 네트워크는 덜 흔들린다.
- **비·먼지·벌레·새·날리는 비닐**: 모두 "작고 빠른 흰 점"이다. 단일 프레임 검출기는 반드시 속는다. 방어선은 (1) 다중 카메라 교차 검증(한 카메라에만 보이는 후보 폐기), (2) 물리 모델 잔차(투구는 등가속으로 1 cm대 잔차, 벌레는 아님), (3) 투구 구간의 시공간 게이트(투수판→홈플레이트 원통 안, 0.3~0.6 s).
- **모션 블러**: 44 m/s에서 1/1000 s 노출이면 4.4 cm 띠. 히트맵 라벨을 띠 중심이 아니라 띠의 "선두/후미"로 나누면 서브프레임 시각을 얻는다(FMO 아이디어). 전역 셔터가 없으면 롤링 셔터 때문에 행별 시각이 다르니 캘리브레이션 때 같이 추정 → [[01-camera-calibration-multiview-geometry]].
- **공 크기 단서**: 공 지름은 규격(약 7.3 cm)이라 픽셀 지름으로 깊이를 낼 수 있다(Van Zandycke 2022). 하지만 10 px 공에서 1 px 오차는 10% 깊이 오차. 삼각측량 보조로만.

### 5.2 2D 추적

- 검출기 출력은 "최고점 1개"가 아니라 상위 k개 후보를 그대로 넘겨라. 후보 선택은 궤적 일관성(Yu 2004)과 물리 잔차가 한다.
- 칼만 필터 상태는 [x, y, vx, vy] 등속이 아니라 **3D 등가속 모델을 카메라에 투영한 것**을 쓰는 편이 맞다. 2D에서는 투시 때문에 가속이 일정하지 않다.
- 가림 구간은 추적을 끊지 말고 "미관측" 상태로 예측만 진행. TrackNetV3의 inpainting은 같은 일을 학습으로 한다.

### 5.3 다중 카메라 3D

- **시간 정합이 캘리브레이션보다 어렵다.** 44 m/s에서 1 ms 오차 = 4.4 cm. 하드웨어 트리거가 없으면 Sportvision 특허(US8335345B2) 방식으로: 각 카메라의 타임스탬프를 믿고, 프레임 쌍을 맞추지 말고 **모든 관측을 한 운동방정식에 함께 적합**한다. 이러면 비동기도 되고, 한 카메라가 빠져도 식이 성립한다.
- **외삽 구간**: 공이 모든 카메라에서 안 보이는 구간(릴리스 직후, 플레이트 통과 전후)은 9P 모델로 외삽한다. 외삽 거리 1 m(≈23 ms)면 위치 노이즈가 수 mm라도 가속도 추정 오차 때문에 통과점 오차가 커진다. 외삽을 줄이는 유일한 방법은 **통과면을 직접 보는 카메라 추가**다.
- **카메라 대수(3대 vs 12대)**
  - 3대(KBO ABS식: 1루·3루·외야 중앙): 삼각측량에는 충분. 그러나 한 대가 와이어캠·심판에 가려지면 2대, 베이스라인이 나빠지면 깊이 오차 급증. 가림이 많은 플레이트 근처가 바로 그 구간. KBO는 그래도 실측 대비 평균 4.5 mm(수평 4.5·수직 4.4), 추적률 99.9%를 보고했다. 조건: 고정 설치, 경기 전 3D 스캔·캘리브레이션, 경기 4시간 전 점검.
  - 12대(MLB Statcast/Hawk-Eye): 투구 전용 고속 5대(2023년부터 300 fps, 8 MP) + 선수·타구용 7대(50 fps, 11 MP). 투구를 5개 시점에서 보니 가림에 강하고, 외삽 구간이 거의 없으며, 공 표면 회전(ω 3성분)까지 측정한다. 타구 추적률 89%→99%는 카메라 수가 아니라 **외야 커버리지**가 만든 수치.
  - 우리 결론: 투구 판정만이면 3~4대(플레이트 양측 상단 2 + 중견수 1 + 백스톱 상단 1)로 시작하되 **홈플레이트 통과면을 2대 이상이 가림 없이 보도록** 배치. 타구·홈런·파울까지 가려면 외야 4대 이상이 추가로 필요하고, 그건 fps보다 화각·해상도 문제.
- **자가 진단**: 추정된 C_D 분포를 매 경기 기록하라(Hall & Nathan 2009). 투구 C_D가 상식 범위(대략 0.3~0.4대)를 벗어나거나 구장·시간대별로 계통 이동하면 캘리브레이션·동기화·공기밀도 보정 중 하나가 틀린 것이다.

### 5.4 물리 모델과 스핀

- 궤적 적합은 9P(등가속)로 충분히 정확하다(투구 0.4 s 동안 속도 변화 ~10%). 하지만 **타구**는 비행 4~6 s, 속도 50 m/s→20 m/s로 크게 변해 등가속이 깨진다. 타구는 수치 적분(Trajectory Calculator 방식) + 바람·고도·습도 보정으로 간다.
- 궤적만으로는 **유효 스핀(transverse)** 만 나온다. 자이로스핀·총 회전수·seam-shifted wake는 공 표면을 보는 고fps(≥300) 근접 카메라가 있어야 한다(Nathan 2015, 2021). 방송 영상에서 "회전수 7.5% 오차"(Wen 2022)는 마그누스 역산이라 유효 스핀 가정이 들어간 값이다.
- **발사 속도·각도**는 타격 직후 3~5프레임(≈30~50 ms)의 위치로 결정된다. 배트·타자 몸에 가려지는 구간이라 포수 뒤 백스톱 고속 카메라와 양측 덕아웃 상단 카메라가 필요하다. 레이더(TrackMan)는 이 구간을 도플러로 직접 잡는 게 장점이고, 광학은 각도·착지점이 장점. 둘을 비교한 Nathan의 통제 실험(SABR, Minute Maid Park)은 레이더가 "꽤 잘 맞는다"는 결론만 공개돼 있고 수치는 BP 유료 기사 → 7절.
- **착지점 예측(홈런·파울)**: 추적이 외야 카메라 시야를 벗어난 뒤는 적분 외삽. 바람을 모르면 비거리 오차가 수 m 난다(Nathan 계산기 페이지도 "평균 거리만 재현"이라 명시). 홈런/파울 판정은 착지점 예측이 아니라 **폴·펜스 통과 순간을 직접 관측**하는 카메라로 해야 한다 → [[06-event-recognition-rules-simulation]].

### 5.5 스트라이크존 통과 판정

- **존 정의(규정)**
  - MLB ABS(2025 ST 시범, 2026 챌린지 도입): 폭 17인치(플레이트 폭), 상단 타자 신장의 53.5%, 하단 27%, **플레이트 중간면** 1곳에서 판정. 심판 실제 존(2025)은 최대 55.6%/최소 24.2%였다고 MLB가 설명.
  - KBO ABS(2024 도입): 폭 홈플레이트+좌우 2 cm씩 = 47.18 cm, 상단 56.35%/하단 27.64%(2024) → 55.75%/27.04%(2025, 0.6%p 하향). 상하는 **중간면·끝면 2곳** 모두 통과해야 스트라이크, 좌우는 중간면 1곳.
  - Baseball Savant `plate_x/z`는 2025년까지 플레이트 앞면, 2026년부터 중간면 기준. 과거 데이터와 비교할 때 y축 기준이 다름을 주의.
- **구현**: 9P 궤적에서 y = (중간면 좌표)인 t를 풀어 (x, z)를 얻는다. KBO식이면 끝면도 한 번 더. 공은 점이 아니라 지름 7.3 cm 구이므로 "존에 걸치면 스트라이크" 규칙을 반경만큼 존을 넓혀 처리.
- **오차 예산**: KBO 공개 수치(4.5 mm)와 Nathan의 PITCHf/x 시절 움직임 오차(~2인치)를 양 끝으로 보면, 자체 3~4대 시스템의 현실적 목표는 통과점 1 cm대. 신장 기준 존은 **타자 키 입력 오류**(선수 등록 신장 vs 실제)가 수 cm 오차를 바로 만든다. 자세 추정으로 신장을 자동 보정할지, 규정대로 등록값을 쓸지는 운영 결정 → [[04-pose-3d-human]].
- **스탠스 문제**: 신장 비례 존은 웅크린 타자에게 "높게" 느껴진다(MLB·KBO 모두 선수 불만 보고). 판정 로직 문제가 아니라 규정 문제이므로 우리 시스템은 존 정의를 **설정값**으로 분리해 두면 된다.

### 5.6 첫 프로토타입 체크리스트

1. 카메라 3대(1루·3루 측 상단 + 중견수 고정), 120 fps 이상, 전역 셔터, 공통 PTP/GPS 타임스탬프. 동기화 안 되면 Sportvision식 공동 적합을 처음부터 전제.
2. 검출기: WASB 또는 TrackNetV3 사전학습 → BaseballCV 라벨 + 자체 라벨 수백 투구로 미세조정. 입력은 연속 3프레임, 출력은 상위 k 후보.
3. 후보 게이트: 투수판→홈플레이트 원통(반경 1.5 m), 시간창 0.3~0.6 s, 다중 카메라 교차 일치.
4. 궤적 적합: 9P 최소제곱(투구) / 수치 적분(타구). 잔차 RMS, C_D, 유효 스핀축을 매 투구 로그.
5. 통과점: 중간면(MLB)·중간+끝면(KBO) 두 모드를 설정값으로. 존은 등록 신장 × 비율, 공 반경만큼 확장.
6. 검증: 같은 투구의 Statcast/KBO 공개 수치가 있으면 `plate_x/z`, `release_speed`, `release_spin`과 비교. 없으면 홈플레이트 위 폼보드 실측(KBO 방식)으로 mm 단위 오차 측정.
7. 실패 로그: 어떤 카메라가 언제 공을 놓쳤는지(가림 주체: 투수 손/타자/포수/심판/와이어캠/벌레)를 범주로 남겨 카메라 추가 위치를 데이터로 결정.

## 6. 우리 파이프라인에서의 위치

```
[01 캘리브레이션: K, R, t, 왜곡, 롤링셔터, 카메라 간 시각 오프셋]
          │
[각 카메라 영상] ─► 공 후보 검출(히트맵, 연속 N프레임) ─► 2D 후보 궤적
          │                                                  │
[03 선수 마스크] ─► 후보 억제(유니폼·심판·미트)                │
          │                                                  ▼
[04 포즈: 투수 손목, 타자 신장·스탠스] ─► 릴리스/타격 시각 사전 ─► 다중 카메라 공동 적합(9P 또는 수치 적분)
                                                             │
                                                             ▼
                                        3D 궤적 + 불확실도, C_D/C_L, 유효 스핀축, 통과점(x,z), 발사 속도·각
                                                             │
                                                             ▼
[06 규칙 이벤트: 스트라이크/볼, 파울/페어, 홈런, 디지털 트윈 재생]   [05 데이터셋: Statcast 수치 GT와 비교]
```

- 입력: 캘리브레이션된 다중 카메라 프레임 + 타임스탬프([[01-camera-calibration-multiview-geometry]]), 선수 마스크([[03-player-detection-mot-reid]]), 투수 손목·타자 신장([[04-pose-3d-human]]).
- 출력: 투구/타구 3D 궤적(불확실도 포함), 물리 파라미터, 통과면 좌표, 발사 조건. 이벤트 판정은 [[06-event-recognition-rules-simulation]], 상용 시스템 구성·배치는 [[07-commercial-systems-architecture-deployment]].
- 학습 데이터 전략(다중 뷰 삼각측량으로 GT → 단안/소수 카메라 모델 학습, 합성 렌더)은 [[05-datasets-benchmarks-synthetic]].

## 7. 다음에 읽을 것 / 미확인 사항

- TrackNetV2 원 저장소·데이터셋 페이지 `https://nol.cs.nctu.edu.tw:234/open-source/TrackNetv2/` — DNS 해석 실패로 접속 불가 (미확인). 논문 내용은 요약 페이지로만 확인. 발표 학회(ICPAI 2020으로 알려짐)도 (미확인).
- MLB.com ABS 2026 시즌 개요 기사 `https://www.mlb.com/news/abs-challenge-system-2026-mlb-season-overview` — HTTP 406. 53.5%/27%/중간면 수치는 검색 스니펫(팀 사이트 복제본)으로만 확인 (미확인). MLB 공식 규정 문서 원문 필요.
- MLB 기술 블로그 2020 Statcast/Hawk-Eye 소개 글 — HTTP 406. "5대 100 fps + 7대 50 fps"는 SABR(Kagan) 기사와 MLB 용어집으로 교차 확인했고, 2023년 300 fps 업그레이드는 MLB 용어집 단일 출처.
- Nathan, "Just how well does TrackMan work?" 실험의 정량 오차 — Baseball Prospectus 원문 미열람 (미확인). 레이더 vs 광학 비교 수치가 필요하면 읽을 것.
- Nathan et al., "The Effect of Spin on the Flight of a Baseball", Am. J. Phys. 76, 119 (2008) 저널판 — arXiv 2006 판만 확인. 저널 서지 (미확인).
- Jinji & Sakurai, 250 Hz 고속 카메라로 공 표면 마크 추적 → 스핀축·회전수 (ISBS 2006) — 검색 결과로만 존재 확인 (미확인). 광학 스핀 측정의 초기 선례로 유용.
- Hawk-Eye ABS(MLB) 자체의 카메라 구성·존 측정 방식(타자 신장 측정 절차) 공개 문서 (미확인).
- KBO ABS 2026시즌 존 수치 변경 여부 (미확인). 2025 수치까지만 확인.
- KBO ABS 카메라 "3대(1루·3루·외야 중앙)"는 OSEN 단일 기사 출처. 운영사(스포츠투아이) 공식 사양 (미확인).
- `rozumden/fmo-cpp` FMO 원 구현 레포 — HTTP 404 (미확인). DeFMO 레포는 확인.
- 야구 **다중 카메라 + 공 3D GT** 공개 데이터셋 — 존재 확인 못 함. 없다고 단정하지는 말 것.
- 다음 읽기 순서 제안: TrackNet → WASB → TrackNetV3(가림 복구) → Pendleton 9P → Sportvision 비동기 특허 → Nathan 3D 스핀축 → Hawkeye Spin I → Trajectory Calculator README.

## 출처 확인 로그

- 2026-10-27: WebFetch로 직접 접근 확인 — 논문/기술문서 26건(2a 17 + 2b 9), 특허 3건, 레포·도구 12건, 데이터셋 페이지 7건(중복 포함). PDF 5건은 다운로드 후 로컬 텍스트 추출로 제목·저자·날짜 확인.
- 미확인(접근 실패 또는 2차 출처만): 10건 — 7절에 열거. 본문 표에는 넣지 않았거나 "(미확인)"을 붙였다.
- HTTP 403/406/404/429로 실패한 URL: mdpi.com(→ Semantic Scholar API로 대체 확인), dl.acm.org(→ 저자 사이트 PDF로 대체), mlb.com 뉴스 2건, en.wikipedia ABS 항목, nol.cs.nctu.edu.tw, github rozumden/fmo-cpp.
