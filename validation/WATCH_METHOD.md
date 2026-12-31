# 관전 해설을 다시 검사하는 방법

> `reports/`로 연결된 링크는 이 컴퓨터에서 따로 만든 보고서를 가리킵니다. 저장소에는 포함하지 않으므로, 보고서가 없는 환경이나 GitHub에서는 열리지 않습니다.

[옆자리 해설](../WATCH.md) · [관전 결과 읽기](../WATCH_RESULTS.md) · [비교한 수치](../reports/Watch-Validation.json)

## 앱만 설치한 경우

관전용 ZIP에 들어 있는 `reports/MightySports-Watch.html`과 `reports/Watch-Replay.html`은 같은 폴더에 두고 직접 열 수 있습니다. 원래 경기, 로그인, 모델은 필요 없습니다. 내 경기의 기록을 검증하려면 [설치 안내](../README.md)대로 프로젝트를 준비합니다. 다음은 저장소 루트에서 실행합니다.

```sh
node --test tests/watch*.test.mjs
node tools/watch-audit.mjs 경기.json
node tools/watch-book.mjs 경기.json 복기.html
```

- `watch-audit`은 영상을 분석해 저장한 JSON을 해설 시계에 시간순으로 보냅니다. 원본보다 앞선 해설, 끊긴 장면에 남은 분석, 맞지 않는 근거를 검사합니다. `invalid`가 0이어도 운동장 위치나 전술이 맞는지는 별도로 대조해야 합니다.
- `watch-book`은 해설을 넘겨 보며 전술판과 근거를 읽는 파일을 만듭니다. 자료가 끊긴 지점은 이어 그리지 않습니다. `--team`으로 축구 H/A, 야구 away/home, 농구와 테니스 A/B를 선택할 수 있습니다. 기본값은 두 팀입니다. `--level key`로 핵심만 모읍니다.
- 일반적인 앱 설치에는 원본 검증용 영상과 중간 계산 파일이 없습니다. 보관된 한 경기의 복기와 아래 대규모 재계산은 필요한 입력이 다릅니다.

## 실경기 자료가 있는 개발 환경

이하 절차는 세 프로젝트가 나란히 있는 **개발 원본**과 [실경기 실험 환경](README.md)의 입력 검사를 마친 작업 폴더를 사용합니다. 각 자료의 사용 조건과 버전을 먼저 확인하세요. `LAB`은 `raw`, `cache`, `out`을 가진 절대 경로입니다. 기록과 정답을 같은 이름으로 섞지 않도록 `CHECK`에 새 출력 폴더를 만듭니다. 아래 명령들은 공통으로 설치한 Python 가상 환경과 각 프로젝트의 Node 잠금 파일을 사용합니다. 기존 검증 결과는 유지합니다.

```sh
set -e
test -d "$LAB/cache"
export CHECK="$(mktemp -d)"
export PYTHONPATH="$PWD:$PWD/validation:$PWD/../soccer-vision/src:$PWD/../soccer-vision/tools:$LAB/lib"
python -m unittest discover -s validation -p 'test_watch*.py'
node --test validation/test_watch*.mjs
```

### 1. 동일한 경기에서 세 가지 해설 관점 비교

[경기 시간축](PLAYBACK_STATE.md)과 [국면 비교](PHASES.md)에서 사용하는 경기별 좌표와 기존 판독 사건, 정답 자료가 필요합니다. Metrica 세 경기, DFL 일곱 경기, SkillCorner 스무 경기입니다. 후자는 추정 좌표를 포함할 때와 공급사가 관측했다고 표시한 좌표만 쓸 때를 별도로 냅니다.

```sh
for view in auto home away
do
  case "$view" in
    auto) team="" ;;
    home) team=H ;;
    away) team=A ;;
  esac
  python validation/watch_passes.py --work "$CHECK/$view" --hz 10 --focus "$team"
  python validation/watch_styles.py "$CHECK/$view" "$CHECK/$view/styles.json"
done
python validation/watch_identity.py "$CHECK/auto" "$CHECK/identity.json"
```

`watch_passes`는 해설 완료 후 정답과 대조합니다. 재실험에서는 같은 동작 입력을 세 번 만들지 않도록 `--records`의 변환 캐시도 사용했습니다. 생략하면 같은 관측값을 메모리에서 구성하므로 파일 지문은 달라질 수 있습니다. 방향은 해설기에 전달하지 않습니다. 패스는 전후반, 팀, 보낸 사람, 받은 사람이 맞아야 합니다. 정답에 따라 출발만 또는 출발과 도착 각각 ±0.6초로 중복 없이 짝을 짓습니다. DFL의 원시 시각과 동기화 시각은 둘 다 남깁니다.

