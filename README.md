# Mighty Sports

축구·야구·농구·테니스 중계를 보면서 선수와 공의 움직임을 전술판에서 확인하고, 해설자가 언급한 장면으로 돌아가 볼 수 있는 로컬 웹 앱입니다.

- **관전** · 녹화 영상이나 직접 연결한 중계 창을 분석합니다. 전체창에서는 영상 위에 미니 경기장과 전술 해설, 중계 자막을 표시합니다.
- **분석** · 2D, 3D, 근접 시점을 바꾸며 움직임을 봅니다. 전술 계획판에서 목표 위치와 실제 움직임을 비교합니다.
- **복기** · 특정 시점까지 수집한 정보를 재생합니다. 경기 기록과 자막은 JSON으로 보관하고 자막만 WebVTT로 내보낼 수도 있습니다.

## 시작하기

Python 3.12를 사용할 수 있는 [uv](https://docs.astral.sh/uv/), Node.js 22 이상과 npm, FFmpeg와 ffprobe를 준비하세요.

```sh
git clone https://github.com/athens96/MightySports.git
cd MightySports
python3 start.py --setup
```

첫 실행에 의존성과 분석 모델을 설치하고 서버를 시작합니다. 다운로드가 끝나면 [Mighty Sports](http://127.0.0.1:8790/)를 여세요. 이후에는 저장소 루트에서 `python3 start.py`만 실행하면 됩니다. 설치 상태는 `python3 start.py --check`로 확인할 수 있습니다.

기본 포트를 사용 중이면 `python3 start.py --port 8792`로 실행하고 아래 주소의 포트도 변경하세요. 브라우저 보관함은 프로필과 포트에 따라 달라집니다.

## 첫 경기 보기

**저장소에는 예시 영상이 없습니다.** 서버를 실행하고 아래 장면을 열면 저장된 경기 기록을 바탕으로 선수와 공의 이동을 복기할 수 있습니다. 원본 화면과 음성도 보고 싶다면 직접 녹화 파일을 선택하거나 중계 창을 연결하세요.

홈에서 **축구 · 원투패스**, **야구 · 타격 후 1루 출발**, **농구 · 픽앤롤**, **테니스 · 직선 타구 뒤 복귀** 중 하나를 누르면 핵심 움직임 직전부터 전체창으로 관전합니다. 내 경기는 종목 카드에서 **중계 창 연결** 또는 **녹화 영상 열기**를 누르세요. 중계는 준비 화면에서 **중계 창 연결**을 누르고 브라우저에서 OTT나 YouTube가 재생 중인 탭 또는 창을 선택하세요. 미리보기를 확인한 뒤 **관전 시작**을 누릅니다. 전술판에서 하나씩 짚어 보려면 아래 장면을 여세요.

| 종목 | 장면 | 확인할 내용 |
| --- | --- | --- |
| [축구](soccer-vision/README.md) | [원투패스](http://127.0.0.1:8790/#soccer/demo?t=19.8&compare=1&team=A) | [전술 비교](soccer-vision/TACTICS.md)에서 패스 후 선수의 이동을 살펴봅니다. |
| [야구](baseball-vision/broadcast/README.md) | [타격 후 1루 출발](http://127.0.0.1:8790/#baseball/practice?t=6.2&tab=edit) | 스윙과 주루 시작 시점을 비교합니다. 실습용 선수명과 점수는 가상입니다. |
| [농구](COURTS.md) | [골밑 공격](http://127.0.0.1:8790/#basketball/video?t=15.6&tab=edit&team=B) | 다섯 선수의 목표 지점을 놓고 실제 위치와 비교합니다. |
| [테니스](COURTS.md) | [복식 랠리](http://127.0.0.1:8790/#tennis/video?t=11.3&tab=edit&team=A) | 타구 후 두 선수의 간격과 복귀 위치를 확인합니다. |

## 영상과 음성을 함께 분석하기

1. **중계 음성 자막**은 기본으로 꺼져 있습니다. 연결 전에 한국어 또는 영어를 고르고 브라우저에서 중계 탭과 **탭 오디오 공유**를 선택합니다. 녹화는 해설이 담긴 파일을 열고 언어를 고릅니다.
2. **관전 시작**을 누릅니다. 선수와 공의 움직임을 분석하는 동안 [TinyASR](https://github.com/dkaraush/tinyasr)이 해설을 원문으로 받아씁니다. 마이크는 사용하지 않습니다.
3. **자막 찾기**로 관심 있는 선수를 찾습니다. 같은 장면에서 해설과 일치하는 동작이 관측되면 **영상 근거 보기**로 해당 시점에 돌아갑니다.
4. 중계는 **연결됨 → 연결 종료**로 마칩니다. 영상과 음성 처리가 끝나면 **기록 보관** 또는 **결과 저장**으로 기록과 확정 자막을 남깁니다. 연결한 중계의 원본 영상과 소리는 저장하지 않습니다.

음성 분석에는 해설이 들리는 파일이나 탭이 필요합니다. 이 기기에 이미 프리킥 예시 원본(`soccer-vision/web/kick.mp4`)이 있고 macOS의 Yuna 음성을 사용할 수 있다면 `python3 tools/voice_example.py`를 실행한 뒤 [한국어 자막 실습](http://127.0.0.1:8790/#soccer/voice)을 열 수 있습니다. 합성 해설을 추가한 파일은 `reports/`에 생성됩니다.

## 검증과 사용 범위

가려진 공과 화면 밖 선수, 빠른 카메라 전환, 관중 소리 때문에 누락이나 오인식이 생길 수 있습니다. 전술 해설과 슈팅 등은 검토할 후보입니다. 음성만으로 점수나 판정을 확정하지 않습니다. 브라우저가 화면이나 소리 공유를 제한하는 영상에서는 해당 입력을 사용할 수 없습니다.

설치 후 네 종목의 사용 예를 확인하거나 테스트를 실행할 수 있습니다. `npm test`에는 Node.js 22.12 이상이 필요합니다.

```sh
python3 analyze.py soccer --example --portable
python3 analyze.py baseball --example
python3 analyze.py basketball --example
python3 analyze.py tennis --example --doubles
npm test
npm --prefix soccer-vision test
npm --prefix baseball-vision/broadcast test
soccer-vision/.venv/bin/python -m pytest -q tests
(cd soccer-vision && .venv/bin/python -m pytest -q tests)
```

축구·야구의 `--example`은 해당 예시 영상이 기기에 없을 때 저장된 경기 기록으로 리포트를 만듭니다. 농구·테니스의 `--example`은 가상 좌표 훈련입니다. 새 영상을 분석할 때는 `--example` 자리에 영상 경로를 넣으세요.

```sh
python3 analyze.py soccer "/경로/경기.mp4" --portable
node tools/review.mjs --examples -o reports/MatchReview.html
```

원본이 없는 환경에서 `npm test`는 임시 폴더에서 생성한 무음 패턴으로 파일 처리와 재생 동작을 검사합니다. 실제 경기 영상이 필요한 인식 검사는 해당 파일이 있을 때만 실행됩니다. 생성한 테스트 영상은 앱에서 경기 예시로 사용하지 않습니다.

## 문서와 출처

- [전체 사용 안내](GUIDE.md) · [관전 해설과 미니 경기장 설정](WATCH.md) · [축구 전술판](soccer-vision/PROGRESSION.md)
- [검증 결과와 한계](VALIDATION.md) · [실경기 검증 방법](validation/README.md) · [관전 해설 검증](WATCH_RESULTS.md)
- [축구 영상 출처](soccer-vision/README.md) · [야구 영상 출처](baseball-vision/docs/broadcast/vision-validation.md#실행과-출처) · [농구와 테니스 영상 출처](COURTS.md) · [야구 모듈의 라이선스](baseball-vision/broadcast/licenses)

영상 분석에 사용한 자료와 모델의 출처 및 이용 조건은 각 문서에서 확인할 수 있습니다. 예시 동영상, 개인 녹화본, 로컬 보관함, 생성된 리포트와 별도로 내려받는 모델은 저장소에 포함하지 않습니다. 관전 모음이나 실경기 검증 문서에서 연결한 `reports/` 파일은 로컬에서 따로 생성하는 결과물입니다.

## 라이선스

이 저장소의 코드는 [GNU AGPL-3.0](LICENSE)으로 공개합니다. 수정한 버전을 배포하거나 네트워크 서비스로 제공하려면 그 소스 코드도 같은 라이선스로 공개해야 합니다.

외부 라이브러리, 따로 내려받는 모델, 예시와 검증 자료에는 각 배포자가 정한 조건이 적용됩니다. 함께 넣은 농구·테니스 모델을 재배포하기 전에는 [학습 자료의 이용 조건](tools/court_training/README.md)도 확인하세요.
