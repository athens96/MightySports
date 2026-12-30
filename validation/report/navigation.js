const fileNames={
 'pressure-scope.csv':'압박 이후 · 패스 포함·보류와 방향 확인',
 'pressure-games.csv':'압박 이후 · 경기별 압박과 지원 대조',
 'pressure-effects.csv':'압박 이후 · 대회와 조건을 맞춘 차이',
 'pressure-clock.csv':'압박 이후 · 중복 사건과 시간 역전',
 'pressure-zones.csv':'압박 이후 · 18개 구역별 대응과 시각',
 'pressure-timing.csv':'압박 이후 · 협력 압박과 지원 조합별 후속 사건 시각',
 'clasico-halves.csv':'엘클라시코 · 원자료 시각과 대조 경기',
 'clasico-control.csv':'엘클라시코 · 주기와 수신 기록 대조',
 'clasico-bands.csv':'엘클라시코 · 5분별 원래 시각',
 'clasico-plans.csv':'엘클라시코 · 비패스 사건으로 계산한 시계',
 'clasico-votes.csv':'엘클라시코 · 15초 구간별 연결',
 'clasico-passes.csv':'엘클라시코 · 시계 조건별 일치와 누락',
 'clasico-signals.csv':'엘클라시코 · 패스 유형과 팀',
 'clasico-series.csv':'엘클라시코 · 원투와 연속 패스',
 'clasico-losses.csv':'엘클라시코 · 패스 양 끝 누락 조건',
 'cover-clubs.csv':'수비수 누락 · 검사 경기와 훈련 명단',
 'cover-conditions.csv':'수비수 누락 · 표시에 따른 손실과 이득',
 'cover-calibration.csv':'수비수 누락 · 점수별 실측 비율',
 'cover-europe.csv':'수비수 누락 · 유럽 5대 리그 공 소유자',
 'cover-visibility.csv':'수비수 누락 · 같은 시점과 이후 위치 대조',
 'evidence-football.csv':'축구 · 좌표 조건별 재검산',
 'evidence-other.csv':'영상·종목별 재검산',
 'delivery-display.csv':'패스와 전술 · 추가 전환의 첫 보류 사유',
 'delivery-receiver.csv':'패스와 전술 · 수신 때 상대 거리의 관측',
 'delivery-observed.csv':'패스와 전술 · 주변 상대와 전술 순위',
 'delivery-games.csv':'패스와 전술 · 패스 기준과 양쪽 관측 · 경기별',
 'delivery-placement.csv':'패스와 전술 · 선수·공·기록 위치의 기준 차이',
 'delivery-inputs.csv':'패스와 전술 · 확정 시각과 자동 방향 · 경기별',
 'delivery-checks.csv':'패스와 전술 · 전술 후보 확인 지연과 공동 1위',
 'delivery-labels.csv':'패스와 전술 · 18개 전술의 후보·순위',
 'delivery-metrics.csv':'패스와 전술 · 단일 패스에서 전술 제시까지',
 'delivery-fixtures.csv':'패스와 전술 · 경기별 전술 일치',
 'delivery-sides.csv':'패스와 전술 · 팀별 기본 패스 시점 판정',
 'delivery-changes.csv':'패스와 전술 · 좌표 기준 접촉 설정 효과',
 'delivery-agreement.csv':'패스와 전술 · 공급사 단서와 위치 조건의 겹침',
 'delivery-external.csv':'패스와 전술 · 공급사 단서 기준의 즉시·연속 표시',
 'delivery-alternative.csv':'패스와 전술 · 공급사 기준 접촉 설정 효과',
 'delivery-loss.csv':'패스와 전술 · 연결 실패 단계',
 'delivery-bounds.csv':'패스와 전술 · 거리·시간 상한 대조',
 'delivery-path.csv':'패스와 전술 · 추가 후보의 궤적 검사',
 'delivery-arrival.csv':'패스와 전술 · 추가 패스의 화면 표시',
 'delivery-consequence.csv':'패스와 전술 · 추가 전환이 다른 전술에 끼친 영향',
 'delivery-charts.csv':'패스와 전술 · 월드컵 골키퍼 대회별 배급 수',
 'delivery-teams.csv':'패스와 전술 · 월드컵 팀별 배급 비교',
 'delivery-connect.csv':'패스와 전술 · 월드컵 배급 연결과 대조 실험',
 'delivery-scatter.csv':'패스와 전술 · 월드컵 연결된 배급의 끝점 거리',
 'delivery-shared.csv':'패스와 전술 · 월드컵 배급 조건별 일치',
 'delivery-types.csv':'패스와 전술 · 월드컵 골킥·프리킥별 배급',
 'restart-gaps.csv':'재개 · 공 관측과 긴 공백',
 'restart-motion.csv':'재개 · 정지 후 공의 위치 변화',
 'restart-shifts.csv':'재개 · 두 시각의 위치와 수비벽',
 'restart-observations.csv':'재개 · 표기 유형별 관측',
 'restart-timebands.csv':'재개 · 앞뒤 시각과 이동',
 'restart-takers.csv':'재개 · 지연별 선수 지목',
 'restart-volume.csv':'재개 · 진행 중 탐색한 신호',
 'restart-scan.csv':'재개 · 알림 조건과 종류',
 'restart-games.csv':'재개 · 경기별 알림',
 'corner-probabilities.csv':'코너킥 · 경기별 제외와 확률 오차',
 'corner-features.csv':'코너킥 · 관측과 이동 조건',
 'corner-reliability.csv':'코너킥 · 1초 전 예상과 빈도',
 'restart-clips.csv':'중계 · 재개 후보와 대표 장면',
 'posture-gates.csv':'몸 방향 · 단계별 표본',
 'posture-option-states.csv':'몸 방향 · 소유 확인 여부',
 'posture-ranks.csv':'몸 방향 · 수신자 후보 순위',
 'posture-angles.csv':'몸 방향 · 방향 오차',
 'posture-paired.csv':'몸 방향 · 같은 장면 고정',
 'posture-clips.csv':'몸 방향 · 전개 예시',
 'posture-sources.csv':'몸 방향 · 관절 자료 구성',
 'posture-times.csv':'몸 방향 · 전후반 시각',
 'posture-distance.csv':'몸 방향 · 좌표 대조',
 'posture-segments.csv':'몸 방향 · 5분 단위 좌표',
 'posture-offsets.csv':'몸 방향 · 사용한 시각 차',
 'posture-show.csv':'몸 방향 · 제안과 실제 패스',
 'posture-stream.csv':'몸 방향 · 제시 후 수신자',
 'posture-stability.csv':'몸 방향 · 제안 변화',
 'athlete-matches.csv':'선수 특징 · 경기 목록',
 'athlete-features.csv':'선수 특징 · 개별 경기 카드',
 'athlete-roles.csv':'선수 특징 · 역할별 관측',
 'athlete-windows.csv':'선수 특징 · 5분 단위 활동 구역',
 'athlete-gates.csv':'선수 특징 · 구역 판정 문턱',
 'athlete-season.csv':'선수 특징 · 시즌 지표 비교',
 'athlete-samples.csv':'선수 특징 · 시즌 표본 범위',
 'athlete-predictions.csv':'선수 특징 · 이전 경기 기록',
 'athlete-errors.csv':'선수 특징 · 다음 경기 오차',
 'athlete-pace.csv':'선수 특징 · 같은 구간 이동량',
 'athlete-correction.csv':'선수 특징 · 과거 자료 보정',
 'footpass-clock.csv':'유럽 축구 · 하프별 동작 목록',
 'footpass-shirts.csv':'유럽 축구 · 진영 전환과 등번호',
 'footpass-events.csv':'유럽 축구 · 동작별 일치',
 'footpass-links.csv':'유럽 축구 · 연속 전개 비교',
 'footpass-coincidence.csv':'유럽 축구 · 두 모형의 공통 성공',
 'footpass-players.csv':'유럽 축구 · 선수별·조합별 일치',
 'footpass-thresholds.csv':'유럽 축구 · 시각·조건 대조',
 'footpass-hold.csv':'유럽 축구 · 표시를 늦춘 실험',
 'footpass-gaps.csv':'유럽 축구 · 끼어든 후보와 시간',
 'footpass-receivers.csv':'유럽 축구 · 수신자 정보 가리기',
 'footpass-receiver-games.csv':'유럽 축구 · 경기별 수신자 대조',
 'footpass-arrivals.csv':'유럽 축구 · 도착 사건과 운반 시계',
 'footpass-stops.csv':'유럽 축구 · 중간 사건 생략 효과',
 'possessions-scores.csv':'농구 장면 · 득점과 승패',
 'possessions-checks.csv':'농구 장면 · 원본 대조',
 'possessions-people.csv':'농구 장면 · 선수별 기록',
 'possessions-pairs.csv':'농구 장면 · 슛 연결',
 'possessions-gates.csv':'농구 장면 · 패스 후보 제한',
 'possessions-cuts.csv':'농구 장면 · 어시스트 비교',
 'possessions-time.csv':'농구 장면 · 도달 시간과 드리블',
 'possessions-passes.csv':'농구 장면 · 패스 종류',
 'possessions-order.csv':'농구 장면 · 순서 대조 실험',
 'reuse-bounds.csv':'축구 · 다른 계산으로 확인한 화면 차이',
 'reuse-retrieval.csv':'축구 · 알려진 장면 짝을 다시 찾은 수',
 'spacing-matches.csv':'축구 간격 경보 · 조건별 포착과 오경보',
 'spacing-checks.csv':'축구 간격 경보 · 팀 확인과 보류',
 'spacing-links.csv':'축구 간격 경보 · 클립별 초반 확인',
 'spacing-clips.csv':'축구 간격 경보 · 30초 구간별 결과',
 'spacing-responses.csv':'축구 경보 · 같은 구간에서 포착과 누락',
 'spacing-distances.csv':'축구 경보 · 진영과 색상 팀별 거리',
 'spacing-stages.csv':'축구 경보 · 팀과 위치를 제공한 사후 진단',
 'spacing-windows.csv':'축구 간격 경보 · 반초 단위 표시',
 'reuse-conditions.csv':'축구 · 사진과 중계 원본의 분할별 유사성',
 'reuse-clips.csv':'축구 · 사진과 영상 클립 간 장면 비교',
 'reuse-controls.csv':'축구 · 재압축 및 시간 차이의 영향',
 'racket-similarity.csv':'테니스 영상 중복 · 같은 시각의 공과 화면',
 'racket-contact-clock.csv':'테니스 영상 중복 · 타격·바운드의 주석 시점',
 'racket-sensitivity.csv':'테니스 영상 중복 · 한쪽 또는 양쪽 제외',
 'racket-sequences.csv':'테니스 영상 중복 · 원 장면과 비교 구간',
 'racket-windows.csv':'테니스 영상 중복 · 분할별 검사',
 'racket-controls.csv':'테니스 영상 중복 · 압축·시차 대조',
 'racket-candidates.csv':'테니스 영상 중복 · 클립에서 본 비교 상대',
 'codec-condition.csv':'테니스 · 재압축 조건과 공 인식',
 'codec-pairs.csv':'테니스 · 같은 시점의 선택과 후보',
 'codec-offsets.csv':'테니스 · 두 영상의 기준 교환',
 'codec-change.csv':'테니스 · 입력에 따른 성능 차이',
 'tracknet-inputs.csv':'테니스 중계 · 랠리별 원본 표식',
 'tracknet-links.csv':'테니스 중계 · 토스와 시계 대조',
 'tracknet-arcs.csv':'테니스 중계 · 앞뒤 궤적 실험',
 'tracknet-pixels.csv':'테니스 중계 · 검출 후보와 최종 공 위치',
 'tracknet-hits.csv':'테니스 중계 · 랠리별 판정과 확정 시간',
 'tracknet-links-play.csv':'테니스 중계 · 연속 타격과 코스 판독',
 'tracknet-stages.csv':'테니스 중계 · 타격 단계와 조건',
 'tracknet-paired.csv':'테니스 중계 · 같은 타격에 대한 모드별 성과',
 'tracknet-changes.csv':'테니스 중계 · 경기 선택에 따른 변화',
 'corner-counts.csv':'코너킥 · 총수와 킥 유형',
 'corner-matches.csv':'코너킥 · 팀과 상대',
 'corner-checks.csv':'코너킥 · 경기별 위치 대조',
 'corner-locations.csv':'코너킥 · 거리와 비교 조건',
 'wall-cup.csv':'수비벽 · 월드컵 순간 표시',
 'wall-moments.csv':'수비벽 · 독일 리그 사건',
 'wall-clock.csv':'수비벽 · 전체 표시 시간',
 'wall-games.csv':'수비벽 · 경기별 시간',
 'wall-checks.csv':'수비벽 · 시각과 구간 확인',
 'graph-sides.csv':'교차검사 · 출전 명단과 등번호','graph-orientations.csv':'교차검사 · 연장과 팀 방향',
 'graph-facing.csv':'교차검사 · 하프별 공격 방향',
 'axis-types.csv':'방향 · 사건·점유별 비교',
 'axis-groups.csv':'방향 · 대회별 표본과 반칙',
 'graph-fixtures.csv':'교차검사 · 경기별 점검',
 'graph-clocks.csv':'교차검사 · 시각과 관측',
 'graph-pairs.csv':'교차검사 · 같은 장면 반복',
 'graph-agreement.csv':'교차검사 · 사건 연결 조건',
 'graph-time.csv':'교차검사 · 공의 시각 차이',
 'graph-teams.csv':'교차검사 · 선수 배치 차이',
 'graph-centres.csv':'교차검사 · 360의 주체 위치',
 'graph-overlap.csv':'교차검사 · 공과 선수의 근접',
 'graph-choices.csv':'교차검사 · 전술판 입력과 보류',
 'graph-plans.csv':'교차검사 · 전술판의 두 판단',
 'playback-states.csv':'재생 · 경기 진행과 중단','playback-heights.csv':'재생 · 공의 높이와 근접 선수','playback-tail.csv':'재생 · 10m 초과 오차의 시각',
 'playback-changes.csv':'재생 · 원자료의 급격한 이동','playback-source-flags.csv':'재생 · 원문 프레임 대조','playback-outliers.csv':'재생 · 좌표 급변 전후의 표시 오차',
 'playback-clock.csv':'재생 · 시각과 보간 경계','playback-positions.csv':'재생 · 공과 선수 위치','playback-steps.csv':'재생 · 이동과 멈춤',
 'playback-pairs.csv':'재생 · 같은 시각의 위치 차이','playback-proximity.csv':'재생 · 공과 가까운 선수','playback-example.csv':'재생 · 방향 전환 사례',
 'follow-clocks.csv':'재생 · 화면 공유 시계 모의시험','follow-targets.csv':'재생 · 지연 위치와 생방송 위치',
 'structure.csv':'자료 확인 · 평가에서 제외한 TacSIm',
 'block-clock.csv':'수비 블록 · 경기별 관측 조건','block-gaps.csv':'수비 블록 · 기록 시계 경계','block-selection.csv':'수비 블록 · 패스 시각과 전체 시간',
 'block-field.csv':'수비 블록 · 순간 판정','block-tendencies.csv':'수비 블록 · 경기별 비율','block-live.csv':'수비 블록 · 매초 표시',
 'block-windows.csv':'수비 블록 · 5분별 판정','block-world.csv':'수비 블록 · 월드컵 압박 대조',
 'block-limits.csv':'수비 블록 · 가려진 선수','block-centres.csv':'수비 블록 · 공과 패스 선수 기준선','block-games.csv':'수비 블록 · 경기별 가림 조건',
 'cup-source.csv':'월드컵 · 선수 명단과 표본','cup-areas.csv':'월드컵 · 팀별 공식 수치와의 차이','cup-sizes.csv':'월드컵 · 폭·길이·수비선','cup-changes.csv':'월드컵 · 같은 구역의 오차 변화','cup-players.csv':'월드컵 · 선수별 지표 대조','cup-ranks.csv':'월드컵 · 경기별 순위 대조','cup-press.csv':'월드컵 · 압박과 블록',
 'sources.csv':'입력 파일 · 자료 묶음별 수량','source-overlap.csv':'입력 파일 · 묶음 사이의 중복','link-media.csv':'파노라마 · 자료와 정렬','link-halves.csv':'파노라마 · 전후반 시각',
 'link-field.csv':'파노라마 · 보정 방법','link-shift.csv':'파노라마 · 시간 이동','link-actors.csv':'파노라마 · 선수 연결',
 'link-video.csv':'파노라마 · 화면에 나타난 선수','run-scope.csv':'축구 · 공 없는 움직임 모집단','run-types.csv':'축구 · 공 없는 움직임 10종','run-candidates.csv':'축구 · 수신 후보 시점별 순위','run-receivers.csv':'축구 · 수신자 관측률','run-errors.csv':'축구 · 수신 거리 오차','run-third.csv':'축구 · 제3자 침투','run-source.csv':'축구 · 수신자 위치와 시간',
 'pitch-games.csv':'경기장 · 경기별 보정','pitch-settings.csv':'경기장 · 유보 기준',
 'pitch-pairs.csv':'경기장 · 같은 사건의 후속 화면','pitch-resize.csv':'경기장 · 입력 종횡비','pitch-buckets.csv':'경기장 · 점수 구간',
 'pitch-video.csv':'축구 · 지면 보정과 선수 위치','pitch-formations.csv':'축구 · 지면 보정과 대형','pitch-timeline.csv':'축구 · 보정 조건별 1초 기록',
 'pitch-controls.csv':'축구 · 기준 상자와 비교','pitch-motion.csv':'축구 · 보정 조건별 이동','nba-season.csv':'NBA · 시즌 기록 복원','nba-helpers.csv':'NBA · 득점 직전 패스','nba-options.csv':'NBA · 선수별 선택지','nba-arcs.csv':'NBA · 림 접근과 득점','nba-finish.csv':'NBA · 슛 유형별 복원','nba-chain.csv':'NBA · 슛에서 되짚은 패스','event-gates.csv':'리플레이 · 경기별 재계산','event-times.csv':'리플레이 · 출력 시각과 확정 시각','moment-quality.csv':'등록 배치 · 필드 인원 초과','moment-games.csv':'등록 배치 · 경기별 비교','moment-changes.csv':'등록 배치 · 변경 전후','moment-alerts.csv':'등록 배치 · 알림 전수','moment-archive.csv':'등록 배치 · 과거 공개판','moment-thresholds.csv':'등록 배치 · 알림 기준','held-pass.csv':'위치 유지 · 경기별 시간 비교','held-types.csv':'위치 유지 · 구조별 판정','held-rules.csv':'위치 유지 · 보류 기준','held-coverage.csv':'위치 유지 · 관측 인원','board-trace.csv':'전술판 · 94분 시점별 결과','board-clubs.csv':'전술판 · 팀별 대조','board-forms.csv':'전술판 · 포메이션 대조','board-roles.csv':'전술판 · 역할 배정','ground-shapes.csv':'중계 화면과 전술판 대형','wide-tracks.csv':'화면 분할과 추적 유지','wide-pairs.csv':'분할 전후 같은 선수 대조','wide-options.csv':'추적 방식 선택 근거','ground-labels.csv':'중계 원자료와 판정 가능 범위','ground-clips.csv':'중계의 화면·팀·거리','ground-seconds.csv':'중계의 초별 동시 관측','ground-shots.csv':'슈팅 후보의 기록·인지 시각','ground-common.csv':'동일 방송 화면의 모드 차이','ground-shirts.csv':'등번호 1회·반복 판독','wide-feed.csv':'전체 경기 기록과 진영 교대','wide-clock.csv':'파노라마의 실제 재생 시각','wide-results.csv':'고정 파노라마의 선수 추적','major-game.csv':'테니스 결과·보류 사유','major-player.csv':'테니스 선수별 통계 일치','major-pair.csv':'포인트 순서와 서브 시도','court-population.csv':'타구별 입력 조건','court-geometry.csv':'코스 판정·구간','court-match.csv':'경기 단위 코스 비교','court-repeat.csv':'선수와 기여자 중복 제외','outside-matches.csv':'외부 경기 알림 간격','outside-passes.csv':'직선 전개와 긴 패스','outside-scenes.csv':'외부 짧은 역습','history-matches.csv':'같은 경기의 이력 차이','history-intervals.csv':'시작 후 구간별 투표','history-scenes.csv':'시작 알림의 외부 대조','pass-ends.csv':'송수신 두 시각 일치','pass-stamps.csv':'같은 패스 · 세 가지 송신 시각','pass-radius.csv':'처리 빈도와 접촉 거리','pass-extra.csv':'25Hz 추가 네 경기','attack-matches.csv':'전개 후보 · 경기별 검증','attack-pairs.csv':'전개 후보 · 같은 국면 비교','ussf-replay.csv':'미국 축구 역습 재생','ussf-outcomes.csv':'역습과 득점 표기','ussf-samples.csv':'역습 자료 품질','style-gates.csv':'전술 조건별 국면 연결','pass-sources.csv':'같은 패스·역습 표기','pass-identity.csv':'패스한 선수의 일치','match-audit.csv':'축구 대회별 기록 입력','match-pairs.csv':'점수와 경기 결과','match-statistics.csv':'팀 단위 통계 비교','match-people.csv':'선수·등번호 대조','match-sheets.csv':'득점자 이름과 시각','match-goalkeeper.csv':'골키퍼 실점 단서','clock-diagnostics.csv':'접촉 거리와 처리 간격','clock-matches.csv':'처리 조건별 패스 손실','speed-diagnostics.csv':'속도 측정 기간','speed-cases.csv':'송수신 표본별 기각 원인','replay-passes.csv':'다른 중계의 패스 보존','tackles.csv':'라이브·리플레이 구간','same-frames.csv':'같은 화면 모드 대조','replay-filter.csv':'재방송 거르기','football-wide.csv':'드론·광각 카메라','camera-cells.csv':'입력별 선수·공','camera-frames.csv':'원거리 관측 시점','team-width.csv':'팀 폭·길이와 오차','team-width-time.csv':'팀별 변화 시각','remote-geometry.csv':'공 경로와 전술 오차','remote-time.csv':'원거리 전술 시점별','aerial-ball.csv':'원거리 공 검출 조건','aerial-ball-time.csv':'원거리 공 시점별 판정','athlete-link.csv':'추적과 전술 오차','athlete-lag.csv':'연속 구간 비교','field-sensors.csv':'위치 센서·주석 비교','field-intervals.csv':'센서 구간별 전술 지표','camera-angles.csv':'농구 촬영 방향별 검출','camera-times.csv':'일곱 카메라 같은 시각','camera-sets.csv':'촬영 방향의 조합','camera-shots.csv':'카메라별 슛 주변','depth.csv':'3D 측정 기준','depth-seconds.csv':'3D 시간대별 복원','depth-plays.csv':'공 속도와 슛 주변','rally-rates.csv':'테니스 처리 주기별 연결','swing-rates.csv':'처리 주기별 같은 타격 비교','pass-time.csv':'패스 시각 교차검사','tennis-contacts.csv':'테니스 접촉 필요조건','tennis-events.csv':'타격·바운드 대응','tennis-points.csv':'결승 포인트별 실험','actions.csv':'패스 연결과 전술 판정','action-passes.csv':'직선 전개 개별 판정','phase-matrix.csv':'단독 후보와 당시 국면','phases.csv':'국면별 첫 표시 시점','combinations.csv':'연속 패스와 원투','returns.csv':'원투 개별 시각·카드','trial-clips.csv':'추가 중계 · 클립별','trial-passes.csv':'추가 중계 · 패스별','broadcast-pair.csv':'중계 원본별 차이','football.csv':'축구 경기별','defence.csv':'축구 소유 전환과 압박','players.csv':'축구 선수별','decisions.csv':'패스 경로·순위','plans.csv':'전술 이행 판정','styles.csv':'전술별 1순위 변화','formations.csv':'등록·수비 대형 비교','formation-plans.csv':'대형 계획별 허용 거리',
  'acb.csv':'농구 ACB 경기별','acb-screens.csv':'ACB 스크린별','acb-switches.csv':'ACB 수비 교환','activity.csv':'축구 선수 이동량','recoveries.csv':'축구 공수 전환·회수','nba.csv':'NBA 공격별','diamond.csv':'야구 공과 세 역할 사진별','diamond-comparison.csv':'야구 정지 사진 조건 비교','mlb-seasons.csv':'MLB · 시즌별 합계',
 'mlb-games.csv':'MLB · 경기별 득점·승자·선수 검산',
 'mlb-players.csv':'MLB · 선수별 항목 일치',
 'mlb-hold.csv':'MLB · 경기 보류 사유',
 'mlb-runners.csv':'MLB · 주자 복기 단계',
 'mlb-anomalies.csv':'MLB · 베이스·인원 변화',
 'mlb-conflicts.csv':'MLB · 투구 전 기록 차이',
 'mlb-pitch-link.csv':'MLB · 탬파베이 투구 연결',
 'mlb-force.csv':'MLB · 포스 아웃 사후 점검',
 'mlb-clips.csv':'MLB · 공개 예시별 결과',
 'mlb-burst.csv':'MLB · 영상 속도와 재분석',
 'mlb-game-order.csv':'MLB · 중계 순서와 경기 후보',
 'mlb-aligned.csv':'MLB · 고정된 투구 순서',
 'mlb-activities.csv':'MLB · 동작 표식 비교',
 'mlb-overlap.csv':'MLB · 학습 평가 중복',
 'mlb-moments.csv':'MLB · 연속 구간 중복',
 'mlb-quiet.csv':'MLB · 동작 없는 후보',
 'mlb-automatic.csv':'MLB · 투구 없는 볼',
 'throw-plate.csv':'MLB · 홈 통과 오차',
 'throw-calendar.csv':'MLB · 경기별 위치 오차',
 'throw-resolution.csv':'MLB · 적분 간격 점검',
 'throw-duration.csv':'MLB · 투구 관측 횟수',
 'throw-inputs.csv':'MLB · 동작 표본',
 'throw-cues.csv':'MLB · 속도별 동작 신호',
 'throw-order.csv':'MLB · 동작 순서와 역재생',
 'battery.csv':'투수·타자·포수 인식','kbo.csv':'KBO 경기별','yearbook.csv':'KBO 시즌·기록 항목별','athletes.csv':'영상별 선수·추적','registration.csv':'축구장 좌표와 흔들림','first-frame.csv':'축구 첫 화면 지정','registration-shifts.csv':'축구 좌표 갱신','registration-passes.csv':'축구 좌표와 패스','tennis.csv':'테니스 공','tennis-context.csv':'테니스 라켓과 표시 끊김','strokes.csv':'테니스 타격',
  'broadcast-events.csv':'축구 중계 패스','broadcast-controls.csv':'축구 패스와 처리 주기','broadcast-decisions.csv':'축구 패스 판정 근거','rallies.csv':'테니스 동일 타격 비교','broadcast-ball.csv':'축구 중계 공','basket-resolution.csv':'농구 사진별 입력 해상도','basket-size.csv':'농구 근접 크기별','basketball-ball.csv':'농구 정지 장면 공'}
