# 데이터셋·벤치마크·합성 데이터·라벨링·데이터 파이프라인

> 한 줄 요약: 다중 카메라 야구 추적·판정 시스템을 학습·평가하려면 "무엇으로 학습하고, 무엇을 정답으로 삼고, 어떤 지표로 측정할지"를 먼저 정해야 한다. 이 페이지는 쓸 수 있는 공개 데이터셋, 합성 데이터 생성 도구, 라벨링·데이터 버전 도구, 평가 지표, 라이선스 제약을 한 곳에 모은다.

## 1. 개요와 핵심 개념

**문제 정의.** 우리 시스템은 (a) 공 검출·3D 궤적, (b) 선수·심판 다중 객체 추적(MOT)·재식별, (c) 3D 자세, (d) 카메라 캘리브레이션, (e) 규칙 이벤트 판정, 다섯 모듈로 나뉜다. 각 모듈은 서로 다른 라벨(박스·ID·키포인트·3D 좌표·이벤트 구간)을 필요로 한다. 그런데 **야구 전용 공개 데이터는 거의 없고**, 있는 것도 방송 영상 기반 활동 인식 수준이다. 실측 3D 공 궤적 라벨이 붙은 다중 카메라 야구 영상은 공개된 것이 없다(2026-10-27 기준 확인 범위 내).

**핵심 용어.**
- *GT(Ground Truth)*: 평가 기준 정답. 야구에서는 Statcast 실측값이 사실상 유일한 공개 GT 후보다.
- *합성 데이터*: 게임 엔진(Unreal/Unity/Omniverse)에서 렌더링한 영상. 세그·깊이·키포인트·3D 위치 라벨이 공짜로 나온다.
- *도메인 랜덤화(DR)*: 텍스처·조명·카메라를 무작위로 바꿔 합성→실제 격차(sim-to-real gap)를 줄이는 기법.
- *자동 사전 라벨링*: SAM/SAM2·Grounding DINO 같은 파운데이션 모델로 1차 라벨을 만들고 사람이 수정만 하는 방식.
- *HOTA / MOTA / IDF1*: MOT 지표. HOTA는 검출·연관·위치 정확도를 균형 있게 합친 단일 점수.
- *MPJPE / PCK*: 3D·2D 자세 지표. 관절 위치 평균 오차(mm) / 임계 내 정답 비율.

**왜 어려운가.** 야구는 (1) 공이 작고 빠르다(300fps급 카메라가 필요), (2) 같은 유니폼의 선수가 10명 이상 동시에 움직인다(유사 외모 추적), (3) 방송 영상은 MLB·KBO의 저작권 자산이라 상용 학습에 쓰기 어렵다, (4) 판정 GT는 리그가 독점하는 Hawk-Eye/TrackMan 데이터다. 그래서 데이터 전략이 모델 전략보다 먼저 온다.

## 2. 기반 논문

읽는 순서: 지표 정의 → 범용 벤치마크 → 스포츠 데이터셋 → 합성 데이터.