`watch_styles`는 실제로 표시한 짧은 전술 이름 두 개까지, 근거에 제공한 전술과 기본 화면의 전술 세 개까지를 나눠 봅니다. 공급사 국면의 시작은 포함하고 끝은 제외합니다. `inside`는 관측 시각, `screen`은 해설 시각, `paired`는 한 번 이상 겹친 서로 다른 국면 수입니다. `watch_long`은 긴 전진 패스에 대해 출발·도착 때도 확인합니다. 마지막으로 인용한 패스의 두 선수 발 위치, 같은 두 시점의 공 위치를 따로 재고 공급사 패스 기록과도 연결합니다. 해설이 고른 기준은 선수 위치입니다.

### 2. 축구 중계의 선수 위치와 화면 전환

[SoccerNet-GSR](GAMESTATE.md) 원본과 `gamestate-labels`, [TACDEC](TACDEC.md) 영상 및 기존 분석이 필요합니다. 원본과 디코딩한 픽셀, 사용한 모델의 지문을 검사합니다. 같은 입력에서 모델이 계산한 검출값을 재사용하고 카메라 이동과 선수 추적은 시간순으로 다시 적용합니다. `screen.json`의 `native`는 보정이 실패한 장면에서 실제 작동한 화면 해설이고 `masked`는 보정 좌표를 일부러 숨긴 시험입니다.

```sh
python validation/watch_net_cache.py --work "$CHECK/net"
python validation/watch_reprocess.py --work "$CHECK/net" --out "$CHECK/images"
python validation/watch_screen_soccer.py "$CHECK/images" "$CHECK/compared"
cp "$CHECK/compared/summary.json" "$CHECK/screen.json"
for year in 2021 2022
do
  python validation/watch_wipe_input.py "$CHECK/signals" --year "$year"
  python validation/watch_wipe_score.py "$CHECK/signals" "$CHECK/$year.json" --year "$year"
done
python validation/watch_wipe_controls.py "$CHECK/gsr.json"
```

[화면 전환 실험](WATCH_REPLAY.md)은 시즌과 판독 속도에 따라 새 문장 수와 문장이 보인 시점 수를 따로 셉니다. 신호를 켜기 전후의 같은 영상입니다. 개발 도중 점검한 장면은 독립 평가 자료로 보지 않습니다.

### 3. 벨몬트 경기 전체와 공유 입력

