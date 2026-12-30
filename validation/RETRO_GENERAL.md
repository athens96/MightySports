# 다른 8시즌에 그대로 적용하는 득점자 시험

> The information used here was obtained free of charge from and is copyrighted by Retrosheet.  Interested parties may contact Retrosheet at "www.retrosheet.org".

[실제 MLB 기록](https://www.retrosheet.org/downloads/csvdownloads.html) · [이용 문구](https://www.retrosheet.org/notice.txt) · [두 시즌의 입력](RETRO_INPUT.md) · [원래 검산](RETRO_PLAY.md) · [득점 귀속 규칙](RETRO_CREDIT.md)

설계에 본 2017년과 2021년을 제외하고 2016–2025년 모든 다른 시즌을 추가한다. 새 8개 시즌의 **분석 결과를 확인하기 전** 정한 기준이다. MLB의 같은 자료원과 규칙으로 묶인 집단이며 다른 리그, 자동 추적 영상으로의 전이를 보증하지 않는다. 시즌 길이, 자동 고의4구, 승부치기와 투구 제한 시간에 따른 차이도 남긴다.

- 실험 규칙은 두 시즌에 사용한 `retro_source`, `retro_ledger`, `retro_game`, `retro_archive`, `retro_credit` 파일과 실제 앱 그대로 유지한다. 최초 계산한 두 시즌 시험의 파일 해시와 비교한다. 추가 자료를 읽는 부분과 집계만 별도 구현한다. 읽지 못한 기호 또는 누락이 있으면 해당 경기는 보류 목록에 공시한다. 보류한 경기를 성공률의 전체 경기 수에서 제거하지 않는다.
- 타자·투수·팀·득점·승자·공격 이닝 순서 대조를 다시 수행한다. 실제 앱의 타석 단위와 사건 단위가 동시에 통과한 모든 경기에서 계측한다. 비교 단위는 **득점이 난 타석 또는 미완료 타석 한 건**이다. 여러 명이 득점하면 전원 ID가 일치해야 한다. 주 검사는 `turn`과 `partial`의 득점자 오답, 맞은 건수와 보류 건수다. 경기가 끝날 때 확인 가능한 별도 잔루 ID 없이 확인 가능한 방법이다. 타점은 별도로 계산한다.
- 보조 검사는 각 사건으로 분해하고 타석으로 다시 합치는 `joined`와 추가 관측이 필요한 `left`다. 각 시즌에 대해 득점자와 타점 오답의 증감, 보류량과 순효과를 같이 표시한다. 득점이 없는 경기, 타자·투수가 0으로 기록된 경우도 누락시키지 않는다. 틀렸던 결과를 보고 보정하지 않으며 새 규칙을 도입하면 별도 실험으로만 다룬다.