| 연도 | 논문 | 저자/기관 | 링크 | 한 줄 요약 | 우리 목표와의 관련 |
|---|---|---|---|---|---|
| 2014 | Microsoft COCO: Common Objects in Context | Lin, Maire, Belongie 외 | [arXiv](https://arxiv.org/abs/1405.0312) | 328k 이미지, 2.5M 인스턴스, 91 카테고리. 검출·세그·키포인트의 사실상 표준 | 검출기·자세 모델의 사전학습 기준점. "person"·"sports ball" 클래스 포함 |
| 2016 | Performance Measures and a Data Set for Multi-Target, Multi-Camera Tracking | Ristani, Solera, Zou, Cucchiara, Tomasi | [arXiv](https://arxiv.org/abs/1609.01775) | IDF1 지표와 다중 카메라 추적(MTMC) 평가 틀 제안 | 우리 시스템은 MTMC. 카메라 간 ID 일관성을 IDF1로 측정 |
| 2020 | HOTA: A Higher Order Metric for Evaluating Multi-Object Tracking | Luiten 외 (RWTH/Oxford/Tübingen) | [arXiv](https://arxiv.org/abs/2009.07736) | 검출·연관·위치를 균형 있게 합친 단일 MOT 지표 | 선수 추적 모듈의 주 지표로 채택. 서브 지표(DetA/AssA)로 실패 원인 분해 |
| 2018 | Fine-grained Activity Recognition in Baseball Videos | Piergiovanni, Ryoo | [arXiv](https://arxiv.org/abs/1804.03247) | MLB-YouTube 데이터셋. 스트라이크/볼/스윙/히트/파울 등 세밀 활동 인식, 방송 영상에서 구속·구종 예측 시도 | 유일한 공개 야구 활동 데이터셋. 이벤트 인식 베이스라인 |
| 2023 | SportsMOT: A Large Multi-Object Tracking Dataset in Multiple Sports Scenes | Cui 외 (남경대 MCG) | [arXiv](https://arxiv.org/abs/2304.05170) | 240 영상, 150K+ 프레임, 1.6M 박스. 농구·배구·축구. 연관(association)이 핵심 난점 | 유사 외모·급가속 추적 문제가 야구와 동일. MixSort 베이스라인 |
| 2019 | TrackNet: A Deep Learning Network for Tracking High-speed and Tiny Objects in Sports Applications | Huang 외 (NCTU) | [arXiv](https://arxiv.org/abs/1907.03698) | 히트맵 기반 작은 공 검출. 테니스 방송 영상에서 F1 98.5% | 공 검출 라벨 형식(히트맵 중심점)과 데이터 구성법 참고 |
| 2023 | Widely Applicable Strong Baseline for Sports Ball Detection and Tracking (WASB) | Tarashima 외 (NTT) | [arXiv](https://arxiv.org/abs/2311.05237) | 5개 종목 공 데이터셋에서 6개 SOTA 재구현·비교. 신규 데이터셋 2개 공개 | 야구는 없지만 공 데이터셋 라벨 규격·평가 프로토콜을 그대로 차용 가능 |
| 2022 | Ball 3D Localization From A Single Calibrated Image | Van Zandycke, De Vleeschouwer (UCLouvain) | [arXiv](https://arxiv.org/abs/2204.00003) | 공의 픽셀 직경→실제 크기로 3D 위치 복원. 단일 캘리브레이션 카메라 | 야구공(직경 약 7.3cm)에도 적용 가능. 3D GT 라벨링 방법 제안이 핵심 |
| 2022 | DeepSportradar-v1 | Van Zandycke, Somers 외 (Sportradar/UCLouvain) | [arXiv](https://arxiv.org/abs/2208.08190) | 농구 공 3D 위치·캘리브레이션·선수 세그·ReID 4개 과제 벤치마크 | "스포츠 데이터셋에 카메라 파라미터를 함께 공개"하는 모범 사례 |
| 2024 | SoccerNet Game State Reconstruction | Somers 외 (14인) | [arXiv](https://arxiv.org/abs/2404.11335) | 단일 카메라에서 선수 2D 피치 좌표+역할+팀+등번호 복원. GS-HOTA 지표 | 우리의 "운동장 위 위치" 출력 형식과 평가 지표 설계의 직접 참고 |
| 2025 | AthletePose3D | Yeung, Suzuki, Tanaka, Yin, Fujii (나고야대) | [arXiv](https://arxiv.org/abs/2503.07499) | 1.3M 프레임, 12종 운동 동작. 파인튜닝 시 MPJPE 214mm→65mm | 투구·타격 같은 고가속 동작에서 범용 3D 자세 모델이 얼마나 무너지는지 보여줌 |
| 2017 | Domain Randomization for Transferring Deep Neural Networks from Simulation to the Real World | Tobin 외 (OpenAI/Berkeley) | [arXiv](https://arxiv.org/abs/1703.06907) | 합성 이미지만으로 실세계 물체 위치 1.5cm 정확도 | 합성 야구 데이터 전략의 이론적 출발점 |
| 2018 | Structured Domain Randomization | Prakash 외 (NVIDIA) | [arXiv](https://arxiv.org/abs/1810.10093) | 장면 구조(문맥)를 반영한 DR. KITTI에서 실데이터 조합 시 성능 향상 | 야구장은 구조가 고정(베이스·마운드·펜스). SDR이 자연스럽게 맞음 |
| 2018 | Sports Camera Calibration via Synthetic Data | Chen, Little (UBC) | [arXiv](https://arxiv.org/abs/1810.10658) | 합성 카메라 포즈 DB + GAN 필드 마킹 검출로 단일 이미지 캘리브레이션 | 야구장 라인·베이스 기반 자동 캘리브레이션에 합성 데이터 쓰는 법 |
| 2017 | Learning from Synthetic Humans (SURREAL) | Varol 외 (INRIA/MPI) | [arXiv](https://arxiv.org/abs/1701.01370) | 6M+ 합성 사람 프레임. 자세·깊이·세그 GT | 선수 자세 모델 합성 사전학습 |
| 2023 | BEDLAM | Black, Patel, Tesch, Yang (MPI) | [arXiv](https://arxiv.org/abs/2306.16940) | 합성 데이터만으로 3D 자세·형상 SOTA. SMPL-X GT, 의복 시뮬레이션 | 유니폼 입은 선수 자세를 합성으로 커버할 수 있다는 증거 |
| 2016 | Playing for Data: Ground Truth from Computer Games | Richter, Vineet, Roth, Koltun | [arXiv](https://arxiv.org/abs/1608.02192) | 상용 게임에서 25k 픽셀 라벨 추출. 실데이터 1/3+게임 데이터가 실데이터 전체를 상회 | "게임 엔진 라벨 자동 생성"의 원조. 야구 게임 엔진 활용 아이디어의 근거 |

## 3. 구현 레포·도구

### 3-1. 라벨링·자동 라벨링

| 이름 | 링크 | 언어 | 라이선스 | 상태(스타) | 용도 | 비고 |
|---|---|---|---|---|---|---|
| CVAT | [GitHub](https://github.com/cvat-ai/cvat) | Python/TS | MIT(커뮤니티 코어) | 17.0k | 영상 박스·폴리곤·키포인트·큐보이드 라벨링, 트래킹 | SAM 인터랙티브는 커뮤니티판 포함. SAM2/SAM3 자동 라벨은 유료 플랜. Nuclio로 자체 모델 연결 |
| Label Studio | [GitHub](https://github.com/HumanSignal/label-studio) | Python/JS | Apache 2.0 | 28.6k | 멀티타입 라벨링, ML 백엔드 사전 라벨·능동 학습 | 영상 지원. 키포인트는 페이지에서 명시 안 됨 |
| X-AnyLabeling | [GitHub](https://github.com/CVHub520/X-AnyLabeling) | Python | GPL-3.0 | 10.8k | 데스크톱 라벨러. SAM1/2/3·Grounding DINO·YOLO-Pose·ByteTrack 내장 | GPL 주의(배포 시). 혼자/소규모 팀 1차 라벨링에 가장 빠름 |
| SAM 2 | [GitHub](https://github.com/facebookresearch/sam2) | Python | Apache 2.0 | 20.1k | 점/박스 프롬프트로 영상 전체 마스크 전파 | 선수·심판 세그 자동 라벨. SA-V 데이터셋은 CC BY 4.0 |
| Grounding DINO | [GitHub](https://github.com/IDEA-Research/GroundingDINO) | Python | Apache 2.0 | 10.7k | 텍스트 프롬프트("baseball . player . umpire .")로 오픈셋 검출 | 1차 박스 라벨. 작은 공은 재현율 낮으니 검증 필수 |
| Grounded-SAM | [GitHub](https://github.com/IDEA-Research/Grounded-Segment-Anything) | Python | Apache 2.0 | 17.8k | Grounding DINO + SAM 자동 라벨 파이프라인 | RAM/BLIP 태그→박스→마스크 자동화 |
| autodistill | [GitHub](https://github.com/autodistill/autodistill) | Python | Apache 2.0(코어) | 2.8k | 파운데이션 모델로 라벨→소형 모델 학습 | 플러그인별 라이선스는 원 모델 따름 |
| Supervisely | [공식](https://supervisely.com/) | SaaS/온프렘 | 상용(엔터프라이즈) | - | 장시간 영상·멀티뷰·3D 라벨링, SAM2 스마트툴 | 무료 체험·30일 온프렘 체험만 확인. 커뮤니티 에디션 존재는 (미확인) |
| Roboflow Annotate | [공식](https://roboflow.com/annotate) | SaaS | 상용(무료 티어 있음) | - | SAM 기반 Smart Select, Label Assist, Auto Label | 무료 티어도 프로젝트 비공개 가능. 단 **기본 설정이 Roboflow의 데이터 학습 사용 허용**이라 설정에서 끌 것 |
| baal | [GitHub](https://github.com/baal-org/baal) | Python | Apache 2.0 | 937 | 베이지안 능동 학습(MC Dropout·앙상블) | 라벨링 우선순위 선정 |

### 3-2. 합성 데이터

| 이름 | 링크 | 언어 | 라이선스 | 상태(스타) | 용도 | 비고 |
|---|---|---|---|---|---|---|
| UnrealCV | [GitHub](https://github.com/unrealcv/unrealcv) / [공식](https://unrealcv.org/) | C++/Python | MIT | 2.2k | UE 플러그인. 외부 프로그램(PyTorch)에서 가상 세계 제어·GT 추출 | UE 5.2 이상 지원(5.5·5.6 포함, 2025-09 기준) |
| NVIDIA Omniverse Replicator | [문서](https://docs.omniverse.nvidia.com/extensions/latest/ext_replicator.html) | Python(Omniverse) | (라이선스 미확인) | - | 2D/3D 박스·노멀·깊이 등 어노테이터, 에셋·재질·조명·카메라 랜덤화 | Isaac Sim 확장으로 제공. AI City Challenge 2026 Track 1도 Isaac Sim 합성 데이터 사용 |
| Unity Perception | [GitHub](https://github.com/Unity-Technologies/com.unity.perception) | C# | Apache 2.0 | 996 | 박스·세그·키포인트 GT, 랜덤화 툴셋 | **Unity 공식 지원 중단(discontinued)**. 레퍼런스로만 |

### 3-3. 데이터 버전·품질·평가

| 이름 | 링크 | 언어 | 라이선스 | 상태(스타) | 용도 | 비고 |
|---|---|---|---|---|---|---|
| DVC | [GitHub](https://github.com/iterative/dvc) | Python | Apache 2.0 | 15.9k | Git 연동 데이터·모델 버전, 파이프라인, 실험 추적 | 영상 원본은 S3/NAS 리모트, 메타만 Git |
| lakeFS | [GitHub](https://github.com/treeverse/lakeFS) | Go | BUSL-1.1 | 5.6k | 객체 스토리지 위 Git식 브랜치·롤백 | 내부 프로덕션 사용 무료. 4년 후 Apache 2.0 전환 |
| FiftyOne | [GitHub](https://github.com/voxel51/fiftyone) | Python | Apache 2.0 | 11.2k | 데이터셋 탐색, 임베딩 시각화, 라벨 오류·엣지케이스 탐색, 모델 평가 | 영상 지원(FFmpeg 필요). 라벨 품질 검증의 중심 도구 |
| cleanlab | [GitHub](https://github.com/cleanlab/cleanlab) | Python | Apache 2.0 | 11.7k | Confident Learning 기반 라벨 오류·이상치·중복 탐지 | 이벤트(구종·판정) 분류 라벨 검증 |
| TrackEval | [GitHub](https://github.com/JonathonLuiten/TrackEval) | Python | MIT | 1.3k | HOTA·CLEAR(MOTA)·Identity(IDF1)·Track mAP 평가 | MOTChallenge·KITTI·TAO 포맷 지원. 우리 GT를 MOT17 포맷으로 맞추면 바로 사용 |
| pybaseball | [GitHub](https://github.com/jldbc/pybaseball) | Python | MIT | 1.7k | Statcast·Baseball Savant·FanGraphs·Baseball Reference 데이터 수집 | Statcast 투구 단위 데이터를 GT로 가져오는 표준 경로 |

## 4. 데이터셋·벤치마크

### 4-1. 야구

| 이름 | 링크 | 규모 | 라벨 종류 | 라이선스 | 비고 / 우리 목표와의 관련 |
|---|---|---|---|---|---|
| MLB-YouTube | [GitHub](https://github.com/piergiaj/mlb-youtube) | 2017 포스트시즌 20경기, 42h+. 세그 4,290클립(+하드 네거티브 2,983), 연속 2,128클립(1~2분, 15,000+ 인스턴스) | 활동(Strike/Ball/Swing/Hit/Foul/In Play/Bunt/HBP), 투구 클립엔 구종·구속 | (라이선스 미확인) — 영상은 YouTube에서 직접 다운로드 | 유일한 공개 야구 이벤트 데이터셋. 이벤트 인식 사전 실험용. 영상 자체는 MLB 저작물 |
| Picklebot-130K | [HF](https://huggingface.co/datasets/hbfreed/Picklebot-130K) | 약 130K 클립, 2016~2023 MLB | 볼 / 콜드 스트라이크 2클래스. 224×224, 15fps | MIT(데이터 카드 기준) — 원 영상은 Baseball Savant 스크랩 | 스트라이크 판정 분류 베이스라인. 해상도가 낮아 추적엔 부적합. 원 영상 저작권 별도 |
| MLB Statcast (Baseball Savant) | [검색](https://baseballsavant.mlb.com/statcast_search) / [CSV 문서](https://baseballsavant.mlb.com/csv-docs) | 2015~현재 전 투구. 2023시즌 725,000+ 투구, 125,000+ 타구 | `release_speed`, `release_pos_x/y/z`, `vx0/vy0/vz0`, `ax/ay/az`(y=50ft 기준), `pfx_x/z`, `plate_x/z`, `release_spin`, `release_extension`, `launch_speed/angle`, `hc_x/y`, `sz_top/bot` | (이용약관 미확인) — MLB 약관 적용 추정 | **공 궤적 GT의 유일한 공개 출처.** 9-파라미터(위치·속도·가속도) 궤적 모델을 복원 가능. 2026시즌부터 `plate_x/z`가 홈플레이트 중앙 기준·`sz_top/bot`이 ABS 존 기준으로 변경됨에 주의 |
| KBO | - | - | - | - | 공식 공개 투구 추적 API **확인 안 됨**. 비공식 스크래퍼 [KBO-Data-Portal](https://github.com/KBO-Data-Portal)(MIT)은 선수 기록·경기 결과만. ABS 투구 데이터는 특정 논란 건에 한해 KBO가 자료로 공개한 사례만 있음 |

### 4-2. 스포츠 일반

| 이름 | 링크 | 규모 | 라벨 종류 | 라이선스 | 비고 / 우리 목표와의 관련 |
|---|---|---|---|---|---|
| SportsMOT | [GitHub](https://github.com/MCG-NJU/SportsMOT) | 240 영상, 150K+ 프레임, 1.6M+ 박스. 농구·배구·축구 | 박스+ID(코트 위 선수만. 심판·관중 제외), MOT17 포맷 | CC BY-NC 4.0 | 유사 외모·급가속 추적. 선수 MOT 모듈 사전학습·벤치마크. 상용 불가 |
| SoccerNet (전체) | [공식](https://www.soccer-net.org/) / [GitHub](https://github.com/SoccerNet/SoccerNet) | 550 방송 경기 + 12 단일 카메라 경기, 300K+ 시간 주석, 1M+ 공간 주석 | 13개 과제: 액션 스포팅, 추적, ReID, 캘리브레이션, GSR, 등번호, 깊이 등 | 코드 MIT. 주석 라이선스 (미확인). **원본 영상은 Hugging Face 게이트 + 전자 NDA 서명·수동 승인** | 스포츠 비전 종합 벤치마크의 표준. 우리 각 모듈에 대응되는 과제가 다 있다 |
| SoccerNet Tracking | [GitHub](https://github.com/SoccerNet/sn-tracking) | 30초 클립 200개 + 전반전 1개 전체 + 12경기 전체 영상 | 박스+ID: 선수·골키퍼·심판·**공**·기타 | (상동) | 공과 사람을 같은 GT 파일에 넣는 형식. 우리 라벨 스키마 참고 |
| SoccerNet Calibration | [GitHub](https://github.com/SoccerNet/sn-calibration) | SoccerNetV3 이미지(총수 미기재) | 피치 마킹 끝점 쌍, 원은 점 리스트, 26 의미 클래스 | (상동) | 지표 JaC@5(5px 임계 Jaccard)×Completeness. 야구장 라인 캘리브레이션 평가 설계에 차용 → [[01-camera-calibration-multiview-geometry]] |
| SoccerNet GSR | [GitHub](https://github.com/SoccerNet/sn-gamestate) | 30초 클립 200개(v1.3) | 피치 2D 좌표, 역할(선수/GK/심판/기타), 팀, 등번호, 피치 라인 | 코드 GPL-3.0, 데이터 (미확인) | GS-HOTA: 피치 거리(5m 허용)×신원 일치. "운동장 위 위치" 출력의 평가 틀 |
| SoccerNet ReID | [GitHub](https://github.com/SoccerNet/sn-reid) | 340,993 선수 썸네일, 400경기, 6리그 | 선수 신원 | 코드 MIT, 데이터 (미확인) | 같은 유니폼 ReID 사전학습 → [[03-player-detection-mot-reid]] |
| SportsPose | [GitHub](https://github.com/ChristianIngwersen/SportsPose) / [공식](https://christianingwersen.github.io/SportsPose/) | 24명, 176K+ 3D 자세, 5종목, 다중 카메라 | 3D 관절(마커리스. 마커 시스템 대비 평균 34.5mm) | (라이선스 미확인) | 동적 스포츠 자세 → [[04-pose-3d-human]]. 다중 뷰 영상 포함 |
| AthletePose3D | [arXiv](https://arxiv.org/abs/2503.07499) | 약 1.3M 프레임, 165K 자세, 12종 운동 동작 | 3D 자세 + 운동학 검증 | (라이선스 미확인) | 고가속 동작 3D 자세의 현재 최대 벤치마크. 투구·스윙과 가장 가까움 |
| NBA SportVU 로그 | [GitHub](https://github.com/linouk23/NBA-Player-Movements) | 2016시즌 경기별 JSON | 선수 10명+공의 코트 좌표 시계열(25Hz급) | (라이선스 미확인) — 원 데이터 NBA/STATS 소유 | 영상 없음. **디지털 트윈·시뮬레이션의 입력 포맷** 참고 → [[06-event-recognition-rules-simulation]] |
| DeepSport(Keemotion, 농구) | [GitHub](https://github.com/gabriel-vanzandycke/deepsport) | 공 3D: 233샘플(탄도 궤적), 인스턴트 315/364샘플. 테스트는 프랑스 3개 아레나 | 공 3D 중심 + 가시성, 카메라 캘리브레이션(Keemotion 규약), 선수 세그·ReID | CC BY-NC-ND 4.0 | **공 3D GT + 캘리브레이션을 함께 제공하는 드문 공개 데이터**. 상용 불가 |
| WASB-SBDT 공 데이터셋 묶음 | [GitHub](https://github.com/nttcom/WASB-SBDT) | 축구·테니스·배드민턴·배구·농구 5종 | 공 2D 위치(프레임별) | 코드 MIT. 각 데이터셋 라이선스는 개별(미확인) | 공 검출기 다종목 사전학습 → [[02-ball-detection-tracking-trajectory]] |
| TrackNet 테니스 | [GitHub](https://github.com/yastrebksv/TrackNet) | 방송 영상 10개, 19,835 라벨 프레임, 1280×720 30fps | 공 2D 좌표 | (라이선스 미확인) | 작은 공 히트맵 라벨 포맷의 원형 |
| FineGym | [공식](https://sdolivia.github.io/FineGym/) | Gym99/288/530 카테고리 체계(총 인스턴스 수 페이지 미기재) | 이벤트→세트→엘리먼트 3계층, ms 단위 시간 경계 | 주석 CC BY-NC 4.0. 영상은 YouTube(일부 링크 깨짐) | 세밀 동작 계층 라벨 설계 참고(투구 동작 분해 등) |
| MultiSports | [공식](https://deeperaction.github.io/datasets/multisports.html) | 약 3,200 클립, 37,701 액션 인스턴스, 902K 박스, 66 클래스, 4종목 | 시공간 튜브(25fps 박스+세밀 동작 클래스) | (라이선스 미확인) | "누가·어디서·언제 무슨 동작"을 한 번에 라벨링하는 형식. 이벤트 모듈 GT 스키마 참고 |
| Sports-1M | [GitHub](https://github.com/gtoderici/sports-1m-dataset) | YouTube 1,133,158개, 487 클래스(야구 포함) | 영상 단위 클래스(자동 생성, 노이즈) | CC BY 3.0(라벨). 영상은 YouTube | 사전학습용. 라벨 품질 낮음. 공식 Stanford 페이지는 접속 실패 |

### 4-3. 범용 벤치마크

| 이름 | 링크 | 규모 | 라벨 종류 | 라이선스 | 비고 / 우리 목표와의 관련 |
|---|---|---|---|---|---|
| COCO | [공식](https://cocodataset.org/) / [arXiv](https://arxiv.org/abs/1405.0312) | 328K 이미지, 2.5M 인스턴스(논문 기준) | 검출·인스턴스 세그·17 키포인트·팬옵틱 | (라이선스 미확인 — 공식 Terms of Use 페이지 텍스트 추출 실패) | 모든 검출·자세 모델의 사전학습 기준. 라이선스는 공식 페이지에서 직접 확인할 것 |
| MOT17 | [공식](https://motchallenge.net/data/MOT17/) | 학습 7장면/테스트 7장면(검출기 3종×), 학습 15,948프레임·336,891박스 | 보행자 박스+ID | CC BY-NC-SA 3.0(일부 시퀀스는 원 출처 조건 추가) | **MOTChallenge 평가 서버는 2026-04-16 종료·아카이브됨.** 로컬 TrackEval로 평가 |
| MOT20 | [공식](https://motchallenge.net/data/MOT20/) | 8 시퀀스, 학습 8,931프레임·1.34M박스, 밀도 150~170/프레임 | 보행자 박스+ID | CC BY-NC-SA 3.0 | 고밀도 군중. 관중석·덕아웃 영역 대응 참고 |
| DanceTrack | [GitHub](https://github.com/DanceTrack/DanceTrack) | 100 영상(학습 40/검증 25/테스트 35) | 박스+ID. 유사 외모·다양 동작 | 주석 CC BY 4.0, **비상업 연구 전용** 명시. 코드 MIT | 같은 유니폼 선수 추적과 문제 구조가 같음. 연관 알고리즘 벤치마크 |
| Human3.6M | [공식](http://vision.imar.ro/human3.6m/description.php) | 3.6M 3D 자세, 배우 11명, 17 시나리오, 50Hz 4카메라 | 3D 관절 위치·각도(모캡), 동기화 다중 뷰 | **학술 전용**(무료 라이선스는 학술 주소 신청자만) | 다중 카메라 3D 자세의 표준 벤치마크. 상용 불가 → [[04-pose-3d-human]] |
| 3DPW | [공식](https://virtualhumans.mpi-inf.mpg.de/3DPW/) | 60 시퀀스, 야외 | 2D 자세, 영상+IMU 융합 3D 자세, 프레임별 카메라 포즈, 3D 스캔 | (라이선스 미확인) — 논문 인용 요구 | 야외·이동 카메라 3D 자세 평가 |
| AI City Challenge 2026 Track 1 | [공식](https://www.aicitychallenge.org/) | 합성 250h+, 1,500 카메라, 2D/3D 주석·카메라 간 ID + 실측 테스트셋 | 다중 카메라 3D 인지(사람·로봇·포크리프트), 지표 3D HOTA | (라이선스 미확인) | **Sim2Real 다중 카메라 추적**의 현재 가장 큰 공개 사례. Isaac Sim+Cosmos Transfer로 생성. 우리 합성 데이터 전략의 선행 모델 |
| SA-V | [공식](https://ai.meta.com/datasets/segment-anything-video/) | 51K 영상, 643K 마스클릿 | 영상 세그 마스크 | CC BY 4.0 | SAM2 학습 데이터. 세그 사전학습용. 상용 가능 |

## 5. 실전 팁과 한계

### 5-1. 현실: 야구 전용 공개 데이터가 거의 없다

확인 결과 (2026-10-27):
- 활동 라벨: MLB-YouTube(2017 포스트시즌 20경기)와 Picklebot-130K(볼/스트라이크 분류)만 존재. 둘 다 **방송 영상**이라 상용 학습 근거가 약하다.
- 공 2D/3D 궤적 라벨이 붙은 야구 영상: **공개된 것 없음**. 농구(DeepSport)·테니스(TrackNet)·축구(SoccerNet)에만 있다.
- 다중 카메라 야구 영상 + 캘리브레이션: 없음.
- 3D 자세: 야구 특화 없음. AthletePose3D에 투구/스윙류 동작이 포함됐는지는 (미확인).
- KBO: 공식 공개 추적 데이터 없음. MLB Statcast가 유일하다.

### 5-2. 대응 전략 세 가지

**(1) Statcast를 궤적 GT로 쓴다.**
- pybaseball로 투구 단위 CSV를 받는다. `release_pos_x/y/z`, `vx0/vy0/vz0`, `ax/ay/az`(y=50ft 기준 측정)로 **9-파라미터 등가속도 궤적**을 복원하면 임의 시점의 공 3D 위치가 나온다. `plate_x/z`로 홈플레이트 통과점을 검증한다.
- 좌표계 주의: 포수 시점, 단위 ft·mph. 2026시즌부터 `plate_x/z`가 플레이트 **중앙** 기준으로 바뀌었다(2025까지는 앞면). 시즌 혼용 시 오프셋 8.5인치를 보정해야 한다.
- 단점: 영상이 없다. Baseball Savant의 영상 검색은 방송 클립이라 멀티뷰가 아니고 저작권이 MLB에 있다. 따라서 **Statcast GT는 "우리가 직접 찍은 영상"이 아닌 "방송 영상 위 방법 검증" 또는 "시뮬레이터 궤적 분포 교정"에만** 쓴다.
- 판정 GT 정의도 Statcast/ABS에서 가져온다: ABS 존은 폭 17인치, 타자 신장의 27%(하단)~53.5%(상단), 판정 평면은 플레이트 앞면에서 8.5인치 뒤. 리그 발표 측정 오차는 약 1/6인치(≈4.2mm). 이 수치는 **리그 자체 주장**이며 독립 감사 자료는 찾지 못했다.

**(2) 합성 데이터로 3D GT를 만든다.**
- 야구장은 치수가 규격화되어 있다(베이스 간 90ft, 마운드 60ft 6in, 플레이트 17in). Unreal/Omniverse에서 구장 하나를 만들고 카메라 N대를 배치하면 세그·깊이·키포인트·공 3D 좌표·카메라 파라미터 GT가 공짜로 나온다.
- 공 궤적은 Statcast 분포에서 샘플링해 물리적으로 그럴듯하게 만든다(구속·회전·릴리스 포인트 분포 사용). 이것이 Statcast의 두 번째 용도다.
- 도메인 랜덤화는 "구조화(SDR)"로: 조명(주/야간·조명탑), 유니폼 색, 관중 밀도, 카메라 노이즈·모션블러·롤링셔터는 랜덤화하되 구장 기하는 고정한다.
- 선수 자세는 BEDLAM·SURREAL 방식(SMPL-X + 모캡 동작)으로 생성. 투구·타격 모캡 데이터는 별도 확보 필요(미확인).
- 현실 격차는 반드시 **소량 실측(자체 촬영)으로 검증**한다. AI City 2026 Track 1이 "합성 학습 → 실측 테스트" 프로토콜의 좋은 선례다.
- 도구 선택: Unity Perception은 공식 중단됐다. 신규 시작이면 UnrealCV(MIT, UE5.2+) 또는 Omniverse Replicator.

**(3) 자체 촬영 + 자동 사전 라벨링.**
- 사회인 야구장·연습장에서 카메라 4~8대 동기 촬영. 선수 초상권 동의서는 촬영 전에 받는다.
- 1차 라벨: Grounding DINO("baseball . batter . pitcher . umpire . catcher .") → SAM2 마스크 전파 → ByteTrack ID. X-AnyLabeling 한 대로 전부 가능.
- 공은 자동 검출 재현율이 낮다. 300fps 고속 카메라 1대를 "공 전용 GT 카메라"로 두고, 나머지 카메라의 공 라벨은 삼각측량으로 역투영해 만든다 → [[01-camera-calibration-multiview-geometry]].
- 2차: 사람 수정은 CVAT/Label Studio에서. 라벨 우선순위는 baal 같은 능동 학습으로 "모델이 불확실한 프레임"부터.
- 3차: FiftyOne으로 임베딩 클러스터·중복·이상 라벨 탐색, cleanlab으로 이벤트 분류 라벨 오류 탐지.

### 5-3. 평가 지표 정의(우리 기준안)

| 모듈 | 1차 지표 | 보조 지표 | 목표 근거 |
|---|---|---|---|
| 선수·심판 MOT | HOTA | MOTA, IDF1, DetA/AssA 분해 | SportsMOT·DanceTrack 리더보드 수준을 자체 데이터에서 재현 |
| 다중 카메라 ID 일관성 | IDF1(MTMC) | 3D HOTA(AI City 방식) | 카메라 간 ID 스위치 0에 가깝게 |
| 운동장 위 위치 | GS-HOTA식(거리 허용 × 역할 일치) | 평균 위치 오차(m) | SoccerNet GSR은 5m 허용. 야구는 베이스 판정상 **0.3m 이하**가 필요(자체 기준) |
| 공 2D 검출 | Precision/Recall/F1(거리 임계) | TrackNet 방식 | TrackNet 테니스 F1 98.5% |
| 공 3D 궤적 | 플레이트 통과점 오차(mm) | 릴리스 포인트 오차, 구속 오차(mph) | ABS 주장치 ≈4.2mm(1/6in). Hawk-Eye 테니스 공표치 3.6mm(2008, 2차 출처), ITF 기준 5mm 이하(2차 출처) |
| 3D 자세 | MPJPE(mm) | PCK@α, 관절 각도 상관 | AthletePose3D 파인튠 65mm, SportsPose 마커 대비 34.5mm |
| 판정(스트라이크/볼) | 정확도, 경계 ±1인치 구간 정확도 | 혼동행렬 | 경계 구간을 별도 보고. 전체 정확도만 보면 과대평가됨 |
| 캘리브레이션 | JaC@5 × Completeness | 재투영 오차(px) | SoccerNet Calibration 프로토콜 |

### 5-4. 라이선스·법적 체크리스트

- **방송 영상**: MLB·KBO·중계사 저작물. MLB-YouTube·Picklebot·Baseball Savant 영상은 연구 재현용으로만. 상용 모델 학습 근거로 쓰지 않는다. MLB 이용약관 전문은 자동 추출이 막혀 (미확인) — 사용 전 직접 읽을 것.
- **비상업 라이선스 데이터셋**: SportsMOT(CC BY-NC), MOT17/20(CC BY-NC-SA), DanceTrack(비상업 연구 명시), FineGym(CC BY-NC), DeepSport(CC BY-NC-ND), Human3.6M(학술 전용). 이들로 **사전학습한 가중치를 상용 제품에 넣는 것**도 라이선스 위반 논란이 있다. 상용 라인은 SA-V(CC BY 4.0)·Sports-1M 라벨(CC BY 3.0)·자체 데이터·합성 데이터로 구성한다.
- **NDA 데이터**: SoccerNet 원본 영상은 전자 NDA + 수동 승인. 저장소마다 별도 승인.
- **초상권**: 자체 촬영 시 선수·심판 동의서. 미성년자(리틀야구)는 보호자 동의. 관중은 식별 불가 처리(블러) 또는 촬영 범위에서 제외.
- **SaaS 라벨링 툴**: Roboflow는 기본값이 "Roboflow가 데이터를 학습에 사용 가능". 가입 즉시 설정에서 끈다. 영상 원본은 가능하면 온프렘(CVAT 셀프호스트)에 둔다.
- **도구 라이선스**: X-AnyLabeling은 GPL-3.0(내부 사용은 무관, 재배포 시 주의). lakeFS는 BUSL-1.1(내부 프로덕션 무료).

### 5-5. 흔한 실패

- MOTChallenge 서버 종료(2026-04)를 모르고 제출 파이프라인을 짠다 → 처음부터 TrackEval 로컬 평가로.
- Statcast 좌표계(ft, 포수 시점, y=50ft 측정점)를 미터·투수 시점으로 안 바꿔 궤적이 뒤집힌다.
- 합성 데이터에서 공을 완벽한 구로 렌더링해 실제 공의 모션블러·실밥·그림자를 학습하지 못한다 → 블러·노출 랜덤화 필수.
- 자동 라벨(Grounding DINO)을 검증 없이 GT로 쓴다 → 작은 공은 누락이 많다. 사람 검수 샘플링 비율을 정해 둔다.
- 전체 정확도만 보고 판정 모델을 평가한다 → 경계 ±1인치 구간 별도 지표가 없으면 ABS 수준 비교가 불가능하다.

## 6. 우리 파이프라인에서의 위치

```
[데이터 소스]                      [라벨 생성]                    [저장·버전]            [학습·평가]
자체 촬영(멀티뷰) ─┐          Grounding DINO+SAM2+ByteTrack ─┐
합성(UE/Omniverse) ─┼─▶  CVAT/Label Studio 사람 수정  ──────┼─▶ DVC/lakeFS ─▶ FiftyOne 품질 ─▶ TrackEval(HOTA/IDF1)
Statcast(pybaseball)┘          삼각측량 역투영(공 3D GT)   ───┘    (S3/NAS)        cleanlab          MPJPE / 판정 정확도
```

- 입력: 원본 영상·카메라 파라미터([[01-camera-calibration-multiview-geometry]]), Statcast CSV.
- 출력: 각 모듈의 학습 데이터와 평가 GT.
  - 공 모듈 → [[02-ball-detection-tracking-trajectory]]: 공 2D 히트맵 라벨, 3D 궤적 GT(합성 + 삼각측량 + Statcast 분포).
  - 선수 모듈 → [[03-player-detection-mot-reid]]: MOT17 포맷 박스+ID, 역할(선수/심판/포수), ReID 썸네일.
  - 자세 모듈 → [[04-pose-3d-human]]: 2D 키포인트(COCO 17), 3D 관절(합성 SMPL-X GT).
  - 이벤트 모듈 → [[06-event-recognition-rules-simulation]]: 시공간 튜브(MultiSports식) + 판정 라벨(ABS 존 정의), SportVU식 좌표 시계열(시뮬레이션 입력).
  - 배포 → [[07-commercial-systems-architecture-deployment]]: 라이선스 분리(연구 라인 vs 상용 라인), 데이터 버전 태그.

## 7. 다음에 읽을 것 / 미확인 사항

- (미확인) COCO 공식 Terms of Use 원문 — 주석 CC BY 4.0·이미지 Flickr 약관으로 알려져 있으나 이번에 페이지 텍스트 추출 실패. 직접 확인 후 표 갱신.
- (미확인) MLB 이용약관(`mlb.com/official-information/terms-of-use`) 및 Baseball Savant 데이터 이용 조건 — 접속 차단(HTTP 406). 스크래핑·상용 사용 조항 확인 필요.
- (미확인) Kaggle "MLB Pitch Data 2015-2018"(pschale) — 존재는 확인, 필드·투구 수·라이선스 미확인.
- (미확인) Roboflow Universe "CPBL-Pitching"(대만 프로야구 투구 데이터셋) — HTTP 403. 규모·라벨 미확인.
- (미확인) TrackNetV2 배드민턴 데이터셋(NCTU GitLab `nol.cs.nctu.edu.tw:234`) — DNS 실패. 미러 존재 여부 확인.
- (미확인) DeepSportradar 공식 조직 레포(`github.com/DeepSportradar/basketball-instants-dataset`) — 404. Kaggle 호스팅으로 이전된 듯. Dataset Ninja는 CC BY-NC-SA 4.0으로 표기하나 원 레포(deepsport)는 CC BY-NC-ND 4.0 — 어느 쪽이 데이터셋에 적용되는지 확인.
- (미확인) AthletePose3D·SportsPose·3DPW·MultiSports·NBA SportVU 로그·TrackNet 테니스·MLB-YouTube의 데이터 라이선스 — 공식 페이지에 명시 없음. 각 저자 다운로드 페이지/EULA 확인.
- (미확인) SoccerNet 주석 라이선스와 NDA 본문 — Hugging Face 게이트 페이지에서만 열람 가능.
- (미확인) NVIDIA Omniverse Replicator 라이선스(개인·상용 조건) — 문서 페이지에 미기재.
- (미확인) Supervisely 커뮤니티(무료) 에디션 존재 여부.
- (미확인) Hawk-Eye 공식 정확도 문서 — 3.6mm(2008)·2.2mm·ITF 5mm 기준은 모두 2차 출처(IEEE Spectrum 등). 공식 사이트엔 수치 없음.
- (미확인) MLB ABS 1/6인치 오차의 독립 감사 자료 — 리그 주장만 존재.
- (미확인) KBO 공식 추적 데이터 제공 정책 — 공개 API 근거 없음. KBO·스포츠투아이·TrackMan 최신 공지 확인.
- (미확인) AthletePose3D에 야구 투구/타격 동작이 포함되는지.
- 다음 읽을 것: SoccerNet GSR 논문의 GS-HOTA 정의(야구 위치 지표 설계용), WASB 논문 본문의 5개 데이터셋 목록, AI City 2026 Track 1 데이터 생성 파이프라인(Isaac Sim + Cosmos Transfer) 기술 보고서.

## 출처 확인 로그

- 2026-10-27: WebFetch로 직접 접근 확인한 링크 — 논문 17편(arXiv abs 전부 200), 도구 레포 19개(GitHub/공식 페이지 200), 데이터셋 페이지 24개(200). Human3.6M은 http로 EULA 문구("academic use only") 확인.
- 2026-10-27: 접근 실패·미확인 — Stanford Sports-1M 페이지(연결 거부; GitHub 미러로 대체 확인), DeepSportradar 공식 레포(404), Roboflow Universe CPBL-Pitching(403), NCTU TrackNetV2 GitLab(DNS 실패), mlb.com ABS 기사·이용약관(406; 2차 기사 abc7news·Defector로 수치만 확인), COCO Terms of Use(JS 렌더링으로 본문 미추출), Kaggle MLB Pitch Data(제목만 확인).
- 미확인 항목 합계: 14건(7절 참조). 표에 `(라이선스 미확인)` 표기: 데이터셋 10개 + 도구 1개(Omniverse Replicator).
