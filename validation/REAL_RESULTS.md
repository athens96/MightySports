# 실제 경기로 확인한 Mighty Sports의 사용 범위

The information used here was obtained free of charge from and is copyrighted by Retrosheet.  Interested parties may contact Retrosheet at "www.retrosheet.org".

> `reports/`로 연결된 링크는 로컬에서 따로 만든 보고서를 가리킨다. 저장소에는 포함하지 않으므로, 보고서가 없는 환경이나 GitHub에서는 열리지 않는다.

[네 종목 통합 보고서](../reports/real-validation/index.html) · [축구 전술 보고서](../reports/MightySports-Football-Audit.html) · [숫자와 출처 확인](../reports/real-validation/index.html#evidence?key=pass5&sort=name) · [검증 재현](README.md)

**코치가 다시 볼 장면을 찾고 판단 근거를 확인하는 용도에 적합하다.** 화면에서 빠진 선수, 끊긴 공의 궤적, 두 자료의 시계 차이가 각각 다른 오류를 만든다. 경기 전체의 득점·승패는 경기 기록과 대조하고, 원투·역습·스크린 같은 전술은 원 장면을 다시 볼 수 있는 후보로 남기는 편이 안전하다. 아래의 실험 설정은 앱 기본값에 적용하지 않았다.

| 경기에서 묻는 질문 | 지금 확인할 수 있는 것 | 보류하거나 확인할 것 |
| --- | --- | --- |
| 수비가 30m 이내로 좁혀졌나 | [앞뒤 간격과 빠진 수비수의 영향](../reports/MightySports-Football-Audit.html#football?tab=cover&view=decision&rule=memory90) | 선수 5명만 보여도 앱이 답한다. 나머지가 화면 밖에 있을 때 팀 전체가 좁혔다고 단정하기 어렵다. |
| 실제로 역습했나 | [최초 신호와 외부 국면의 시간 관계](../reports/MightySports-Football-Audit.html#football?tab=alerts) | 표시가 없더라도 실제 전환이 많았다. 비슷한 대형이 같은 작전 의도를 뜻하지 않는다. |
| 공을 누구에게 줄 수 있었나 | [몸 방향과 수신 후보 장면](../reports/MightySports-Football-Audit.html#football?tab=posture&view=story&game=1996435&case=26&t=0) | 실제 선택과 다른 패스가 더 나았는지는 결과만으로 평가할 수 없다. |
| 어떤 선수가 어느 구역에서 뛰었나 | [선수별 역할과 5분 구간](../reports/MightySports-Football-Audit.html#football?tab=features&view=card&unit=33) | 화면에 안 잡힌 시간을 함께 본다. 관측한 이동량만으로 체력이나 활동량 순위를 매기기 어렵다. |
| 경기 기록이 얼마나 빠졌나 | [일치한 기록과 보류를 경기별로 검산](../reports/real-validation/index.html#evidence) | 정밀도와 재현율을 함께 보고 다른 종목·입력·판정 단위끼리 합산하지 않는다. |

## 어떤 입력을 썼나

원본과 중간 자료를 구별했다. [입력 목록](../reports/real-validation/inputs.json.gz)은 **84개 자료 묶음, 21,811개 경로, 140,180,167,410바이트**다. SHA-256이 다른 내용은 19,431개다. 같은 경기가 서로 다른 형식과 버전으로 들어오기도 한다. 파일 수가 경기 수나 독립적인 시험 수를 뜻하지 않는다. 출처별 수량과 중복은 보고서의 **방법·출처**에서 확인할 수 있다.

- **영상·사진 시험**은 공개한 프레임을 인식기에 넣어 상자·공 중심·신원 유지·경기장 좌표 등을 각기 채점했다.
- **좌표 시험**은 화면에서 찾은 위치나 공급자 추적 자료가 주어진 상태로 패스·전술판 등을 재생했다. 감지 여부, 선수 번호, 팀, 구장 보정까지 제공되는 경우가 많다. 이때의 인식률을 일반 중계 영상에 적용할 수 없다.
- **경기표 시험**은 공개 사건과 공식 기록으로 점수, 소유, 타석, 선수 귀속을 대조했다. 같은 경기의 두 기록이 일치해도 영상만으로 기록을 작성했다는 의미는 없다.
- 실시간 조건에서는 해당 시점까지 관측 가능한 정보로 판정한다. 영상 디코딩 속도, 네트워크 지연, 공급자의 내부 미래 참조, 실제 OTT 광고 대응은 별도다. 로그인된 방송이나 계정 정보는 사용하지 않았다.

아래 표의 **일치 / 후보 / 기준**은 한 사건을 한 번만 짝지은 수다. 정밀도는 일치 수를 후보 수로, 재현율은 일치 수를 기준 수로 나눈다. 출력이 없는 경우 비율을 비운다. 판정률은 전체 기회 중 앱이 답한 비율이다. 각 표의 기준과 분모가 다르므로 수치를 비교할 때 먼저 입력 조건을 맞춰야 한다.

## 축구 ① 패스와 경기 시계

기본 좌표 묶음은 [SkillCorner A리그 20경기](https://github.com/SkillCorner/opendata/tree/4340d274572876239c154c90bc507a9b3250a656/data/matches), [분데스리가 7경기](https://www.nature.com/articles/s41597-025-04505-y), [Metrica 3차전](https://github.com/metrica-sports/sample-data/tree/master/data/Sample_Game_3)으로 구성했다. 28경기, 2,328,649개 시점, 약 45.58시간이다. 경기장 좌표에서 본 결과도 리그와 시각 정의에 따라 크게 달라졌다.

| A리그 20경기 · 감지된 좌표만 입력 | 일치 / 후보 / 기준 | 정밀도 | 재현율 |
| --- | ---: | ---: | ---: |
| 출발 시각 · 앱 기본 10Hz, 0.85m | 2,623 / 3,670 / 13,449 | 71.5% | 19.5% |
| 출발 시각 · 비교 10Hz, 1.55m | 6,504 / 8,268 / 13,449 | 78.7% | 48.4% |
| 출발 시각 · 비교 5Hz, 0.85m | 2,868 / 3,955 / 13,449 | 72.5% | 21.3% |
| 출발 시각 · 앱 기본 5Hz, 1.55m | 7,562 / 9,310 / 13,449 | 81.2% | 56.2% |
| 양 끝 시각 · 앱 기본 10Hz | 2,068 / 3,670 / 12,450 | 56.3% | 16.6% |
| 양 끝 시각 · 앱 기본 5Hz | 6,546 / 9,310 / 12,450 | 70.3% | 52.6% |
| 양 끝 시각 · 실험 10Hz, 1.55m, 0.2초 속도 관측 | 6,928 / 9,931 / 12,450 | 69.8% | 55.6% |

패스를 주고받은 두 선수가 모두 일치해야 한다. 시간은 각각 ±0.6초다. 양 끝 시각 검사는 수신자의 다음 소유로 도착 시각도 확인한 부분집합이다. 그 분모에는 들어가지 않는 패스를 앱이 출력해도 후보 수에는 남긴다. [주기와 반경 대조](PASS_GRID.md)와 [속도 관측 길이](PASS_MOTION.md)를 따로 확인하는 이유다. [앱 기본 5Hz를 경기별로 검산](../reports/MightySports-Football-Audit.html#evidence?key=pass5&sort=name)할 수 있다.

### 두 엘클라시코에서 달라진 기록

[유럽 5대 리그의 방송 관측 9경기](EURO_VISIBILITY.md)와 [StatsBomb](https://github.com/hudl/open-data/tree/4b73468fc5b0f1950f9f66fada70ad3a4f9327cb/data) 양쪽에 있는 두 경기를 연결했다. [2019년 12월 18일 바르셀로나 홈](https://www.fcbarcelona.com/en/football/first-team/news/1537900/fc-barcelona-00-real-madrid-high-drama-no-goals)은 0대0, [2020년 3월 1일 레알 마드리드 홈](https://www.fcbarcelona.com/en/matches/49731/real-madrid-fc-barcelona-la-liga-2019-2020)은 2대0이다. 점수는 경기표를 대조했다. 팀별 등번호로 출전 54건을 확인했다. 완료 패스 2,088건은 모두 수신자 표기와 연결됐지만 8건에서 두 도착 시각이 0.1초 넘게 달랐다. 수신 시각이 출발보다 앞선 한 건은 대체 시각 검사에서 미일치로 남겼다.

| 앱 기본 5Hz · 같은 후보, 두 시각 모두 검사 | 일치 / 후보 / 기준 | 정밀도 | 재현율 |
| --- | ---: | ---: | ---: |
| 각 하프의 원래 시각 | 226 / 1,195 / 2,088 | 18.9% | 10.8% |
| 외부 사건표의 이전 비패스 사건 사용 | 676 / 1,195 / 2,088 | 56.6% | 32.4% |
| 경기 후 전후 120초의 비패스 사건 사용 | 762 / 1,195 / 2,088 | 63.8% | 36.5% |

[첫 경기 전반의 시차](../reports/MightySports-Football-Audit.html#football?tab=clasico&view=trace&game=2841&half=1&method=five&mode=previous&tick=60)가 도중에 수 초씩 바뀌었다. 앱 출력을 먼저 고정했다. 압박·경합 등 1,627개 다른 사건과 관측된 공·선수 거리를 이용해 매 15초 시계를 맞췄다. **외부 사건표가 필요하다.** 과거 사건을 쓴 경우 원래보다 475건을 더 연결했고 25건을 잃었다. 시각을 일부러 15초 밀면 2건, 송수신자를 바꾸면 4건만 연결됐다. 시차를 발견한 두 경기로 설계한 후속 진단이므로 새 경기에서 다시 검증해야 한다. [계산 방법](CLASICO_CLOCK.md)

- [높은 패스 150건](../reports/MightySports-Football-Audit.html#football?tab=clasico&view=gate&kind=high&method=five&mode=previous) 중 106건은 양 끝에서 해당 선수와 공이 한 화면에 있었고, 33건은 양 끝 모두 접촉 반경 안이었다. 최종 일치는 11건이다. 경기 재개 패스는 137건 중 양 끝 동시 관측 19건, 일치 4건이다. 공 높이, 카메라 전환과 시계 차이의 원인을 이 결과만으로 확정할 수 없다. [누락 단계](CLASICO_LOSSES.md)
- [원투 기준 후보 158건](../reports/MightySports-Football-Audit.html#football?tab=clasico&view=chains&method=five&mode=previous) 중 39건에서 두 패스를 모두 찾았고 28건이 같은 전술 카드에 묶였다. 앱이 원투로 즉시 표시한 33건 중 15건이 기준에 맞았다. 5Hz와 이전 사건을 쓴 같은 조건이다. [전술 판정 조건](CLASICO.md)


## 축구 ② 전술을 실행했는지와 선수별 특징

### 수비가 좁혀 보이는 장면

수비수의 앞뒤 간격이 30m 이하인가를 확인했다. A리그 20경기에서 기준 소유자와 수비 11명의 위치가 모두 있는 **29,299개 시점**을 1초 간격으로 비교했다. 기준은 화면 밖 추정까지 포함한 공급자 좌표다. 앱에는 감지 좌표만 10Hz로 전달했다. 같은 순간의 위치를 비교한 결과로, 공급자가 놓친 움직임이 있을 수 있다.

| [수비수 누락 시험](COVER_CHECK.md) | 충족 일치 / 충족 표시 | 잘못 표시한 충족 | 조정 포함 판정 수 | 전체 기회 중 일치 |
| --- | ---: | ---: | ---: | ---: |
| 앱 | 6,227 / 9,643 | 3,416 | 10,029 (34.2%) | 6,613 (22.6%) |
| 최근 2초 이력까지 보고 충족 보류 | 3,431 / 3,490 | 59 | 3,876 (13.2%) | 3,817 (13.0%) |

[보류 실험](../reports/MightySports-Football-Audit.html#football?tab=cover&view=decision&rule=memory90)은 시험할 두 구단이 뛴 모든 경기를 빼고 나머지 10~17경기로 학습했다. 예측값 0.90부터 충족을 유지했다. 틀린 표시 3,357건과 **맞았던 표시 2,796건**을 함께 보류했다. 남은 충족의 일치율 98.3%만 보고 기본값을 바꾸면 실전에서 볼 수 있는 장면을 많이 잃는다. 전술판에는 마지막으로 본 수비수 수와 관측 시각, 실제로 판단한 비율이 중요하다. [유럽 9경기의 별도 대조](../reports/MightySports-Football-Audit.html#football?tab=cover&view=owner&game=3442&hz=5)는 공 소유자를 얼마나 자주 판단했는지 보여 준다. 여기에는 위 두 엘클라시코도 포함된다.

### 어떤 전술이 진행됐나

| A리그의 감지 좌표 10Hz | 앱 일치 / 표시 / 기준 | 실험 일치 / 표시 / 기준 | 대조 단위 |
| --- | ---: | ---: | --- |
| [역습](../reports/MightySports-Football-Audit.html#football?tab=alerts) | 5 / 12 / 296 | 137 / 423 / 296 | 전환·퀵 브레이크 구간과 첫 알림 |
| 직선 전개 | 2 / 63 / 677 | 466 / 746 / 677 | 직접 전개 구간과 첫 알림 |
| [낮은 수비 블록](../reports/MightySports-Football-Audit.html#football?tab=blocks) | 1,070 / 1,546 / 13,879 | 10,924 / 15,470 / 13,879 | 팀별 1초마다 같은 상태 |
| 중간 수비 블록 | 902 / 1,103 / 24,846 | 18,585 / 23,350 / 24,846 | 팀별 1초마다 같은 상태 |

- 실험은 공·선수의 최근 위치와 움직임을 사용한다. 두 구단을 모두 제외하고 [공격 신호](ATTACK_LAB.md)는 별도 3경기에서 알림 기준을 정했다. [수비 블록](BLOCKS.md)은 비수비를 포함해 분류했다. 확인한 리그에서 후속으로 설계한 실험이다. 같은 좌표에서 만들어진 외부 국면과 정의가 얼마나 가까운지 보여 준다.
- 실험도 역습 표시 423건 중 286건은 짝이 없었다. 중복 알림, 늦게 뜬 알림과 다른 국면이 섞여 있다. 역습 표시가 없는 장면도 공격 전환 직후의 공과 선수 위치부터 확인하는 편이 좋다. [고전·현대 전술 후보](../reports/MightySports-Football-Audit.html#football?tab=styles)는 별도 전문가 정답이 없어 유사도와 근거만 제시한다.
- [StatsBomb Open Data](https://github.com/hudl/open-data/tree/4b73468fc5b0f1950f9f66fada70ad3a4f9327cb/data)에서 360 자료의 읽을 수 있는 425경기 중 418경기에 비교 가능한 패스 322,028건이 있었다. [압박 대조](../reports/MightySports-Football-Audit.html#football?tab=press)에서 판정한 317,214건 중 앱의 협력 압박 조건 71,509건과 외부 압박 표기 48,039건이 **23,927건** 겹쳤다. 외부 압박은 협력 압박과 정의가 다르며 정지 좌표에서는 직전 접근 속도를 볼 수 없다.
- [FIFA 남자 월드컵 2022](https://www.fifatrainingcentre.com/en/fwc2022/post-match-summaries/post-match-summary-reports.php)와 [여자 월드컵 2023](https://www.fifatrainingcentre.com/en/game/tournaments/fifa-womens-world-cup/2023/match-report-hub/post-match-summary-reports.php)에서 승부차기를 뺀 팀 득점은 StatsBomb과 **128경기 모두** 같았다. [선수 귀속 1건](../reports/MightySports-Football-Audit.html#football?tab=cup&view=sheets&year=2022&match=44)은 달랐다. 팀 점수가 맞아도 자책골 처리와 개인 기록을 따로 검사해야 한다. [대회 비교 방법](FIFA_STUDY.md)

### 선수의 역할과 다음 패스

- [선수 271명의 623개 출전 기록](../reports/MightySports-Football-Audit.html#football?tab=features&view=card&unit=33) 중 60분 초과 필드 선수 377건에서 주 활동 구역이 공급자 추정 포함 결과와 367건 같았다. 전체 623건의 누적 이동량은 감지 좌표로 약 2,232km, 추정 포함으로 약 3,278km였다. 관측이 끊기면 활동량이 작아진다. [5분 단위 관측 범위](PLAYER_REVIEW.md)를 함께 보고 주 활동 구역이 바뀐 장면을 먼저 살핀다.
- 패스 시각을 주지 않고 경기 순서대로 상위 세 후보를 읽었다. 출발 0.2~1초 전 실제 패서가 소유한 구간에서 후보를 낸 성공 패스는 **5,955 / 13,449건**, 수신자를 한 번이라도 맞힌 패스는 **3,789건**이었다. 같은 패스를 여러 번 맞혀도 한 건으로 했다. [실시간 비교 방식](POSE_STREAM.md)
- [몸 방향을 확인할 수 있는 두 경기](../reports/MightySports-Football-Audit.html#football?tab=posture&view=feed&series=both)에서 성공 패스 1,521건 중 10Hz 앱은 459건, 거리순은 472건, 거리와 어깨 방향을 결합한 실험은 547건에서 실제 수신자를 상위 세 명에 넣었다. 입력이 부족하면 거리순으로 돌아간다. [관절 자료](POSE_INPUT.md)는 방송에서 추정했다. 아직 두 경기이며 실제로 선택되지 않은 패스가 더 좋은 선택이었는지는 알 수 없다.


### 협력 압박이 보인 뒤 5초와 10초

[후속 사건 대조](../reports/MightySports-Football-Audit.html#football?tab=after)에는 360과 연결된 322,028건 중 417경기 138,618건이 들어갔다. 일반 플레이, 소유 팀과 패서 소속 일치, 두 판정과 패스 결과가 확인되며 같은 피리어드에 10초 이상 남은 경우다. 425경기 모두의 포함 사유와 제외 사유를 남겼다.

첫 수비수가 3m 안에 있을 때 6m 안에 두 번째 수비수도 있는지 비교했다. **같은 경기·팀·경기장 구역·최근접 수비수 거리대·관측 인원대**에서 두 상황이 모두 나온 6,938개 구간, 패스 **21,237건**을 찾았다. 양쪽에 같은 구간 가중치를 적용했다.

| 패스 출발 이후 | 6m 안 수비수 한 명 | 6m 안 두 명 이상 | 두 번째 조건에서의 차이 |
| --- | ---: | ---: | ---: |
| 5초 안에 상대가 소유 팀으로 기재됨 | 8.62% | 10.74% | +2.12%p |
| 5초 안에 상대가 직접 패스·운반·슈팅 | 7.69% | 9.62% | +1.93%p |
| 10초 안에 원래 공격팀이 슈팅 | 4.91% | 5.71% | +0.79%p |
| 10초 안에 상대가 슈팅 | 0.35% | 0.32% | −0.03%p |

상대 소유가 늘어도 공격팀 슈팅이 함께 늘었다. 압박이 성공했거나 실점 위험을 낮췄다고 단정할 수 없다. [구역별 차이](../reports/MightySports-Football-Audit.html#football?tab=after&view=sectors&cell=31)에서 비교 가능한 수를 보고 두 번째 선수가 접근했을 때 비게 된 통로도 원 장면에서 확인할 필요가 있다.

- [중복 대조](../reports/MightySports-Football-Audit.html#football?tab=after&view=replication)에서 패스 11,771건에 이어진 첫 상대 소유 사건은 7,821개였다. 패스 간격을 5초보다 길게 두니 비교 가능한 수가 6,518건이 됐다. 5초 내 상대 소유 차이는 +1.25%p, 경기 재표집의 가운데 95% 범위는 −0.15~+2.74%p였다. 소유 구간의 첫 유효 패스만 남기면 1,222건, 차이는 −0.17%p였다. 표본과 상황 구성이 바뀐다.
- [공격 지원](../reports/MightySports-Football-Audit.html#football?tab=after&kind=support&metric=failed)도 같은 방법으로 비교했다. 16m 안에 동료가 두 명 이상인 경우 패스 실패는 1.94%p 적었고, 5초 이내 상대 소유는 0.26%p 적었다. 패스 완료와 이후 소유를 나눠 보아야 한다.
- [대회별 결과](../reports/MightySports-Football-Audit.html#football?tab=after&view=leagues), [정의와 단위](PRESS_OUTCOMES.md), [같은 사건에 연결된 패스](PRESS_ANCHORS.md), [위치 검토](PRESS_ZONES.md)를 함께 확인할 수 있다. 분석한 대회와 패스 수를 다른 축구 시험에 더하지 않는다.


## 축구 ③ 중계 화면에서 시작하면 얼마나 남나

[SportsMOT](https://huggingface.co/datasets/MCG-NJU/SportsMOT/tree/1b0b418ea611a8e934f1e773313e719e4fa1265e) 검증 영상 30개를 [선수 위치와 추적](../reports/real-validation/index.html#camera?view=tracking)으로 나눴다. 두 상자의 교집합이 합집합의 절반 이상일 때 한 번씩 짝지었다. F1은 위치의 정밀도와 재현율을 종합하고, IDF1은 클립 전체에서 같은 선수가 같은 추적 번호와 연결되어야 높아진다. 실제 이름과 등번호는 별도로 확인해야 한다.

| 종목 | 클립과 처리 시점 | 위치 일치 / 출력 / 기준 | 위치 F1 | IDF1 |
| --- | ---: | ---: | ---: | ---: |
| 축구 6Hz | 15개 · 2,180장 | 26,154 / 30,447 / 28,209 | 89.2% | 59.6% |
| 농구 10Hz | 15개 · 5,026장 | 44,095 / 45,347 / 47,558 | 94.9% | 51.4% |

- **5초 동안 추적 번호가 유지됐는지 먼저 확인한다.** 기준 선수가 계속 보인 구간 중 중간에 위치나 추적 번호가 끊기지 않은 구간은 축구 6,352 / 14,098개, 농구 9,666 / 37,105개였다. 구간끼리 겹칠 수 있다. [끊긴 구간의 원인별 개수](../reports/real-validation/index.html#camera?view=tracking)에서 끝 누락, 끝 번호 변경, 중간 끊김을 구분한다.
- [SoccerTrack v1](https://www.kaggle.com/datasets/atomscott/soccertrack/versions/6)의 [드론·광각 126개 클립](../reports/real-validation/index.html#camera?view=aerial)에서 원래 앱의 공 중심이 표기 상자 안에 든 수는 **7 / 107 / 22,282**였다. 경기장 전체가 보인다고 공도 잘 보이지는 않는다. 이 구도에서 긴 패스나 소유 기록을 자동 확정하기 어렵다. [원본 시각과 위치 조건](SOCCERTRACK.md)
- [SoccerNet 카메라 보정](https://github.com/SoccerNet/sn-calibration/tree/ab38f461bec729fead86b6986839de1bb826f16d)의 [시험 사진](../reports/real-validation/index.html#projection?view=marks&split=test&photos=all) 3,141장, 54경기에서 선 교차점 8,512개를 대조했다. 2m 이내는 앱 693개, [카메라 위치를 새로 추정하고 약한 후보를 보류한 실험](CAMERA_FIT.md) 7,173개였다. 5m 초과는 4,939개에서 100개로 줄었다. 기준점을 복원하지 못한 경우도 분모에 남겼다. 경기장 선의 복원 성능이며 선수를 같은 정확도로 옮길 수 있다는 보장은 없다.

### 수비벽과 재개 시각을 구분하기

[SoccerNet의 원 사진 주석](https://www.nature.com/articles/s41597-022-01469-1)과 [공개 명세](https://huggingface.co/datasets/SoccerNet/SN-Labels/tree/8e01649fe968da9f541c91019b65b3028b2425fc)에 카메라 사진 22,816장을 연결했다. 학습·검토가 엇갈린 91경기 5,143장은 새 분류기를 만들 때 제외했다. 새 분류기는 일치한 248경기로만 학습·문턱 선택을 했다. 아래는 공통 시험 54경기다. 앱의 **정지 사진 한 장 입력**과 추가 실험한 분류기를 나눠 본다.

- [사람](../reports/real-validation/index.html#stadium?view=subjects&topic=people&part=test)과 [공](../reports/real-validation/index.html#stadium?view=subjects&topic=ball&part=test)을 다시 찾았다. 3,141장에서 선수 36,664명 중 27,311명이 표시 위치와 일치했다. 사람에게 붙인 추적 번호가 경기 내내 같은지를 확인한 검사는 아니다. 공이 하나 표시된 2,455장에서 공 중심을 상자 안에 넣은 최종 출력은 1,501장이다. 후보 중 하나라도 들어간 사진은 1,930장이었다. 이 차이 429장을 추가 정답으로 세지 않았다.
- [수비벽 위치](../reports/real-validation/index.html#evidence?key=photoWallPitch)까지 맞춘 결과가 특히 낮다. 상자의 교집합 면적을 합집합으로 나눈 값이 0.5 이상이어야 한다. 목표 사진 31장 중 수비벽 내부에 표기된 선수가 3명 이상인 사진이 14장, 그중 3명 이상을 실제로 찾은 사진은 3장, 공도 맞은 사진은 1장이었다. 상자 안에 들어온 선수가 실제 벽을 선 사람인지도 알 수 없다.

| 시험 조건 | 기준 | 화면 특징만 사용한 일치 / 출력 | 지면 특징을 더한 일치 / 출력 | F1 차이와 경기 재표집 95% 구간 |
| --- | ---: | ---: | ---: | ---: |
| 수비벽 위치 · 다시 보여 준 화면 포함 3,141장 | 31 | 0 / 60 | 2 / 88 | +3.4%p [0.0, 8.5] |
| [코너킥](../reports/real-validation/index.html#stadium?view=subjects&topic=corner&part=test&phase=actions) · 원 장면 1,656장 | 23 | 8 / 27 | 10 / 19 | +15.6%p [0.8, 29.5] |
| [직접 프리킥](../reports/real-validation/index.html#stadium?view=subjects&topic=direct&part=test&phase=actions) · 같은 1,656장 | 22 | 10 / 22 | 12 / 18 | +14.5%p [3.9, 27.4] |

[다른 중계의 30초 구간 164개](https://huggingface.co/datasets/SoccerNet/SN-GSR-2025/tree/ce84ee7d9acb2f9fe999ceed2b38e303ffa5efb9)에 같은 문턱을 썼다. [지면 특징 포함, 초당 6장, 최근 네 장 중 두 장 신호](../reports/real-validation/index.html#stadium?view=subjects&topic=transfer&task=corner&stage=stable&radius=2000) 조건이다. 같은 카메라의 연속된 경기 화면만 이어서 판단했다.

| 대표 사건 | 가장 가까운 한 장 | 전후 0.5초 | 전후 2초 | 15초 뒤로 옮긴 전후 2초 |
| --- | ---: | ---: | ---: | ---: |
| 코너킥 17개 | 13 | 15 | 17 | 1 |
| 직접 프리킥 16개 | 7 | 9 | 14 | 0 |

**장면 검색은 유용하나 재개 횟수로 더하면 안 된다.** 코너킥 영상 17개 전체에서 코너킥 신호는 44묶음이었다. 직접 프리킥 영상에서도 16개 중 1개에 코너킥 신호가 떴다. 그 반대의 경우는 17개 중 2개였다. 15초 뒤에 다른 사건이 있을 수 있다. 모두 9경기에서 고른 클립이고 주 목표가 6초대에 몰려 있다. 전 경기의 미탐·오탐률을 계산할 수 없다. [표본 연결](SPATIAL_CLOCK.md) · [화면 조건](SPATIAL_SCORE.md) · [분류와 시간 비교](SPATIAL_WALL.md) · [반복 관측 처리](SPATIAL_INTERVALS.md)

[사진과 중계의 화면 중복도](../reports/real-validation/index.html#stadium?view=subjects&topic=reuse)도 점검했다. 보정·사건 사진 22,816장과 30초 중계 164개의 원본 프레임 123,000장을 조합한 2,806,368,000쌍이 모두 [유사 화면 기준](SIDELINE.md)을 통과하지 못했다. 합산 방식을 바꿔 다시 계산했을 때 가장 작은 비율도 통과선 1의 1.53배였다. [독립 재검사](SIDELINE_AUDIT.md)에서 재압축 사진 914개와 이미 기준을 통과한 이웃 프레임 1,507개는 모두 다시 찾았다. 같은 경기의 다른 각도, 자막과 확대가 달라진 화면, 학습 자료와의 중복은 남을 수 있다.

### 공과 두 팀의 위치를 동시에 믿을 수 있는가

[SoccerNet GSR](https://huggingface.co/datasets/SoccerNet/SN-GSR-2025/tree/ce84ee7d9acb2f9fe999ceed2b38e303ffa5efb9)의 원 경기 9개에서 뽑은 30초 클립 164개, 총 82분을 영상으로 직접 처리했다. [입력 대조](GAMESTATE.md) 결과 25Hz 원본 123,000장 중 내용이 서로 다른 프레임은 122,963장이었다. 중복 37장은 같은 클립 안에서 발견됐고 원 경기와 프레임이 다른 분할로 넘어가는 사례는 없었다. 아래는 **시험 49개 클립, 원 경기 3개**다. 중계에서는 11명이 모두 보이지 않는 시각과 축구 장면을 잠시 보류한 경우도 평가에 넣었다.

| [읽은 화면 전체](../reports/real-validation/index.html#stadium?view=ground&group=test) | 처리 장수 | 선수 위치 F1 | 추적 IDF1 | 공 중심 일치 / 표시 / 기준 | 공 F1 | 5초 내내 같은 번호로 연결 / 가능한 구간 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 표준 6Hz | 8,820 | 78.28% | 52.96% | 4,451 / 5,493 / 8,033 | 65.81% | 18,055 / 72,369 |
| 정밀 10Hz | 14,700 | 78.15% | 50.81% | 7,469 / 9,259 / 13,393 | 65.95% | 25,542 / 120,474 |

[공 조건](GAMESTATE_SCORE.md)은 공 1개가 표시된 시점에서 예측 중심이 그 상자 안에 들어가는지다. 공 표식이 없던 표준 707장 중 127장에서도 공을 표시했다. 중복 표기 80장과 함께 공 F1에서 분리했다. 5초는 모든 중간 관측까지 확인한다. 더 자주 읽으면 중간에 한 번이라도 끊길 기회도 늘어난다.

[두 모드가 같은 원본 4,410장을 읽은 결과](../reports/real-validation/index.html#stadium?view=pair&group=test)에서 양쪽 모두 맞춘 공은 2,165개였다. 표준만 맞춘 공이 58개, 정밀만 맞춘 공이 73개, 모두 놓친 공이 1,717개였다. 이 4,013개 기준에서 정밀 모드의 순증은 15개다. 선수 위치가 맞은 수는 각각 47,153개와 47,158개였다. 표본을 두 모드의 합계로 세지 않는다.

**전술판 활용 조건**으로 팀마다 5명 이상이 같은 시각에 소속과 경기장 위치 2m 이내를 맞추고 공도 맞아야 한다고 정했다. 골키퍼도 포함한다. 색상 팀과 실제 두 진영의 대응은 클립을 모두 본 뒤 정했다. 공의 기준은 화면 위치다. 공중 높이나 공 소유권은 알 수 없다.

| [표준 모드에서 같은 화면의 지면 좌표만 바꾼 비교](../reports/real-validation/index.html#projection?view=effect&new=fallback&pace=full) | 기준 | 앱 | 실험용 보정 추가 |
| --- | ---: | ---: | ---: |
| 선수 지면 위치 2m 이내 | 106,943 | 11,506 | 81,940 |
| 팀도 일치 | 106,943 | 10,993 | 79,061 |
| 양 팀 5명씩 | 5,552 | 336 | 3,528 |
| 양 팀 5명씩과 공 | 5,042 | 205 (4.07%) | 1,778 (35.26%) |
| 팀별 앞뒤 길이 오차 3m 이내 | 12,585 | 2,534 | 9,359 |
| 같은 필드 선수 열 명과 가장 가까운 대형까지 일치 | 1,125 | 303 | 394 |

[앱의 205개 성공 시점](../reports/real-validation/index.html#evidence?key=syncFullApp)은 7번 경기 1개, 8번 경기 0개, 11번 경기 204개였다. [보정 후](../reports/real-validation/index.html#evidence?key=syncFullFallback)에는 각각 **508 / 1,582, 428 / 1,606, 842 / 1,854**였다. 기존 205개는 유지되고 1,573개가 늘었다. 그래도 전체 8,820시점 중 1,778개다. [보정 방법](CAMERA_PLAYERS.md)은 축구 사진에서 결정한 문턱을 넘으면 새 투영을 적용하고, 그렇지 않으면 그 프레임에서 기존 투영을 유지한다. 화면에서 찾은 선수, 공, 추적 번호는 고정했다. 기존 앱은 실수 상자, 추가 보정은 저장된 정수 상자와 원본 해상도에서 축소한 입력을 쓴다. 계산 속도나 다른 경기장의 실시간 보정 성능은 따로 확인해야 한다.

[대형 순위 자체의 불확실성](../reports/real-validation/index.html#stadium?view=shapes&mode=standard&group=test)도 크다. 기준 선수 위치가 주어진 표준 17,640팀 시점 중 필드 선수 10명과 최소 폭·길이를 충족한 경우는 1,125개다. 그중 **1,035개에서 여러 대형이 동시에 허용 오차 8m를 통과**했다. 평균 오차가 8m 이내인 1위가 2위보다 0.6m 이상 앞선 경우는 229개였고, 하나만 통과하면서 1위가 뚜렷한 경우는 15개였다. [대형 시험](GAMESTATE_BOARD.md)은 정해진 12가지 배치 중 가까운 모양을 확인한다. 실제 감독의 계획이나 전술 이름을 맞힌 수가 아니다.

[슈팅 시점 대조](../reports/real-validation/index.html#stadium?view=shots)에서는 유효 슈팅 5개, 빗나간 슈팅 6개 중 표준과 정밀 모두 전후 2초 이내에 4개만 맞췄다. 전후 3초에서는 각각 4개와 5개였다. 같은 클립의 다른 슈팅을 빠짐없이 표시한 자료가 없어 전체 출력 12개와 15개의 정밀도를 추정하지 않는다. [대표 사건과 시간창](GAMESTATE_SHOTS.md)

### 더 자주 읽으면 같은 장면에서 나아질까

[같은 원본을 본 정밀 모드](../reports/real-validation/index.html#projection?view=effect&pace=common10&new=fallback)에서 공과 양 팀 5명씩의 동시 위치를 다시 확인했다. 시험 49개에서 공통으로 읽은 4,410장 중 기준을 충족한 **2,533장**을 같은 분모로 비교했다. 원본 사진 번호는 같아도 분석을 요청한 시각이 약간씩 다른 경우가 있다.

| 분석 모드 | 앱 그대로 | 지면 보정 추가 |
| --- | ---: | ---: |
| 표준 6Hz | 100 | 886 |
| 정밀 10Hz | 99 | 892 |

같은 화면에서 모드 변경에 따른 순차이는 보정 전 −1장, 보정 후 +6장이었다. 여기서 더 큰 차이는 지면 보정 여부였다. 정밀 모드에 보정을 추가한 결과는 각 클립에서 표준과 같은 90장에만 해당한다.

[등번호 판독](../reports/real-validation/index.html#stadium?view=jersey&group=test&mode=detail)은 반복 관측으로 같은 번호를 제안한 경우를 따로 봤다. 원본에서 한 번이라도 등번호 주석이 붙은 추적은 774개였다. 같은 선수가 다른 구간에서 다시 잡힐 수 있다.

| 모드 | 제안 전체 | 같은 기준 선수의 번호와 비교 가능 | 맞은 제안 | 한 번 이상 맞힌 추적 / 번호 기준 |
| --- | ---: | ---: | ---: | ---: |
| 표준 | 308 | 303 | 295 | 254 / 774 |
| 정밀 | 399 | 392 | 373 | 301 / 774 |

[7번 경기](../reports/real-validation/index.html#stadium?view=jersey&group=g7&mode=detail)는 표준 115개에서 정밀 125개로, [8번 경기](../reports/real-validation/index.html#stadium?view=jersey&group=g8&mode=detail)는 108개에서 135개로, [11번 경기](../reports/real-validation/index.html#stadium?view=jersey&group=g11&mode=detail)는 31개에서 41개로 늘었다. 경기별 기준은 각각 238개, 312개, 224개다. 세 경기에서 제안으로 맞힌 추적은 총 47개 늘었고 비교 가능한 제안 중 번호가 틀린 경우도 8개에서 19개로 늘었다. 제안을 할 수 있었을 때의 일치율을 모든 선수의 식별률로 쓰면 실제 확인 범위를 크게 부풀리게 된다. 이름과 교체 전후의 기록을 합치기 전에는 같은 선수가 맞는지 확인해야 한다.

#### 사건이 벌어졌을 때 번호를 알 수 있었나

[앱의 등번호 검토 시각을 앞당겨](../reports/real-validation/index.html#stadium?view=jersey&group=test&mode=standard) 164클립의 두 모드에서 각각 2·5·10·20·30초와 대표 사건 시각을 검사했다. 각 시각까지 들어온 화면과 제안만 줬을 때와 영상 전체에서 그 시각까지 되감았을 때의 표시 후보가 모든 비교에서 같았다. 처리 시간과 네트워크 지연은 포함하지 않았다. [판독 시각과 연결 기준](GAMESTATE_TIMING.md)

시험 49클립의 대표 사건 직전 또는 그 시각에 있는 원본 사진에서 번호 주석이 있는 **선수 추적 537개**를 골랐다. 킥을 한 사람만 고르지 않았다. 클립 전체에서 번호가 한 번이라도 보이면 주석이 붙을 수 있다.

| 같은 추적 537개를 확인한 조건 | 표준 | 정밀 |
| --- | ---: | ---: |
| 30초 전체에서 한 번 이상 번호 일치 | 187 | 218 |
| 사건 시각까지 이미 일치 | 122 | 136 |
| 사건 당시 마지막 표본에서 같은 선수로 연결 | 61 | 69 |
| 번호를 읽은 뒤 매 표본에서 계속 같은 선수로 연결 | 38 | 40 |

- 마지막 조건은 29개가 두 모드 모두 맞았고 표준만 9개, 정밀만 11개였다. 나머지 488개는 어느 쪽에서도 이 조건을 충족하지 못했다. 49개 중 대표 사건이 화면에 보이지 않는다고 표시된 오프사이드 2개를 제외하면 519개 중 표준 37개, 정밀 39개다.
- **30초 전체의 774개 추적**에서 첫 비교 가능 제안만 그대로 썼다면 표준 252개, 정밀 298개가 맞았다. 뒤늦게 나온 올바른 번호까지 세면 254개와 301개다. 두 모드가 모두 맞힌 추적은 231개, 표준만 23개, 정밀만 70개다. 이 분모는 사건 당시의 537개와 다르다.
- 자동으로 이름을 연결해 개인별 전술 이행률을 합치려면 번호를 읽은 시각과 연결이 끊긴 구간을 함께 확인해야 한다. 이 검사는 중계 장면에서 같은 기준 상자를 따라갔는지까지만 확인했다. 실제 이름이나 활동량을 확정하지 않았다.

### 재개를 알린 시각만 보면 생기는 착시

[재개 동작 영상](../reports/real-validation/index.html#football?tab=restart&view=film&movie=detail&subset=all&gate=scene&window=2000)은 앞의 시험 49클립과 표본이 다르다. **164클립 전체** 중 대표 사건이 코너킥·직접 프리킥·킥오프·페널티킥인 49개를 골랐다. 같은 장면이 1초 이어진 뒤에만 신호를 허용했다. 전후 2초 안의 반응에서 재개 종류와 화면의 공 중심까지 같은 신호로 맞아야 한 건으로 셌다.

| 입력 | 시각만 | 시각과 종류 | 시각·종류·공 위치 | 30초 전체의 신호 |
| --- | ---: | ---: | ---: | ---: |
| 표준 | 19 | 6 | 4 | 154 |
| 표준과 지면 보정 | 20 | 11 | 8 | 158 |
| 정밀 | 21 | 9 | 9 | 154 |

세 조건에서 나온 신호는 모두 지면 좌표가 끊겼던 공을 다시 찾은 경우였다. **영상을 전혀 읽지 않고 6.5초에 한 번씩 표시**해도 재개 49개 중 48개, 비교용 클리어링 18개 중 18개의 시각과 겹쳤다. 짧은 발췌 영상에서 대표 사건이 비슷한 시각에 몰리는 효과다. [재개 실험](RESTART_VIDEO.md)은 전 경기에서 생긴 재개 횟수나 실제 재개 선수를 검증하지 않는다.

### 간격 이탈 경보가 맞는 순간과 틀린 순간

[17초 장면에서 확인](../reports/real-validation/index.html#stadium?view=warnings&scope=test&mode=standard&metric=depth&link=early&arm=app&gate=now&side=1&clip=SNGS-120&step=34) · [실험 방법](BROADCAST_ALERTS.md) · [시작 시점 추가 검토](BROADCAST_ONSETS.md)

중계에서 앞뒤 간격을 30m 이내로 유지하는 가상의 계획을 세웠다. 같은 팀의 필드 선수 5명 이상이 보일 때 가장 앞선 선수와 뒤에 남은 선수의 거리를 비교한다. 0.5초마다 두 팀을 확인하고, 3시점 연속 이탈하면 1초 이상인 기준 이탈 한 구간으로 센다. 기준은 중계 화면 안의 선수 주석이다. 화면 밖을 포함한 팀 전체나 실제 감독의 지시를 알 수 없다.

[SoccerNet GSR 시험 자료](https://huggingface.co/datasets/SoccerNet/SN-GSR-2025/tree/ce84ee7d9acb2f9fe999ceed2b38e303ffa5efb9)는 **원 경기 3개에서 뽑은 30초 영상 49개**다. 표준 모드에서 영상 초반 5초 안에 운영자가 양 팀에서 한 명씩 소속을 확인해 준다고 가정했다. 선수 위치와 소속 주석을 이용해 45개 영상에서 확인한 다음 시각부터 판정했다. 4개 영상은 끝까지 보류했다. 처리한 5,880개 팀 시점 중 기준이 없는 1,672개도 별도 표시했다.

| 표준 6Hz 입력을 같은 0.5초 시점에서 비교 | 1초 이상 이탈 중 표시 / 41 | 그 안에서 새로 시작 / 41 | 경보 시작 시 이탈 | 오경보 시작 | 기준 불명 | 처음 표시까지 평균 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 앱 좌표 · 즉시 | 38 | 21 | 36 | 277 | 59 | 0.18초 |
| 앱 좌표 · 두 번 확인 | 37 | 26 | 31 | 184 | 35 | 0.45초 |
| 지면 보정 추가 · 즉시 | 38 | 33 | 61 | 56 | 52 | 0.16초 |
| 지면 보정 추가 · 두 번 확인 | 36 | 34 | 47 | 30 | 24 | 0.57초 |

- 한 번이라도 켜져 있으면 포착한 것으로 셌다. 앱 좌표로 즉시 표시한 38개 중 **19개는 이전 경보가 켜진 채로 시작**했다. 그래서 결과를 본 뒤 구간 안에서 새로 시작한 경보도 구분했다. 처음부터 켜져도 뒤에서 다시 시작할 수 있다. 경보 시작 수에는 1초 미만 이탈도 포함되며 한 구간에서 여러 번 시작할 수 있다.
- 시간은 포착된 구간에서 영상 시계로 계산했다. 이미 켜진 경우 0초다. 분석과 네트워크 지연은 포함하지 않는다. 시험 경기를 하나씩 빼면 보정 후 두 번 확인한 새 경보 포착은 68.4~89.3%였다. 표본이 3경기여서 다른 중계의 기대 성능으로 쓸 수 없다.
- **실패 예도 함께 살폈다.** SNGS-120의 오른쪽 팀은 17초에 기준 8명의 앞뒤 길이가 19.65m였다. 기본 투영은 9명 33.69m로 이탈을 표시했고 지면 보정에서는 9명 19.49m로 바뀌었다. 같은 클립의 6.5~7.5초에는 실제로 이탈했지만 보정 후 두 번 확인하면 놓쳤다.
- [정밀 모드](../reports/real-validation/index.html#stadium?view=warnings&mode=detail&arm=app&gate=now)는 기본 투영과 즉시 확인에서 40구간을 포착했지만 오경보도 303번 시작됐다. 좌우 폭이 36m에 못 미치는 [다른 목표](../reports/real-validation/index.html#stadium?view=warnings&metric=width)에서는 표준 모드 즉시 표시가 175 / 214구간, 추가 보정과 두 번 확인이 197 / 214구간이었다. 목표에 따라 이득과 손해가 다르다.

#### 같은 오경보 277회와 같은 이탈 41구간을 따라가기

[지면 보정과 두 번 확인](../reports/real-validation/index.html#stadium?view=warnings&mode=standard&metric=depth&link=early&arm=fallback&gate=hold&clip=SNGS-120&side=1&step=34)에서 **기본 오경보가 시작된 277시점**을 다시 보니 198회가 올바른 충족, 67회가 보류였다. 나머지 12회는 그 순간에도 이탈로 잘못 표시했다. 이 중 5회는 새로 시작했고 7회는 이전 경보가 계속 켜져 있었다. 다른 시각의 시작 25회를 더하면 보정 후 오경보 시작 30회가 된다. 단지 두 번 확인만 하면 277시점 모두 일단 보류한 뒤 다른 시각에 184번 잘못 시작했다.

- 원래 이탈 41구간 중 두 조건이 모두 잡은 구간은 35개다. 앱의 즉시 경보만 잡은 구간 3개, 보정하고 두 번 확인했을 때만 잡은 구간 1개, 모두 놓친 구간 2개였다. **기본만 포착**, **추가 포착** 버튼으로 바로 이동할 수 있다.
- 사후에 기준과 연결된 선수만 남기면 277시점 중 40회가 충족으로 돌아왔다. 그 선수의 팀과 역할을 기준대로 바꾸면 69회, 위치만 바꾸면 201회, 두 정보를 다 주면 221회였다. 조건마다 판정 가능한 인원이 달라진다. 원인별 기여도를 합산할 수 없다.
- [추가 진단](ALERT_REVIEW.md)은 처음 집계를 확인한 뒤 실시했다. 7·8·11번 경기에서 보정 후 두 번 확인했을 때 이탈을 실제 포착한 구간은 각각 10 / 13, 4 / 6, 22 / 22였다. **좌우 폭**은 상황이 달랐다. 두 기준 정보를 모두 줘도 기본 오경보 51회 중 20회는 여전히 이탈로 나타났다. 화면에서 대응하지 못한 바깥쪽 선수가 남아 있을 수 있다.

## 농구 · 스크린을 찾았을 때와 득점표를 복원할 때

[SkillCorner ACB 공개판](https://github.com/SkillCorner/opendata-basketball/tree/4bbed2e35e8fdd2cf083e8c8b280b3e5381a2c66)의 2025–26 스페인 프로농구 10경기 전체를 25Hz 선수·공 좌표로 처리했다. [공격과 수비 대조](../reports/real-validation/index.html#basketball?view=screens)는 같은 자료에서 만든 공급자 동작 표식과 앱 결과를 짝지었다. [채점 조건](ACB.md)을 보면 스크린은 관련 공격 선수까지 맞춘다. 수비 교대는 앱에 수비수 식별자가 없어 교대 표시까지 확인한다.

| 사건 | 일치 / 표시 / 기준 | 정밀도 | 재현율 |
| --- | ---: | ---: | ---: |
| 패스 | 2,774 / 3,318 / 4,538 | 83.6% | 61.1% |
| 스크린 | 175 / 278 / 1,520 | 62.9% | 11.5% |
| 스크린 뒤 수비 교대 | 37 / 149 / 218 | 24.8% | 17.0% |

스크린이 적게 표시된 경기에서 전체 작전 사용 빈도를 바로 계산하기 어렵다. 패스를 주고받은 구간을 먼저 찾고, 공이 없는 쪽의 스크린과 교대는 접촉 전후를 다시 확인해야 한다.

- **영상.** [APIDIS](https://ispgroup.gitlab.io/code/apidis/)의 같은 경기를 [카메라 7대](../reports/real-validation/index.html#basketball?view=cameras)로 3분간 비교했다. 원본 26,709장에서 보이는 공 중심과 12px 이내로 일치한 건수는 **1,940 / 3,919 / 12,900**이다. 선수는 표식이 있는 첫 1분만 사용했다. 같은 플레이가 카메라별로 반복된다. [3D 경로](../reports/real-validation/index.html#basketball?view=depth)는 여러 카메라의 시각과 위치를 연결한 별도 조건이다.
- **좌표와 어시스트.** [NBA 2015–16 SportVU](https://github.com/linouk23/NBA-Player-Movements/tree/f7d4cf2c7e607029abfd5715a0d4073bedae328e) 631경기 중 설계·학습 100, 기준 선택 100, 남겨 둔 검사 431경기로 분리했다. [공 높이를 쓴 별도 실험](../reports/real-validation/index.html#basketball?view=arcs)에서 야투 시도 시각은 59,867 / 65,548 / 72,428건이 연결됐다. 슈터와 결과까지 일치한 시도는 52,024건이었다. [슛·성공·마지막 패스까지 확인한 어시스트](../reports/real-validation/index.html#basketball?view=chain&model=xyz&hz=10)는 10Hz 패스 조건에서 9,963 / 13,864 / 18,935건이다. [3차원 궤적과 기록 시각의 차이](ARC_PROTOCOL.md)를 이용한 사후 시험이다.
- **경기표.** [PL-NBA 공개판](https://github.com/holhouse/PL-NBA-Dataset/tree/0b3d5013b5828004062ed27b10c9eddfca313711)의 실제 32경기, 공격 6,408개, 동작 표식 31,964개를 [NBA 공식 기록지](../reports/real-validation/index.html#basketball?view=possessions&topic=ledger)와 별도로 대조했다. 기록지의 총 7,140점 중 표식에 나타난 득점 합은 5,846점이었다. 자유투는 1,148점 중 454점만 집계됐다. 양 팀 점수가 모두 맞은 경기는 0경기이며 승자가 맞은 경기는 23경기였다. 이는 원본 표식에 포함된 범위에 대한 검사다. [확실하게 연결한 야투](PROBOOKS_PAIR.md)에서 마지막 전달로 [어시스트 후보를 정하는 검사](../reports/real-validation/index.html#basketball?view=possessions&topic=credit)도 따로 했다.


## 야구 · 투구 화면과 득점자를 따로 대조

- [BaseballCV](https://github.com/BaseballCV/BaseballCV/tree/35ae39a8f9305347d6a12ed9620e81395d75916f/datasets/yolo) 시험 사진에서 [투수·타자·포수 세 역할](../reports/real-validation/index.html#baseball?view=battery)의 위치와 역할을 모두 맞힌 사진은 **396 / 409장**이다. 세 역할이 표시된 사진으로 한정했다. 선수 개인의 신원, 실제 투구와 공 위치의 일치 여부는 이 사진으로 알 수 없다.
- AJ Piergiovanni와 Michael S. Ryoo의 [2018년 연구](https://arxiv.org/abs/1804.03247)에 포함된 [MLB-YouTube 공개 예시](https://github.com/piergiaj/mlb-youtube/tree/7187fbc1801daab9141d5b6a9ad4b679a96b15bf) 16개의 실제 픽셀을 앱에서 재생했다. 투구가 있는 14개에서 25Hz는 14개 모두 공 좌표를 붙인 투구 신호를 냈다. 5Hz로 시작점을 다섯 번 바꾼 **같은 14개**에서는 투구 신호가 60 / 70번, 공 좌표가 붙은 경우는 0번이었다. [세 역할이나 동작 신호가 나왔을 때 원래 프레임으로 재분석](../reports/real-validation/index.html#baseball?view=league&topic=buffer)하면 68 / 70번에서 공 좌표가 붙었다. [원래 예시](BIG_LEAGUE_FILM.md)에 픽셀별 공 정답은 없다. 68번이 실제 공을 따라갔는지는 확인할 수 없다.
- [PitcherMotion](https://github.com/PitchingBot/PitcherMotion/tree/d6c584a7b6d900f8f33ba80c6f3bd92b0ef65bb6)과 함께 온 2021년 투구 기록에서 [초기 조건과 회전축](DIAMOND_FLIGHT.md)을 주고 계산했다. 비교할 수 있는 81경기 20,830구에서 기록된 홈플레이트 위치와 10cm 이내였던 투구는 10,416구였다. [투구 구간과 관절](../reports/real-validation/index.html#baseball?view=mound&topic=windows)도 서로 다른 시점 수로 대조했다.

### 경기 기록을 입력한 경우

- [KBO 투구별 기록](https://huggingface.co/datasets/slothman3878/kbo_playbyplay/tree/e2cd82b064902a4d42de128de6bf9043e62c6d80)과 [시즌 경기표](https://github.com/dentearl/kbo-data/tree/399d27b99322ff6b9a28d4910ac61e9bf140a9ca/data/kbo)에서 2023~2026년 정규 시즌 종료 2,880경기를 연결했다. 변환과 브라우저 기록 처리를 통과한 **2,866경기**는 무승부 61경기를 포함해 최종 점수와 승·무·패가 같았다. **14경기**는 타석 사이 점수 불일치 등으로 보류했다. [보류 이유와 개인 성적](../reports/real-validation/index.html#baseball?view=season)에서 해당 경기 참여자를 뺀 선수·시즌 중 타자 5개 항목은 934 / 947건, 투수 6개 항목은 993 / 1,036건이 모두 맞았다. 타자의 득점·타점은 이 다섯 항목에 들어가지 않는다. 득점은 464건에서 합계를 얻고 364건 일치, 타점은 233건에서 합계를 얻고 233건 일치했다. 미확인값을 0으로 채우지 않았다.
- [Retrosheet](https://www.retrosheet.org/downloads/csvdownloads.html) 2016~2025년 23,177경기에서 앱이 타석 단위로 처리한 23,093경기, 사건 단위로 처리한 23,092경기의 점수는 모두 일치했다. 예상 밖의 선공, 승부치기 등 보류 사유를 따로 보인다. 동점 경기의 승자 표기를 다르게 취급한 두 건도 있다. [원자료와 예외](RETRO_FORCE.md)
- [득점자 비교](../reports/real-validation/index.html#baseball?view=book&topic=credit&sample=other)는 2017·2021년 자료로 방법을 정하고 [다른 8시즌](RETRO_GENERAL.md)에 그대로 적용했다. 득점 타석 125,743건에서 타석별 집계는 오답 333건, 보류 5,090건이었다. [타석 중 교체와 먼저 들어온 주자를 반영](../reports/real-validation/index.html#baseball?view=book&topic=runners&case=1&step=1)한 실험은 오답 1건, 보류 5,038건이었다. 남은 오답을 보고 추가한 포스 아웃 단서는 이 8시즌 시험과 분리했다.


## 테니스 · 타격을 놓치면 다음 코스도 알기 어렵다

### 중계 원본과 타구 시계

[TrackNet 공개 영상](https://www.kaggle.com/datasets/sofuskonglevoll/tracknet-tennis/versions/2)의 경기 10개, 랠리 95개를 [실제로 대조한 표식](TRACKNET_INPUT.md) 19,835장에 맞춰 모두 읽었다. 보이는 공 19,024장, 타격 520회, 바운드 527회다. 연속된 같은 사건은 한 번으로 세고 30Hz 원본의 전후 6프레임, 즉 0.20초 이내를 일대일로 비교했다. 타격은 입력을 줄여도 520개를 그대로 뒀다. 공 중심은 해당 모드가 처리한 시각만 8픽셀 이내로 비교했다.

| [중계 입력](../reports/real-validation/index.html#tennis?view=broadcast&topic=summary) | 공 위치 F1 | 맞은 타격 / 후보 | 타격 재현율 | 타격 F1 | 정확한 원본 표식 안 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 자동 30Hz | 75.39% | 257 / 300 | 49.42% | 62.68% | 117 |
| 정밀 30Hz | 77.52% | 289 / 341 | 55.58% | 67.13% | 137 |
| 자동 15Hz | 74.24% | 189 / 228 | 36.35% | 50.53% | 58 |
| 자동 5Hz | 57.24% | 0 / 0 | 0% | 0% | 0 |
| 기준점 없는 자동 30Hz | 61.46% | 0 / 0 | 0% | 0% | 0 |

- **정밀 30Hz**에서는 [타격을 45회 새로 찾고 13회를 놓쳤다](../reports/real-validation/index.html#tennis?view=broadcast&topic=hit&setup=detail). 자동 30Hz와 공통으로 맞춘 타격은 244회다. 같은 경기를 같이 뽑아 계산한 [타격 F1 차이](../reports/real-validation/index.html#tennis?view=broadcast&topic=spread)는 +4.45%p, 재표집 95% 구간은 +0.97~+9.33%p였다. 8경기에서 올랐고 2경기에서 내렸다. 정밀 모드에서 맞힌 289회만 보면 후보 확정을 위해 더 관찰한 녹화 시간의 중앙값은 0.10초다. 장비의 처리 지연이 포함되지 않는다.
- [누락된 단계](TRACKNET_SCORE.md)를 확인했다. 5Hz에서는 관측 간격이 0.2초여서 앞뒤 관측 간격 0.145초 이내 조건을 충족할 수 없었다. 기준점을 주지 않으면 이 입력에서 앱이 경기 상태로 인정한 시점이 없었다. 공이 보여도 타격으로 올라오지 않았다. 두 조건은 후보가 없어 정밀도를 정의할 수 없다.
- [이어지는 타구](../reports/real-validation/index.html#tennis?view=broadcast&topic=route&setup=detail)에서 방향을 비교할 기준 쌍은 274개였다. 정밀 모드가 방향까지 낸 108개 중 104개가 일치했다. 보류를 포함하면 **104 / 274**다. [ACE-Rallies](https://huggingface.co/datasets/XSpaceCoderX/ACE-Rallies/tree/6d44f4ea65415990429092b81e5fc0be201d65f9)의 발목 추정과 앱의 규칙을 대조했다. 실제 낙하지점이나 선수의 전술 목표와 같다는 뜻은 아니다.
- 타구별 자료와 원본 영상에서 [서브 시각](../reports/real-validation/index.html#tennis?view=broadcast&topic=timing)을 확인했다. 토스를 제외한 시계로 읽으면 서브 뒤 바운드 95개 중 7개만 정확히 들어왔고, 토스 포함 시계로 읽으면 95개 모두 들어왔다. [정렬 방법](TRACKNET_LINK.md)에 따른 자료끼리의 일치이며 영상 판독 점수에는 더하지 않았다. ACE와 TrackNet에서 공유하는 영상도 새 경기로 중복 집계하지 않았다.

### 다른 영상에서의 공 인식

- [RacketVision](https://huggingface.co/datasets/linfeng302/RacketVision/tree/85157ca21faa2abca96d837dd2b963738029bcc8)의 테니스 클립 431개 중 기존 개발에 쓰인 30개를 제외했다. [일반 자동 모드](../reports/real-validation/index.html#tennis?view=ball)에서 401개 모두 139,014장을 처리했다. 표식 20,044개에서 12픽셀 이내 일치 11,429개, 출력 13,777개, 기준 공 18,683개였다. 학습·검토 분할을 뺀 **시험 22개**에서는 563 / 729 / 965, F1 66.47%다. 공이 보이지 않는 표식 135개 중 47개에서도 공을 표시했다. 표식이 없는 중간 프레임은 공을 맞혔다고 세지 않는다.
- 시험용 22개 중 15개에는 AI가 영상을 보고 [타격 107개를 따로 표시](TENNIS_REVIEW.md)했다. [최대 60Hz에서 47 / 53 / 107](../reports/real-validation/index.html#tennis?view=rates)이었다. 제공자의 공식 타격 주석과 구분해야 한다. [OpenSportsLab 시험 영상](https://huggingface.co/datasets/OpenSportsLab/OSL-cls-tennis-public/tree/54fe0e195c21007fe481e868938e38dd17e0dcc6) 9경기의 [저해상도 432구간](../reports/real-validation/index.html#tennis?view=small)에서는 접촉 후보가 있는 프레임은 171개였어도 타격을 한 건도 내지 못했다.
- 두 자료의 [526클립을 교차 확인](../reports/real-validation/index.html#tennis?view=overlap)했다. 138,075조합 가운데 움직임이 비슷한 후보는 두 쌍이었다. R241·R378은 정렬한 600장 모두 축소 화면의 평균 절대 밝기 차이가 2 이내였고 보이는 공 50개 중 49개가 12픽셀 이내였다. 둘 다 학습 분할이라 시험 22개에는 없다. TrackNet T01-11·T01-12는 같은 프레임 번호에서 공 좌표 차이의 중앙값이 62픽셀이었다. 둘을 모두 빼면 정밀 30Hz의 타격 F1은 67.13%에서 66.98%가 된다. [후보 선정](RACKET_OVERLAP.md) · [두 쌍의 후속 대조](RACKET_REVIEW.md)

### 같은 영상을 다시 압축하면 왜 공이 사라질까

[입력 품질 비교](../reports/real-validation/index.html#tennis?view=codec&quality=91&clip=all)에서는 시험 22개의 6,705장을 같은 시각, 같은 해상도, 같은 자동 모드로 처리했다. 정답을 확인할 수 있는 시점은 공이 보이는 965장과 공이 없는 135장이다. 원본 열은 원래 파일을 읽은 화면을 그대로 처리한 결과다. 나머지는 각 화면을 OpenCV로 JPEG 압축해 전달했다. [입력 조건](RACKET_CODEC.md)은 실제 화면 공유나 정밀 모드의 측정값과 구분한다.

| 입력 | 공 근처에 후보가 있었던 수 | 최종 일치 / 표시 | F1 | 원본과 F1 차이 · 클립 재표집 95% 구간 |
| --- | ---: | ---: | ---: | ---: |
| 원본 | 770 | 563 / 729 | 66.47% | 기준 |
| 품질 91 | 759 | 543 / 721 | 64.41% | −2.06%p [−4.30, −0.16] |
| 품질 95 | 761 | 553 / 732 | 65.17% | −1.30%p [−2.82, +0.22] |

원본과 품질 91에서 모두 맞은 시점은 529개였다. 원본에서만 맞은 34개 중 25개는 압축 뒤에도 정답 근처에 후보가 남았다. 반대로 압축 뒤에만 맞은 14개 중 14개도 원본에 후보가 있었다. 전체 24개 원본을 다시 처리한 7,905장의 출력은 앞선 실행과 일치했다.

[서로 닮은 두 클립](../reports/real-validation/index.html#tennis?view=codec&quality=0&clip=241)도 같은 방식으로 살펴봤다. 원본 R241과 R378 모두 50장 중 44장에서 후보에 공이 있었는데 최종 일치는 38장과 27장이었다. 26장은 함께 맞혔고 한쪽만 맞힌 13장은 **다른 쪽에도 정답 근처 후보가 있었다.** 두 클립의 기준 위치를 바꿔 채점해도 이 결과는 같았다. R241 하나만 보면 품질 91과 95에서 각각 39장과 30장이다. 압축 품질을 올리는 것만으로 개선을 기대하기 어렵다. 공 후보를 버리거나 추적을 재개하는 시점을 함께 검토할 필요가 있다. 두 클립은 시험 집계에서 제외했다.

### 공 좌표와 포인트를 먼저 제공한 실험

[2025년 롤랑가로스 결승의 좌표 자료](https://github.com/zcochran27/tennis_hit_bounce_detection/tree/714de6bc11505e1665f4b76f832ab34380bb60d2) 313포인트를 시간순으로 187·63·63개로 나눴다. [마지막 63포인트](../reports/real-validation/index.html#tennis?view=paris)에서 사건 주변을 가리고 앞뒤 궤적을 본 [별도 실험](CONTACT.md)은 타격 210 / 263 / 295, 바운드 234 / 277 / 278이었다. 같은 경기이며 이후의 공 위치도 필요하다. 실시간 영상 성능으로 볼 수 없다.

[CourtVision](https://github.com/seracio/hawkeye/tree/981c81204ffe846d1cfdedca1b61eb616511bfd4)과 [The Tennis Abstract Match Charting Project](https://github.com/JeffSackmann/tennis_MatchChartingProject/tree/4d704ceefc1348940b5daaab15d8c424ee21d984)를 연결했다. 2019~2020년에 기준을 정하고 2021년 본선 366경기에서 비교 가능한 기록을 확인했다. [코스 전환](../reports/real-validation/index.html#tennis?view=courses) 시험에서는 공 타점에 대리 적용한 앱 규칙으로 대각·직선 7,409 / 7,433 / 7,696, 방향 전환 3,901 / 3,914 / 4,202를 맞췄다. 리턴 깊이는 다음 타점으로 구하면 1,567 / 5,023, 바운드를 사용하면 4,350 / 5,023이었다. [타구 방향과 자료 연결](COURT_TRACE.md)을 보면 어느 타구에 기록 기호가 있었는지와 판정하지 못한 수가 나온다.

[경기 점수](../reports/real-validation/index.html#tennis?view=majors)는 호주오픈 2020~2021, 롤랑가로스 2019~2021 남녀 단식 1,270경기를 대상으로 했다. [Jeff Sackmann의 포인트 기록](https://github.com/JeffSackmann/tennis_slam_pointbypoint)과 [연결한 보관본](SLAM.md)에서 기권 21경기, 경기 전 불참 8경기를 빼고 매번 0에서 시작했다. 정상 종료 1,241경기에서 227,251포인트를 모두 재생하면 승자 1,233경기, 세트별 게임 수 1,221경기, 타이브레이크 점수까지 1,214경기가 일치했다. [순서와 표기를 검사](SLAM_REVIEW.md)해 38경기를 보류하면 1,203경기에서 승자 1,203경기와 세부 점수 1,196경기가 일치한다. 보류분을 원래부터 없던 경기로 처리하지 않는다.

Jeff Sackmann 및 [Tennis Abstract 기여자](https://www.tennisabstract.com/charting/meta.html#contributors)의 자료에서 산출한 비교표에는 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)을 적용했다.

## 어디까지 다시 확인했나

- [원본 목록](../reports/real-validation/inputs.json.gz)에 자료 묶음, 원본 주소, 길이와 SHA-256을 기록했다. 84개 묶음에는 영상, 사진, 좌표, 기준 사건, 사전 설명과 경기표가 함께 있다. 파일 내용이 같은 원본을 경로별로 한 번씩 셌을 때 140.18GB, 같은 내용을 한 번만 세면 139.33GB다.
- [반복 검산 기록](repeat_evidence.json)은 본실험과 분리된 **여섯 실행 폴더**의 결과를 대조한 내역이다. 원본을 다시 받은 Metrica 예제와 엘클라시코 두 경기, KBO와 투구 사진, 두 축구 경기표 공급자, 수비 간격·압박·패스와 몸 방향, NBA·ACB, 테니스 포인트·타구 등이 들어 있다. 동일 원본을 복사한 재실행과 외부에서 다시 받은 실행을 구분했다. 같은 경로를 한 번만 셌을 때 **계산 결과 10,694개와 구현 기록 59개**는 본실험과 바이트 단위로 일치했다. 입력 목록 31개는 JSON 키 순서를 정리해 같은 값인지 확인했다. 계산 결과에는 이 순서 예외를 적용하지 않았다. 실험 전체를 처음부터 두 번 실행했다는 의미는 없다.
- [표 검산](AUDIT_CHECK.md)은 전달된 **406개 표, 460,539행**을 읽고 **95개 비교 항목**에서 주요 수치의 일치·표시·기준 수와 경기 편차를 다시 계산한다. 합계가 맞아도 영상에 놓친 장면이 없었다거나 주석이 정확하다는 보장은 없다. 표본을 고른 기준과 사후 추가한 비교는 각 방법서에 남겼다.
- [재현 안내](README.md)에는 원본 없이 확인하는 방법과 필요한 경기만 다시 받아 실행하는 방법이 있다. 앱 판독과 실험용 변형은 구분했다. 타 종목 점수나 다른 입력을 합친 단일 정확도는 제시하지 않는다. 공개 영상, 원본 좌표, 계정이나 모델 파일은 배포본에 넣지 않았다.

