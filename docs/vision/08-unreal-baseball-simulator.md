# 08. 언리얼용 야구 시뮬레이터 — 기존 자원 조사와 직접 구축 방향

> 한 줄 요약: 자유롭게(무료·오픈소스·상업 이용 가능) 쓸 수 있는 언리얼용 야구 시뮬레이터는 찾지 못했다(2026-10-29 조사). 있는 것은 유료 경기장·캐릭터 에셋과 라이선스 없는 소규모 프로젝트뿐이다. 이 프로젝트의 합성 데이터 생성기(Phase 0)와 디지털 트윈(Phase 5) 용도로는 무료 부품을 조립해 직접 만드는 것이 맞다.

## 1. 조사 범위와 결론

- 조사: GitHub 저장소 검색(키워드·토픽·언어·README), Fab/Unreal Marketplace, 웹 검색.
- 결론: **언리얼 야구 게임 템플릿·시뮬레이터는 무료든 유료든 Fab 검색 결과에 없었다.** GitHub에도 언리얼 기반 야구 시뮬레이터는 VR 미니게임 1개뿐이었다.

## 2. 찾은 것

### 2.1 언리얼 에셋 (시뮬레이터 아님)

| 이름 | 내용 | 조건 | 링크 |
|---|---|---|---|
| Studio-Lab Baseball Stadium | 야구장 환경. 맵·머티리얼 포함, "야구 게임용 부품" | 유료, Marketplace 기준 $39.99 | [Fab](https://www.fab.com/listings/89754a76-79a6-4cec-992c-a538b1325d38) · [Marketplace](https://www.unrealengine.com/marketplace/en-US/product/baseball-stadium) · [포럼](https://forums.unrealengine.com/t/studio-lab-baseball-stadium/2658749) |
| Baseball Pitcher Animated | 리깅·애니메이션된 투수 캐릭터 | 유료(가격 미확인) | [Fab](https://www.fab.com/listings/892198ca-8c2a-4ab8-8dd3-75e080353aa2) |
| Modular Stadium Kit | 경기장 외벽 조각. 판매자 설명상 플레이어 상호작용용 아님 | $10.99 | [Marketplace](https://www.unrealengine.com/marketplace/en-US/product/modular-stadium-kit) |
| Game Animation Sample | Epic 무료 샘플, 모션 매칭 기반 캐릭터 이동 | 무료 | [Fab](https://www.fab.com/listings/880e319a-a59e-4ed2-b268-b32dac7fa016) |

Fab 페이지는 자동 접근이 막혀(403) 가격·지원 엔진 버전은 직접 확인해야 한다.

### 2.2 GitHub 프로젝트 (전부 라이선스 없음)

| 저장소 | 엔진 | 내용 | 라이선스 |
|---|---|---|---|
| [katiepratt9/Unreal_Projects_SpaceShooter_VRBaseball](https://github.com/katiepratt9/Unreal_Projects_SpaceShooter_VRBaseball) | Unreal | 날아오는 공을 치는 VR 미니게임 | 없음 |
| [liamhob/Baseball-Physics-Simulation-in-Unity](https://github.com/liamhob/Baseball-Physics-Simulation-in-Unity) | Unity | 구종 7개, 마그누스·항력, 마우스 배팅, 스트라이크존 판정 | 없음 |
| [MoofonLi/vr-baseball](https://github.com/MoofonLi/vr-baseball) | Unity VR | 피칭머신 모드, 궤적은 스플라인 | 없음 |
| [WorldByJoe/baseball-sim](https://github.com/WorldByJoe/baseball-sim) | JavaScript | 선수 특성+물리+노이즈 시뮬레이션, Statcast 검증 | 없음 |
| [Hinu10/baseball-simulation](https://github.com/Hinu10/baseball-simulation) | Three.js | 타이밍·접촉점 → 타구 속도·발사각 | 없음 |
| [skolins3651/lets-play-baseball](https://github.com/skolins3651/lets-play-baseball) | – | 물리 기반 시뮬레이션·매니지먼트 | 없음 |

**라이선스가 없으면 기본적으로 모든 권리가 저작자에게 있다.** 읽고 참고할 수는 있지만 코드를 복사해 쓰면 안 되고, 쓰려면 저자 허락이 필요하다.

## 3. 직접 구축 방향

| 부품 | 무엇으로 | 비고 |
|---|---|---|
| 공 물리 | UE5 Chaos + 직접 구현한 마그누스·항력 | Chaos에는 회전 양력이 기본으로 없다. 물리 스텝 안에서 힘을 넣는다: [BodyInstance 커스텀 물리](https://zomgmoz.tv/unreal/Physics-with-Chaos-Physics/Applying-forces-during-the-physics-step), [Chaos 콜백 튜토리얼](https://dev.epicgames.com/community/learning/tutorials/lydy/unreal-engine-using-chaos-callbacks-for-a-custom-gravity-system-working-with-round-worlds). 블루프린트 예시는 [한 축만 처리](https://forums.unrealengine.com/t/physical-based-magnus-effect/57536)해 부족하다 |
| 힘 모델 | `a = −g ẑ − K·C_D·v²·v̂ + K·C_L·v²·(ω̂ × v̂)`, `K = ρA/(2m)` | 계수와 근거는 [[02-ball-detection-tracking-trajectory]] §1, Alan Nathan 자료 |
| 검증 | Statcast 초기값(`release_pos_*`, `vx0..az`, `release_spin`)으로 시뮬레이션 → `plate_x/z`와 비교 | [[05-datasets-benchmarks-synthetic]] Statcast 절 |
| 선수 동작 | Game Animation Sample + 투수 애니메이션 에셋, 야구 전용 동작은 마커리스 모캡으로 제작 | [[04-pose-3d-human]] EasyMocap·Pose2Sim |
| 경기장 | Studio-Lab 에셋(유료) 또는 직접 모델링 | 베이스 간 27.43m, 홈–투수판 18.44m, 투수판 높이 0.254m |
| 규칙·판정 | 실제 추적 시스템과 같은 규칙 엔진 | [[06-event-recognition-rules-simulation]] |
| 합성 데이터 출력 | 카메라 배치·조명·날씨 랜덤화, 프레임별 GT(2D 박스·키포인트·3D 좌표) 내보내기 | [[05-datasets-benchmarks-synthetic]] 합성 데이터 절 |

시판 시뮬레이터는 GT 좌표 출력과 카메라 배치 제어가 어렵기 때문에, Phase 0의 합성 데이터 생성기와 Phase 5의 디지털 트윈 재생기를 겸하려면 처음부터 직접 만드는 쪽이 목적에 맞다.

## 4. 첫걸음

1. UE5 C++ `UBaseballPhysicsComponent`: 공의 선속도·각속도에서 항력·마그누스를 계산해 Chaos 물리 스텝에 적용.
2. 단위 테스트: 같은 초기값에서 9P 궤적·Statcast `plate_x/z`와의 오차 측정.
3. 홈플레이트 통과면 교차 → 스트라이크/볼 판정 연결.

## 출처 확인 로그

- 2026-10-29: GitHub 저장소 8개 라이선스를 GitHub API로 확인(전부 없음). Fab 페이지는 403으로 본문 미확인, 검색 결과와 Marketplace 페이지 기준.