function methods(query) {
  const links=D.sources.map(([title,copy,urls])=>`<li><div><strong>${esc(title)}</strong>${urls.map(([label,target])=>labelSource(target,label)).join(' · ')}</div>
    <div>${esc(copy)}</div></li>`).join('')
  page.innerHTML=heading('평가 방법 · 원자료 안내','검증 범위와 결과 파일','공개 경기 자료로 로컬 프로그램의 판정을 확인했습니다. 웹 서비스에 로그인하거나 영상을 외부로 보내지 않았습니다.')+
   inventoryView()+sourceStructure()+
   panel('집계표 내려받기',`<div class="line catalog-block"><div class="toolbar">${field('제목이나 파일명','download-filter','search',query.get('find')||'')}<button type="button" id="download-all">전체 보기</button></div><span id="download-count" role="status"></span></div><div class="dl">${Object.entries(D.files).map(([name,count])=>`<a download="${esc(name)}">${esc(fileNames[name])} ↓<small>CSV · ${num(count)}행</small></a>`).join('')}</div>
    <p>태그에는 자료 종류, 초당 처리 횟수, 감지 좌표만 썼는지 추정을 포함했는지가 들어 있습니다. 같은 경기나 영상이 여러 조건에 반복됩니다. 날짜, 클립과 선수 식별자는 문자열로 여세요.</p>`+
    details('표의 숫자를 읽는 방법',`<ul>
       <li><strong>tp</strong>는 일치, <strong>pred</strong>는 출력, <strong>ref</strong>는 기준, <strong>fp</strong>는 추가 출력, <strong>fn</strong>은 누락입니다. precision은 정밀도, recall은 재현율입니다.</li>
       <li>기준이 있는 선수·공·패스는 일대일 대응합니다. 한 정답을 여러 출력에 중복으로 배정하지 않았습니다. 집계는 조건별 일치·출력·기준의 합에서 다시 계산합니다.</li>
       <li>답을 내지 못한 시점은 전술판의 보류 수에 남기고, 검출 과제에서는 정답이 있으면 누락으로 셉니다. 값이 없는 비율은 —로 표시합니다.</li>
       <li>선수와 공 위치의 단위는 카메라별 원본 픽셀 또는 정규화한 경기장 미터입니다. 좌표 기반 시험은 화면에서 선수 이름과 공을 찾는 능력까지 평가하지 않습니다.</li>
       <li>구간 추정은 표에 표시한 단위로 복원 추출한 2.5~97.5백분위입니다. 실험별로 경기·영상·구단 묶음과 반복 횟수가 다릅니다. 다른 리그나 방송으로 옮겼을 때의 오차를 보장하지 않습니다.</li>
     </ul>`))+
   panel('결과의 적용 범위',
     `<ul><li>앱의 분석 함수를 호출하고, 외부 사건 또는 위치 기준과 분리해서 채점했습니다. 진단용 비교는 현재 설정 결과와 구분했습니다. 이 작업으로 앱 설정이나 학습 가중치를 바꾸지 않았습니다.</li>
       <li>전술 이행은 숫자로 정의한 조건을 대상으로 합니다. 실제 감독의 의도, 가장 좋은 선택, 승패에 대한 인과 효과를 평가한 자료는 없습니다.</li>
       <li>측정 단위와 원천이 달라 모든 수치를 합친 정확도나 경기 수를 제시하지 않습니다. 공개 자료와 사전학습 모델의 훈련 자료가 겹치는지는 모두 확인할 수 없습니다.</li>
       ${D.focus==='coordinates'?'':'<li>중계 패스와 테니스 동일 타격 비교는 AI 한 명이 원본을 보고 별도로 정한 참고 시점입니다. 장면 판독을 마치고 파일 지문을 기록한 뒤 자동 결과와 대조했습니다. 제공자의 공식 사건 표기가 아니며, 빠진 사건이 있을 수 있습니다. 일치하지 않은 출력은 미연결로 표시합니다.</li>'}
       <li>실시간 OTT의 광고 구간, 권한 확인, 전송 지연과 음성은 시험에 포함하지 않았습니다.</li></ul>`)+
   panel('공개 자료와 연구 출처',sbCredit()+`<ul class="source-list">${links}</ul>`+
    `<p>공개 자료의 원저작권과 이용 조건은 각 출처에 있습니다. 집계와 장면 설명은 이 검증에서 작성했습니다. 비상업적 검토용이며 원본 영상과 대량 좌표는 배포본에 포함하지 않습니다.</p>`)
  bindInventory()
}
const routes={
  overview:['검증 요약',overview],
  evidence:['표본별 편차',evidenceView],
  scenes:['장면 재생',scenes],
  football:['축구 전술',football],
  players:['경기·선수',players],
  ...(D.focus==='coordinates'?{}:{
  ...(D.ground&&D.panorama?{stadium:['축구 중계',stadium]}:{}),
  camera:['영상 인식',camera],
  projection:['경기장 보정',projection],
  basketball:['농구',basketball],
  tennis:['테니스',tennis],
  baseball:['야구',baseball]
  }),
  methods:['방법·출처',methods],
}
function route() {
  pause()
  const [name,query]=location.hash.slice(1).split('?')
  const which=Object.hasOwn(routes,name)?name:'overview'
  const [label,render]=routes[which]
  $('#status').textContent=''
  $('#warning').hidden=!D.preview
  const nav=$('#nav')
  nav.innerHTML=Object.entries(routes).map(([k,[title]])=>`<a href="#${k}"${which===k?' aria-current="page"':''}>${title}</a>`).join('')
  const current=nav.querySelector('[aria-current]')
  const activeBox=current.getBoundingClientRect(), navBox=nav.getBoundingClientRect()
  if(activeBox.left<navBox.left||activeBox.right>navBox.right)nav.scrollLeft+=activeBox.left-navBox.left-36
  document.title=label+' | Mighty Sports 실경기 검증'
  try{
    render(new URLSearchParams(query||''))
  }catch(err){
    page.replaceChildren()
    $('#status').textContent='해당 결과를 표시할 수 없습니다. 같은 묶음의 CSV를 확인하세요.'
    throw err
  }
}
$('.skip').addEventListener('click',e=>{
  e.preventDefault()
  $('#content').focus()
})
window.addEventListener('hashchange',e=>{
  if(location.hash==='#content')return
  const was=e.oldURL.split('#')[1]?.split('?')[0]
  const next=location.hash.slice(1).split('?')[0]
  route()
  if(was!==next){
    document.documentElement.scrollTop=0
    $('#content').focus({preventScroll:true})
  }else if(next==='scenes'){
    $('[data-case][aria-pressed="true"]')?.focus({preventScroll:true})
  }
})
window.addEventListener('pagehide',pause)
document.addEventListener('visibilitychange',()=>{if(document.hidden)pause()})
route()

