# 2D/3D 인체 포즈 추정 · 인체 메시 복원 · 다중 시점 포즈 · 마커리스 모션캡처

> 한 줄 요약: 영상에서 선수·심판의 관절 위치(2D→3D)와 몸 형상(메시)을 복원하는 기술. 우리 시스템에서는 투수의 발·손 동작(보크), 타자의 스윙 시작, 신장 기반 스트라이크존, 주자의 슬라이딩·태그 접촉을 판정하는 "신체 상태 센서"이자 디지털 트윈의 선수 애니메이션 소스다.

## 1. 개요와 핵심 개념

- **2D 포즈**: 이미지 좌표에서 관절(COCO 17점, Halpe/COCO-WholeBody 133점 등)을 찾는다. 방식은 두 갈래.
  - *Top-down*: 사람 검출 → 크롭 → 단일 인물 포즈. 정확하지만 인원수에 비례해 느려짐(HRNet, ViTPose, RTMPose).
  - *Bottom-up / One-stage*: 모든 관절을 한 번에 찍고 사람 단위로 묶음. 인원수에 둔감(OpenPose, RTMO, YOLO-Pose).
- **단안 3D 리프팅**: 2D 관절 시퀀스 → 3D 관절. 깊이 모호성 때문에 루트 기준 상대 좌표만 나오고, 카메라 위치·절대 스케일은 못 얻음(VideoPose3D, MotionBERT).
- **인체 메시 복원(HMR)**: 파라메트릭 바디 모델(SMPL: 관절 24 + 형상 10, SMPL-X: 손·얼굴 포함)의 파라미터를 직접 회귀. 관절뿐 아니라 체형·신장·표면이 나오므로 접촉 판정·시뮬레이션에 유리. 단, **SMPL/SMPL-X 모델 파일은 비상업 라이선스**이므로 상용화 시 별도 계약 또는 대체 모델(MHR 등) 필요.
- **다중 시점 3D 포즈**: 보정된 N대 카메라의 2D 포즈를 삼각측량하거나(aniposelib, EasyMocap, Pose2Sim), 3D 복셀/쿼리 공간에서 직접 융합(VoxelPose, MvP). 절대 좌표(미터)와 가림 복원이 가능해 야구장에선 이 경로가 본류다. 카메라 보정은 [[01-camera-calibration-multiview-geometry]] 참고.
- **왜 어려운가(야구)**: 카메라가 멀어 인물이 100~300px 수준, 투구 팔은 초당 수천 도 회전으로 모션블러, 포수는 쪼그림+장비, 타자는 헬멧·배트, 주자는 슬라이딩으로 몸이 땅에 눕는다. 학습 데이터(COCO, Human3.6M)에 거의 없는 자세다.
- **정밀도 감각**: 상용 스타디움 마커리스(Hawk-Eye)와 포터블(Theia3D)이 마커 기반 대비 관절 위치 오차 약 52~57 mm(투구, Aguinaldo et al. 2026). 보크 판정(발이 투수판에서 떨어졌나)은 수 cm 단위이므로 발 관절은 별도 보강이 필요하다.

**용어·지표 요약**

| 용어 | 뜻 | 우리 기준 |
|---|---|---|
| COCO 17 / Halpe 26 / WholeBody 133 | 2D 관절 포맷. 26점부터 발끝·발뒤꿈치 포함 | 발 접지 판정에는 최소 Halpe 26(발 3점) 필요 |
| OKS / AP (2D) | 관절 거리 기반 유사도와 평균 정밀도 | 모델 비교용. 현장 정밀도는 재투영 오차로 본다 |
| MPJPE / PA-MPJPE (3D) | 관절 평균 위치 오차(mm), PA는 정렬 후 | 월드 좌표가 필요하므로 PA 아닌 절대 MPJPE를 본다 |
| 재투영 오차 (px) | 3D 점을 각 카메라에 되투영한 2D 거리 | 삼각측량 품질 게이트. 뷰 제외 기준으로 사용 |
| 발 접지 / 풋 스케이팅 | 발이 지면에 붙었는지 / 미끄러지듯 흔들리는 아티팩트 | 보크·베이스 터치 판정의 직접 신호 |
| 월드 좌표 vs 카메라 좌표 | 운동장 기준 vs 카메라 기준 | 규칙 판정은 월드 좌표만 의미 있음 |

## 2. 기반 논문

### 2-1. 2D 포즈 (기초 → 실시간)

