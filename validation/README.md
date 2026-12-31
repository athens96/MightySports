# Mighty Sports 실경기 검증 안내

> `reports/`로 연결된 링크는 로컬에서 따로 만든 보고서를 가리킨다. 저장소에는 포함하지 않으므로, 보고서가 없는 환경이나 GitHub에서는 열리지 않는다.

[관전 해설 결과](../WATCH_RESULTS.md) · [해설과 다음 수 재현](WATCH_METHOD.md) · [리플레이 검사](WATCH_REPLAY.md) · [한 경기 복기](../reports/Watch-Replay.html#t=3499.8)

[검증 결과와 권장 사용 범위](REAL_RESULTS.md) · [네 종목 통합 보고서](../reports/real-validation/index.html) · [축구 전술 전용판](../reports/MightySports-Football-Audit.html)

보고서는 내려받은 HTML 파일 한 개를 브라우저에서 직접 열면 된다. 서버와 로그인 없이 사용할 수 있다. CSV도 HTML에 들어 있다. 주소의 `#` 뒤를 유지하면 같은 비교 화면을 다시 열 수 있다. **방법·출처**에서 분석 조건과 자료별 이용 조건을 확인할 수 있다. 외부 출처 링크를 열 때만 인터넷 연결이 필요하다.

## 2분 동안 먼저 볼 장면

1. [SNGS-120, 17초](../reports/real-validation/index.html#stadium?view=warnings&scope=test&mode=standard&metric=depth&link=early&arm=app&gate=now&side=1&clip=SNGS-120&step=34)를 연다. 30초 경보 표의 슬라이더를 6.5초와 17초로 옮겨 30m 기준선과 세 가지 거리를 확인한다. **사진 보정 추가 · 두 번 연속**을 누르면 같은 원본 프레임에서 연속 확인의 지연과 보류가 보인다.
2. **기본만 포착**과 **추가 포착**을 누른다. 두 조건이 모두 찾은 구간, 새 설정에서 놓친 구간과 새로 찾은 구간을 따로 센다. [경기별 비교](../reports/real-validation/index.html#evidence?key=syncFullFallback)에서 경기 번호를 눌러 선수 5명씩과 공이 동시에 맞는 시점도 본다. [기준과 주의점](BROADCAST_ALERTS.md) · [결과가 바뀐 원인 추적](ALERT_REVIEW.md)
3. [중계에서 타격 누락](../reports/real-validation/index.html#tennis?view=broadcast&topic=hit&setup=detail)으로 이동한다. [입력과 공 선택](../reports/real-validation/index.html#tennis?view=codec&quality=0&clip=241)에서 R241과 R378을 바꿔 같은 후보가 있는데도 선택 결과가 달라지는 예를 본다. [중복 점검](../reports/real-validation/index.html#tennis?view=overlap&first=train&second=train)에서 왜 이 두 영상을 추가 시험으로 골랐는지 확인한다.

**검증용 재생 화면**은 중계 원본의 시계를 따라 추출한 수치와 판정이 바뀌는 과정을 보여 준다. 원본 경기 영상은 들어 있지 않다. 바로가기에서 선택한 조건은 보존되며, 몇몇 화면에는 별도의 **선택한 시각과 조건 열기** 링크가 있다.

## 원하는 답을 찾는 순서

| 질문 | 먼저 볼 곳 | 해석할 때 주의할 점 |
| --- | --- | --- |
| 숫자의 분모를 직접 확인하려면 | [경기별 검산](../reports/real-validation/index.html#evidence?key=pass5&sort=name) · [판정 보류](../reports/MightySports-Football-Audit.html#evidence?key=compact) | [검산 절차](AUDIT_CHECK.md)대로 CSV에서 다시 합계한다. |
| 두 번째 수비수가 붙으면 공을 되찾는가 | [다음 5초와 10초](../reports/MightySports-Football-Audit.html#football?tab=after) · [위치별 차이](../reports/MightySports-Football-Audit.html#football?tab=after&view=sectors) · [중복](../reports/MightySports-Football-Audit.html#football?tab=after&view=replication) | [패스별 결과](PRESS_OUTCOMES.md)와 [시간 간격을 둔 대조](PRESS_ANCHORS.md)를 구분한다. 재실행 항목은 `pressure`다. |
| 실제 유럽 축구에서 찾은 패스와 원투가 맞는가 | [엘클라시코](../reports/MightySports-Football-Audit.html#football?tab=clasico) · [시계가 달라진 구간](../reports/MightySports-Football-Audit.html#football?tab=clasico&view=trace&game=2841&half=1&method=five&mode=previous&tick=60) | [두 기록 연결](CLASICO.md) · [시계 보정](CLASICO_CLOCK.md) · [최초 누락](CLASICO_LOSSES.md) |
| 수비 간격을 언제 표시할 수 있는가 | [충족 표시와 오판](../reports/MightySports-Football-Audit.html#football?tab=cover&view=decision&rule=memory90) · [다른 리그](../reports/MightySports-Football-Audit.html#football?tab=cover&view=owner) | [직전 2초의 관측](COVER_CHECK.md) · [유럽 9경기](EURO_VISIBILITY.md) |
| 사건 때 이미 번호를 알 수 있었나 | [표준](../reports/real-validation/index.html#stadium?view=jersey&group=test&mode=standard) · [정밀](../reports/real-validation/index.html#stadium?view=jersey&group=test&mode=detail) | [실제 앱의 시각 필터](GAMESTATE_TIMING.md)로 당시의 후보와 나중에 읽힌 번호를 구분한다. `ground` 실험에 포함된다. |
| 주 활동 구역과 패스 선택을 검토하려면 | [선수 카드](../reports/MightySports-Football-Audit.html#football?tab=features&view=card&unit=33) · [몸 방향](../reports/MightySports-Football-Audit.html#football?tab=posture&view=story&game=1996435&case=26&t=0) | [선수별 기록의 누락](PLAYER_REVIEW.md) · [경기 전체의 실시간 후보](POSE_STREAM.md) |
| 같은 장면에서 두 자료의 전술 판정이 일치하는가 | [월드컵 장면 대조](../reports/MightySports-Football-Audit.html#football?tab=graph) · [사건 좌표 방향](../reports/MightySports-Football-Audit.html#football?tab=graph&view=axes) · [공격 방향](../reports/MightySports-Football-Audit.html#football?tab=graph&view=facing) | [사건 연결](GRAPH_MATCH.md) · [좌표 방향](AXES.md) · [선수 배치 보완](FACING.md) · [연장](FACING_EXTRA.md) |
| 가상 경기장의 공이 튀거나 끊기는가 | [재생 위치](../reports/MightySports-Football-Audit.html#football?tab=playback) · [수신 지연](../reports/MightySports-Football-Audit.html#football?tab=playback&view=follow) · [경기 재개](../reports/MightySports-Football-Audit.html#football?tab=playback&view=status&state=restart) | 원래 25Hz의 위치와 비교했다. 실제 기기에서 영상을 해독하고 화면을 그리는 속도는 별도다. |
| 중간 블록을 얼마나 빨리 찾는가 | [매초 표시](../reports/MightySports-Football-Audit.html#football?tab=blocks&method=players) · [5분 단위](../reports/MightySports-Football-Audit.html#football?tab=blocks&view=windows) · [가려진 수비수](../reports/MightySports-Football-Audit.html#football?tab=blocks&view=limits) | 현재 전술판과 별도로 훈련한 비교 모델이 있다. 감지된 선수만 본 결과와 공급사 추정까지 포함한 결과를 분리했다. |
| 방금 보인 팀 대형이 실제 전술을 보여 주는가 | [선수 배치](../reports/MightySports-Football-Audit.html#football?tab=roles&minute=20) · [위치 유지와 누락](../reports/MightySports-Football-Audit.html#football?tab=held&kind=stale) | 경기 시작 시 등록한 포메이션과 순간 대형은 다를 수 있다. |
| 역습과 압박 신호를 얼마나 믿을 수 있는가 | [역습 알림](../reports/MightySports-Football-Audit.html#football?tab=alerts) · [다른 대회](../reports/MightySports-Football-Audit.html#football?tab=external) · [경로별 근거](../reports/MightySports-Football-Audit.html#football?tab=evidence) | 정확한 알림 비율과 전체 기회를 찾은 비율을 함께 본다. |
| 공 없는 선수와 수신자를 얼마나 일찍 알아냈는가 | [패스 4초 전](../reports/MightySports-Football-Audit.html#football?tab=offball&lead=4) · [세 번째 선수](../reports/MightySports-Football-Audit.html#football?tab=offball&view=third) | 실제 패스 시각을 알고 되짚은 성능과 전 경기 감시 성능을 분리한다. |
| 기록 자료를 바꿔도 결론이 같은가 | [월드컵](../reports/MightySports-Football-Audit.html#football?tab=cup) · [대회별 기록 대조](../reports/MightySports-Football-Audit.html#football?tab=cup&view=sheets&year=2022&match=44) | 득점 귀속, 전술 정의와 시계를 따로 확인한다. |
| 영상만으로 같은 수준에 도달하는가 | [중계 분석](../reports/real-validation/index.html#stadium) · [반복 장면](../reports/real-validation/index.html#camera?view=replays) · [카메라 보정](../reports/real-validation/index.html#projection?view=marks&split=test&photos=all) | 선수 검출, 팀, 등번호, 위치, 추적 유지와 행동을 개별 채점한다. |
| 같은 영상에서 발생한 오경보와 누락 | [경보 시간표](../reports/real-validation/index.html#stadium?view=warnings) · [이탈 시점 검산](../reports/real-validation/index.html#evidence?key=warnDepthFallbackHold) | [정의](BROADCAST_ALERTS.md) · [경보 시작과 구간](BROADCAST_ONSETS.md) · [오경보 분해](ALERT_REVIEW.md) |
| 투영을 바꾸면 양 팀과 공이 함께 보이는가 | [표준 전체](../reports/real-validation/index.html#projection?view=effect&pace=full&new=fallback) · [공통 원본 정밀 모드](../reports/real-validation/index.html#projection?view=effect&pace=common10&new=fallback) | [지면 보정 비교](CAMERA_PLAYERS.md) · [장면 중복 검색](SIDELINE.md) · [검색 검산](SIDELINE_AUDIT.md) |
| 다른 종목은 어떤가 | [농구](../reports/real-validation/index.html#basketball) · [테니스](../reports/real-validation/index.html#tennis) · [야구](../reports/real-validation/index.html#baseball) | 한 종목 안에서도 영상, 좌표, 경기 기록 사이에 비교 대상이 다르다. |
| 숫자가 어느 자료에서 왔는가 | [방법·출처](../reports/real-validation/index.html#methods) · [계산 결과](../reports/real-validation/summary.json) · [CSV 모음](../reports/real-validation/csv/) | 파일 수에는 모델, 주석과 기준 문서가 포함된다. 다른 출처가 같은 경기를 쓸 수 있다. |

자동 판정과 비교용 방법은 구분되어 있다. 이 폴더의 실험은 앱에서 사용하는 코드와 모델을 검사하고 대안을 시험한다. 실험용 보정, 분류기와 규칙은 앱에 자동으로 설치되지 않는다. 실시간에 사용할 수 있는 입력만 남긴 재생 시험이라도 실제 방송 지연, 기기 처리량이나 광고 차단 성능까지 측정하지는 않는다.

## 파일 확인

`MightySports-Real-Validation.zip`에는 두 HTML, 계산 결과, CSV, 입력 목록, 실험 코드와 방법서가 있다. 원본 영상, 대량 좌표, 모델 가중치, 앱 본체와 가상 환경은 빠져 있다. 압축을 풀었다면 최상위 폴더로 이동한다. 아래 명령은 Python 3.9 이상에서 표준 라이브러리만 사용하고 외부에 연결하지 않는다. 검산에서는 경기·클립별 CSV에서 분모를 다시 만든다.

```sh
python3 validation/verify_bundle.py --root .
python3 validation/results_check.py
python3 validation/results_check.py --key pass5
python3 validation/reproduce.py plan
```

프로젝트 폴더 `sports-vision`에 원래 압축본과 별도 검사값이 있는 경우 다음처럼 대조한다. 외부에서 받은 압축본은 별도의 신뢰할 수 있는 경로에서 받은 검사값을 먼저 확인한다.

```sh
(cd reports && shasum -a 256 -c MightySports-Real-Validation.zip.sha256)
python3 validation/verify_bundle.py --archive reports/MightySports-Real-Validation.zip
```

[배포 기록](../reports/real-validation/release.json)에는 파일 크기·SHA-256과 각 실험의 구현 버전, 검사한 앱과 모델의 해시가 있다. [입력 목록](../reports/real-validation/inputs.json.gz)은 자료별 URL, 원래 식별자, 크기, 필요한 경우 ZIP 내부 경로, SHA-256을 담은 gzip 압축 JSON이다. `verify_bundle.py`는 전달한 파일과 입력 목록을 대조한다. 원본 데이터가 실제로 일치하는지는 아래의 `verify`로 검사한다.

검산에서 **경기표로 점수를 계산한 경우**, **이미 제공된 좌표를 처리한 경우**, **영상에서 직접 읽은 경우**를 분리한다. 예를 들어 `python3 validation/results_check.py --key syncFullFallback`은 표준 모드에서 양 팀과 공을 동시에 맞춘 결과를 보여 준다. 같은 자료의 앱 수치는 `syncFullApp`에 있다.

[후속 실험에 사용된 중간 기록](../reports/real-validation/stages/)에는 사진·클립 입력 목록의 지문과 파생된 개수표가 있다. 실험 단계가 의존한 기존 결과의 SHA-256도 배포 기록으로 대조한다. [영상 민감도 방법서](RACKET_CODEC.md)의 입력 설정 코드 링크는 원래 프로젝트의 `web/court-capture.mjs`를 가리킨다. 앱 소스가 없는 압축본에서는 이 코드의 해시만 확인할 수 있다.

## 실제 경기를 다시 계산하기

계산은 프로젝트 원본과 일치하는 모델이 있을 때 수행한다. 개발 폴더에서는 `sports-vision`, `soccer-vision`, `baseball-vision`이 나란히 있다. 통합 설치에서는 두 엔진이 `sports-vision` 안에 있다. 보고서만 읽을 때는 아래 설치와 대용량 자료 복사가 필요 없다.

기준 환경은 Apple Silicon, Python 3.12.16, Node 26.13.0이다. 전체 실험에는 `ffmpeg`, `ffprobe`, 7z를 해제할 수 있는 `bsdtar`도 필요하다. 실험용 의존성은 별도 가상 환경에 설치한다. Node 모듈은 각 프로젝트의 잠금 파일 기준이다. `npm ci`는 설치 디렉터리를 다시 만들므로 개발 작업 중인 폴더는 피하고 깨끗한 사본에서 준비한다.

```sh
# MightySports 루트에서 실행
export LAB="$(mktemp -d)"
python3.12 -m venv "$LAB/venv"
. "$LAB/venv/bin/activate"
python -m pip install -r validation/requirements.txt
npm ci
ENGINES=..
if test -f soccer-vision/app.py; then ENGINES=.; fi
(cd "$ENGINES/baseball-vision/broadcast" && npm ci)
python validation/verify_bundle.py --root . --project .
```

`--project`는 앱 소스, 외부 모델 파일과 OCR 의존성을 검사한다. 설치가 다른 경우 차이를 먼저 해소하거나 별도 실험으로 관리한다. `LAB`는 실험 전용 폴더다. 새 셸에서 이어 할 때는 같은 경로를 다시 지정한다. 장시간 작업에는 자동 정리되지 않는 저장소를 사용한다. `raw`는 원본, `cache`는 중간 계산, `out`은 채점과 구현 기록이다. 계산 코드가 달라지면 기존 결과와 섞이지 않도록 다른 `LAB`에서 시작한다.

### 첫 확인은 Metrica 한 경기

```sh
python validation/reproduce.py plan sample
python validation/reproduce.py restore sample
python validation/reproduce.py verify sample
python validation/reproduce.py run sample
```

공개 [Metrica Sports 3차전](https://github.com/metrica-sports/sample-data/tree/master/data/Sample_Game_3)을 새로 받아 좌표로 패스 후보를 만든 뒤 사건표에 대조한다. `$LAB/out/passes/metrica-10-all/M3.json`의 `primary`가 아래 표와 맞는지 확인한다. 이 한 경기는 대량 분석에도 포함된다.

| 초당 표본 | 일치 | 자동 후보 | 기준 패스 | 정밀도 | 재현율 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 5 | 776 | 933 | 1,121 | 83.17% | 69.22% |
| 10 | 794 | 925 | 1,121 | 85.84% | 70.83% |
| 25 | 810 | 947 | 1,121 | 85.53% | 72.26% |

### 다시 실행한 기록 대조

[반복 검산 목록](repeat_evidence.json)과 `repeat_check.py`는 별도 실행에서 다시 생성한 파일을 비교한다. 목록 자체의 일관성은 `python3 validation/repeat_check.py`로 확인한다. 입력을 되살려 Metrica 예제를 실행한 뒤에는 다음처럼 실제로 생성된 결과를 대조할 수 있다.

```sh
python3 validation/repeat_check.py --out "$LAB/out" --group sample
```

그룹 `sample`과 `sample-fetch`는 모두 Metrica 한 경기다. `baseball-sample`은 예제와 KBO·야구 사진을 포함한다. `scores`는 Wyscout과 StatsBomb 경기표, `clasico`는 두 경기의 시계 대조다. `cross`는 `roles contacts kbo placements possessions acb body-direction cover pressure`와 선행 분석을 포함한다. 여러 폴더에서 다시 생성한 같은 결과 경로는 한 번만 센다. 이 검사는 목록에 있는 것만 대조한다. 나머지 출력의 일치 여부나 다른 기기에서의 숫자 재현을 보장하지 않는다.

### 두 번의 엘클라시코로 비교하기

두 경기만 선택하면 필요한 10개 파일 약 154 MB를 받는다. 원시 좌표를 받아 분석하며 경기 영상은 필요 없다. 앱과 의존성을 준비한 뒤 같은 환경에서 실행한다.

```sh
python validation/reproduce.py plan clasico
python validation/reproduce.py restore clasico
python validation/reproduce.py verify clasico
python validation/reproduce.py run clasico
```

`$LAB/out/clasico-results`에 원래 시각 대조가, `$LAB/out/clasico-aligned`에는 외부 기록을 이용한 시계별 대조가 생긴다. 5Hz 기본 설정에서 양 끝이 일치한 패스는 네 하프를 합쳐 원래 시각 226건, 과거 비패스 사건으로 보정하면 676건이다. 두 개 이상의 분석을 한꺼번에 선택할 때는 해당 자료 묶음을 모두 복원한다. 한 분석의 결과만으로 통합 보고서를 다시 만들 필요는 없다.

### 분석 선택과 전체 보고서

`plan`으로 선행 작업과 자료를 살핀 다음 같은 이름으로 `restore`, `verify`, `run`을 실행한다. 예를 들어 `plan blocks links`는 수비 블록과 파노라마 선수 연결 분석에 필요한 작업을 순서대로 보여 준다. `run`은 먼저 입력을 대조한다. `restore`에만 자료 다운로드가 필요하다. 출처에서 변경되거나 제공이 중단된 자료, 다운로드 한도 또는 별도 동의가 필요한 경우 그 자료는 자동으로 대체하지 않는다. 이미 합법적으로 확보한 같은 버전을 입력 목록의 상대 경로로 `$LAB/raw`에 두고 `verify`로 확인할 수 있다.

전체 입력은 84개 묶음, 21,811개 경로, 약 140.18 GB다. 같은 내용이 다른 경로에 있는 경우도 포함한다. 중간 계산과 여유 공간을 포함해 200 GB 이상을 권한다. 모든 영상 재계산은 기기에 따라 하루 이상 걸릴 수 있다. 전체 결과를 만들 때만 아래 순서로 실행한다. `report`와 `release.py`는 해당 사본의 보고서 파일을 갱신한다.

```sh
python validation/reproduce.py plan all
python validation/reproduce.py restore all --workers 2
python validation/reproduce.py verify all
python validation/check_entries.py
python validation/reproduce.py run all
python validation/reproduce.py report
python validation/release.py --check-code
python validation/release.py
python validation/verify_bundle.py --root . --project .
```

`check_entries.py`는 각 명령을 독립된 프로세스에서 불러오며, 계산 자체는 `run`에서 수행한다. 경기장 보정 실험에서 `--device auto`는 가능한 경우 MPS를 선택한다. 다른 기기에서 `--device cpu`로 시험할 수 있다. 장치, 부동소수점 연산, 모델 실행 환경 또는 디코더가 바뀌면 일부 값이 다를 수 있다. `report`는 필수 결과가 모두 있을 때 통합판과 축구판을 만들고 두 판의 화면 동작을 검사한다. 사용한 프레임 선택·누락 처리·평가 단위는 각 실험의 방법서에 있다.

## 출처와 사용 범위

공개 데이터도 이용 조건이 서로 다르다. 보고서와 표는 개인의 비상업적 실험 검토용으로 구성했다. 자료별 제한과 출처 표기를 각 **방법·출처**와 해당 방법서에서 확인한다. 새로운 공개, 재배포, 상업 적용은 적용하려는 자료의 권리와 조건을 별도로 확인한다. 로그인 방송, 쿠키와 비공개 계정 자료는 사용하지 않았다.

[테니스 중복 검사](RACKET_OVERLAP.md) · [두 쌍의 검토](RACKET_REVIEW.md) · [입력 민감도](RACKET_CODEC.md) · [축구 사진과 영상](SPATIAL_WALL.md) · [화면의 출처 대조](SIDELINE.md) · [축구 수비 블록](BLOCKS.md) · [월드컵](FIFA_STUDY.md) · [역습 알림](ATTACK_LAB.md) · [공 없는 이동](OFF_BALL.md) · [중계 반복](TACDEC.md) · [게임 상태](GAMESTATE.md) · [파노라마 추적](PANORAMA_TRACK.md) · [농구 슛](ARC_PROTOCOL.md) · [테니스 기록](SLAM.md) · [야구 선수](DIAMOND.md)