function inventoryView(){
  const d=D.inventory
  if(!d)return ''
  const families=Array.from(new Set(d.rows.map(r=>r.family))).map(k=>[k,k])
  return panel('입력 파일 출처와 중복',
    cards(stat('자료 묶음',num(d.rows.length),'주석과 모델, 기준 문서도 포함'),
      stat('검사한 파일',num(d.paths),fmt(d.payload/1e9,2)+' GB · 경로로 계산'),
      stat('내용이 다른 파일',num(d.distinct),'같은 바이트는 한 번만 계산'),
      stat('묶음 사이의 중복',num(d.shared),'여러 묶음에서 발견한 동일 내용'))+
    `<p>경기 수를 셀 때는 출처별 경기 번호와 시각을 따로 대조했습니다. 내용이 다른 파일이라도 같은 경기의 영상과 주석이거나, 같은 영상을 다르게 압축한 파일일 수 있습니다.</p>
    <div class="toolbar catalog-block">${select('source-sport','종목과 입력',[['all','전체'],...families],'all')}
    ${field('묶음명이나 용도','source-search','search','')}<button type="button" id="source-clear">초기화</button>
    <span id="source-count" role="status"></span></div>
    <div id="source-result"></div>`+
    details('같은 파일을 쓴 자료 묶음',
      table('묶음 간 동일 파일',['묶음 A','묶음 B','공통 내용','용량 MB'],
        d.pairs.map(r=>[esc(r.a),esc(r.b),num(r.common),fmt(r.size/1e6,3)]))+
      `<p>공통 내용은 묶음 한 쌍에서 모두 발견한 서로 다른 바이트열의 수입니다. 파일이 세 묶음 이상에 있으면 여러 쌍에 나타날 수 있습니다. 빈 주석도 확인했습니다.</p>`)+
    details('파일 목록 대조 방법',`<p>압축된 전체 입력 목록은 검증 자료의 inputs.json.gz에 있습니다. 파일마다 출처 URL과 크기, SHA-256을 함께 기록했습니다. 표 안에서 ‘고유’는 묶음 안의 서로 다른 내용 수, ‘공유’는 다른 묶음에도 있는 내용 수입니다.</p>
    <p>입력 목록 SHA-256</p><code class="catalog-hash">${esc(d.sha256)}</code>`),
    '다운로드한 원본 파일의 SHA-256과 크기를 확인했습니다. 파일 수와 경기 수는 단위가 다릅니다.')
}

