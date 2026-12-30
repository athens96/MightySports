# 테니스 득점과 방향을 서로 다른 기록에서 검증하는 방법

## 질문과 출처

호주오픈 2020·2021, 롤랑가로스 2019~2021의 남녀 단식 본선이 대상이다. 다음의 자료를 세트별로 연결할 수 있는지 확인한다. 모두 비상업 연구에만 사용한다.

* [CourtVision 정리본](https://github.com/seracio/hawkeye/tree/981c81204ffe846d1cfdedca1b61eb616511bfd4)에는 서브 시도별 기록과 순간별 공의 3차원 좌표가 있다. 805경기 1,610개 파일을 모두 점검한다. 별도의 재배포 허락이 명시되어 있지 않다. 파일과 개별 궤적을 포함하지 않는다. 본선 단식 792경기와 복식 9경기·예선 4경기의 수를 나눈다.
* [Jeff Sackmann의 대회·포인트 기록 보관본](https://huggingface.co/datasets/Aneeshers/tennis-sackmann-archive)에서 같은 다섯 대회의 [남자](https://github.com/JeffSackmann/tennis_atp) 및 [여자](https://github.com/JeffSackmann/tennis_wta) 결과, [그랜드슬램 포인트](https://github.com/JeffSackmann/tennis_slam_pointbypoint)를 쓴다. 원본 링크가 열리지 않을 수 있어 미러의 커밋을 고정했다. 주최 측의 MatchBeats 자료와 CourtVision은 상위 기록을 공유할 수 있다. 서로 독립적으로 사람이 본 증거로 해석할 수 없다.
* [Tennis Abstract Match Charting Project](https://github.com/JeffSackmann/tennis_MatchChartingProject/tree/4d704ceefc1348940b5daaab15d8c424ee21d984)는 [기여자가 관찰한 타구](https://www.tennisabstract.com/blog/2015/09/23/the-match-charting-project-quick-start-guide/)를 담는다. 점수 열은 타구 기입에 따라 자동 생성된다. 기여자 간 방향 합의율이나 표기 오류율은 알 수 없다.
* Jeff Sackmann 및 [The Tennis Abstract Match Charting Project 기여자](https://www.tennisabstract.com/charting/meta.html#contributors)의 자료와 그 자료에서 산출한 비교표에는 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)을 적용한다. 변경 내용은 대회 선별, 정렬·정규화, 경기별 대조와 통계 집계다. 원자료는 배포하지 않는다.

## 이름으로만 연결

조인 키는 연도·대회·단식 성별과 두 선수다. 순서가 다를 수 있어 각 명단에서 일치 방향을 기록한다. 악센트·띄어쓰기·문장 부호를 제거하고 이름 첫 글자와 성의 끝을 맞춘다. 복합 성, 이니셜과 표기 변경은 정해 둔 소수의 대응만 허용한다. 복수 후보는 허용하지 않는다. 결과, 승자, 세트 스코어, 타구 방향, 서비스 순서를 이름 연결에 쓰지 않는다. 대회 포인트 표의 라운드도 별도 대조한다.

* [Ramos-Viñolas](https://www.atptour.com/en/news/albert-ramos-vinolas-feature-march-2020)와 Ramos, [Riske-Amritraj](https://www.wtatennis.com/players/312850/name)와 Riske, [Saville](https://www.wtatennis.com/players/315997/-daria-gavrilova-)와 Gavrilova, Baindl과 Kozlova, [Hruncakova](https://www.wtatennis.com/videos/3538591/s-hertogenbosch-hruncakova-saves-nine-set-points-upsets-andreescu)와 Kuzmova, [Hunter](https://www.wtatennis.com/players/317810/-storm-sanders-)와 Sanders, [Camila Osorio](https://www.wtatennis.com/players/325898/maria-camila-osorio-serrano)와 Mc Osorio Serrano가 해당한다. 이 대응표가 다른 대회에도 유일하다고 가정하지 않는다.

## 포인트에서 경기로

1. CourtVision은 경기 내 세트·게임·포인트·시도 번호로 정렬되어 있는지 확인한다. 잘못된 번호와 첫 서브 실패만 있는 경우는 따로 세고 득점하지 않는다. 첫 서브 실패에도 해당 포인트 승자가 들어 있을 수 있다. 유효한 첫 시도 또는 두 번째 시도 한 행만 남긴다. 첫 시도 기록 없이 들어 있는 두 번째 시도를 첫 시도로 바꾸지 않는다.
2. 별도 대회 포인트는 경기 내 전체 순번으로 읽는다. Match Charting은 파일 내 같은 경기 행이 떨어져 있을 수 있어 전체에서 모은 뒤 순번으로 정렬한다. 두 소스 모두 중복과 결번, 선수 번호를 검사한다.
3. 첫 서버, 두 선수의 득점 순서, 대회 규정만으로 0에서 다시 시작한다. 저장된 게임·세트 수로 경기를 고치지 않는다. [테니스 규칙](https://www.itftennis.com/media/7221/2026-rules-of-tennis-english.pdf)에서 어드밴티지, 서브 교대, 타이브레이크 서브 순서를 적용한다. 단식 남자 3세트 선승, 여자 2세트 선승이다. 일반 세트는 6대6에서 7점 타이브레이크다. 최종 세트는 [호주오픈](https://ausopen.com/articles/news/final-set-tiebreaks-australian-open-2019)이 6대6에서 10점 타이브레이크, [롤랑가로스](https://ausopen.com/articles/news/grand-slams-jointly-adopt-10-point-final-set-tiebreak)는 당시 두 게임 차가 필요했다. 모두 두 점 차를 확인한다.
4. 포인트 순서, 서버, 세트·게임 경계가 어긋나면 엄격한 경기 대조에서 보류한다. 끝난 경기는 투어 기록의 승자, 매 세트 게임 수, 괄호 안 타이브레이크 패자의 점수까지 따로 비교한다. 기권·경기 전 불참은 일반 종료 결과의 분모에 두지 않는다. 참고로 순서만으로 재생한 결과도 분리한다. 빈 행이 있는 경기, 누락한 포인트, 보류한 경기를 공개한다.
5. 서비스 총 포인트, 첫 서브 인, 1·2서브 득점, 에이스, 더블폴트, 서비스 게임, 브레이크 기회·방어를 선수별로 다시 계산한다. 타이브레이크를 서비스 게임 및 브레이크 기회로 세지 않는다. 투어 양쪽에 있는 값만 비교한다. 기록 자체가 빠져 있으면 0으로 채우지 않는다.
6. 한 경기 안에서는 세트 번호·세트 내 게임 번호·게임 내 포인트 번호의 조합으로만 상대 기록과 맞춘다. 연결 후 서버와 승자, 첫 시도인지 여부를 각각 비교한다. 완전 일치율과 개별 포인트 일치를 분리한다. 같은 경기의 여러 자료를 별개의 경기 수로 더하지 않는다.

이 재생기는 검증 도구다. 영상에서 점수를 스스로 읽었다는 결과로 쓰지 않는다. 공·선수의 타이밍은 동기화된 프레임 벤치마크에서 다룬다.

