# 선수 검출 · 다중 객체 추적(MOT) · 재식별(Re-ID) · 다중 카메라 추적 · 운동장 좌표 변환

> 한 줄 요약: 카메라 영상에서 선수·심판·코치를 찍어내고(검출), 프레임 간 같은 사람으로 이어 붙이고(MOT), 카메라끼리·끊김 뒤에도 같은 사람임을 알아내고(Re-ID/MTMC), 그 발 위치를 운동장 좌표로 옮기는(호모그래피) 단계다. 우리 시스템에서 보크·주자 위치·수비 시프트·시뮬레이션의 "사람 궤적" 입력을 전부 이 모듈이 만든다.

## 1. 개요와 핵심 개념

**문제 정의.** 입력은 N대 카메라의 동기화된 프레임. 출력은 매 프레임 `(카메라, 트랙 ID, 클래스, 2D 박스)` 와, 융합 뒤의 `(글로벌 ID, 필드 좌표 (X, Y), 선택적으로 키·발 높이 Z)` 궤적.

**용어.**
- 검출(Detection): 프레임 하나에서 박스·클래스를 뽑는다. YOLO 계열(1-stage CNN), DETR 계열(트랜스포머, NMS 불필요).
- 연계(Association): 이전 프레임 트랙과 현재 검출을 짝짓는다. 비용 = 모션(IoU/칼만 예측) + 외모(Re-ID 임베딩). 헝가리안 매칭.
- 트랙릿(Tracklet): 짧게 끊어진 궤적 조각. 가림·검출 실패로 생긴다. 오프라인 후처리로 다시 붙인다.
- Re-ID: 사람 잘라낸 이미지 → 고정 길이 임베딩. 같은 사람끼리 거리가 가깝도록 학습.
- MTMC(Multi-Target Multi-Camera): 카메라별 트랙을 글로벌 ID로 묶는다. 외모 유사도 + 운동장 평면에서의 위치 일치로 판단.
- 호모그래피 H (3×3): 이미지 평면 점 ↔ 운동장 평면 점. `[X, Y, 1]^T ~ H · [u, v, 1]^T`. 평면(z=0) 위의 점에만 정확하다.
- 평가지표: HOTA(검출·연계 균형), IDF1(ID 일관성), MOTA(검출 중심). 스포츠는 IDF1/AssA가 핵심.

**연계 비용의 기본 꼴.** 트랙 i와 검출 j 사이의 비용은 대개 다음 둘을 섞는다.

```
C_ij = λ · (1 − IoU(pred_i, det_j)) + (1 − λ) · (1 − cos(f_i, f_j))
```

`pred_i`는 칼만 예측 박스, `f`는 Re-ID 임베딩. 같은 유니폼 환경에서는 `cos(f_i, f_j)`가 팀 전원에 대해 비슷하게 높으므로 λ를 크게 두거나(모션 우선), 외모 항을 "서로 다른 팀일 때만 패널티"로 바꾼다. UCMCTrack처럼 IoU 대신 지면 평면 거리의 마할라노비스 거리를 쓰면 원근 왜곡이 사라진다.

**ID 전환(ID switch)이 생기는 세 지점.** (1) 두 사람이 교차하며 박스가 겹칠 때, (2) 가림 뒤 복귀 시 새 ID가 부여될 때, (3) 카메라 간 핸드오버에서 외모가 바뀔 때. 각각 모션 모델·복귀 매칭·MTMC 융합이 담당한다. 어디서 틀리는지 먼저 세고 그 모듈만 고친다.

**왜 어려운가.**
- 같은 팀 9명이 거의 같은 유니폼. 외모 임베딩이 변별력을 잃는다(DanceTrack·SportsMOT가 바로 이 문제를 벤치마크로 만들었다).
- 움직임이 비선형이고 급격하다(도루 스타트, 슬라이딩, 수비 다이빙). 등속 칼만 예측이 깨진다.
- 가림이 잦다(태그 플레이, 홈 충돌, 더그아웃 앞 선수 겹침).
- 외야는 넓고 사람은 작다(32px 이하). 내야 카메라와 외야 카메라의 객체 크기가 10배 차이.
- 투수판은 지면보다 10인치(0.254 m) 높다. 단일 호모그래피로 마운드 위 발 위치를 잡으면 오차가 난다.

## 2. 기반 논문

### 2.1 검출기 (선수·심판·코치 박스)