function bindInventory(){
  const norm=s=>s.normalize('NFC').trim().toLocaleLowerCase('ko-KR')
  const search=$('#download-filter'), links=$$('.dl a')
  // Attach the existing bytes directly. Parsing a second copy of every file as HTML
  // made repeated visits to this tab unnecessarily expensive.
  for(const a of links)a.setAttribute("href","data:text/csv;charset=utf-8;base64,"+D.csv[a.download])
  const footballTables=new Set(D.footballFiles)
  const update=()=>{
    const name=norm(search.value),terms=name.split(/\s+/u)
    const exact=Object.hasOwn(D.csv,name)
    let n=0
    for(const a of links){
      const txt=norm((footballTables.has(a.download)?'축구 ':'')+a.download+' '+a.textContent)
      a.hidden=exact?a.download!==name:terms.some(t=>!txt.includes(t))
      if(!a.hidden)n++
    }
    $('#download-count').textContent=`${num(n)}개 표시 · 전체 ${num(links.length)}개`
  }
  search.addEventListener('input',update)
  $('#download-all').onclick=()=>{search.value='';update();search.focus()}
  update()
  if(!D.inventory)return
  const group=$('#source-sport'), text=$('#source-search')
  const refresh=()=>{
    const terms=norm(text.value).split(/\s+/u)
    const all=D.inventory.rows
    const found=all.filter(r=>(group.value==='all'||group.value===r.family)
           && terms.every(t=>norm(r.tag+' '+r.family+' '+r.title).includes(t)))
    $('#source-count').textContent=`${num(found.length)}개 묶음 · 파일 ${num(sum(found,'paths'))}개`
    $('#source-result').innerHTML=table('원자료 목록',
      ['자료와 용도','묶음명','파일','고유','공유','빈 파일','크기 MB'],
      found.map(r=>[esc(r.title),esc(r.tag),num(r.paths),num(r.distinct),num(r.shared),num(r.empty),
        r.payload>0&&r.payload<10000?'0.01 미만':fmt(r.payload/1e6,2)]))
  }
  group.onchange=refresh
  text.oninput=refresh
  $('#source-clear').onclick=()=>{group.value='all';text.value='';refresh();text.focus()}
  refresh()
}