| 연도 | 논문 | 저자/기관 | 링크 | 한 줄 요약 | 우리 목표와의 관련 |
|---|---|---|---|---|---|
| 2018 | OpenPose: Realtime Multi-Person 2D Pose Estimation using Part Affinity Fields | Z. Cao et al., CMU | [arXiv](https://arxiv.org/abs/1812.08008) | PAF로 관절을 사람 단위로 묶는 bottom-up의 교과서 | 다인 처리 개념의 출발점. 코드는 비상업 라이선스라 제품엔 부적합 |
| 2019 | Deep High-Resolution Representation Learning for Human Pose Estimation (HRNet) | K. Sun et al., MSRA | [arXiv](https://arxiv.org/abs/1902.09212) | 고해상도 표현을 끝까지 유지하는 top-down 백본 | 작은 인물·정밀 관절에 강함. 다중 시점 삼각측량 입력의 기본값 |
| 2022 | ViTPose: Simple Vision Transformer Baselines for Human Pose Estimation | Y. Xu et al. | [arXiv](https://arxiv.org/abs/2204.12484) | 플레인 ViT만으로 COCO SOTA | 정확도 상한 참고용. 저해상도 크롭에서도 강건 |
| 2022 | YOLO-Pose: Enhancing YOLO for Multi Person Pose Estimation Using OKS Loss | D. Maji et al., TI | [arXiv](https://arxiv.org/abs/2204.06806) | 검출+키포인트를 한 헤드에서 회귀 | 선수 검출([[03-player-detection-mot-reid]])과 포즈를 한 모델로 묶는 선택지 |
| 2023 | RTMPose: Real-Time Multi-Person Pose Estimation based on MMPose | T. Jiang et al., OpenMMLab | [arXiv](https://arxiv.org/abs/2303.07399) | SimCC 기반 경량 top-down, CPU에서도 실시간 | 카메라 N대 × 선수 ~15명을 실시간 처리하는 현실적 기본 모델 |
| 2023 | RTMO: Towards High-Performance One-Stage Real-Time Multi-Person Pose Estimation | P. Lu et al., OpenMMLab | [arXiv](https://arxiv.org/abs/2312.07526) | 검출기 없는 one-stage, 인원 많을수록 RTMPose보다 빠름 | 한 프레임에 10명 이상 들어오는 광각 뷰에 적합 |
| 2024 | Sapiens: Foundation for Human Vision Models | R. Khirodkar et al., Meta | [arXiv](https://arxiv.org/abs/2408.12569) | 3억 장 인체 이미지로 사전학습한 1K 해상도 백본(포즈·깊이·노멀) | 고해상도 클로즈업 뷰에서 정밀 관절. 라이선스 확인 필요(7절) |

### 2-2. 단안 3D 리프팅

| 연도 | 논문 | 저자/기관 | 링크 | 한 줄 요약 | 우리 목표와의 관련 |
|---|---|---|---|---|---|
| 2018 | 3D human pose estimation in video with temporal convolutions and semi-supervised training (VideoPose3D) | D. Pavllo et al., FAIR | [arXiv](https://arxiv.org/abs/1811.11742) | 2D 시퀀스를 시간 합성곱으로 3D로 리프팅 | 단일 카메라 폴백 경로의 기준선 |
| 2022 | MotionBERT: A Unified Perspective on Learning Human Motion Representations | W. Zhu et al. | [arXiv](https://arxiv.org/abs/2210.06551) | 2D→3D 리프팅 사전학습 후 메시·행동인식에 전이 | 리프팅과 동작 분류(투구/스윙 구간)를 한 백본으로. Apache-2.0 |

### 2-3. 인체 메시 복원(HMR)

| 연도 | 논문 | 저자/기관 | 링크 | 한 줄 요약 | 우리 목표와의 관련 |
|---|---|---|---|---|---|
| 2017 | End-to-end Recovery of Human Shape and Pose (HMR) | A. Kanazawa et al., UC Berkeley | [arXiv](https://arxiv.org/abs/1712.06584) | 이미지에서 SMPL 파라미터를 직접 회귀 + 적대적 사전 | HMR 계열의 원형 |
| 2019 | Expressive Body Capture: 3D Hands, Face, and Body from a Single Image (SMPL-X) | G. Pavlakos et al., MPI | [arXiv](https://arxiv.org/abs/1904.05866) | 몸+손+얼굴 통합 모델 SMPL-X와 피팅(SMPLify-X) | 손가락·글러브 판정까지 가려면 SMPL-X. 모델 라이선스 비상업 |
| 2019 | Learning to Reconstruct 3D Human Pose and Shape via Model-fitting in the Loop (SPIN) | N. Kolotouros et al., UPenn | [arXiv](https://arxiv.org/abs/1909.12828) | 회귀와 최적화 피팅을 학습 루프에서 결합 | 의사 GT 생성 기법. 야구 데이터 자가 라벨링에 응용 가능 |
| 2023 | Humans in 4D: Reconstructing and Tracking Humans with Transformers (HMR2.0 / 4D-Humans) | S. Goel et al., UC Berkeley | [arXiv](https://arxiv.org/abs/2305.20091) | ViT 기반 HMR2.0 + 비디오 트래킹(PHALP) | 비정형 자세(슬라이딩, 쪼그림)에서 가장 안정적인 공개 베이스라인. 코드 MIT |
| 2023 | WHAM: Reconstructing World-grounded Humans with Accurate 3D Motion | S. Shin et al., CMU/MPI | [arXiv](https://arxiv.org/abs/2312.07531) | 카메라 움직임을 분리해 월드 좌표 궤적+발 접촉 추정 | 발 접지 추정 로직이 보크·주루 판정의 참고. 코드 MIT |
| 2024 | Multi-HMR: Multi-Person Whole-Body Human Mesh Recovery in a Single Shot | F. Baradel et al., NAVER LABS | [arXiv](https://arxiv.org/abs/2402.14654) | 한 번의 전방향 패스로 다인 전신(SMPL-X) 메시 | 포수·타자·심판이 겹치는 홈플레이트 뷰에 single-shot 접근 |
| 2024 | TokenHMR: Advancing Human Mesh Recovery with a Tokenized Pose Representation | S. K. Dwivedi et al., MPI | [arXiv](https://arxiv.org/abs/2404.16752) | 포즈 토큰화로 2D 손실과 3D 정확도의 충돌 완화 | 극단 자세에서의 3D 그럴듯함 개선 아이디어. 코드 비상업 |
| 2024 | Neural Localizer Fields for Continuous 3D Human Pose and Shape Estimation (NLF) | I. Sárándi, G. Pons-Moll | [arXiv](https://arxiv.org/abs/2407.07532) | 임의 스켈레톤 포맷의 점을 연속장으로 질의 | 이종 데이터셋(COCO/H36M/스포츠) 통합 학습의 열쇠 |
| 2024 | World-Grounded Human Motion Recovery via Gravity-View Coordinates (GVHMR) | Z. Shen et al., ZJU | [arXiv](https://arxiv.org/abs/2409.06662) | 중력 정렬 좌표계로 월드 궤적 안정화 | 지면 기준 자세 정규화. 코드 비상업 |
| 2025 | PromptHMR: Promptable Human Mesh Recovery | Y. Wang et al., UPenn/MPI | [arXiv](https://arxiv.org/abs/2504.06397) | 박스·마스크·텍스트 프롬프트로 HMR 제어, 비디오 확장 | 추적기 박스를 프롬프트로 넘겨 가림 상황을 끌어가는 구조 |
| 2025 | CoMotion: Concurrent Multi-person 3D Motion | A. Newell et al., Apple | [arXiv](https://arxiv.org/abs/2504.12186) | 단일 카메라 스트림에서 다인 3D 포즈를 온라인 추적 | 검출-추적-3D를 하나로 묶는 실시간 설계 참고. 모델 비상업 |
| 2025 | MHR: Momentum Human Rig | A. Ferguson et al., Meta | [arXiv](https://arxiv.org/abs/2511.15586) | 해부학 기반 파라메트릭 바디 모델, Apache-2.0 | **SMPL 라이선스 문제의 탈출구.** 상용 시 바디 모델 후보 |
| 2026 | SAM 3D Body: Robust Full-Body Human Mesh Recovery | X. Yang et al., Meta | [arXiv](https://arxiv.org/abs/2602.15989) | 프롬프트 가능 전신(몸·손·발) 메시, MHR 출력, 희귀 자세 데이터 엔진. CVPR 2026 oral | 2026 기준 단일 이미지 HMR 1순위. 후속 Fast SAM 3D Body([arXiv 2603.15603](https://arxiv.org/abs/2603.15603))가 실시간화 |

### 2-4. 다중 시점 3D 포즈

| 연도 | 논문 | 저자/기관 | 링크 | 한 줄 요약 | 우리 목표와의 관련 |
|---|---|---|---|---|---|
| 2019 | Learnable Triangulation of Human Pose | K. Iskakov et al., Samsung AI | [arXiv](https://arxiv.org/abs/1905.05754) | 가중 삼각측량과 복셀 집계를 end-to-end 학습 | 삼각측량 → 학습 융합으로 넘어가는 연결 고리 |
| 2020 | VoxelPose: Towards Multi-Camera 3D Human Pose Estimation in Wild Environment | H. Tu et al., MSRA | [arXiv](https://arxiv.org/abs/2004.06239) | 2D 히트맵을 3D 복셀로 역투영해 다인 위치·포즈 추정 | 2D 매칭 없이 다인 가림을 푸는 표준. 운동장 크기 복셀은 메모리 주의 |
| 2021 | Direct Multi-view Multi-person 3D Pose Estimation (MvP) | T. Wang et al., Sea AI Lab | [arXiv](https://arxiv.org/abs/2111.04076) | 트랜스포머 쿼리로 다시점에서 3D 관절을 직접 회귀 | 복셀 없이 빠름. 카메라 배치가 바뀌면 재학습 필요 |
| 2022 | Faster VoxelPose: Real-time 3D Human Pose Estimation by Orthographic Projection | H. Ye et al., MSRA | [arXiv](https://arxiv.org/abs/2207.10955) | 3D 복셀을 2D 직교 투영으로 분해해 실시간 | 실시간 다인 3D의 현실적 출발점 |

### 2-5. 스포츠·생체역학 응용

| 연도 | 논문 | 저자/기관 | 링크 | 한 줄 요약 | 우리 목표와의 관련 |
|---|---|---|---|---|---|
| 2018 | What Face and Body Shapes Can Tell About Height | S. Günel et al., EPFL | [arXiv](https://arxiv.org/abs/1805.10355) | 카메라 미지 단일 이미지에서 신장 추정, MAE 5.56 cm | 스트라이크존용 신장은 이 정도 오차로는 부족. 다중 시점 메시 또는 사전 등록으로 대체 |
| 2021 | Pose2Sim: An End-to-End Workflow for 3D Markerless Sports Kinematics — Part 1: Robustness | D. Pagnon et al., Sensors | [PMC](https://pmc.ncbi.nlm.nih.gov/articles/PMC8512754) | OpenPose 다시점 → 삼각측량 → OpenSim 역운동학 | 오픈소스 스포츠 모캡 파이프라인의 구성 그 자체 |
| 2022 | Validation of PITCHAI Markerless Motion Capture Using Gold Standard 3D Motion Capture | T. Dobos et al. | [SportRxiv](https://sportrxiv.org/index.php/server/preprint/view/101) | 단일 스마트폰 마커리스 vs 마커 기반, 투수 38명. 골반·몸통 R² 0.92, RMSE 6.0° | 단일 카메라 투구 분석의 현실적 상한을 보여줌 |
| 2023 | OpenCap: Human movement dynamics from smartphone videos | S. D. Uhlrich et al., Stanford | [PLOS Comput Biol](https://journals.plos.org/ploscompbiol/article?id=10.1371/journal.pcbi.1011462) | 스마트폰 2대 이상으로 운동학·동역학, 관절각 오차 4.5° | 저비용 다시점 캡처의 정확도 기준값 |
| 2026 | Assessing the accuracy of in-stadium and portable multi-camera markerless motion capture for baseball pitching kinematics and kinetics | A. L. Aguinaldo et al., J Sports Sci 44(10) | [UKY](https://scholars.uky.edu/en/publications/assessing-the-accuracy-of-in-stadium-and-portable-multi-camera-ma/) | Hawk-Eye(스타디움) 56.6 mm, Theia3D(포터블) 52.0 mm 관절 위치 오차, 투수 18명 | **우리가 맞춰야 할 숫자.** 스트라이드 길이는 잘 맞고 어깨 회전은 흔들림 |

## 3. 구현 레포·도구

### 3-1. 포즈·메시 모델

| 이름 | 링크 | 언어 | 라이선스 | 상태(스타, 2026-10 기준) | 용도 | 비고 |
|---|---|---|---|---|---|---|
| mmpose | [GitHub](https://github.com/open-mmlab/mmpose) | Python | Apache-2.0 | 8.0k | 2D/3D 포즈 모델 동물원(RTMPose, RTMO, ViTPose, HRNet) | 학습·실험용 허브. 배포는 rtmlib로 |
| rtmlib | [GitHub](https://github.com/Tau-J/rtmlib) | Python | Apache-2.0 | 692 | RTMPose/ViTPose ONNX 추론, mmcv 의존 없음 | 엣지 배포용 경량 런타임 |
| ViTPose (공식) | [GitHub](https://github.com/ViTAE-Transformer/ViTPose) | Python | Apache-2.0 | 2.2k | ViTPose 학습·가중치 | 정확도 상한 비교용 |
| ultralytics (YOLO-pose) | [GitHub](https://github.com/ultralytics/ultralytics) | Python | AGPL-3.0 / 상용 Enterprise | 62.9k | 검출+포즈 one-stage, YOLO26-pose까지 | AGPL이라 폐쇄 제품은 상용 라이선스 필요 |
| OpenPose | [GitHub](https://github.com/CMU-Perceptual-Computing-Lab/openpose) | C++ | 비상업 전용(CMU) | 34.5k | 레거시 bottom-up, Pose2Sim 기본 입력 | 상용 불가. 참고용 |
| MotionBERT | [GitHub](https://github.com/Walter0807/MotionBERT) | Python | Apache-2.0 | 1.5k | 2D→3D 리프팅, 메시, 행동인식 | 단일 카메라 폴백 |
| 4D-Humans (HMR2.0) | [GitHub](https://github.com/shubham-goel/4D-Humans) | Python | MIT(코드) | 1.7k | 이미지/비디오 HMR + 트래킹 | 출력은 SMPL → 모델 파일은 별도 비상업 |
| WHAM | [GitHub](https://github.com/yohanshin/WHAM) | Python | MIT(코드) | 1.2k | 월드 좌표 모션·발 접촉 | SMPL 의존 |
| TokenHMR | [GitHub](https://github.com/saidwivedi/TokenHMR) | Python | 비상업 연구용 | 349 | 토큰화 포즈 HMR | 아이디어 참고 |
| GVHMR | [GitHub](https://github.com/zju3dv/GVHMR) | Python | ZJU 비상업 커스텀 | 2.2k | 중력 정렬 월드 모션 | 상용 시 별도 허가 메일 |
| sam-3d-body | [GitHub](https://github.com/facebookresearch/sam-3d-body) | Python | SAM License(Meta 커스텀, 상업 제한 조항 없음) | 3.6k | 단일 이미지 전신 메시(MHR 출력) | 라이선스 전문 법무 검토 권장 |
| MHR | [GitHub](https://github.com/facebookresearch/MHR) | Python | Apache-2.0 | 881 | 파라메트릭 바디 모델 | SMPL 대체 1순위 |
| smplx | [GitHub](https://github.com/vchoutas/smplx) | Python | 비상업 연구용(코드), 모델 파일은 MPI 별도 라이선스 | 2.7k | SMPL/SMPL-X/SMPL-H 로더 | 상용은 ps-licensing@tue.mpg.de / Max Planck Innovation |
| ml-comotion | [GitHub](https://github.com/apple/ml-comotion) | Python | 코드·모델 각각 Apple 커스텀, 모델은 비상업 | 303 | 단일 스트림 다인 3D 추적 | 구조 참고만 |

### 3-2. 다중 시점·마커리스 모캡 툴킷

| 이름 | 링크 | 언어 | 라이선스 | 상태 | 용도 | 비고 |
|---|---|---|---|---|---|---|
| voxelpose-pytorch | [GitHub](https://github.com/microsoft/voxelpose-pytorch) | Python | MIT | 554, **아카이브됨** | 다시점 다인 3D | 유지보수 없음. 포크해서 쓸 것 |
| Faster-VoxelPose | [GitHub](https://github.com/AlvinYH/Faster-VoxelPose) | Python | MIT | 192 | 실시간 다시점 다인 3D | 카메라 배치별 재학습 |
| mvp | [GitHub](https://github.com/sail-sg/mvp) | Python | Apache-2.0 | 339 | 트랜스포머 다시점 3D | 위와 동일한 재학습 제약 |
| aniposelib | [GitHub](https://github.com/lambdaloop/aniposelib) | Python | BSD-2-Clause | 93 | 다카메라 보정·삼각측량·시간 필터 라이브러리 | 가볍고 종속성 적음. 삼각측량 모듈로 바로 사용 가능 |
| EasyMocap | [GitHub](https://github.com/zju3dv/EasyMocap) | Python | PRL v1.0(ZJU, 상업 가능·프로젝트 등록 필수) | 4.9k | 다시점 SMPL 피팅, 다인, 손·얼굴 | 등록만 하면 상용 가능. SMPL 모델 라이선스는 별개 |
| Pose2Sim | [GitHub](https://github.com/perfanalytics/pose2sim) | Python | BSD-3-Clause | 858 | 보정→2D(RTMPose 등)→삼각측량→OpenSim | 스포츠 생체역학에 가장 가까운 오픈 워크플로 |
| opencap-core | [GitHub](https://github.com/stanfordnmbl/opencap-core) | Python | Apache-2.0 | 379 | 스마트폰 다시점 모캡 + 동역학 | 클라우드 서비스 의존 부분 있음 |
| freemocap | [GitHub](https://github.com/freemocap/freemocap) | Python | AGPL-3.0 | 10.5k | GUI 기반 다카메라 마커리스 모캡 | 빠른 프로토타입·검증용. AGPL 주의 |

## 4. 데이터셋·벤치마크

| 이름 | 링크 | 규모 | 라벨 종류 | 라이선스 | 비고 |
|---|---|---|---|---|---|
| COCO Keypoints | [cocodataset.org](https://cocodataset.org/#keypoints-2020) | 20만+ 인물 | 2D 17관절 | 사이트 Terms of Use 확인 | 2D 포즈 표준 벤치마크. 스포츠 자세 희소 |
| Human3.6M | [vision.imar.ro](http://vision.imar.ro/human3.6m/description.php) | 360만 프레임, 11명, 4카메라 | 3D 관절(MoCap), 다시점 | 등록 후 연구용 | 3D 리프팅 표준. 실내·일상 동작만 |
| CMU Panoptic Studio | [GitHub toolbox](https://github.com/CMU-Perceptual-Computing-Lab/panoptic-toolbox) | HD 31대 + VGA 480대 | 3D 19관절, 손·얼굴, 다인 ID | 비상업·연구용 | VoxelPose/MvP 학습 표준. 돔 환경이라 운동장과 괴리 |
| 3DPW | [MPI](https://virtualhumans.mpi-inf.mpg.de/3DPW/) | 60 시퀀스 | SMPL 파라미터(IMU+영상) | 인용 요구, 세부 약관 별도 | 야외 HMR 평가 표준 |
| EMDB | [ETH](https://ait.ethz.ch/emdb) · [arXiv](https://arxiv.org/abs/2308.16894) | 81 시퀀스, 58분, 10명 | SMPL + 월드 궤적 + 카메라 궤적 | 사이트 확인 | WHAM/GVHMR류 월드 좌표 평가 |
| AIST++ | [arXiv](https://arxiv.org/abs/2101.08779) | 댄스 다시점 | 3D 관절, SMPL, 9카메라 | 사이트 확인 | 빠른 전신 동작·다시점. 스포츠는 아님 |
| SportsPose | [사이트](https://christianingwersen.github.io/SportsPose/) · [arXiv](https://arxiv.org/abs/2304.01865) | 17.6만+ 3D 포즈, 24명, 5종목 | 3D 관절, 다시점 | 사이트 확인(야구 포함 여부 미확인) | 고속 스포츠 동작 3D. 던지기류 포함 가능성 — 확인 필요 |
| AthletePose3D | [GitHub](https://github.com/calvinyeungck/AthletePose3D) · [arXiv](https://arxiv.org/abs/2503.07499) | 130만 프레임, 16.5만 자세, 12종 동작 | 3D 관절 + 운동학 검증 | 비상업·연구용 | 고강도 동작에서 기존 모델 성능 저하를 정량화. 2025-11 pose_3d 정오표 있음 |

야구 전용 포즈 데이터셋은 공개된 것을 확인하지 못했다(7절). 합성 데이터 전략은 [[05-datasets-benchmarks-synthetic]] 참고.

## 5. 실전 팁과 한계

**야구 특수성 대응**

- **투구 팔 고속 동작·모션블러**: 릴리스 전후 수십 ms 동안 손·손목이 블러로 사라진다. (1) 셔터 1/2000 s 이하 + 충분한 조명, (2) 2D 신뢰도가 떨어지는 구간은 삼각측량에서 가중치를 낮추고 시간 필터(aniposelib의 스플라인/칼만)로 보간, (3) 팔꿈치·어깨는 비교적 잘 잡히므로 팔 길이 제약으로 손 위치를 역산. "손이 움직이기 시작한 시점"(보크 규칙의 동작 개시)은 손 좌표 대신 어깨·팔꿈치 각속도 임계로 잡는 편이 안정적이다.
- **포수 쪼그린 자세**: COCO·H36M에 거의 없는 자세. top-down 모델이 무릎-발목을 뒤바꾸거나 다리를 통째로 놓친다. HMR2.0/SAM 3D Body류 메시 모델이 관절 모델보다 덜 무너지고, 다시점 융합(VoxelPose)이 단안보다 훨씬 안정적. 포수 영역만 따로 파인튜닝하는 것이 비용 대비 효과가 크다.
- **슬라이딩·다이빙**: 몸이 수평이 되고 흙먼지로 가려진다. 사람 검출 박스 자체가 흔들려 top-down이 깨진다. one-stage(RTMO)나 트래커 박스를 프롬프트로 넣는 구조(PromptHMR)가 유리. 태그 접촉 판정은 포즈보다 공·글러브·주자 박스의 3D 거리로 1차 판정하고 포즈는 보조로 쓴다([[06-event-recognition-rules-simulation]]).
- **헬멧·글러브·배트 가림**: 글러브는 손 관절을 항상 가린다. 손 키포인트가 아니라 글러브를 별도 객체로 검출하고 손목에서 연장하는 식으로 처리. 배트는 포즈 모델이 팔로 오인하기도 하므로 배트 검출 결과로 마스킹.
- **원거리 저해상도 인물**: 외야 카메라에서 인물이 100 px 미만이면 관절 오차가 수 cm → 수십 cm로 커진다. 해상도별로 모델 입력 크롭 크기를 바꾸고(256×192 → 384×288), 중요 영역(마운드·홈플레이트·각 베이스)에는 망원 전용 카메라를 할당한다. 판정에 쓰는 관절은 가장 가까운 2~3대만 삼각측량에 넣는 "뷰 선택"이 전체 평균보다 낫다.
- **다인·역할 혼재**: 홈플레이트 뷰에 타자·포수·심판이 겹친다. 2D 포즈를 사람별로 묶는 것보다 추적 ID([[03-player-detection-mot-reid]])를 먼저 확정하고 ID별로 다시점 삼각측량하는 편이 ID 스왑을 줄인다.

**정밀도·규칙 연결**

- **보크 — 발과 투수판**: 발목 관절은 모델이 잡지만 "발바닥이 판에서 떨어졌는가"는 관절로 안 나온다. 메시 모델의 발 버텍스나 WHAM류의 발 접지 확률을 쓰거나, 투수판 주변만 보는 고속 전용 카메라에서 발 세그멘테이션으로 판정한다. 마커리스 상용 시스템도 관절 오차가 ~5 cm라는 점을 기억.
- **스트라이크존 — 신장**: MLB ABS는 존 상단 53.5 %, 하단 27 %를 **타자 신장**으로 정하고, 신장은 스프링캠프에서 맨발로 실측·검증한다([MLB ABS 설명](https://www.mlb.com/interactive/mlb-abs-system-explainer), [2026 도입 기사](https://www.mlb.com/news/abs-challenge-system-mlb-2026)). 영상 기반 신장 추정은 단안 MAE 5.56 cm(Günel 2018) 수준이라 ABS 등가 정밀도에 못 미친다. 현실적 설계는 **선수 등록 시 신장 입력 + 다시점 메시로 교차검증**. 존 자체는 3D 박스가 아닌 홈플레이트 중앙 단면의 2D 사각형(17인치 폭)이다. 투구 궤적은 [[02-ball-detection-tracking-trajectory]].
- **타격 동작 시작·체크스윙**: 손목-배트 각속도 변화를 쓰되, 배트 추적과 결합해야 한다. 포즈만으로는 배트 헤드가 홈플레이트 전면을 넘었는지 판단 불가.

**모델 선택 가이드(2026-10 기준)**

| 상황 | 1순위 | 대안 | 이유 |
|---|---|---|---|
| 다카메라 실시간 2D (선수 전원) | RTMPose-m via rtmlib | RTMO(인원 많을 때) | Apache-2.0, ONNX/TensorRT 배포 쉬움 |
| 2D→3D 월드 좌표 | aniposelib/Pose2Sim 삼각측량 | Faster VoxelPose | 카메라 배치가 바뀌어도 재학습 불필요 |
| 투수·타자·포수 메시(오프라인 분석) | SAM 3D Body + MHR | 4D-Humans(HMR2.0) | 희귀 자세 강건, 바디 모델 Apache-2.0 |
| 단일 카메라 폴백 | MotionBERT | WHAM | 라이선스(Apache) vs 월드 좌표 품질(WHAM, SMPL 의존) |
| 생체역학 지표(관절각·토크) | Pose2Sim → OpenSim | OpenCap | 검증 논문 존재, 상용 수치와 비교 가능 |

**일반 함정**

- 2D 모델이 좌우를 뒤바꾸는 flip 오류는 다시점 삼각측량에서 재투영 오차 폭발로 나타난다. RANSAC 방식의 뷰 조합 삼각측량(aniposelib)이나 복셀 방식으로 흡수.
- 다시점 학습 모델(VoxelPose, MvP)은 카메라 배치가 바뀌면 재학습이 필요하다. 구장마다 배치가 다르면 삼각측량 방식이 운영상 편하다.
- SMPL 계열 출력은 모델 파일(.pkl) 자체가 비상업 라이선스다. 상용 서비스라면 MHR로 교체하거나 MPI/Meshcapade 상용 계약을 조기에 검토. 코드가 MIT라도 모델 파일 라이선스는 별개다.
- 지연: RTMPose-m 급 2D는 GPU 1장에서 카메라 8대 × 30 fps를 소화하지만, HMR류는 인물당 수십 ms라 실시간은 관심 인물(투수·타자·포수) 3명에 한정하는 것이 현실적.

## 6. 우리 파이프라인에서의 위치

```
[보정된 N대 동기 영상] ([[01-camera-calibration-multiview-geometry]])
   → 선수 검출·추적·역할 ID ([[03-player-detection-mot-reid]])
   → 뷰별 2D 포즈 (RTMPose/RTMO, ID별 크롭)
   → 다시점 융합: 삼각측량(aniposelib/Pose2Sim) 또는 VoxelPose류
   → (선택) 메시 피팅: EasyMocap / SAM 3D Body → MHR·SMPL 파라미터
   → 월드 좌표 3D 관절·발 접지·신장·관절 각속도
      → 규칙 이벤트 판정 ([[06-event-recognition-rules-simulation]])
      → 디지털 트윈 애니메이션·시뮬레이션
```

- 입력: 동기화·보정된 프레임, 추적 ID와 박스. 출력: 선수별 월드 좌표 관절 시퀀스(m), 메시 파라미터, 접지·접촉 플래그.
- 공 궤적([[02-ball-detection-tracking-trajectory]])과 같은 월드 좌표계에 올려야 스트라이크존·태그 판정이 가능하다.
- 데이터·벤치마크는 [[05-datasets-benchmarks-synthetic]], 상용 시스템(Hawk-Eye 스켈레톤 추적 등)의 구조와 배치는 [[07-commercial-systems-architecture-deployment]].

## 7. 다음에 읽을 것 / 미확인 사항

- Pose2Sim Part 2: Accuracy (Pagnon et al., Sensors 2022, DOI 10.3390/s22072712) — DOI가 MDPI 기사로 리다이렉트되는 것은 확인했으나 본문 접근 403 `(미확인)`.
- Anipose 논문 (Karashchuk et al., Cell Reports 2021, DOI 10.1016/j.celrep.2021.109730) — DOI 리다이렉트 200만 확인, 본문·저자 미검증 `(미확인)`.
- Sapiens 코드 라이선스 — 레포 LICENSE 파일 명칭 미확인(비상업 조항 가능성) `(미확인)`.
- COCO·3DPW·EMDB·AIST++·SportsPose 데이터셋의 정확한 이용 약관 — 사이트 접근은 확인했으나 약관 본문 미독 `(미확인)`.
- SportsPose에 야구(투구·타격) 동작이 포함되는지 `(미확인)`.
- 공개 야구 전용 3D 포즈 데이터셋 — 검색에서 발견 못 함. KinaTrax·Hawk-Eye 등 상용 데이터만 존재하는 것으로 보임 `(미확인)`.
- Cardinale et al., ISBS 2024 "in-lab markerless vs marker-based, 100 pitches" — 초록 링크만 발견, 사용 시스템 미확인 `(미확인)`.
- SwRI ENABLE 마커리스 투구 분석(2023 보도자료) — 카메라 대수·정확도 수치 미확인 `(미확인)`.
- 다음 읽기 순서 제안: RTMPose → Pose2Sim Part 1 → VoxelPose/Faster VoxelPose → 4D-Humans → WHAM → SAM 3D Body + MHR → Aguinaldo 2026.

## 출처 확인 로그

- 2026-10-27: arXiv abs 페이지 29건, GitHub 레포 24건, 데이터셋·기관 페이지 9건(PMC, PLOS, SportRxiv, UKY, MLB.com, ETH EMDB, SportsPose, 3DPW, Human3.6M), 라이선스 원문 5건(EasyMocap PRL, GVHMR, MotionBERT, SAM License, OpenPose) — 전부 WebFetch 또는 HTTP 200 확인. 라이선스는 2026-10-27 시점 레포 표기 기준.
- 미확인 8건: 7절 목록 참조(Pose2Sim Part 2 본문, Anipose 논문 본문, Sapiens 라이선스, 데이터셋 약관 본문, SportsPose 야구 포함 여부, 야구 전용 데이터셋, Cardinale 2024, SwRI 2023).
