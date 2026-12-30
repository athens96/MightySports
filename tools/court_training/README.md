# 농구와 테니스 영상 검출 모델

경기를 보거나 다시 분석할 때는 앱에 포함한 세 개의 ONNX 모델을 사용합니다. [설치 절차](../../README.md#최초-설치)로 외부 모델까지 준비할 수 있습니다. 아래 작업은 직접 학습 과정을 확인할 때만 필요합니다. 영상, 원본 주석, 학습용 조각과 중간 체크포인트는 배포 파일에 포함하지 않습니다.

| 파일 | 입력과 역할 |
| --- | --- |
| `courts/hoop-v1.onnx` | 측면 농구 영상에서 공의 중심과 크기를 찾습니다. |
| `courts/overhead-v1.onnx` | 위에서 찍은 농구 영상에서 선수와 공의 중심, 위치 보정량, 상자 크기를 찾습니다. |
| `courts/racket-v1.onnx` | 테니스 영상의 현재 장면과 직전 두 장면에서 작은 공의 움직임을 봅니다. |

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

## 내보내기 및 검사

내보내기는 학습 모델과 CPU용 ONNX 출력의 차이를 검사합니다. 원래 체크포인트에서 다시 내보낸 세 파일이 앱에 포함된 파일과 바이트 단위로 일치하는지 확인했습니다. 재학습한 모델을 평가할 때는 별도 작업 사본을 사용합니다. 실행기는 파일 해시를 검사하므로 훈련 폴더의 파일을 자동으로 선택하지 않습니다.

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
