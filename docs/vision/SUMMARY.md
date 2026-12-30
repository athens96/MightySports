# 비전 기술 요약 — 한 장으로 보는 위키

> 이 위키(00~08, 참고 문헌 143건)를 한 번에 훑는 요약. 수치와 이름은 각 페이지에 출처와 함께 적힌 것만 옮겼다. 세부와 근거는 링크된 페이지를 본다. (작성 2026-10-29)

## 목표

여러 대의 카메라로 **선수·공·심판의 3D 움직임과 운동장 위 위치**를 실시간 인식하고, 그 결과로 **스트라이크/볼·보크·파울/페어·홈런·아웃 같은 규칙을 자동 판정**하며, 궁극적으로 **경기를 재구성·시뮬레이션(디지털 트윈)** 한다.

## 1. 전체 파이프라인

```
카메라 N대 (글로벌 셔터, 120fps+, PTP 타임스탬프)
  → 2D 인식 (카메라별): 공 검출 · 선수 검출/추적 · 2D 관절
  → 3D 융합 (필드 좌표계): 공 삼각측량+물리 피팅 · 선수 위치 · 3D 포즈
  → 경기 상태 (GameState)
  → 규칙 엔진 (상태 기계): 판정 + 신뢰도 + 근거 + 감사 로그
  → 출력: 심판·중계 (지연 ≤1초) / 리플레이·시뮬레이션
```

- 좌표계는 **PITCHf/x·Statcast 관례** 하나로 통일한다. 원점은 홈플레이트 꼭짓점, +x는 1루 쪽, +y는 투수 방향, +z는 위쪽.
- 모듈끼리는 11개 레코드(`BallTrack3D`, `PersonPos3D`, `Pose3D`, `Ruling` 등)만 주고받는다. 정의는 [[00-pipeline-and-roadmap]] §2.

## 2. 모듈별 핵심 기술

| 모듈 | 하는 일 | 핵심 기법·도구 | 왜 어려운가 |
|---|---|---|---|
| [[01-camera-calibration-multiview-geometry]] | 픽셀 → 운동장 3D 미터 | 핀홀 모델·Zhang 체스보드, **경기장 기준 등록**(PnLCalib·TVCalib·KpSFR), 삼각측량(DLT), 번들 조정, COLMAP·GLOMAP | 외야 카메라는 체스보드로 못 잡음. 운영 중 드리프트. 야구 전용 논문 없음(전부 축구) |
| [[02-ball-detection-tracking-trajectory]] | 수 픽셀 공 → 3D 궤적 | 히트맵 검출(TrackNet V2/V3·WASB·DeepBall), 고속 블러 객체(FMO), **9파라미터 궤적 모델**, 중력·항력·마그누스 | 4K로 봐도 12px. 노출 1ms에 4.4cm 이동. 홈플레이트 근처가 가장 많이 가려짐 |
| [[03-player-detection-mot-reid]] | 검출 → 연결 → 카메라 간 동일인 → 필드 좌표 | YOLO·RT-DETR, ByteTrack·BoT-SORT·UCMCTrack, Re-ID, MTMC, 호모그래피 | 같은 유니폼 9명. 급격한 움직임. **투수판은 지면 +25.4cm** |
| [[04-pose-3d-human]] | 관절 2D→3D, 체형 메시 | HRNet·ViTPose·RTMPose, VideoPose3D·MotionBERT, HMR2.0·WHAM·SAM 3D Body, VoxelPose, EasyMocap·Pose2Sim | 인물 100~300px. 투구 팔 블러, 포수 쪼그림, 슬라이딩. 보크에는 발 관절 cm급 필요 |
| [[05-datasets-benchmarks-synthetic]] | 학습 데이터와 정답 | Statcast CSV(pybaseball), SoccerNet·SportsMOT, Unreal·Omniverse 합성, SAM2·Grounding DINO 자동 라벨링, HOTA·MPJPE | 야구 전용 공개 데이터가 거의 없음. 방송 영상은 저작권 문제 |
| [[06-event-recognition-rules-simulation]] | 측정값 → 규칙 이벤트, 경기 재구성 | 이벤트 시점 검출(E2E-Spot·T-DEED·ActionFormer), SlowFast·VideoMAE, **규칙 엔진 상태 기계**, Gaussian Splatting 자유시점 | 심판 재량 문구가 많음. 1ms에 공 4.2cm 이동 |
| [[07-commercial-systems-architecture-deployment]] | 상용 분석, 하드웨어, 운영 | Hawk-Eye·Statcast·TrackMan·PITCHf/x·KinaTrax 역분석, DeepStream·TensorRT·Triton, 섀도 배포 | 카메라 대수와 비용, 구장 설치 현실, 폴백·감사 설계 |
| [[08-unreal-baseball-simulator]] | 시뮬레이터·합성 데이터 생성기 | UE5 Chaos + 직접 구현한 마그누스·항력, Game Animation Sample, 경기장 에셋 | 자유롭게 쓸 수 있는 언리얼 야구 시뮬레이터가 없음 |

