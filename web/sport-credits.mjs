const source =
  'https://github.com/marcohildebrandmh-ops/booca-all-sports/blob/e373472cfe7cc2fc778bafc977fcfb6d501e31ff'
const link = (url, label) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`

export const motionCredits = `<details class="motion-credits">
<summary>선수 동작 자료 출처와 이용 조건</summary>
<p>${link(source + '/README.md', 'Booca All Sports')} © 2026 Booca, Inc. · ${link('https://booca.org/', 'booca.org')} ·
${link('https://creativecommons.org/licenses/by/4.0/', 'CC BY 4.0')}.
Mighty Sports는 선별한 동작에서 골반의 수평 이동을 제거하고 22개 관절 위치를 추출해 압축했습니다.
재생 시 보간, 좌우 반전과 동작 전환을 적용할 수 있습니다. 화면 속 자세는 실제 선수의 관절 측정값이 아닙니다.</p>
<p>모션 캡처 · ${link('https://mocap.cs.cmu.edu/', 'Carnegie Mellon University')} (NSF EIA-0196217), BVH 변환 B. Hahne.
원본 녹화 자료 자체의 판매는 삼가 주세요. 달리기·걷기 참고 자료 · Fukuchi et al.
${link('https://doi.org/10.6084/m9.figshare.4543435', '2017')} · ${link('https://doi.org/10.6084/m9.figshare.5722711', '2018')} (CC BY 4.0).</p>
<p>${link(source + '/THIRD_PARTY.md', '제3자 자료 및 조건')} · ${link(source + '/DISCLAIMER.md', '원작 면책 안내')}</p>
</details>`
