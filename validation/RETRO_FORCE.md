# 홈 승부에서 타자와 주자를 가르는 추가 관측

> The information used here was obtained free of charge from and is copyrighted by Retrosheet.  Interested parties may contact Retrosheet at "www.retrosheet.org".

[10개 시즌](https://www.retrosheet.org/downloads/csvdownloads.html) · [이용 문구](https://www.retrosheet.org/notice.txt) · [기호 표준](https://www.retrosheet.org/eventfile.htm) · [기호 표준 사본](https://github.com/rozelie/pyretrosheet/blob/main/docs/event_file_spec.txt)

[추가 시즌 시험](RETRO_GENERAL.md)을 끝낸 뒤 발견한 예외를 해석하는 **사후 분석**이다. 주 결과를 덮어쓰지 않는다. 카메라로 주자 아웃을 판독했다는 뜻이 아니다. 실제 프로그램에서 새로 확인해야 할 단서를 좁힌다.

## 포스 아웃

- 먼저 두 경로가 모두 통과한 경기만 사용해 타석별 선택적 분해 결과를 그대로 다시 계산한다. 득점자, 타점, 타석 수를 이미 끝난 경기별 결과와 전부 비교한다.
- 같은 타석에서 득점이 난 사건에 아웃이 하나 생겼을 때, 점 표기 앞의 수비 정보에 명시적으로 포스 아웃이 있고 어느 루 출신 주자인지 단 한 명만 표시하면 그 선수만 제거한다. 이 시점에 그 루에 실제로 주자가 있어야 한다. 강제 진루를 확인하기 위해 그 앞의 베이스에도 모두 주자가 있어야 한다. 실제 득점자 열, 잔루 열, 주자의 진루를 나타내는 점 뒤 표기는 판정에 넣지 않는다.
- 이 단서가 있을 때만 해당 주자를 제외하고 기존 득점 순서를 다시 적용한다. 같은 단서를 쓰되 아웃된 사람을 특정하지 못했을 때 아예 보류하는 방법도 비교한다. 나머지 타석은 앞선 방법을 유지한다. 헷갈릴 수 있는 경우를 위해 한 명이 아웃되고 수비 아웃으로 분류된 모든 득점 타석을 보류하는 방법도 제시한다. 새로 만든 오답과 보류도 공개한다.
- 실제 주자 아웃을 봤을 때 기대할 수 있는 정보량을 보는 시험이다. [휴스턴 경기](https://www.mlb.com/astros/news/nationals-astros-first-base-walk-off-interference-call)의 오답을 안 뒤 만든 규칙이다. 동일 자료에서 바뀐 결과를 새 경기 성능으로 주장하지 않는다.

## 기타 차이의 근거

- [2016년 피츠버그](https://www.mlb.com/news/cubs-pirates-game-suspended-ends-in-tie-c204121484)는 우천 무승부다. [2025 올스타전](https://www.mlb.com/redsox/news/nl-wins-2025-mlb-all-star-game-decided-by-derby-like-swing-off)은 정규 이닝 6대6에서 홈런 대결로 내셔널리그가 승리했다. 기록표에는 두 경기 모두 승자 칸이 비어 있다. 프로그램의 동점 표시와 실제 승자의 유무를 분리한다.
- [2019년 애틀랜타](https://www.mlb.com/news/chris-archer-struggles-with-homers-vs-braves)는 비로 단축됐다. 마지막 행이 새 이닝의 무투구·무득점·무아웃 NP(플레이 없음) 하나뿐일 때만 표에 나타난 마지막 이닝과 앞 이닝까지의 점수를 모두 비교한다. [신시내티](https://www.mlb.com/gameday/brewers-vs-reds/2019/07/04/565262)는 8회 도중 타석 완료 뒤 같은 타순이 한 번 더 기록된 NP가 있어 두 경로의 수용 여부가 갈렸다.
- [2019년 에인절스](https://www.mlb.com/amp/news/rangers-use-early-homers-to-spoil-angels-opener.html) 자료는 1번부터 90번까지 두 번 등장한다. 같은 순번의 모든 열을 비교하고, 두 묶음을 따로 읽어 최종 점수·승자·이닝·투구 수·득점자 등 비교값의 일치 여부를 확인한다. 첫 묶음만 임의로 고르지 않는다. 보류 목록에 그대로 둔다.

