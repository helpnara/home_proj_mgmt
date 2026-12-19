import { listLink, projectLink } from "../nav";
import type { Meta, Project } from "../types";
import { formatDate, repeatLabel } from "../util";

/**
 * 일의 분류 한 줄 — 성격 · 분류 · 하는 방법 · 돈 구분 · 지난 번 · 다음 번 (가정용 TODO 35 U3). 값을 누르면 같은 분류의 일만 걸러 본다 (TODO 136).
 *
 * 가정용 TODO 47 — 넓은 화면은 머리 카드에, 휴대폰은 [개요] 탭 맨 위에 선다(머리 카드를 줄이려고). `where` 가 어느 쪽인지 가른다.
 */
export default function ProjectFacts({ project, meta, where = "head" }: { project: Project; meta: Meta; where?: "head" | "overview" }) {
  const facts = meta.classifications.filter((info) => project[info.key]);
  const hasNature = facts.some((info) => info.key === "nature");
  const repeatText = !hasNature && project.repeat ? repeatLabel(project.repeat) : "";
  if (!facts.length && !repeatText && !project.repeat_from && !project.repeat_next) return null;
  return (
    <div className={`meta-line facts-line facts-${where}`} data-testid={where === "head" ? "repeat-line" : "repeat-line-overview"}>
      {facts.map((info) => (
        <span key={info.key} className="fact">
          <span className="fact-label">{info.label}</span>{" "}
          <a href={listLink({ [info.key]: project[info.key] as string, year: "all" })}
             title={`같은 ${info.label}의 일 보기`}>{project[info.key]}</a>
        </span>
      ))}
      {repeatText && <span className="fact"><span className="fact-label">성격</span> {repeatText}</span>}
      {project.repeat_from && (
        <span className="fact">
          <span className="fact-label">지난 번</span>{" "}
          <a href={projectLink(project.repeat_from)}>{project.repeat_from}</a>
        </span>
      )}
      {project.repeat_next && (
        <span className="fact">
          <span className="fact-label">다음 번</span>{" "}
          <a href={projectLink(project.repeat_next)}>{project.repeat_next}</a>
        </span>
      )}
    </div>
  );
}

/** 가정용 TODO 53 — "김민호 만듦 · 12월 5일". 만든 사람이 없는 옛 일은 날짜만, 둘 다 없으면 빈 글 */
export function createdText(project: Pick<Project, "created_by" | "created_at">): string {
  const who = (project.created_by ?? "").trim();
  const day = project.created_at ? formatDate(project.created_at) : "";
  if (who) return day ? `${who} 만듦 · ${day}` : `${who} 만듦`;
  return day ? `만든 날 ${day}` : "";
}
