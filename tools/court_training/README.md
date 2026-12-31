# 농구와 테니스 영상 검출 모델

경기를 보거나 다시 분석할 때는 앱에 포함한 ONNX 모델을 사용합니다. [설치 절차](../../GUIDE.md#최초-설치)로 외부 모델까지 준비할 수 있습니다. 아래 작업은 직접 학습 과정을 확인할 때만 필요합니다. 영상, 원본 주석, 학습용 조각과 중간 체크포인트는 배포 파일에 포함하지 않습니다.

| 파일 | 입력과 역할 |
| --- | --- |
| `courts/hoop-v1.onnx` | 측면 농구 영상에서 공의 중심과 크기를 찾습니다. |
| `courts/overhead-v1.onnx` | 위에서 찍은 농구 영상에서 선수와 공의 중심, 위치 보정량, 상자 크기를 찾습니다. |
| `courts/racket-v1.onnx` | 테니스 영상의 현재 장면과 직전 두 장면에서 작은 공의 움직임을 봅니다. |
| `courts/action-tennis-v1.onnx` | 베이스라인 뒤에서 찍은 테니스 영상에서 누가 언제 공을 쳤는지 코트 전체의 움직임으로 봅니다. |
| `courts/action-basketball-v1.onnx` | 코트 전체가 보이는 측면 농구 영상에서 공 주변을 잘라, 공이 손을 떠나는 순간을 봅니다. |

## 준비

Python 3.12.16, NumPy 2.5.5, OpenCV 4.14.0.94, PyTorch 2.9.1, ONNX 1.19.1, ONNX Runtime 1.32.0, DuckDB 1.5.6, SciPy 1.18.1을 사용했습니다. 학습에는 Apple MPS를 사용했고, 해당 장치가 없으면 CPU를 사용합니다. 장치와 라이브러리에 따라 재학습 수치는 달라질 수 있습니다. 별도의 학습 환경에서 저장소 루트를 시작점으로 삼습니다.

```sh
export SV="$PWD"
export PYTHONPATH="$SV${PYTHONPATH:+:$PYTHONPATH}"
export TRAIN="$SV/tools/court_training"
export RAW="$HOME/sports-data"
mkdir -p "$HOME/sports-training"
cd "$HOME/sports-training"
```

다음 경로에 이미 준비한 자료를 둡니다. 명령은 로컬 파일만 읽습니다. 매번 빈 출력 경로를 사용하세요. 기존 자료를 새 자료에 섞지 않도록 일부 단계는 파일이 존재하면 중지합니다.

## 농구

- Anonymous의 [TeamTrack](https://zenodo.org/records/8303931) 농구 영상을 사용했습니다. 원본에는 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)이 적용됩니다. [정리된 자료](https://huggingface.co/datasets/trackbench/teamtrack/tree/284b3fc7318da887b4eefbeb935c23f2605c4008)에서 `splits.parquet`, `videos/index.parquet`, `annotations/boxes.parquet`와 `videos/구간명.mp4`를 상대 경로 그대로 `$RAW/teambench` 아래에 둡니다. `basket_data.py`의 `CLIPS`에 있는 측면 11개와 상공 15개가 필요합니다. 공식 학습 구간에 속하는지 확인하고 색인 및 영상 해시를 검증합니다. 동영상을 따로 모아 두었다면 `--media`로 영상 폴더를 지정합니다.
- Gabriele Giudici의 [E-BARD](https://huggingface.co/datasets/GabrieleGiudici/E-BARD-detection/tree/00563215490c9a9642797b1495ea178535b3f59c)에서 `all.zip`을 `$RAW/ebi/all.zip`으로 둡니다. [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 자료 중 COCO 학습 이미지와 주석을 사용해 측면 카메라용 데이터를 보강했습니다.

```sh
CAT="$RAW/teambench"
EBARD="$RAW/ebi/all.zip"
python "$TRAIN/basket_data.py" side "$CAT" side-patches --ebard "$EBARD"
python "$TRAIN/basket_train.py" fit side side-patches first
python "$TRAIN/basket_train.py" export side first/epoch-29.pt warm.onnx
python "$TRAIN/basket_mine.py" warm.onnx "$CAT" extra --ebard "$EBARD"
python "$TRAIN/basket_train.py" fit side side-patches final --hard extra --resume first/epoch-29.pt
python "$TRAIN/basket_train.py" export side final/epoch-20.pt hoop-v1.onnx

python "$TRAIN/basket_data.py" top "$CAT" top-patches
python "$TRAIN/basket_train.py" fit top top-patches above
python "$TRAIN/basket_train.py" export top above/epoch-25.pt overhead-v1.onnx
```

코트에서 224픽셀 정사각형을 추출했습니다. 측면 학습 조각은 18,311개, 처음에 공으로 오인한 배경을 모은 추가 조각은 8,148개, 상공 조각은 27,024개입니다. 원자료에서 다시 생성해 픽셀과 주석을 비교했습니다. 측면은 29회 학습 뒤 추가 예시를 넣어 20회 더 학습했습니다. 회당 380단계로 묶음 크기는 56입니다. 상공은 25회, 회당 235단계, 묶음 크기는 36입니다.

## 테니스

[linfeng302/RacketVision](https://huggingface.co/datasets/linfeng302/RacketVision/tree/85157ca21faa2abca96d837dd2b963738029bcc8)의 테니스 자료를 사용했습니다. `tennis/info`의 `train.json`, `val.json`, `test.json`은 `$RAW/racket-splits` 폴더에 둡니다. `tennis/videos/match1_000.mp4`와 `tennis/all/match1/csv/000_ball.csv`는 각각 `$RAW/rack/0001.mp4`와 `$RAW/rack/0001.csv`처럼 번호를 네 자리로 맞춥니다.

`racket_data.py`의 `partitions`가 000번 클립을 고르고 기존 개발 자료와 중복본을 제외한 뒤 경기 번호의 교집합을 검사합니다. 학습 349개, 검증 29개, 시험 22개입니다. 학습 영상에서 추출한 160픽셀 조각 33,731개에 12회차 모델의 오검출 예시 24,430개를 더해 26회차 모델부터 이어 학습합니다.

```sh
python "$TRAIN/racket_data.py" "$RAW" rvset
python "$TRAIN/racket_train.py" fit rvset stage1
python "$TRAIN/racket_train.py" export stage1/epoch-12.pt early.onnx
python "$TRAIN/racket_mine.py" "$RAW" early.onnx rvhard
python "$TRAIN/racket_train.py" fit rvset stage2 --epochs 21 --resume stage1/epoch-26.pt --hard rvhard
python "$TRAIN/racket_train.py" export stage2/epoch-21.pt racket-v1.onnx
```

## 동작: 언제 치고 언제 놓았는가

`action_data.py`가 영상을 초당 12.5~15장의 256 × 144 흑백 장면으로 줄이고 동작 시각을 옆에 저장합니다. `action_train.py`는 이웃한 흑백 세 장을 숫자 96개로 바꾸고, 그 열다섯 묶음(과거 열, 현재 하나, 미래 넷)으로 현재 시점의 점수를 냅니다. ImageNet으로 미리 학습한 `mobilenetv4_conv_small_050`(timm)에서 시작합니다.

| 자료 | 쓴 곳 | 이용 조건 |
| --- | --- | --- |
| [OpenSportsLab 테니스 동작](https://huggingface.co/datasets/OpenSportsLab/soccernetpro-localization-tennis/tree/98b9eb70b0dfc60c7ae342309b466ba05d68765d) 1,368개 랠리, 19경기 | 테니스·공용 학습 | 배포 페이지에 AGPL-3.0으로 표시. 원본 중계의 권리는 별개입니다. |
| [TeamTrack](https://zenodo.org/records/8303931) 농구 측면 35개 구간 | 농구·공용 학습 | CC BY 4.0 |
| [SoccerNet GSR 2025](https://huggingface.co/datasets/SoccerNet/SN-GSR-2025/tree/ce84ee7d9acb2f9fe999ceed2b38e303ffa5efb9) 학습 26개 구간 | 축구·공용 학습 | 배포 페이지의 GPL-3.0 표시. 원본 중계의 권리는 별개입니다. |
| [TrackNet](https://arxiv.org/abs/1907.03698) 중계 10개 | 비교에만 사용 | 이용 조건이 분명하지 않아 학습에서 뺐습니다. |

테니스는 사람이 동작 시각을 표시한 자료입니다. 축구와 농구 자료에는 공과 선수의 상자만 있어, 공이 한 선수를 떠나 다른 선수에게 간 순간을 상자에서 계산했습니다. 축구는 발 옆에서 공의 속도가 바뀐 때, 농구는 손에서 마지막으로 머문 때입니다. 사람이 패스라고 표시한 정답이 아닙니다.

자료는 `$RAW/moments` 아래에 `tennis/train.json`과 `tennis/clips/train/*.mp4`, `team/`(TeamTrack), `gsr/train/SNGS-*`(SoccerNet GSR)로 둡니다. 출력 폴더는 비어 있어야 합니다.

```sh
M="$RAW/moments"
python "$TRAIN/action_data.py" tennis "$M/tennis" train tennis-moments
python "$TRAIN/action_data.py" basket "$M/team" train basket-moments
python "$TRAIN/action_data.py" soccer "$M/gsr" train soccer-moments

# 테니스 전용
python "$TRAIN/action_train.py" fit tennis-moments --output first.pt --steps 5000
python "$TRAIN/action_train.py" fit tennis-moments --output tennis.pt --resume first.pt --shade --steps 1500 --rate 4e-4 --seed 11
python "$TRAIN/action_train.py" export tennis.pt action-tennis-v1.onnx

# 종목을 가리지 않는 하나의 모델
python "$TRAIN/action_train.py" fit tennis-moments basket-moments soccer-moments --output common.pt --single --shade --resume tennis.pt --steps 1800

# 농구 전용: 공용 모델에서 이어, 공 주변만 잘라 앱의 분석 속도로 학습
python "$TRAIN/action_data.py" basket "$M/team" train basket-follow --follow 6
python "$TRAIN/action_train.py" fit basket-follow --output basket.pt --single --shade --resume common.pt --steps 3200 --rate 4e-4
python "$TRAIN/action_train.py" export basket.pt action-basketball-v1.onnx
```

앱에 넣은 테니스 파일은 첫 5,000단계 중 앞의 2,000단계를 정규화 범위가 다른 초기 코드로 학습했습니다. 농구 파일은 앞의 1,200단계에 공 주변을 다른 방식으로 자른 화면을 썼습니다. 따라서 위 명령을 처음부터 실행해도 바이트까지 같은 파일이 나오지는 않습니다. `--shade`는 경기장 그늘, 노출과 방송 자막을 임의로 얹습니다. 코트 절반에 그늘이 진 경기에서 모델이 아무 동작에도 반응하지 않는 것을 보고 추가했습니다.

새 모델은 같은 영상에서 기존 방식과 나란히 비교합니다. `replay`는 선수·공·코트 검출을 한 번만 하고 후보 모델을 옆에서 함께 돌립니다. `score`가 앱의 실제 기록 코드로 타구를 만들어 정답과 일대일로 맞춥니다.

```sh
python "$TRAIN/action_check.py" replay "$RAW/tracknet" compared --model own=action-tennis-v1.onnx --model common=common.onnx
python "$TRAIN/action_check.py" score "$RAW/tracknet" compared --levels common=0.2:0.6
python "$TRAIN/action_check.py" replay "$M/team" passes --sport basketball --fps 10 --model own=action-basketball-v1.onnx --model common=common.onnx
python "$TRAIN/action_check.py" score "$M/team" passes --sport basketball --levels common=0.05:0.55
```

`replay`를 나눠 돌릴 때는 같은 출력 폴더와 같은 설정에 `--part 0/2`와 `--part 1/2`를 각각 붙입니다. 전체 명령을 다시 실행하면 검증을 통과한 구간은 건너뜁니다. `manifest.json`은 원본과 정답, 분석 속도, 기준점, 후보 모델의 파일 내용과 검출 환경을 기록합니다. 구성이 달라지거나 이전 형식의 파일이 있으면 새 출력 폴더를 사용하세요.

`score`는 원본 전체와 구간별 기록을 대조합니다. 누락·손상·설정 혼용·표본 수 불일치가 있으면 채점을 중단하고 기존 결과를 보존합니다. 장면이 정상적으로 기록됐고 표시한 동작만 0건이면 놓친 동작도 집계합니다. `--levels`에는 재생한 후보 이름과 0~1 사이의 두 기준값을 지정합니다.

테니스는 서브와 타구 시각, 농구는 패스·소유권 전환·슛에서 공이 손을 떠난 시각을 비교합니다. 앱이 보류하거나 기각한 동작과 정확한 출발 시각이 없는 공백 승인은 제외합니다. 같은 장면에서 같은 선수가 같은 시각에 놓은 공은 한 번만 셉니다. 농구의 동작 종류나 선수를 구분하는 정확도는 별도로 평가해야 합니다.

채점이 끝나면 결과는 출력 폴더의 `score.txt`에 저장됩니다. 배포판의 `courts/action-choice.json`은 자동으로 변경되지 않습니다. `courts/choice.py`는 같은 정답에서 잘못 표시한 수와 놓친 수가 **모두** 줄어든 모델만 고릅니다. 하나라도 늘거나 그대로면 그 종목은 원래 방식을 씁니다. 모델 파일도 선택된 것만 앱에 넣습니다.

농구 기준값은 TeamTrack의 `val` 8개 구간에서 고르고, 점수에는 따로 둔 `test` 7개 구간만 적었습니다. 테니스 기준값은 홀수 번호 경기에서 골랐으므로 짝수 번호 경기의 점수를 따로 확인합니다.

축구 전용 모델도 공용 모델에서 이어 1,200단계를 학습했습니다. 공을 따라 가로·세로 1/3로 자른 화면을 썼습니다. 놓친 패스는 줄었지만 잘못 표시한 패스가 크게 늘어 앱과 저장소에 넣지 않았습니다. [비교 결과](../../VALIDATION.md#종목별-동작-모델-비교)

## 내보내기 및 검사

내보내기는 학습 모델과 CPU용 ONNX 출력의 차이를 검사합니다. 원래 체크포인트에서 다시 내보낸 공·선수 검출 모델 세 개가 앱에 포함된 파일과 바이트 단위로 일치하는지 확인했습니다. 재학습한 모델을 평가할 때는 별도 작업 사본을 사용합니다. 실행기는 파일 해시를 검사하므로 훈련 폴더의 파일을 자동으로 선택하지 않습니다.

```sh
python - <<'PY'
from hashlib import sha256
from pathlib import Path
import os
for name in ("hoop-v1.onnx", "overhead-v1.onnx", "racket-v1.onnx"):
    for p in (Path(name), Path(os.environ["SV"]) / "courts" / name):
        print(sha256(p.read_bytes()).hexdigest(), p)
PY
python "$TRAIN/racket_check.py" "$RAW" val-file --split val --via file
python "$TRAIN/racket_check.py" "$RAW" test-file --split test --via file
python "$TRAIN/racket_check.py" "$RAW" test-jpeg --split test --via jpeg
node "$SV/tools/check-motion.mjs"
```

`racket_check.py`는 앱에 설치한 모델로 평가합니다. 동영상 경로와 1920×1080 JPEG 품질 91로 압축한 입력을 같은 원본 시각으로 비교합니다. 브라우저의 화면 선택, 디코딩과 전송 지연은 이 실험에서 측정하지 않습니다. 영상마다 결과 JSON을 기록하고 전체 합계를 `summary.json`으로 남깁니다.

`check-motion.mjs`는 저장된 경기 기록을 초당 60번 재생해 표시가 끊긴 횟수를 셉니다. 명령 뒤에 농구나 테니스 분석 JSON 경로를 하나 이상 주면 직접 분석한 자료도 검사할 수 있습니다. [판독과 표시 평가의 차이](../../VALIDATION.md#영상-검출과-이동-보정)를 함께 확인하세요.