function sourceStructure(){
  if(!D.structure)return ''
  return details('검증에서 제외한 좌표 자료 · TacSIm',`<p>연구진의 <strong>TacSIm</strong> 공개 묶음 3개를 직접 점검했습니다. 단일 파일에 선수 11명과 공만 있으며, 경기 식별자, 상대 선수 목록, 표본 시각과 국면 정답이 없습니다. 학습·검증에는 각 선수의 행동 코드 열도 있습니다. 시험은 시작점 한 줄뿐입니다. 이 파일들을 실경기 수나 전술·추적 성능에 더하지 않았습니다.</p>`+
    table('TacSIm 공개 파일 구성',['묶음','CSV','파일당 시각','열','서로 다른 좌표열','중복 파일 수','서로 다른 시작점','앞 묶음과 같은 시작점','범위 밖 점','좌표 수'],
      Object.entries(D.structure).map(([name,v])=>[name,num(v.files),num(v.ticks/v.files),num(v.columns),num(v.patterns),num(v.files-v.patterns),
        num(v.starts),num(v.sharedStarts),num(v.outside),num(v.points)]))+
    `<p>중복은 각 묶음에서 행동 코드를 빼고 처음부터 끝까지 11명과 공의 좌표가 같은 파일의 초과분입니다. 시작점이 같으면 첫 시각의 좌표만 일치한 경우입니다. 같은 경기임을 뜻하지 않습니다. 연구에 기술된 정규화 범위인 가로 ±1, 세로 ±0.42도 검사했습니다. 범위 밖 위치를 모두 오류로 간주하지 않습니다.</p>`)
}

