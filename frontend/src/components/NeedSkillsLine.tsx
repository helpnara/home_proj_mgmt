/** 과제 머리의 "필요 역량" 한 줄 (TODO 292 D).
 *  가정용 TODO 2 — 구성원 역량을 빼면서 [후보 보기](경험이 있는 사람 찾기)는 뺐다. 적어 둔 역량만 보인다. */
export function NeedSkillsLine({ skills }: { skills: string[] }) {
  if (skills.length === 0) return null;
  return (
    <div className="meta-line need-skills-line" data-testid="need-skills">
      <span className="muted">필요 역량</span>
      {skills.map((name) => <span key={name} className="tag need-skill-tag">{name}</span>)}
    </div>
  );
}