[벨몬트 미디어 센터 경기](https://archive.org/details/snafuinfinitysoccer-boys_090924-vs-wakefield)의 로컬 녹화본과 검토용 `reports/Belmont-Watch.json`이 필요합니다. 두 속도는 기기 부하를 줄이기 위해 한 번에 하나씩 시험합니다. 아래 명령은 실시간으로 두 번, 합계 약 3시간 6분 동안 동작합니다.

```sh
movie="../soccer-vision/data/belmont.mp4"
python validation/watch_wipe_controls.py "$CHECK/film.json" --film "$movie"
node validation/watch_possession.mjs reports/Belmont-Watch.json "$CHECK/possession.json"
for hz in 6 10
do
  mode=standard
  if test "$hz" = 10; then mode=detail; fi
  dest="$CHECK/belmont$hz"
  python validation/watch_share.py "$movie" "$dest" --start 0 --mode "$mode"
  node validation/watch_delivery.mjs "$dest" "$dest/delivery.json"
done
```

- `watch_possession`은 보정된 검토본을 사용합니다. 기준 SHA-256은 `d739f4e7a9691ac9f30beed06c16f117f6316be083aa70b4f6212b946d0e49b6`입니다. 직접 살펴본 시각과 사유는 `watch_possession.tsv`에 고정했습니다. 정지·대기 25곳은 1.8초, 플레이 26곳은 0.6초까지 확인합니다. 나머지는 별도로 셉니다. 이 구간들을 보며 조건을 다듬었으므로 새 경기 성능을 대표하지 않습니다.
- 공유 입력은 원본 시각에 맞춰 JPEG 품질 96으로 사진을 전송합니다. 시계와 자세 분석을 켜고 팀명이나 경기장 보정은 미리 주지 않습니다. 320ms 간격으로 서버의 응답을 읽습니다. `inputDelay`는 예정 시각부터 입력까지, `delivery`는 응답이 왔을 때 최신 분석 프레임이 얼마나 과거인지, `imageAge`는 표시 가능한 영상 시각의 지연입니다. 화면 녹화 권한, 실제 네트워크, 브라우저 렌더링 시간은 측정하지 않았습니다.
- `stableFrames`는 서버에 저장된 프레임과 순차적으로 받은 결과가 일치하는지 검사합니다. `watch_delivery`는 당시 받은 정보만으로 시청자 해설을 만들고 저장된 기록에서 시각을 제한한 해설과 비교합니다. 실제 촬영 기준의 선수·공 정답과는 다른 검사입니다.
- 복기 문항은 후속 근거가 있는 두 장면을 미리 짝짓습니다. 패스가 확인되면 거리, 공 위치만 확인되면 다음 위치가 폭의 가운데 절반에 드는지를 묻습니다. 가운데와 바깥의 경계에서 2m 미만인 위치는 제외하며 보정이 불확실하면 3m를 적용합니다. 간격 문제는 같은 두 선수의 좌우 또는 앞뒤 간격이 4m 이상 변할 때만 냅니다. 생중계에서 바로 참여하는 선택지 통계에 합치지 않습니다.
- 축구 전술 복기본은 `reports/Football-Tactics`에 두었습니다. `node --test tests/watch-book-release.mjs`로 해설 198개, 영상 시작점 6개, 두 골의 전개와 전체 구간의 안내 문구 빈도를 대조합니다. 새로 만든 파일을 지정하려면 `VERIFY_WATCH_BOOK`에 복기 파일의 경로를 넣으세요. 같은 폴더에서 `MightySports-Watch.html`을 찾습니다. 로컬 원본에서 생성한 HTML만 실행합니다. 실제 브라우저 전체화면 전환은 검사하지 않습니다.

같은 경기의 처음 10분을 상세 설정으로 다시 계산할 때는 아래 단계도 실행합니다. `watch_recheck`는 전체 경기와 같은 영상, 분석 코드, 장치 설정, 입력 크기, 시작 시각인지 확인합니다. `age`는 공백을 뺀 각 프레임의 영상 시각에서 그 프레임을 포함한 최초 응답까지 걸린 시간입니다. 끝 구간의 일부가 다음 묶음으로 전달되면 실제로 그 응답을 받기까지 기다린 시간을 포함합니다.

```sh
python validation/watch_share.py "$movie" "$CHECK/opening" --mode detail --end 600
python validation/watch_recheck.py "$CHECK/belmont10" "$CHECK/opening" "$CHECK/recheck.json" --standard "$CHECK/belmont6"
```

### 4. 농구, 테니스, 야구

농구 [ACB](ACB.md)의 `acb-tracks`와 `acb-sides`에서 공격 방향과 좌표만 먼저 준비합니다. `watch_hoops.py`가 나중에 공급사 사건과 비교합니다. 테니스는 [TrackNet 타점](TRACKNET_INPUT.md)과 [RacketVision 구간](RACKET_REVIEW.md)의 기존 카메라 분석 캐시를 읽습니다. 야구는 앱의 `league`와 `marineros` 기록 및 [2021년 투구 표](DIAMOND_MOTION.md)를 씁니다.

```sh
python validation/watch_hoops_input.py "$CHECK/basket"
mkdir "$CHECK/hoops"
for input in "$CHECK"/basket/*.json.gz
do
  key="$(basename "$input" .json.gz)"
  node validation/watch_hoops.mjs "$input" "$CHECK/hoops/$key.json"
done
python validation/watch_hoops.py "$CHECK/hoops" --ticks 15 --output "$CHECK/hoops.json"
node validation/watch_tennis.mjs "$LAB/cache" "$CHECK/tennis.json"
python validation/watch_tennis.py "$CHECK/tennis.json" --output "$CHECK/tennis-stats.json"
node validation/watch_pitches.mjs > "$CHECK/pitches.json"
python validation/watch_pitch_mix.py > "$CHECK/radar.json"
```

- 농구에서 수비 간격을 잴 수 있는 경우, 패스만 확인된 경우, 스크린과 돌파를 각각 구분합니다. 제공된 공 좌표에는 추정값이 포함됩니다.
- 테니스에서 타점과 궤적은 다른 결과입니다. 두 번 이상 맞는 타점이 있어야 연속 코스를 대조합니다. 지면에 닿은 지점이나 승패를 판정하지 않습니다.
- 야구 중계 저장 기록에는 자막과 공 관측이 함께 들어 있습니다. 실측 표의 소수점 구속을 정수 숫자로 바꾼 실험은 단위 변환과 반올림에 대한 검사입니다.

### 5. 선택지와 집계 검증

`watch_choices`는 가능한 두 선택을 따로 실행합니다. 시점은 선택지가 열린 즉시와 0.4초 뒤입니다. 실제 이용자의 반응 속도를 측정한 실험은 아닙니다. 문항이 같은지, 결과를 먼저 알려 주지 않았는지, 좌우 어느 답을 골라도 같은 관측 결과가 나왔는지 확인합니다. 판정한 수와 보류한 수, 종료 시 미결인 수를 모두 유지합니다.

```sh
python validation/watch_results.py "$CHECK" "$CHECK-summary.json"
```

집계기는 위 명령으로 생성한 기본 JSON 24개와 농구 경기별 자료 40개를 읽습니다. 선택 수 합계, 팀별 원본 좌표와 감지 결과, 해설 버전, 프레임 수, 공급사 대조표와 입력 지문을 확인합니다. `sha256`에는 기본 파일 24개가 들어갑니다. 처음 10분을 다시 확인한 경우 `recheck.json`을 더해 25개입니다. 재생 속도, CPU 부하와 라이브러리가 달라지면 관측 지연과 파일 지문도 달라집니다. 기존 보고서와 새 결과는 다른 파일로 관리하세요.