| 연도 | 논문 | 저자/기관 | 링크 | 한 줄 요약 | 우리 목표와의 관련 |
|---|---|---|---|---|---|
| 2021 | YOLOX: Exceeding YOLO Series in 2021 | Ge et al. (Megvii) | [arXiv](https://arxiv.org/abs/2107.08430) | anchor-free YOLO. ByteTrack·OC-SORT·MixSort의 기본 검출기 | MOT 논문 재현의 기준점. Apache-2.0 |
| 2022 | DINO: DETR with Improved DeNoising Anchor Boxes | Zhang et al. (IDEA) | [arXiv](https://arxiv.org/abs/2203.03605) | DETR 수렴 문제를 해결한 고정밀 트랜스포머 검출기 | 정밀도 우선 오프라인 라벨링(의사 라벨 생성)에 적합 |
| 2023 | DETRs Beat YOLOs on Real-time Object Detection (RT-DETR) | Zhao et al. (Baidu) | [arXiv](https://arxiv.org/abs/2304.08069) | NMS 없는 실시간 DETR. 혼잡·겹침에서 NMS 오류 없음 | 밀집 장면(홈 플레이트 주변)에서 겹친 박스 보존. Apache-2.0 |
| 2024 | YOLOv10: Real-Time End-to-End Object Detection | Wang et al. (Tsinghua) | [arXiv](https://arxiv.org/abs/2405.14458) | NMS-free YOLO, 지연 최소화 | 120fps 다중 스트림 예산에서 후보. 코드는 AGPL 계열 주의 |

Ultralytics YOLOv5/8/11은 논문보다 레포가 기준이다(3절). 소형 객체(외야)는 입력 해상도 올리기·타일링(SAHI)·P2 헤드가 가장 효과적이고, 모델 바꾸는 것보다 데이터가 더 중요하다.

### 2.2 단일 카메라 MOT → 스포츠 MOT → Re-ID → 다중 카메라 → 좌표 변환 (읽는 순서)

| 연도 | 논문 | 저자/기관 | 링크 | 한 줄 요약 | 우리 목표와의 관련 |
|---|---|---|---|---|---|
| 2016 | Simple Online and Realtime Tracking (SORT) | Bewley et al. (QUT) | [arXiv](https://arxiv.org/abs/1602.00763) | 칼만 필터 + IoU 헝가리안 매칭. 모든 현대 트래커의 뼈대 | 트래커 내부를 이해하는 출발점. 수백 fps |
| 2017 | SORT with a Deep Association Metric (DeepSORT) | Wojke et al. | [arXiv](https://arxiv.org/abs/1703.07402) | SORT에 외모 임베딩·캐스케이드 매칭 추가 | "외모를 언제 쓰고 언제 끄나"의 원형. StrongSORT(2022, [arXiv](https://arxiv.org/abs/2202.13514))가 현대화 |
| 2021 | ByteTrack: Associating Every Detection Box | Zhang et al. (HUST/ByteDance) | [arXiv](https://arxiv.org/abs/2110.06864) | 낮은 점수 박스도 2차 매칭에 사용해 가림 중 ID 유지 | 슬라이딩·충돌 시 저신뢰 박스 활용. 기본 베이스라인 |
| 2022 | Observation-Centric SORT (OC-SORT) | Cao et al. (CMU) | [arXiv](https://arxiv.org/abs/2203.14360) | 관측 중심 재갱신으로 비선형 움직임·가림 뒤 복귀 개선 | 급가속·방향 전환 많은 주자 추적에 유리. DanceTrack 설계 |
| 2022 | BoT-SORT: Robust Associations Multi-Pedestrian Tracking | Aharon et al. (TAU) | [arXiv](https://arxiv.org/abs/2206.14651) | 칼만 상태 개선 + 카메라 모션 보상(GMC) + IoU·Re-ID 융합 | PTZ·핸드헬드 카메라 흔들림 보상. Ultralytics 내장 |
| 2023 | UCMCTrack: Uniform Camera Motion Compensation | Yi et al. | [arXiv](https://arxiv.org/abs/2312.08952) | 이미지 평면이 아닌 **지면 평면**에서 마할라노비스 거리로 연계 | 호모그래피를 트래커 안으로 끌어들인 사례. 우리 좌표 변환과 직결 |
| 2024 | Samba: Synchronized Set-of-Sequences Modeling for MOT | Segu et al. (ETH) | [arXiv](https://arxiv.org/abs/2410.01806) | 트랙릿 집합을 상태공간 모델로 동기 모델링. SportsMOT·DanceTrack 상위 | 선수 간 상호작용(협력·충돌)을 모션 모델에 반영하는 최신 방향 |
| 2023 | SportsMOT: A Large MOT Dataset in Multiple Sports Scenes | Cui et al. (NJU) | [arXiv](https://arxiv.org/abs/2304.05170) | 240 시퀀스·15만 프레임(농구·배구·축구). MixSort 베이스라인 | 스포츠 MOT 표준 벤치마크. "연계가 병목"임을 실증 |
| 2023 | Iterative Scale-Up ExpansionIoU and Deep Features Association (Deep-EIoU) | Huang et al. (UW) | [arXiv](https://arxiv.org/abs/2306.13074) | 칼만 대신 박스 확장 IoU + Re-ID. SportsMOT에서 강력 | 비선형 움직임에 칼만을 버린 실용 레시피. Deep HM-SORT(2024, [arXiv](https://arxiv.org/abs/2406.12081))가 후속 |
| 2024 | GTA: Global Tracklet Association for MOT in Sports | Sun et al. (UW) | [arXiv](https://arxiv.org/abs/2411.08216) | 오프라인 트랙릿 분할·재연결 후처리. SportsMOT HOTA 81.0 | 경기 후 리플레이·시뮬레이션용 고품질 궤적 생성에 적합 |
| 2025 | SportMamba: Adaptive Non-Linear MOT with State Space Models | Khanna et al. (Waterloo) | [arXiv](https://arxiv.org/abs/2506.03335) | Mamba 기반 비선형 모션 예측. 하키로 zero-shot 전이 | 2025 기준 스포츠 MOT 최신. 야구 전이 가능성 검증 대상 |
| 2019 | Omni-Scale Feature Learning for Person Re-ID (OSNet) | Zhou et al. (QMUL) | [arXiv](https://arxiv.org/abs/1905.00953) | 경량 다중 스케일 Re-ID 백본(2.2M 파라미터) | 실시간 트래커에 끼울 Re-ID 기본값. torchreid 구현 |
| 2021 | TransReID: Transformer-based Object Re-Identification | He et al. (Alibaba) | [arXiv](https://arxiv.org/abs/2102.04378) | ViT 기반 Re-ID, 카메라/뷰 임베딩 추가 | 다중 카메라 간 외모 변화를 토큰으로 넣는 발상이 MTMC에 유용 |
| 2024 | A General Framework for Jersey Number Recognition in Sports Video | Koshkina & Elder (York) | [arXiv](https://arxiv.org/abs/2405.13896) | 가독성 필터 → 몸통 위치 → 장면 텍스트 인식 → 트랙릿 집계 | 같은 유니폼 문제의 해답은 등번호. 하키→축구 전이 실험 포함 |
| 2024 | SoccerNet Game State Reconstruction | Somers et al. (UCLouvain/KAUST) | [arXiv](https://arxiv.org/abs/2404.11335) | 검출→추적→Re-ID→등번호→팀→필드 좌표 투영을 한 파이프라인으로. GS-HOTA 지표 | **우리가 만들려는 것의 축구 버전.** 모듈 구성과 평가 방식을 그대로 참고 |
| 2022 | Graph-Based Multi-Camera Soccer Player Tracker | Komorowski & Kurzejamski | [arXiv](https://arxiv.org/abs/2211.02125) | 고정 카메라 4~6대의 검출 히트맵을 조감도(BEV)에서 융합 | 같은 팀 유니폼 때문에 외모 연계가 실패함을 전제로 설계. 우리와 가장 가까운 설정 |
| 2023 | EarlyBird: Early-Fusion for Multi-View Tracking in BEV | Teepe et al. (TUM) | [arXiv](https://arxiv.org/abs/2310.13350) | 다중 뷰 특징을 지면 평면으로 투영해 BEV에서 검출·추적(MVDet 계열 발전) | 카메라 캘리브레이션이 있으면 2D 트랙 없이 바로 BEV 추적 가능 |
| 2023 | ReST: Reconfigurable Spatial-Temporal Graph for MTMC | Cheng et al. (NTHU) | [arXiv](https://arxiv.org/abs/2308.13229) | 공간 그래프(카메라 간)와 시간 그래프를 분리해 온라인 MTMC | 카메라별 2D 트랙을 뒤에서 묶는 "late fusion" 대표 |
| 2024 | The 8th AI City Challenge | Wang et al. (NVIDIA 등) | [arXiv](https://arxiv.org/abs/2404.09432) | Track 1 = 3D 주석·카메라 행렬 포함 대규모 MTMC 사람 추적 | 실내 MTMC 상위 솔루션(온라인·오프라인 클러스터링)이 방법론 레퍼런스 |
| 2024 | PnLCalib: Sports Field Registration via Points and Lines | Gutiérrez-Pérez & Agudo (CSIC-UPC) | [arXiv](https://arxiv.org/abs/2404.08401) | 필드 선·점 키포인트로 호모그래피/카메라 추정 | 야구장 라인(파울 라인·베이스·타석)으로 같은 방식 적용 가능. 상세는 [[01-camera-calibration-multiview-geometry]] |

본문에서만 언급: FairMOT([arXiv](https://arxiv.org/abs/2004.01888), 검출+Re-ID 공동 학습), Hybrid-SORT([arXiv](https://arxiv.org/abs/2308.00783), 신뢰도·높이 등 약한 단서 활용), MOTRv2([arXiv](https://arxiv.org/abs/2211.09791), 엔드투엔드 트랜스포머 MOT — DanceTrack 강세이나 실시간성은 아직 약함), MVDet([arXiv](https://arxiv.org/abs/2007.07247), 다중 뷰 BEV 검출의 원형).

## 3. 구현 레포·도구

| 이름 | 링크 | 언어 | 라이선스 | 상태(2026-10 확인) | 용도 | 비고 |
|---|---|---|---|---|---|---|
| Ultralytics (YOLOv8/11, RT-DETR, BoT-SORT/ByteTrack 내장) | [GitHub](https://github.com/ultralytics/ultralytics) | Python | **AGPL-3.0** / 유료 Enterprise | 62.9k★, 활발 | 검출·추적 빠른 프로토타이핑 | 상용 배포 시 소스 공개 또는 [Enterprise 라이선스](https://www.ultralytics.com/license) 필요 |
| RT-DETR 공식 | [GitHub](https://github.com/lyuwenyu/RT-DETR) | Python(PyTorch/Paddle) | Apache-2.0 | 5.6k★, 2025-11 v4 릴리스 | NMS-free 실시간 검출 | 상용 안전한 검출기 1순위 |
| mmdetection | [GitHub](https://github.com/open-mmlab/mmdetection) | Python | Apache-2.0 | 33k★, v3.3.0(2024-05) | DINO 등 고정밀 검출기 학습 | mmtracking([GitHub](https://github.com/open-mmlab/mmtracking), Apache-2.0)은 3.x에서 mmdet로 흡수, 유지보수 정체 |
| ByteTrack 공식 | [GitHub](https://github.com/ifzhang/ByteTrack) | Python | MIT | 6.8k★ | 베이스라인 트래커 | YOLOX 기반. 코드 작고 수정 쉬움 |
| BoT-SORT 공식 | [GitHub](https://github.com/NirAharon/BoT-SORT) | Python | MIT | 1.6k★ | GMC + Re-ID 트래커 | 카메라 흔들림 있는 스트림에 |
| OC-SORT 공식 | [GitHub](https://github.com/noahcao/OC_SORT) | Python | MIT | 1.2k★, 2026-03 속도 리팩터 | 모션 전용 트래커 | Re-ID 없이도 비선형 움직임에 강함 |
| UCMCTrack | [GitHub](https://github.com/corfyi/UCMCTrack) | Python | MIT | 377★ | 지면 평면 연계 트래커 | 호모그래피 입력 필요 → 우리 캘리브레이션과 결합 |
| BoxMOT | [GitHub](https://github.com/mikel-brostrom/boxmot) | Python/C++ | **AGPL-3.0** | 8.3k★, v12 | 트래커 10종 모듈형 비교(botsort·bytetrack·ocsort·strongsort·deepocsort·hybridsort·boosttrack 등) | 벤치마크용으로만. 상용 코드에 붙이면 AGPL 전염 |
| torchreid (OSNet) | [GitHub](https://github.com/KaiyangZhou/deep-person-reid) | Python | MIT | 4.9k★ | Re-ID 백본 학습·추론 | 야구 선수 데이터로 파인튜닝 기반 |
| MixSort (SportsMOT 베이스라인) | [GitHub](https://github.com/MCG-NJU/MixSort) | Python | MIT | 98★ | 스포츠 MOT 베이스라인 | SportsMOT 평가 스크립트 포함 |
| Deep-EIoU | [GitHub](https://github.com/hsiangwei0903/Deep-EIoU) | Python | 명시 없음 | 74★ | 스포츠 MOT 레시피 | 라이선스 파일 없음 → 참고만, 코드 복사 금지 |
| GTA-Link | [GitHub](https://github.com/sjc042/gta-link) | Python | MIT | 93★ | 오프라인 트랙릿 재연결 | 어떤 트래커 출력에도 붙일 수 있음 |
| ReST | [GitHub](https://github.com/chengche6230/ReST) | Python | MIT | 173★ | 그래프 기반 MTMC | WILDTRACK 등 공개 데이터셋 설정 포함 |
| TrackLab + sn-gamestate | [TrackLab](https://github.com/TrackingLaboratory/tracklab) · [sn-gamestate](https://github.com/SoccerNet/sn-gamestate) | Python | TrackLab MIT / sn-gamestate **GPL-3.0** | 255★ / 468★, 2026-05 갱신 | 검출→추적→Re-ID→등번호→필드 투영 전체 파이프라인 | 프레임워크(MIT)만 쓰고 GSR 모듈(GPL)은 참고 구현으로 |
| jersey-number-pipeline | [GitHub](https://github.com/mkoshkina/jersey-number-pipeline) | Python | **CC BY-NC 3.0** | 74★ | 등번호 인식 파이프라인 | 비상용 한정. 구조만 참고해 재구현 |
| PnLCalib | [GitHub](https://github.com/mguti97/PnLCalib) | Python | **GPL-2.0+** (가중치 CC BY 4.0) | 110★ | 필드 선 기반 호모그래피 | 상용 시 별도 구현 필요 |
| TrackEval | [GitHub](https://github.com/JonathonLuiten/TrackEval) | Python | MIT | 1.3k★ | HOTA·IDF1·MOTA 공식 평가 | 내부 벤치마크 지표는 이것으로 고정 |
| TensorRT / DeepStream nvtracker | [TensorRT](https://github.com/NVIDIA/TensorRT) · [nvtracker 문서](https://docs.nvidia.com/metropolis/deepstream/dev-guide/text/DS_plugin_gst-nvtracker.html) | C++/Python | TensorRT Apache-2.0(오픈 부분) / DeepStream 별도 EULA | DeepStream 9.2 | 다중 스트림 추론·추적(IOU, NvSORT, NvDeepSORT, NvDCF) | GPU 1장에서 다수 카메라 처리 시 가장 현실적인 경로 |
| Roboflow supervision · sports | [supervision](https://github.com/roboflow/supervision) · [sports](https://github.com/roboflow/sports) | Python | MIT | 51k★ / 5.4k★ | 박스·트랙 시각화, 팀 분류, 필드 투영 예제 | 축구 예제이지만 호모그래피·팀 색 클러스터링 코드가 바로 쓸 만함 |

## 4. 데이터셋·벤치마크

| 이름 | 링크 | 규모 | 라벨 종류 | 라이선스 | 비고 |
|---|---|---|---|---|---|
| MOT17 (MOTChallenge) | [페이지](https://motchallenge.net/data/MOT17/) | 42 시퀀스, 약 90만 박스 | 보행자 박스·ID | 연구용 | 2026 기준 제출·평가 마감(아카이브). 보행자 사전학습용 |
| DanceTrack | [GitHub](https://github.com/DanceTrack/DanceTrack) · [arXiv](https://arxiv.org/abs/2111.14690) | 100 영상(40/25/35) | 박스·ID | 코드 MIT, 주석 CC BY 4.0, 데이터 비상용 | "같은 옷 + 다양한 움직임" = 야구와 같은 실패 모드 |
| SportsMOT | [GitHub](https://github.com/MCG-NJU/SportsMOT) | 240 시퀀스, 15만+ 프레임, 3종목 | 선수 박스·ID(심판·관중 제외) | **CC BY-NC 4.0** | 스포츠 MOT 표준. 야구 없음 |
| SoccerNet Tracking / Re-ID / GSR | [soccer-net.org](https://www.soccer-net.org/) · [sn-tracking](https://github.com/SoccerNet/sn-tracking) · [sn-reid](https://github.com/SoccerNet/sn-reid) | Tracking 200×30초 + 45분 하프 / Re-ID 34만 썸네일(400경기) | 박스·ID·역할·등번호·팀·필드 좌표 | 연구용(사용 조건 확인) | 등번호·역할(선수/심판/골키퍼) 라벨이 있는 유일한 대규모 스포츠셋 |
| WILDTRACK | [EPFL](https://www.epfl.ch/labs/cvlab/data/data-wildtrack/) | 7 카메라, 400 주석 프레임, 약 5.6만 박스 | 다중 뷰 박스 + 지면 위치 + 캘리브레이션 | 명시 없음 | MTMC/BEV 추적 표준. 좁은 광장이라 규모는 작음 |
| AI City Challenge MTMC | [aicitychallenge.org](https://www.aicitychallenge.org/) · [8회 논문](https://arxiv.org/abs/2404.09432) · [2023 상위 팀 코드](https://github.com/NVIDIAAICITYCHALLENGE/2023AICITY_Code_From_Top_Teams) | 다수 카메라·3D 주석·카메라 행렬(합성+실사) | 다중 카메라 사람 박스·3D 위치 | 챌린지 약관 | 2026 10회는 ECCV 워크숍, "Multi-Camera 3D Perception(Sim2Real)" 트랙 |
| MLB-YouTube | [GitHub](https://github.com/piergiaj/mlb-youtube) · [arXiv](https://arxiv.org/abs/1804.03247) | 2017 포스트시즌 20경기, 42시간 | 활동 라벨(스윙·번트·볼·스트라이크 등). 박스 없음 | 명시 없음(YouTube 영상) | 유일한 공개 야구 영상셋. 추적 라벨은 직접 달아야 함. 이벤트 쪽은 [[06-event-recognition-rules-simulation]] |

**야구 추적 라벨이 붙은 공개 데이터셋은 없다.** 자체 수집 + 합성 데이터([[05-datasets-benchmarks-synthetic]])가 필수다.

## 5. 실전 팁과 한계

### 5.1 야구 특수성
- **같은 유니폼 9명(수비) + 주자·코치 2~3명(공격).** Re-ID 임베딩만으로 같은 팀 안에서 ID를 구분하려 하지 말 것. 1차는 모션·위치(필드 좌표 기준 거리), 2차가 외모, 최종 확정은 **등번호 OCR + 포지션 사전지식**(수비 9명은 시작 위치가 거의 고정, 주자는 베이스에서 출발). 유니폼 색 클러스터링은 "팀 분류"에만 쓴다.
- **더그아웃·불펜·관중·배트보이.** 검출기는 다 사람으로 본다. 필드 좌표로 투영한 뒤 **필드 폴리곤(파울 라인 + 외야 펜스) 밖 트랙은 버린다.** 베이스 코치는 코치 박스 영역으로, 심판은 4개 고정 위치(홈·1·2·3루)로 역할을 부여한다. 검출기 클래스를 `player/umpire/coach`로 나눌 수도 있지만, 위치 규칙이 더 안정적이다.
- **슬라이딩·태그·충돌.** 박스 비율이 급변하고(선 사람 → 누운 사람) 둘이 완전히 겹친다. ByteTrack식 저신뢰 2차 매칭 + 가림 뒤 복귀 허용 시간(`max_age`)을 베이스 주변에서 길게. 포즈 키포인트([[04-pose-3d-human]])로 발 위치를 잡으면 박스 바닥점보다 안정적이다.
- **넓은 외야, 작은 객체.** 외야 카메라에서 선수는 20~40px. 입력 해상도 1280 이상, SAHI 타일링, 또는 외야 전용 카메라를 줌해서 별도 모델. 내야 모델과 외야 모델을 따로 두는 것이 한 모델로 억지로 맞추는 것보다 싸다.
- **카메라별 해상도·프레임률 차이.** 트랙은 카메라별로 돌리고, 융합은 공통 타임스탬프(PTP/제네락)로 리샘플한 필드 좌표에서 한다. 저해상도 카메라의 Re-ID 임베딩은 신뢰도를 낮게 가중한다.
- **마운드는 평면이 아니다.** 투수판은 지면 +0.254 m. 단일 호모그래피로 투수 발을 투영하면 카메라 각도에 따라 수십 cm 오차. 보크 판정(투수판 접촉, 축발 방향)은 **마운드 전용 평면(z=0.254) 또는 캘리브레이션된 카메라의 광선-평면 교차**로 따로 계산한다. 자세한 기하는 [[01-camera-calibration-multiview-geometry]].

### 5.2 트래커 선택 가이드
- 기본값: 검출기(RT-DETR 또는 YOLO) + BoT-SORT/ByteTrack 계열. Re-ID는 끊김 복구 때만 켠다.
- 비선형 움직임이 문제면 OC-SORT·Deep-EIoU 방식(칼만 완화 또는 제거)으로 교체 실험.
- 고정 카메라라면 GMC(카메라 모션 보상)는 끈다. 계산 낭비이고 오히려 흔들림을 만든다.
- 궤적을 **필드 좌표에서 연계**(UCMCTrack 방식)하면 원근 때문에 생기는 "멀리 있는 선수의 작은 픽셀 이동 = 큰 실제 이동" 문제가 사라진다. 다중 카메라 융합도 같은 좌표계에서 하므로 일관적이다.
- 오프라인(리플레이·시뮬레이션용)은 GTA 같은 트랙릿 후처리로 HOTA를 수 포인트 더 얻는다. 실시간 판정과 사후 분석 경로를 분리한다.

### 5.3 좌표 변환 실무
- 필드 좌표계 정의: 홈 플레이트 꼭짓점을 원점, 1루 방향 x, 3루 방향 y(또는 2루 방향을 y축으로 두는 회전 좌표) z 위. 베이스 간 27.43 m(90 ft), 홈–투수판 18.44 m(60 ft 6 in). 이 치수가 호모그래피의 월드 포인트가 된다.
- 발 위치 = 박스 바닥 중앙은 점프·슬라이딩에서 틀린다. 발목 키포인트 두 개의 중점을 쓰고, 둘 다 가려지면 박스 바닥으로 폴백.
- 3D 위치(발 + 키)는 다중 카메라 삼각측량 또는 "지면 위 발 + 사람 키 사전값"으로 근사. 홈런·파울 판정에는 필요 없고, 보크·태그 접촉·주자 이탈 거리에만 필요하다.
- 투영 오차 전파: 이미지 1px 오차가 외야에서 10 cm 이상이 될 수 있다. 카메라마다 "픽셀→미터" 민감도 맵을 미리 계산해 융합 가중치로 쓴다.

### 5.4 실시간 성능
- 120fps 다중 스트림을 전부 검출기에 넣지 않는다. 검출 30~60 fps + 칼만/모션 보간으로 120 fps 위치 생성. 공 추적([[02-ball-detection-tracking-trajectory]])만 고속 카메라 전체 프레임을 쓴다.
- TensorRT FP16/INT8 변환은 필수. 여러 카메라 프레임을 배치로 묶어 GPU 활용률을 올린다. DeepStream nvtracker(NvDCF)는 멀티 스트림 추적을 C++로 처리하므로 파이썬 트래커보다 지연이 안정적이다.
- 트래커 자체 지연은 보통 1~3 ms(순수 모션). Re-ID 추론을 매 프레임 전원에게 돌리면 그게 병목. 새 트랙·복귀 후보에만 임베딩을 뽑는다.
- 평가는 TrackEval HOTA/IDF1을 자체 라벨셋으로. SportsMOT 점수는 야구 성능을 보증하지 않는다.

### 5.5 흔한 실패와 대응

| 증상 | 원인 | 대응 |
|---|---|---|
| 포수·타자·주심이 한 박스로 뭉침 | NMS가 겹친 박스를 지움 | NMS-free 검출기(RT-DETR) 또는 NMS IoU 임계값 완화, 홈 플레이트 전용 크롭 모델 |
| 외야수 검출이 들락날락 | 객체 20~40px, 신뢰도 낮음 | 외야 카메라 입력 해상도 상향·타일링, 저신뢰 박스를 ByteTrack 2차 매칭에 사용 |
| 도루 시 주자 ID가 1루수로 바뀜 | 등속 칼만이 급가속을 못 따라감 | OC-SORT/Deep-EIoU 계열, 필드 좌표 기반 연계, 베이스 주변 `max_age` 증가 |
| 교대 뒤 같은 번호 다른 선수로 혼동 | 등번호만으로 ID 확정 | 등번호 + 팀 + 포지션 + 라인업(외부 데이터)으로 확정, 공수 교대 이벤트에서 트랙 리셋 |
| 더그아웃 앞 선수들이 필드 선수로 집계 | 필드 경계 미적용 | 필드 폴리곤 바깥 트랙 폐기, 더그아웃 영역 마스크 |
| 카메라 2대의 같은 선수가 글로벌 ID 2개 | 투영 오차 > 융합 거리 임계값 | 카메라별 픽셀→미터 민감도로 가중, 시간 창을 넓혀 궤적 단위로 매칭 |
| 투수 발 위치가 투수판에서 30 cm 어긋남 | 마운드 높이 무시한 단일 호모그래피 | z=0.254 m 평면 별도 적용, 또는 다중 카메라 삼각측량 |
| 야간 경기에서 Re-ID 성능 급락 | 조명·노출 차이로 임베딩 분포 이동 | 자체 야간 데이터로 파인튜닝, 임베딩 정규화, 모션 가중치 상향 |
| GPU 1장에서 8 카메라 처리 시 프레임 드랍 | 카메라별 개별 추론 | 배치 추론 + TensorRT, 검출 주기 낮추고 보간, DeepStream 파이프라인 |

### 5.6 라이선스 한 줄 정리
상용 안전: RT-DETR, mmdetection, ByteTrack, BoT-SORT, OC-SORT, UCMCTrack, torchreid, MixSort, GTA-Link, ReST, TrackLab, TrackEval, supervision. 주의: Ultralytics·BoxMOT(AGPL), sn-gamestate(GPL-3.0), PnLCalib(GPL-2.0+), jersey-number-pipeline(CC BY-NC), SportsMOT·DanceTrack 데이터(비상용). 라이선스 없는 레포(Deep-EIoU, EarlyBird)는 코드 복사 금지.

## 6. 우리 파이프라인에서의 위치

```
동기화 프레임(N 카메라) + 카메라 캘리브레이션/호모그래피 [[01-camera-calibration-multiview-geometry]]
   → (이 문서) 카메라별 검출 → 카메라별 MOT → 필드 좌표 투영
   → (이 문서) 다중 카메라 융합 → 글로벌 ID → 등번호·역할 부여
   → 출력: {t, global_id, role(player/umpire/coach), team, jersey, X, Y, (Z)} 궤적
      ├→ 포즈·3D 인체 [[04-pose-3d-human]] (발·손 위치 정밀화, 보크 축발 방향)
      ├→ 공 궤적과 결합 [[02-ball-detection-tracking-trajectory]] (태그·포구 접촉)
      ├→ 규칙 이벤트 판정·시뮬레이션 [[06-event-recognition-rules-simulation]]
      └→ 배포·지연 예산 [[07-commercial-systems-architecture-deployment]]
학습·평가 데이터는 [[05-datasets-benchmarks-synthetic]]
```

입력 계약: 카메라별 `(frame_id, timestamp, image)` + `H_cam→field`(또는 K, R, t). 출력 계약: 필드 좌표 궤적 + 2D 박스(디버깅용) + 신뢰도. 포즈 모듈이 2D 박스를 입력으로 받으므로 박스는 버리지 않는다.

**단계별 도입 순서(제안).**
1. 단일 고정 카메라 + RT-DETR/YOLO + ByteTrack. 자체 영상 10분에 박스·ID 라벨을 달고 TrackEval로 HOTA 기준선을 만든다.
2. 호모그래피 추가. 박스 바닥점을 필드 좌표로 투영하고, 필드 폴리곤 필터로 관중·더그아웃을 제거한다. 연계를 필드 좌표에서 수행(UCMCTrack 방식)해 HOTA 변화를 본다.
3. 카메라 2대 융합. 필드 좌표 거리 + 시간 창으로 트랙 매칭. 글로벌 ID 전환 횟수를 지표로 삼는다.
4. 등번호 OCR·팀 분류·역할 부여 추가. ID를 "선수 이름"으로 바꾸는 단계. 라인업 데이터와 결합.
5. 포즈 발목 키포인트로 발 위치 교체, 마운드 평면 분리. 보크 판정 입력 품질을 검증한다.
6. TensorRT·배치 추론·DeepStream으로 N대 카메라 실시간화. 오프라인 GTA 후처리 경로를 따로 둔다.

각 단계에서 이전 단계의 HOTA/IDF1이 떨어지지 않는지 회귀 테스트를 돌린다. 모델을 바꾸는 것보다 좌표계·필터·사전지식을 넣는 2~4단계에서 체감 성능이 가장 크게 오른다.

## 7. 다음에 읽을 것 / 미확인 사항

- 야구 선수 **다중 카메라** 추적 논문은 arXiv에서 찾지 못했다. 가장 가까운 설정은 축구(Komorowski 2022)와 크리켓 필더 톱뷰 시스템(IIIT Hyderabad 논문, 상세 `(미확인)`).
- 8회 AI City Challenge MTMC 트랙 규모 "약 1,300 카메라·3,400 인물"은 2차 출처 수치 `(미확인)`. 논문 본문으로 재확인 필요.
- SportMamba 공식 코드 레포 존재 여부 `(미확인)`.
- sn-tracking 레포 라이선스 파일 `(미확인, LICENSE 경로 404)`. 사용 전 SoccerNet 약관 확인.
- EarlyBird·Deep-EIoU 레포는 라이선스 표기가 없다 `(미확인)`. 저자 문의 전까지 참고만.
- "No Bells, Just Whistles"(필드 레지스트레이션, 2024) 제목으로 기억하는 논문은 arXiv 번호 확인 실패 `(미확인)`. 확인된 PnLCalib로 대체.
- 다음 읽기: SoccerNet GSR 상위 솔루션 보고서(2024~2025 챌린지), AI City 2024 Track 1 상위 팀 논문(OCMCTrack 등), MixSort·Samba의 SportsMOT 실험 상세, DeepStream nvtracker 문서의 Re-ID 연계 설정(NvDeepSORT·NvDCF 파라미터).

## 출처 확인 로그

- 2026-10-27: arXiv abs 페이지 34건 WebFetch로 제목·저자·연도 확인(본문 인용 전부 포함). GitHub 레포 27건 접근·라이선스 확인. 웹 페이지 5건(soccer-net.org, aicitychallenge.org, EPFL WILDTRACK, MOT17 아카이브 페이지, Ultralytics 라이선스 페이지, DeepStream nvtracker 문서) 확인.
- 교정: 처음 기억한 8회 AI City Challenge arXiv 번호(2404.09447)는 다른 논문이었다 → 검색으로 2404.09432 확정. 2404.08401은 기억과 달리 PnLCalib였다 → 그대로 반영.
- 접근 실패: motchallenge.net 루트(HTTP 410, MOT17 하위 페이지로 대체), docs.nvidia.com DeepStream dev-guide 루트(404, nvtracker 페이지로 대체), sn-tracking LICENSE 경로(404).
- 미확인 항목: 7절 6건.