## 3. 판정별 난이도

| 판정 | 필요한 것 | 난이도 |
|---|---|---|
| 스트라이크/볼 | 공 통과면 위치(mm급) + 타자 신장 | 중 — ABS가 이미 푼 문제 |
| 홈런 | 타구 궤적 + 펜스·폴대 3D 모델 | 중 |
| 파울/페어 | 착지점·접촉점 + 파울라인 | 중~상 |
| 보크 | 투수 발 위치(cm급) + 손 정지·자유발 방향 포즈 | 상 — 심판 재량 큼 |
| 체크스윙 | 배트 각도 | 상 |
| 아웃/세이프 | 글러브 도달 vs 발 베이스 접촉(ms·mm 동시) | 최상 |

공 추적만 되어도 스트라이크/볼과 홈런의 뼈대가 선다. 판정은 딥러닝이 아니라 **좌표 비교**다 — 딥러닝은 입력(궤적·포즈)을 만들고, 판정은 규칙 엔진이 결정론적으로 내린다. 규칙 ID는 OBR 조항 번호(보크 6.02(a), 완전정지 5.07(a)(2), 홈런 5.05(a)(5))로 고정한다.

## 4. 조사에서 나온 결정적 발견

1. **야구 전용 공개 자료가 거의 없다.** 합성 데이터 + 자체 촬영 + Statcast GT가 필수.
2. **Statcast CSV가 유일한 공개 궤적 GT.** `vx0..az`가 9P 모델 그대로. 2026년부터 `plate_x/z` 기준이 앞면→중간면.
3. **필요한 건 동시 노출이 아니라 정확한 타임스탬프.** Sportvision 특허 US8335345처럼 모든 관측을 운동방정식에 공동 피팅하면 비동기 카메라도 된다.
4. **투수판은 지면 +0.254m.** 마운드 평면을 따로 계산해야 보크 판정이 된다.
5. **바디 모델 라이선스 탈출구.** SMPL-X는 비상업, Meta MHR(Apache-2.0)·SAM 3D Body로 상용 가능.
6. **운영 프로토콜은 KBO 공개 자료로 설계 가능.** 9구장 3D 스캔, 경기 4시간 전 점검, 폼보드 수락 테스트(평균 4.5/4.4mm).

## 5. 상용 시스템 좌표

| 시스템 | 방식 | 특징 |
|---|---|---|
| Hawk-Eye (Sony) | 광학, 동기 삼각측량 | MLB 2026 ABS 챌린지 카메라 12대, SkeleTRACK. 관절 오차 56.6mm |
| PITCHf/x (Sportvision→SMT) | 광학 소수, 비동기 9P 피팅 | KBO PTS의 기반 |
| TrackMan | 도플러 레이더 | 속도·회전 직접 측정, 위치 약함. MLB는 2020년 광학 전환 |
| KBO PTS / VIS-ONE (스포츠투아이) | 광학 | 2024년 세계 최초 1군 ABS, 평균 4.5/4.4mm |

## 6. 개발 로드맵

| Phase | 내용 | 산출물 |
|---|---|---|
| 0 기반 | 카메라 2~4대 + PTP, 캘리브레이션(재투영 <1px), Unreal 합성 데이터 | `CamParams`, 합성 데이터셋 |
| 1 공(투구) | 공 검출 → 삼각측량 → 9P 피팅 → 스트라이크/볼 | 목표 오차 ≤10mm → ≤5mm |
| 2 공(타구)+필드 | 타구 착지점, 구장 3D 모델 | 홈런·파울/페어 |
| 3 선수 위치 | 검출·추적 → 필드 좌표 → ID 통합, 타자 신장 | 주자·수비 맵 |
| 4 자세+규칙 엔진 | 다중 시점 3D 포즈(<56mm), 보크·체크스윙·태그 | 전체 `Ruling` |
| 5 디지털 트윈 | Unreal 재생, 자유시점, what-if | 리플레이·시뮬레이터 |

