/**
 * 일 이름 뒤의 단계 띠 (TODO 175) — 다년도 일이 몇 단계인지.
 *
 * 선행으로 이어진 일이 없는 일(단년도)에는 아무것도 그리지 않는다 — "1단계" 를 모든 일에 붙이면
 * 띠가 정작 다년도 일을 가려내지 못한다. 단계는 서버가 센다(projects.assign_stages — 일 화면 · 로드맵과 같은 규칙).
 */
export default function StageBand({ stage }: { stage?: number | null }) {
  if (stage == null) return null;
  return (
    <span className={`stage-band stage-band-${Math.min(stage, 5)}`} title={`다년도 일 ${stage}단계 — 앞선 일로 이어진 줄기는 로드맵에서 봅니다`}>
      {stage}단계
    </span>
  );
}
