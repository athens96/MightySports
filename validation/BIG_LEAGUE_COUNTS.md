# 중복된 네 개의 볼과 투구 수

> The information used here was obtained free of charge from and is copyrighted by Retrosheet.  Interested parties may contact Retrosheet at "www.retrosheet.org".

AJ Piergiovanni and Michael S. Ryoo. [Fine-grained Activity Recognition in Baseball Videos](https://arxiv.org/abs/1804.03247), CVPR Workshop on Computer Vision in Sports, 2018. [원자료](https://github.com/piergiaj/mlb-youtube/tree/7187fbc1801daab9141d5b6a9ad4b679a96b15bf/data) · [기록 기호](https://www.retrosheet.org/eventfile.htm) · [이용 조건](https://www.retrosheet.org/notice.txt)

[경기 연결](BIG_LEAGUE_LINK.md) 결과를 본 뒤 추가한 원인 진단이다. 음수 시각을 보정한 20개 영상에서 같은 시각에 `ball`만 4개, 모두 구종과 구속이 없는 묶음이 13개 있었다. 투구 수와 타석의 볼 판정 수가 다를 수 있다.

* 이미 고정한 경기 후보와 투구 순서를 유지한다. 첫 비교는 바꾸지 않는다. 보정한 시각은 밀리초 단위로 반올림한다. 동시 표식 4건이 볼 단일 표기이고 모두 형식·속도가 없을 때만 한 묶음으로 잡는다. 단순히 같은 시각인 다른 표식을 하나로 합치지 않는다.
* `V`가 들어 있는 행에서 실제 투구 뒤에 기록상 볼 하나를 `V` 수만큼 더한 대조를 만든다. 이번 자료의 `V`가 모두 고의4구인지도 집계한다. 실제 투구와 섞여 있거나 다른 사유로 쓰인 경우를 따로 확인한다. `V`를 실제 투구나 자동 고의4구 영상 증거로 단정하지 않는다.
* 해당 표식과 `V`가 고정된 최적 대응에서 정확히 일치하는지 검사한다. 원래 투구, 자동 볼을 포함한 비교, 동시 표식을 보류한 원래 투구 비교를 병기한다. 실제 영상에서 보이지 않는 공을 가상으로 그리지 않는다.
* 우연한 시간 중복은 같은 원영상·같은 시계의 반열린 구간으로 측정한다. 훈련/평가 사이 겹치는 평가 구간 수와 고유 밀리초를 나눈다. 음성 예시와 짧은 표기, 연속 구간의 세부 동작 표식이 겹치는 경우를 구분한다.