## 부록 A. 2D → 3D 복원 기술 지도

| 갈래 | 원리 | 대표 기법 | 쓰임 |
|---|---|---|---|
| 다중 카메라 기하 | 2대 이상 카메라의 시선 교차 | 캘리브레이션, 삼각측량(DLT), 에피폴라, 번들 조정, SfM(COLMAP), Visual Hull | **판정용(mm급)**. 투구 추적의 본류 |
| 단안 학습 기반 | 카메라 1대로 3D 추정 | 단안 깊이, 3D 포즈 리프팅(VideoPose3D·MotionBERT), 인체 메시(HMR2.0·WHAM·SAM 3D Body) | **분석용(cm~수십 cm)**. 수비·주루·동작 분석, 방송 영상 |
| 다중 시점 + 학습 | 각 카메라 2D 결과를 학습 모델로 융합 | 다중 시점 3D 포즈(VoxelPose), MOT+Re-ID, MVS, 볼류메트릭 캡처 | 선수 다수 동시 추적, Hawk-Eye SkeleTRACK이 기준 |
| 신경 렌더링 | 장면을 신경망·가우시안으로 표현 | NeRF, 3D Gaussian Splatting, 4DGS | 자유시점 리플레이 |
| 센서 융합 | 카메라 외 센서 | 도플러 레이더(TrackMan), LiDAR, IMU | 속도·회전 직접 측정, 검증 기준 |

투구 추적의 공통 구조: 카메라별 2D 공 검출 → 시간 정합 → 삼각측량 → 물리 모델 피팅(중력+항력+마그누스) → 통과면 위치 = 판정. 핵심은 **홈플레이트 근처를 직접 관측하느냐, 궤적을 외삽하느냐**다.

## 부록 B. 비전 AI 기술 지도 (이 프로젝트 관점)

| 영역 | 과제 | 대표 기법 | 이 프로젝트에서 |
|---|---|---|---|
| 인식 | 분류·검출·세그멘테이션·키포인트·소형 객체·Re-ID | ResNet/ViT, YOLO/RT-DETR, SAM2, HRNet/ViTPose, TrackNet, OSNet | 공·선수·심판 검출, 등번호, 실루엣 |
| 시간축 | MOT·SOT·광학 흐름·행동 인식·이벤트 검출 | ByteTrack/BoT-SORT, RAFT, SlowFast/VideoMAE, ActionFormer | 다객체 실시간 추적, 투구·스윙 이벤트 |
| 기하·3D | 캘리브레이션·삼각측량·깊이·메시 | 부록 A | 3D 융합 |
| 파운데이션 모델 | 제로샷 검출·세그·특징 | CLIP/SigLIP, DINOv2, SAM/SAM2, Grounding DINO | 라벨링 비용 절감, 백본 |
| 데이터 | 라벨링·합성·능동 학습·버전 관리 | Superb AI·CVAT, Unreal 합성, DVC | **모델보다 데이터가 해자** |
| 배포·운영 | 추론 최적화·엣지·동기화·MLOps | TensorRT·DeepStream·Triton, PTP, 섀도 배포 | 구장에서 지연 ≤1초 |
| 생성·복원 | 초해상도·보간·자유시점 | Real-ESRGAN, RIFE, Gaussian Splatting | 악천후 품질, 리플레이 |

관점 세 가지:
- **모델은 상품이 아니라 데이터 파이프라인이 상품이다.** 공식 기록 + 구장 영상 + 외부 기준 대조 골든셋이 해자.
- **판정 시스템은 ML 시스템이 아니라 안전 시스템처럼 운영한다.** 섀도 배포, 판독불가율·드리프트 모니터링, 롤백, 캘리브레이션 로그 공개.
- **합성 데이터는 게임 엔진 경험의 무기다.** 조명·날씨·유니폼·카메라 배치를 바꿔가며 라벨 달린 영상을 무한 생성한다.
