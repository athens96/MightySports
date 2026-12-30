# 야구공 모델 학습

`broadcast/engine/ball.onnx`를 만든 스크립트다. 작업 폴더는 `/tmp/proto/ball`로 고정되어 있고 PyTorch가 있는 별도 파이썬 환경에서 실행한다.

1. `extract.py lmbp`, `extract.py marineros`: 중계 원본(`data/broadcast/*.webm`)에서 프레임을 꺼낸다. 학습 위치는 `out/broadcast/lmbp-auto.json`의 공 궤적이고, `marineros`는 사람이 표시한 시험 위치만 쓴다.
2. `crops.py`: 학습용 조각을 만든다(약 14GB).
3. `train.py 4000` 다음에 `net.pt`를 `net4k.pt`로 복사하고 `train_streaks.py 5000`을 실행한다. 두 번째 단계는 길게 번진 빠른 공을 더한다.
4. `eval.py net2.pt`: 학습에 쓰지 않은 영상으로 채점한다.
5. `export.py net2.pt ball.onnx`: 브라우저와 Node에서 쓸 파일로 바꾼다.

`eval.py`의 `pitching` 영상은 두 번째 학습 단계를 정할 때 참고했으므로 독립된 시험이 아니다.
