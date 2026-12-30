# 같은 경기의 두 투구 기록

> The information used here was obtained free of charge from and is copyrighted by Retrosheet.  Interested parties may contact Retrosheet at "www.retrosheet.org".

[PitcherMotion](https://github.com/PitchingBot/PitcherMotion/tree/d6c584a7b6d900f8f33ba80c6f3bd92b0ef65bb6) 동봉 Statcast 기록과 [Retrosheet 2021 자료](https://www.retrosheet.org/downloads/csvdownloads.html)를 연결한다. 표시된 시각이 없는 자료이며 실시간 위치나 투구시각을 검증하지 않는다. MLB의 같은 원시 경기 자료를 썼을 수 있다.

## 연결 순서

1. 탬파베이 홈 경기, 상대 팀, 현지 날짜로 붙인다. [7월 7일 더블헤더](https://www.mlb.com/press-release/press-release-rays-vs-indians-series-update)는 [첫 경기 기사](https://www.mlb.com/rays/news/rays-walk-off-against-indians-in-opener), [두 번째 경기 결과](https://www.mlb.com/royals/gameday/indians-vs-rays/2021/07/07/633360/final/wrap), [시리즈 요약](https://www.mlb.com/rays/news/tampa-bay-rays-stat-of-the-day-july-2021)으로 경기 ID 633339를 1차전, 633360을 2차전으로 구분한다. 두 경기의 결과를 날짜 대조와 독립적인 검증처럼 보이지 않도록 구분한다.
2. 이닝·초말별로 분리하고, 한쪽은 타석과 그 안의 투구 번호, 다른 쪽은 [누적 기호 열](RETRO_INPUT.md)에서 나온 실제 투구 순서대로 정렬한다. 같은 초말 안에 투구 수가 완전히 같을 때만 인덱스로 짝을 맺는다. 한 투구라도 개수가 다르면 해당 반이닝의 두 자료를 전부 유보한다. 볼·스트라이크·득점·아웃·루상 주자·투구 손·결과로 짝을 새로 정하지 않는다. 의도적으로 한 칸 순환시킨 음성 대조도 보여 준다. 한 구밖에 없는 반이닝은 이 대조에서 제외한다.
3. 같은 투구 직전 볼·스트라이크·아웃·점수, 1·2·3루 점유와 투구 손·타석 방향, [투구 기호](https://www.retrosheet.org/eventfile.htm)의 일치도를 별개로 확인한다. 몸에 맞는 공, 파울팁, 타구와 볼을 구분하고 블로킹된 볼과 헛스윙은 각각 같은 사건으로 본다. 좌우가 불명이면 해당 열은 보류한다. 카운트부터 점유까지 전부 맞은 비율과 주자 있는 경우도 별도로 본다.
4. 마지막 투구 후 점수와 [경기 요약](https://www.retrosheet.org/downloads/csvdownloads.html)을 대조한다. 같은 홈·원정 순서에서 비교하며, 마지막 투구 이후 가상의 투구를 추가하지 않는다. 전 경기 중 2경기에는 점수 이외 공식 기사도 연결 근거로 사용했음을 적는다. 한 경기 안의 투구와 같은 반이닝을 통계적으로 독립적인 경기처럼 다루지 않는다.
